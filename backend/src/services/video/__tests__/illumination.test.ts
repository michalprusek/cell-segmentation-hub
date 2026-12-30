import { describe, it, expect } from 'vitest';
import { meanIllumination, parseIlluminationSurface } from '../illumination';
// The profile as `flat_field.py` serialises it, and the mean of ITS evaluation
// along each line. `test_flat_field.py` holds the same file to the Python side.
import fixture from './fixtures/illumination.json';

const at = ([x, y]: number[]) => ({ x, y });
type Steps = [number, number][];

describe('meanIllumination', () => {
  const surface = parseIlluminationSurface(fixture.profile)!;

  it.each(fixture.cases)(
    'agrees with flat_field.py on $name',
    ({ points, steps, mean }) => {
      const value = meanIllumination(surface, points.map(at), steps as Steps);
      if (mean === null) {
        expect(value).toBeNull();
      } else {
        expect(value).toBeCloseTo(mean, 5);
      }
    }
  );

  it('counts every pixel of the line once, however the vertices are spread', () => {
    // On a small frame F bends within a few pixels.
    const small = { ...surface, width: 64, height: 128 };
    const [a, b] = [at([2, 3]), at([62, 123])];
    const early = Array.from({ length: 50 }, (_, i) =>
      at([2 + 0.1 * i, 3 + 0.2 * i])
    );
    expect(meanIllumination(small, [...early, b])).toBeCloseTo(
      meanIllumination(small, [a, b])!,
      12
    );
  });

  it('is null when the shifts left nothing of the picture', () => {
    const line = [at([100, 600]), at([1400, 600])];
    const steps: Steps = [
      [0, 1600],
      [0, -800],
    ];
    expect(meanIllumination(surface, line, steps)).toBeNull();
  });

  it('is null for a line without a length', () => {
    expect(meanIllumination(surface, [])).toBeNull();
    expect(meanIllumination(surface, [at([5, 5])])).toBeNull();
    expect(meanIllumination(surface, [at([5, 5]), at([5, 5])])).toBeNull();
  });
});

describe('parseIlluminationSurface', () => {
  const PLANE = {
    schema: 'spheroseg.flat_field/1',
    width: 64,
    height: 32,
    degree: 1,
    terms: [
      [0, 0],
      [0, 1],
      [1, 0],
    ],
    coefficients: [1, 0.2, 0.1],
  };

  it('keeps the surface and leaves the provenance out', () => {
    expect(parseIlluminationSurface({ ...PLANE, offset: 109 })).toEqual({
      width: 64,
      height: 32,
      degree: 1,
      coefficients: [1, 0.2, 0.1],
    });
  });

  it.each([
    ['nothing', null],
    ['another schema', { ...PLANE, schema: 'spheroseg.flat_field/2' }],
    ['no frame size', { ...PLANE, width: undefined }],
    ['an empty frame', { ...PLANE, height: 0 }],
    ['no degree', { ...PLANE, degree: undefined }],
    ['a degree nobody writes', { ...PLANE, degree: 9 }],
    ['no terms', { ...PLANE, terms: undefined }],
    // Terms and coefficients that agree with each other, not with the degree.
    [
      'a surface with its last term missing',
      {
        ...PLANE,
        terms: PLANE.terms.slice(0, 2),
        coefficients: PLANE.coefficients.slice(0, 2),
      },
    ],
    ['terms in another order', { ...PLANE, terms: [...PLANE.terms].reverse() }],
    ['a term without its coefficient', { ...PLANE, coefficients: [1, 0.2] }],
    ['a coefficient that is no number', { ...PLANE, coefficients: [1, 0.2, null] }],
  ])('refuses %s', (_what, value) => {
    expect(parseIlluminationSurface(value)).toBeNull();
  });
});
