import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ findMany: vi.fn(), findUnique: vi.fn() }));
vi.mock('../../../db/prismaClient', () => ({
  prisma: { image: { findMany: db.findMany, findUnique: db.findUnique } },
}));

vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const cache = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  type Options = { namespace?: string; ttl?: number };
  return {
    store,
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

import {
  NO_FRAMES_ERROR,
  NOT_A_CONTAINER_ERROR,
  type KymographContainerContext,
  type KymographContextFrame,
} from '../kymographContext';
import {
  buildTrackIndexFromContext,
  canonicalPolylineHash,
  containerStamp,
  getTrackIndex,
  peekTrackIndex,
  rowHashesFor,
  seedColumns,
} from '../trackIndex';
import {
  buildTrackFramePlan,
  clearTrackFramePlanCache,
  getTrackFramePlan,
  KYMO_PLAN_CACHE_MAX,
} from '../trackFramePlan';

const AT = new Date('2026-11-30T10:00:00.000Z');

interface FrameRow {
  id: string;
  frameIndex: number | null;
  polylines: unknown[] | null;
}

/** A container context holding exactly these frame rows, in this order. */
function ctx(rows: FrameRow[]): KymographContainerContext {
  return {
    container: {
      id: 'c1',
      projectId: 'p1',
      channels: [],
      pixelSizeUm: null,
      frameIntervalMs: null,
      updatedAt: AT,
    },
    frames: rows.map(
      (r): KymographContextFrame => ({
        id: r.id,
        frameIndex: r.frameIndex,
        updatedAt: AT,
        segmentationUpdatedAt: r.polylines === null ? null : AT,
        polygonsJson: r.polylines === null ? null : JSON.stringify(r.polylines),
      })
    ),
  };
}

const xy = (pts: number[][]) => pts.map(([x, y]) => ({ x, y }));

/** A stored polyline. `trackId: undefined` leaves the field out of the JSON. */
function pl(
  id: string,
  trackId: string | undefined,
  pts: number[][],
  extra?: object
) {
  return { id, geometry: 'polyline', trackId, points: xy(pts), ...extra };
}

const A1 = [
  [10, 10],
  [40, 50],
];
const A3 = [
  [10, 11],
  [100, 131],
];
const C0 = [
  [300, 10],
  [330, 10],
];

/** The rows of the index test: two of them for frame 2, one without a frame
 *  index. `tC` lives in frame 0 only, `tB` in frames 1-4, `tA` in frames 1 and
 *  3, and between them is what neither the index nor a plan may take. */
function fixtureRows(): FrameRow[] {
  const b = (y: number) =>
    pl(`b${y}`, 'tB', [
      [200, y],
      [230, y],
    ]);
  return [
    {
      id: 'f0',
      frameIndex: 0,
      polylines: [
        pl('u0', undefined, A1),
        pl('p0', 'tA', A1, { geometry: 'polygon' }),
        pl('c0', 'tC', C0, { name: 'kinesin MT' }),
        pl('x0', 'bad id', A1),
      ],
    },
    {
      id: 'f1',
      frameIndex: 1,
      polylines: [b(11), pl('a1', 'tA', A1, { name: '' }), null],
    },
    {
      id: 'f2a',
      frameIndex: 2,
      polylines: [
        b(12),
        pl('b2bis', 'tB', [
          [200, 60],
          [290, 60],
        ]),
        pl('a2short', 'tA', [[10, 10]]),
      ],
    },
    { id: 'f2b', frameIndex: 2, polylines: [pl('a2b', 'tA', A3)] },
    {
      id: 'f3',
      frameIndex: 3,
      polylines: [b(13), pl('a3', 'tA', A3, { name: 'late' })],
    },
    { id: 'f4', frameIndex: 4, polylines: [b(14)] },
    { id: 'fx', frameIndex: null, polylines: [pl('x', 'tX', A1)] },
  ];
}

describe('buildTrackFramePlan', () => {
  it.each(['tA', 'tB', 'tC'])(
    'agrees with the track index on every row of %s',
    trackId => {
      const context = ctx(fixtureRows());
      const index = buildTrackIndexFromContext(context, 'stamp-1');
      const entry = index.tracks.find(t => t.trackId === trackId);
      const plan = buildTrackFramePlan(context, trackId, 'stamp-1');
      const hashes = rowHashesFor(index, trackId);

      expect(plan.rows).toHaveLength(index.frames.length);
      expect(plan.rows).toHaveLength(5);
      for (const row of plan.rows) {
        expect(row.rowHash).toBe(hashes.get(row.frameIndex));
        expect(row.rowHash).toBe(canonicalPolylineHash(row.points));
      }
      expect(
        plan.rows.map(({ frameIndex, imageId }) => ({ frameIndex, imageId }))
      ).toEqual(index.frames);
      expect(plan.nColumns).toBe(entry.nColumns);
      expect(plan.firstFrameIndex).toBe(entry.firstFrameIndex);
      expect([plan.containerId, plan.trackId, plan.stamp]).toEqual([
        'c1',
        trackId,
        'stamp-1',
      ]);
    }
  );

  it('samples the nearest present polyline where the track has none, the earlier one of two', () => {
    const plan = buildTrackFramePlan(ctx(fixtureRows()), 'tA', 's');
    expect(plan.rows.map(r => r.sourceFrameIndex)).toEqual([1, 1, 1, 3, 3]);
    expect(plan.rows.map(r => r.points)).toEqual(
      [A1, A1, A1, A3, A3].map(xy)
    );
  });

  it('seeds the kymograph, its lowest row, on the first present polyline', () => {
    const plan = buildTrackFramePlan(ctx(fixtureRows()), 'tA', 's');
    expect(plan.rows[0].frameIndex).toBe(0);
    expect(plan.rows[0].points).toEqual(xy(A1));
    expect(plan.firstFrameIndex).toBe(1);
    expect(plan.nColumns).toBe(seedColumns(xy(A1)));
    expect(plan.nColumns).not.toBe(seedColumns(xy(A3)));
  });

  it('takes the first TRACKABLE polyline of the id in a frame, as the index does', () => {
    const context = ctx([
      {
        id: 'f0',
        frameIndex: 0,
        polylines: [
          null,
          pl('short', 'tA', [[1, 1]]),
          pl('closed', 'tA', C0, { geometry: 'polygon' }),
          pl('it', 'tA', A1),
          pl('later', 'tA', A3),
        ],
      },
    ]);
    const plan = buildTrackFramePlan(context, 'tA', 's');
    expect(plan.rows.map(r => r.points)).toEqual([xy(A1)]);
    const index = buildTrackIndexFromContext(context, 's');
    expect(plan.rows[0].rowHash).toBe(rowHashesFor(index, 'tA').get(0));
  });

  // `getTrackFramePlan` builds the index and the plan from one context: each
  // must read the frames through the memo, or a cold plan parses them twice.
  it('parses the polygons of a frame once, for the index and however many plans', () => {
    const context = ctx(fixtureRows());
    const parse = vi.spyOn(JSON, 'parse');
    buildTrackIndexFromContext(context, 's');
    buildTrackFramePlan(context, 'tA', 's');
    buildTrackFramePlan(context, 'tB', 's');
    expect(
      parse.mock.calls.filter(([text]) => String(text).includes('"track'))
    ).toHaveLength(5);
  });

  it.each(['nope', 'tX', 'bad id'])(
    'is null for %s, which has no trackable polyline in any frame',
    trackId =>
      expect(
        buildTrackFramePlan(ctx(fixtureRows()), trackId, 's')
      ).toBeNull()
  );
});

describe('getTrackFramePlan', () => {
  /** The frames of each container, and the version of their segmentations. */
  let videos: Record<string, FrameRow[]>;
  let updatedAt: Date;
  /** Runs inside the polygons query: a write that lands here is newer than the
   *  stamp that was read before it. */
  let duringContextQuery: () => void;

  type FindManyArgs = {
    where: { parentVideoId: string };
    select?: { segmentation?: { select?: { polygons?: boolean } } };
  };
  const readsPolygons = (args: FindManyArgs) =>
    Boolean(args.select?.segmentation?.select?.polygons);
  const contextLoads = () =>
    db.findMany.mock.calls.filter(([args]) => readsPolygons(args)).length;
  const bumpStamp = () => {
    updatedAt = new Date(updatedAt.getTime() + 1);
  };

  beforeEach(() => {
    clearTrackFramePlanCache();
    cache.store.clear();
    videos = { c1: fixtureRows() };
    updatedAt = AT;
    duringContextQuery = () => undefined;
    db.findMany.mockImplementation(async (args: FindManyArgs) => {
      if (readsPolygons(args)) {
        duringContextQuery();
      }
      return (videos[args.where.parentVideoId] ?? []).map(r => ({
        id: r.id,
        frameIndex: r.frameIndex,
        updatedAt: AT,
        segmentation: r.polylines && {
          id: `s-${r.id}`,
          updatedAt,
          polygons: JSON.stringify(r.polylines),
        },
      }));
    });
    db.findUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        projectId: 'p1',
        isVideoContainer: where.id in videos,
        channels: [],
        pixelSizeUm: null,
        frameIntervalMs: null,
        updatedAt: AT,
      })
    );
  });

  it('is the plan of the context, under the stamp of the container', async () => {
    const { stamp } = await containerStamp('c1');
    expect(await getTrackFramePlan('c1', 'tA')).toEqual(
      buildTrackFramePlan(ctx(fixtureRows()), 'tA', stamp)
    );
  });

  it('loads the context once while the stamp does not move', async () => {
    const first = await getTrackFramePlan('c1', 'tA');
    expect(await getTrackFramePlan('c1', 'tA')).toEqual(first);
    expect(contextLoads()).toBe(1);
  });

  it('loads it again when the stamp moved', async () => {
    const first = await getTrackFramePlan('c1', 'tA');
    bumpStamp();
    videos.c1[1].polylines = [pl('a1', 'tA', C0)];
    const second = await getTrackFramePlan('c1', 'tA');
    expect(contextLoads()).toBe(2);
    expect(second.stamp).toBe((await containerStamp('c1')).stamp);
    expect(second.stamp).not.toBe(first.stamp);
    expect(second.rows[0].points).toEqual(xy(C0));

    await getTrackFramePlan('c1', 'tA');
    expect(contextLoads()).toBe(2);
  });

  it('reads the stamp before the rows, so a write in between reads as stale', async () => {
    const before = (await containerStamp('c1')).stamp;
    duringContextQuery = bumpStamp;
    expect((await getTrackFramePlan('c1', 'tA')).stamp).toBe(before);

    duringContextQuery = () => undefined;
    const plan = await getTrackFramePlan('c1', 'tA');
    expect(contextLoads()).toBe(2);
    expect(plan.stamp).not.toBe(before);
  });

  it('keeps the plans of two tracks, and of two containers, apart', async () => {
    videos.c2 = [
      { id: 'g0', frameIndex: 0, polylines: [pl('a', 'tA', C0)] },
    ];
    const plans = [
      await getTrackFramePlan('c1', 'tA'),
      await getTrackFramePlan('c1', 'tB'),
      await getTrackFramePlan('c2', 'tA'),
    ];
    expect(plans.map(p => [p.containerId, p.trackId, p.rows.length])).toEqual([
      ['c1', 'tA', 5],
      ['c1', 'tB', 5],
      ['c2', 'tA', 1],
    ]);
    expect(await getTrackFramePlan('c1', 'tA')).toEqual(plans[0]);
    expect(await getTrackFramePlan('c1', 'tB')).toEqual(plans[1]);
    expect(await getTrackFramePlan('c2', 'tA')).toEqual(plans[2]);
    expect(contextLoads()).toBe(3);
  });

  describe('as many plans as the cache holds', () => {
    const id = (n: number) => `t${n}`;

    beforeEach(async () => {
      expect(KYMO_PLAN_CACHE_MAX).toBe(32);
      videos.c1 = [
        {
          id: 'f0',
          frameIndex: 0,
          polylines: Array.from({ length: 33 }, (_, n) => pl(id(n), id(n), A1)),
        },
      ];
      for (let n = 0; n < 32; n++) {
        await getTrackFramePlan('c1', id(n));
      }
      expect(contextLoads()).toBe(32);
    });

    it('are all kept', async () => {
      for (let n = 0; n < 32; n++) {
        await getTrackFramePlan('c1', id(n));
      }
      expect(contextLoads()).toBe(32);
    });

    it('lose the oldest one to the next', async () => {
      await getTrackFramePlan('c1', id(32));
      await getTrackFramePlan('c1', id(1));
      await getTrackFramePlan('c1', id(32));
      expect(contextLoads()).toBe(33);
      await getTrackFramePlan('c1', id(0));
      expect(contextLoads()).toBe(34);
    });

    it('keep the one that was just used', async () => {
      await getTrackFramePlan('c1', id(0));
      await getTrackFramePlan('c1', id(32));
      await getTrackFramePlan('c1', id(0));
      expect(contextLoads()).toBe(33);
      await getTrackFramePlan('c1', id(1));
      expect(contextLoads()).toBe(34);
    });

    it('keep the one that was just rebuilt', async () => {
      bumpStamp();
      await getTrackFramePlan('c1', id(0));
      await getTrackFramePlan('c1', id(32));
      expect(contextLoads()).toBe(34);
      await getTrackFramePlan('c1', id(0));
      expect(contextLoads()).toBe(34);
    });
  });

  it('refreshes the cached track index from the same scan', async () => {
    await getTrackFramePlan('c1', 'tA');
    const { stamp } = await containerStamp('c1');
    const index = buildTrackIndexFromContext(ctx(fixtureRows()), stamp);
    expect(cache.set.mock.calls).toEqual([
      ['c1', index, { namespace: 'kymograph-index', ttl: 1800 }],
    ]);
    expect(await peekTrackIndex('c1')).toEqual(index);
    expect(contextLoads()).toBe(1);
  });

  it('leaves alone the index Redis holds for this stamp', async () => {
    const index = await getTrackIndex('c1');
    cache.set.mockClear();
    await getTrackFramePlan('c1', 'tA');
    await getTrackFramePlan('c1', 'tB');
    expect(cache.set).not.toHaveBeenCalled();
    expect(await peekTrackIndex('c1')).toEqual(index);
    expect(contextLoads()).toBe(3);
  });

  it('replaces a cached index of an older stamp', async () => {
    const old = buildTrackIndexFromContext(ctx(fixtureRows()), 'old');
    cache.store.set('kymograph-index:c1', old);
    await getTrackFramePlan('c1', 'tA');
    const { stamp } = await containerStamp('c1');
    expect(cache.set.mock.calls).toEqual([
      [
        'c1',
        buildTrackIndexFromContext(ctx(fixtureRows()), stamp),
        { namespace: 'kymograph-index', ttl: 1800 },
      ],
    ]);
  });

  it('writes nothing to Redis on a hit', async () => {
    await getTrackFramePlan('c1', 'tA');
    cache.set.mockClear();
    await getTrackFramePlan('c1', 'tA');
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('clearTrackFramePlanCache forces a reload', async () => {
    await getTrackFramePlan('c1', 'tA');
    clearTrackFramePlanCache();
    await getTrackFramePlan('c1', 'tA');
    expect(contextLoads()).toBe(2);
  });

  it('does not keep the answer that a track is not there', async () => {
    expect(await getTrackFramePlan('c1', 'nope')).toBeNull();
    expect(await getTrackFramePlan('c1', 'nope')).toBeNull();
    expect(contextLoads()).toBe(2);
  });

  it('refuses a container without frames, and an image that is no container', async () => {
    videos.c2 = [];
    await expect(getTrackFramePlan('c2', 'tA')).rejects.toThrow(
      NO_FRAMES_ERROR
    );
    await expect(getTrackFramePlan('c3', 'tA')).rejects.toThrow(
      NOT_A_CONTAINER_ERROR
    );
    expect(cache.set).not.toHaveBeenCalled();
  });
});
