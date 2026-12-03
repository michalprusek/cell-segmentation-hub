import { describe, expect, it, vi } from 'vitest';

// trajectorySetStore.ts loads trackIndex.ts, which loads Prisma, the logger and
// the cache. The functions tested here are pure; the mocks only keep those
// modules from reaching out.
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const cache = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  type Options = { namespace?: string };
  return {
    get: vi.fn(
      async (key: string, opts?: Options) =>
        store.get(`${opts?.namespace}:${key}`) ?? null
    ),
    set: vi.fn(async (key: string, value: unknown, opts?: Options) => {
      store.set(
        `${opts?.namespace}:${key}`,
        JSON.parse(JSON.stringify(value))
      );
      return true;
    }),
  };
});
vi.mock('../../cacheService', () => ({
  cacheService: { get: cache.get, set: cache.set },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));

import type { TrackIndex } from '../trackIndex';
import {
  KYMO_REATTACH_MIN_MATCH,
  KymoSetConflictError,
  KymoSetNotFoundError,
  KymoSetStateError,
  changedFramesBetween,
  fingerprintFor,
  planReconcile,
  rescaleTrajectories,
  toSetDto,
  type KymoSetRecord,
  type ReconcileChange,
} from '../trajectorySetStore';
import type { KymoSetStatus, KymoTrajectory } from '../../../types/kymograph';

const TEN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** `h0`..`h9` on the given frames. */
function baseline(frames: number[] = TEN): Record<number, string> {
  return Object.fromEntries(frames.map(f => [f, `h${f}`]));
}

interface TrackSpec {
  trackId: string;
  ordinal: number;
  nColumns: number;
  /** frameIndex -> hash, present frames only; the other rows fall back to
   *  the nearest present frame, as rowHashesFor derives them. */
  present: Record<number, string>;
}

function index(frames: number[], tracks: TrackSpec[]): TrackIndex {
  return {
    containerId: 'c1',
    stamp: 's',
    frames: frames.map(f => ({ frameIndex: f, imageId: `i${f}` })),
    tracks: tracks.map(t => {
      const framesPresent = Object.keys(t.present)
        .map(Number)
        .sort((a, b) => a - b);
      return {
        trackId: t.trackId,
        label: `T${t.ordinal}`,
        ordinal: t.ordinal,
        framesPresent,
        firstFrameIndex: framesPresent[0],
        lastFrameIndex: framesPresent[framesPresent.length - 1],
        nColumns: t.nColumns,
        presentHashes: Object.fromEntries(
          Object.entries(t.present).map(([f, h]) => [String(f), h])
        ),
      };
    }),
  };
}

const TRAJECTORIES: KymoTrajectory[] = [
  {
    id: 'a1',
    source: 'auto',
    points: [
      [0, 50],
      [9, 100],
    ],
  },
];

function set(opts: {
  id: string;
  trackId: string;
  channel?: string;
  status?: KymoSetStatus;
  frames?: Record<number, string>;
  nColumns?: number;
  changedFrames?: number[] | null;
  version?: number;
  updatedAt?: Date;
}): KymoSetRecord {
  const frames = opts.frames ?? baseline();
  return {
    id: opts.id,
    projectId: 'p1',
    containerId: 'c1',
    trackId: opts.trackId,
    channel: opts.channel ?? 'GFP',
    trajectories: JSON.parse(JSON.stringify(TRAJECTORIES)),
    fingerprint: {
      seedFrameIndex: 0,
      nColumns: opts.nColumns ?? 101,
      frames: Object.fromEntries(
        Object.entries(frames).map(([f, h]) => [String(f), h])
      ),
    },
    status: opts.status ?? 'ok',
    changedFrames: opts.changedFrames ?? null,
    detection: null,
    version: opts.version ?? 3,
    updatedById: 'u1',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: opts.updatedAt ?? new Date('2026-11-02T00:00:00.000Z'),
  };
}

/** The set as the store writes it. Built from the same record object that was
 *  planned, so a plan that rewrote the baseline in place is seen next time. */
function applied(s: KymoSetRecord, change: ReconcileChange): KymoSetRecord {
  return {
    ...s,
    trackId: change.toTrackId ?? s.trackId,
    status: change.status,
    changedFrames: change.changedFrames,
    trajectories: change.trajectories,
    fingerprint: { ...s.fingerprint, nColumns: change.nColumns },
    version: s.version + 1,
  };
}

/** The baseline a set was planned with, to prove nothing rewrote it. */
function baselineOf(s: KymoSetRecord) {
  return {
    frames: { ...s.fingerprint.frames },
    seedFrameIndex: s.fingerprint.seedFrameIndex,
  };
}

function expectBaselineKept(
  s: KymoSetRecord,
  before: ReturnType<typeof baselineOf>
) {
  expect(s.fingerprint.frames).toEqual(before.frames);
  expect(s.fingerprint.seedFrameIndex).toBe(before.seedFrameIndex);
}

/** T2 holds `h<f>` on every frame except those in `differ`. */
function t2(differ: number[] = [], nColumns = 101): TrackSpec {
  const present: Record<number, string> = {};
  for (const f of TEN) {
    present[f] = differ.includes(f) ? `x${f}` : `h${f}`;
  }
  return { trackId: 'T2', ordinal: 2, nColumns, present };
}

describe('fingerprintFor', () => {
  it('records the hash of every row, the fallback rows included', () => {
    const idx = index(TEN, [
      {
        trackId: 'T',
        ordinal: 1,
        nColumns: 77,
        present: { 2: 'p2', 5: 'p5', 8: 'p8' },
      },
    ]);
    expect(fingerprintFor(idx, 'T')).toEqual({
      seedFrameIndex: 2,
      nColumns: 77,
      frames: {
        '0': 'p2',
        '1': 'p2',
        '2': 'p2',
        '3': 'p2',
        '4': 'p5',
        '5': 'p5',
        '6': 'p5',
        '7': 'p8',
        '8': 'p8',
        '9': 'p8',
      },
    });
  });

  it('throws for a track that is not in the index', () => {
    expect(() => fingerprintFor(index(TEN, []), 'T')).toThrow();
  });
});

describe('rescaleTrajectories', () => {
  it('maps columns linearly between the two column spaces', () => {
    expect(rescaleTrajectories(TRAJECTORIES, 101, 201)[0].points).toEqual([
      [0, 100],
      [9, 200],
    ]);
  });

  it('keeps the points when the column space is the same', () => {
    expect(rescaleTrajectories(TRAJECTORIES, 101, 101)).toEqual(TRAJECTORIES);
  });

  it('clamps a column that lands above the last one', () => {
    const outside: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'manual',
        points: [
          [0, 100.5],
          [1, 3],
        ],
      },
    ];
    expect(rescaleTrajectories(outside, 101, 201)[0].points).toEqual([
      [0, 200],
      [1, 6],
    ]);
  });

  it('does not change its input', () => {
    const input = JSON.parse(JSON.stringify(TRAJECTORIES));
    rescaleTrajectories(input, 101, 201);
    expect(input).toEqual(TRAJECTORIES);
  });
});

