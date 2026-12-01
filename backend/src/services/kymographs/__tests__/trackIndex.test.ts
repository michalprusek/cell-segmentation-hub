import { describe, it, expect } from 'vitest';
import {
  numpyPairwiseSum,
  roundHalfEven,
  seedArcFromRc,
  seedColumns,
  seedColumnsFromRc,
} from '../trackIndex';
import parity from './fixtures/seedColumnsParity.json';

describe('seed column rule (parity with tracker_kymograph._seed_columns)', () => {
  type Case = { rc: number[][]; arc: number | null; columns: number | null };
  const cases = parity as Case[];

  it('holds every generated case, so a generator that shrinks its list fails here', () => {
    expect(cases).toHaveLength(112);
    expect(new Set(cases.map(c => c.rc.length))).toEqual(
      new Set([0, 1, 2, 7, 8, 9, 127, 128, 129, 130, 300])
    );
  });

  it.each(cases.map((c, i) => [i, c] as const))(
    'case %i: same columns and the same arc bit for bit',
    (_i, c) => {
      expect(seedColumnsFromRc(c.rc)).toBe(c.columns);
      if (c.arc === null) {
        expect(seedArcFromRc(c.rc)).toBeNull();
      } else {
        expect(Object.is(seedArcFromRc(c.rc), c.arc)).toBe(true);
      }
    }
  );

  it.each([
    [0.5, 0],
    [1.5, 2],
    [2.5, 2],
    [3.5, 4],
    [4.5, 4],
    [2.4999999, 2],
    [2.5000001, 3],
  ])('roundHalfEven(%f) === %i', (v, r) => expect(roundHalfEven(v)).toBe(r));

  it('sizes exact half-pixel arcs like Python: 2.5 -> 3 columns, 3.5 -> 5, 4.5 -> 5, 0.5 -> 2', () => {
    expect(
      [2.5, 3.5, 4.5, 0.5].map(a =>
        seedColumnsFromRc([
          [0, 0],
          [0, a],
        ])
      )
    ).toEqual([3, 5, 5, 2]);
  });

  it('refuses geometry the ML cannot seed (NaN/Inf are TS-only: Python raises on them)', () => {
    expect(seedColumnsFromRc([[0, 0]])).toBeNull();
    expect(
      seedColumnsFromRc([
        [0, 0],
        [Number.NaN, 1],
      ])
    ).toBeNull();
    expect(
      seedColumnsFromRc([
        [0, 0],
        [Number.POSITIVE_INFINITY, 1],
      ])
    ).toBeNull();
    expect(
      seedColumnsFromRc([
        [0, 0],
        [1, Number.NaN],
      ])
    ).toBeNull();
    expect(
      seedColumnsFromRc([
        [0, Number.NEGATIVE_INFINITY],
        [0, 1],
      ])
    ).toBeNull();
  });

  it('seedColumns reads {x,y} as [row=y, col=x]', () =>
    expect(
      seedColumns([
        { x: 0, y: 0 },
        { x: 3, y: 4 },
      ])
    ).toBe(6));

  it('numpyPairwiseSum of fewer than 8 values is a sequential sum from 0', () =>
    expect(Object.is(numpyPairwiseSum([0.1, 0.2, 0.3]), 0.1 + 0.2 + 0.3)).toBe(
      true
    ));
});
