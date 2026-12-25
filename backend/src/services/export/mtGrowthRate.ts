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
 *   secondsSincePrevious = t(now) - t(previous), from the video's CLOCK
 *   growthRateUmPerMin   = lengthChangePx * µm/px / (secondsSincePrevious / 60)
 *
 * The real frame difference is used, so a frame the tracker lost, or one left
 * out of the export, stretches the interval instead of being skipped over. The
 * clock is the RECORDED time of each frame when the video stores one
 * (`Image.frameTimesMs`), else frames × `frameIntervalMs`; `timeBasis` names
 * it, per video and never mixed (`video/frameClock.ts`). The px/frame rate
 * counts frames and is the same on either clock.
 *
 * BLANK, NOT ZERO, wherever there is no rate to report: the first observation
 * of a track, a polyline with no `trackId`, a frame holding two polylines of the
 * same track (ambiguous), and an observation whose geometry was COPIED rather
 * than observed. A zero there would claim the microtubule did not change, which
 * is a measurement nobody made. µm/min is also blank when the µm/px scale or the
 * clock is unknown; the px/frame rate is still given.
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
 * whose vertices are exactly the vertices of ANY earlier geometry of the same
 * track (copies included) moved by one common translation is a copy
 * ({@link isRigidCopy}). Any earlier one, not just the reference: a propagate
 * stamps one source onto every later frame, so after the user hand-edits one of
 * those frames, the frames beyond it still hold the old copy. A propagate, a static
 * projection (aligned or not) and a sparse fill all reproduce every vertex; this
 * is also the only way to catch a manual propagate, which has no metadata. Two
 * independent detections almost never do, because the detector re-traces the
 * filament from fresh pixels. Measured on three consecutive real production
 * frames (`test_tracker_cost_equivalence.py`, 614 polylines, whole-pixel
 * coordinates from the model before V16): ONE polyline, a 2-vertex segment, was
 * an exact translation of a polyline in the frame before — of any polyline, not
 * necessarily one of its own track, so the rate for a real track is at most
 * ~0.2 % per earlier frame of that track. V16 writes sub-pixel coordinates, which makes such a coincidence rarer
 * still. The cost of one is a blank cell, never a wrong number.
 *
 * A copied observation is skipped as a reference as well as blanked: the next
 * real observation is compared with the last REAL one, over the real number of
 * frames between them. Comparing it with the copy would divide the true change
 * by too few frames.
 *
 * NOT CAUGHT: a propagated copy that is the FIRST observation of its track in
 * the export (its source frame has no trackId, or a frame-subset export starts
 * inside a run of copies). Nothing marks it, so it becomes the reference, the
 * copies after it are blank, and the next real observation is measured from the
 * copy's frame, over too few frames. A static or sparse copy is caught there
 * too, because the channel metadata names its frames.
 *
 * Pure: no I/O, no logger. Both exporter paths (`computeMTMetrics` and the
 * geometry-only `computeMTGeometry`) use it, so they apply the same rule. They
 * key the polylines of a frame differently, though: the main path by the id it
 * sends the ML (the `instanceId`, else `mt_<frame>_<vertex count>`), the
 * geometry path by position. Two polylines on one frame with no `instanceId`
 * and the same vertex count therefore share a key on the main path, which
 * blanks both when their tracks or lengths differ, while the geometry path
 * measures each. Only polylines without an `instanceId` are affected.
 */

import {
  findSparseChannel,
  findStaticChannel,
  type StaticChannelLike,
} from '../staticChannelProjection';
import { resolveSegmentationSource } from '../video/types';
import { frameClock, type FrameTimeBasis } from '../video/frameClock';

