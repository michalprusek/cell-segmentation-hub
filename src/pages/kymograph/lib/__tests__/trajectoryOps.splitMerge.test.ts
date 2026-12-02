import { describe, it, expect } from 'vitest';
import {
  KYMO_LIMITS,
  KYMO_TRAJECTORY_SOURCES,
  type KymoPoint,
  type KymoTrajectory,
  type KymoTrajectoryInvalidReason,
} from '@/types/kymograph';
import {
  deleteTrajectory,
  deleteVertex,
  editableAnchors,
  insertVertex,
  mergeTrajectories,
  moveVertex,
  splitTrajectory,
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

/** 50 detected points on a straight line: its anchors are the two ends. */
const straightAuto = (id = 'a1'): KymoTrajectory => ({
  id,
  source: 'auto',
  points: rows(50).map((r): KymoPoint => [r, 10 + 0.5 * r]),
});

const line = man('m_1', [
  [0, 0],
  [10, 20],
]);
const X = man('m_X', [
  [1, 1],
  [2, 2],
]);
const Y = man('m_Y', [
  [1, 5],
  [2, 6],
]);

const listOf = (r: TrajectoryOpResult) => {
  expect(r).toMatchObject({ ok: true });
  return r.ok ? r.trajectories : [];
};

describe('splitTrajectory', () => {
  it('cuts the edge between the clicked row and the next (pylake _split)', () => {
    const r = splitTrajectory([line], 'm_1', 4, G, 's_00000001');
    expect(r).toEqual({
      ok: true,
      selectId: 's_00000001',
      warning: null,
      trajectories: [
        {
          id: 'm_1',
          source: 'manual',
          points: [
            [0, 0],
            [4, 8],
          ],
        },
        {
          id: 's_00000001',
          source: 'manual',
          points: [
            [5, 10],
            [10, 20],
          ],
        },
      ],
    });
  });

  it('reuses an anchor on the cut', () => {
    const t = man('m_1', [
      [0, 0],
      [4, 8],
      [10, 20],
    ]);
    const list = listOf(splitTrajectory([t], 'm_1', 4, G, 's_00000001'));
    expect(list.map(p => p.points)).toEqual([
      [
        [0, 0],
        [4, 8],
      ],
      [
        [5, 10],
        [10, 20],
      ],
    ]);
    // The row after the cut can be the one that has the anchor.
    const next = listOf(splitTrajectory([t], 'm_1', 3, G, 's_00000001'));
    expect(next.map(p => p.points)).toEqual([
      [
        [0, 0],
        [3, 6],
      ],
      [
        [4, 8],
        [10, 20],
      ],
    ]);
  });

  it('keeps every anchor on its side of the cut', () => {
    const t = man('m_1', [
      [0, 0],
      [2, 9],
      [8, 1],
      [10, 20],
    ]);
    const list = listOf(splitTrajectory([t], 'm_1', 5, G, 's_00000001'));
    expect(list.map(p => p.points)).toEqual([
      [
        [0, 0],
        [2, 9],
        [5, 5],
      ],
      [
        [6, 9 - (8 * 4) / 6],
        [8, 1],
        [10, 20],
      ],
    ]);
  });

  it.each<[string, number, KymoPoint[]]>([
    [
      'second',
      9,
      [
        [0, 0],
        [9, 18],
      ],
    ],
    [
      'first',
      0,
      [
        [1, 2],
        [10, 20],
      ],
    ],
  ])(
    'drops a piece of one point and the survivor keeps the id: the %s piece',
    (_piece, row, points) => {
      expect(splitTrajectory([line], 'm_1', row, G, 's_00000001')).toEqual({
        ok: true,
        selectId: 'm_1',
        warning: 'piece_dropped',
        trajectories: [{ id: 'm_1', source: 'manual', points }],
      });
    }
  );

  it('refuses to split where nothing would be left', () => {
    const shortest = man('m_1', [
      [3, 0],
      [4, 20],
    ]);
    expect(splitTrajectory([shortest], 'm_1', 3, G, 's_00000001')).toEqual({
      ok: false,
      refusal: 'min_vertices',
    });
  });

  it('refuses the last row, a row outside the span and an unknown id', () => {
    const split = (id: string, row: number) =>
      splitTrajectory([line], id, row, G, 's_00000001');
    expect(split('m_1', 10)).toEqual({ ok: false, refusal: 'endpoint' });
    expect(split('m_1', 11)).toEqual({ ok: false, refusal: 'outside_span' });
    expect(split('m_1', -1)).toEqual({ ok: false, refusal: 'outside_span' });
    expect(split('m_9', 4)).toEqual({ ok: false, refusal: 'not_found' });
  });

  it('works in ROW space across a deleted frame', () => {
    const t = man('m_1', [
      [0, 0],
      [6, 30],
    ]);
    const list = listOf(splitTrajectory([t], 'm_1', 1, GAP, 's_00000001'));
    expect(list.map(p => p.points)).toEqual([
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

  it('tells an anchor before the cut by its row, not by its frame', () => {
    // The anchor on row 1 is frame 3, a number above the row of the cut.
    const t = man('m_1', [
      [0, 0],
      [3, 9],
      [6, 0],
    ]);
    const list = listOf(
      splitTrajectory([t], 'm_1', 2, EARLY_GAP, 's_00000001')
    );
    expect(list.map(p => p.points)).toEqual([
      [
        [0, 0],
        [3, 9],
        [4, 6],
      ],
      [
        [5, 3],
        [6, 0],
      ],
    ]);
  });

  it('reuses an anchor on the cut after a deleted frame', () => {
    // Rows 0, 1, 3 and 4.
    const t = man('m_1', [
      [0, 0],
      [3, 9],
      [5, 3],
      [6, 0],
    ]);
    const cut = (row: number) =>
      listOf(splitTrajectory([t], 'm_1', row, EARLY_GAP, 's_00000001')).map(
        p => p.points
      );
    expect(cut(1)).toEqual([
      [
        [0, 0],
        [3, 9],
      ],
      [
        [4, 6],
        [5, 3],
        [6, 0],
      ],
    ]);
    expect(cut(2)).toEqual([
      [
        [0, 0],
        [3, 9],
        [4, 6],
      ],
      [
        [5, 3],
        [6, 0],
      ],
    ]);
  });

  it('tells the last row by its row, not by its frame', () => {
    // Row 3 is frame 5. Row 5 is not on the kymograph.
    const t = man('m_1', [
      [0, 0],
      [3, 9],
      [5, 0],
    ]);
    const split = (row: number) =>
      splitTrajectory([t], 'm_1', row, EARLY_GAP, 's_00000001');
    expect(split(3)).toEqual({ ok: false, refusal: 'endpoint' });
    expect(split(4)).toEqual({ ok: false, refusal: 'outside_span' });
    expect(split(5)).toEqual({ ok: false, refusal: 'outside_span' });
  });

  it('cuts a detected trajectory at its anchors', () => {
    const auto = straightAuto();
    expect(listOf(splitTrajectory([auto], 'a1', 20, G, 's_00000001'))).toEqual([
      {
        id: 'a1',
        source: 'edited',
        points: [
          [0, 10],
          [20, 20],
        ],
      },
      {
        id: 's_00000001',
        source: 'edited',
        points: [
          [21, 20.5],
          [49, 34.5],
        ],
      },
    ]);
    expect(auto.points).toHaveLength(50);
  });

  it('puts the second piece after the first and keeps the rest', () => {
    const list = listOf(
      splitTrajectory([X, line, Y], 'm_1', 4, G, 's_00000001')
    );
    expect(list.map(t => t.id)).toEqual(['m_X', 'm_1', 's_00000001', 'm_Y']);
    expect(list[0]).toBe(X);
    expect(list[3]).toBe(Y);
  });

  it('refuses one trajectory too many, but not a split that adds none', () => {
    const full = (n: number) => [
      line,
      ...rows(n - 1).map(i => man(`m_f${i}`, X.points)),
    ];
    const { maxTrajectoriesPerSet: max } = KYMO_LIMITS;
    const split = (n: number, row: number) =>
      splitTrajectory(full(n), 'm_1', row, G, 's_00000001');
    expect(split(max, 4)).toEqual({
      ok: false,
      refusal: 'too_many_trajectories',
    });
    expect(split(max - 1, 4).ok).toBe(true);
    expect(listOf(split(max, 9))).toHaveLength(max);
  });
});

describe('mergeTrajectories', () => {
  const A = man('m_A', [
    [0, 0],
    [10, 10],
  ]);
  const B = man('m_B', [
    [20, 40],
    [30, 50],
  ]);
  const merged: KymoTrajectory = {
    id: 'm_A',
    source: 'manual',
    points: [
      [0, 0],
      [5, 5],
      [25, 45],
      [30, 50],
    ],
  };

  it('keeps the earlier part up to its node and the later part from its node', () => {
    expect(
      mergeTrajectories(
        [A, B],
        { id: 'm_A', row: 5 },
        { id: 'm_B', row: 25 },
        G
      )
    ).toEqual({
      ok: true,
      selectId: 'm_A',
      warning: null,
      trajectories: [merged],
    });
  });

  it('gives the same merge clicked the other way round', () => {
    const r = mergeTrajectories(
      [X, B, A, Y],
      { id: 'm_B', row: 25 },
      { id: 'm_A', row: 5 },
      G
    );
    expect(r).toEqual({
      ok: true,
      selectId: 'm_A',
      warning: null,
      trajectories: [X, merged, Y],
    });
    const list = listOf(r);
    expect(list[0]).toBe(X);
    expect(list[2]).toBe(Y);
  });

  it("puts the result in the earlier trajectory's slot", () => {
    const ids = (list: KymoTrajectory[]) =>
      listOf(
        mergeTrajectories(
          list,
          { id: 'm_A', row: 5 },
          { id: 'm_B', row: 25 },
          G
        )
      ).map(t => t.id);
    expect(ids([A, X, B])).toEqual(['m_A', 'm_X']);
    expect(ids([B, X, A])).toEqual(['m_X', 'm_A']);
  });

  it('refuses two nodes on the same row', () => {
    const C = man('m_C', [
      [0, 30],
      [10, 40],
    ]);
    expect(
      mergeTrajectories([A, C], { id: 'm_A', row: 5 }, { id: 'm_C', row: 5 }, G)
    ).toEqual({ ok: false, refusal: 'same_time_index' });
  });

  it('cuts a detour out of ONE trajectory', () => {
    const t = man('m_1', [
      [0, 0],
      [5, 5],
      [10, 10],
      [15, 15],
    ]);
    const without = [
      man('m_1', [
        [0, 0],
        [3, 3],
        [12, 12],
        [15, 15],
      ]),
    ];
    const between = (from: number, to: number) =>
      listOf(
        mergeTrajectories(
          [t],
          { id: 'm_1', row: from },
          { id: 'm_1', row: to },
          G
        )
      );
    expect(between(3, 12)).toEqual(without);
    expect(between(12, 3)).toEqual(without);
  });

  it('drops what overlaps in time', () => {
    const first = man('m_A', [
      [0, 0],
      [20, 20],
    ]);
    const second = man('m_B', [
      [10, 0],
      [30, 20],
    ]);
    const list = listOf(
      mergeTrajectories(
        [first, second],
        { id: 'm_A', row: 15 },
        { id: 'm_B', row: 25 },
        G
      )
    );
    expect(list.map(t => t.points)).toEqual([
      [
        [0, 0],
        [15, 15],
        [25, 15],
        [30, 20],
      ],
    ]);
  });

  it('joins the end of one to the start of the next at their own anchors', () => {
    const list = listOf(
      mergeTrajectories(
        [A, B],
        { id: 'm_A', row: 10 },
        { id: 'm_B', row: 20 },
        G
      )
    );
    expect(list.map(t => t.points)).toEqual([[...A.points, ...B.points]]);
  });

  it('works in ROW space across a deleted frame', () => {
    const t = man('m_1', [
      [0, 0],
      [6, 30],
    ]);
    const u = man('m_2', [
      [0, 9],
      [6, 39],
    ]);
    const list = listOf(
      mergeTrajectories(
        [t, u],
        { id: 'm_1', row: 1 },
        { id: 'm_2', row: 2 },
        GAP
      )
    );
    expect(list.map(p => p.points)).toEqual([
      [
        [0, 0],
        [1, 10],
        [5, 29],
        [6, 39],
      ],
    ]);
  });

  it('tells the anchors it keeps by their rows, not by their frames', () => {
    const early = man('m_1', [
      [0, 0],
      [3, 9],
      [6, 0],
    ]);
    const late = man('m_2', [
      [0, 20],
      [3, 29],
      [6, 20],
    ]);
    const list = listOf(
      mergeTrajectories(
        [early, late],
        { id: 'm_1', row: 2 },
        { id: 'm_2', row: 3 },
        EARLY_GAP
      )
    );
    expect(list.map(p => p.points)).toEqual([
      [
        [0, 0],
        [3, 9],
        [4, 6],
        [5, 23],
        [6, 20],
      ],
    ]);
  });

  it('is manual only when both parts were', () => {
    const auto: KymoTrajectory = {
      id: 'a1',
      source: 'auto',
      points: rows(11).map((i): KymoPoint => [20 + i, 40 + i]),
    };
    const source = (second: KymoTrajectory) =>
      listOf(
        mergeTrajectories(
          [A, second],
          { id: 'm_A', row: 5 },
          { id: second.id, row: 25 },
          G
        )
      )[0].source;
    expect(source(B)).toBe('manual');
    expect(source(auto)).toBe('edited');
    expect(source({ ...B, source: 'edited' })).toBe('edited');
    // The anchors of the detected part, not its points.
    expect(
      listOf(
        mergeTrajectories(
          [A, auto],
          { id: 'm_A', row: 5 },
          { id: 'a1', row: 25 },
          G
        )
      )
    ).toEqual([
      {
        id: 'm_A',
        source: 'edited',
        points: [
          [0, 0],
          [5, 5],
          [25, 45],
          [30, 50],
        ],
      },
    ]);

    // The other way round: what was detected or edited is the earlier part.
    const intoB = (first: KymoTrajectory) =>
      listOf(
        mergeTrajectories(
          [first, B],
          { id: first.id, row: 5 },
          { id: 'm_B', row: 25 },
          G
        )
      );
    const points = merged.points;
    expect(
      intoB({
        id: 'a1',
        source: 'auto',
        points: rows(11).map((i): KymoPoint => [i, i]),
      })
    ).toEqual([{ id: 'a1', source: 'edited', points }]);
    expect(intoB({ ...A, source: 'edited' })).toEqual([
      { id: 'm_A', source: 'edited', points },
    ]);
  });

  it('refuses an unknown trajectory and a row outside the span', () => {
    const merge = (id: string, row: number) =>
      mergeTrajectories([A, B], { id: 'm_A', row: 5 }, { id, row }, G);
    expect(merge('m_9', 25)).toEqual({ ok: false, refusal: 'not_found' });
    expect(merge('m_B', 31)).toEqual({ ok: false, refusal: 'outside_span' });
    expect(merge('m_B', 12)).toEqual({ ok: false, refusal: 'outside_span' });
    expect(
      mergeTrajectories(
        [A, B],
        { id: 'm_A', row: 12 },
        { id: 'm_B', row: 25 },
        G
      )
    ).toEqual({ ok: false, refusal: 'outside_span' });
    expect(
      mergeTrajectories(
        [A, B],
        { id: 'm_9', row: 5 },
        { id: 'm_B', row: 25 },
        G
      )
    ).toEqual({ ok: false, refusal: 'not_found' });
  });

  it('refuses a result of more points than a trajectory may hold', () => {
    const max = KYMO_LIMITS.maxPointsPerTrajectory;
    const long: KymoGeometry = { frames: rows(2 * max), nColumns: 50 };
    const holding = (id: string, from: number, n: number) =>
      man(
        id,
        rows(n).map((i): KymoPoint => [from + i, 1])
      );
    const first = holding('m_A', 0, max - 2);
    const merge = (n: number) =>
      mergeTrajectories(
        [first, holding('m_B', max, n)],
        { id: 'm_A', row: max - 3 },
        { id: 'm_B', row: max },
        long
      );
    expect(merge(3)).toEqual({ ok: false, refusal: 'too_many_points' });
    expect(listOf(merge(2))[0].points).toHaveLength(max);
  });
});

/** What the server would refuse a set for, or null. */
function objection(
  list: readonly KymoTrajectory[],
  g: KymoGeometry
): KymoTrajectoryInvalidReason | null {
  const { maxTrajectoriesPerSet, maxPointsPerTrajectory } = KYMO_LIMITS;
  const id = new RegExp(KYMO_LIMITS.idPattern);
  const frames = new Set(g.frames);
  if (list.length > maxTrajectoriesPerSet) return 'too_many_trajectories';
  if (new Set(list.map(t => t.id)).size !== list.length) return 'duplicate_id';
  for (const t of list) {
    if (!id.test(t.id)) return 'bad_id';
    if (!KYMO_TRAJECTORY_SOURCES.includes(t.source)) return 'bad_source';
    if (t.points.length < 2) return 'too_few_points';
    if (t.points.length > maxPointsPerTrajectory) return 'too_many_points';
    for (const [i, [frame, column]] of t.points.entries()) {
      // `null >= 0` is true, so a range check alone lets a missing column by.
      if (!Number.isInteger(frame) || !Number.isFinite(column)) {
        return 'bad_point';
      }
      if (!frames.has(frame)) return 'frame_not_in_video';
      if (i > 0 && frame <= t.points[i - 1][0]) return 'frames_not_increasing';
      if (column < 0 || column > g.nColumns - 1) return 'column_out_of_range';
    }
  }
  return null;
}

/** So that an edit in place throws. */
function frozen(list: readonly KymoTrajectory[]) {
  for (const t of list) {
    t.points.forEach(p => Object.freeze(p));
    Object.freeze(t.points);
    Object.freeze(t);
  }
  return Object.freeze(list);
}

describe('any sequence of edits', () => {
  const missing = null as unknown as number;
  const { maxTrajectoriesPerSet, maxPointsPerTrajectory } = KYMO_LIMITS;
  const points = (...last: KymoPoint[]) => [man('m_1', [[0, 0], ...last])];
  const ok = points([6, 49])[0];

  // The next test is worth what this check sees.
  it.each<[KymoTrajectoryInvalidReason | null, KymoTrajectory[]]>([
    [null, []],
    [null, [ok, { ...ok, id: 'm_2' }]],
    [
      'too_many_trajectories',
      rows(maxTrajectoriesPerSet + 1).map(i => ({ ...ok, id: `m_${i}` })),
    ],
    ['duplicate_id', [ok, ok]],
    ['bad_id', [{ ...ok, id: 'm 1' }]],
    ['bad_source', [{ ...ok, source: 'moved' as 'edited' }]],
    ['too_few_points', points()],
    [
      'too_many_points',
      points(...rows(maxPointsPerTrajectory).map((i): KymoPoint => [i, 0])),
    ],
    ['bad_point', points([6, missing])],
    ['bad_point', points([6, NaN])],
    ['bad_point', points([missing, 9])],
    ['bad_point', points([5.5, 9])],
    ['frame_not_in_video', points([2, 9])],
    ['frames_not_increasing', points([0, 9])],
    ['frames_not_increasing', points([6, 9], [5, 9])],
    ['column_out_of_range', points([6, -0.1])],
    ['column_out_of_range', points([6, 49.1])],
  ])('is checked for %s (case %#)', (reason, list) => {
    expect(objection(list, GAP)).toBe(reason);
  });

  it('leaves a list the server accepts and never changes an earlier one', () => {
    // Every third frame was deleted, so a row is never its own frameIndex.
    const g: KymoGeometry = {
      frames: rows(90).filter(f => f % 3 !== 1),
      nColumns: 40,
    };
    let s = 20261201;
    const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32;
    const below = (n: number) => Math.floor(rnd() * n);
    // A pointer can leave the kymograph on every side.
    const anyRow = () => below(g.frames.length + 8) - 4;
    const anyColumn = () => rnd() * (g.nColumns + 20) - 10;

    const detected = (id: string, from: number, n: number): KymoTrajectory => ({
      id,
      source: 'auto',
      points: rows(n).map((i): KymoPoint => [
        g.frames[from + i],
        20 + 15 * Math.sin((from + i) / 4),
      ]),
    });
    let list = frozen([
      detected('a1', 0, 60),
      detected('a2', 10, 30),
      detected('a3', 5, 2),
    ]);
    const done = new Map<string, number>();
    for (let step = 0; step < 3000; step++) {
      if (list.length === 0) list = frozen([detected('a1', 0, 60)]);
      const t = list[below(list.length)];
      const u = list[below(list.length)];
      const vertex = below(editableAnchors(t, g).length);
      const target = { row: anyRow(), column: anyColumn() };
      const ops: Array<[string, () => TrajectoryOpResult]> = [
        ['move', () => moveVertex(list, t.id, vertex, target, g)],
        ['insert', () => insertVertex(list, t.id, anyRow(), g)],
        ['deleteVertex', () => deleteVertex(list, t.id, vertex, g)],
        ['split', () => splitTrajectory(list, t.id, anyRow(), g, `s_${step}`)],
        [
          'merge',
          () =>
            mergeTrajectories(
              list,
              { id: t.id, row: anyRow() },
              { id: u.id, row: anyRow() },
              g
            ),
        ],
        // Rare, or little is left for the other edits to work on.
        ...(step % 40 === 0
          ? ([['delete', () => deleteTrajectory(list, t.id)]] as Array<
              [string, () => TrajectoryOpResult]
            >)
          : []),
      ];
      const [name, op] = ops[below(ops.length)];
      const r = op();
      if (!r.ok) continue;
      expect(objection(r.trajectories, g), `${name}, step ${step}`).toBeNull();
      done.set(name, (done.get(name) ?? 0) + 1);
      list = frozen(r.trajectories);
    }
    // Each kind of edit really happened, not only its refusal.
    for (const name of ['move', 'insert', 'deleteVertex', 'split', 'merge']) {
      expect(done.get(name) ?? 0, name).toBeGreaterThan(20);
    }
    expect(done.get('delete') ?? 0).toBeGreaterThan(0);
  });
});
