import { describe, it, expect } from 'vitest';
import { meanIllumination, parseIlluminationSurface } from '../illumination';
// The profile as `flat_field.py` serialises it, and the mean of ITS evaluation
// along each line. `test_flat_field.py` holds the same file to the Python side.
import fixture from './fixtures/illumination.json';

const at = ([x, y]: number[]) => ({ x, y });

describe('meanIllumination', () => {
  const surface = parseIlluminationSurface(fixture.profile)!;

  it.each(fixture.cases)(
    'agrees with flat_field.py on $name',
    ({ points, shift, mean, cut }) => {
      const value = meanIllumination(surface, points.map(at), shift);
      if (mean === null) {
        expect(value).toBeNull();
      } else {
        // Where the frame's border cuts the line, the cut falls on a sample.
        expect(value).toBeCloseTo(mean, cut ? 3 : 5);
      }
    }
  );

  it('counts every pixel of the line once, however the vertices are spread', () => {
    const [a, b] = [at([100, 100]), at([1400, 1100])];
    const early = Array.from({ length: 50 }, (_, i) =>
      at([100 + 1.3 * i, 100 + i])
    );
    expect(meanIllumination(surface, [...early, b])).toBeCloseTo(
      meanIllumination(surface, [a, b])!,
      5
    );
  });

  it('is null for a line without a length', () => {
    expect(meanIllumination(surface, [])).toBeNull();
    expect(meanIllumination(surface, [at([5, 5])])).toBeNull();
    expect(meanIllumination(surface, [at([5, 5]), at([5, 5])])).toBeNull();
  });
});

describe('parseIlluminationSurface', () => {
  const PLANE = {
    width: 64,
    height: 32,
    terms: [
      [0, 0],
      [1, 0],
    ],
    coefficients: [1, 0.1],
  };

  it('keeps the surface and leaves the provenance out', () => {
    expect(parseIlluminationSurface({ ...PLANE, offset: 109 })).toEqual(PLANE);
  });

  it.each([
    ['nothing', null],
    ['no frame size', { ...PLANE, width: undefined }],
    ['an empty frame', { ...PLANE, height: 0 }],
    ['no terms', { ...PLANE, terms: undefined }],
    ['no surface at all', { ...PLANE, terms: [], coefficients: [] }],
    ['a term without its coefficient', { ...PLANE, coefficients: [1] }],
    ['a coefficient that is no number', { ...PLANE, coefficients: [1, null] }],
    ['a negative exponent', { ...PLANE, terms: [[0, 0], [-1, 0]] }],
    ['a term of one exponent', { ...PLANE, terms: [[0, 0], [1]] }],
  ])('refuses %s', (_what, value) => {
    expect(parseIlluminationSurface(value)).toBeNull();
  });
});
