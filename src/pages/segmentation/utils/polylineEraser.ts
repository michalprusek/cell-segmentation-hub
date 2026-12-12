/**
 * Geometry of the microtubule eraser: a disc of radius r dragged over the
 * canvas removes the part of every polyline it passes over, and splits a
 * polyline it crosses in the middle.
 *
 * Modelled on Xournal++'s "standard" eraser (`src/core/model/eraser/
 * ErasableStroke.cpp`, `src/core/control/tools/EraseHandler.cpp`,
 * `Stroke::cloneSection`; master, read 2026-12-12), which splits strokes:
 *
 *  - Per polyline, the ERASED part is kept during the gesture as a union of
 *    intervals of a path position s = segmentIndex + t, t in [0, 1]
 *    (Xournal++'s `PathParameter`). The polyline itself is not touched until
 *    the release; what remains is the complement (`remainingPieces`).
 *  - A remaining interval becomes a polyline: its two ends interpolated, the
 *    original vertices strictly inside it kept as they are (`cloneSection`).
 *  - Padding: everything within r + (half the drawn line width) of the eraser
 *    is erased, but only the sections the eraser ITSELF reaches
 *    (`ErasableStroke::beginErasure`'s comment). That is what makes "the
 *    circle touches the line" erase something visible: without it a grazing
 *    touch cuts a sub-pixel gap, splitting the microtubule invisibly.
 *
 * Where this deviates from Xournal++, deliberately:
 *  - Xournal++ erases a square around each pointer EVENT (`erase(x, y)`), so a
 *    fast stroke skips what lies between two events. This editor coalesces
 *    moves to one per animation frame (see `scribbleErase.ts`), and two
 *    consecutive points of a fast stroke can be hundreds of pixels apart on
 *    either side of a microtubule. Each eraser SEGMENT is therefore a capsule
 *    (the disc swept from one point to the next), and its intersection with a
 *    polyline segment is computed exactly (`capsuleInterval`).
 *  - A disc, not a square: the owner asked for a radius.
 *  - The padding is the drawn width of an idle polyline, which is constant on
 *    SCREEN here (`overlayScale.ts`), so it is divided by the zoom.
 *
 * As in `scribbleErase.ts` (Excalidraw's eraser), each pointer move tests only
 * the newest eraser segment, and a bounding box rejects most polylines first —
 * a microtubule frame has ~2000 of them.
 */
import type { Point, Polygon } from '@/lib/segmentation';
import { distanceToSegment } from '@/lib/polygonGeometry';
import {
  pathLength,
  splitPolylineIdentity,
  type SplitIdMinter,
} from '@/lib/polylineSplit';
import { STROKE_MULTIPLIER, overlayStrokeBasePx } from './overlayScale';

/** Eraser radius, IMAGE pixels: the slider's range and the default. */
export const ERASER_RADIUS = { min: 1, max: 100, default: 8 } as const;

export const clampEraserRadius = (radius: number): number =>
  Number.isFinite(radius)
    ? Math.min(
        ERASER_RADIUS.max,
        Math.max(ERASER_RADIUS.min, Math.round(radius))
      )
    : ERASER_RADIUS.default;

/** `[` / `]`: about a fifth of the radius per press, at least one pixel —
 *  fine steps where a pixel matters, coarse ones across the 1..100 range. */
export const stepEraserRadius = (radius: number, direction: 1 | -1): number =>
  clampEraserRadius(radius + direction * Math.max(1, Math.round(radius * 0.2)));

/** Width of an idle polyline as drawn, in IMAGE units at this zoom. */
export const polylineDrawnWidth = (zoom: number): number => {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return (overlayStrokeBasePx(z) * STROKE_MULTIPLIER.polyline) / z;
};

/** A closed interval [lo, hi] of path positions, or of a segment's t. */
export type Interval = readonly [number, number];

/**
 * The part of segment a→b within distance `r` of segment c→d — the capsule an
 * eraser disc sweeps from c to d — as [t0, t1] in a→b's own parameter, or
 * `null` when they do not meet.
 *
 * Distance to a convex set is a convex function along a line, so this set is
 * ONE interval. It is the union of the line's intersections with the three
 * convex parts of the capsule (the two end discs and the rectangle between
 * them); being an interval, that union is [min of starts, max of ends].
 */
