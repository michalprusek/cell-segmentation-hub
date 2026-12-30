/**
 * How much light a microtubule got, for the metrics export.
 *
 * `flat_field.py` fits the illumination F of a corrected channel and keeps it
 * in `flat_field.json` as a polynomial with mean 1 over the camera frame. This
 * only READS that surface: the fit and the corrected pictures stay there, and
 * nothing is divided by F here (the stored frames already are).
 * `fixtures/illumination.json` holds this evaluation to `flat_field.py`'s own.
 */

/** A fitted illumination surface: F(x, y) = sum of
 *  `coefficients[k] * xn^i * yn^j`, `[i, j] = terms[k]`, with the pixel
 *  coordinates scaled to about -1..1 over the `width` x `height` frame. */
export interface IlluminationSurface {
  width: number;
  height: number;
  terms: ReadonlyArray<readonly [number, number]>;
  coefficients: readonly number[];
}

/** Longest stretch of a centerline one sample stands for, in px. F is smooth:
 *  on the profile of the fixture (corner 0.63, centre 1.12) the mean of 3000
 *  random lines moved by at most 3e-6 against a 0.1 px step (4e-4 where the
 *  border of a shifted frame cuts one). */
const STEP_PX = 8;

/**
 * F of `surface` (as `flat_field.json` holds it), or null when it is not one:
 * a non-finite number, a term without its coefficient, a frame without a size.
 */
export function parseIlluminationSurface(
  value: unknown
): IlluminationSurface | null {
  const { width, height, terms, coefficients } = (value ??
    {}) as Partial<Record<keyof IlluminationSurface, unknown>>;
  const isSize = (v: unknown): v is number =>
    Number.isInteger(v) && (v as number) > 0;
  // The writer's own limit on the degree (`profile_from_json`).
  const isExponent = (v: unknown): boolean =>
    Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 8;
  if (
    !isSize(width) ||
    !isSize(height) ||
    !Array.isArray(terms) ||
    !Array.isArray(coefficients) ||
    terms.length === 0 ||
    terms.length !== coefficients.length ||
    !terms.every(
      t => Array.isArray(t) && t.length === 2 && t.every(isExponent)
    ) ||
    !coefficients.every(c => Number.isFinite(c))
  ) {
    return null;
  }
  return {
    width,
    height,
    terms: terms.map(([i, j]) => [i, j] as const),
    coefficients: coefficients.map(Number),
  };
}

/**
 * The mean of F along a centerline drawn on a stored frame, every pixel of its
 * length counting the same. 1 = the frame's mean illumination.
 *
 * `shift` is the `[dy, dx]` the stored frame carries (`registration.json`).
 * The illumination belongs to the camera, not to the sample, so F is read at
 * the sensor pixel `(x - dx, y - dy)`, as the correction did. The part of the
 * line over the empty border such a shift leaves had no camera pixel and is not
 * counted; null when nothing is left.
 */
export function meanIllumination(
  surface: IlluminationSurface,
  points: ReadonlyArray<{ x: number; y: number }>,
  [dy, dx]: readonly number[] = [0, 0]
): number | null {
  const { width, height, terms, coefficients } = surface;
  const degree = Math.max(...terms.map(([i, j]) => Math.max(i, j)));
  const xPowers = new Array<number>(degree + 1).fill(1);
  const yPowers = new Array<number>(degree + 1).fill(1);
  let sum = 0;
  let measured = 0;
  for (let p = 1; p < points.length; p++) {
    const from = points[p - 1];
    const to = points[p];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (!(length > 0)) {
      continue;
    }
    const samples = Math.ceil(length / STEP_PX);
    for (let s = 0; s < samples; s++) {
      const along = (s + 0.5) / samples;
      const x = from.x + along * (to.x - from.x) - dx;
      const y = from.y + along * (to.y - from.y) - dy;
      if (x < 0 || x > width || y < 0 || y > height) {
        continue;
      }
      const xn = (x - (width - 1) / 2) / (width / 2);
      const yn = (y - (height - 1) / 2) / (height / 2);
      for (let n = 1; n <= degree; n++) {
        xPowers[n] = xPowers[n - 1] * xn;
        yPowers[n] = yPowers[n - 1] * yn;
      }
      let f = 0;
      for (let k = 0; k < terms.length; k++) {
        f += coefficients[k] * xPowers[terms[k][0]] * yPowers[terms[k][1]];
      }
      sum += f * (length / samples);
      measured += length / samples;
    }
  }
  return measured > 0 ? sum / measured : null;
}
