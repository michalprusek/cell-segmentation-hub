/**
 * When one shape becomes several (the Slice tool on a polyline or a closed
 * polygon, the microtubule eraser), which of the pieces is still THAT object,
 * and what every piece keeps.
 *
 * The LARGEST piece keeps every field of the original — `id`, `instanceId`,
 * `trackId`, `name`, `copyOf` — and every other piece is a new object of the
 * same kind, in this frame only. Largest is length along the path for a
 * polyline and area for a closed polygon (a thin sliver can have the longer
 * outline and the most vertices).
 *
 * Every piece keeps what the shape IS: its type (outline or hole), geometry,
 * class, part class, confidence, type label (`mtType`), the microcapsule
 * `complete` flag, the hole's `parent_id` and a neurite's somas. That is how
 * CVAT slices a polygon (`AnnotationsCollection.slice`, cvat-core): both
 * pieces get the label, attributes, group and z-order of the original.
 *
 * Where this deviates from CVAT, which makes BOTH pieces new objects and does
 * not slice tracks at all: one piece here keeps the identity, because the save
 * diffs the frame by trackId (`diffTrackOps`, backend `segmentationService.ts`)
 * and a trackId that vanishes from a frame is deleted from EVERY frame of the
 * video. Slice used to drop it from both halves of a polyline (until #698) and
 * of a closed polygon (until 2026-12-13; a propagate gives a polygon a
 * trackId), so cutting one and saving removed it from the whole video. Only
 * one piece may keep it: two shapes with one trackId in a frame make the
 * tracker's next matching ambiguous.
 */
import {
  calculatePolygonArea,
  distanceToSegment,
  getPolygonCentroid,
  isPointInPolygon,
} from './polygonGeometry';
import type { Point, Polygon } from './segmentation';

export interface SplitIdMinter {
  /** A new polygon id, prefixed like the editor's own for that geometry. */
  id: (geometry: 'polyline' | 'polygon') => string;
  /** A new instanceId with the given prefix (`mt_`, `sperm_` or ''). */
  instanceId: (prefix: string) => string;
}

const randomHex8 = (): string =>
  Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');

