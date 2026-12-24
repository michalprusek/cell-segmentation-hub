/**
 * The axis of one filopodium, from its outline alone.
 *
 * A filopodium is stored as a closed outline and the editor's track view needs
 * three things of it per frame: where its tip is, where its middle is and how
 * long it is. The metrics export measures them on a rasterised skeleton in the
 * ML service (`api/filopodia.py`, `_centerline`); doing that for every polygon
 * of a film just to draw trails would cost an ML round trip per page load.
 *
 * Here the outline is cut at its two far ends into two sides, both sides are
 * resampled to the same number of points and averaged. That is the middle line
 * of any long thin shape, bent ones included. It is a DISPLAY estimate: the
 * numbers of record are the ones in the export.
 *
 * Pure: no Prisma, no HTTP.
 */

export type XY = [number, number];

/** Points on the middle line, both ends included. The ML's centreline uses the
 *  same number (`K` in `api/filopodia.py`). */
export const AXIS_POINTS = 12;

export interface OutlineAxis {
  /** `AXIS_POINTS` points from one end to the other. Which end is the tip is
   *  not known here (see `orientTrack`). */
  line: XY[];
  /** Length of the middle line, px. */
  length: number;
}

const dist2 = (a: XY, b: XY): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

const dist = (a: XY, b: XY): number => Math.sqrt(dist2(a, b));

function farthestFrom(points: XY[], from: XY): number {
  let best = 0;
  let bestD = -1;
  for (let i = 0; i < points.length; i++) {
    const d = dist2(points[i], from);
    if (d > bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** `n` points evenly spaced along `chain`, both ends kept. */
function resample(chain: XY[], n: number): XY[] {
  const at: number[] = [0];
  for (let i = 1; i < chain.length; i++) {
    at.push(at[i - 1] + dist(chain[i], chain[i - 1]));
  }
  const total = at[at.length - 1];
  const out: XY[] = [];
  let k = 0;
  for (let j = 0; j < n; j++) {
    const target = (total * j) / (n - 1);
    while (k < chain.length - 2 && at[k + 1] < target) {
      k++;
    }
    const span = at[k + 1] - at[k];
    const f = span > 0 ? Math.min(1, (target - at[k]) / span) : 0;
    out.push([
      chain[k][0] + f * (chain[k + 1][0] - chain[k][0]),
      chain[k][1] + f * (chain[k + 1][1] - chain[k][1]),
    ]);
  }
  return out;
}

/** The middle line of an outline, or null when it has no extent. */
export function outlineAxis(points: XY[]): OutlineAxis | null {
  if (points.length < 3) {
    return null;
  }
  // The two far ends: farthest from an arbitrary point, then farthest from
  // that, once more to settle. Exact pairs cost O(n²) for the same two ends on
  // a long thin shape.
  let a = farthestFrom(points, points[0]);
  let b = farthestFrom(points, points[a]);
  a = farthestFrom(points, points[b]);
  if (a === b || dist2(points[a], points[b]) === 0) {
    return null;
  }
  if (a > b) {
    [a, b] = [b, a];
  }
  const one = points.slice(a, b + 1);
  const other = [...points.slice(b), ...points.slice(0, a + 1)].reverse();
  const left = resample(one, AXIS_POINTS);
  const right = resample(other, AXIS_POINTS);
  const line = left.map((p, i): XY => [
    (p[0] + right[i][0]) / 2,
    (p[1] + right[i][1]) / 2,
  ]);
  let length = 0;
  for (let i = 1; i < line.length; i++) {
    length += dist(line[i], line[i - 1]);
  }
  return length > 0 ? { line, length } : null;
}

const median = (values: number[]): number => {
  const v = [...values].sort((a, b) => a - b);
  const m = (v.length - 1) / 2;
  return (v[Math.floor(m)] + v[Math.ceil(m)]) / 2;
};

/** The search below settles in a few rounds; the cap only ends a tie that
 *  swings between two answers. */
const SETTLE_ROUNDS = 10;

/**
 * Where the body of each cone is, from the axes of one frame and the centre of
 * the box around each cone (`centres`, one shared array per cone).
 *
 * One long filopodium, or a cone with filopodia on one side only, pulls the box
 * centre away from the body and past the tips of short filopodia. Their bases
 * all sit on the body, so the centre moves to the median of the ends nearer to
 * it, until that no longer changes.
 */
export function bodyCentres(
  lines: ReadonlyArray<XY[] | null>,
  centres: ReadonlyArray<XY>,
): XY[] {
  const body = new Map<XY, XY>();
  for (const boxCentre of new Set(centres)) {
    const own = lines.filter(
      (line, i): line is XY[] => line !== null && centres[i] === boxCentre,
    );
    let at = boxCentre;
    for (let round = 0; own.length > 0 && round < SETTLE_ROUNDS; round++) {
      const near = own.map((line) => {
        const a = line[0];
        const b = line[line.length - 1];
        return dist2(a, at) <= dist2(b, at) ? a : b;
      });
      const next: XY = [
        median(near.map(([x]) => x)),
        median(near.map(([, y]) => y)),
      ];
      const moved = dist(next, at);
      at = next;
      if (moved < 0.5) {
        break;
      }
    }
    body.set(boxCentre, at);
  }
  return centres.map((c) => body.get(c) as XY);
}

/**
 * The axes of one track, all with the base first.
 *
 * The base is the end closer to the centre of the cone, decided once for the
 * whole track (the metrics export decides it per frame). A cone that retracts moves its
 * centre past short filopodia, and deciding per frame swapped base and tip on
 * 11 % of the frame-to-frame links of such a film, which drew the trail of the
 * tip as a zigzag along the filopodium. Each axis is turned to continue the
 * one before it, then the track as a whole is turned so that its bases are, by
 * summed distance, the ends closer to the centre.
 */
export function orientTrack(lines: XY[][], centres: XY[]): XY[][] {
  const out: XY[][] = [];
  let towardsBase = 0;
  lines.forEach((line, i) => {
    const before = out[i - 1];
    const a = line[0];
    const b = line[line.length - 1];
    let turn = false;
    if (before) {
      const p = before[0];
      const q = before[before.length - 1];
      turn = dist(a, q) + dist(b, p) < dist(a, p) + dist(b, q);
    }
    const kept = turn ? [...line].reverse() : line;
    out.push(kept);
    towardsBase +=
      dist(kept[kept.length - 1], centres[i]) - dist(kept[0], centres[i]);
  });
  return towardsBase >= 0 ? out : out.map((line) => [...line].reverse());
}
