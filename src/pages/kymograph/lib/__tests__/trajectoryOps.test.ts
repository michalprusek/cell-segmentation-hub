import { describe, it, expect } from 'vitest';
import {
  KYMO_LIMITS,
  type KymoPoint,
  type KymoTrajectory,
} from '@/types/kymograph';
import {
  addDrawnTrajectory,
  appendDraftPoint,
  columnAtRow,
  deleteTrajectory,
  deleteVertex,
  editableAnchors,
  ensureEditable,
  insertVertex,
  mintTrajectoryId,
  moveVertex,
  type KymoGeometry,
  type TrajectoryOpResult,
} from '../trajectoryOps';

const rows = (n: number) => Array.from({ length: n }, (_, i) => i);
const G: KymoGeometry = { frames: rows(300), nColumns: 200 };
/** Frames 2, 3 and 4 were deleted: row 2 is frame 5. */
const GAP: KymoGeometry = { frames: [0, 1, 5, 6], nColumns: 50 };
/** Frames 1 and 2 were deleted: only row 0 is its own frame. */
const EARLY_GAP: KymoGeometry = { frames: [0, 3, 4, 5, 6], nColumns: 50 };

const man = (id: string, points: KymoPoint[]): KymoTrajectory => ({
  id,
  source: 'manual',
  points,
});

/** A random source that returns `xs` in turn. */
const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++];
};

/** 50 detected points on a straight line. */
const straightAuto = (id = 'a1'): KymoTrajectory => ({
  id,
  source: 'auto',
  points: rows(50).map((r): KymoPoint => [r, 10 + 0.3 * r]),
});

const T = man('m_1', [
  [0, 0],
  [5, 10],
  [10, 20],
]);

/** The points of trajectory `id` in a result that must be ok. */
const pointsOf = (r: TrajectoryOpResult, id: string) => {
  expect(r).toMatchObject({ ok: true });
  return r.ok ? r.trajectories.find(t => t.id === id)?.points : undefined;
};

describe('mintTrajectoryId', () => {
  it('skips an id that is taken and matches what the server accepts', () => {
    const id = mintTrajectoryId('m', new Set(['m_00000000']), seq(0, 0.5));
    expect(id).toBe('m_80000000');
    expect(id).toMatch(new RegExp(KYMO_LIMITS.idPattern));
  });

  it('keeps the prefix and pads to eight digits', () => {
    expect(mintTrajectoryId('s', new Set(), seq(1 / 2 ** 32))).toBe(
      's_00000001'
    );
  });

  it('is random without an injected source', () => {
    const ids = new Set(
      rows(50).map(() => mintTrajectoryId('m', new Set<string>()))
    );
    expect(ids.size).toBe(50);
  });
});

describe('ensureEditable and editableAnchors', () => {
  it('turns a detected trajectory into its anchors', () => {
    const auto = straightAuto();
    const edited: KymoTrajectory = {
      id: 'a1',
      source: 'edited',
      points: [
        [0, 10],
        [49, 10 + 0.3 * 49],
      ],
    };
    expect(ensureEditable(auto, G)).toEqual(edited);
    expect(editableAnchors(auto, G)).toEqual(edited.points);
    expect(auto.points).toHaveLength(50);
  });

  it('leaves behind what a measured trajectory carries besides its points', () => {
    const measured = { ...straightAuto(), metrics: null };
    expect(ensureEditable(measured, G)).not.toHaveProperty('metrics');
  });

  it.each<[string, KymoPoint[], KymoPoint[]]>([
    [
      'straight over the rows',
      [
        [0, 0],
        [1, 10],
        [5, 20],
        [6, 30],
      ],
      [
        [0, 0],
        [6, 30],
      ],
    ],
    [
      'straight over the frames only',
      [
        [0, 0],
        [1, 5],
        [5, 25],
        [6, 30],
      ],
      [
        [0, 0],
        [1, 5],
        [5, 25],
        [6, 30],
      ],
    ],
  ])(
    'takes the anchors in ROW space across a deleted frame: %s',
    (_name, points, anchors) => {
      const auto: KymoTrajectory = { id: 'a1', source: 'auto', points };
      expect(editableAnchors(auto, GAP)).toEqual(anchors);
      expect(ensureEditable(auto, GAP)).toEqual({
        id: 'a1',
        source: 'edited',
        points: anchors,
      });
    }
  );

  it.each(['manual', 'edited'] as const)(
    'returns a trajectory that is already anchors as it is (%s)',
    source => {
      // On one straight line: a second simplification would drop the middle.
      const t: KymoTrajectory = { ...T, source };
      expect(ensureEditable(t, G)).toBe(t);
      expect(editableAnchors(t, G)).toBe(t.points);
    }
  );
});