export const defaultSplitIdMinter: SplitIdMinter = {
  id: geometry =>
    `${geometry}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
  // Kind-prefixed like the model's own ids, so the tracker and the colour
  // hash keep recognising them.
  instanceId: prefix => `${prefix}${randomHex8()}`,
};

const instancePrefix = (instanceId: string | undefined): string =>
  instanceId?.startsWith('mt_')
    ? 'mt_'
    : instanceId?.startsWith('sperm_')
      ? 'sperm_'
      : '';

export const pathLength = (points: readonly Point[]): number => {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y
    );
  }
  return length;
};

/** The index of the largest piece by `size`, the FIRST of equal ones; -1 for
 *  no pieces. */
function largestPieceIndex(
  pieces: readonly (readonly Point[])[],
  size: (points: Point[]) => number
): number {
  let keeper = -1;
  let largest = -1;
  pieces.forEach((piece, index) => {
    const value = size(piece as Point[]);
    if (value > largest) {
      largest = value;
      keeper = index;
    }
  });
  return keeper;
}

/**
 * Which polyline piece keeps the identity: the longest, the FIRST of equally
 * long ones. One definition for the eraser's live preview and its release, so
 * the piece that holds the id while the button is down is the one that keeps
 * it after. -1 for no pieces.
 */
export function longestPieceIndex(
  pieces: readonly (readonly Point[])[]
): number {
  return largestPieceIndex(pieces, pathLength);
}

/**
 * One polygon per piece, in piece order. `pieces` must be non-degenerate (two
 * or more points for a polyline, three for a closed polygon); the caller
 * decides what is too small to keep.
 */
export function splitShapeIdentity(
  original: Polygon,
  pieces: Point[][],
  mint: SplitIdMinter = defaultSplitIdMinter
): Polygon[] {
  if (pieces.length === 0) return [];

  const isPolyline = original.geometry === 'polyline';
  const keeper = isPolyline
    ? longestPieceIndex(pieces)
    : largestPieceIndex(pieces, calculatePolygonArea);
  const prefix = instancePrefix(original.instanceId);
  // A closed polygon's stored area is shown in the shape list: each piece
  // gets its own, or the one that keeps the id would show the whole's.
  const areaOf = (points: Point[]): number =>
    isPolyline ? 0 : calculatePolygonArea(points);

  return pieces.map((points, index) => {
    if (index === keeper) {
      return isPolyline
        ? { ...original, points }
        : { ...original, points, area: areaOf(points) };
    }
    // What the piece IS carries over; who it is does not. Listed, not
    // spread-and-deleted, so a field added to Polygon later is not silently
    // handed to a stranger (an identity field would duplicate an object).
    const piece: Polygon = {
      id: mint.id(isPolyline ? 'polyline' : 'polygon'),
      points,
      type: original.type,
      area: areaOf(points),
    };
    if (original.geometry !== undefined) piece.geometry = original.geometry;
    // A polyline always gets one (the microtubule panel and the colour hash
    // key on it); a closed polygon only if it had one (a spheroid has none).
    if (isPolyline || original.instanceId !== undefined) {
      piece.instanceId = mint.instanceId(prefix);
    }
    if (original.class !== undefined) piece.class = original.class;
    if (original.partClass !== undefined) piece.partClass = original.partClass;
    if (original.confidence !== undefined)
      piece.confidence = original.confidence;
    if (original.mtType !== undefined) piece.mtType = original.mtType;
    // The model's "cut off by the image border" flag. Kept rather than
    // guessed per piece: without it an excluded capsule's halves are measured
    // again, and a label (`mtType`) still overrides it either way.
    if (original.complete !== undefined) piece.complete = original.complete;
    // A hole's halves are holes of the same outline.
    if (original.parent_id !== undefined) piece.parent_id = original.parent_id;
    // A neurite's piece belongs to the same cell. Both fields as stored:
    // `neuriteSomaIds` reads the piece exactly as it reads the original.
    if (original.somaIds !== undefined) piece.somaIds = [...original.somaIds];
    if (original.somaId !== undefined) piece.somaId = original.somaId;
    // A filopodium's piece stays in its growth cone, and a seam-cut outline's
    // pieces stay flagged (the cut may run through any of them).
    if (original.coneIndex !== undefined) piece.coneIndex = original.coneIndex;
    if (original.seamCut !== undefined) piece.seamCut = original.seamCut;
    return piece;
  });
}

/**
 * Slack for "on the outline": the cut's ends are computed intersections, off
 * by rounding (~1e-13 px at image scale), and 1e-6 px is still far below any
 * annotation's precision.
 */
const ON_OUTLINE_PX = 1e-6;

/** Inside the polygon or on its outline: JTS's `covers` for one point. */
function coversPoint(points: Point[], at: Point): boolean {
  if (isPointInPolygon(at, points)) return true;
  return points.some(
    (start, i) =>
      distanceToSegment(at, start, points[(i + 1) % points.length]) <=
      ON_OUTLINE_PX
  );
}

/**
 * After a closed outline is sliced, each of its holes belongs to the half that
 * contains it. The larger half kept the outline's id, so a hole lying in the
 * other half would otherwise name the wrong outline: the neurite export cuts a
 * hole out of its parent (and leaves it filled in the half it is really in),
 * and a delete scribble inside a hole takes its parent along.
 *
 * A hole whose every vertex lies in one half, or on its outline, belongs to
 * that half: the neurite export's test for "a hole of this region"
 * (`isNestedIn`), made boundary-inclusive like JTS's `covers`. A hole may
 * touch the cut, and a vertex on the cut lies on both halves' outline, where
 * ray casting counts it as outside one of them (CodeRabbit on #701). For
 * halves of one straight cut it is exact, not an approximation: the hole lies
 * inside the outline, so it can reach the other half only across the cut, and
 * a straight edge crosses a straight cut at most once, so it cannot cross and
 * come back between two vertices. The mean of the vertices is not enough on
 * its own: a C-shaped hole wrapped round a notch of the outline has its mean
 * in the notch, outside both halves.
 *
 * A hole the cut runs through has vertices in both halves; it goes to the half
 * that holds the mean of its vertices, and stays with the larger half when
 * neither does. That is where its points are, not where most of its area is.
 *
 * Shapes that do not move are returned as the same objects (the canvas memo
 * skips them), and the same array when nothing moves.
 */
export function reparentHoles(
  polygons: Polygon[],
  originalId: string,
  halves: readonly Polygon[]
): Polygon[] {
  let moved = false;
  const out = polygons.map(polygon => {
    if (polygon.parent_id !== originalId || halves.includes(polygon)) {
      return polygon;
    }
    const at = getPolygonCentroid(polygon.points);
    const home =
      halves.find(half =>
        polygon.points.every(point => coversPoint(half.points, point))
      ) ?? halves.find(half => isPointInPolygon(at, half.points));
    if (!home || home.id === originalId) return polygon;
    moved = true;
    return { ...polygon, parent_id: home.id };
  });
  return moved ? out : polygons;
}