export function capsuleInterval(
  a: Point,
  b: Point,
  c: Point,
  d: Point,
  r: number
): [number, number] | null {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uu = ux * ux + uy * uy;
  // A zero-length polyline segment is one point: all of it or none of it.
  if (uu === 0) return distanceToSegment(a, c, d) <= r ? [0, 1] : null;

  let lo = Infinity;
  let hi = -Infinity;

  const disc = (centre: Point) => {
    // |a + t·u − centre|² = r²  →  uu·t² + 2·B·t + C = 0
    const wx = a.x - centre.x;
    const wy = a.y - centre.y;
    const B = wx * ux + wy * uy;
    const C = wx * wx + wy * wy - r * r;
    const disc2 = B * B - uu * C;
    if (disc2 < 0) return;
    const root = Math.sqrt(disc2);
    lo = Math.min(lo, (-B - root) / uu);
    hi = Math.max(hi, (-B + root) / uu);
  };
  disc(c);

  const vx = d.x - c.x;
  const vy = d.y - c.y;
  const length = Math.hypot(vx, vy);
  if (length > 0) {
    disc(d);
    // The rectangle: 0 ≤ (P − c)·e ≤ length and |(P − c)·n| ≤ r, with e the
    // unit direction c→d and n its normal. Both are linear in t; clip
    // (Liang–Barsky) against the four half-planes.
    const ex = vx / length;
    const ey = vy / length;
    const wx = a.x - c.x;
    const wy = a.y - c.y;
    let t0 = -Infinity;
    let t1 = Infinity;
    const clip = (v0: number, dv: number, min: number, max: number) => {
      if (dv === 0) {
        if (v0 < min || v0 > max) {
          t0 = Infinity;
          t1 = -Infinity;
        }
        return;
      }
      let ta = (min - v0) / dv;
      let tb = (max - v0) / dv;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
    };
    clip(wx * ex + wy * ey, ux * ex + uy * ey, 0, length);
    clip(-wx * ey + wy * ex, -ux * ey + uy * ex, -r, r);
    if (t0 <= t1) {
      lo = Math.min(lo, t0);
      hi = Math.max(hi, t1);
    }
  }

  lo = Math.max(lo, 0);
  hi = Math.min(hi, 1);
  return lo <= hi ? [lo, hi] : null;
}

/**
 * `intervals` (sorted, disjoint) with `add` merged in. Overlapping and
 * touching intervals become one. Returns the SAME array when `add` is
 * already covered, so a caller can tell "nothing new" by identity.
 */
export function mergeInterval(
  intervals: readonly Interval[],
  add: Interval
): Interval[] {
  let [lo, hi] = add;
  const out: Interval[] = [];
  let i = 0;
  while (i < intervals.length && intervals[i][1] < lo) out.push(intervals[i++]);
  // Already covered by one interval: nothing changes.
  if (i < intervals.length && intervals[i][0] <= lo && intervals[i][1] >= hi) {
    return intervals as Interval[];
  }
  while (i < intervals.length && intervals[i][0] <= hi) {
    lo = Math.min(lo, intervals[i][0]);
    hi = Math.max(hi, intervals[i][1]);
    i++;
  }
  out.push([lo, hi]);
  while (i < intervals.length) out.push(intervals[i++]);
  return out;
}

export interface EraseBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface EraseCandidate {
  id: string;
  points: Point[];
  bbox: EraseBBox;
}

/** The polylines a stroke may erase — open, with two or more points — with
 *  their bounding boxes. Built ONCE per stroke. */
export function prepareEraseCandidates(polygons: Polygon[]): EraseCandidate[] {
  const out: EraseCandidate[] = [];
  for (const polygon of polygons) {
    if (polygon.geometry !== 'polyline') continue;
    const points = polygon.points;
    if (!points || points.length < 2) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const { x, y } of points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    out.push({ id: polygon.id, points, bbox: { minX, minY, maxX, maxY } });
  }
  return out;
}

