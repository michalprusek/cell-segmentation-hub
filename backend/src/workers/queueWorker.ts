import { PrismaClient } from '@prisma/client';
import { logger } from '../utils/logger';
import { QueueService } from '../services/queueService';
import { SegmentationService } from '../services/segmentationService';
import { ImageService } from '../services/imageService';
import {
  isCarryingMlRequest,
  mlInferenceSlots,
} from '../services/mlInferenceSlots';
import type { SemaphorePermit } from '../utils/concurrency';

// The watchdog: a cycle that has held its ML slots this long WITHOUT an
// inference request in them is taken as hung. Its slots are released (the
// process-wide gate would otherwise stay shut for the queue, Resegment, the
// public API and the temporal vote alike), its rows go back to 'queued'
// (`resetStuckItems(0)`) and a fresh cycle starts. Without it, an await
// before the POST that never settles (a database or storage call; no timeout
// bounds those) would freeze every ML caller until a restart
// (production-bug #10 was such a hang).
//
// The clock starts when the cycle HOLDS its slot, not when it starts waiting
// for one: waiting behind the editor's Resegment, the temporal vote or the
// public API is not being stuck, and no row is claimed while it lasts.
//
// A slot that carries an inference request is left alone, however long it
// takes (`isCarryingMlRequest`): the request is bounded by its own axios
// timeout, `segmentationTimeoutMs` (5 min up to 75 Mpx, up to 45 min for
// larger frames), and its drain after a timeout by the same again
// (`runMlInference`). Taking that slot would send the next request into an
// ML that is still busy, and a frame over ~150 Mpx legitimately runs past
// 10 minutes.
const MAX_PROCESSING_MS = 10 * 60 * 1000;

// The cycle's first read, `hasQueuedItems`, gets a bound of its own: the
// watchdog's clock starts only once a slot is held, so a read that never
// returns would otherwise stop the queue until a restart. A cycle whose read
// has not answered in this long is taken over (`takeOverHungCycle`) and a
// fresh one starts; the late answer finds its cycle gone and takes no slot.
// The read is one indexed `findFirst`, and a query still waiting for one of
// Prisma's pooled connections gives up by itself after the pool timeout
// (10 s by default), so a minute is a connection gone silent, not a slow
// database. The wait for the slot after it is NOT bounded: waiting behind
// another ML caller is not being stuck.
const PREFLIGHT_MAX_MS = 60 * 1000;

/** Work a cycle dispatched (its batches), until it has finished. */
interface UnfinishedWork {
  /** The images it sends: no other cycle picks one of them meanwhile. */
  imageIds: string[];
  /** When the ML answered every batch of it; null while one is at the ML. */
  answeredAt: number | null;
  /** Taken over by the watchdog: its rows are the next cycle's to send. */
  abandoned: boolean;
}

export class QueueWorker {
  private static instance: QueueWorker;
  private intervalId: NodeJS.Timeout | null = null;
  private healthCheckIntervalId: NodeJS.Timeout | null = null;
  private cleanupIntervalId: NodeJS.Timeout | null = null;
  private isRunning = false;
  private isProcessing = false;
  private processingStartedAt: number | null = null;
  /** When the current cycle's first queue read started; null once it has
   *  answered. See PREFLIGHT_MAX_MS. */
  private preflightStartedAt: number | null = null;
  /** Which cycle owns `isProcessing` and the watchdog clock: bumped when a
   *  cycle starts and when the watchdog takes one over, so the `finally` of
   *  a cycle taken over cannot clear the state of the cycle after it. */
  private cycleGen = 0;
  /** Bumped by `stop()`: a cycle begun before a stop claims nothing (it may
   *  still be waiting for a slot when the worker stops, and get it after,
   *  even after a restart). */
  private runGen = 0;
  /** The current cycle's ML slots, for the watchdog to release. */
  private cycleSlots: SemaphorePermit[] = [];
  /** The current cycle's dispatched work, for the watchdog to abandon. */
  private cycleWork: Promise<void> | null = null;
  private immediateProcessTimer: NodeJS.Immediate | null = null;
  private queueService: QueueService;
  /** Dispatched work not finished yet: at the ML, or its answer still
   *  being saved. See `liveWork`. */
  private readonly unfinished = new Map<Promise<void>, UnfinishedWork>();
  private imageService: ImageService;
  private segmentationService: SegmentationService;

