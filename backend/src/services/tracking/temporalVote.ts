/**
 * Microtubule temporal vote: before the tracker runs on a freshly segmented
 * video, each interior frame is decoded again with the vote of its two
 * neighbours (ML `POST /api/v1/microtubule/temporal-vote`, which documents the
 * vote and what it was measured to do: on 12 real IRM videos the share of
 * centerline length that keeps ONE curve three frames later rose by +0.026,
 * CI [+0.018, +0.034], with the same gain on all six seeds of the recipe, and
 * tracks per filament fell 2.09 -> 2.00). The per-frame model is unchanged; this only
 * re-cuts which skeleton arcs join, using the curves of t-1 and t+1.
 *
 * Unlike the tracker, which only adds `trackId`, the vote REPLACES geometry,
 * so it is fenced to the condition it was measured on:
 *
 *   - Only frames the queue segmented in this pass are voted. The queue notes
 *     each one here (`noteFreshFrame`) together with the channel it read and
 *     the `updatedAt` of the row it wrote; the tracker takes the notes once
 *     the container is complete. A note is consumed once, so a later
 *     tracker-only trigger never re-votes (voted neighbours were never
 *     measured), and the editor's re-segment, which notes nothing, never
 *     changes a frame behind the user's back. Notes live in memory: a backend
 *     restart loses them, which means no vote, never a wrong one.
 *   - A frame whose row changed after the queue wrote it is skipped, and the
 *     write itself is conditional on `updatedAt`, so an edit made while the
 *     pass runs wins.
 *   - The ML route recomputes the per-frame curves and refuses (`applied:
 *     false`) when they differ from the stored ones: an edited frame, another
 *     channel's file, another model.
 *   - The first and last frame, a frame whose neighbours were not both
 *     segmented in this pass and left untouched since (so their curves are
 *     per-frame, as measured), and a frame beyond the L+H arc limit keep their
 *     per-frame curves. Re-queueing a single failed frame therefore votes
 *     nothing: its neighbours already carry voted curves.
 *
 * Neighbours are read once, before any write: the vote of every frame uses the
 * per-frame curves of its neighbours, one pass, as measured.
 *
 * Best-effort like the tracker: any failure is logged and the tracker runs on
 * whatever is stored. `MT_TEMPORAL_VOTE=off` in the backend environment turns
 * the pass off without a rebuild.
 */

import axios from 'axios';
import FormData from 'form-data';
import { prisma } from '../../db/prismaClient';
import { config } from '../../utils/config';
import { logger } from '../../utils/logger';
import { getStorageProvider } from '../../storage/index';
import { framePicturePath } from '../../utils/channelPath';
import { safeMlFilename } from '../../utils/mlFilename';
import { mapWithConcurrency } from '../../utils/concurrency';
import { segmentationTimeoutMs } from '../../constants/imageLimits';
import { runMlInference } from '../mlInferenceSlots';
import { toStoredPolygon } from '../../utils/storedPolygon';
import { previewService } from '../previews/previewService';
import { confirmShiftsApplied, frameShiftsFor } from '../video/frameShifts';
import type { SegmentationPolygon } from '../segmentationService';

interface FreshFrame {
  channel: string | null;
  segmentationUpdatedAt: number;
}

const _fresh = new Map<string, Map<string, FreshFrame>>();

/** One request at a time. Each vote takes the ML's inference slot through
 *  `mlInferenceSlots`, like every other inference, so that it never waits
 *  inside the ML with its timeout running and never makes anybody else's
 *  request wait there either. That gives something up: the route aligns the
 *  neighbours on the CPU (about 1 s per shift on a dense frame, two shifts)
 *  before it takes the slot, and with two votes in flight that ran beside
 *  another frame's inference (1.0-2.6 s for a microtubule frame, measured
 *  2026-12-04). Now the alignment holds the slot too, so a dense frame's vote
 *  costs roughly the sum of the two instead of the larger; a second request
 *  in flight would only wait here for the same slot. */
const VOTE_CONCURRENCY = 1;

/** Consecutive failed calls after which the pass gives up: a route that fails
 *  every frame (a rolled-back model, a wedged service) must not hold the
 *  tracker for a full timeout per frame. */
const MAX_CONSECUTIVE_ERRORS = 3;

