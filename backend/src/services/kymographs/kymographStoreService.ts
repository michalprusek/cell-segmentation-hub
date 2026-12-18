/**
 * Fills the kymograph store (`kymographRenderStore.ts`) ahead of the editor:
 * one job per (container, channel) computes, for every tracked microtubule,
 * the parts that are not on disk under their current version, so that opening
 * a microtubule reads a file instead of waiting for the ML.
 *
 * Queued after a tracking pass that converged (`trackerService.ts`, every
 * declared channel) and whenever a page asks for a channel's thumbnails
 * (`POST /kymographs/videos/:id/previews`). ONE job runs at a time in the
 * whole process, and a (container, channel) already queued is not queued
 * again; one asked for while it runs runs once more when it ends (the second
 * run finds what the first stored and costs the ML only what changed). Every
 * ML request goes through the kymograph ML gate as 'background'
 * (`kymographMlGate.ts`), so an editor request waits at most for the one
 * chunk in flight.
 *
 * ONE batch item per microtubule gives both parts: the ML's batch endpoint
 * runs the same `_finish_kymograph` per item as the single one, so an item
 * with `detect_velocity` and `include_raw` answers the picture, its raw
 * samples and KymoButler's trajectories, and the frames are decoded once per
 * chunk of 60 rather than once per microtubule (60 microtubules x 300 frames:
 * 186.2 s one by one, 13.2 s batched, measured 2026-09-01, see
 * `buildKymographBatch`). The picture is drawn in the channel's display
 * colour, which the editor asks for unless its user picked another; another
 * colour is drawn from the raw samples on request.
 *
 * The trajectories are stored only for a microtubule without a saved set: a
 * saved set is measured on request. The sets are read as stored (not
 * reconciled: that writes), so a set the next reconcile would orphan still
 * counts here, and its microtubule's trajectories are computed on its first
 * open instead.
 *
 * Files are named by geometry, not trackId (`kymographRenderStore.ts`): a
 * tracking pass mints new trackIds but leaves an unchanged microtubule's files
 * valid, and two microtubules of identical geometry share one computation.
 * The track index and the frame stamp are read BEFORE the ML reads the
 * frames, and the job checks that the segmentations did not change between
 * the index and the polygons it sends; after every chunk it reads both
 * stamps again. Frame files rewritten meanwhile: the chunk is dropped, as
 * its files would name pixels the ML did not read. Segmentations changed
 * meanwhile (a tracking pass, an edit): the chunk is kept, its geometry is
 * the one its names say, but the rest of the job would compute a state that
 * is gone; the job stops and runs again `KYMO_STORE_REQUEUE_DELAY_MS` later
 * on what is current.
 *
 * A chunk the ML did not answer (the batch threw, or every item failed) stops
 * the job: the ML is down, restarting or overloaded, and the remaining chunks
 * would fail the same way. The (container, channel) runs again after a
 * back-off that doubles with every such stop, from
 * `KYMO_STORE_FAILURE_BACKOFF_MS` to `KYMO_STORE_MAX_BACKOFF_MS`, and a
 * request meanwhile does not queue it sooner. A part that failed alone is not
 * tried again for the same growing back-off, kept per version, so a re-minted
 * trackId does not reset it. Both are in memory and start over with the
 * process. Failures never reach a request.
 */

import { prisma } from '../../db/prismaClient';
import { logger } from '../../utils/logger';
import {
  DEFAULT_INTENSITY_WIDTH,
  buildKymographBatch,
  kymographFlatFieldStamp,
  type KymographBatchOutcome,
  type KymographServiceInput,
} from '../kymographService';
import {
  loadKymographContainerContext,
  loadKymographContainerRow,
} from './kymographContext';
import { toChannelDtos } from './kymographCatalog';
import { resolvePreviewColour } from './kymographPreviewPaths';
import { kymographAnswerVersion } from './kymographMlVersion';
import {
  channelFrameStamp,
  hasStoredPart,
  invalidateChannelFrameStamps,
  kymographStoreFileName,
  kymographStoreVersion,
  pruneStore,
  storePartVersion,
  toStoredPart,
  writeStoredPart,
  type KymoStorePart,
  type KymoStoreTarget,
} from './kymographRenderStore';
import { containerStamp, getTrackIndex, trackGeometryHash } from './trackIndex';