/**
 * Erase along one eraser segment c→d (a click is c = d) from one polyline.
 *
 * Returns the polyline's new erased intervals, or `null` when nothing new was
 * erased. `erased` is not modified.
 *
 * The padded sections (within r + pad) are merged along the path first; a
 * section is erased only if the eraser itself (within r) reaches it. A
 * section crosses vertices, which is why this is not decided per segment.
 */
export function eraseAlong(
  candidate: EraseCandidate,
  erased: readonly Interval[],
  c: Point,
  d: Point,
  r: number,
  pad: number
): Interval[] | null {
  const reach = r + pad;
  const { bbox } = candidate;
  if (
    Math.max(c.x, d.x) + reach < bbox.minX ||
    Math.min(c.x, d.x) - reach > bbox.maxX ||
    Math.max(c.y, d.y) + reach < bbox.minY ||
    Math.min(c.y, d.y) - reach > bbox.maxY
  ) {
    return null;
  }

  const sMinX = Math.min(c.x, d.x) - reach;
  const sMaxX = Math.max(c.x, d.x) + reach;
  const sMinY = Math.min(c.y, d.y) - reach;
  const sMaxY = Math.max(c.y, d.y) + reach;

  const pts = candidate.points;
  let padded: Interval[] = [];
  const inner: Interval[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    if (
      Math.max(p.x, q.x) < sMinX ||
      Math.min(p.x, q.x) > sMaxX ||
      Math.max(p.y, q.y) < sMinY ||
      Math.min(p.y, q.y) > sMaxY
    ) {
      continue;
    }
    const outer = capsuleInterval(p, q, c, d, reach);
    if (!outer) continue;
    padded = mergeInterval(padded, [i + outer[0], i + outer[1]]);
    if (pad > 0) {
      const core = capsuleInterval(p, q, c, d, r);
      if (core) inner.push([i + core[0], i + core[1]]);
    } else {
      inner.push([i + outer[0], i + outer[1]]);
    }
  }

  let next: Interval[] = erased as Interval[];
  for (const section of padded) {
    const reached = inner.some(
      ([lo, hi]) => lo <= section[1] && hi >= section[0]
    );
    if (reached) next = mergeInterval(next, section);
  }
  return next === erased ? null : next;
}

/** The point at path position s (clamped to the polyline). */
const pointAt = (points: readonly Point[], s: number): Point => {
  const last = points.length - 1;
  if (s <= 0) return points[0];
  if (s >= last) return points[last];
  const i = Math.floor(s);
  const t = s - i;
  if (t === 0) return points[i];
  const a = points[i];
  const b = points[i + 1];
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
};

/** Two points this close are one: an interval end computed as 2.9999999 must
 *  not leave a zero-length segment in front of vertex 3. */
const SAME_POINT_EPS = 1e-9;

/**
 * What is left of a polyline after `erased` (sorted, disjoint path-position
 * intervals): one point list per remaining piece, in path order. A piece
 * shorter than `minLength` (image units) is dropped. With nothing erased the
 * result is `[points]`, the same array.
 */
export function remainingPieces(
  points: Point[],
  erased: readonly Interval[],
  minLength: number
): Point[][] {
  if (erased.length === 0) return [points];
  const last = points.length - 1;
  const kept: Interval[] = [];
  let from = 0;
  for (const [lo, hi] of erased) {
    if (lo > from) kept.push([from, Math.min(lo, last)]);
    from = Math.max(from, hi);
  }
  if (from < last) kept.push([from, last]);

  const pieces: Point[][] = [];
  for (const [lo, hi] of kept) {
    if (hi <= lo) continue;
    const piece: Point[] = [pointAt(points, lo)];
    for (let k = Math.floor(lo) + 1; k < hi; k++) {
      const prev = piece[piece.length - 1];
      const v = points[k];
      if (Math.hypot(v.x - prev.x, v.y - prev.y) > SAME_POINT_EPS) {
        piece.push(v);
      }
    }
    const end = pointAt(points, hi);
    const prev = piece[piece.length - 1];
    if (Math.hypot(end.x - prev.x, end.y - prev.y) > SAME_POINT_EPS) {
      piece.push(end);
    }
    if (piece.length < 2 || pathLength(piece) < minLength) continue;
    pieces.push(piece);
  }
  return pieces;
}

