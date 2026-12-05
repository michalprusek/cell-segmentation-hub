import { PrismaClient } from '@prisma/client';
import { logger } from '../utils/logger';
import { QueueService } from '../services/queueService';
import { SegmentationService } from '../services/segmentationService';
import { ImageService } from '../services/imageService';
import { mlInferenceSlots } from '../services/mlInferenceSlots';
import type { SemaphorePermit } from '../utils/concurrency';

// Force-reset `isProcessing` once a cycle has held its ML slot this long.
// Without it, an ML container recreation during an in-flight POST can leave
// the await hanging and freeze the queue (production-bug #10).
//
// The clock starts when the cycle HOLDS its slot, not when it starts waiting
// for one: waiting behind the editor's Resegment, the temporal vote or the
// public API is not being stuck, and no row is claimed while it lasts. The
// cycle ends when the ML has answered. What the clock measures is therefore
// one item at the ML, bounded by that item's axios timeout,
// `segmentationTimeoutMs`: 5 min up to 75 Mpx, which this sits above, but up
// to 45 min for larger frames. A frame over ~150 Mpx can therefore outlast
// this while still running; the reset then puts its row back to 'queued', and
// the next cycle sends it again once the slot is free — after the original,
// never beside it.
const MAX_PROCESSING_MS = 10 * 60 * 1000;

export class QueueWorker {
  private static instance: QueueWorker;
  private intervalId: NodeJS.Timeout | null = null;
  private healthCheckIntervalId: NodeJS.Timeout | null = null;
  private cleanupIntervalId: NodeJS.Timeout | null = null;
  private isRunning = false;
  private isProcessing = false;
  private processingStartedAt: number | null = null;
  private immediateProcessTimer: NodeJS.Immediate | null = null;
  private queueService: QueueService;
  /** Dispatched batches not finished yet (the ML's answer still being
   *  saved), and when each was dispatched. */
  private readonly unfinished = new Map<Promise<void>, number>();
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
   * an ML service that runs one inference at a time.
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
    // Prevent overlapping executions, but detect and break deadlocks where
    // a previous cycle's await hangs forever (e.g. ML container recreated
    // mid-flight). Force-reset after MAX_PROCESSING_MS and unstick DB items.
    if (this.isProcessing) {
      const elapsed = this.processingStartedAt
        ? Date.now() - this.processingStartedAt
        : 0;
      if (elapsed > MAX_PROCESSING_MS) {
        logger.error(
          'Queue worker stuck — force-resetting after timeout',
          new Error(`isProcessing held for ${elapsed}ms`),
          'QueueWorker',
          { elapsedMs: elapsed }
        );
        this.isProcessing = false;
        this.processingStartedAt = null;
        this.queueService.resetStuckItems(0).catch(err => {
          logger.error(
            'Failed to reset stuck items after worker timeout',
            err instanceof Error ? err : new Error(String(err)),
            'QueueWorker'
          );
        });
      } else {
        return;
      }
    }

    // Every slot's batch answered and one more still saving: wait for that
    // save, which triggers the next cycle when it ends. A batch dispatched
    // MAX_PROCESSING_MS ago and still unfinished is taken as hung and no
    // longer holds the queue up — what the watchdog did for it while the
    // cycle awaited the save; its row is the 5-minute stuck sweep's.
    const now = Date.now();
    const saving = [...this.unfinished.values()].filter(
      since => now - since < MAX_PROCESSING_MS
    ).length;
    if (saving > mlInferenceSlots.capacity) {
      return;
    }

    this.isProcessing = true;
    // Not yet: the watchdog clock starts once a slot is held (see above).
    this.processingStartedAt = null;
    let slots: SemaphorePermit[] = [];
    let dispatched = false;

    try {
      // An idle queue must not take a slot from anybody.
      if (!(await this.queueService.hasQueuedItems())) {
        return;
      }
      slots = [await mlInferenceSlots.acquire()];
      while (slots.length < mlInferenceSlots.capacity) {
        const extra = mlInferenceSlots.tryAcquire();
        if (!extra) {
          break;
        }
        slots.push(extra);
      }
      this.processingStartedAt = Date.now();

      const batches = await this.queueService.getMultipleBatches(slots.length);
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
      this.unfinished.set(work, Date.now());
      void work.finally(() => {
        this.unfinished.delete(work);
        this.triggerImmediateProcessing();
      });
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
      this.isProcessing = false;
      this.processingStartedAt = null;
      if (dispatched) {
        // The next image goes to the ML now, not on the next tick.
        this.triggerImmediateProcessing();
      }
    }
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