describe('changedFramesBetween', () => {
  it('lists frames whose hash differs or is missing on one side, sorted', () => {
    expect(
      changedFramesBetween(
        { '1': 'a', '2': 'b', '4': 'x' },
        new Map([
          [1, 'a'],
          [2, 'B'],
          [3, 'c'],
        ])
      )
    ).toEqual([2, 3, 4]);
  });

  it('sorts numerically, not as text', () => {
    expect(
      changedFramesBetween({ '10': 'a', '9': 'b' }, new Map([[2, 'c']]))
    ).toEqual([2, 9, 10]);
  });
});

describe('planReconcile', () => {
  const tIdx = (differ: number[] = [], nColumns = 101) =>
    index(TEN, [
      {
        trackId: 'T',
        ordinal: 1,
        nColumns,
        present: Object.fromEntries(
          TEN.map(f => [f, differ.includes(f) ? `x${f}` : `h${f}`])
        ),
      },
    ]);

  it('leaves an orphaned set alone', () => {
    const s = set({ id: 's1', trackId: 'T', status: 'orphaned' });
    expect(planReconcile(tIdx([3]), [s])).toEqual([]);
    expect(planReconcile(index(TEN, [t2()]), [s])).toEqual([]);
  });

  it('changes nothing for an anchored set whose geometry is unchanged', () => {
    expect(planReconcile(tIdx(), [set({ id: 's1', trackId: 'T' })])).toEqual(
      []
    );
  });

  it('marks an anchored set for review when a frame changed, once', () => {
    const s = set({ id: 's1', trackId: 'T' });
    const changes = planReconcile(tIdx([3]), [s]);
    expect(changes).toEqual([
      {
        setId: 's1',
        expectedVersion: 3,
        kind: 'review',
        fromTrackId: 'T',
        toTrackId: 'T',
        status: 'needs_review',
        changedFrames: [3],
        nColumns: 101,
        trajectories: TRAJECTORIES,
        matchRatio: null,
      },
    ]);

    const after = applied(s, changes[0]);
    expect(planReconcile(tIdx([3]), [after])).toEqual([]);
  });

  it('adds the changed frames to those already listed, sorted', () => {
    const s = set({
      id: 's1',
      trackId: 'T',
      status: 'needs_review',
      changedFrames: [7],
    });
    expect(planReconcile(tIdx([3]), [s])).toEqual([
      expect.objectContaining({
        kind: 'review',
        status: 'needs_review',
        changedFrames: [3, 7],
      }),
    ]);
  });

  it('rescales an anchored set whose kymograph changed width', () => {
    const changes = planReconcile(tIdx([], 201), [
      set({ id: 's1', trackId: 'T' }),
    ]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      kind: 'review',
      status: 'needs_review',
      changedFrames: [],
      nColumns: 201,
    });
    expect(changes[0].trajectories[0].points).toEqual([
      [0, 100],
      [9, 200],
    ]);
  });

  it('rescales a set under review when a frame it already lists changes width again', () => {
    // Frame 0 is listed already, so the list does not grow: only the width
    // tells this index apart from what is stored.
    const s = set({
      id: 's1',
      trackId: 'T',
      status: 'needs_review',
      changedFrames: [0],
    });
    const changes = planReconcile(tIdx([0], 201), [s]);
    expect(changes).toEqual([
      {
        setId: 's1',
        expectedVersion: 3,
        kind: 'review',
        fromTrackId: 'T',
        toTrackId: 'T',
        status: 'needs_review',
        changedFrames: [0],
        nColumns: 201,
        trajectories: [
          {
            ...TRAJECTORIES[0],
            points: [
              [0, 100],
              [9, 200],
            ],
          },
        ],
        matchRatio: null,
      },
    ]);

    expect(planReconcile(tIdx([0], 201), [applied(s, changes[0])])).toEqual(
      []
    );
  });

  it(`re-attaches at exactly the ${KYMO_REATTACH_MIN_MATCH} match ratio`, () => {
    const s = set({ id: 's1', trackId: 'T_old' });
    expect(planReconcile(index(TEN, [t2([6])]), [s])).toEqual([
      {
        setId: 's1',
        expectedVersion: 3,
        kind: 'reattach',
        fromTrackId: 'T_old',
        toTrackId: 'T2',
        status: 'needs_review',
        changedFrames: [6],
        nColumns: 101,
        trajectories: TRAJECTORIES,
        matchRatio: 0.9,
      },
    ]);
  });

  it('re-attaches a full match without asking for a review', () => {
    expect(
      planReconcile(index(TEN, [t2()]), [set({ id: 's1', trackId: 'T_old' })])
    ).toEqual([
      expect.objectContaining({
        kind: 'reattach',
        toTrackId: 'T2',
        status: 'ok',
        changedFrames: null,
        matchRatio: 1,
      }),
    ]);
  });

  it('keeps a needs-review status and its frames on a full re-attach', () => {
    const s = set({
      id: 's1',
      trackId: 'T_old',
      status: 'needs_review',
      changedFrames: [4],
    });
    expect(planReconcile(index(TEN, [t2()]), [s])).toEqual([
      expect.objectContaining({
        kind: 'reattach',
        status: 'needs_review',
        changedFrames: [4],
      }),
    ]);
  });

  it('orphans a set that matches no track well enough', () => {
    expect(
      planReconcile(index(TEN, [t2([6, 7])]), [
        set({ id: 's1', trackId: 'T_old' }),
      ])
    ).toEqual([
      expect.objectContaining({
        setId: 's1',
        kind: 'orphan',
        status: 'orphaned',
        fromTrackId: 'T_old',
        toTrackId: null,
        changedFrames: null,
        nColumns: 101,
        trajectories: TRAJECTORIES,
      }),
    ]);
  });

  it('keeps the changed frames of a set under review that it orphans', () => {
    // Orphaning changes the status and nothing else, so the frames that were
    // still waiting for review stay listed.
    const s = set({
      id: 's1',
      trackId: 'T_old',
      status: 'needs_review',
      changedFrames: [4],
    });
    expect(planReconcile(index(TEN, [t2([6, 7])]), [s])).toEqual([
      {
        setId: 's1',
        expectedVersion: 3,
        kind: 'orphan',
        fromTrackId: 'T_old',
        toTrackId: null,
        status: 'orphaned',
        changedFrames: [4],
        nColumns: 101,
        trajectories: TRAJECTORIES,
        matchRatio: 0.8,
      },
    ]);
  });

  it('picks the best match, then the smaller ordinal', () => {
    const t1Near: TrackSpec = { ...t2([6]), trackId: 'T1', ordinal: 1 };
    expect(
      planReconcile(index(TEN, [t1Near, t2()]), [
        set({ id: 's1', trackId: 'T_old' }),
      ])[0]
    ).toMatchObject({ kind: 'reattach', toTrackId: 'T2', matchRatio: 1 });

    // Listed out of ordinal order, and the later id sorts first, so neither
    // array order nor the id decides.
    const tb: TrackSpec = { ...t2(), trackId: 'Tb', ordinal: 1 };
    const ta: TrackSpec = { ...t2(), trackId: 'Ta', ordinal: 2 };
    expect(
      planReconcile(index(TEN, [ta, tb]), [
        set({ id: 's1', trackId: 'T_old' }),
      ])[0]
    ).toMatchObject({ kind: 'reattach', toTrackId: 'Tb' });
  });

  describe('two sets claiming one track on one channel', () => {
    it('gives it to the one with more matches, for review', () => {
      const nine = set({ id: 's1', trackId: 'T_x', frames: baseline() });
      const ten = set({ id: 's2', trackId: 'T_y' });
      // s1's baseline differs from T2 on frame 6 only: 9 matches.
      nine.fingerprint.frames['6'] = 'other';
      expect(planReconcile(index(TEN, [t2()]), [nine, ten])).toEqual([
        expect.objectContaining({
          setId: 's1',
          kind: 'orphan',
          status: 'orphaned',
          toTrackId: null,
        }),
        expect.objectContaining({
          setId: 's2',
          kind: 'reattach',
          toTrackId: 'T2',
          status: 'needs_review',
          changedFrames: [],
        }),
      ]);
    });

    it('counts matching rows, not their share of the baseline', () => {
      // s2 was saved on 20 frames, before frames 18 and 19 were deleted; s1
      // was saved later on the 18 that remain and differs on frame 3. s2
      // reproduces 18 rows (share 0.9), s1 only 17 (share 17/18). The newer
      // save and the smaller id both favour s1, so only the count picks s2.
      const twenty = Array.from({ length: 20 }, (_, f) => f);
      const eighteen = twenty.slice(0, 18);
      const older = set({
        id: 's2',
        trackId: 'T_x',
        frames: baseline(twenty),
        updatedAt: new Date('2026-11-04T00:00:00.000Z'),
      });
      const newer = set({
        id: 's1',
        trackId: 'T_y',
        frames: { ...baseline(eighteen), 3: 'other' },
        updatedAt: new Date('2026-11-05T00:00:00.000Z'),
      });
      const idx = index(eighteen, [
        { trackId: 'T2', ordinal: 2, nColumns: 101, present: baseline(eighteen) },
      ]);
      expect(planReconcile(idx, [older, newer])).toEqual([
        expect.objectContaining({
          setId: 's2',
          kind: 'reattach',
          toTrackId: 'T2',
          status: 'needs_review',
          changedFrames: [18, 19],
          matchRatio: 0.9,
        }),
        expect.objectContaining({
          setId: 's1',
          kind: 'orphan',
          status: 'orphaned',
          toTrackId: null,
          matchRatio: 17 / 18,
        }),
      ]);
    });

    it('on equal matches gives it to the newer save', () => {
      const newer = set({
        id: 's9',
        trackId: 'T_x',
        updatedAt: new Date('2026-11-05T00:00:00.000Z'),
      });
      const older = set({
        id: 's1',
        trackId: 'T_y',
        updatedAt: new Date('2026-11-04T00:00:00.000Z'),
      });
      const changes = planReconcile(index(TEN, [t2()]), [older, newer]);
      expect(changes.map(c => [c.setId, c.kind])).toEqual([
        ['s1', 'orphan'],
        ['s9', 'reattach'],
      ]);
    });

    it('on equal matches and times gives it to the smaller id', () => {
      const changes = planReconcile(index(TEN, [t2()]), [
        set({ id: 's9', trackId: 'T_x' }),
        set({ id: 's1', trackId: 'T_y' }),
      ]);
      expect(changes.map(c => [c.setId, c.kind])).toEqual([
        ['s9', 'orphan'],
        ['s1', 'reattach'],
      ]);
    });
  });

  it('re-attaches claimants on different channels independently', () => {
    const nine = set({ id: 's1', trackId: 'T_x', channel: 'IRM' });
    nine.fingerprint.frames['6'] = 'other';
    const ten = set({ id: 's2', trackId: 'T_y', channel: 'GFP' });
    expect(planReconcile(index(TEN, [t2()]), [nine, ten])).toEqual([
      expect.objectContaining({
        setId: 's1',
        kind: 'reattach',
        toTrackId: 'T2',
        status: 'needs_review',
        changedFrames: [6],
      }),
      expect.objectContaining({
        setId: 's2',
        kind: 'reattach',
        toTrackId: 'T2',
        status: 'ok',
        changedFrames: null,
      }),
    ]);
  });

  it('orphans a claimant of a track that an anchored set already holds', () => {
    const holder = set({ id: 's1', trackId: 'T2', channel: 'GFP' });
    const claimant = set({ id: 's2', trackId: 'T_old', channel: 'GFP' });
    const otherChannel = set({ id: 's3', trackId: 'T_x', channel: 'IRM' });
    expect(
      planReconcile(index(TEN, [t2()]), [holder, claimant, otherChannel])
    ).toEqual([
      expect.objectContaining({ setId: 's2', kind: 'orphan' }),
      expect.objectContaining({ setId: 's3', kind: 'reattach' }),
    ]);
  });

  it('orphans a set with an empty baseline', () => {
    expect(
      planReconcile(index(TEN, [t2()]), [
        set({ id: 's1', trackId: 'T_old', frames: {} }),
      ])
    ).toEqual([expect.objectContaining({ kind: 'orphan', status: 'orphaned' })]);
  });

  it('scores against the saved baseline, so a deleted frame counts as a miss', () => {
    // Frames 8 and 9 were deleted after the save and the other 8 rows match:
    // 8 of the 10 saved rows, not 8 of the 8 current frames.
    const eight = TEN.slice(0, 8);
    const idx = index(eight, [
      { trackId: 'T2', ordinal: 2, nColumns: 101, present: baseline(eight) },
    ]);
    expect(planReconcile(idx, [set({ id: 's1', trackId: 'T_old' })])).toEqual([
      expect.objectContaining({
        setId: 's1',
        kind: 'orphan',
        status: 'orphaned',
        toTrackId: null,
        matchRatio: 0.8,
      }),
    ]);
  });

  it('rescales a set re-attached to a track of another width', () => {
    const s = set({ id: 's1', trackId: 'T_old' });
    const [change] = planReconcile(index(TEN, [t2([], 201)]), [s]);
    expect(change).toMatchObject({
      kind: 'reattach',
      toTrackId: 'T2',
      status: 'needs_review',
      changedFrames: [],
      nColumns: 201,
    });
    expect(change.trajectories[0].points).toEqual([
      [0, 100],
      [9, 200],
    ]);
  });

  it('returns the changes in input order', () => {
    const changes = planReconcile(tIdx([3]), [
      set({ id: 's3', trackId: 'T_gone', channel: 'A' }),
      set({ id: 's1', trackId: 'T', channel: 'B' }),
      set({ id: 's2', trackId: 'T_lost', channel: 'C' }),
    ]);
    expect(changes.map(c => c.setId)).toEqual(['s3', 's1', 's2']);
  });

  it('mixed ids, then converged: anchored to the remnant, then back on the re-minted track', () => {
    const s = set({ id: 's1', trackId: 'T_old' });
    const before = baselineOf(s);
    const others = TEN.filter(f => f !== 5);
    const mixed = index(TEN, [
      { trackId: 'T_old', ordinal: 1, nColumns: 103, present: { 5: 'h5' } },
      {
        trackId: 'T2',
        ordinal: 2,
        nColumns: 101,
        present: baseline(others),
      },
    ]);

    const first = planReconcile(mixed, [s]);
    expect(first).toEqual([
      expect.objectContaining({
        kind: 'review',
        status: 'needs_review',
        toTrackId: 'T_old',
        nColumns: 103,
        changedFrames: others,
      }),
    ]);
    expect(first[0].trajectories[0].points).toEqual([
      [0, 51],
      [9, 102],
    ]);

    const reviewed = applied(s, first[0]);
    expect(planReconcile(mixed, [reviewed])).toEqual([]);

    const converged = index(TEN, [
      { trackId: 'T3', ordinal: 1, nColumns: 101, present: baseline() },
    ]);
    const second = planReconcile(converged, [reviewed]);
    expect(second).toEqual([
      expect.objectContaining({
        kind: 'reattach',
        toTrackId: 'T3',
        status: 'needs_review',
        nColumns: 101,
        matchRatio: 1,
        changedFrames: others,
      }),
    ]);
    const [[f0, c0], [f9, c9]] = second[0].trajectories[0].points;
    expect([f0, f9]).toEqual([0, 9]);
    expect(Math.abs(c0 - 50)).toBeLessThan(1e-9);
    expect(Math.abs(c9 - 100)).toBeLessThan(1e-9);
    expect(applied(reviewed, second[0]).fingerprint).toMatchObject({
      frames: before.frames,
      seedFrameIndex: before.seedFrameIndex,
    });
  });

  it('never touches the baseline: review, re-attach, rescaled re-attach, mixed ids', () => {
    const scenarios: Array<[TrackIndex, KymoSetRecord]> = [
      [tIdx([3]), set({ id: 's1', trackId: 'T' })],
      [index(TEN, [t2([6])]), set({ id: 's1', trackId: 'T_old' })],
      [index(TEN, [t2([], 201)]), set({ id: 's1', trackId: 'T_old' })],
      [
        index(TEN, [
          { trackId: 'T_old', ordinal: 1, nColumns: 103, present: { 5: 'h5' } },
          {
            trackId: 'T2',
            ordinal: 2,
            nColumns: 101,
            present: baseline(TEN.filter(f => f !== 5)),
          },
        ]),
        set({ id: 's1', trackId: 'T_old' }),
      ],
    ];
    for (const [idx, s] of scenarios) {
      const before = baselineOf(s);
      const changes = planReconcile(idx, [s]);
      expect(changes).toHaveLength(1);
      expectBaselineKept(s, before);
      expectBaselineKept(applied(s, changes[0]), before);
    }
  });

  it('stays pure on an index without tracks: deferring the orphan write is the store\'s job', () => {
    const s = set({ id: 's1', trackId: 'T_old' });
    const done = set({ id: 's2', trackId: 'T_gone', status: 'orphaned' });
    const empty = index(TEN, []);
    expect(planReconcile(empty, [s, done])).toEqual([
      expect.objectContaining({
        setId: 's1',
        kind: 'orphan',
        status: 'orphaned',
        toTrackId: null,
      }),
    ]);

    const converged = index(TEN, [
      { trackId: 'T3', ordinal: 1, nColumns: 101, present: baseline() },
    ]);
    // Not written: the set survives the re-track.
    expect(planReconcile(converged, [s])).toEqual([
      expect.objectContaining({
        kind: 'reattach',
        toTrackId: 'T3',
        status: 'ok',
        changedFrames: null,
        matchRatio: 1,
      }),
    ]);
    // Written: an orphaned set never re-attaches by itself.
    const orphaned = applied(s, planReconcile(empty, [s])[0]);
    expect(orphaned.status).toBe('orphaned');
    expect(planReconcile(converged, [orphaned])).toEqual([]);
  });
});

