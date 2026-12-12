/**
 * When one polyline becomes several (the Slice tool, the microtubule eraser),
 * which of the pieces is still THAT object.
 *
 * The LONGEST piece (by length along the path) keeps every field of the
 * original — `id`, `instanceId`, `trackId`, `name`, `copyOf` — and every
 * other piece is a new object of the same kind, in this frame only.
 *
 * Why one piece has to keep the `trackId`: the save diffs the frame by trackId
 * (`diffTrackOps`, backend `segmentationService.ts`), and a trackId that
 * vanishes from a frame is deleted from EVERY frame of the video. Slice used to
 * drop it from both halves (2026-05-13, a day before that diff existed), so
 * cutting a tracked microtubule and saving removed it from the whole video.
 * Only one piece may keep it: two polylines with one trackId in a frame make
 * the tracker's next matching ambiguous, which is what the old code avoided.
 */
import type { Point, Polygon } from './segmentation';

export interface SplitIdMinter {
  /** A new polygon id. */
  id: () => string;
  /** A new instanceId with the given prefix (`mt_`, `sperm_` or ''). */
  instanceId: (prefix: string) => string;
}

const randomHex8 = (): string =>
  Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');

export const defaultSplitIdMinter: SplitIdMinter = {
  id: () => `polyline_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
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

/**
 * Which piece keeps the identity: the longest, the FIRST of equally long ones.
 * One definition for the eraser's live preview and its release, so the piece
 * that holds the id while the button is down is the one that keeps it after.
 * -1 for no pieces.
 */
export function longestPieceIndex(
  pieces: readonly (readonly Point[])[]
): number {
  let keeper = -1;
  let longest = -1;
  pieces.forEach((piece, index) => {
    const length = pathLength(piece);
    if (length > longest) {
      longest = length;
      keeper = index;
    }
  });
  return keeper;
}

/**
 * One polygon per piece, in piece order. `pieces` must be non-degenerate
 * (two or more points each); the caller decides what is too short to keep.
 */
export function splitPolylineIdentity(
  original: Polygon,
  pieces: Point[][],
  mint: SplitIdMinter = defaultSplitIdMinter
): Polygon[] {
  if (pieces.length === 0) return [];

  const keeper = longestPieceIndex(pieces);
  const prefix = instancePrefix(original.instanceId);
  return pieces.map((points, index) => {
    if (index === keeper) return { ...original, points };
    // What the piece IS carries over; who it is does not. Listed, not
    // spread-and-deleted, so a field added to Polygon later is not silently
    // handed to a stranger (an identity field would duplicate an object).
    const piece: Polygon = {
      id: mint.id(),
      points,
      type: original.type,
      geometry: original.geometry,
      area: 0,
      instanceId: mint.instanceId(prefix),
    };
    if (original.class !== undefined) piece.class = original.class;
    if (original.partClass !== undefined) piece.partClass = original.partClass;
    if (original.confidence !== undefined)
      piece.confidence = original.confidence;
    if (original.mtType !== undefined) piece.mtType = original.mtType;
    return piece;
  });
}