/**
 * The polygon list after an eraser stroke. Every polyline in `pieces` is
 * replaced, where it stood, by its pieces — the longest keeps its identity
 * (`splitPolylineIdentity`). One erased completely is dropped, unless it is in
 * `keep`: those the parent removes itself (a tracked microtubule is removed
 * from this frame on the server first, see `vanishingTracks`). Ids no longer
 * in `polygons` — a reload while the button was held — are ignored.
 *
 * Returns `polygons` itself when nothing changes; untouched polygons are the
 * same objects, so the canvas's memo skips them.
 */
export function applyErasure(
  polygons: Polygon[],
  pieces: ReadonlyMap<string, Point[][]>,
  keep: ReadonlySet<string> = new Set(),
  mint?: SplitIdMinter
): Polygon[] {
  let changed = false;
  const out: Polygon[] = [];
  for (const polygon of polygons) {
    const left = pieces.get(polygon.id);
    if (!left || (left.length === 0 && keep.has(polygon.id))) {
      out.push(polygon);
      continue;
    }
    changed = true;
    out.push(...splitPolylineIdentity(polygon, left, mint));
  }
  return changed ? out : polygons;
}

/**
 * The polylines a stroke erased COMPLETELY whose trackId no polyline of the
 * frame carries afterwards. Dropping one of those from the editor is, on the
 * wire, a delete of that microtubule from EVERY frame of the video at the
 * next save (`diffTrackOps`); they have to be removed from this frame on the
 * server instead. A partly erased one keeps its trackId on its longest piece,
 * so it never vanishes.
 */
export function vanishingTracks(
  polygons: Polygon[],
  pieces: ReadonlyMap<string, Point[][]>
): string[] {
  const surviving = new Set<string>();
  for (const polygon of polygons) {
    const left = pieces.get(polygon.id);
    if (polygon.trackId && (!left || left.length > 0)) {
      surviving.add(polygon.trackId);
    }
  }
  return polygons
    .filter(
      polygon =>
        !!polygon.trackId &&
        pieces.get(polygon.id)?.length === 0 &&
        !surviving.has(polygon.trackId)
    )
    .map(polygon => polygon.id);
}

/**
 * The part of a finished stroke that still applies: polylines that are still
 * in the frame AND still hold the `points` array the stroke was computed from.
 * A reload while the button was held (a WebSocket update, a save adopting the
 * server's copy) replaces that array, and writing pieces of the old geometry
 * over the new one would silently revert it.
 */
export function liveErasures(
  polygons: Polygon[],
  pieces: ReadonlyMap<string, Point[][]>,
  sources: ReadonlyMap<string, Point[]>
): Map<string, Point[][]> {
  const live = new Map<string, Point[][]>();
  for (const polygon of polygons) {
    const left = pieces.get(polygon.id);
    if (left && polygon.points === sources.get(polygon.id)) {
      live.set(polygon.id, left);
    }
  }
  return live;
}

/**
 * What the canvas draws while an eraser stroke is held: every touched
 * polyline replaced, where it stood, by its pieces so far. All pieces keep the
 * original's fields (and so its colour) until the release decides which one
 * keeps the identity; the longest keeps the id too, so its `CanvasPolygon`
 * re-renders rather than remounts. Untouched polygons are the same objects,
 * so the canvas's memo skips them — a frame has ~2000.
 */
export function withErasePreview(
  polygons: Polygon[],
  preview: ReadonlyMap<string, Point[][]> | null | undefined
): Polygon[] {
  if (!preview || preview.size === 0) return polygons;
  const out: Polygon[] = [];
  for (const polygon of polygons) {
    const left = preview.get(polygon.id);
    if (!left) {
      out.push(polygon);
      continue;
    }
    let keeper = -1;
    let longest = -1;
    left.forEach((piece, index) => {
      const length = pathLength(piece);
      if (length > longest) {
        longest = length;
        keeper = index;
      }
    });
    left.forEach((points, index) =>
      out.push({
        ...polygon,
        id: index === keeper ? polygon.id : `${polygon.id}::erasing-${index}`,
        points,
      })
    );
  }
  return out;
}
