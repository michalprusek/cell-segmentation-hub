/**
 * The one definition of "the kymograph of microtubule T": a row for EVERY frame
 * of the video, sampled along T's polyline in that frame, or along its nearest
 * one where the frame has none. What is sampled therefore depends on the track
 * alone, not on the frame or the polyline the user came from.
 */

import {
  contextFramePolylines,
  loadKymographContainerContext,
  type KymographContainerContext,
} from './kymographContext';
import {
  buildTrackIndexFromContext,
  cachedTrackIndex,
  cacheTrackIndex,
  canonicalPolylineHash,
  containerStamp,
  firstRowPerFrame,
  isTrackablePolyline,
  nearestPresentFrame,
  seedColumns,
} from './trackIndex';

export interface TrackFramePlanRow {
  frameIndex: number;
  imageId: string;
  /** The polyline this row samples. Rows that fall back share one array. */
  points: Array<{ x: number; y: number }>;
  /** The frame that polyline belongs to. */
  sourceFrameIndex: number;
  /** `canonicalPolylineHash(points)`. */
  rowHash: string;
}

export interface TrackFramePlan {
  containerId: string;
  trackId: string;
  /** The container stamp this plan was built from. */
  stamp: string;
  /** Every frame of the container, ascending. The first row seeds the kymograph.
   *  It always samples the track's first present polyline, because no frame
   *  before that one has a polyline to fall back to. */
  rows: TrackFramePlanRow[];
  firstFrameIndex: number;
  /** Columns of the kymograph: the `nColumns` of the track's index entry. */
  nColumns: number;
}

/** Plans kept in memory. */
export const KYMO_PLAN_CACHE_MAX = 32;

/** The frame plan of one track; null when it has no trackable polyline in any
 *  frame. Frames and polylines are picked by the rules of the track index, so
 *  the two describe the same rows. */
export function buildTrackFramePlan(
  context: KymographContainerContext,
  trackId: string,
  stamp: string
): TrackFramePlan | null {
  const frames = firstRowPerFrame(context.frames);
  const own = new Map<
    number,
    Pick<TrackFramePlanRow, 'points' | 'rowHash'>
  >();
  for (const frame of frames) {
    const polyline = contextFramePolylines(frame).find(
      p => p?.trackId === trackId && isTrackablePolyline(p)
    );
    if (polyline) {
      own.set(frame.frameIndex, {
        points: polyline.points,
        rowHash: canonicalPolylineHash(polyline.points),
      });
    }
  }
  if (own.size === 0) {
    return null;
  }

  const framesPresent = [...own.keys()];
  const rows = frames.map(({ id, frameIndex }): TrackFramePlanRow => {
    const sourceFrameIndex = nearestPresentFrame(framesPresent, frameIndex);
    return {
      frameIndex,
      imageId: id,
      sourceFrameIndex,
      ...own.get(sourceFrameIndex),
    };
  });
  return {
    containerId: context.container.id,
    trackId,
    stamp,
    rows,
    firstFrameIndex: framesPresent[0],
    nColumns: seedColumns(own.get(framesPresent[0]).points),
  };
}

/** The plans, least recently used first. In this process and not in Redis: a few
 *  hundred KB per plan (500 KB of JSON for 300 rows of 40 points, measured
 *  2026-12-01) would sit in a Redis that never evicts (`noeviction`). */
const plans = new Map<string, TrackFramePlan>();

/** The frame plan of one track as of a stamp read during this call; null when
 *  the track has no trackable polyline in the container. */
export async function getTrackFramePlan(
  containerId: string,
  trackId: string
): Promise<TrackFramePlan | null> {
  const key = `${containerId}:${trackId}`;
  const { stamp } = await containerStamp(containerId);
  const cached = plans.get(key);
  if (cached?.stamp === stamp) {
    plans.delete(key);
    plans.set(key, cached);
    return cached;
  }

  const context = await loadKymographContainerContext(containerId);
  // Index the same scan, so that whoever asks for the index next does not
  // load the polygons again, but only when Redis lacks the index of this
  // stamp: the render path asks for the index just before the plan, and the
  // index costs more than the plan. Measured 2026-12-01 on 300 frames x 60
  // tracks x 40 points: parse + plan 217-241 ms, the index on the parsed
  // context 248-302 ms, both on the event loop. Rebuilt every time, it made a
  // cold plan after `getTrackIndex` take 816-873 ms (database included) and
  // rewrite the same 538 KB entry; with this check, one GET of 2-9 ms, it
  // takes 537-584 ms and writes nothing.
  if (!(await cachedTrackIndex(containerId, stamp))) {
    await cacheTrackIndex(buildTrackIndexFromContext(context, stamp));
  }

  const plan = buildTrackFramePlan(context, trackId, stamp);
  plans.delete(key);
  if (plan) {
    plans.set(key, plan);
    if (plans.size > KYMO_PLAN_CACHE_MAX) {
      plans.delete(plans.keys().next().value);
    }
  }
  return plan;
}

/** Forget every plan. The cache is module state, so tests start from here. */
export function clearTrackFramePlanCache(): void {
  plans.clear();
}