/** The four growth columns of one microtubule observation. */
export interface MTGrowthFields {
  /** L(now) − L(previous observation of the same track), px. */
  lengthChangePx: number | null;
  /** frameIndex(now) − frameIndex(previous observation). 1 for adjacent
   *  frames, larger across a tracker gap or a frame left out of the export. */
  framesSincePrevious: number | null;
  /** lengthChangePx / framesSincePrevious. */
  growthRatePxPerFrame: number | null;
  /** Same rate in µm/min, over the time that really passed between the two
   *  frames (`secondsSincePrevious`); null without a µm/px scale or a clock. */
  growthRateUmPerMin: number | null;
  /** Seconds between the two observations: the difference of their RECORDED
   *  frame times when the video has them, else frames × nominal interval
   *  (`timeBasis` says which). The denominator of `growthRateUmPerMin`. */
  secondsSincePrevious: number | null;
  /** Time of THIS row's frame since the video's first frame, s. Set on every
   *  row of a video with a clock, tracked or not. */
  frameTimeS: number | null;
  /** 'recorded' (per-frame times from the file) or 'nominal' (frame index ×
   *  interval); null when the video has neither. One value per video. */
  timeBasis: FrameTimeBasis | null;
}

/** The four growth columns that shipped first (#713). */
export const MT_GROWTH_RATE_COLUMNS = [
  'lengthChangePx',
  'framesSincePrevious',
  'growthRatePxPerFrame',
  'growthRateUmPerMin',
] as const satisfies readonly (keyof MTGrowthFields)[];

/** The clock of a growth record (2026-12-18). In the long `metrics.csv` they
 *  come after `flatFieldProfile`, which shipped between the two groups, so no
 *  column moves; in the wide file right after the four rate columns. In both,
 *  `pixelSizeUm` (`MT_ROW_SCALE_COLUMN`) follows, as the last column. */
export const MT_FRAME_TIME_COLUMNS = [
  'secondsSincePrevious',
  'frameTimeS',
  'timeBasis',
] as const satisfies readonly (keyof MTGrowthFields)[];

/** Every field of a growth record, in the order of the wide writer. */
export const MT_GROWTH_COLUMNS = [
  ...MT_GROWTH_RATE_COLUMNS,
  ...MT_FRAME_TIME_COLUMNS,
] as const;

export function blankGrowth(): MTGrowthFields {
  return {
    lengthChangePx: null,
    framesSincePrevious: null,
    growthRatePxPerFrame: null,
    growthRateUmPerMin: null,
    secondsSincePrevious: null,
    frameTimeS: null,
    timeBasis: null,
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
  /** `Image.frameIntervalMs` of the video container: the NOMINAL clock. */
  frameIntervalMs: number | null | undefined;
  /** `Image.frameTimesMs` of the container: the RECORDED clock, used for the
   *  whole video when valid (see `video/frameClock.ts`). */
  frameTimesMs?: unknown;
  /** `Image.frameCount` of the container, which the recorded times must match. */
  frameCount?: number | null;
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
 * Pre-filter before {@link isRigidCopy}, per segment: within COPY_TOLERANCE_PX
 * per coordinate, each segment of a translated copy keeps its length to
 * 2·√2·1e-6 px, so a whole copy of n vertices to (n − 1) times that. Two
 * different polylines rarely share a length that closely.
 */
const COPY_LENGTH_PREFILTER_PER_SEGMENT_PX = 3e-6;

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

interface EarlierGeometry {
  points: readonly MTGrowthPoint[];
  lengthPx: number;
}

function polylineLengthPx(points: readonly MTGrowthPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y
    );
  }
  return total;
}

interface Merged {
  frameIndex: number;
  trackId: string;
  lengthPx: number;
  points: readonly MTGrowthPoint[] | null;
  conflict: boolean;
}

/** One REAL observation of a track: not a copy, the only polyline of its
 *  track on its frame, with a usable length. */
interface RealObservation {
  key: string;
  frameIndex: number;
  lengthPx: number;
}

/**
 * The real observations of every track of ONE video, frame-ascending: the
 * sequence both the frame-to-frame rate ({@link computeMTGrowth}, consecutive
 * pairs) and the per-track fit ({@link computeMTTrackGrowth}, all of them)
 * read, so the two can never disagree about which observations count.
 *
 * Left out, as the rate's rules say: untracked polylines and unusable lengths,
 * keys whose channel rows disagree, frames holding two polylines of one track
 * (their geometry is still remembered for the copy check), and copies.
 */
