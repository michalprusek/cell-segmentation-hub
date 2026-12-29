/**
 * Kymograph thumbnails of tracked microtubules, one job per (container,
 * channel).
 *
 * ONE job runs at a time in the whole process, first come first served, and a
 * (container, channel) that is already queued or running is not queued again.
 * Each chunk is announced as soon as it is written, and the first one holds
 * the cards a section shows (`KYMO_PREVIEW_SHOWN_ITEMS`). A job that has more
 * to render after a chunk while a key waits that has not had a turn yet ends
 * its turn there and goes to the back of the queue; its next turn recomputes
 * what is missing. So every section of a project page gets its shown cards
 * after one chunk per section queued before it, not after every microtubule
 * of those videos, and a job takes one extra turn (one more read of the
 * index and the container's polygons) per key that arrives while it runs,
 * not one per chunk.
 *
 * The ML service renders kymographs on a one-worker executor
 * (`_KYMOGRAPH_EXECUTOR` in `tracker_kymograph.py`), and every batch a job
 * sends goes through the kymograph ML gate as 'preview'
 * (`kymographMlGate.ts`): after the editor's requests, before exports and the
 * kymograph store's prefill. So an editor request waits at most for the one
 * chunk already in flight, never for a whole job. From a request that finds
 * a shown card missing until that job's shown chunk has been through the ML,
 * the job also holds background ML work (`holdBackgroundForShownPreviews`,
 * taken again when its turn starts, so the cap counts from there), and the
 * prefill's chunks do not take turns with it; the rest of the job holds
 * nothing.
 *
 * One exception to the de-duplication: a request that arrives while its key
 * runs and needs a file that job never planned (an MT edited, a trackId
 * re-minted or the container row changed after the job read the index)
 * queues the key once more when that job ends. Without it nothing would
 * render the new version, and that job's event, naming the old version's URL,
 * would put the old thumbnail back on a list that had already fetched the new
 * one. The extra job recomputes what is missing, so the ML sees only that.
 *
 * A job reads the track index BEFORE the frames' rows. The file is named
 * after the index's geometry, so pixels read afterwards are at least as new
 * as that name, never older; the other order could store old pixels under a
 * new name, and nothing would ever re-render them.
 *
 * Failures are logged per track and never reach a request: the route only
 * learns whether something was queued.
 */

import type { Dirent } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { randomBytes } from 'crypto';
import { logger } from '../../utils/logger';
import { SHARP_INPUT_LIMITS } from '../../constants/imageLimits';
import { WebSocketEvent } from '../../types/websocket';
import type {
  KymographPreviewsUpdatedData,
  KymoPreviewRequestResult,
} from '../../types/kymograph';
import { WebSocketService } from '../websocketService';
import {
  buildKymographBatch,
  framesWithoutChannel,
  ML_BATCH_MAX_OUTPUT_PIXELS,
  type KymographBatchOutcome,
} from '../kymographService';
import {
  loadKymographContainerContext,
  loadKymographContainerRow,
  type KymographContainerContext,
} from './kymographContext';
import { getTrackIndex, trackGeometryHash, type TrackIndex } from './trackIndex';
import { toChannelDtos } from './kymographCatalog';
import {
  KYMO_PREVIEW_VERSION_PATTERN,
  hasStandIns,
  kymographPreviewAbsPath,
  kymographPreviewChannelDirKey,
  kymographPreviewDirKey,
  kymographPreviewFileKey,
  kymographPreviewUrl,
  kymographPreviewVersion,
  resolvePreviewColour,
} from './kymographPreviewPaths';
import { isKymographStoreFileName } from './kymographRenderStore';
import { holdBackgroundForShownPreviews } from './kymographMlGate';

/** ≤ 256 px on the long side. The spec leaves the size to the builder; the
 *  kymograph is fitted inside (`fit: 'inside'`) and never enlarged. */
export const KYMO_PREVIEW_MAX_PX = 256;

