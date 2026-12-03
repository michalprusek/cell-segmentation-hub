import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  create: vi.fn(),
  deleteMany: vi.fn(),
  groupBy: vi.fn(),
  count: vi.fn(),
}));
vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    kymographTrajectorySet: {
      findMany: db.findMany,
      findUnique: db.findUnique,
      updateMany: db.updateMany,
      create: db.create,
      deleteMany: db.deleteMany,
      groupBy: db.groupBy,
    },
    image: { count: db.count },
  },
}));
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
// The real hash helpers, a stub for the one function that reads the database.
vi.mock('../trackIndex', async importOriginal => ({
  ...(await importOriginal<typeof import('../trackIndex')>()),
  getTrackIndex: vi.fn(),
}));

import { logger } from '../../../utils/logger';
import {
  getTrackIndex,
  rowHashesFor,
  trackGeometryHash,
  type TrackIndex,
} from '../trackIndex';
import {
  KymoSetConflictError,
  KymoSetNotFoundError,
  KymoSetStateError,
  acceptSet,
  attachOrphan,
  changedFramesBetween,
  countSetsByContainer,
  deleteSetById,
  deleteSetByTrack,
  fingerprintFor,
  getSetById,
  listContainerSets,
  loadReconciledSets,
  saveSet,
} from '../trajectorySetStore';
import { KymoTrajectoryInvalidError } from '../trajectoryValidation';
import type { KymoSetStatus, KymoTrajectory } from '../../../types/kymograph';

const TEN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** `<prefix><f>` on every frame, with the frames in `differ` set to
 *  `x<f>`. */
function hashes(prefix: string, differ: number[] = []): Record<number, string> {
  return Object.fromEntries(
    TEN.map(f => [f, differ.includes(f) ? `x${f}` : `${prefix}${f}`])
  );
}

interface TrackSpec {
  trackId: string;
  ordinal: number;
  nColumns?: number;
  /** frameIndex -> hash, present frames only. */
  present: Record<number, string>;
}