function realObservationsByTrack(
  observations: readonly MTGrowthObservation[],
  copied: ReadonlySet<number> | undefined
): Map<string, RealObservation[]> {
  const merged = new Map<string, Merged>();
  // Untracked, or no usable length: never a rate, never a reference. Kept
  // apart from `merged` so the answer does not depend on the row order.
  const unusable = new Set<string>();
  for (const o of observations) {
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

  const out = new Map<string, RealObservation[]>();
  for (const [trackId, frames] of byTrack) {
    const ordered = [...frames.keys()].sort((a, b) => a - b);
    // Every geometry this track has had so far, copies and ambiguous frames
    // included, bucketed by vertex count. A propagate copies ONE source onto
    // every later frame, so after a hand edit of one of them the frames beyond
    // it still hold the old copy: it matches an earlier geometry, not the
    // edited one that is now the reference.
    const history = new Map<number, EarlierGeometry[]>();
    const remember = (points: readonly MTGrowthPoint[] | null): void => {
      if (!points || points.length < 2) {
        return;
      }
      const bucket = history.get(points.length);
      const geometry = { points, lengthPx: polylineLengthPx(points) };
      if (bucket) {
        bucket.push(geometry);
      } else {
        history.set(points.length, [geometry]);
      }
    };
    const copiesEarlier = (points: readonly MTGrowthPoint[]): boolean => {
      const bucket = history.get(points.length);
      if (!bucket) {
        return false;
      }
      // A translation keeps the length, so the length rules out almost every
      // candidate before the vertex-by-vertex comparison.
      const lengthPx = polylineLengthPx(points);
      return bucket.some(
        g =>
          Math.abs(g.lengthPx - lengthPx) <=
            COPY_LENGTH_PREFILTER_PER_SEGMENT_PX * points.length &&
          isRigidCopy(g.points, points)
      );
    };

    const real: RealObservation[] = [];
    for (const frameIndex of ordered) {
      const keys = frames.get(frameIndex) ?? [];
      // Two polylines claim one track on one frame: neither is "the"
      // observation, and neither becomes the reference. Their geometry is
      // still remembered, so a later copy of either is recognised.
      const current = keys.length === 1 ? merged.get(keys[0]) : undefined;
      if (!current) {
        for (const key of keys) {
          remember(merged.get(key)?.points ?? null);
        }
        continue;
      }
      const isCopy =
        copied?.has(frameIndex) === true ||
        (current.points !== null && copiesEarlier(current.points));
      remember(current.points);
      // A copy is blank and never the reference: the next real observation is
      // compared with the last REAL one, over the real number of frames.
      if (isCopy) {
        continue;
      }
      real.push({ key: keys[0], frameIndex, lengthPx: current.lengthPx });
    }
    out.set(trackId, real);
  }
  return out;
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
  // ONE clock for the whole video: recorded times for every frame, or the
  // nominal interval for every frame, never a mixture (video/frameClock.ts).
  const clock = frameClock({
    frameTimesMs: context.frameTimesMs,
    frameIntervalMs: context.frameIntervalMs,
    frameCount: context.frameCount,
  });
  const stampedTime = (frameIndex: number): MTGrowthFields => {
    const ms = clock.frameTimeMs(frameIndex);
    return {
      ...blankGrowth(),
      frameTimeS: ms === null ? null : ms / 1000,
      timeBasis: clock.basis,
    };
  };
  for (const o of observations) {
    if (!out.has(o.key)) {
      out.set(o.key, stampedTime(o.frameIndex));
    }
  }

  const scale = positiveFinite(context.pixelToMicrometerScale);
  for (const real of realObservationsByTrack(
    observations,
    context.copiedFrames
  ).values()) {
    for (let i = 1; i < real.length; i++) {
      const previous = real[i - 1];
      const current = real[i];
      const lengthChangePx = current.lengthPx - previous.lengthPx;
      const framesSincePrevious = current.frameIndex - previous.frameIndex;
      const elapsedMs = clock.elapsedMs(previous.frameIndex, current.frameIndex);
      const seconds =
        elapsedMs !== null && elapsedMs > 0 ? elapsedMs / 1000 : null;
      out.set(current.key, {
        ...stampedTime(current.frameIndex),
        lengthChangePx,
        framesSincePrevious,
        growthRatePxPerFrame: lengthChangePx / framesSincePrevious,
        secondsSincePrevious: seconds,
        growthRateUmPerMin:
          scale !== null && seconds !== null
            ? (lengthChangePx * scale) / (seconds / 60)
            : null,
      });
    }
  }
  return out;
}

/**
 * Fewest real observations a track needs for its fitted growth rate. Two
 * points always lie on a line (R² = 1 says nothing), so a fit starts at three.
 */
export const MT_TRACK_FIT_MIN_OBSERVATIONS = 3;

/**
 * One tracked microtubule's growth over the WHOLE video, for the per-track
 * growth table (`metrics_tracks.*`).
 *
 * Why a second rate besides the frame-to-frame one: a frame-to-frame change is
 * the difference of two lengths, so the error of both lengths lands in it
 * undivided. On two real dynamic films (2026-12-18) the median
 * |growthRateUmPerMin| of single steps was 1.5-2.7 µm/min, while on one of
 * them the growing tracks with at least 10 observations had a median fitted
 * slope of ~0.56 µm/min: the per-step column is mostly length noise. A
 * straight line fitted to length against time over every real
 * observation averages that noise down, so the slope is the track's growth
 * rate; the per-step column stays for events (catastrophe, rescue) that a
 * single line cannot show.
 */
export interface MTTrackGrowth {
  trackId: string;
  /** Real observations the fit used (copies and ambiguous frames excluded,
   *  exactly the ones the frame-to-frame rate compares). */
  observations: number;
  firstFrameIndex: number;
  lastFrameIndex: number;
  /** Seconds from the first to the last real observation on the video's
   *  clock; null without a clock. */
  timeSpanS: number | null;
  /** Least-squares slope of length (px) on frame index. Null below
   *  {@link MT_TRACK_FIT_MIN_OBSERVATIONS}. */
  growthSlopePxPerFrame: number | null;
  /** Least-squares slope of length (µm) on the frames' TIME (min), the real
   *  times when the video records them. Null without a clock or a scale, or
   *  below the minimum. */
  growthSlopeUmPerMin: number | null;
  /** R² of the fit behind `growthSlopeUmPerMin` (length on time); of the
   *  px/frame fit when the video has no clock. Null when every length is the
   *  same (nothing to explain) or below the minimum. */
  growthSlopeR2: number | null;
  /** Theil–Sen slope on time, µm/min: the median of the slopes of every pair
   *  of observations (of every k-th one past
   *  {@link MT_TRACK_THEIL_SEN_MAX_POINTS}). Robust: up to ~29 % of the
   *  points can be outliers (one bad length, a mis-linked frame) without
   *  moving it. Null as `growthSlopeUmPerMin`. */
  growthTheilSenUmPerMin: number | null;
  timeBasis: FrameTimeBasis | null;
  /** The µm/px the µm columns used (the same as the rows' `pixelSizeUm`). */
  pixelSizeUm: number | null;
}

/** Column order of the per-track growth table (`metrics_tracks.*`): the
 *  video's name, then {@link MTTrackGrowth}. Here, not in the exporter, so
 *  the guide generator can list them without the database client. */
export const MT_TRACK_GROWTH_COLUMNS = [
  'video',
  'trackId',
  'observations',
  'firstFrameIndex',
  'lastFrameIndex',
  'timeSpanS',
  'growthSlopeUmPerMin',
  'growthSlopeR2',
  'growthTheilSenUmPerMin',
  'growthSlopePxPerFrame',
  'timeBasis',
  'pixelSizeUm',
] as const;

interface LineFit {
  slope: number;
  r2: number | null;
}

/** Ordinary least squares of y on x; null when x does not vary. */
function leastSquares(xs: readonly number[], ys: readonly number[]): LineFit | null {
  const n = xs.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (!(sxx > 0)) {
    return null;
  }
  const slope = sxy / sxx;
  return { slope, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : null };
}

/**
 * Most observations Theil–Sen takes from one track. It sorts the slopes of
 * every pair, n(n−1)/2 of them, on the Node loop: 400 points are 79 800
 * slopes (a few ms); 2000 would be 2 million per track, and an export holds
 * hundreds of tracks. A longer track uses every k-th observation, k =
 * ceil(n / 400), first and last included; the least-squares fit always uses
 * all of them.
 */
export const MT_TRACK_THEIL_SEN_MAX_POINTS = 400;

/** Median of the slopes of every pair with distinct x; null when none. */
function theilSen(
  allXs: readonly number[],
  allYs: readonly number[]
): number | null {
  const step = Math.ceil(allXs.length / MT_TRACK_THEIL_SEN_MAX_POINTS);
  const pick = (_: number, i: number, a: readonly number[]): boolean =>
    i % step === 0 || i === a.length - 1;
  const xs = step > 1 ? allXs.filter(pick) : allXs;
  const ys = step > 1 ? allYs.filter(pick) : allYs;
  const n = xs.length;
  const slopes = new Float64Array((n * (n - 1)) / 2);
  let m = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = xs[j] - xs[i];
      if (dx !== 0) {
        slopes[m++] = (ys[j] - ys[i]) / dx;
      }
    }
  }
  if (m === 0) {
    return null;
  }
  const sorted = slopes.subarray(0, m).sort();
  const mid = m >> 1;
  return m % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The per-track growth of every track of ONE video ({@link MTTrackGrowth}),
 * ordered by first frame, then trackId. A track with fewer than
 * {@link MT_TRACK_FIT_MIN_OBSERVATIONS} real observations is listed with blank
 * fits, so the table names every track the per-row sheet does.
 */