const LOG_CONTEXT = 'KymographStore';

/** Microtubules per ML batch request of pictures only: the thumbnail job's
 *  chunk (`KYMO_PREVIEW_BATCH_ITEMS` in `kymographPreviewService.ts`, which
 *  says why 60), so both jobs decode a channel's frames the same number of
 *  times. Not imported from there: that module reaches the socket server. */
export const KYMO_STORE_BATCH_ITEMS = 60;

/** Microtubules per ML batch request with detection: KymoButler runs per
 *  item, so a chunk of 60 holds the one ML permit for several times as long,
 *  and an editor request waits behind the chunk in flight (`kymographMlGate`).
 *  A third of the picture chunk; the frames are decoded once per chunk. */
export const KYMO_STORE_DETECT_BATCH_ITEMS = 20;

/** The first back-off after a failure, of a part or of a whole job (a chunk
 *  the ML did not answer); each further failure doubles it, up to
 *  `KYMO_STORE_MAX_BACKOFF_MS`. As the thumbnails
 *  (`KYMO_PREVIEW_FAILURE_BACKOFF_MS`): an ML outage or a microtubule that
 *  always fails is not recomputed on every page view. */
export const KYMO_STORE_FAILURE_BACKOFF_MS = 10 * 60_000;
export const KYMO_STORE_MAX_BACKOFF_MS = 6 * 60 * 60_000;

/** A job that stopped because the segmentations changed under it runs again
 *  this much later: a user saving edit after edit does not restart it on
 *  every save. */
export const KYMO_STORE_REQUEUE_DELAY_MS = 30_000;

/** Above this many remembered failures the expired ones are dropped. */
const FAILURE_MAP_SWEEP_SIZE = 5000;

/** How a job ended: everything it could do, done; stopped because what it
 *  computes changed; stopped because the ML did not answer a chunk. */
type JobOutcome = 'done' | 'changed' | 'failed';

interface Backoff {
  failures: number;
  until: number;
}

/** Remember one more failure under `key`; answers the back-off it set. */
function growBackoff(
  map: Map<string, Backoff>,
  key: string,
  now: number
): number {
  if (map.size >= FAILURE_MAP_SWEEP_SIZE) {
    for (const [k, b] of map) {
      if (b.until <= now) {
        map.delete(k);
      }
    }
  }
  const failures = (map.get(key)?.failures ?? 0) + 1;
  const delay = Math.min(
    KYMO_STORE_FAILURE_BACKOFF_MS * 2 ** (failures - 1),
    KYMO_STORE_MAX_BACKOFF_MS
  );
  map.set(key, { failures, until: now + delay });
  return delay;
}

const PARTS: readonly KymoStorePart[] = ['image', 'auto'];

interface StoreJob {
  key: string;
  containerId: string;
  channel: string;
}