  constructor(
    private prisma: PrismaClient,
    private intervalMs = 100 // Check every 100ms for near-instant processing
  ) {
    // Initialize services
    this.imageService = new ImageService(prisma);
    this.segmentationService = new SegmentationService(
      prisma,
      this.imageService
    );
    this.queueService = QueueService.getInstance(
      prisma,
      this.segmentationService,
      this.imageService
    );

    // Register this worker with QueueService for immediate processing triggers
    this.queueService.setQueueWorker(this);
  }

  public static getInstance(prisma: PrismaClient): QueueWorker {
    if (!QueueWorker.instance) {
      QueueWorker.instance = new QueueWorker(prisma);
    }
    return QueueWorker.instance;
  }

  /**
   * Start the queue worker
   */
  public start(): void {
    if (this.isRunning) {
      logger.warn('Queue worker is already running', 'QueueWorker');
      return;
    }

    this.isRunning = true;
    logger.info('🚀 Queue worker started', 'QueueWorker', {
      intervalMs: this.intervalMs,
    });

    // Reset any stuck items on startup
    this.resetStuckItemsOnStartup();

    // Process immediately on start
    this.processQueue();

    // Set up interval for periodic processing
    this.intervalId = setInterval(() => {
      this.processQueue();
    }, this.intervalMs);

    // Set up interval for periodic health checks and stuck item reset (every minute)
    this.healthCheckIntervalId = setInterval(() => {
      this.performHealthCheck();
    }, 60000);

    // Set up interval for periodic cleanup of old completed/failed items (every hour)
    this.cleanupIntervalId = setInterval(() => {
      this.performQueueCleanup();
    }, 3600000); // 1 hour
  }

  /**
   * Stop the queue worker
   */
  public stop(): void {
    if (!this.isRunning) {
      logger.warn('Queue worker is not running', 'QueueWorker');
      return;
    }

    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    if (this.healthCheckIntervalId) {
      clearInterval(this.healthCheckIntervalId);
      this.healthCheckIntervalId = null;
    }

    if (this.cleanupIntervalId) {
      clearInterval(this.cleanupIntervalId);
      this.cleanupIntervalId = null;
    }

    this.isRunning = false;
    // A cycle still waiting for its slot or reading the queue sends nothing.
    this.runGen += 1;
    logger.info('🛑 Queue worker stopped', 'QueueWorker');
  }

  /**
   * Trigger immediate queue processing when new items are added
   */
  public triggerImmediateProcessing(): void {
    if (!this.isRunning) {
      return;
    }

    // If not currently processing and no immediate timer set, process immediately
    if (!this.isProcessing && !this.immediateProcessTimer) {
      this.immediateProcessTimer = setImmediate(() => {
        this.immediateProcessTimer = null;
        this.processQueue();
      });
    }
  }