describe('toSetDto', () => {
  it('flattens the fingerprint and serialises the time', () => {
    const s = set({ id: 's1', trackId: 'T', nColumns: 57 });
    s.fingerprint.seedFrameIndex = 4;
    s.changedFrames = [2];
    s.detection = {
      kymobutlerWeights: 'finetuned',
      intensityWidth: 5,
      minIntensityMinusBg: 0,
    };
    expect(toSetDto(s)).toEqual({
      id: 's1',
      containerId: 'c1',
      trackId: 'T',
      channel: 'GFP',
      status: 'ok',
      changedFrames: null,
      version: 3,
      trajectories: TRAJECTORIES,
      detection: {
        kymobutlerWeights: 'finetuned',
        intensityWidth: 5,
        minIntensityMinusBg: 0,
      },
      nColumns: 57,
      seedFrameIndex: 4,
      updatedAt: '2026-11-02T00:00:00.000Z',
      updatedById: 'u1',
    });
  });

  it('keeps the changed frames of a set under review', () => {
    const s = set({
      id: 's1',
      trackId: 'T',
      status: 'needs_review',
      changedFrames: [2, 5],
    });
    expect(toSetDto(s).changedFrames).toEqual([2, 5]);
  });
});

describe('errors', () => {
  it('carry their codes and the current set', () => {
    const current = set({ id: 's1', trackId: 'T' });
    const conflict = new KymoSetConflictError(
      'KYMOGRAPH_SET_VERSION_CONFLICT',
      current
    );
    expect(conflict).toBeInstanceOf(Error);
    expect(conflict.name).toBe('KymoSetConflictError');
    expect(conflict.code).toBe('KYMOGRAPH_SET_VERSION_CONFLICT');
    expect(conflict.current).toBe(current);
    expect(new KymoSetConflictError('KYMOGRAPH_SET_EXISTS', null).current).toBe(
      null
    );

    const state = new KymoSetStateError('KYMOGRAPH_SET_NOT_ORPHANED');
    expect(state.name).toBe('KymoSetStateError');
    expect(state.code).toBe('KYMOGRAPH_SET_NOT_ORPHANED');

    expect(new KymoSetNotFoundError().name).toBe('KymoSetNotFoundError');
  });
});