function index(tracks: TrackSpec[]): TrackIndex {
  return {
    containerId: 'c1',
    stamp: 's',
    frames: TEN.map(f => ({ frameIndex: f, imageId: `i${f}` })),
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
        nColumns: t.nColumns ?? 101,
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

/** A row as Prisma returns it: the JSON columns as plain values. */
function row(opts: {
  id: string;
  trackId: string;
  channel?: string;
  status?: KymoSetStatus;
  frames?: Record<number, string>;
  nColumns?: number;
  changedFrames?: number[] | null;
  version?: number;
  updatedAt?: Date;
}) {
  const frames = opts.frames ?? hashes('h');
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

/** Frame statuses of container c1. `image.count` counts over them with the
 *  WHERE it is given, so the status list in the query is exercised. */
let statuses: string[];

/** The data of every reconcile write, by set id. */
function writesById(): Map<string, Record<string, unknown>> {
  return new Map(
    db.updateMany.mock.calls.map(([args]) => [args.where.id, args.data])
  );
}

function orphanWarnings() {
  return vi
    .mocked(logger.warn)
    .mock.calls.filter(([message]) => message === 'Kymograph set orphaned');
}

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks keeps queued ...Once values: one a test left unconsumed
  // would answer the next test's first call.
  for (const mock of Object.values(db)) {
    mock.mockReset();
  }
  statuses = ['segmented', 'segmented'];
  db.count.mockImplementation(({ where }) =>
    Promise.resolve(
      statuses.filter(s => where.segmentationStatus.in.includes(s)).length
    )
  );
  db.updateMany.mockResolvedValue({ count: 1 });
});

describe('reads', () => {
  it('lists a container’s sets by channel, then creation, then id', async () => {
    db.findMany.mockResolvedValueOnce([row({ id: 's1', trackId: 'T' })]);
    const sets = await listContainerSets('c1');
    expect(db.findMany).toHaveBeenCalledWith({
      where: { containerId: 'c1' },
      orderBy: [{ channel: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(sets).toEqual([
      expect.objectContaining({
        id: 's1',
        trackId: 'T',
        status: 'ok',
        changedFrames: null,
        detection: null,
        trajectories: TRAJECTORIES,
        version: 3,
      }),
    ]);
  });

  it('reads one set by id, null when there is none', async () => {
    db.findUnique.mockResolvedValueOnce(
      row({ id: 's1', trackId: 'T', status: 'needs_review', changedFrames: [3] })
    );
    expect(await getSetById('s1')).toEqual(
      expect.objectContaining({ id: 's1', changedFrames: [3] })
    );
    expect(db.findUnique).toHaveBeenCalledWith({ where: { id: 's1' } });

    db.findUnique.mockResolvedValueOnce(null);
    expect(await getSetById('nope')).toBeNull();
  });
});

describe('loadReconciledSets', () => {
  it('re-attaches a set to the track that reproduces its baseline, and returns the re-read sets', async () => {
    const idx = index([{ trackId: 'T2', ordinal: 1, present: hashes('h') }]);
    vi.mocked(getTrackIndex).mockResolvedValueOnce(idx);
    db.findMany
      .mockResolvedValueOnce([row({ id: 's1', trackId: 'T_old' })])
      .mockResolvedValueOnce([row({ id: 's1', trackId: 'T2', version: 4 })]);

    const result = await loadReconciledSets('c1');

    expect(getTrackIndex).toHaveBeenCalledWith('c1');
    expect(db.updateMany).toHaveBeenCalledTimes(1);
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', version: 3 },
      data: expect.objectContaining({
        trackId: 'T2',
        status: 'ok',
        changedFrames: Prisma.DbNull,
        version: { increment: 1 },
        updatedAt: expect.any(Date),
      }),
    });
    // The very object Prisma knows as "SQL NULL", not JSON null and not a
    // look-alike: toEqual would accept any object without own keys.
    expect(writesById().get('s1').changedFrames).toBe(Prisma.DbNull);
    expect(logger.info).toHaveBeenCalledWith(
      'Kymograph set re-attached',
      'KymographSets',
      { setId: 's1', channel: 'GFP', from: 'T_old', to: 'T2', matchRatio: 1 }
    );
    expect(db.findMany).toHaveBeenCalledTimes(2);
    expect(result.index).toBe(idx);
    expect(result.sets).toEqual([
      expect.objectContaining({ id: 's1', trackId: 'T2', version: 4 }),
    ]);
  });

  it('orphan write once settled', async () => {
    statuses = ['segmented', 'failed', 'no_segmentation'];
    const idx = index([{ trackId: 'T2', ordinal: 1, present: hashes('z') }]);
    const stored = row({ id: 's1', trackId: 'T_old' });
    db.findMany
      .mockResolvedValueOnce([stored])
      .mockResolvedValueOnce([
        row({ id: 's1', trackId: 'T_old', status: 'orphaned', version: 4 }),
      ]);

    await loadReconciledSets('c1', idx);

    // An orphan changes its status and nothing else. Its trackId stays: the
    // column is NOT NULL, so a null would fail the read that orphans it.
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', version: 3 },
      data: {
        trackId: 'T_old',
        status: 'orphaned',
        changedFrames: Prisma.DbNull,
        trajectories: TRAJECTORIES,
        fingerprint: stored.fingerprint,
        version: { increment: 1 },
        updatedAt: expect.any(Date),
      },
    });
    expect(writesById().get('s1').changedFrames).toBe(Prisma.DbNull);
    expect(logger.warn).toHaveBeenCalledWith(
      'Kymograph set orphaned',
      'KymographSets',
      expect.objectContaining({ setId: 's1' })
    );
    expect(db.count).toHaveBeenCalledTimes(1);
    expect(db.count).toHaveBeenCalledWith({
      where: {
        parentVideoId: 'c1',
        segmentationStatus: { in: ['queued', 'processing'] },
      },
    });
  });

  it('an orphan keeps the frames a review listed', async () => {
    const idx = index([{ trackId: 'T2', ordinal: 1, present: hashes('z') }]);
    db.findMany.mockResolvedValue([
      row({
        id: 's1',
        trackId: 'T_old',
        status: 'needs_review',
        changedFrames: [3],
      }),
    ]);

    await loadReconciledSets('c1', idx);

    expect(writesById().get('s1')).toEqual(
      expect.objectContaining({
        trackId: 'T_old',
        status: 'orphaned',
        changedFrames: [3],
      })
    );
  });

  it.each(['queued', 'processing'])(
    'no orphan write while a frame is %s',
    async status => {
      statuses = ['segmented', status];
      const idx = index([{ trackId: 'T2', ordinal: 1, present: hashes('z') }]);
      // Every read answers, so a wrong write fails on the assertions below.
      db.findMany.mockResolvedValue([row({ id: 's1', trackId: 'T_old' })]);

      const { sets } = await loadReconciledSets('c1', idx);

      expect(db.updateMany).not.toHaveBeenCalled();
      expect(orphanWarnings()).toEqual([]);
      expect(db.count).toHaveBeenCalledTimes(1);
      // Nothing was written, so nothing is read again.
      expect(db.findMany).toHaveBeenCalledTimes(1);
      expect(sets).toEqual([
        expect.objectContaining({ trackId: 'T_old', status: 'ok', version: 3 }),
      ]);
    }
  );

  it('no orphan write on an index without tracks', async () => {
    // Every frame is final, but the tracker has not written its ids back yet.
    statuses = ['segmented', 'segmented', 'segmented'];
    db.findMany.mockResolvedValue([row({ id: 's1', trackId: 'T_old' })]);

    const { sets } = await loadReconciledSets('c1', index([]));

    expect(db.updateMany).not.toHaveBeenCalled();
    expect(orphanWarnings()).toEqual([]);
    expect(sets).toEqual([
      expect.objectContaining({ trackId: 'T_old', status: 'ok', version: 3 }),
    ]);
  });

  it('review and reattach are still written while unsettled', async () => {
    statuses = ['queued', 'segmented'];
    const idx = index([
      // T1 holds the anchored GFP set; its frame 3 changed.
      { trackId: 'T1', ordinal: 1, present: hashes('g', [3]) },
      { trackId: 'T2', ordinal: 2, present: hashes('h') },
    ]);
    const nineOfTen = { ...hashes('h'), 9: 'y9' };
    db.findMany
      .mockResolvedValueOnce([
        row({ id: 's1', trackId: 'T1', channel: 'GFP', frames: hashes('g') }),
        row({ id: 's2', trackId: 'T_old', channel: 'IRM' }),
        row({ id: 's3', trackId: 'T_lost', channel: 'GFP', frames: hashes('z') }),
        row({ id: 's4', trackId: 'T_old2', channel: 'IRM', frames: nineOfTen }),
      ])
      .mockResolvedValueOnce([row({ id: 's1', trackId: 'T1', version: 9 })]);

    const result = await loadReconciledSets('c1', idx);

    const writes = writesById();
    expect([...writes.keys()]).toEqual(['s1', 's2']);
    expect(writes.get('s1')).toEqual(
      expect.objectContaining({
        status: 'needs_review',
        changedFrames: [3],
        version: { increment: 1 },
      })
    );
    // s4 contested the track: the winner goes to review with no frame listed.
    expect(writes.get('s2')).toEqual(
      expect.objectContaining({
        trackId: 'T2',
        status: 'needs_review',
        changedFrames: [],
        version: { increment: 1 },
      })
    );
    expect(orphanWarnings()).toEqual([]);
    expect(result.sets).toEqual([
      expect.objectContaining({ id: 's1', version: 9 }),
    ]);
  });

  it('asks for the queue state only when an orphan is planned', async () => {
    const review = index([
      { trackId: 'T1', ordinal: 1, present: hashes('h', [3]) },
    ]);
    db.findMany.mockResolvedValue([row({ id: 's1', trackId: 'T1' })]);
    await loadReconciledSets('c1', review);
    expect(db.updateMany).toHaveBeenCalledTimes(1);
    expect(db.count).not.toHaveBeenCalled();

    // An index without tracks is unsettled whatever the queue says.
    db.findMany.mockResolvedValue([row({ id: 's1', trackId: 'T_old' })]);
    await loadReconciledSets('c1', index([]));
    expect(db.count).not.toHaveBeenCalled();
  });

  it('a needs-review change writes the rescaled points and keeps the baseline frames', async () => {
    const idx = index([
      { trackId: 'T1', ordinal: 1, nColumns: 201, present: hashes('h', [3]) },
    ]);
    const stored = row({ id: 's1', trackId: 'T1' });
    db.findMany.mockResolvedValue([stored]);

    await loadReconciledSets('c1', idx);

    const data = writesById().get('s1');
    expect(data.fingerprint).toEqual({ ...stored.fingerprint, nColumns: 201 });
    expect(data.trajectories).toEqual([
      {
        id: 'a1',
        source: 'auto',
        points: [
          [0, 100],
          [9, 200],
        ],
      },
    ]);
    expect(data.status).toBe('needs_review');
    expect(data.changedFrames).toEqual([3]);
  });

  it('a set written concurrently is skipped and the other changes are still applied', async () => {
    const idx = index([
      { trackId: 'T1', ordinal: 1, present: hashes('h', [3]) },
      { trackId: 'T2', ordinal: 2, present: hashes('g', [5]) },
    ]);
    db.findMany.mockResolvedValue([
      row({ id: 's1', trackId: 'T1' }),
      row({ id: 's2', trackId: 'T2', frames: hashes('g') }),
    ]);
    db.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });

    await expect(loadReconciledSets('c1', idx)).resolves.toBeDefined();

    expect([...writesById().keys()]).toEqual(['s1', 's2']);
    expect(db.findMany).toHaveBeenCalledTimes(2);
  });

  it('a re-attach that hits the unique key is skipped with a warning; any other error propagates', async () => {
    const idx = index([{ trackId: 'T2', ordinal: 1, present: hashes('h') }]);
    db.findMany.mockResolvedValue([row({ id: 's1', trackId: 'T_old' })]);
    db.updateMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      })
    );

    await expect(loadReconciledSets('c1', idx)).resolves.toBeDefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('re-attach'),
      'KymographSets',
      expect.objectContaining({ setId: 's1', to: 'T2' })
    );
    expect(logger.info).not.toHaveBeenCalledWith(
      'Kymograph set re-attached',
      expect.anything(),
      expect.anything()
    );

    db.updateMany.mockRejectedValueOnce(new Error('connection lost'));
    await expect(loadReconciledSets('c1', idx)).rejects.toThrow(
      'connection lost'
    );
  });

  it('a unique-key error on a write that keeps the trackId propagates', async () => {
    const idx = index([
      { trackId: 'T1', ordinal: 1, present: hashes('h', [3]) },
    ]);
    db.findMany.mockResolvedValue([row({ id: 's1', trackId: 'T1' })]);
    db.updateMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      })
    );
    await expect(loadReconciledSets('c1', idx)).rejects.toBeInstanceOf(
      Prisma.PrismaClientKnownRequestError
    );
  });

  it('nothing to change: one read, no write, no index lookup when one is passed', async () => {
    const idx = index([{ trackId: 'T1', ordinal: 1, present: hashes('h') }]);
    db.findMany.mockResolvedValue([row({ id: 's1', trackId: 'T1' })]);

    const result = await loadReconciledSets('c1', idx);

    expect(db.findMany).toHaveBeenCalledTimes(1);
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(getTrackIndex).not.toHaveBeenCalled();
    expect(result.index).toBe(idx);
    expect(result.sets).toEqual([
      expect.objectContaining({ id: 's1', trackId: 'T1', version: 3 }),
    ]);
  });
});

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

