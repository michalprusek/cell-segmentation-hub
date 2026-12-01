/**
 * The tracked microtubules of one video container: which frames each of them
 * has a polyline in, how wide its kymograph is and a hash of the geometry
 * every row samples. Whatever lists, names or versions a kymograph reads this
 * instead of the polygons, which are tens of megabytes of JSON per container.
 */

import { createHash } from 'crypto';
import { KYMO_LIMITS } from '../../types/kymograph';
import {
  contextFramePolylines,
  type KymographContainerContext,
  type PolylineRecord,
} from './kymographContext';

// ---------------------------------------------------------------------------
// The column rule
// ---------------------------------------------------------------------------

/*
 * The ML service's column rule, for the code that has to know a kymograph's
 * width without rendering it.
 *
 * It mirrors `_seed_columns` (`backend/segmentation/api/tracker_kymograph.py`)
 * bit for bit, for a polyline of up to 8192 segments (`numpyPairwiseSum` says
 * why that is enough). It is pinned by the Python-generated fixture
 * (`scripts/kymograph/gen-seed-columns-parity.py`), not by a copy of the rule.
 * Measured on 2026-12-01 against the 112-case fixture: a plain sequential sum
 * breaks 30 arcs, `Math.hypot` 28 arcs, `Math.round` 2 column counts.
 */

/** Values summed without splitting: numpy's `PW_BLOCKSIZE`. */
const PAIRWISE_BLOCK = 128;

/** numpy's float64 `pairwise_sum`. The order of the additions decides the last
 *  bit of the sum, so it has to be numpy's order.
 *
 *  `np.sum` is this sum for up to 8192 values. Above that it takes one buffer of
 *  8192 (`np.getbufsize()`) after the other and adds their sums, which is not
 *  done here. It is not needed: the longest microtubule in production is 2076 px
 *  long (`_seed_columns`), so 8192 segments would be four vertices per pixel, and
 *  a rounding difference changes a column count only for an arc that is a half
 *  pixel to within it. Measured on 2026-12-01 against `_seed_columns` with numpy
 *  1.26.4, 240 random walks of 8193 to 20000 segments: 64 arcs differ, no column
 *  count does. */
export function numpyPairwiseSum(values: number[]): number {
  return pairwiseSum(values, 0, values.length);
}

function pairwiseSum(a: number[], from: number, n: number): number {
  if (n < 8) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += a[from + i];
    }
    return sum;
  }
  if (n <= PAIRWISE_BLOCK) {
    const r = a.slice(from, from + 8);
    const inBlocks = n - (n % 8);
    for (let i = 8; i < inBlocks; i += 8) {
      for (let k = 0; k < 8; k++) {
        r[k] += a[from + i + k];
      }
    }
    let sum =
      ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
    for (let i = inBlocks; i < n; i++) {
      sum += a[from + i];
    }
    return sum;
  }
  let half = Math.floor(n / 2);
  half -= half % 8;
  return pairwiseSum(a, from, half) + pairwiseSum(a, from + half, n - half);
}

/** Python's `round`: a half goes to the even neighbour (2.5 to 2, 3.5 to 4). */
export function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Arc length of a `[row, col]` polyline in pixels; null when it cannot seed a
 *  kymograph. */
export function seedArcFromRc(polylineRc: number[][]): number | null {
  if (
    polylineRc.length < 2 ||
    !polylineRc.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))
  ) {
    return null;
  }
  const segmentLengths: number[] = [];
  for (let i = 1; i < polylineRc.length; i++) {
    const dr = polylineRc[i][0] - polylineRc[i - 1][0];
    const dc = polylineRc[i][1] - polylineRc[i - 1][1];
    // Not Math.hypot: it rounds differently from np.linalg.norm.
    segmentLengths.push(Math.sqrt(dr * dr + dc * dc));
  }
  return numpyPairwiseSum(segmentLengths);
}

/** Columns of a kymograph seeded on this `[row, col]` polyline: one per pixel of
 *  its arc length. null when it cannot seed one. */
export function seedColumnsFromRc(polylineRc: number[][]): number | null {
  const arc = seedArcFromRc(polylineRc);
  return arc == null ? null : Math.max(2, roundHalfEven(arc) + 1);
}

/** `seedColumnsFromRc` for stored points. The arc is the same whichever of the
 *  two coordinates comes first: IEEE addition is commutative. */
