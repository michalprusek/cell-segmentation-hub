/**
 * Frame-to-frame growth rate of a tracked microtubule, for the MT metrics
 * export.
 *
 * Every OBSERVATION of a microtubule (a polyline with a `trackId` on one frame
 * of a video) is compared with the PREVIOUS observation of the same `trackId`
 * in an earlier frame of the same video:
 *
 *   lengthChangePx       = L(now) - L(previous)        positive = growth
 *   framesSincePrevious  = frame(now) - frame(previous) (> 1 across a gap)
 *   growthRatePxPerFrame = lengthChangePx / framesSincePrevious
 *   growthRateUmPerMin   = lengthChangePx * µm/px / (framesSincePrevious *
 *                          frameIntervalMs / 60 000)
 *
 * The real frame difference is used, so a frame the tracker lost, or one left
 * out of the export, stretches the interval instead of being skipped over.
 *
 * BLANK, NOT ZERO, wherever there is no rate to report: the first observation
 * of a track, a polyline with no `trackId`, a frame holding two polylines of the
 * same track (ambiguous), and an observation whose geometry was COPIED rather
 * than observed. A zero there would claim the microtubule did not change, which
 * is a measurement nobody made. µm/min is also blank when the µm/px scale or the
 * frame interval is unknown; the px/frame rate is still given.
 *
 * COPIED GEOMETRY. Three paths write a polyline onto a frame without detecting
 * it there, and each produces an exact zero change that is an artefact:
 *
 *  - a STATIC segmentation channel (`ChannelMeta.staticSource`): one picture
 *    stamped on every covered frame, segmented once and projected
 *    (`staticChannelProjection.ts`);
 *  - a SPARSE segmentation channel (`sparseSource` + `sparseFill`): a gap frame
 *    holds no acquisition and receives its anchor's polylines;
 *  - MANUAL PROPAGATE (`segmentationService.upsertTrackPolyline`): the editor
 *    copies a polyline onto later frames under the same `trackId`. The copy
 *    carries no marker that says so.
 *
 * The first two are read from the container's `channels` JSON
 * ({@link copiedFrameIndices}). That metadata says which channel is the
 * segmentation SOURCE now, not which channel a given frame was segmented from
 * (the Segmentation row records no channel and a batch may override it), so it
 * is backed by a geometric check that needs no metadata at all: an observation
 * whose vertices are exactly the previous observation's vertices moved by one
 * common translation is a copy ({@link isRigidCopy}). A propagate, a static
 * projection (aligned or not) and a sparse fill all reproduce every vertex; this
 * is also the only way to catch a manual propagate, which has no metadata. Two
 * independent detections almost never do, because the detector re-traces the
 * filament from fresh pixels. Measured on three consecutive real production
 * frames (`test_tracker_cost_equivalence.py`, 614 polylines, whole-pixel
 * coordinates from the model before V16): ONE polyline, a 2-vertex segment, was
 * an exact translation of a polyline in the frame before — of any polyline, not
 * necessarily its own predecessor, so the rate for a real track is at most
 * ~0.2 %. V16 writes sub-pixel coordinates, which makes such a coincidence rarer
 * still. The cost of one is a blank cell, never a wrong number.
 *
 * A copied observation is skipped as a reference as well as blanked: the next
 * real observation is compared with the last REAL one, over the real number of
 * frames between them. Comparing it with the copy would divide the true change
 * by too few frames.
 *
 * Pure: no I/O, no logger. Both exporter paths (`computeMTMetrics` and the
 * geometry-only `computeMTGeometry`) use it, so the two cannot disagree.
 */

import {
  findSparseChannel,
  findStaticChannel,
  type StaticChannelLike,
} from '../staticChannelProjection';
import { resolveSegmentationSource } from '../video/types';

/** The four growth columns of one microtubule observation. */
export interface MTGrowthFields {
  /** L(now) − L(previous observation of the same track), px. */
  lengthChangePx: number | null;
  /** frameIndex(now) − frameIndex(previous observation). 1 for adjacent
   *  frames, larger across a tracker gap or a frame left out of the export. */
  framesSincePrevious: number | null;
  /** lengthChangePx / framesSincePrevious. */
  growthRatePxPerFrame: number | null;
  /** Same rate in µm/min; null without both a µm/px scale and an interval. */
  growthRateUmPerMin: number | null;
}

