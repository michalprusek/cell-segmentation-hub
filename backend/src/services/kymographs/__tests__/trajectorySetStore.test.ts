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
import { getTrackIndex, type TrackIndex } from '../trackIndex';
import {
  getSetById,
  listContainerSets,
  loadReconciledSets,
} from '../trajectorySetStore';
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
    db.findMany
      .mockResolvedValueOnce([row({ id: 's1', trackId: 'T_old' })])
      .mockResolvedValueOnce([
        row({ id: 's1', trackId: 'T_old', status: 'orphaned', version: 4 }),
      ]);

    await loadReconciledSets('c1', idx);

    expect(writesById().get('s1')).toEqual(
      expect.objectContaining({ status: 'orphaned' })
    );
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
