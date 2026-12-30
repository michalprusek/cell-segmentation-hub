/**
 * How much light a microtubule got, for the metrics export.
 *
 * `flat_field.py` fits the illumination F of a corrected channel and keeps it
 * in `flat_field.json` as a polynomial with mean 1 over the camera frame. This
 * only READS that surface: the fit and the corrected pictures stay there, and
 * nothing is divided by F here (the stored frames already are).
 * `fixtures/illumination.json` holds this evaluation to `flat_field.py`'s own.
 */

/** `flat_field.SCHEMA`. */
const PROFILE_SCHEMA = 'spheroseg.flat_field/1';

/** A fitted illumination surface: F(x, y) = sum of `c * xn^i * yn^j` over the
 *  exponents of {@link exponents}, one of `coefficients` each, with the pixel
 *  coordinates scaled to about -1..1 over the `width` x `height` frame. */
export interface IlluminationSurface {
  width: number;
  height: number;
  degree: number;
  coefficients: readonly number[];
}

/** The highest degree `flat_field.profile_from_json` takes. */
const MAX_DEGREE = 8;

/** Gauss–Legendre nodes on -1..1 and their weights, which add up to 1. Along a
 *  straight line F is a polynomial of its own degree, and five nodes give the
 *  mean of one up to degree 9 exactly, however long the line is. */
const NODES: ReadonlyArray<readonly [number, number]> = [
  [0, 64 / 225],
  ...[-1, 1].flatMap((side): Array<[number, number]> => {
    const root = 2 * Math.sqrt(10 / 7);
    return [
      [(side * Math.sqrt(5 - root)) / 3, (322 + 13 * Math.sqrt(70)) / 1800],
      [(side * Math.sqrt(5 + root)) / 3, (322 - 13 * Math.sqrt(70)) / 1800],
    ];
  }),
];

/** `[i, j]` of every term, in the order `flat_field.terms` writes them. */
function exponents(degree: number): Array<[number, number]> {
  const terms: Array<[number, number]> = [];
  for (let i = 0; i <= degree; i++) {
    for (let j = 0; j <= degree - i; j++) {
      terms.push([i, j]);
    }
  }
  return terms;
}

/**
 * F of a profile in `flat_field.json`, or null when it is not a whole one: the
 * schema, sizes, degree and numbers `flat_field.profile_from_json` asks for, and
 * the terms its degree has. A surface with a term missing would still give a
 * plausible number. (Python also refuses a surface that falls below 0.2; the
 * upload never writes one.)
 */
export function parseIlluminationSurface(
  value: unknown
): IlluminationSurface | null {
  const { schema, width, height, degree, terms, coefficients } = (value ??
    {}) as Record<string, unknown>;
  const isInteger = (v: unknown, most: number): v is number =>
    Number.isInteger(v) && (v as number) > 0 && (v as number) <= most;
  if (
    schema !== PROFILE_SCHEMA ||
    !isInteger(width, Infinity) ||
    !isInteger(height, Infinity) ||
    !isInteger(degree, MAX_DEGREE) ||
    JSON.stringify(terms) !== JSON.stringify(exponents(degree)) ||
    !Array.isArray(coefficients) ||
    coefficients.length !== exponents(degree).length ||
    !coefficients.every(c => Number.isFinite(c))
  ) {
    return null;
  }
  return { width, height, degree, coefficients: coefficients.map(Number) };
}

/**
 * The mean of F along a centerline drawn on a stored frame, every pixel of its
 * length counting the same. 1 = the frame's mean illumination.
 *
 * `steps` are the shifts `[dy, dx]` that made the stored frame, in their order
 * (`storedFrameShifts`). The illumination belongs to the camera, not to the
 * sample, so F is read at the sensor pixel `(x - dx, y - dy)` of their sum, as
 * the correction did. Each step also left an empty border, and two that cancel
 * out left two: the part of the line over a border had no camera pixel and is
 * not counted; null when nothing is left. (Fill a movie was uploaded with is
 * not known here and counts as picture.)
 */
export function meanIllumination(
  surface: IlluminationSurface,
  points: ReadonlyArray<{ x: number; y: number }>,
  steps: ReadonlyArray<readonly [number, number]> | null = null
): number | null {
  const { width, height, degree, coefficients } = surface;
  let [dy, dx] = [0, 0];
  // The camera's picture in the stored frame, `_box_left` of
  // `build_flat_field.py`: half-open, in whole pixels.
  let [y0, y1, x0, x1] = [0, height, 0, width];
  for (const [down, right] of steps ?? []) {
    [dy, dx] = [dy + down, dx + right];
    [y0, y1] = [Math.max(0, y0 + down), Math.min(height, y1 + down)];
    [x0, x1] = [Math.max(0, x0 + right), Math.min(width, x1 + right)];
  }
  if (y0 >= y1 || x0 >= x1) {
    return null;
  }
  const xPowers = new Array<number>(degree + 1).fill(1);
  const yPowers = new Array<number>(degree + 1).fill(1);
  let sum = 0;
  let measured = 0;
  for (let p = 1; p < points.length; p++) {
    const from = points[p - 1];
    const along = { x: points[p].x - from.x, y: points[p].y - from.y };
    // The stretch of the segment over the picture, as fractions of it. A
    // coordinate names the centre of a pixel, which reaches 0.5 to each side.
    let [start, end] = [0, 1];
    for (const [at, by, low, high] of [
      [from.x, along.x, x0 - 0.5, x1 - 0.5],
      [from.y, along.y, y0 - 0.5, y1 - 0.5],
    ]) {
      if (by !== 0) {
        const [a, b] = [(low - at) / by, (high - at) / by];
        start = Math.max(start, Math.min(a, b));
        end = Math.min(end, Math.max(a, b));
      } else if (at < low || at > high) {
        end = 0;
      }
    }
    const length = Math.hypot(along.x, along.y) * (end - start);
    if (!(length > 0)) {
      continue;
    }
    for (const [node, weight] of NODES) {
      const t = (start + end + node * (end - start)) / 2;
      const x = from.x + t * along.x - dx;
      const y = from.y + t * along.y - dy;
      const xn = (x - (width - 1) / 2) / (width / 2);
      const yn = (y - (height - 1) / 2) / (height / 2);
      for (let n = 1; n <= degree; n++) {
        xPowers[n] = xPowers[n - 1] * xn;
        yPowers[n] = yPowers[n - 1] * yn;
      }
      let f = 0;
      let k = 0;
      for (let i = 0; i <= degree; i++) {
        for (let j = 0; j <= degree - i; j++) {
          f += coefficients[k++] * xPowers[i] * yPowers[j];
        }
      }
      sum += f * weight * length;
    }
    measured += length;
  }
  return measured > 0 ? sum / measured : null;
}