/** Column order, shared by the long and wide writers. */
export const MT_GROWTH_COLUMNS = [
  'lengthChangePx',
  'framesSincePrevious',
  'growthRatePxPerFrame',
  'growthRateUmPerMin',
] as const satisfies readonly (keyof MTGrowthFields)[];

export function blankGrowth(): MTGrowthFields {
  return {
    lengthChangePx: null,
    framesSincePrevious: null,
    growthRatePxPerFrame: null,
    growthRateUmPerMin: null,
  };
}

export interface MTGrowthPoint {
  x: number;
  y: number;
}

/** One polyline on one frame of ONE video. */
export interface MTGrowthObservation {
  /**
   * Identifies the polyline on its frame. Several observations may share a key
   * — the long format has one row per channel of the same polyline — and are
   * then the same polyline, measured once. If they disagree (a different frame,
   * track or length), the key is ambiguous and gets no rate.
   */
  key: string;
  frameIndex: number;
  trackId: string | null | undefined;
  /** The length the export reports in `lengthPx`, so `lengthChangePx` is
   *  exactly the difference of two cells the user can see. */
  lengthPx: number;
  /** Centerline vertices, for the copy check. Omitted = not checked. */
  points?: readonly MTGrowthPoint[] | null;
}

export interface MTGrowthContext {
  /** `Image.frameIntervalMs` of the video container. */
  frameIntervalMs: number | null | undefined;
  /** µm per px — the export modal's scale, the same one `lengthUm` uses. */
  pixelToMicrometerScale: number | null | undefined;
  /** Frames whose geometry is copied, from {@link copiedFrameIndices}. */
  copiedFrames?: ReadonlySet<number>;
}

/** Below this, two vertex coordinates are the same number written twice. */
const COPY_TOLERANCE_PX = 1e-6;
/** Lengths of channel rows of one polyline agree to this (they are one
 *  number repeated; the ML side measures geometry once per frame). */
const SAME_LENGTH_TOLERANCE_PX = 1e-6;

/**
 * True when `b` is `a` moved by one common translation, vertex for vertex.
 *
 * Also true for the reversed vertex order: nothing in a copy path reverses a
 * centerline, but the check costs nothing and a reversed exact copy is just as
 * much a copy.
 */
export function isRigidCopy(
  a: readonly MTGrowthPoint[],
  b: readonly MTGrowthPoint[]
): boolean {
  if (a.length !== b.length || a.length < 2) {
    return false;
  }
  const sameShift = (bAt: (i: number) => MTGrowthPoint): boolean => {
    const dx = bAt(0).x - a[0].x;
    const dy = bAt(0).y - a[0].y;
    for (let i = 1; i < a.length; i++) {
      const p = bAt(i);
      if (
        Math.abs(p.x - a[i].x - dx) > COPY_TOLERANCE_PX ||
        Math.abs(p.y - a[i].y - dy) > COPY_TOLERANCE_PX
      ) {
        return false;
      }
    }
    return true;
  };
  const n = b.length;
  return sameShift(i => b[i]) || sameShift(i => b[n - 1 - i]);
}