/** One microtubule's missing parts. */
interface Work {
  target: KymoStoreTarget;
  parts: KymoStorePart[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class KymographStoreService {
  private readonly queue: StoreJob[] = [];
  private running: string | null = null;
  /** The running key was asked for again while it ran. */
  private runAgain = false;
  /** `${containerId}:${channel}:${version}:${part}` -> its failures. */
  private readonly partBackoff = new Map<string, Backoff>();
  /** `${containerId}:${channel}` -> the job's failed chunks in a row. */
  private readonly jobBackoff = new Map<string, Backoff>();
  /** Jobs that a timer queues: a request meanwhile does not. */
  private readonly scheduled = new Set<string>();

  /** `now` and `schedule` are a test clock and timer; the singleton uses the
   *  real ones (an unref'd timer, which never keeps the process alive). */
  constructor(
    private readonly now: () => number = Date.now,
    private readonly schedule: (run: () => void, ms: number) => void = (
      run,
      ms
    ) => {
      setTimeout(run, ms).unref();
    }
  ) {}

  status(): { queued: number; running: string | null; scheduled: number } {
    return {
      queued: this.queue.length,
      running: this.running,
      scheduled: this.scheduled.size,
    };
  }

  /** Queue the store of one channel of a container. Never throws; the job
   *  runs later. A job that waits for its back-off or its delayed rerun is
   *  queued by that timer, not here. */
  request(containerId: string, channel: string): void {
    const key = `${containerId}:${channel}`;
    if (this.scheduled.has(key)) {
      return;
    }
    if (this.running === key) {
      this.runAgain = true;
    } else if (!this.queue.some(job => job.key === key)) {
      this.queue.push({ key, containerId, channel });
      void this.pump();
    }
  }

  /** Queue the job again `ms` from now. */
  private requeueLater(job: StoreJob, ms: number): void {
    if (this.scheduled.has(job.key)) {
      return;
    }
    this.scheduled.add(job.key);
    this.schedule(() => {
      this.scheduled.delete(job.key);
      this.request(job.containerId, job.channel);
    }, ms);
  }

  /** Queue the store of every channel the container declares: after a
   *  tracking pass (`trackerService.ts`), so the render path's kept frame
   *  stamps of the container are dropped too. */
  async requestContainer(containerId: string): Promise<void> {
    invalidateChannelFrameStamps(containerId);
    const row = await loadKymographContainerRow(containerId);
    for (const { name } of toChannelDtos(row.channels)) {
      this.request(containerId, name);
    }
  }

  /** Per version, not per trackId: a tracking pass re-mints every trackId,
   *  and a part that keeps failing would start over after each. */
  private failureKey(target: KymoStoreTarget, part: KymoStorePart): string {
    return `${target.container.id}:${target.channel}:${storePartVersion(
      target,
      part
    )}:${part}`;
  }

  private isBackedOff(target: KymoStoreTarget, part: KymoStorePart): boolean {
    const backoff = this.partBackoff.get(this.failureKey(target, part));
    return backoff !== undefined && backoff.until > this.now();
  }

  private async pump(): Promise<void> {
    if (this.running !== null) {
      return;
    }
    const job = this.queue.shift();
    if (!job) {
      return;
    }
    this.running = job.key;
    this.runAgain = false;
    let outcome: JobOutcome = 'done';
    try {
      outcome = await this.runJob(job);
    } catch (error) {
      // The container's rows could not be read (a deleted container, the
      // database): nothing reached the ML, and a request queues it again.
      logger.warn('Kymograph store job failed', LOG_CONTEXT, {
        containerId: job.containerId,
        channel: job.channel,
        error: errorMessage(error),
      });
    } finally {
      const again = this.runAgain;
      this.running = null;
      this.runAgain = false;
      if (outcome === 'failed') {
        const delay = growBackoff(this.jobBackoff, job.key, this.now());
        logger.warn('Kymograph store job stopped: ML did not answer', LOG_CONTEXT, {
          containerId: job.containerId,
          channel: job.channel,
          failures: this.jobBackoff.get(job.key)?.failures,
          retryInMs: delay,
        });
        this.requeueLater(job, delay);
      } else if (outcome === 'changed') {
        this.requeueLater(job, KYMO_STORE_REQUEUE_DELAY_MS);
      } else {
        this.jobBackoff.delete(job.key);
        if (again && !this.queue.some(j => j.key === job.key)) {
          this.queue.push(job);
        }
      }
      void this.pump();
    }
  }

  /** The microtubules of the channel that have a saved set. */
  private async tracksWithSet(
    containerId: string,
    channel: string
  ): Promise<Set<string>> {
    const sets = await prisma.kymographTrajectorySet.findMany({
      where: { containerId, channel, status: { not: 'orphaned' } },
      select: { trackId: true },
    });
    return new Set(sets.map(s => s.trackId));
  }

  private async runJob({ containerId, channel }: StoreJob): Promise<JobOutcome> {
    const started = this.now();
    // Wall clock, as file mtimes are: the prune spares what is newer.
    const startedAt = Date.now();
    const row = await loadKymographContainerRow(containerId);
    const declared = toChannelDtos(row.channels).map(c => c.name);
    if (declared.length > 0 && !declared.includes(channel)) {
      return 'done';
    }
    const answerVersion = await kymographAnswerVersion();
    if (!answerVersion) {
      logger.info('Kymograph store skipped: no ML answer version', LOG_CONTEXT, {
        containerId,
        channel,
      });
      return 'done';
    }
    // Index and frame stamp first, the pixels after: see the module comment.
    const index = await getTrackIndex(containerId);
    const frameStamp = await channelFrameStamp(row, index.frames, channel, {
      fresh: true,
    });
    const withSet = await this.tracksWithSet(containerId, channel);
    // What the auto parts' requests send as `flat_field`: part of their
    // version (`storePartVersion`). One read per job; the sidecar is written
    // once, at upload.
    const { stamp: flatField, profileId: flatFieldProfileId } =
      await kymographFlatFieldStamp(row, channel);

    const keep = new Set<string>();
    const work: Work[] = [];
    const versions = new Set<string>();
    for (const { trackId } of index.tracks) {
      const version = kymographStoreVersion({
        geometryHash: trackGeometryHash(index, trackId),
        channel,
        frameStamp,
        container: row,
        answerVersion,
      });
      const target: KymoStoreTarget = {
        container: row,
        trackId,
        channel,
        version,
        answerVersion,
        frameStamp,
        flatField,
        flatFieldProfileId,
      };
      const parts: KymoStorePart[] = [];
      for (const part of PARTS) {
        const partVersion = storePartVersion(target, part);
        keep.add(kymographStoreFileName(partVersion, part));
        if (
          (part === 'image' || !withSet.has(trackId)) &&
          !versions.has(`${partVersion}:${part}`) &&
          !this.isBackedOff(target, part) &&
          !(await hasStoredPart(target, part))
        ) {
          parts.push(part);
          versions.add(`${partVersion}:${part}`);
        }
      }
      if (parts.length > 0) {
        work.push({ target, parts });
      }
    }

    let stored = 0;
    let failed = 0;
    let mlChunks = 0;
    const stop = (outcome: JobOutcome): JobOutcome => {
      logger.info('Kymograph store stopped', LOG_CONTEXT, {
        containerId,
        channel,
        outcome,
        stored,
        failed,
        mlChunks,
        elapsedMs: this.now() - started,
      });
      return outcome;
    };
    if (work.length > 0) {
      const context = await loadKymographContainerContext(containerId);
      // The polygons the ML is sent are read after the index: they are its
      // geometry only if no segmentation was written in between.
      if ((await containerStamp(containerId)).stamp !== index.stamp) {
        return stop('changed');
      }
      const colour = resolvePreviewColour(row.channels, channel);
      // Pictures first: they are what an opened microtubule shows first.
      const pictures = work.filter(w => !w.parts.includes('auto'));
      const detections = work.filter(w => w.parts.includes('auto'));
      const chunks: Work[][] = [];
      for (let i = 0; i < pictures.length; i += KYMO_STORE_BATCH_ITEMS) {
        chunks.push(pictures.slice(i, i + KYMO_STORE_BATCH_ITEMS));
      }
      for (let i = 0; i < detections.length; i += KYMO_STORE_DETECT_BATCH_ITEMS) {
        chunks.push(detections.slice(i, i + KYMO_STORE_DETECT_BATCH_ITEMS));
      }
      for (const chunk of chunks) {
        mlChunks++;
        let outcomes: KymographBatchOutcome[];
        try {
          outcomes = await buildKymographBatch(
            chunk.map(w => storeInput(w, containerId, channel, colour, context)),
            { priority: 'background' }
          );
        } catch (error) {
          logger.warn('Kymograph store chunk failed', LOG_CONTEXT, {
            containerId,
            channel,
            items: chunk.length,
            error: errorMessage(error),
          });
          return stop('failed');
        }
        // Every item failed: the ML is down or overloaded, or the chunk is
        // one microtubule that fails. Each part is remembered as failed (so
        // a lone bad microtubule is skipped by the rerun), and the job stops.
        const answered = chunk.some((_, i) => outcomes[i]?.result);
        // What the names say, checked again now that the ML has read them.
        let segmentationsAfter: string | null = null;
        if (answered) {
          const [after, framesAfter] = await Promise.all([
            containerStamp(containerId),
            channelFrameStamp(row, index.frames, channel, { fresh: true }),
          ]);
          if (framesAfter !== frameStamp) {
            return stop('changed');
          }
          segmentationsAfter = after.stamp;
        }
        for (let i = 0; i < chunk.length; i++) {
          const { target, parts } = chunk[i];
          const outcome = outcomes[i];
          for (const part of parts) {
            try {
              const result = outcome?.result;
              if (!result) {
                throw outcome?.error ?? new Error('the ML answered nothing');
              }
              const file = toStoredPart(part, target, result, colour);
              if (!file) {
                throw new Error(
                  result.velocityError
                    ? `detection failed: ${result.velocityError}`
                    : 'the answer is not storable'
                );
              }
              await writeStoredPart(target, file);
              stored++;
              this.partBackoff.delete(this.failureKey(target, part));
            } catch (error) {
              failed++;
              growBackoff(
                this.partBackoff,
                this.failureKey(target, part),
                this.now()
              );
              logger.warn('Kymograph store part failed', LOG_CONTEXT, {
                containerId,
                channel,
                trackId: target.trackId,
                part,
                error: errorMessage(error),
              });
            }
          }
        }
        if (!answered) {
          logger.warn('Kymograph store chunk failed', LOG_CONTEXT, {
            containerId,
            channel,
            items: chunk.length,
            error: errorMessage(outcomes[0]?.error ?? 'no answer'),
          });
          return stop('failed');
        }
        if (segmentationsAfter !== index.stamp) {
          return stop('changed');
        }
      }
    }

    let pruned = 0;
    try {
      pruned = await pruneStore(row, channel, keep, startedAt);
    } catch (error) {
      logger.warn('Kymograph store prune failed', LOG_CONTEXT, {
        containerId,
        channel,
        error: errorMessage(error),
      });
    }

    logger.info('Kymograph store filled', LOG_CONTEXT, {
      containerId,
      channel,
      tracks: index.tracks.length,
      withSet: withSet.size,
      stored,
      failed,
      mlChunks,
      pruned,
      elapsedMs: this.now() - started,
    });
    return 'done';
  }
}

/** The batch item that answers a microtubule's missing parts: the editor's
 *  default line, detection at its default settings when the trajectories
 *  are missing, the raw samples when the picture is. */
function storeInput(
  { target, parts }: Work,
  containerId: string,
  channel: string,
  colour: string | null,
  context: Awaited<ReturnType<typeof loadKymographContainerContext>>
): KymographServiceInput {
  const detect = parts.includes('auto');
  return {
    videoContainerId: containerId,
    trackId: target.trackId,
    sourceChannel: channel,
    channelColor: colour ?? undefined,
    detectVelocity: detect,
    ...(detect
      ? { intensityWidth: DEFAULT_INTENSITY_WIDTH, minIntensityMinusBg: 0 }
      : {}),
    ...(parts.includes('image') ? { includeRaw: true } : {}),
    includeCsv: false,
    containerContext: context,
  };
}

export const kymographStoreService = new KymographStoreService();