describe('columnAtRow', () => {
  it('interpolates between anchors and answers null outside the span', () => {
    const t = man('m_1', [
      [2, 10],
      [6, 30],
    ]);
    expect(columnAtRow(t, 2, G)).toBe(10);
    expect(columnAtRow(t, 3, G)).toBe(15);
    expect(columnAtRow(t, 6, G)).toBe(30);
    expect(columnAtRow(t, 1, G)).toBeNull();
    expect(columnAtRow(t, 7, G)).toBeNull();
  });

  it('works in ROW space across a deleted frame', () => {
    const t = man('m_1', [
      [0, 0],
      [6, 9],
    ]);
    expect(columnAtRow(t, 1, GAP)).toBe(3);
    expect(columnAtRow(t, 2, GAP)).toBe(6);
  });
});

describe('moveVertex', () => {
  it.each<[number, { row: number; column: number }, KymoPoint]>([
    [1, { row: 12, column: 30 }, [9, 30]],
    [1, { row: -3, column: 30 }, [1, 30]],
    [1, { row: 6, column: 250 }, [6, 199]],
    [1, { row: 6, column: -4 }, [6, 0]],
    [0, { row: 7, column: 1 }, [4, 1]],
    [2, { row: 400, column: 1 }, [299, 1]],
  ])('vertex %i to %o lands on %o', (vertexIndex, target, expected) => {
    const before = structuredClone(T);
    const r = moveVertex([T], 'm_1', vertexIndex, target, G);
    const points = pointsOf(r, 'm_1')!;
    expect(points[vertexIndex]).toEqual(expected);
    // Only that vertex moved, and the original is untouched (undo needs it).
    expect(points.filter((_, i) => i !== vertexIndex)).toEqual(
      T.points.filter((_, i) => i !== vertexIndex)
    );
    expect(T).toEqual(before);
  });

  it('keeps the first vertex on the kymograph', () => {
    const r = moveVertex([T], 'm_1', 0, { row: -5, column: 2 }, G);
    expect(pointsOf(r, 'm_1')![0]).toEqual([0, 2]);
  });

  it('stores the frameIndex of the row, not the row', () => {
    const t = man('m_2', [
      [0, 0],
      [1, 5],
      [6, 9],
    ]);
    const r = moveVertex([t], 'm_2', 1, { row: 2, column: 7 }, GAP);
    expect(pointsOf(r, 'm_2')).toEqual([
      [0, 0],
      [5, 7],
      [6, 9],
    ]);
  });

  it.each<[number, number, KymoPoint]>([
    [2, 2, [4, 7]],
    // As far as the row after the neighbour before it, and before the next.
    [2, -3, [4, 7]],
    [1, 9, [4, 7]],
    [1, -3, [3, 7]],
    [3, -3, [6, 7]],
    [0, 9, [0, 7]],
  ])(
    'keeps to the ROWS between the neighbours: vertex %i to row %i lands on %o',
    (vertexIndex, row, expected) => {
      // Rows 0, 1, 3 and 4.
      const t = man('m_1', [
        [0, 0],
        [3, 9],
        [5, 3],
        [6, 0],
      ]);
      const r = moveVertex(
        [t],
        'm_1',
        vertexIndex,
        { row, column: 7 },
        EARLY_GAP
      );
      expect(pointsOf(r, 'm_1')).toEqual(
        t.points.map((p, i) => (i === vertexIndex ? expected : p))
      );
    }
  );

  it('converts a detected trajectory to its anchors on the first edit', () => {
    const r = moveVertex([straightAuto()], 'a1', 1, { row: 49, column: 40 }, G);
    expect(r).toEqual({
      ok: true,
      selectId: 'a1',
      warning: null,
      trajectories: [
        {
          id: 'a1',
          source: 'edited',
          points: [
            [0, 10],
            [49, 40],
          ],
        },
      ],
    });
  });

  it('leaves the other trajectories the same objects', () => {
    const other = straightAuto('a2');
    const r = moveVertex([other, T], 'm_1', 1, { row: 6, column: 12 }, G);
    expect(r.ok && r.trajectories[0]).toBe(other);
  });

  it('refuses an unknown trajectory and an unknown vertex', () => {
    const target = { row: 6, column: 12 };
    const refused = { ok: false, refusal: 'not_found' };
    expect(moveVertex([T], 'm_9', 1, target, G)).toEqual(refused);
    expect(moveVertex([T], 'm_1', 3, target, G)).toEqual(refused);
    expect(moveVertex([T], 'm_1', -1, target, G)).toEqual(refused);
  });
});