type Row = ReturnType<typeof row>;

type Answers = { byId?: Row | null; byKey?: Row | null };

function answer(where: { id?: string }, opts: Answers): Row | null {
  return where.id !== undefined ? (opts.byId ?? null) : (opts.byKey ?? null);
}

/** `findUnique` answers by the shape of its WHERE: by id, or by the
 *  (container, track, channel) key. */
function findUniqueAnswers(opts: Answers) {
  db.findUnique.mockImplementation(({ where }) =>
    Promise.resolve(answer(where, opts))
  );
}

/** Like `findUniqueAnswers`, but the row changes when it is written: `before`
 *  until an `updateMany` (count 1) has resolved, `after` from then on. A
 *  re-read made before the write, or alongside it, gets the old row. */
function findUniqueAroundWrite(before: Answers, after: Answers) {
  let written = false;
  db.updateMany.mockImplementation(async () => {
    await Promise.resolve();
    written = true;
    return { count: 1 };
  });
  db.findUnique.mockImplementation(({ where }) =>
    Promise.resolve(answer(where, written ? after : before))
  );
}

const KEY_T2 = {
  where: {
    containerId_trackId_channel: {
      containerId: 'c1',
      trackId: 'T2',
      channel: 'GFP',
    },
  },
};

/** The error a promise rejects with; fails the test when it resolves. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error
  );
}

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

/** T2: 101 columns. T3: 201 columns, and frame 3 differs from the `h`
 *  baseline. */
const IDX = index([
  { trackId: 'T2', ordinal: 1, present: hashes('h') },
  { trackId: 'T3', ordinal: 2, nColumns: 201, present: hashes('h', [3]) },
]);