/**
 * Tracks per ML batch request of a render job.
 *
 * DEVIATION from spec §7.7 ('one background /kymograph/batch job (one frame
 * decode per video)'): the ML refuses more than 64 items per request
 * (`_BATCH_MAX_ITEMS = 64` in `tracker_kymograph.py`) and more than 3 840 000
 * output pixels (`_BATCH_MAX_OUTPUT_PIXELS`), so a job over N tracked MTs
 * sends ceil(N/60) chunks and the ML decodes each frame of the channel once
 * per chunk: 148 MTs → 3 decodes per frame per (container, channel).
 * `buildKymographBatch` splits a chunk further when its output exceeds the
 * pixel budget (`kymographService.ts`, `ML_BATCH_MAX_OUTPUT_PIXELS`), so
 * ceil(N/60) is the floor, not the ceiling. 60 is the export's chunk
 * (`KYMOGRAPH_BATCH_MAX_ITEMS`), so both paths decode the same.
 * Measured 2026-12-03 in production on the E2E clone (300 frames, 148 tracked
 * MTs, channel 488 nm): one (container, channel) job took 32 923 ms
 * (`elapsedMs`), 148 rendered, 0 failed, mlChunks 3 but 5 ML requests (49 + 11,
 * 49 + 11 and 28 items: each 60-item chunk was split once by the pixel
 * budget), so each of the 300 frames was decoded 5 times (1 500 decodes).
 * The same job on the throwaway stack (CPU-only ML, 2 CPUs): 38 269 ms, the
 * same 5 requests: the job runs no KymoButler (image mode), and the GPU of
 * the production ML made it only 14 % faster.
 */
export const KYMO_PREVIEW_BATCH_ITEMS = 60;

/**
 * The cards a section of the project page shows before "Show more"
 * (`KYMO_CARDS_PER_PAGE` in `src/components/project/kymographs/
 * kymographProjectView.ts`): the first tracks of the index, in its order,
 * which is the order of both the cards and `missing`. A job sends these in
 * its first request, so the section fills after that request instead of after
 * the whole job (282 microtubules took 23 s in production on 2026-12-18).
 * That first chunk is the remainder of N / `KYMO_PREVIEW_BATCH_ITEMS`, grown
 * to hold the shown cards, so a job still makes ceil(N / 60) chunks: when the
 * rows are not cached yet, every ML request decodes all the channel's frames
 * once more (the ML's "kymograph batch" log line counts a decode per frame
 * for every request), which costs more than the up to 30 extra items in the
 * first one. The remainder is cut back to what fits ONE request of
 * `buildKymographBatch` (its output-pixel budget, frames x columns per
 * item): split, the shown cards would wait for a second decode. Any chunk
 * may still be split by that budget into more requests, as before.
 */
export const KYMO_PREVIEW_SHOWN_ITEMS = 30;

/** A track whose thumbnail failed to render is not re-batched for this long.
 *  Mirrors `FAILURE_BACKOFF_MS` of the image previews
 *  (`previews/previewService.ts`), so an ML outage or a track that always
 *  fails is not re-rendered on every page view; `requestRender` can then
 *  answer `{ queued: false, missing > 0 }`. Keyed by version, so a track
 *  that changed is tried again at once. */
export const KYMO_PREVIEW_FAILURE_BACKOFF_MS = 10 * 60_000;

/** Above this many remembered failures the expired ones are dropped. */
const FAILURE_MAP_SWEEP_SIZE = 5000;

type ContainerRow = KymographContainerContext['container'];

/** The file a track's thumbnail has under the current version. */
interface CurrentPreview {
  trackId: string;
  version: string;
  filePath: string;
}

interface RenderJob {
  key: string;
  containerId: string;
  channel: string;
  /** True from a request that found a shown card missing until the job's turn
   *  starts: a running job hands the slot over to it after a chunk. */
  fresh: boolean;
  /** Releases the job's hold on background ML work, while it has one. */
  releaseHold: (() => void) | null;
}

const LOG_CONTEXT = 'KymographPreviews';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A directory's entries; none when it does not exist. */
async function listDir(dir: string): Promise<Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