  /**
   * One dispatch cycle: take as many ML slots as are free (waiting for the
   * first), then claim at most one batch per slot.
   *
   * Slot first, claim second, so a row on 'processing' is one that is being
   * sent to the ML service at that moment — never one waiting in this process
   * for another caller to finish, where the 5-minute stuck sweep
   * (`resetStuckItems(5)` in `performHealthCheck`) would put it back to
   * 'queued' while it still ran. The cycle used to claim 4 rows at once for
   * an ML service that runs one inference at a time. The sweep does put back
   * a row whose inference runs past 5 minutes; the next cycle never picks
   * the images of work still in progress (`inProgressImages`), and the claim
   * itself is compare-and-set (`QueueService.runBatch`).
   *
   * The cycle ends when the ML has ANSWERED (its slots are back), not when
   * the results are saved, and the next one starts at once: the next image
   * is claimed and sent while this one is written to the database. Ending at
   * the save would leave the ML idle for the backend's own work between two
   * images, measured in the 2026-12-04 logs at p50 27 ms (requestSegmentation's
   * save) + 35 ms (the queue's save and row delete) + 60 ms (gap to the next
   * cycle, mostly the 100 ms tick) + 17 ms (the next request's preparation),
   * about 140 ms: 3 % of a 5 s sperm image, but most of a ~0.2 s spheroid one.
   * At most `capacity + 1` batches are in progress, so saving cannot fall
   * behind without bound.
   */
  private async processQueue(): Promise<void> {
    // One cycle at a time, unless the current one is hung (the watchdog,
    // see MAX_PROCESSING_MS, and the bound on its first read,
    // PREFLIGHT_MAX_MS).
    if (this.isProcessing && !this.takeOverHungCycle()) {
      return;
    }

    // Every slot's batch answered and one more still saving: wait for that
    // save, which triggers the next cycle when it ends.
    if (this.liveWork().length > mlInferenceSlots.capacity) {
      return;
    }

    const gen = ++this.cycleGen;
    const run = this.runGen;
    // Taken over by the watchdog or the preflight bound, or the worker was
    // stopped (or stopped and started) since this cycle began.
    const superseded = (): boolean =>
      gen !== this.cycleGen || run !== this.runGen;
    this.isProcessing = true;
    // Not yet: the watchdog clock starts once a slot is held (see above).
    this.processingStartedAt = null;
    this.preflightStartedAt = Date.now();
    this.cycleSlots = [];
    this.cycleWork = null;
    let slots: SemaphorePermit[] = [];
    let dispatched = false;

    try {
      // An idle queue must not take a slot from anybody. Images whose
      // dispatch is still in progress do not count, and are never picked
      // again meanwhile: the 5-minute sweep re-queues a row by age, also one
      // whose inference is still running or whose answer is being saved.
      const queued = await this.queueService.hasQueuedItems(
        this.inProgressImages()
      );
      if (superseded()) {
        return; // a late answer (PREFLIGHT_MAX_MS), or a stopped worker
      }
      this.preflightStartedAt = null;
      if (!queued) {
        return;
      }
      const first = await mlInferenceSlots.acquire();
      if (superseded()) {
        // The worker stopped while this cycle waited: hand the slot on
        // without claiming anything.
        first.release();
        return;
      }
      slots = [first];
      while (slots.length < mlInferenceSlots.capacity) {
        const extra = mlInferenceSlots.tryAcquire();
        if (!extra) {
          break;
        }
        slots.push(extra);
      }
      this.cycleSlots = slots;
      this.processingStartedAt = Date.now();

      const batches = await this.queueService.getMultipleBatches(
        slots.length,
        this.inProgressImages()
      );
      if (superseded()) {
        // The watchdog took this cycle over while it read the queue and gave
        // its slots away, or the worker stopped: what it read is the next
        // cycle's to send. (`finally` gives back any slot still held.)
        return;
      }
      batches.forEach((batch, i) => {
        batch.slot = slots[i];
      });
      // Slots no batch was found for go straight back.
      slots.slice(batches.length).forEach(slot => slot.release());

      if (batches.length === 0) {
        return; // Nothing to process
      }

      logger.info(
        'Processing segmentation queue with parallel batches',
        'QueueWorker',
        {
          batchCount: batches.length,
          totalItems: batches.reduce(
            (sum, batch) => sum + batch.items.length,
            0
          ),
          models: [...new Set(batches.map(batch => batch.model))],
          batchDetails: batches.map(batch => ({
            id: batch.id,
            size: batch.items.length,
            model: batch.model,
            estimatedTime: batch.estimatedProcessingTime,
          })),
        }
      );

      const totalItems = batches.reduce(
        (sum, batch) => sum + batch.items.length,
        0
      );
      const work = this.queueService.processMultipleBatches(batches).then(
        () => {
          logger.info(
            'Parallel batch processing completed successfully',
            'QueueWorker',
            {
              batchCount: batches.length,
              totalItems,
              models: [...new Set(batches.map(batch => batch.model))],
            }
          );
        },
        error => {
          // Error handling is done within processMultipleBatches: every
          // item is retried or failed there.
          logger.error(
            'Failed to process parallel batches',
            error instanceof Error ? error : undefined,
            'QueueWorker',
            { batchCount: batches.length, totalItems }
          );
        }
      );
      const entry: UnfinishedWork = {
        imageIds: batches.flatMap(batch => batch.items.map(i => i.imageId)),
        answeredAt: null,
        abandoned: false,
      };
      this.unfinished.set(work, entry);
      this.cycleWork = work;
      void work.finally(() => {
        this.unfinished.delete(work);
        this.triggerImmediateProcessing();
      });
      void Promise.all(batches.map(batch => batch.slot?.whenReleased)).then(
        () => {
          entry.answeredAt = Date.now();
        }
      );
      dispatched = true;

      // Until the ML has answered every batch (each releases its slot right
      // after the response), or the batches ended without reaching it.
      await Promise.race([
        Promise.all(batches.map(batch => batch.slot?.whenReleased)),
        work,
      ]);
    } catch (error) {
      logger.error(
        'Failed to process queue',
        error instanceof Error ? error : undefined,
        'QueueWorker'
      );
    } finally {
      // Each batch gives its slot back when its ML call ends; this covers a
      // cycle that failed before handing them out. Releasing twice is a no-op.
      slots.forEach(slot => slot.release());
      if (gen === this.cycleGen) {
        this.isProcessing = false;
        this.processingStartedAt = null;
        this.preflightStartedAt = null;
        this.cycleSlots = [];
        this.cycleWork = null;
      }
      if (dispatched) {
        // The next image goes to the ML now, not on the next tick.
        this.triggerImmediateProcessing();
      }
    }
  }