function saveInput(overrides: Partial<Parameters<typeof saveSet>[0]> = {}) {
  return {
    projectId: 'p1',
    containerId: 'c1',
    trackId: 'T2',
    channel: 'GFP',
    trajectories: TRAJECTORIES,
    detection: null,
    expectedVersion: null,
    // As the route lets it through: null with a create, the set's id (the
    // rows below are 's1') with an update.
    expectedSetId:
      overrides.expectedVersion === undefined ||
      overrides.expectedVersion === null
        ? null
        : 's1',
    expectedGeometryHash: trackGeometryHash(IDX, 'T2'),
    userId: 'u1',
    index: IDX,
    ...overrides,
  };
}

describe('saveSet', () => {
  it('refuses a track that is not in the index before it looks at the trajectories', async () => {
    const error = await rejection(
      saveSet(
        saveInput({
          trackId: 'T_gone',
          trajectories: 'not a list' as unknown as KymoTrajectory[],
        })
      )
    );
    expect(error).toBeInstanceOf(KymoSetStateError);
    expect((error as KymoSetStateError).code).toBe('KYMOGRAPH_TRACK_NOT_FOUND');
    expect(db.create).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('validates against the video’s frames and the track’s own width, and writes nothing on a failure', async () => {
    const offFrame: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'manual',
        points: [
          [0, 5],
          [42, 6],
        ],
      },
    ];
    let error = await rejection(saveSet(saveInput({ trajectories: offFrame })));
    expect(error).toBeInstanceOf(KymoTrajectoryInvalidError);
    expect((error as KymoTrajectoryInvalidError).details).toEqual({
      trajectoryId: 'a1',
      reason: 'frame_not_in_video',
    });

    // Column 150 is outside T2 (101 columns) ...
    const wide: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'manual',
        points: [
          [0, 5],
          [1, 150],
        ],
      },
    ];
    error = await rejection(
      saveSet(saveInput({ trajectories: wide, expectedVersion: 3 }))
    );
    expect((error as KymoTrajectoryInvalidError).details.reason).toBe(
      'column_out_of_range'
    );
    expect(db.create).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();

    // ... and inside T3 (201 columns).
    db.create.mockResolvedValueOnce(row({ id: 's9', trackId: 'T3' }));
    await saveSet(
      saveInput({
        trackId: 'T3',
        trajectories: wide,
        expectedGeometryHash: trackGeometryHash(IDX, 'T3'),
      })
    );
    expect(db.create).toHaveBeenCalledTimes(1);
  });

  it('accepts a point on a frame before the track appears: the kymograph has a row there', async () => {
    // T4 has a polyline from frame 2 on; rows 0 and 1 sample that of frame 2.
    const late = index([
      {
        trackId: 'T4',
        ordinal: 1,
        present: Object.fromEntries(TEN.filter(f => f >= 2).map(f => [f, `h${f}`])),
      },
    ]);
    const onLate = {
      trackId: 'T4',
      index: late,
      expectedGeometryHash: trackGeometryHash(late, 'T4'),
    };
    const fromFrame0: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'manual',
        points: [
          [0, 5],
          [4, 6],
        ],
      },
    ];
    db.create.mockResolvedValueOnce(row({ id: 's8', trackId: 'T4' }));

    await expect(
      saveSet(saveInput({ ...onLate, trajectories: fromFrame0 }))
    ).resolves.toEqual(expect.objectContaining({ id: 's8' }));
    expect(db.create).toHaveBeenCalledTimes(1);
    expect(db.create.mock.calls[0][0].data.trajectories).toEqual(fromFrame0);

    // A frame the video does not have is still refused.
    const offFrame: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'manual',
        points: [
          [3, 5],
          [42, 6],
        ],
      },
    ];
    const error = await rejection(
      saveSet(saveInput({ ...onLate, trajectories: offFrame }))
    );
    expect(error).toBeInstanceOf(KymoTrajectoryInvalidError);
    expect((error as KymoTrajectoryInvalidError).details).toEqual({
      trajectoryId: 'a1',
      reason: 'frame_not_in_video',
    });
    expect(db.create).toHaveBeenCalledTimes(1);
  });

  it('creates a set at version 1 with the fingerprint of the track', async () => {
    db.create.mockResolvedValueOnce(row({ id: 's9', trackId: 'T2', version: 1 }));

    const saved = await saveSet(saveInput());

    expect(db.create).toHaveBeenCalledWith({
      data: {
        projectId: 'p1',
        containerId: 'c1',
        trackId: 'T2',
        channel: 'GFP',
        trajectories: TRAJECTORIES,
        fingerprint: fingerprintFor(IDX, 'T2'),
        status: 'ok',
        changedFrames: Prisma.DbNull,
        detection: Prisma.DbNull,
        version: 1,
        updatedById: 'u1',
      },
    });
    const { data } = db.create.mock.calls[0][0];
    expect(data.changedFrames).toBe(Prisma.DbNull);
    expect(data.detection).toBe(Prisma.DbNull);
    expect(saved).toEqual(expect.objectContaining({ id: 's9', version: 1 }));
  });

  it('stores the provenance of the detection when there is one', async () => {
    const detection = {
      kymobutlerWeights: 'finetuned',
      intensityWidth: 5,
      minIntensityMinusBg: 0,
    };
    db.create.mockResolvedValueOnce(row({ id: 's9', trackId: 'T2' }));
    await saveSet(saveInput({ detection }));
    expect(db.create.mock.calls[0][0].data.detection).toEqual(detection);
  });

  it('a create that loses the race for the key answers the set that won', async () => {
    db.create.mockRejectedValueOnce(uniqueViolation());
    findUniqueAnswers({ byKey: row({ id: 's7', trackId: 'T2', version: 1 }) });

    const error = await rejection(saveSet(saveInput()));

    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
    expect((error as KymoSetConflictError).current).toEqual(
      expect.objectContaining({ id: 's7', version: 1 })
    );
    expect((error as KymoSetConflictError).geometryChanged).toBe(false);
    expect(db.findUnique).toHaveBeenCalledWith(KEY_T2);
  });

  // An orphan keeps its trackId, and so the key, also once that track is
  // current again: the editor sees no set on the track and creates.
  it.each(['needs_review', 'ok'] as const)(
    'a create whose key an orphan of this (track, channel) holds answers KYMOGRAPH_SET_ORPHANED with it; a holder that is %s stays a version conflict',
    async otherStatus => {
      const orphan = row({
        id: 's7',
        trackId: 'T2',
        status: 'orphaned',
        version: 6,
      });
      db.create.mockRejectedValueOnce(uniqueViolation());
      findUniqueAnswers({ byKey: orphan });

      const error = await rejection(saveSet(saveInput()));

      expect(error).toBeInstanceOf(KymoSetConflictError);
      expect((error as KymoSetConflictError).code).toBe(
        'KYMOGRAPH_SET_ORPHANED'
      );
      expect((error as KymoSetConflictError).current).toEqual(
        expect.objectContaining({ id: 's7', status: 'orphaned', version: 6 })
      );
      expect((error as KymoSetConflictError).geometryChanged).toBe(false);
      // The orphan holds the user's earlier edits: never replaced, never
      // deleted.
      expect(db.updateMany).not.toHaveBeenCalled();
      expect(db.deleteMany).not.toHaveBeenCalled();

      db.create.mockRejectedValueOnce(uniqueViolation());
      findUniqueAnswers({
        byKey: row({ id: 's8', trackId: 'T2', status: otherStatus }),
      });
      const other = await rejection(saveSet(saveInput()));
      expect((other as KymoSetConflictError).code).toBe(
        'KYMOGRAPH_SET_VERSION_CONFLICT'
      );
    }
  );

  it('any other error of a create propagates', async () => {
    db.create.mockRejectedValueOnce(new Error('connection lost'));
    await expect(saveSet(saveInput())).rejects.toThrow('connection lost');
  });

  it.each([
    ['a create', 'another geometry', null, 'f'.repeat(40)],
    ['a create', 'no geometry', null, null],
    ['an update', 'another geometry', 3, 'f'.repeat(40)],
    ['an update', 'no geometry', 3, null],
  ])(
    '%s against changed geometry -> 409 geometryChanged, nothing written (%s)',
    async (_kind, _label, expectedVersion, expectedGeometryHash) => {
      // Either write would succeed, so only the comparison can refuse it.
      db.create.mockResolvedValue(row({ id: 's9', trackId: 'T2', version: 1 }));
      db.updateMany.mockResolvedValue({ count: 1 });
      findUniqueAnswers({ byKey: row({ id: 's1', trackId: 'T2', version: 4 }) });
      const error = await rejection(
        saveSet(saveInput({ expectedVersion, expectedGeometryHash }))
      );
      expect(error).toBeInstanceOf(KymoSetConflictError);
      expect((error as KymoSetConflictError).code).toBe(
        'KYMOGRAPH_SET_VERSION_CONFLICT'
      );
      expect((error as KymoSetConflictError).current).toBeNull();
      expect((error as KymoSetConflictError).geometryChanged).toBe(true);
      expect(db.create).not.toHaveBeenCalled();
      expect(db.updateMany).not.toHaveBeenCalled();
    }
  );

  it('the geometry is checked before the trajectories: points drawn on a wider kymograph are a geometry conflict, not invalid', async () => {
    // Column 150 fits T3 (201 columns), drawn there; T2 has 101.
    const drawnOnT3: KymoTrajectory[] = [
      {
        id: 'a1',
        source: 'manual',
        points: [
          [0, 5],
          [1, 150],
        ],
      },
    ];
    const error = await rejection(
      saveSet(
        saveInput({
          trajectories: drawnOnT3,
          expectedVersion: 3,
          expectedGeometryHash: trackGeometryHash(IDX, 'T3'),
        })
      )
    );
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).geometryChanged).toBe(true);
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('updates with a compare-and-set on the version, never an orphaned set, and answers the re-read set', async () => {
    // Read before the write, the answer would be version 3: the editor's next
    // save would send it and get a conflict.
    findUniqueAroundWrite(
      { byKey: row({ id: 's1', trackId: 'T2', version: 3 }) },
      { byKey: row({ id: 's1', trackId: 'T2', version: 4 }) }
    );

    const saved = await saveSet(saveInput({ expectedVersion: 3 }));

    expect(db.updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = db.updateMany.mock.calls[0];
    expect(where).toEqual({
      id: 's1',
      containerId: 'c1',
      trackId: 'T2',
      channel: 'GFP',
      version: 3,
      status: { not: 'orphaned' },
    });
    expect(data).toEqual(
      expect.objectContaining({
        trajectories: TRAJECTORIES,
        version: { increment: 1 },
        status: 'ok',
        changedFrames: Prisma.DbNull,
        fingerprint: fingerprintFor(IDX, 'T2'),
        updatedById: 'u1',
      })
    );
    expect(data.changedFrames).toBe(Prisma.DbNull);
    expect(db.findUnique).toHaveBeenCalledWith(KEY_T2);
    expect(saved).toEqual(expect.objectContaining({ id: 's1', version: 4 }));
    expect(db.create).not.toHaveBeenCalled();
  });

  it('an update stores the provenance of the detection, and clears an earlier one', async () => {
    findUniqueAnswers({ byKey: row({ id: 's1', trackId: 'T2', version: 4 }) });
    const detection = {
      kymobutlerWeights: 'finetuned',
      intensityWidth: 5,
      minIntensityMinusBg: 0,
    };

    await saveSet(saveInput({ expectedVersion: 3, detection }));
    await saveSet(saveInput({ expectedVersion: 3, detection: null }));

    expect(db.updateMany).toHaveBeenCalledTimes(2);
    expect(db.updateMany.mock.calls[0][0].data.detection).toEqual(detection);
    expect(db.updateMany.mock.calls[1][0].data.detection).toBe(Prisma.DbNull);
  });

  it('a stale update answers the set as it is now, or null when there is none', async () => {
    db.updateMany.mockResolvedValue({ count: 0 });

    findUniqueAnswers({ byKey: row({ id: 's1', trackId: 'T2', version: 4 }) });
    let error = await rejection(saveSet(saveInput({ expectedVersion: 3 })));
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
    expect((error as KymoSetConflictError).current.version).toBe(4);

    findUniqueAnswers({ byKey: null });
    error = await rejection(saveSet(saveInput({ expectedVersion: 3 })));
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).current).toBeNull();
  });

  // Without the id the where would match any set on the key at that version.
  it('an update without the set id is refused before anything is written', async () => {
    db.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      saveSet(saveInput({ expectedVersion: 3, expectedSetId: null }))
    ).rejects.toThrow('needs expectedSetId');
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(db.create).not.toHaveBeenCalled();
  });
});