export function seedColumns(
  points: Array<{ x: number; y: number }>
): number | null {
  return seedColumnsFromRc(points.map(p => [p.y, p.x]));
}

// ---------------------------------------------------------------------------
// The track index
// ---------------------------------------------------------------------------

/** Part of the container stamp: bump it when the same rows would give another
 *  index, so that an index cached by an older build reads as stale. */
export const TRACK_INDEX_SCHEMA_VERSION = 1;

/** Deliberately not `MT`: the video editor's `MT<n>` is an ordinal within one
 *  frame and would name a different filament. */
export const KYMO_TRACK_LABEL_PREFIX = 'T';

export interface TrackIndexFrame {
  frameIndex: number;
  imageId: string;
}

export interface TrackEntry {
  trackId: string;
  label: string;
  /** 1-based place in the index. */
  ordinal: number;
  /** Ascending frame indices where the microtubule has its own polyline. */
  framesPresent: number[];
  firstFrameIndex: number;
  lastFrameIndex: number;
  /** Columns of the kymograph, which is seeded on the polyline of
   *  `firstFrameIndex`. */
  nColumns: number;
  /** `canonicalPolylineHash` by decimal frame index, for the frames in
   *  `framesPresent` only: the other rows sample one of these polylines, and
   *  `rowHashesFor` derives them. */
  presentHashes: Record<string, string>;
}

export interface TrackIndex {
  containerId: string;
  /** The container stamp this index was built from. */
  stamp: string;
  /** Every frame of the video, ascending. */
  frames: TrackIndexFrame[];
  tracks: TrackEntry[];
}

/** How often a microtubule's polyline turns around between two frames it is
 *  present in. A turned polyline mirrors its kymograph row. */
export interface TrackIndexStats {
  directionFlips: number;
  consecutivePairs: number;
}

const TRACK_ID_RE = new RegExp(KYMO_LIMITS.idPattern);

/** Whether a stored polygon is a microtubule the kymograph code can follow
 *  through the video. The id pattern is part of it: the kymograph routes refuse
 *  any other id, and the id becomes part of a preview's file name. */
export function isTrackablePolyline(p: unknown): boolean {
  const poly = p as PolylineRecord | null | undefined;
  return (
    poly?.geometry === 'polyline' &&
    typeof poly.trackId === 'string' &&
    TRACK_ID_RE.test(poly.trackId) &&
    Array.isArray(poly.points) &&
    poly.points.length >= 2 &&
    poly.points.every(pt => Number.isFinite(pt?.x) && Number.isFinite(pt?.y))
  );
}

/** Two decimals; a rounded-away negative is the same place as zero. */
function canonicalCoordinate(v: number): string {
  const text = v.toFixed(2);
  return text === '-0.00' ? '0.00' : text;
}

/** Identity of a polyline's geometry. The order of the points is part of it:
 *  the reversed polyline is a mirrored kymograph. */
export function canonicalPolylineHash(
  points: Array<{ x: number; y: number }>
): string {
  const text = points
    .map(p => `${canonicalCoordinate(p.x)},${canonicalCoordinate(p.y)}`)
    .join(';');
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

/** The frame whose polyline a row samples: its own when the microtubule is
 *  present there, else the nearest present one, the earlier of two. */
export function nearestPresentFrame(
  presentAsc: readonly number[],
  frameIndex: number
): number {
  if (presentAsc.length === 0) {
    throw new Error('A track that has no frame has no nearest one');
  }
  // First present frame at or after `frameIndex`.
  let lo = 0;
  let hi = presentAsc.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (presentAsc[mid] < frameIndex) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo === 0) {
    return presentAsc[0];
  }
  if (lo === presentAsc.length) {
    return presentAsc[lo - 1];
  }
  const before = presentAsc[lo - 1];
  const after = presentAsc[lo];
  return frameIndex - before <= after - frameIndex ? before : after;
}

/** The rows of a video that are its frames, in the order given. A row without a
 *  frame index is none, and `(parentVideoId, frameIndex)` is not unique: the
 *  first row of a duplicated index is the frame, as in `fetchPolygonsByFrame`
 *  (kymographService.ts). */
export function firstRowPerFrame<T extends { frameIndex: number | null }>(
  rows: readonly T[]
): T[] {
  const seen = new Set<number>();
  return rows.filter(row => {
    if (row.frameIndex == null || seen.has(row.frameIndex)) {
      return false;
    }
    seen.add(row.frameIndex);
    return true;
  });
}

