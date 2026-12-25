import { describe, it, expect } from 'vitest';
import {
  KYMO_LIMITS,
  type KymoPoint,
  type KymoTrajectory,
} from '@/types/kymograph';
import {
  appendDraftPoint,
  editableAnchors,
  extendTrajectory,
  trajectoryEndPoint,
  type KymoGeometry,
  type TrajectoryOpResult,
} from '../trajectoryOps';

const rows = (n: number) => Array.from({ length: n }, (_, i) => i);
const G: KymoGeometry = { frames: rows(300), nColumns: 200 };
/** Frames 2, 3 and 4 were deleted: row 2 is frame 5. */
const GAP: KymoGeometry = { frames: [0, 1, 5, 6, 7], nColumns: 50 };

const man = (id: string, points: KymoPoint[]): KymoTrajectory => ({
  id,
  source: 'manual',
  points,
});

/** Rows 10..20, so it can be extended both ways. */
const T = man('m_1', [
  [10, 5],
  [15, 10],
  [20, 15],
]);
const OTHER = man('m_2', [
  [40, 1],
  [50, 2],
]);

/** 50 detected points on a straight line, rows 0..49. */
const straightAuto = (id = 'a1'): KymoTrajectory => ({
  id,
  source: 'auto',
  points: rows(50).map((r): KymoPoint => [r, 10 + 0.3 * r]),
});

const pointsOf = (r: TrajectoryOpResult, id: string) => {
  expect(r).toMatchObject({ ok: true });
  return r.ok ? r.trajectories.find(t => t.id === id)?.points : undefined;
};

describe('appendDraftPoint going earlier', () => {
  it('takes only points earlier in time than the last one', () => {
    const draft: KymoPoint[] = [[10, 5]];
    // The same row would be a segment of no duration.
    expect(
      appendDraftPoint(draft, { row: 10, column: 9 }, G, 'earlier')
    ).toBeNull();
    expect(
      appendDraftPoint(draft, { row: 11, column: 9 }, G, 'earlier')
    ).toBeNull();
    expect(
      appendDraftPoint(draft, { row: 4, column: -3 }, G, 'earlier')
    ).toEqual([
      [10, 5],
      [4, 0],
    ]);
    expect(draft).toEqual([[10, 5]]);
  });

  it('compares rows across a deleted frame', () => {
    // Frame 5 is row 2; frame 1 is row 1, so it is earlier.
    expect(
      appendDraftPoint([[5, 4]], { row: 1, column: 9 }, GAP, 'earlier')
    ).toEqual([
      [5, 4],
      [1, 9],
    ]);
    expect(
      appendDraftPoint([[5, 4]], { row: 3, column: 9 }, GAP, 'earlier')
    ).toBeNull();
  });

  it('still goes later by default', () => {
    expect(appendDraftPoint([[10, 5]], { row: 4, column: 9 }, G)).toBeNull();
    expect(appendDraftPoint([[10, 5]], { row: 12, column: 9 }, G)).toEqual([
      [10, 5],
      [12, 9],
    ]);
  });
});

describe('trajectoryEndPoint', () => {
  it('is the first or the last anchor', () => {
    expect(trajectoryEndPoint(T, 'head', G)).toEqual([10, 5]);
    expect(trajectoryEndPoint(T, 'tail', G)).toEqual([20, 15]);
  });

  it('is an end of the handles a detected trajectory is edited by', () => {
    const auto = straightAuto();
    const anchors = editableAnchors(auto, G);
    expect(trajectoryEndPoint(auto, 'head', G)).toEqual(anchors[0]);
    expect(trajectoryEndPoint(auto, 'tail', G)).toEqual(
      anchors[anchors.length - 1]
    );
    expect(trajectoryEndPoint(auto, 'tail', G)).toEqual(auto.points[49]);
  });
});