describe('deletes', () => {
  const cases = [
    {
      name: 'deleteSetByTrack',
      run: () =>
        deleteSetByTrack({
          containerId: 'c1',
          trackId: 'T2',
          channel: 'GFP',
          expectedVersion: 2,
          expectedSetId: 's1',
        }),
      where: {
        id: 's1',
        containerId: 'c1',
        trackId: 'T2',
        channel: 'GFP',
        version: 2,
      },
      reread: KEY_T2,
    },
    {
      name: 'deleteSetById',
      run: () => deleteSetById({ setId: 's1', expectedVersion: 2 }),
      where: { id: 's1', version: 2 },
      reread: { where: { id: 's1' } },
    },
  ];

  it.each(cases)('$name deletes with a compare-and-set on the version', async c => {
    db.deleteMany.mockResolvedValueOnce({ count: 1 });
    await expect(c.run()).resolves.toBeUndefined();
    expect(db.deleteMany).toHaveBeenCalledWith({ where: c.where });
  });

  it.each(cases)('$name: a stale version answers the set as it is now', async c => {
    db.deleteMany.mockResolvedValueOnce({ count: 0 });
    const current = row({ id: 's1', trackId: 'T2', version: 3 });
    findUniqueAnswers({ byId: current, byKey: current });

    const error = await rejection(c.run());

    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
    expect((error as KymoSetConflictError).current.version).toBe(3);
    expect(db.findUnique).toHaveBeenCalledWith(c.reread);
  });

  it.each(cases)('$name: a set that is gone is not found', async c => {
    db.deleteMany.mockResolvedValueOnce({ count: 0 });
    findUniqueAnswers({});
    await expect(c.run()).rejects.toBeInstanceOf(KymoSetNotFoundError);
  });
});

