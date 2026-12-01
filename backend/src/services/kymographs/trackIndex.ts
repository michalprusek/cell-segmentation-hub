/**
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