  /**
   * Unfinished work that still holds the queue up: at the ML, or saving the
   * ML's answer. Not work the watchdog took over, and not a save still
   * unfinished MAX_PROCESSING_MS after the answer: that one is hung, and
   * its row is the 5-minute stuck sweep's to put back.
   */
  private liveWork(now = Date.now()): UnfinishedWork[] {
    return [...this.unfinished.values()].filter(
      work =>
        !work.abandoned &&
        (work.answeredAt === null || now - work.answeredAt < MAX_PROCESSING_MS)
    );
  }

  /** The images of `liveWork`: no cycle picks one of them again. */
  private inProgressImages(): Set<string> {
    return new Set(this.liveWork().flatMap(work => work.imageIds));
  }

  /**
   * The watchdog (see MAX_PROCESSING_MS), and the bound on a cycle's first
   * queue read (PREFLIGHT_MAX_MS). True when it took the current cycle over
   * and a fresh one may start.
   */
  private takeOverHungCycle(): boolean {
    if (this.preflightStartedAt !== null) {
      const waited = Date.now() - this.preflightStartedAt;
      if (waited <= PREFLIGHT_MAX_MS) {
        return false;
      }
      logger.error(
        'Queue worker: the queue read before taking an ML slot did not answer; starting over',
        new Error(`hasQueuedItems pending for ${waited}ms`),
        'QueueWorker',
        { waitedMs: waited }
      );
      // The cycle holds no slot and has claimed nothing: only its flags
      // move. The generation is what turns its late answer away. Removing
      // this line changes nothing today (a mutation test confirms it
      // survives): the cycle began with at most `capacity` batches live and
      // none can start during its read, so processQueue starts the next
      // cycle right after this, and that bumps the generation as well. It
      // stays so that giving up on a read does not depend on that.
      this.cycleGen += 1;
      this.isProcessing = false;
      this.preflightStartedAt = null;
      return true;
    }
    const elapsed = this.processingStartedAt
      ? Date.now() - this.processingStartedAt
      : 0;
    if (elapsed <= MAX_PROCESSING_MS) {
      return false;
    }
    if (this.cycleSlots.some(isCarryingMlRequest)) {
      return false; // bounded by the request's own timeout and drain
    }
    logger.error(
      'Queue worker stuck — releasing its ML slots and starting over',
      new Error(`isProcessing held for ${elapsed}ms`),
      'QueueWorker',
      { elapsedMs: elapsed, slots: this.cycleSlots.length }
    );
    // The hung cycle no longer owns the flags. A batch of it that wakes up
    // later finds its slot released and stops without reaching the ML or
    // writing anything (`PermitRevokedError`): its rows are put back below,
    // and a newer attempt may hold them by then.
    // processQueue starts a cycle right after this, which bumps the
    // generation as well, so removing this line changes nothing today (a
    // mutation test confirms it survives); it stays so that taking a cycle
    // over does not depend on a new one starting.
    this.cycleGen += 1;
    this.cycleSlots.forEach(slot => slot.release());
    this.cycleSlots = [];
    // Its rows go back to 'queued' below, for the next cycle to send.
    const hung = this.cycleWork && this.unfinished.get(this.cycleWork);
    if (hung) {
      hung.abandoned = true;
    }
    this.cycleWork = null;
    this.isProcessing = false;
    this.processingStartedAt = null;
    this.queueService.resetStuckItems(0).catch(err => {
      logger.error(
        'Failed to reset stuck items after worker timeout',
        err instanceof Error ? err : new Error(String(err)),
        'QueueWorker'
      );
    });
    return true;
  }