function trackEntry(index: TrackIndex, trackId: string): TrackEntry {
  const entry = index.tracks.find(t => t.trackId === trackId);
  if (!entry) {
    throw new Error(
      `Track ${trackId} is not in the index of container ${index.containerId}`
    );
  }
  return entry;
}

/** The hash of the geometry EVERY row of the track's kymograph samples, rows on
 *  a neighbouring frame's polyline included. Throws for a track that is not in
 *  the index: an empty answer would pass for "nothing changed". */
export function rowHashesFor(
  index: TrackIndex,
  trackId: string
): Map<number, string> {
  const entry = trackEntry(index, trackId);
  return new Map(
    index.frames.map(({ frameIndex }) => [
      frameIndex,
      entry.presentHashes[
        String(nearestPresentFrame(entry.framesPresent, frameIndex))
      ],
    ])
  );
}

/** One hash for everything that decides where the track's kymograph samples. */
export function trackGeometryHash(index: TrackIndex, trackId: string): string {
  const { nColumns } = trackEntry(index, trackId);
  const rows = [...rowHashesFor(index, trackId)].map(
    ([frameIndex, hash]) => `${frameIndex}:${hash}`
  );
  return createHash('sha1')
    .update(`${nColumns}|${rows.join(',')}`)
    .digest('hex');
}

type Point = { x: number; y: number };

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Whether `b` runs the other way than `a`: the rule of `_align_endpoints`
 *  (`backend/segmentation/api/tracker_kymograph.py`). */
function isReversed(a: Point[], b: Point[]): boolean {
  const [a0, a1] = [a[0], a[a.length - 1]];
  const [b0, b1] = [b[0], b[b.length - 1]];
  return (
    distance(a0, b1) + distance(a1, b0) < distance(a0, b0) + distance(a1, b1)
  );
}

/** The index of a container, plus what the same pass measures about it. */
export function buildTrackIndexWithStats(
  context: KymographContainerContext,
  stamp: string
): { index: TrackIndex; stats: TrackIndexStats } {
  const frames: TrackIndexFrame[] = [];
  const stats: TrackIndexStats = { directionFlips: 0, consecutivePairs: 0 };
  // A Map keeps insertion order, and the frames come ascending: this IS the
  // order of the index, first frame first, then place within that frame.
  const found = new Map<
    string,
    {
      name: string | null;
      nColumns: number;
      hashes: Array<[frameIndex: number, hash: string]>;
      lastPoints: Point[];
    }
  >();

  for (const frame of firstRowPerFrame(context.frames)) {
    const frameIndex = frame.frameIndex;
    frames.push({ frameIndex, imageId: frame.id });

    const seen = new Set<string>();
    for (const polyline of contextFramePolylines(frame)) {
      if (!isTrackablePolyline(polyline) || seen.has(polyline.trackId)) {
        continue;
      }
      seen.add(polyline.trackId);

      const { trackId, points } = polyline;
      let track = found.get(trackId);
      if (track) {
        stats.consecutivePairs++;
        if (isReversed(track.lastPoints, points)) {
          stats.directionFlips++;
        }
        track.lastPoints = points;
      } else {
        track = {
          name: null,
          nColumns: seedColumns(points),
          hashes: [],
          lastPoints: points,
        };
        found.set(trackId, track);
      }
      track.hashes.push([frameIndex, canonicalPolylineHash(points)]);
      if (typeof polyline.name === 'string') {
        track.name ||= polyline.name.trim();
      }
    }
  }

  const tracks = [...found].map(([trackId, track], i): TrackEntry => {
    const framesPresent = track.hashes.map(([frameIndex]) => frameIndex);
    return {
      trackId,
      label: track.name || `${KYMO_TRACK_LABEL_PREFIX}${i + 1}`,
      ordinal: i + 1,
      framesPresent,
      firstFrameIndex: framesPresent[0],
      lastFrameIndex: framesPresent[framesPresent.length - 1],
      nColumns: track.nColumns,
      presentHashes: Object.fromEntries(track.hashes),
    };
  });
  return {
    index: { containerId: context.container.id, stamp, frames, tracks },
    stats,
  };
}

export function buildTrackIndexFromContext(
  context: KymographContainerContext,
  stamp: string
): TrackIndex {
  return buildTrackIndexWithStats(context, stamp).index;
}