export function computeMTTrackGrowth(
  observations: readonly MTGrowthObservation[],
  context: MTGrowthContext
): MTTrackGrowth[] {
  const clock = frameClock({
    frameTimesMs: context.frameTimesMs,
    frameIntervalMs: context.frameIntervalMs,
    frameCount: context.frameCount,
  });
  const scale = positiveFinite(context.pixelToMicrometerScale);
  const out: MTTrackGrowth[] = [];
  for (const [trackId, real] of realObservationsByTrack(
    observations,
    context.copiedFrames
  )) {
    if (real.length === 0) {
      continue;
    }
    const first = real[0];
    const last = real[real.length - 1];
    const span = clock.elapsedMs(first.frameIndex, last.frameIndex);
    const row: MTTrackGrowth = {
      trackId,
      observations: real.length,
      firstFrameIndex: first.frameIndex,
      lastFrameIndex: last.frameIndex,
      timeSpanS: span === null ? null : span / 1000,
      growthSlopePxPerFrame: null,
      growthSlopeUmPerMin: null,
      growthSlopeR2: null,
      growthTheilSenUmPerMin: null,
      timeBasis: clock.basis,
      pixelSizeUm: scale,
    };
    if (real.length >= MT_TRACK_FIT_MIN_OBSERVATIONS) {
      const lengths = real.map(o => o.lengthPx);
      const byFrame = leastSquares(
        real.map(o => o.frameIndex),
        lengths
      );
      row.growthSlopePxPerFrame = byFrame?.slope ?? null;
      row.growthSlopeR2 = byFrame?.r2 ?? null;
      const minutes = real.map(o => clock.frameTimeMs(o.frameIndex));
      if (minutes.every((t): t is number => t !== null)) {
        const tMin = minutes.map(t => t / 60_000);
        const byTime = leastSquares(tMin, lengths);
        row.growthSlopeR2 = byTime?.r2 ?? null;
        if (scale !== null && byTime) {
          row.growthSlopeUmPerMin = byTime.slope * scale;
          const robust = theilSen(tMin, lengths);
          row.growthTheilSenUmPerMin = robust === null ? null : robust * scale;
        }
      }
    }
    out.push(row);
  }
  return out.sort(
    (a, b) =>
      a.firstFrameIndex - b.firstFrameIndex ||
      (a.trackId < b.trackId ? -1 : a.trackId > b.trackId ? 1 : 0)
  );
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
