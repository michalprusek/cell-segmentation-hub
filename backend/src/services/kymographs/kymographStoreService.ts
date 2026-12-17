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
 * The track index and the frame stamp are read BEFORE the ML reads the
 * frames, so a file is named after geometry and pixels at least as old as
 * what it holds: an edit meanwhile names a version nobody asks for, and the
 * next job prunes it.
 *
 * Failures are logged per microtubule and part, remembered for
 * `KYMO_STORE_FAILURE_BACKOFF_MS` per version, and never reach a request.
 */

import { prisma } from '../../db/prismaClient';
import { logger } from '../../utils/logger';
import {
  DEFAULT_INTENSITY_WIDTH,
  buildKymographBatch,
  type KymographBatchOutcome,
  type KymographServiceInput,
} from '../kymographService';
import {
  loadKymographContainerContext,
  loadKymographContainerRow,
} from './kymographContext';
import { toChannelDtos } from './kymographCatalog';
import { resolvePreviewColour } from './kymographPreviewPaths';
import {
  channelFrameStamp,
  hasStoredPart,
  kymographStoreFileName,
  kymographStoreVersion,
  pruneStore,
  toStoredPart,
  writeStoredPart,
  type KymoStorePart,
  type KymoStoreTarget,
} from './kymographRenderStore';
import { getTrackIndex, trackGeometryHash } from './trackIndex';

const LOG_CONTEXT = 'KymographStore';

/** Microtubules per ML batch request: the thumbnail job's chunk
 *  (`KYMO_PREVIEW_BATCH_ITEMS` in `kymographPreviewService.ts`, which says why
 *  60), so both jobs decode a channel's frames the same number of times.
 *  Not imported from there: that module reaches the socket server. */
export const KYMO_STORE_BATCH_ITEMS = 60;

/** A part that failed is not tried again for this long, per version, as the
 *  thumbnails (`KYMO_PREVIEW_FAILURE_BACKOFF_MS`): an ML outage or a
 *  microtubule that always fails is not recomputed on every page view. */
export const KYMO_STORE_FAILURE_BACKOFF_MS = 10 * 60_000;

/** Above this many remembered failures the expired ones are dropped. */
const FAILURE_MAP_SWEEP_SIZE = 5000;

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
  /** `${containerId}:${channel}:${trackId}:${version}:${part}` -> retry not
   *  before. */
  private readonly failedUntil = new Map<string, number>();

  /** `now` is a test clock; the singleton uses the real one. */
  constructor(private readonly now: () => number = Date.now) {}

  status(): { queued: number; running: string | null } {
    return { queued: this.queue.length, running: this.running };
  }

  /** Queue the store of one channel of a container. Never throws; the job
   *  runs later. */
  request(containerId: string, channel: string): void {
    const key = `${containerId}:${channel}`;
    if (this.running === key) {
      this.runAgain = true;
    } else if (!this.queue.some(job => job.key === key)) {
      this.queue.push({ key, containerId, channel });
      void this.pump();
    }
  }

  /** Queue the store of every channel the container declares. */
  async requestContainer(containerId: string): Promise<void> {
    const row = await loadKymographContainerRow(containerId);
    for (const { name } of toChannelDtos(row.channels)) {
      this.request(containerId, name);
    }
  }

  private failureKey(target: KymoStoreTarget, part: KymoStorePart): string {
    return `${target.container.id}:${target.channel}:${target.trackId}:${target.version}:${part}`;
  }

  private isBackedOff(target: KymoStoreTarget, part: KymoStorePart): boolean {
    const until = this.failedUntil.get(this.failureKey(target, part));
    return until !== undefined && until > this.now();
  }

  private rememberFailure(target: KymoStoreTarget, part: KymoStorePart): void {
    const now = this.now();
    if (this.failedUntil.size >= FAILURE_MAP_SWEEP_SIZE) {
      for (const [k, until] of this.failedUntil) {
        if (until <= now) {
          this.failedUntil.delete(k);
        }
      }
    }
    this.failedUntil.set(
      this.failureKey(target, part),
      now + KYMO_STORE_FAILURE_BACKOFF_MS
    );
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
    try {
      await this.runJob(job);
    } catch (error) {
      logger.warn('Kymograph store job failed', LOG_CONTEXT, {
        containerId: job.containerId,
        channel: job.channel,
        error: errorMessage(error),
      });
    } finally {
      const again = this.runAgain;
      this.running = null;
      this.runAgain = false;
      if (again && !this.queue.some(j => j.key === job.key)) {
        this.queue.push(job);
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

  private async runJob({ containerId, channel }: StoreJob): Promise<void> {
    const started = this.now();
    const row = await loadKymographContainerRow(containerId);
    const declared = toChannelDtos(row.channels).map(c => c.name);
    if (declared.length > 0 && !declared.includes(channel)) {
      return;
    }
    // Index and frame stamp first, the pixels after: see the module comment.
    const index = await getTrackIndex(containerId);
    const frameStamp = await channelFrameStamp(row, index.frames, channel);
    const withSet = await this.tracksWithSet(containerId, channel);

    const keep = new Set<string>();
    const work: Work[] = [];
    for (const { trackId } of index.tracks) {
      const target: KymoStoreTarget = {
        container: row,
        trackId,
        channel,
        version: kymographStoreVersion({
          geometryHash: trackGeometryHash(index, trackId),
          channel,
          frameStamp,
          container: row,
        }),
      };
      const parts: KymoStorePart[] = [];
      for (const part of PARTS) {
        keep.add(kymographStoreFileName(trackId, target.version, part));
        if (
          (part === 'image' || !withSet.has(trackId)) &&
          !this.isBackedOff(target, part) &&
          !(await hasStoredPart(target, part))
        ) {
          parts.push(part);
        }
      }
      if (parts.length > 0) {
        work.push({ target, parts });
      }
    }

    let stored = 0;
    let failed = 0;
    let mlChunks = 0;
    if (work.length > 0) {
      const context = await loadKymographContainerContext(containerId);
      const colour = resolvePreviewColour(row.channels, channel);
      for (let start = 0; start < work.length; start += KYMO_STORE_BATCH_ITEMS) {
        const chunk = work.slice(start, start + KYMO_STORE_BATCH_ITEMS);
        mlChunks++;
        let outcomes: KymographBatchOutcome[];
        try {
          outcomes = await buildKymographBatch(
            chunk.map(w => storeInput(w, containerId, channel, colour, context)),
            { priority: 'background' }
          );
        } catch (error) {
          // A thrown batch fails its own chunk only.
          outcomes = chunk.map(() => ({
            error: error instanceof Error ? error : new Error(String(error)),
          }));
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
              this.failedUntil.delete(this.failureKey(target, part));
            } catch (error) {
              failed++;
              this.rememberFailure(target, part);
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
      }
    }

    let pruned = 0;
    try {
      pruned = await pruneStore(row, channel, keep);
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