describe('extendTrajectory', () => {
  it('adds what was drawn from the tail after it', () => {
    const r = extendTrajectory(
      [T, OTHER],
      'm_1',
      'tail',
      [
        [24, 18],
        [30, 21],
      ],
      G
    );
    expect(r).toEqual({
      ok: true,
      selectId: 'm_1',
      warning: null,
      trajectories: [
        man('m_1', [
          [10, 5],
          [15, 10],
          [20, 15],
          [24, 18],
          [30, 21],
        ]),
        OTHER,
      ],
    });
    // The trajectory an edit does not concern stays the same object.
    expect(r.ok && r.trajectories[1]).toBe(OTHER);
  });

  it('puts what was drawn from the head before it, earliest first', () => {
    // Drawn away from the head: row 6 first, then row 2.
    const r = extendTrajectory(
      [OTHER, T],
      'm_1',
      'head',
      [
        [6, 3],
        [2, 1],
      ],
      G
    );
    expect(pointsOf(r, 'm_1')).toEqual([
      [2, 1],
      [6, 3],
      [10, 5],
      [15, 10],
      [20, 15],
    ]);
    // Same slot, same id.
    expect(r.ok && r.trajectories.map(t => t.id)).toEqual(['m_2', 'm_1']);
  });

  it('turns a detected trajectory into its anchors and marks it edited', () => {
    const auto = straightAuto();
    const anchors = editableAnchors(auto, G);
    const r = extendTrajectory([auto], 'a1', 'tail', [[60, 40]], G);
    expect(r).toMatchObject({ ok: true });
    const extended = r.ok ? r.trajectories[0] : null;
    expect(extended).toEqual({
      id: 'a1',
      source: 'edited',
      points: [...anchors, [60, 40]],
    });
    // Fewer than the 50 detected points: the anchors, not every row.
    expect(extended!.points.length).toBeLessThan(auto.points.length);
  });

  it('keeps a drawn trajectory manual', () => {
    const r = extendTrajectory([T], 'm_1', 'tail', [[25, 20]], G);
    expect(r.ok && r.trajectories[0].source).toBe('manual');
  });

  it('compares rows across a deleted frame', () => {
    const t = man('m_g', [
      [1, 2],
      [5, 4],
    ]);
    // Row 3 (frame 6) is after row 2 (frame 5).
    expect(
      pointsOf(extendTrajectory([t], 'm_g', 'tail', [[6, 7]], GAP), 'm_g')
    ).toEqual([
      [1, 2],
      [5, 4],
      [6, 7],
    ]);
    // Frame 0 is row 0, before frame 1 (row 1).
    expect(
      pointsOf(extendTrajectory([t], 'm_g', 'head', [[0, 1]], GAP), 'm_g')
    ).toEqual([
      [0, 1],
      [1, 2],
      [5, 4],
    ]);
  });

  it('refuses a point that does not go on in time from its end', () => {
    const refused = { ok: false, refusal: 'not_increasing' };
    // On the tail's row, and before it.
    expect(extendTrajectory([T], 'm_1', 'tail', [[20, 9]], G)).toEqual(refused);
    expect(extendTrajectory([T], 'm_1', 'tail', [[18, 9]], G)).toEqual(refused);
    // On the head's row, and after it.
    expect(extendTrajectory([T], 'm_1', 'head', [[10, 9]], G)).toEqual(refused);
    expect(extendTrajectory([T], 'm_1', 'head', [[12, 9]], G)).toEqual(refused);
    // Drawn from the head but in the wrong order: [2, 6] reversed is 6, 2.
    expect(
      extendTrajectory(
        [T],
        'm_1',
        'head',
        [
          [2, 1],
          [6, 3],
        ],
        G
      )
    ).toEqual(refused);
    // A frame the video no longer has.
    expect(extendTrajectory([T], 'm_1', 'tail', [[999, 9]], G)).toEqual(
      refused
    );
  });

  it('refuses nothing drawn and a trajectory that is not there', () => {
    expect(extendTrajectory([T], 'm_1', 'tail', [], G)).toEqual({
      ok: false,
      refusal: 'min_vertices',
    });
    expect(extendTrajectory([T], 'm_x', 'tail', [[30, 1]], G)).toEqual({
      ok: false,
      refusal: 'not_found',
    });
  });

  it('refuses more points than a trajectory may hold', () => {
    const max = KYMO_LIMITS.maxPointsPerTrajectory;
    const long: KymoGeometry = { frames: rows(max + 10), nColumns: 50 };
    const base = man('m_l', [
      [0, 1],
      [1, 1],
    ]);
    const drawn = (n: number) => rows(n).map((r): KymoPoint => [r + 2, 1]);
    expect(
      extendTrajectory([base], 'm_l', 'tail', drawn(max - 1), long)
    ).toEqual({ ok: false, refusal: 'too_many_points' });
    expect(
      extendTrajectory([base], 'm_l', 'tail', drawn(max - 2), long).ok
    ).toBe(true);
  });
});