  /**
   * Reset stuck items on startup
   */
  private async resetStuckItemsOnStartup(): Promise<void> {
    try {
      const resetCount = await this.queueService.resetStuckItems(10);
      if (resetCount > 0) {
        logger.info('Reset stuck items on startup', 'QueueWorker', {
          resetCount,
        });
      }
    } catch (error) {
      logger.error(
        'Failed to reset stuck items on startup',
        error instanceof Error ? error : undefined,
        'QueueWorker'
      );
    }
  }

  /**
   * Perform periodic health check and maintenance
   */
  private async performHealthCheck(): Promise<void> {
    try {
      // Reset stuck items (items processing for more than 5 minutes)
      const resetCount = await this.queueService.resetStuckItems(5);
      if (resetCount > 0) {
        logger.warn('Reset stuck items during health check', 'QueueWorker', {
          resetCount,
        });
      }

      // Get health status
      const healthStatus = await this.queueService.getQueueHealthStatus();

      // Log health issues
      if (!healthStatus.healthy) {
        logger.warn('Queue health check failed', 'QueueWorker', {
          issues: healthStatus.issues,
          queueStats: healthStatus.queueStats,
        });
      } else {
        logger.debug('Queue health check passed', 'QueueWorker', {
          queueStats: healthStatus.queueStats,
        });
      }
    } catch (error) {
      logger.error(
        'Failed to perform health check',
        error instanceof Error ? error : undefined,
        'QueueWorker'
      );
    }
  }

  /**
   * Perform periodic cleanup of old completed/failed items
   */
  private async performQueueCleanup(): Promise<void> {
    try {
      // Delete completed/failed items older than 24 hours
      const twentyFourHoursAgo = new Date();
      twentyFourHoursAgo.setHours(twentyFourHoursAgo.getHours() - 24);

      const deletedItems = await this.prisma.segmentationQueue.deleteMany({
        where: {
          status: { in: ['completed', 'failed'] },
          completedAt: { lt: twentyFourHoursAgo },
        },
      });

      if (deletedItems.count > 0) {
        logger.info('Cleaned up old queue items', 'QueueWorker', {
          deletedCount: deletedItems.count,
        });
      } else {
        logger.debug('Queue cleanup: No old items to clean up', 'QueueWorker');
      }
    } catch (error) {
      logger.error(
        'Failed to perform queue cleanup',
        error instanceof Error ? error : undefined,
        'QueueWorker'
      );
    }
  }
}