/** Note a frame the queue has just segmented with the microtubule model. */
export function noteFreshFrame(
  containerId: string,
  imageId: string,
  channel: string | null,
  segmentationUpdatedAt: Date
): void {
  let frames = _fresh.get(containerId);
  if (!frames) {
    frames = new Map();
    _fresh.set(containerId, frames);
  }
  frames.set(imageId, {
    channel,
    segmentationUpdatedAt: segmentationUpdatedAt.getTime(),
  });
}

/** Test seam: how many frames are noted for a container. */
export function freshFrameCount(containerId: string): number {
  return _fresh.get(containerId)?.size ?? 0;
}

type Curves = number[][][];

/** The stored polylines of one frame as `[[[x, y], ...], ...]`, in stored
 *  order, or null for a row that is not microtubule output. */
function storedCurves(segmentation: {
  model: string;
  polygons: string;
}): Curves | null {
  if (segmentation.model !== 'microtubule') {
    return null;
  }
  let polygons: unknown;
  try {
    polygons = JSON.parse(segmentation.polygons);
  } catch {
    return null;
  }
  if (!Array.isArray(polygons)) {
    return null;
  }
  const curves: Curves = [];
  for (const p of polygons as Array<Record<string, unknown>>) {
    if (p?.geometry !== 'polyline' || !Array.isArray(p.points)) {
      continue;
    }
    const pts = p.points as Array<{ x: number; y: number }>;
    if (pts.length < 2) {
      continue;
    }
    curves.push(pts.map(q => [q.x, q.y]));
  }
  return curves;
}

export interface TemporalVoteSummary {
  noted: number;
  requested: number;
  changed: number;
  skipped: Record<string, number>;
}

/**
 * Vote the frames noted for `containerId`, then forget the notes. Called by
 * the tracker inside its in-flight guard, after every frame is final and
 * before it reads the polygons it tracks. Never throws.
 */