/** Ends a job's hold on background ML work, if it still has one. */
function releaseHold(job: RenderJob): void {
  const release = job.releaseHold;
  job.releaseHold = null;
  release?.();
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export class KymographPreviewService {
  private readonly queue: RenderJob[] = [];
  private running: string | null = null;
  /** The files the running job renders; null until it has read the index. */
  private runningPlan: Set<string> | null = null;
  /** The files requests for the running key asked for while it ran. */
  private readonly runningNeeds = new Set<string>();
  /** `${containerId}:${channel}:${trackId}:${version}` -> retry not before. */
  private readonly failedUntil = new Map<string, number>();

  /** `now` is a test clock; the singleton uses the real one. */
  constructor(private readonly now: () => number = Date.now) {}

  status(): { queued: number; running: string | null } {
    return { queued: this.queue.length, running: this.running };
  }

  /**
   * Queue a render of the channel's missing thumbnails. Answers how many are
   * missing and whether a job will render them; the job itself runs later.
   */
  async requestRender(
    containerId: string,
    channel: string
  ): Promise<KymoPreviewRequestResult> {
    const row = await loadKymographContainerRow(containerId);
    const index = await getTrackIndex(containerId);
    const missing = await this.missingOf(
      this.currentPreviews(row, index, channel)
    );
    if (missing.length === 0) {
      return { queued: false, missing: 0 };
    }
    if (
      framesWithoutChannel(
        row.channels,
        channel,
        index.frames.map(f => f.imageId)
      ) > 0
    ) {
      // No kymograph can be drawn (`KymographChannelCoverageError`): the cards
      // say "No preview" instead of waiting for one.
      return { queued: false, missing: missing.length };
    }
    // Backed-off tracks still count as missing; they only queue nothing.
    const renderable = missing.filter(
      p => !this.isBackedOff(containerId, channel, p)
    );
    if (renderable.length === 0) {
      return { queued: false, missing: missing.length };
    }
    const key = `${containerId}:${channel}`;
    const shownIds = new Set(
      index.tracks.slice(0, KYMO_PREVIEW_SHOWN_ITEMS).map(tr => tr.trackId)
    );
    const shownMissing = renderable.some(p => shownIds.has(p.trackId));
    if (this.running === key) {
      // Checked against the job's plan when it ends (see pump): the job may
      // not have read the index yet.
      for (const p of renderable) {
        this.runningNeeds.add(p.filePath);
      }
    } else if (!this.queue.some(job => job.key === key)) {
      // Background ML work is held only for a section that waits for cards.
      this.queue.push({
        key,
        containerId,
        channel,
        fresh: shownMissing,
        releaseHold: shownMissing ? holdBackgroundForShownPreviews() : null,
      });
      void this.pump();
    }
    return { queued: true, missing: missing.length };
  }

  /**
   * The thumbnail file to serve for a track.
   *
   * `current` = the file served is exactly `requestedVersion`
   * (content-addressed, so the route may send it `immutable`); `false` when
   * another or no version was requested and the CURRENT version was served
   * instead (the route then sends `private, no-cache`). On the
   * content-addressed fast path the track index is not read.
   *
   * null when the track is not in the index or its current version has not
   * been rendered yet.
   */
  async resolvePreviewFile(
    containerId: string,
    trackId: string,
    channel: string,
    requestedVersion: string | null
  ): Promise<{ filePath: string; version: string; current: boolean } | null> {
    const row = await loadKymographContainerRow(containerId);
    // Only a value that passes the pattern ever becomes part of a path.
    if (
      requestedVersion !== null &&
      KYMO_PREVIEW_VERSION_PATTERN.test(requestedVersion)
    ) {
      const filePath = kymographPreviewAbsPath(
        kymographPreviewFileKey(
          row.projectId,
          row.id,
          channel,
          trackId,
          requestedVersion
        )
      );
      if (await fileExists(filePath)) {
        return { filePath, version: requestedVersion, current: true };
      }
    }

    const index = await getTrackIndex(containerId);
    if (!index.tracks.some(t => t.trackId === trackId)) {
      return null;
    }
    const preview = this.previewOf(
      row,
      index,
      channel,
      resolvePreviewColour(row.channels, channel),
      trackId
    );
    if (!(await fileExists(preview.filePath))) {
      return null;
    }
    return { filePath: preview.filePath, version: preview.version, current: false };
  }

  /** Every track's thumbnail under its current version. */
  private currentPreviews(
    row: ContainerRow,
    index: TrackIndex,
    channel: string
  ): CurrentPreview[] {
    const colour = resolvePreviewColour(row.channels, channel);
    return index.tracks.map(({ trackId }) =>
      this.previewOf(row, index, channel, colour, trackId)
    );
  }

  /** One track's thumbnail under its current version. */
  private previewOf(
    row: ContainerRow,
    index: TrackIndex,
    channel: string,
    colour: string | null,
    trackId: string
  ): CurrentPreview {
    const version = kymographPreviewVersion({
      geometryHash: trackGeometryHash(index, trackId),
      channel,
      colour,
      containerUpdatedAt: row.updatedAt,
      standIns: hasStandIns(row.channels, channel),
    });
    const filePath = kymographPreviewAbsPath(
      kymographPreviewFileKey(row.projectId, row.id, channel, trackId, version)
    );
    return { trackId, version, filePath };
  }

  private async missingOf(list: CurrentPreview[]): Promise<CurrentPreview[]> {
    const present = await Promise.all(list.map(p => fileExists(p.filePath)));
    return list.filter((_, i) => !present[i]);
  }

  private failureKey(
    containerId: string,
    channel: string,
    preview: CurrentPreview
  ): string {
    return `${containerId}:${channel}:${preview.trackId}:${preview.version}`;
  }

  private isBackedOff(
    containerId: string,
    channel: string,
    preview: CurrentPreview
  ): boolean {
    const until = this.failedUntil.get(
      this.failureKey(containerId, channel, preview)
    );
    return until !== undefined && until > this.now();
  }

  private rememberFailure(key: string): void {
    const now = this.now();
    // Bounded: expired entries go whenever the map grows past a few thousand,
    // so a project full of failing tracks cannot grow it without limit.
    if (this.failedUntil.size >= FAILURE_MAP_SWEEP_SIZE) {
      for (const [k, until] of this.failedUntil) {
        if (until <= now) {
          this.failedUntil.delete(k);
        }
      }
    }
    this.failedUntil.set(key, now + KYMO_PREVIEW_FAILURE_BACKOFF_MS);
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
    let yielded = false;
    try {
      yielded = await this.runJob(job);
    } catch (error) {
      logger.warn('Kymograph preview job failed', LOG_CONTEXT, {
        containerId: job.containerId,
        channel: job.channel,
        error: errorMessage(error),
      });
    } finally {
      // A request that needs a file this job never planned gets one more run
      // of the key (see the module comment); a true duplicate gets none.
      const plan = this.runningPlan;
      const unplanned = [...this.runningNeeds].some(f => !plan?.has(f));
      this.running = null;
      this.runningPlan = null;
      this.runningNeeds.clear();
      if (unplanned) {
        // Its new versions' shown cards may be missing: a fresh job again.
        // The new hold is taken before the old one goes, so no background
        // chunk slips in between.
        const previous = job.releaseHold;
        job.fresh = true;
        job.releaseHold = holdBackgroundForShownPreviews();
        previous?.();
      } else {
        releaseHold(job);
      }
      if (unplanned || yielded) {
        this.queue.push(job);
      }
      void this.pump();
    }
  }

  /** One turn of a job. Answers true when it stopped after a chunk because a
   *  key that has not had a turn waits, with more of its own still to render:
   *  the caller queues it again. */
  private async runJob(job: RenderJob): Promise<boolean> {
    const { containerId, channel } = job;
    if (job.fresh) {
      // The hold's cap counts from the turn, not from the request: a section
      // queued behind others keeps it until its own shown chunk.
      const previous = job.releaseHold;
      job.releaseHold = holdBackgroundForShownPreviews();
      previous?.();
    }
    job.fresh = false;
    const started = this.now();
    const row = await loadKymographContainerRow(containerId);
    const index = await getTrackIndex(containerId);
    const current = this.currentPreviews(row, index, channel);
    // Recomputed: an earlier job may have rendered some, and a track that
    // failed since the request was queued waits out its backoff.
    const missing = (await this.missingOf(current)).filter(
      p => !this.isBackedOff(containerId, channel, p)
    );
    this.runningPlan = new Set(missing.map(p => p.filePath));

    const rendered: CurrentPreview[] = [];
    let failed = 0;
    let mlChunks = 0;
    let yielded = false;
    const shownIds = new Set(
      index.tracks.slice(0, KYMO_PREVIEW_SHOWN_ITEMS).map(tr => tr.trackId)
    );
    // `missing` is in index order, so the shown ones are its prefix and the
    // first chunk holds them all.
    const shownMissing = missing.filter(p => shownIds.has(p.trackId)).length;
    if (shownMissing === 0) {
      releaseHold(job);
    }
    if (missing.length > 0) {
      // After the index, never before: see the module comment.
      const context = await loadKymographContainerContext(containerId);
      const colour = resolvePreviewColour(row.channels, channel);
      // See KYMO_PREVIEW_SHOWN_ITEMS: ceil(N / 60) chunks, the first one the
      // remainder cut to one ML request and grown to hold the shown cards.
      const per = KYMO_PREVIEW_BATCH_ITEMS;
      const remainder =
        missing.length - per * (Math.ceil(missing.length / per) - 1);
      const columns = new Map(index.tracks.map(t => [t.trackId, t.nColumns]));
      let fitsOneRequest = 0;
      let pixels = 0;
      while (fitsOneRequest < Math.min(missing.length, per)) {
        const item =
          index.frames.length *
          (columns.get(missing[fitsOneRequest].trackId) ?? 0);
        if (fitsOneRequest > 0 && pixels + item > ML_BATCH_MAX_OUTPUT_PIXELS) {
          break;
        }
        pixels += item;
        fitsOneRequest++;
      }
      const firstChunk = Math.max(
        shownMissing,
        Math.min(remainder, fitsOneRequest)
      );
      for (let start = 0; start < missing.length; ) {
        const chunk = missing.slice(
          start,
          start + (start === 0 ? firstChunk : KYMO_PREVIEW_BATCH_ITEMS)
        );
        start += chunk.length;
        mlChunks++;
        const chunkRendered: CurrentPreview[] = [];
        let outcomes: KymographBatchOutcome[];
        try {
          outcomes = await buildKymographBatch(
            chunk.map(p => ({
              videoContainerId: containerId,
              trackId: p.trackId,
              sourceChannel: channel,
              channelColor: colour ?? undefined,
              detectVelocity: false,
              includeCsv: false,
              containerContext: context,
            })),
            { priority: 'preview' }
          );
        } catch (error) {
          // A thrown batch fails its own chunk only.
          outcomes = chunk.map(() => ({
            error: error instanceof Error ? error : new Error(String(error)),
          }));
        }
        // The shown chunk has been through the ML: background work may go.
        releaseHold(job);

        for (let i = 0; i < chunk.length; i++) {
          const target = chunk[i];
          const outcome = outcomes[i];
          try {
            const pngBase64 = outcome?.result?.pngBase64;
            if (!pngBase64) {
              throw outcome?.error ?? new Error('the ML answered no image');
            }
            await this.writePreview(target.filePath, pngBase64);
            rendered.push(target);
            chunkRendered.push(target);
            this.failedUntil.delete(
              this.failureKey(containerId, channel, target)
            );
          } catch (error) {
            failed++;
            this.rememberFailure(this.failureKey(containerId, channel, target));
            logger.warn('Kymograph preview failed', LOG_CONTEXT, {
              containerId,
              channel,
              trackId: target.trackId,
              error: errorMessage(error),
            });
          }
        }

        if (chunkRendered.length > 0) {
          this.announce(row.projectId, containerId, channel, chunkRendered);
        }
        if (start < missing.length && this.queue.some(j => j.fresh)) {
          yielded = true;
          break;
        }
      }
    }

    // Pruned once, by the turn that finishes the job.
    const pruned = yielded ? 0 : await this.prune(row, channel, current);

    logger.info('Kymograph previews rendered', LOG_CONTEXT, {
      containerId,
      channel,
      tracks: index.tracks.length,
      rendered: rendered.length,
      failed,
      mlChunks,
      pruned,
      yielded,
      elapsedMs: this.now() - started,
    });
    return yielded;
  }

  /**
   * Delete what the current index no longer names: in the channel's dir every
   * file but the current version of a current track, and beside it every
   * channel dir the container no longer declares. Answers how many entries
   * went.
   *
   * Superseded versions and re-minted trackIds are removed only here: the
   * storage GC cannot compute versions without the track index. Dot files are
   * an in-flight or crashed write and are never pruned here; the storage GC
   * removes them after a day. The kymograph store's files share the channel
   * dir and are its own job's to prune (`kymographStoreService.ts`). A
   * container that declares no channels at all (a legacy row) keeps its
   * channel dirs, since nothing says which are gone.
   */
  private async prune(
    row: ContainerRow,
    channel: string,
    current: CurrentPreview[]
  ): Promise<number> {
    const keep = new Set(current.map(p => `${p.trackId}.${p.version}.png`));
    const channelDir = kymographPreviewAbsPath(
      kymographPreviewChannelDirKey(row.projectId, row.id, channel)
    );
    const stale: Array<{ entry: string; abs: string }> = [];
    try {
      for (const entry of await listDir(channelDir)) {
        if (
          !entry.name.startsWith('.') &&
          !keep.has(entry.name) &&
          !isKymographStoreFileName(entry.name)
        ) {
          stale.push({
            entry: `${channel}/${entry.name}`,
            abs: path.join(channelDir, entry.name),
          });
        }
      }
      const declared = new Set(toChannelDtos(row.channels).map(c => c.name));
      if (declared.size > 0) {
        const containerDir = kymographPreviewAbsPath(
          kymographPreviewDirKey(row.projectId, row.id)
        );
        for (const entry of await listDir(containerDir)) {
          if (entry.isDirectory() && !declared.has(entry.name)) {
            stale.push({
              entry: entry.name,
              abs: path.join(containerDir, entry.name),
            });
          }
        }
      }
    } catch (error) {
      logger.warn('Kymograph preview prune failed', LOG_CONTEXT, {
        containerId: row.id,
        channel,
        error: errorMessage(error),
      });
    }

    let pruned = 0;
    for (const { entry, abs } of stale) {
      try {
        await fs.rm(abs, { recursive: true, force: true });
        pruned++;
      } catch (error) {
        logger.warn('Kymograph preview prune failed', LOG_CONTEXT, {
          containerId: row.id,
          channel,
          entry,
          error: errorMessage(error),
        });
      }
    }
    return pruned;
  }

  /** Fit the kymograph inside the thumbnail box and write it under its final
   *  name in one rename, so a reader never sees half a file. */
  private async writePreview(
    filePath: string,
    pngBase64: string
  ): Promise<void> {
    const { default: sharp } = await import('sharp');
    const png = await sharp(Buffer.from(pngBase64, 'base64'), SHARP_INPUT_LIMITS)
      .resize({
        width: KYMO_PREVIEW_MAX_PX,
        height: KYMO_PREVIEW_MAX_PX,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmp = path.join(
      dir,
      `.${path.basename(filePath)}.${randomBytes(4).toString('hex')}.tmp`
    );
    try {
      await fs.writeFile(tmp, png);
      await fs.rename(tmp, filePath);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** One event per chunk, listing every track it rendered. */
  private announce(
    projectId: string,
    containerId: string,
    channel: string,
    rendered: CurrentPreview[]
  ): void {
    let ws: WebSocketService | null;
    try {
      ws = WebSocketService.getInstance();
    } catch {
      // No socket server (a script, or start-up): the files are still there,
      // and the next listing reports them ready.
      ws = null;
    }
    const payload: KymographPreviewsUpdatedData = {
      projectId,
      containerId,
      channel,
      previews: rendered.map(r => ({
        trackId: r.trackId,
        previewUrl: kymographPreviewUrl(containerId, r.trackId, channel, r.version),
      })),
    };
    ws?.emitToProject(projectId, WebSocketEvent.KYMOGRAPH_PREVIEWS_UPDATED, payload);
  }
}

export const kymographPreviewService = new KymographPreviewService();