describe('insertVertex', () => {
  const line = man('m_1', [
    [0, 0],
    [10, 20],
  ]);

  it('inserts on the line, so the insertion itself moves nothing', () => {
    expect(insertVertex([line], 'm_1', 5, G)).toEqual({
      ok: true,
      selectId: 'm_1',
      warning: null,
      trajectories: [
        man('m_1', [
          [0, 0],
          [5, 10],
          [10, 20],
        ]),
      ],
    });
  });

  it('refuses a row that has a point and a row outside the span', () => {
    expect(insertVertex([line], 'm_1', 10, G)).toEqual({
      ok: false,
      refusal: 'duplicate_row',
    });
    expect(insertVertex([line], 'm_1', 11, G)).toEqual({
      ok: false,
      refusal: 'outside_span',
    });
  });

  it('refuses a point more than a trajectory may hold', () => {
    const { maxPointsPerTrajectory } = KYMO_LIMITS;
    const long: KymoGeometry = {
      frames: rows(2 * maxPointsPerTrajectory),
      nColumns: 50,
    };
    // Anchors on the even rows, so row 1 is free.
    const holding = (n: number) =>
      man(
        'm_1',
        rows(n).map((i): KymoPoint => [2 * i, 1])
      );
    expect(
      insertVertex([holding(maxPointsPerTrajectory)], 'm_1', 1, long)
    ).toEqual({ ok: false, refusal: 'too_many_points' });
    expect(
      insertVertex([holding(maxPointsPerTrajectory - 1)], 'm_1', 1, long).ok
    ).toBe(true);
  });

  it('works in ROW space across a deleted frame', () => {
    const t = man('m_2', [
      [0, 0],
      [6, 9],
    ]);
    expect(pointsOf(insertVertex([t], 'm_2', 2, GAP), 'm_2')).toEqual([
      [0, 0],
      [5, 6],
      [6, 9],
    ]);
  });

  it('finds the place of the new point by its row', () => {
    const t = man('m_1', [
      [0, 0],
      [3, 9],
      [6, 0],
    ]);
    const insert = (row: number) => insertVertex([t], 'm_1', row, EARLY_GAP);
    expect(pointsOf(insert(2), 'm_1')).toEqual([
      [0, 0],
      [3, 9],
      [4, 6],
      [6, 0],
    ]);
    expect(pointsOf(insert(3), 'm_1')).toEqual([
      [0, 0],
      [3, 9],
      [5, 3],
      [6, 0],
    ]);
    expect(insert(1)).toEqual({ ok: false, refusal: 'duplicate_row' });
    expect(insert(4)).toEqual({ ok: false, refusal: 'duplicate_row' });
  });

  it('converts a detected trajectory and refuses an unknown one', () => {
    const r = insertVertex([straightAuto()], 'a1', 20, G);
    expect(r.ok && r.trajectories[0].source).toBe('edited');
    expect(pointsOf(r, 'a1')!.map(p => p[0])).toEqual([0, 20, 49]);
    expect(insertVertex([T], 'm_9', 5, G)).toEqual({
      ok: false,
      refusal: 'not_found',
    });
  });
});

describe('deleteVertex and deleteTrajectory', () => {
  it('removes a vertex down to two', () => {
    const r = deleteVertex([T], 'm_1', 1, G);
    expect(pointsOf(r, 'm_1')).toEqual([
      [0, 0],
      [10, 20],
    ]);
    expect(deleteVertex(r.ok ? r.trajectories : [], 'm_1', 0, G)).toEqual({
      ok: false,
      refusal: 'min_vertices',
    });
  });

  it('counts the anchors of a detected trajectory, not its points', () => {
    expect(deleteVertex([straightAuto()], 'a1', 0, G)).toEqual({
      ok: false,
      refusal: 'min_vertices',
    });
    const bent: KymoTrajectory = {
      id: 'a1',
      source: 'auto',
      points: rows(21).map((r): KymoPoint => [r, 50 + Math.abs(r - 10)]),
    };
    expect(deleteVertex([bent], 'a1', 1, G)).toMatchObject({
      ok: true,
      trajectories: [
        {
          id: 'a1',
          source: 'edited',
          points: [
            [0, 60],
            [20, 60],
          ],
        },
      ],
    });
  });

  it('refuses an unknown trajectory and an unknown vertex', () => {
    const refused = { ok: false, refusal: 'not_found' };
    expect(deleteVertex([T], 'm_9', 0, G)).toEqual(refused);
    expect(deleteVertex([T], 'm_1', 3, G)).toEqual(refused);
    expect(deleteTrajectory([T], 'm_9')).toEqual(refused);
  });

  it('removes a trajectory and leaves the others the same objects', () => {
    const other = straightAuto('a2');
    const r = deleteTrajectory([T, other], 'm_1');
    expect(r).toEqual({
      ok: true,
      selectId: null,
      warning: null,
      trajectories: [other],
    });
    expect(r.ok && r.trajectories[0]).toBe(other);
  });
});