describe('acceptSet', () => {
  const input = {
    containerId: 'c1',
    trackId: 'T3',
    channel: 'GFP',
    expectedVersion: 5,
    expectedSetId: 's1',
    expectedGeometryHash: trackGeometryHash(IDX, 'T3'),
    userId: 'u2',
    index: IDX,
  };

  it('a missing set is not found', async () => {
    findUniqueAnswers({ byKey: null });
    await expect(acceptSet(input)).rejects.toBeInstanceOf(KymoSetNotFoundError);
    expect(db.findUnique).toHaveBeenCalledWith({
      where: {
        containerId_trackId_channel: {
          containerId: 'c1',
          trackId: 'T3',
          channel: 'GFP',
        },
      },
    });
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('an orphaned set cannot be accepted', async () => {
    findUniqueAnswers({
      byKey: row({ id: 's1', trackId: 'T3', status: 'orphaned' }),
    });
    const error = await rejection(acceptSet(input));
    expect(error).toBeInstanceOf(KymoSetStateError);
    expect((error as KymoSetStateError).code).toBe('KYMOGRAPH_SET_ORPHANED');
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('a set whose track is not in the index cannot be accepted', async () => {
    findUniqueAnswers({ byKey: row({ id: 's1', trackId: 'T_gone' }) });
    const error = await rejection(acceptSet({ ...input, trackId: 'T_gone' }));
    expect(error).toBeInstanceOf(KymoSetStateError);
    expect((error as KymoSetStateError).code).toBe('KYMOGRAPH_TRACK_NOT_FOUND');
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('re-baselines on the current geometry and rescales the points to the track’s width', async () => {
    const stored = row({
      id: 's1',
      trackId: 'T3',
      status: 'needs_review',
      changedFrames: [3],
      version: 5,
    });
    const written = row({ id: 's1', trackId: 'T3', version: 6 });
    findUniqueAroundWrite(
      { byKey: stored, byId: stored },
      { byKey: written, byId: written }
    );

    const accepted = await acceptSet(input);

    expect(db.updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = db.updateMany.mock.calls[0];
    expect(where).toEqual({ id: 's1', version: 5 });
    expect(data).toEqual(
      expect.objectContaining({
        fingerprint: fingerprintFor(IDX, 'T3'),
        status: 'ok',
        changedFrames: Prisma.DbNull,
        trajectories: [
          {
            id: 'a1',
            source: 'auto',
            points: [
              [0, 100],
              [9, 200],
            ],
          },
        ],
        version: { increment: 1 },
        updatedById: 'u2',
      })
    );
    expect(data.changedFrames).toBe(Prisma.DbNull);
    expect(accepted).toEqual(
      expect.objectContaining({ id: 's1', status: 'ok', version: 6 })
    );
  });

  it('keeps the stored points when the width is the same', async () => {
    findUniqueAnswers({
      byKey: row({ id: 's1', trackId: 'T2', status: 'needs_review', version: 5 }),
      byId: row({ id: 's1', trackId: 'T2', version: 6 }),
    });
    db.updateMany.mockResolvedValueOnce({ count: 1 });
    await acceptSet({
      ...input,
      trackId: 'T2',
      expectedGeometryHash: trackGeometryHash(IDX, 'T2'),
    });
    expect(db.updateMany.mock.calls[0][0].data).not.toHaveProperty(
      'trajectories'
    );
  });

  it('a set written between the read and the write answers the set as it is now', async () => {
    findUniqueAnswers({
      byKey: row({ id: 's1', trackId: 'T3', status: 'needs_review', version: 5 }),
      byId: row({ id: 's1', trackId: 'T3', version: 7 }),
    });
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    const error = await rejection(acceptSet(input));
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
    expect((error as KymoSetConflictError).current.version).toBe(7);
  });

  it.each([
    ['another geometry', 'f'.repeat(40)],
    ['no geometry', null],
  ])(
    'Accept on another geometry than the render’s -> 409 geometryChanged, nothing written (%s)',
    async (_label, expectedGeometryHash) => {
      findUniqueAnswers({
        byKey: row({
          id: 's1',
          trackId: 'T3',
          status: 'needs_review',
          changedFrames: [3],
          version: 5,
        }),
      });
      // The version is the current one and a write would succeed: only the
      // comparison can refuse it.
      db.updateMany.mockResolvedValue({ count: 1 });
      const error = await rejection(
        acceptSet({ ...input, expectedGeometryHash })
      );
      expect(error).toBeInstanceOf(KymoSetConflictError);
      expect((error as KymoSetConflictError).code).toBe(
        'KYMOGRAPH_SET_VERSION_CONFLICT'
      );
      expect((error as KymoSetConflictError).current).toBeNull();
      expect((error as KymoSetConflictError).geometryChanged).toBe(true);
      expect(db.updateMany).not.toHaveBeenCalled();
    }
  );

  it('an orphaned set is refused as orphaned whatever geometry the Accept carries', async () => {
    findUniqueAnswers({
      byKey: row({ id: 's1', trackId: 'T3', status: 'orphaned' }),
    });
    const error = await rejection(
      acceptSet({ ...input, expectedGeometryHash: null })
    );
    expect((error as KymoSetStateError).code).toBe('KYMOGRAPH_SET_ORPHANED');
  });

  // The rescaled points come from the row that was read: written under a
  // newer version they would replace that version's points with older ones.
  it('a set read at another version than expected is a conflict, and nothing is written', async () => {
    findUniqueAnswers({
      byKey: row({ id: 's1', trackId: 'T3', status: 'needs_review', version: 4 }),
      byId: row({ id: 's1', trackId: 'T3', version: 6 }),
    });
    // A write would succeed: only the version check can refuse it.
    db.updateMany.mockResolvedValue({ count: 1 });
    const error = await rejection(acceptSet(input));
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
    expect((error as KymoSetConflictError).current.version).toBe(4);
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  // Another set on the key at the very version expected: the one the user
  // reviewed was deleted and the key taken again. Its state is not the
  // user's business, so an orphan is a conflict here too, not a 422.
  it.each(['needs_review', 'orphaned'])(
    'another set on the key (%s) at the expected version is a conflict carrying it, and nothing is written',
    async status => {
      findUniqueAnswers({
        byKey: row({ id: 's2', trackId: 'T3', status, version: 5 }),
      });
      db.updateMany.mockResolvedValue({ count: 1 });
      const error = await rejection(acceptSet(input));
      expect(error).toBeInstanceOf(KymoSetConflictError);
      expect((error as KymoSetConflictError).code).toBe(
        'KYMOGRAPH_SET_VERSION_CONFLICT'
      );
      expect((error as KymoSetConflictError).current).toMatchObject({
        id: 's2',
        version: 5,
      });
      expect(db.updateMany).not.toHaveBeenCalled();
    }
  );
});

describe('attachOrphan', () => {
  const input = {
    setId: 's1',
    trackId: 'T3',
    expectedVersion: 5,
    userId: 'u2',
    index: IDX,
  };
  const orphan = row({
    id: 's1',
    trackId: 'T_old',
    status: 'orphaned',
    version: 5,
  });

  it('a missing set is not found', async () => {
    findUniqueAnswers({ byId: null });
    await expect(attachOrphan(input)).rejects.toBeInstanceOf(
      KymoSetNotFoundError
    );
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['anchored to a current track', 'T2'],
    // Its orphaning was held back while the video was unsettled: it is listed
    // under orphans, but only a settled read decides that it is one.
    ['whose track is not in the index', 'T_gone'],
  ])('a set that is not orphaned cannot be attached: %s', async (_l, trackId) => {
    // Attachable in every other respect: only its status refuses it.
    findUniqueAnswers({
      byId: row({ id: 's1', trackId, status: 'ok', version: 5 }),
      byKey: null,
    });
    db.updateMany.mockResolvedValue({ count: 1 });
    const error = await rejection(attachOrphan(input));
    expect(error).toBeInstanceOf(KymoSetStateError);
    expect((error as KymoSetStateError).code).toBe('KYMOGRAPH_SET_NOT_ORPHANED');
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('a track that is not in the index cannot take it', async () => {
    findUniqueAnswers({ byId: orphan });
    const error = await rejection(attachOrphan({ ...input, trackId: 'T_none' }));
    expect(error).toBeInstanceOf(KymoSetStateError);
    expect((error as KymoSetStateError).code).toBe('KYMOGRAPH_TRACK_NOT_FOUND');
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('a track that already has a set on the channel cannot take it', async () => {
    const holder = row({ id: 's2', trackId: 'T3' });
    findUniqueAnswers({ byId: orphan, byKey: holder });
    const error = await rejection(attachOrphan(input));
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe('KYMOGRAPH_SET_EXISTS');
    expect((error as KymoSetConflictError).current).toEqual(
      expect.objectContaining({ id: 's2' })
    );
    expect(db.findUnique).toHaveBeenCalledWith({
      where: {
        containerId_trackId_channel: {
          containerId: 'c1',
          trackId: 'T3',
          channel: 'GFP',
        },
      },
    });
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('goes back to the track it was orphaned from: the key it still holds is its own', async () => {
    // An orphan keeps its trackId, so the (container, track, channel) lookup
    // finds the set itself once that track is current again (backend-core
    // Verification 2h step 4 on the throwaway stack answered 409
    // KYMOGRAPH_SET_EXISTS here).
    const own = row({
      id: 's1',
      trackId: 'T3',
      status: 'orphaned',
      version: 5,
    });
    const attached = row({
      id: 's1',
      trackId: 'T3',
      status: 'needs_review',
      changedFrames: [3],
      version: 6,
    });
    findUniqueAroundWrite(
      { byId: own, byKey: own },
      { byId: attached, byKey: attached }
    );

    const result = await attachOrphan(input);

    expect(db.updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = db.updateMany.mock.calls[0];
    expect(where).toEqual({ id: 's1', version: 5, status: 'orphaned' });
    expect(data).toEqual(
      expect.objectContaining({
        trackId: 'T3',
        status: 'needs_review',
        changedFrames: [3],
        version: { increment: 1 },
      })
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 's1',
        trackId: 'T3',
        status: 'needs_review',
        version: 6,
      })
    );
  });

  it('attaches for review with the changed frames, keeping the baseline frames', async () => {
    const attached = row({
      id: 's1',
      trackId: 'T3',
      status: 'needs_review',
      changedFrames: [3],
      version: 6,
    });
    findUniqueAroundWrite(
      { byId: orphan, byKey: null },
      { byId: attached, byKey: attached }
    );

    const result = await attachOrphan(input);

    expect(db.updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = db.updateMany.mock.calls[0];
    expect(where).toEqual({ id: 's1', version: 5, status: 'orphaned' });
    const changed = changedFramesBetween(
      orphan.fingerprint.frames,
      rowHashesFor(IDX, 'T3')
    );
    expect(changed).toEqual([3]);
    expect(data).toEqual(
      expect.objectContaining({
        trackId: 'T3',
        status: 'needs_review',
        changedFrames: changed,
        fingerprint: { ...orphan.fingerprint, nColumns: 201 },
        trajectories: [
          {
            id: 'a1',
            source: 'auto',
            points: [
              [0, 100],
              [9, 200],
            ],
          },
        ],
        version: { increment: 1 },
        updatedById: 'u2',
      })
    );
    // The set as written, not the orphan read before the write.
    expect(result).toEqual(
      expect.objectContaining({
        id: 's1',
        trackId: 'T3',
        status: 'needs_review',
        version: 6,
      })
    );
  });

  it('an orphan read at another version than expected is a conflict, and nothing is written', async () => {
    findUniqueAnswers({ byId: { ...orphan, version: 4 }, byKey: null });
    db.updateMany.mockResolvedValue({ count: 1 });
    const error = await rejection(attachOrphan(input));
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe(
      'KYMOGRAPH_SET_VERSION_CONFLICT'
    );
    expect((error as KymoSetConflictError).current.version).toBe(4);
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it('an orphan written between the read and the write answers the set as it is now', async () => {
    let idReads = 0;
    db.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(
        where.id === undefined
          ? null
          : idReads++ === 0
            ? orphan
            : { ...orphan, status: 'needs_review', version: 6 }
      )
    );
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    const error = await rejection(attachOrphan(input));
    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).current.version).toBe(6);
  });

  it('a track taken between the check and the write is a conflict with its set', async () => {
    const holder = row({ id: 's2', trackId: 'T3' });
    let keyReads = 0;
    db.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(
        where.id !== undefined ? orphan : keyReads++ === 0 ? null : holder
      )
    );
    db.updateMany.mockRejectedValueOnce(uniqueViolation());

    const error = await rejection(attachOrphan(input));

    expect(error).toBeInstanceOf(KymoSetConflictError);
    expect((error as KymoSetConflictError).code).toBe('KYMOGRAPH_SET_EXISTS');
    expect((error as KymoSetConflictError).current).toEqual(
      expect.objectContaining({ id: 's2' })
    );
  });
});

describe('countSetsByContainer', () => {
  it('counts saved (ok + needs_review), needs-review and orphaned sets per container and channel', async () => {
    db.groupBy.mockResolvedValueOnce([
      { containerId: 'c1', channel: 'GFP', status: 'ok', _count: { _all: 2 } },
      {
        containerId: 'c1',
        channel: 'GFP',
        status: 'needs_review',
        _count: { _all: 1 },
      },
      {
        containerId: 'c1',
        channel: 'IRM',
        status: 'orphaned',
        _count: { _all: 4 },
      },
      { containerId: 'c2', channel: 'GFP', status: 'ok', _count: { _all: 5 } },
    ]);

    const counts = await countSetsByContainer('p1');

    expect(db.groupBy).toHaveBeenCalledWith({
      by: ['containerId', 'channel', 'status'],
      where: { projectId: 'p1' },
      _count: { _all: true },
    });
    expect(counts).toEqual(
      new Map([
        [
          'c1',
          {
            GFP: { saved: 3, needsReview: 1, orphaned: 0 },
            IRM: { saved: 0, needsReview: 0, orphaned: 4 },
          },
        ],
        ['c2', { GFP: { saved: 5, needsReview: 0, orphaned: 0 } }],
      ])
    );
  });
});
