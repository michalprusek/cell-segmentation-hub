import { describe, it, expect } from 'vitest';
import type { KymoPoint, KymoTrajectory } from '@/types/kymograph';
import {
  cutRow,
  cutTrajectory,
  splitTrajectory,
  type KymoCutPoint,
  type KymoGeometry,
} from '../trajectoryOps';

// The Split tool since 2026-12-18: a trajectory is cut by a line drawn with
// two clicks, as the video editor's Slice cuts a polyline. Where the line
// crosses decides the row; the split itself is `splitTrajectory`'s
// (trajectoryOps.splitMerge.test).

const rows = (n: number) => Array.from({ length: n }, (_, i) => i);
const G: KymoGeometry = { frames: rows(300), nColumns: 200 };
/** Frames 2, 3 and 4 were deleted: row 2 is frame 5. */
const GAP: KymoGeometry = { frames: [0, 1, 5, 6], nColumns: 50 };

const man = (id: string, points: KymoPoint[]): KymoTrajectory => ({
  id,
  source: 'manual',
  points,
});
const at = (row: number, column: number): KymoCutPoint => ({ row, column });
/** A level line across the whole kymograph at `row`. */
const across = (row: number): [KymoCutPoint, KymoCutPoint] => [
  at(row, -0.5),
  at(row, 199.5),
];

// Column 2 * row, rows 0..10.
const line = man('m_1', [
  [0, 0],
  [10, 20],
]);

describe('cutRow', () => {
  it('cuts between the two rows the line passes between', () => {
    expect(cutRow(line, ...across(4.5), G)).toBe(4);
    expect(cutRow(line, ...across(4.01), G)).toBe(4);
    expect(cutRow(line, ...across(4.99), G)).toBe(4);
  });

  it('a line through a row cuts after that row', () => {
    expect(cutRow(line, ...across(6), G)).toBe(6);
  });

  it('takes the crossing of a slanted line', () => {
    // From (row 2, column 30) to (row 8, column 0) meets column = 2 * row at
    // row 40 / 7 = 5.71.
    expect(cutRow(line, at(2, 30), at(8, 0), G)).toBe(5);
    // Drawn the other way round, the same line.
    expect(cutRow(line, at(8, 0), at(2, 30), G)).toBe(5);
  });

  it('takes the first crossing in time when the line crosses twice', () => {
    // Out to column 30 at row 5 and back to column 10 at row 10: the line at
    // column 20 crosses it at rows 2.5 and 7.5.
    const zigzag = man('m_Z', [
      [0, 10],
      [5, 30],
      [10, 10],
    ]);
    expect(cutRow(zigzag, at(-0.5, 20), at(10.5, 20), G)).toBe(2);
    expect(cutRow(zigzag, at(10.5, 20), at(-0.5, 20), G)).toBe(2);
  });

  it('is null for a line that does not reach the trajectory', () => {
    expect(cutRow(line, at(0, 100), at(10, 120), G)).toBeNull();
    // Short of it: the line ends at column 5, the trajectory is at 10 there.
    expect(cutRow(line, at(5, 0), at(5, 5), G)).toBeNull();
  });

  it('works in ROW space across a deleted frame', () => {
    // Frames 0, 1, 5, 6 are rows 0..3; the trajectory is at column 10 * row.
    const t = man('m_1', [
      [0, 0],
      [6, 30],
    ]);
    expect(cutRow(t, at(1.5, -0.5), at(1.5, 49.5), GAP)).toBe(1);
  });
});

describe('cutTrajectory', () => {
  it('splits where the line crosses, as a split of that row does', () => {
    expect(cutTrajectory([line], 'm_1', ...across(4.5), G, 's_1')).toEqual(
      splitTrajectory([line], 'm_1', 4, G, 's_1')
    );
  });

  it('cuts a detected trajectory as a split of its row does', () => {
    const auto: KymoTrajectory = {
      id: 'a1',
      source: 'auto',
      points: rows(50).map((r): KymoPoint => [r, 10 + 0.5 * r]),
    };
    expect(cutTrajectory([auto], 'a1', ...across(20.5), G, 's_1')).toEqual(
      splitTrajectory([auto], 'a1', 20, G, 's_1')
    );
  });

  it('splits across a deleted frame between the frames on either side', () => {
    const t = man('m_1', [
      [0, 0],
      [6, 30],
    ]);
    const r = cutTrajectory(
      [t],
      'm_1',
      at(1.5, -0.5),
      at(1.5, 49.5),
      GAP,
      's_1'
    );
    expect(r.ok && r.trajectories.map(p => p.points)).toEqual([
      [
        [0, 0],
        [1, 10],
      ],
      [
        [5, 20],
        [6, 30],
      ],
    ]);
  });

  it('refuses a line that does not cross, one through the end and an unknown id', () => {
    expect(
      cutTrajectory([line], 'm_1', at(0, 100), at(10, 120), G, 's_1')
    ).toEqual({
      ok: false,
      refusal: 'no_crossing',
    });
    expect(cutTrajectory([line], 'm_1', ...across(10), G, 's_1')).toEqual({
      ok: false,
      refusal: 'endpoint',
    });
    expect(cutTrajectory([line], 'm_9', ...across(4.5), G, 's_1')).toEqual({
      ok: false,
      refusal: 'not_found',
    });
  });

  it('a cut just after the first point drops that piece and says so', () => {
    const r = cutTrajectory([line], 'm_1', ...across(0.5), G, 's_1');
    expect(r).toMatchObject({ ok: true, warning: 'piece_dropped' });
  });
});