describe('drawing', () => {
  it('takes only points later in time than the last one', () => {
    const draft: KymoPoint[] = [[3, 1]];
    // The same row would be a segment of no duration.
    expect(appendDraftPoint(draft, { row: 3, column: 9 }, G)).toBeNull();
    expect(appendDraftPoint(draft, { row: 2, column: 9 }, G)).toBeNull();
    expect(appendDraftPoint(draft, { row: 4, column: 250 }, G)).toEqual([
      [3, 1],
      [4, 199],
    ]);
    expect(draft).toEqual([[3, 1]]);
  });

  it('keeps the first point on the kymograph and stores its frameIndex', () => {
    expect(appendDraftPoint([], { row: -2, column: -1 }, G)).toEqual([[0, 0]]);
    expect(appendDraftPoint([], { row: 2, column: 4 }, GAP)).toEqual([[5, 4]]);
    expect(appendDraftPoint([], { row: 9, column: 4 }, GAP)).toEqual([[6, 4]]);
  });

  it('compares rows across a deleted frame', () => {
    expect(appendDraftPoint([[5, 4]], { row: 2, column: 9 }, GAP)).toBeNull();
    expect(appendDraftPoint([[5, 4]], { row: 3, column: 9 }, GAP)).toEqual([
      [5, 4],
      [6, 9],
    ]);
  });

  it('adds what was drawn as a manual trajectory', () => {
    const r = addDrawnTrajectory(
      [T],
      [
        [2, 5],
        [8, 30],
      ],
      G,
      'm_80000000'
    );
    expect(r).toEqual({
      ok: true,
      selectId: 'm_80000000',
      warning: null,
      trajectories: [
        T,
        {
          id: 'm_80000000',
          source: 'manual',
          points: [
            [2, 5],
            [8, 30],
          ],
        },
      ],
    });
    expect(r.ok && r.trajectories[0]).toBe(T);
  });

  it('refuses a draft that goes back in time or leaves the kymograph', () => {
    const refused = { ok: false, refusal: 'not_increasing' };
    const draw = (points: KymoPoint[]) =>
      addDrawnTrajectory([T], points, GAP, 'm_new');
    expect(
      draw([
        [5, 1],
        [1, 2],
      ])
    ).toEqual(refused);
    expect(
      draw([
        [5, 1],
        [5, 2],
      ])
    ).toEqual(refused);
    expect(
      draw([
        [2, 1],
        [5, 2],
      ])
    ).toEqual(refused);
  });

  it('refuses a draft of more points than a trajectory may hold', () => {
    const max = KYMO_LIMITS.maxPointsPerTrajectory;
    const long: KymoGeometry = { frames: rows(max + 1), nColumns: 50 };
    const draw = (n: number) =>
      addDrawnTrajectory(
        [T],
        rows(n).map((r): KymoPoint => [r, 1]),
        long,
        'm_new'
      );
    expect(draw(max + 1)).toEqual({ ok: false, refusal: 'too_many_points' });
    expect(draw(max).ok).toBe(true);
  });

  it('refuses one point and one trajectory too many', () => {
    expect(addDrawnTrajectory([T], [[2, 5]], G, 'm_80000000')).toEqual({
      ok: false,
      refusal: 'min_vertices',
    });
    const draft: KymoPoint[] = [
      [2, 5],
      [8, 30],
    ];
    const holding = (n: number) => rows(n).map(i => man(`m_${i}`, T.points));
    const { maxTrajectoriesPerSet } = KYMO_LIMITS;
    expect(
      addDrawnTrajectory(holding(maxTrajectoriesPerSet), draft, G, 'm_new')
    ).toEqual({ ok: false, refusal: 'too_many_trajectories' });
    expect(
      addDrawnTrajectory(holding(maxTrajectoriesPerSet - 1), draft, G, 'm_new')
        .ok
    ).toBe(true);
  });
});