function positiveFinite(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

interface Merged {
  frameIndex: number;
  trackId: string;
  lengthPx: number;
  points: readonly MTGrowthPoint[] | null;
  conflict: boolean;
}

/**
 * Growth fields for every observation key of ONE video. Every key passed in
 * is present in the result (blank where no rate applies), so a caller can
 * stamp rows without a fallback.
 */
export function computeMTGrowth(
  observations: readonly MTGrowthObservation[],
  context: MTGrowthContext
): Map<string, MTGrowthFields> {
  const out = new Map<string, MTGrowthFields>();
  const merged = new Map<string, Merged>();
  // Untracked, or no usable length: never a rate, never a reference. Kept
  // apart from `merged` so the answer does not depend on the row order.
  const unusable = new Set<string>();

  for (const o of observations) {
    if (!out.has(o.key)) {
      out.set(o.key, blankGrowth());
    }
    const trackId =
      typeof o.trackId === 'string' && o.trackId.length > 0 ? o.trackId : null;
    if (trackId === null || !Number.isFinite(o.lengthPx)) {
      unusable.add(o.key);
      continue;
    }
    const seen = merged.get(o.key);
    if (!seen) {
      merged.set(o.key, {
        frameIndex: o.frameIndex,
        trackId,
        lengthPx: o.lengthPx,
        points: o.points ?? null,
        conflict: false,
      });
      continue;
    }
    if (
      seen.frameIndex !== o.frameIndex ||
      seen.trackId !== trackId ||
      Math.abs(seen.lengthPx - o.lengthPx) > SAME_LENGTH_TOLERANCE_PX
    ) {
      seen.conflict = true;
    } else if (!seen.points && o.points) {
      seen.points = o.points;
    }
  }

  // trackId -> frameIndex -> keys of that track's polylines on that frame.
  const byTrack = new Map<string, Map<number, string[]>>();
  for (const [key, m] of merged) {
    if (m.conflict || unusable.has(key)) {
      continue;
    }
    let frames = byTrack.get(m.trackId);
    if (!frames) {
      frames = new Map();
      byTrack.set(m.trackId, frames);
    }
    const keys = frames.get(m.frameIndex);
    if (keys) {
      keys.push(key);
    } else {
      frames.set(m.frameIndex, [key]);
    }
  }

  const scale = positiveFinite(context.pixelToMicrometerScale);
  const intervalMs = positiveFinite(context.frameIntervalMs);
  const copied = context.copiedFrames;

  for (const frames of byTrack.values()) {
    const ordered = [...frames.keys()].sort((a, b) => a - b);
    let previous: Merged | null = null;
    for (const frameIndex of ordered) {
      const keys = frames.get(frameIndex) ?? [];
      // Two polylines claim one track on one frame: neither is "the"
      // observation, and neither becomes the reference.
      const current = keys.length === 1 ? merged.get(keys[0]) : undefined;
      if (!current) {
        continue;
      }
      if (copied?.has(frameIndex)) {
        continue;
      }
      if (
        previous &&
        previous.points &&
        current.points &&
        isRigidCopy(previous.points, current.points)
      ) {
        continue;
      }
      if (previous) {
        const lengthChangePx = current.lengthPx - previous.lengthPx;
        const framesSincePrevious = frameIndex - previous.frameIndex;
        out.set(keys[0], {
          lengthChangePx,
          framesSincePrevious,
          growthRatePxPerFrame: lengthChangePx / framesSincePrevious,
          growthRateUmPerMin:
            scale !== null && intervalMs !== null
              ? (lengthChangePx * scale) /
                ((framesSincePrevious * intervalMs) / 60_000)
              : null,
        });
      }
      previous = current;
    }
  }
  return out;
}

/**
 * Frames of one video whose segmentation geometry is copied, not observed,
 * according to the container's `channels` JSON.
 *
 * Read off the CURRENT segmentation source channel
 * (`resolveSegmentationSource`), because the Segmentation row does not record
 * which channel produced it. {@link isRigidCopy} covers what this misses.
 *
 *  - Static source: every covered frame (`frameIds`, or all frames when it is
 *    absent). Including the one that was actually segmented, and frames
 *    segmented separately because their alignment shift was unknown: they all
 *    show the same single acquisition, so none of them is a timepoint.
 *  - Sparse source: every gap frame of `sparseFill` (it reads from an anchor);
 *    the anchors are real acquisitions and stay observations.
 */
export function copiedFrameIndices(
  channels: unknown,
  frames: ReadonlyArray<{ id: string; frameIndex: number | null }>
): Set<number> {
  const copied = new Set<number>();
  if (!Array.isArray(channels)) {
    return copied;
  }
  const declared = (channels as unknown[]).filter(
    (c): c is StaticChannelLike & { isSegmentationSource?: boolean } =>
      !!c && typeof (c as { name?: unknown }).name === 'string'
  );
  const source = resolveSegmentationSource(declared);

  const staticMeta = findStaticChannel(declared, source);
  if (staticMeta) {
    const covered = Array.isArray(staticMeta.frameIds)
      ? new Set(staticMeta.frameIds)
      : null;
    for (const f of frames) {
      if (f.frameIndex !== null && (!covered || covered.has(f.id))) {
        copied.add(f.frameIndex);
      }
    }
  }

  const sparseMeta = findSparseChannel(declared, source);
  if (sparseMeta?.sparseFill) {
    for (const [gap, anchor] of Object.entries(sparseMeta.sparseFill)) {
      if (!/^\d+$/.test(gap) || !Number.isInteger(anchor)) {
        continue;
      }
      if (Number(gap) !== anchor) {
        copied.add(Number(gap));
      }
    }
  }
  return copied;
}