export async function runTemporalVote(
  containerId: string
): Promise<TemporalVoteSummary | null> {
  const noted = _fresh.get(containerId);
  _fresh.delete(containerId);
  if (!noted || noted.size === 0) {
    return null;
  }
  if (config.MT_TEMPORAL_VOTE === 'off') {
    logger.info(
      `Temporal vote: off (MT_TEMPORAL_VOTE), ${noted.size} frames of ${containerId} keep their per-frame curves`,
      'TemporalVote'
    );
    return null;
  }
  const summary: TemporalVoteSummary = {
    noted: noted.size,
    requested: 0,
    changed: 0,
    skipped: {},
  };
  const skip = (reason: string): void => {
    summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
  };
  const started = Date.now();
  try {
    const frames = await prisma.image.findMany({
      where: { parentVideoId: containerId },
      orderBy: { frameIndex: 'asc' },
      select: {
        id: true,
        name: true,
        mimeType: true,
        originalPath: true,
        width: true,
        height: true,
        frameIndex: true,
        segmentation: {
          select: { id: true, model: true, polygons: true, updatedAt: true },
        },
      },
    });
    // Read every frame's curves BEFORE any write: one pass. A frame's curves
    // count as per-frame only if the queue wrote them in this pass and nothing
    // has touched the row since; only those may vote.
    const curves = new Map<number, Curves | null>();
    const fresh = new Set<number>();
    for (const f of frames) {
      if (f.frameIndex != null && f.segmentation) {
        curves.set(f.frameIndex, storedCurves(f.segmentation));
        const note = noted.get(f.id);
        if (
          note &&
          f.segmentation.updatedAt.getTime() === note.segmentationUpdatedAt
        ) {
          fresh.add(f.frameIndex);
        }
      }
    }
    const jobs = frames.filter(f => noted.has(f.id));
    // The channel list maps a frame's file to its registration offsets
    // (`frameShiftsFor`). Read once, and only when there is something to vote.
    const container =
      jobs.length > 0
        ? await prisma.image.findUnique({
            where: { id: containerId },
            select: { channels: true },
          })
        : null;
    let routeMissing = false;
    let consecutiveErrors = 0;
    await mapWithConcurrency(jobs, VOTE_CONCURRENCY, async f => {
      const note = noted.get(f.id) as FreshFrame;
      const seg = f.segmentation;
      const t = f.frameIndex;
      if (routeMissing) {
        skip('route_missing');
        return;
      }
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        skip('gave_up');
        return;
      }
      if (!seg || t == null || seg.model !== 'microtubule') {
        skip('not_microtubule');
        return;
      }
      if (seg.updatedAt.getTime() !== note.segmentationUpdatedAt) {
        skip('changed_since_segmented');
        return;
      }
      const previous = curves.get(t - 1);
      const current = curves.get(t);
      const following = curves.get(t + 1);
      if (!previous || !current || !following) {
        skip('no_two_neighbours');
        return;
      }
      if (!fresh.has(t - 1) || !fresh.has(t + 1)) {
        skip('neighbour_not_per_frame');
        return;
      }
      try {
        // The file the segmentation read, on a sparse gap included.
        const framePath = framePicturePath(
          f.originalPath,
          note.channel,
          container?.channels
        );
        const buffer = await getStorageProvider().getBuffer(framePath);
        const form = new FormData();
        form.append('file', buffer, {
          filename: safeMlFilename(f),
          contentType: f.mimeType || 'image/png',
        });
        // The shifts the queue's segmentation sent for the same file
        // (`segmentationService`), so the ML's per-frame curves are the
        // stored ones; without them a de-drifted frame is refused as
        // `not_per_frame`, never voted wrong.
        const frameShifts = await frameShiftsFor(
          framePath,
          container?.channels
        );
        if (frameShifts) {
          form.append('frame_shifts', JSON.stringify(frameShifts));
        }
        // File parts, not fields: Starlette caps a non-file part at 1 MB,
        // which the full-precision curves of a dense frame can exceed.
        for (const [name, value] of [
          ['previous', previous],
          ['current', current],
          ['following', following],
        ] as const) {
          form.append(name, Buffer.from(JSON.stringify(value)), {
            filename: `${name}.json`,
            contentType: 'application/json',
          });
        }
        summary.requested++;
        // `post()` is called inside the slot, so its timeout starts there.
        const timeoutMs = segmentationTimeoutMs(f.width, f.height);
        const res = await runMlInference(
          () =>
            axios.post(
              `${config.SEGMENTATION_SERVICE_URL}/api/v1/microtubule/temporal-vote`,
              form,
              {
                headers: form.getHeaders(),
                maxBodyLength: Infinity,
                maxContentLength: Infinity,
                timeout: timeoutMs,
              }
            ),
          { timeoutMs }
        );
        consecutiveErrors = 0;
        const out = res.data ?? {};
        // An ML older than `frame_shifts` ignores it and votes on the whole
        // frame, zero border included: logged, as for `/segment`.
        confirmShiftsApplied(
          frameShifts,
          out,
          '/microtubule/temporal-vote',
          { containerId, frameId: f.id }
        );
        if (!out.applied) {
          skip(String(out.reason ?? 'not_applied'));
          return;
        }
        if (!out.changed) {
          skip('unchanged');
          return;
        }
        const polygons = (out.polylines as SegmentationPolygon[]).map(p =>
          toStoredPolygon(p as SegmentationPolygon & Record<string, unknown>)
        );
        const written = await prisma.segmentation.updateMany({
          where: { id: seg.id, updatedAt: seg.updatedAt },
          data: { polygons: JSON.stringify(polygons), updatedAt: new Date() },
        });
        if (written.count !== 1) {
          skip('changed_during_vote');
          return;
        }
        summary.changed++;
        previewService.notifyChanged([f.id]);
      } catch (err) {
        const status = (err as { response?: { status?: number } }).response
          ?.status;
        if (status === 404 || status === 405) {
          // An ML image older than the backend: say it once, not per frame.
          routeMissing = true;
          skip('route_missing');
          return;
        }
        skip('error');
        consecutiveErrors++;
        logger.warn(
          `Temporal vote: frame ${f.id} keeps its per-frame curves: ${(err as Error).message}`,
          'TemporalVote',
          { containerId, status }
        );
      }
    });
    logger.info(
      `Temporal vote: container ${containerId}, ${summary.changed} of ${summary.noted} noted frames re-decoded in ${Math.round((Date.now() - started) / 1000)} s`,
      'TemporalVote',
      { ...summary }
    );
    return summary;
  } catch (err) {
    logger.error(
      `Temporal vote failed for container ${containerId}; the tracker runs on the stored curves`,
      err as Error,
      'TemporalVote',
      { ...summary }
    );
    return summary;
  }
}
