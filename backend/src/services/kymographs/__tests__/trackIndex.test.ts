import { createHash } from 'crypto';
import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';

const db = vi.hoisted(() => ({ findMany: vi.fn(), findUnique: vi.fn() }));
vi.mock('../../../db/prismaClient', () => ({
  prisma: { image: { findMany: db.findMany, findUnique: db.findUnique } },
}));

vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// Values round-trip through JSON as they do in Redis, so a hit can never hand
// back the object the miss produced.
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

import { logger } from '../../../utils/logger';
import {
  NOT_A_CONTAINER_ERROR,
  type KymographContainerContext,
  type KymographContextFrame,
} from '../kymographContext';
import {
  buildTrackIndexFromContext,
  buildTrackIndexWithStats,
  cacheTrackIndex,
  canonicalPolylineHash,
  containerStamp,
  getTrackIndex,
  isTrackablePolyline,
  nearestPresentFrame,
  numpyPairwiseSum,
  peekTrackIndex,
  roundHalfEven,
  rowHashesFor,
  seedArcFromRc,
  seedColumns,
  seedColumnsFromRc,
  TRACK_INDEX_CACHE_MAX_BYTES,
  trackGeometryHash,
  type TrackEntry,
  type TrackIndex,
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

// ---------------------------------------------------------------------------
// The index of a container
// ---------------------------------------------------------------------------

const AT = new Date('2026-11-30T10:00:00.000Z');

/** A container context holding exactly these frame rows, in this order. */
function ctx(
  rows: Array<{
    id: string;
    frameIndex: number | null;
    polylines: unknown[] | null;
  }>
): KymographContainerContext {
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
const A1_REVERSED = [
  [40, 50],
  [10, 10],
];
const A3 = [
  [10, 11],
  [100, 131],
];
const B2 = [
  [200, 12],
  [230, 12],
];
const C0 = [
  [300, 10],
  [330, 10],
];

/** Seven rows: two of them for frame 2, one without a frame index. `tC` lives in
 *  frame 0 only, `tB` in frames 1-4, `tA` in frames 1 and 3. `tX` and every
 *  other polyline the index must not take are in between, and those of `tA` and
 *  `tB` carry a name that must not become the track's label. */
function fixtureRows(a3: number[][] = A3) {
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
        pl('p0', 'tA', A1, { geometry: 'polygon', name: 'closed tA' }),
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
        pl('b2', 'tB', B2),
        pl(
          'b2bis',
          'tB',
          [
            [200, 60],
            [290, 60],
          ],
          { name: 'second tB' }
        ),
        pl('a2short', 'tA', [[10, 10]], { name: 'one-point tA' }),
      ],
    },
    {
      id: 'f2b',
      frameIndex: 2,
      polylines: [pl('a2b', 'tA', A3, { name: 'duplicate row' })],
    },
    {
      id: 'f3',
      frameIndex: 3,
      polylines: [b(13), pl('a3', 'tA', a3, { name: 'late' })],
    },
    {
      id: 'f4',
      frameIndex: 4,
      polylines: [
        b(14),
        pl('b4closed', 'tB', B2, { geometry: 'polygon', name: 'closed tB' }),
      ],
    },
    { id: 'fx', frameIndex: null, polylines: [pl('x', 'tX', A1)] },
  ];
}

const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');

describe('isTrackablePolyline', () => {
  const ok = pl('a', 'track_a1', [
    [0, 0],
    [1, 1],
  ]);

  it('takes an open polyline with a track id and two finite points', () =>
    expect(isTrackablePolyline(ok)).toBe(true));

  it('takes a track id of 64 characters', () =>
    expect(isTrackablePolyline({ ...ok, trackId: 'a'.repeat(64) })).toBe(true));

  it.each<[string, unknown]>([
    ['a closed polygon', { ...ok, geometry: 'polygon' }],
    ['no geometry', { ...ok, geometry: undefined }],
    ['an empty trackId', { ...ok, trackId: '' }],
    ['a trackId outside the id pattern', { ...ok, trackId: 'bad id' }],
    ['a trackId with a line break', { ...ok, trackId: 'track_a1\n' }],
    ['a trackId of 65 characters', { ...ok, trackId: 'a'.repeat(65) }],
    ['a trackId that is not a string', { ...ok, trackId: 7 }],
    ['no trackId', { ...ok, trackId: undefined }],
    ['one point', { ...ok, points: [{ x: 0, y: 0 }] }],
    ['a NaN x', { ...ok, points: [{ x: 0, y: 0 }, { x: NaN, y: 0 }] }],
    ['an infinite y', { ...ok, points: [{ x: 0, y: 0 }, { x: 1, y: Infinity }] }],
    ['a point that is null', { ...ok, points: [{ x: 0, y: 0 }, null] }],
    ['points that are not an array', { ...ok, points: 'M 0 0 L 1 1' }],
    ['no points', { ...ok, points: undefined }],
    ['null', null],
    ['undefined', undefined],
  ])('refuses %s', (_what, p) => expect(isTrackablePolyline(p)).toBe(false));
});

describe('canonicalPolylineHash', () => {
  it('hashes the points at two decimals, with -0.00 written as 0.00', () => {
    const points = [
      { x: 1.004, y: -0.001 },
      { x: 2.5, y: 3.123 },
    ];
    expect(canonicalPolylineHash(points)).toBe(
      sha1('1.00,0.00;2.50,3.12').slice(0, 16)
    );
    expect(canonicalPolylineHash(points)).toMatch(/^[0-9a-f]{16}$/);
  });

  // The hashes are stored as the baseline of every saved set: another rounding
  // would read every saved set as changed on every frame.
  it('rounds the stored double to the nearest hundredth, as toFixed does', () => {
    // Cutting digits would give 1.00 and 12.34. 0.615 and 10.235 are stored
    // just below the half, but `v * 100` comes out as an exact half (61.5,
    // 1023.5), which `Math.round(v * 100) / 100` would take up.
    const points = [
      { x: 1.006, y: 12.345 },
      { x: 0.615, y: 10.235 },
    ];
    expect(canonicalPolylineHash(points)).toBe(
      sha1('1.01,12.35;0.61,10.23').slice(0, 16)
    );
  });

  it('is another hash for the reversed polyline', () => {
    const points = xy(A1);
    expect(canonicalPolylineHash([...points].reverse())).not.toBe(
      canonicalPolylineHash(points)
    );
  });
});

describe('nearestPresentFrame', () => {
  it.each([
    [15, 10],
    [16, 20],
    [0, 10],
    [99, 20],
    [20, 20],
  ])('of [10, 20], for frame %i, is %i', (frame, nearest) =>
    expect(nearestPresentFrame([10, 20], frame)).toBe(nearest)
  );

  it('agrees with a linear scan on every frame of an uneven list', () => {
    const present = [3, 4, 9, 10, 17, 30];
    for (let f = 0; f <= 40; f++) {
      const linear = present.reduce((best, p) =>
        Math.abs(f - p) < Math.abs(f - best) ? p : best
      );
      expect([f, nearestPresentFrame(present, f)]).toEqual([f, linear]);
    }
  });

  it('throws on an empty list', () =>
    expect(() => nearestPresentFrame([], 3)).toThrow(/no frame/i));
});

describe('buildTrackIndexFromContext', () => {
  let index: TrackIndex;
  let h1: string;
  let h3: string;
  const track = (id: string) => index.tracks.find(t => t.trackId === id);

  beforeAll(() => {
    index = buildTrackIndexFromContext(ctx(fixtureRows()), 'stamp-1');
    h1 = canonicalPolylineHash(xy(A1));
    h3 = canonicalPolylineHash(xy(A3));
  });

  it('carries the container and the stamp it was built from', () => {
    expect(index.containerId).toBe('c1');
    expect(index.stamp).toBe('stamp-1');
  });

  it('lists every frame once: the first row of a duplicated index, no row without one', () =>
    expect(index.frames).toEqual([
      { frameIndex: 0, imageId: 'f0' },
      { frameIndex: 1, imageId: 'f1' },
      { frameIndex: 2, imageId: 'f2a' },
      { frameIndex: 3, imageId: 'f3' },
      { frameIndex: 4, imageId: 'f4' },
    ]));

  it('orders the tracks by first frame, then by the place in that frame, and labels them', () =>
    expect(index.tracks.map(t => [t.trackId, t.ordinal, t.label])).toEqual([
      ['tC', 1, 'kinesin MT'],
      ['tB', 2, 'T2'],
      ['tA', 3, 'late'],
    ]));

  it('records where a track has its own polyline, and its width on the first one', () => {
    const tA = track('tA');
    expect(tA.framesPresent).toEqual([1, 3]);
    expect(tA.firstFrameIndex).toBe(1);
    expect(tA.lastFrameIndex).toBe(3);
    expect(tA.nColumns).toBe(seedColumns(xy(A1)));
    expect(tA.nColumns).not.toBe(seedColumns(xy(A3)));
    expect(Object.keys(tA.presentHashes)).toEqual(['1', '3']);
    expect(tA.presentHashes).toEqual({ '1': h1, '3': h3 });
  });

  it('takes the first of two polylines with one track id in a frame', () => {
    expect(track('tB').framesPresent).toEqual([1, 2, 3, 4]);
    expect(track('tB').presentHashes['2']).toBe(canonicalPolylineHash(xy(B2)));
  });

  it("takes a label only from the polyline that is the track's own in its frame", () => {
    expect(track('tB').label).toBe('T2');
    expect(track('tA').label).toBe('late');
  });

  it('labels with the first name that is not blank, trimmed', () => {
    const named = buildTrackIndexFromContext(
      ctx(
        ['   ', 7, ' first ', 'second'].map((name, i) => ({
          id: `n${i}`,
          frameIndex: i,
          polylines: [pl(`n${i}`, 'tN', A1, { name })],
        }))
      ),
      's'
    );
    expect(named.tracks.map(t => t.label)).toEqual(['first']);
  });

  it('a frame without a segmentation, or with polygons that do not parse, is a frame without tracks', () => {
    const context = ctx([
      { id: 'g0', frameIndex: 0, polylines: null },
      { id: 'g1', frameIndex: 1, polylines: [] },
      { id: 'g2', frameIndex: 2, polylines: [pl('a2', 'tA', A1)] },
    ]);
    context.frames[1].polygonsJson = 'not json';
    const built = buildTrackIndexFromContext(context, 's');
    expect(built.frames.map(f => f.imageId)).toEqual(['g0', 'g1', 'g2']);
    expect(built.tracks.map(t => [t.trackId, t.framesPresent])).toEqual([
      ['tA', [2]],
    ]);
  });

  it('gives every row the hash of the polyline it samples, fallback rows included', () =>
    expect(rowHashesFor(index, 'tA')).toEqual(
      new Map([
        [0, h1],
        [1, h1],
        [2, h1],
        [3, h3],
        [4, h3],
      ])
    ));

  it('hashes the width and the rows of a track into one geometry hash', () => {
    const nColumns = track('tA').nColumns;
    const hash = trackGeometryHash(index, 'tA');
    expect(hash).toBe(
      sha1(`${nColumns}|0:${h1},1:${h1},2:${h1},3:${h3},4:${h3}`)
    );
    expect(hash).toMatch(/^[0-9a-f]{40}$/);

    const moved = buildTrackIndexFromContext(
      ctx(
        fixtureRows([
          [10, 11.01],
          [100, 131],
        ])
      ),
      'stamp-1'
    );
    expect(trackGeometryHash(moved, 'tA')).not.toBe(hash);
    expect(trackGeometryHash(moved, 'tB')).toBe(trackGeometryHash(index, 'tB'));
  });

  it('has no geometry for a track that is not in it', () => {
    expect(() => rowHashesFor(index, 'nope')).toThrow(/nope/);
    expect(() => trackGeometryHash(index, 'nope')).toThrow(/nope/);
  });
});

describe('buildTrackIndexWithStats', () => {
  it('counts the polylines whose direction flips between consecutive present frames', () => {
    const { index, stats } = buildTrackIndexWithStats(
      ctx(fixtureRows(A1_REVERSED)),
      's'
    );
    expect(stats.directionFlips).toBe(1);
    expect(stats.consecutivePairs).toBe(4);
    expect(index).toEqual(
      buildTrackIndexFromContext(ctx(fixtureRows(A1_REVERSED)), 's')
    );
  });

  it('counts no flip for polylines that only move', () =>
    expect(buildTrackIndexWithStats(ctx(fixtureRows()), 's').stats).toEqual({
      directionFlips: 0,
      consecutivePairs: 4,
    }));

  /** The stats of one microtubule drawn like this in frames 0, 1, 2, ... */
  const statsOf = (...drawn: number[][][]) =>
    buildTrackIndexWithStats(
      ctx(
        drawn.map((pts, i) => ({
          id: `d${i}`,
          frameIndex: i,
          polylines: [pl(`d${i}`, 'tD', pts)],
        }))
      ),
      's'
    ).stats;
  const ARCH = [
    [0, 0],
    [50, 40],
    [100, 0],
  ];
  const ARCH_REVERSED = [...ARCH].reverse();

  it('compares with the previous present frame, so a polyline that stays turned counts once', () =>
    expect(statsOf(ARCH, ARCH_REVERSED, ARCH_REVERSED)).toEqual({
      directionFlips: 1,
      consecutivePairs: 2,
    }));

  // The rule of `_align_endpoints`: a flip when the two end-to-end distances
  // of the swapped pairing sum to less than those of the straight one.
  it.each<[string, number[][], number[][], number]>([
    [
      'no flip for a microtubule that glides along itself by most of its length',
      [
        [0, 0],
        [10, 0],
      ],
      [
        [-8, 0],
        [2, 0],
      ],
      0,
    ],
    [
      'a flip by the sum of both ends, although one end alone says otherwise',
      [
        [0, 0],
        [10, 0],
      ],
      [
        [10, 0],
        [-12, 0],
      ],
      1,
    ],
    [
      'a flip for a vertical microtubule drawn the other way',
      [
        [0, 0],
        [0, 10],
      ],
      [
        [0, 10],
        [0, 0],
      ],
      1,
    ],
    [
      'a flip by Euclidean distance, where squared, city-block and chessboard distances see none',
      [
        [50, 50],
        [40, 50],
      ],
      [
        [60, 60],
        [50, 50],
      ],
      1,
    ],
  ])('%s', (_what, before, after, flips) =>
    expect(statsOf(before, after)).toEqual({
      directionFlips: flips,
      consecutivePairs: 1,
    })
  );

  it('counts no flip when both directions fit equally well', () => {
    const loop = [
      [0, 0],
      [10, 10],
      [0, 0],
    ];
    expect(statsOf(loop, loop)).toEqual({
      directionFlips: 0,
      consecutivePairs: 1,
    });
  });
});

// ---------------------------------------------------------------------------
// The index in front of the database and Redis
// ---------------------------------------------------------------------------

/** One frame row as the database holds it. */
interface DbRow {
  id: string;
  frameIndex: number | null;
  segmentation: { id: string; updatedAt: Date; polygons: string } | null;
}

const CONTAINER_ROW = {
  id: 'c1',
  projectId: 'p1',
  isVideoContainer: true,
  channels: [],
  pixelSizeUm: null,
  frameIntervalMs: null,
  updatedAt: AT,
};

function deferred() {
  let resolve: () => void;
  const promise = new Promise<void>(r => {
    resolve = r;
  });
  return { promise, resolve: () => resolve() };
}

describe('getTrackIndex', () => {
  let rows: DbRow[];
  /** Runs inside the polygons query, before its rows are read: a write that
   *  lands here is newer than the stamp that was read before it. */
  let duringContextQuery: () => void | Promise<void>;

  const stampRows = () =>
    rows.map(r => ({
      id: r.id,
      frameIndex: r.frameIndex,
      segmentation: r.segmentation && {
        id: r.segmentation.id,
        updatedAt: r.segmentation.updatedAt,
      },
    }));
  const contextRows = () =>
    rows.map(r => ({
      id: r.id,
      frameIndex: r.frameIndex,
      updatedAt: AT,
      segmentation: r.segmentation && {
        polygons: r.segmentation.polygons,
        updatedAt: r.segmentation.updatedAt,
      },
    }));

  type FindManyArgs = {
    select?: { segmentation?: { select?: { polygons?: boolean } } };
  };
  const readsPolygons = (args: FindManyArgs) =>
    Boolean(args.select?.segmentation?.select?.polygons);
  const contextLoads = () =>
    db.findMany.mock.calls.filter(([args]) => readsPolygons(args)).length;

  /** What every write to a segmentation does to its row. */
  const writeSegmentation = (id: string) => {
    rows = rows.map(r =>
      r.id === id
        ? {
            ...r,
            segmentation: {
              ...r.segmentation,
              updatedAt: new Date(r.segmentation.updatedAt.getTime() + 1),
            },
          }
        : r
    );
  };
  const currentStamp = async () => (await containerStamp('c1')).stamp;

  beforeEach(() => {
    cache.store.clear();
    rows = fixtureRows().map(r => ({
      id: r.id,
      frameIndex: r.frameIndex,
      segmentation: {
        id: `s-${r.id}`,
        updatedAt: AT,
        polygons: JSON.stringify(r.polylines),
      },
    }));
    duringContextQuery = () => undefined;
    db.findMany.mockImplementation(async (args: FindManyArgs) => {
      if (!readsPolygons(args)) {
        return stampRows();
      }
      await duringContextQuery();
      return contextRows();
    });
    db.findUnique.mockResolvedValue(CONTAINER_ROW);
  });

  describe('containerStamp', () => {
    const at0 = new Date('2026-11-30T10:00:00.123Z');
    const three: DbRow[] = [
      {
        id: 'f0',
        frameIndex: 0,
        segmentation: { id: 's0', updatedAt: at0, polygons: '[]' },
      },
      { id: 'f1', frameIndex: 1, segmentation: null },
      { id: 'fx', frameIndex: null, segmentation: null },
    ];

    it('is one query for the versions, without the polygons', async () => {
      await containerStamp('c1');
      expect(db.findMany.mock.calls).toEqual([
        [
          {
            where: { parentVideoId: 'c1' },
            orderBy: [{ frameIndex: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              frameIndex: true,
              segmentation: { select: { id: true, updatedAt: true } },
            },
          },
        ],
      ]);
    });

    it('hashes every row with the version of its segmentation', async () => {
      rows = three;
      const lines = [`f0:0:s0@${at0.getTime()}`, 'f1:1:none', 'fx:null:none'];
      expect((await containerStamp('c1')).stamp).toBe(
        sha1(`v1\n${lines.join('\n')}`)
      );
    });

    it('lists the frames: no row without an index, the first row of a duplicated one', async () => {
      rows = [
        three[0],
        three[1],
        { id: 'f1bis', frameIndex: 1, segmentation: null },
        three[2],
      ];
      expect((await containerStamp('c1')).frames).toEqual([
        { frameIndex: 0, imageId: 'f0' },
        { frameIndex: 1, imageId: 'f1' },
      ]);
    });

    it.each<[string, (r: DbRow[]) => DbRow[]]>([
      [
        'a segmentation is written',
        r => [
          {
            ...r[0],
            segmentation: {
              ...r[0].segmentation,
              updatedAt: new Date(at0.getTime() + 1),
            },
          },
          r[1],
          r[2],
        ],
      ],
      [
        'a segmentation is replaced',
        r => [
          { ...r[0], segmentation: { ...r[0].segmentation, id: 's0bis' } },
          r[1],
          r[2],
        ],
      ],
      [
        'a segmentation is deleted',
        r => [{ ...r[0], segmentation: null }, r[1], r[2]],
      ],
      ['a frame is deleted', r => [r[0], r[2]]],
      ['a frame is replaced', r => [r[0], { ...r[1], id: 'f1bis' }, r[2]]],
      ['a frame is renumbered', r => [r[0], { ...r[1], frameIndex: 5 }, r[2]]],
      ['a frame loses its index', r => [r[0], { ...r[1], frameIndex: null }, r[2]]],
    ])('changes when %s', async (_what, change) => {
      rows = three;
      const before = await currentStamp();
      rows = change(three);
      expect(await currentStamp()).not.toBe(before);
    });
  });

  it('cold: builds the index, caches it under the container and says what it measured', async () => {
    const index = await getTrackIndex('c1');
    const stamp = await currentStamp();

    expect(index).toEqual(
      buildTrackIndexFromContext(ctx(fixtureRows()), stamp)
    );
    expect(cache.set.mock.calls).toEqual([
      ['c1', index, { namespace: 'kymograph-index', ttl: 1800 }],
    ]);
    expect(logger.info).toHaveBeenCalledWith(
      'Kymograph track index built',
      'KymographTrackIndex',
      expect.objectContaining({
        containerId: 'c1',
        frames: 5,
        tracks: 3,
        buildMs: expect.any(Number),
        directionFlips: expect.any(Number),
        consecutivePairs: expect.any(Number),
      })
    );
  });

  it('logs the flips it counted', async () => {
    rows = fixtureRows(A1_REVERSED).map(r => ({
      id: r.id,
      frameIndex: r.frameIndex,
      segmentation: {
        id: `s-${r.id}`,
        updatedAt: AT,
        polygons: JSON.stringify(r.polylines),
      },
    }));
    await getTrackIndex('c1');
    expect(logger.info).toHaveBeenCalledWith(
      'Kymograph track index built',
      'KymographTrackIndex',
      expect.objectContaining({ directionFlips: 1, consecutivePairs: 4 })
    );
  });

  it('warm: a second call reads the versions only', async () => {
    const built = await getTrackIndex('c1');
    db.findMany.mockClear();

    expect(await getTrackIndex('c1')).toEqual(built);
    expect(db.findMany).toHaveBeenCalledTimes(1);
    expect(contextLoads()).toBe(0);
  });

  it('keeps ONE entry per container, whose stamp moves with the segmentation', async () => {
    await getTrackIndex('c1');
    writeSegmentation('f3');
    const stampB = await currentStamp();
    const indexB = await getTrackIndex('c1');

    expect(contextLoads()).toBe(2);
    expect(indexB.stamp).toBe(stampB);
    expect(cache.set.mock.calls.map(c => [c[0], c[2].namespace])).toEqual([
      ['c1', 'kymograph-index'],
      ['c1', 'kymograph-index'],
    ]);
    const keys = [...cache.store.keys()].filter(k => k.includes('c1'));
    expect(keys).toHaveLength(1);
    expect((cache.store.get(keys[0]) as TrackIndex).stamp).toBe(stampB);
  });

  it('rebuilds and overwrites an entry whose stamp is stale', async () => {
    const index = buildTrackIndexFromContext(ctx(fixtureRows()), 'old');
    cache.store.set('kymograph-index:c1', index);

    const rebuilt = await getTrackIndex('c1');
    expect(contextLoads()).toBe(1);
    expect(rebuilt.stamp).toBe(await currentStamp());
    expect(cache.store.get('kymograph-index:c1')).toEqual(rebuilt);
  });

  it('keeps the entries of two containers apart', async () => {
    await getTrackIndex('c1');
    db.findUnique.mockResolvedValue({ ...CONTAINER_ROW, id: 'c2' });
    rows = [
      {
        id: 'g0',
        frameIndex: 0,
        segmentation: {
          id: 's-g0',
          updatedAt: AT,
          polygons: JSON.stringify([pl('g', 'tG', A1)]),
        },
      },
    ];
    expect((await getTrackIndex('c2')).tracks.map(t => t.trackId)).toEqual([
      'tG',
    ]);
    expect([...cache.store.keys()]).toEqual([
      'kymograph-index:c1',
      'kymograph-index:c2',
    ]);
  });

  it('reads the stamp before the rows, so a write in between reads as stale', async () => {
    const stampBefore = await currentStamp();
    db.findMany.mockClear();
    duringContextQuery = () => writeSegmentation('f1');

    const index = await getTrackIndex('c1');
    const order = db.findMany.mock.calls.map(([args]) => readsPolygons(args));
    expect(order).toEqual([false, true]);
    const [stampCall, contextCall] = db.findMany.mock.invocationCallOrder;
    expect(stampCall).toBeLessThan(contextCall);
    expect(index.stamp).toBe(stampBefore);
    expect((cache.store.get('kymograph-index:c1') as TrackIndex).stamp).toBe(
      stampBefore
    );

    duringContextQuery = () => undefined;
    const after = await getTrackIndex('c1');
    expect(contextLoads()).toBe(2);
    expect(after.stamp).toBe(await currentStamp());
    expect(after.stamp).not.toBe(stampBefore);
  });

  it('single-flight: two calls at once scan the polygons once', async () => {
    const [a, b] = await Promise.all([
      getTrackIndex('c1'),
      getTrackIndex('c1'),
    ]);
    expect(contextLoads()).toBe(1);
    // The cache is read inside the flight: a reply that is late there cannot
    // start a second scan after the first one has ended.
    expect(cache.get).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it('a newer stamp never joins an older build', async () => {
    const held = deferred();
    const reached = deferred();
    duringContextQuery = () => {
      reached.resolve();
      return held.promise;
    };
    const stampA = await currentStamp();
    const first = getTrackIndex('c1');
    await reached.promise;

    duringContextQuery = () => undefined;
    writeSegmentation('f3');
    const stampB = await currentStamp();
    expect(stampB).not.toBe(stampA);
    try {
      // Raced, so that a call that does join the held build fails here instead
      // of hanging the test.
      const second = await Promise.race([
        getTrackIndex('c1'),
        new Promise<null>(r => setImmediate(() => setImmediate(() => r(null)))),
      ]);
      expect(contextLoads()).toBe(2);
      expect(second?.stamp).toBe(stampB);
    } finally {
      held.resolve();
    }
    expect((await first).stamp).toBe(stampA);
  });

  it('forgets a build that failed: the next call scans again', async () => {
    duringContextQuery = () => {
      throw new Error('connection lost');
    };
    await expect(getTrackIndex('c1')).rejects.toThrow('connection lost');

    duringContextQuery = () => undefined;
    expect((await getTrackIndex('c1')).tracks).toHaveLength(3);
  });

  describe('a container without frames', () => {
    beforeEach(() => {
      rows = [];
    });

    it('has an empty index, which is not cached', async () => {
      const index = await getTrackIndex('c1');
      expect(index).toEqual({
        containerId: 'c1',
        stamp: await currentStamp(),
        frames: [],
        tracks: [],
      });
      expect(contextLoads()).toBe(0);
      expect(db.findUnique).toHaveBeenCalledTimes(1);
      expect(cache.set).not.toHaveBeenCalled();
    });

    it('is refused when it is not a video container', async () => {
      db.findUnique.mockResolvedValue({
        ...CONTAINER_ROW,
        isVideoContainer: false,
      });
      await expect(getTrackIndex('c1')).rejects.toThrow(NOT_A_CONTAINER_ERROR);
    });

    it('is refused when it does not exist', async () => {
      db.findUnique.mockResolvedValue(null);
      await expect(getTrackIndex('c1')).rejects.toThrow(NOT_A_CONTAINER_ERROR);
    });
  });

  it('refuses an image that has children but is not a video container', async () => {
    db.findUnique.mockResolvedValue({
      ...CONTAINER_ROW,
      isVideoContainer: false,
    });
    await expect(getTrackIndex('c1')).rejects.toThrow(NOT_A_CONTAINER_ERROR);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('works without Redis', async () => {
    cache.get.mockResolvedValueOnce(null);
    cache.set.mockResolvedValueOnce(false);
    expect((await getTrackIndex('c1')).tracks).toHaveLength(3);
    expect(cache.store.size).toBe(0);
  });

  describe('cacheTrackIndex', () => {
    const withLabel = (label: string): TrackIndex => ({
      containerId: 'c1',
      stamp: 's',
      frames: [],
      tracks: [{ trackId: 'tA', label } as TrackEntry],
    });

    it('does not cache an index over the limit, and says how large it was', async () => {
      const index = withLabel('x'.repeat(TRACK_INDEX_CACHE_MAX_BYTES));
      await cacheTrackIndex(index);
      expect(cache.set).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        'Kymograph track index too large to cache',
        'KymographTrackIndex',
        {
          containerId: 'c1',
          bytes: Buffer.byteLength(JSON.stringify(index)),
          limit: 8 * 1024 * 1024,
        }
      );
    });

    it('measures bytes, not characters', async () => {
      await cacheTrackIndex(
        withLabel('\u00b5'.repeat(TRACK_INDEX_CACHE_MAX_BYTES / 2))
      );
      expect(cache.set).not.toHaveBeenCalled();
    });

    it('caches an index of exactly the limit', async () => {
      const overhead = JSON.stringify(withLabel('')).length;
      await cacheTrackIndex(
        withLabel('x'.repeat(TRACK_INDEX_CACHE_MAX_BYTES - overhead))
      );
      expect(cache.set).toHaveBeenCalledTimes(1);
    });
  });

  describe('peekTrackIndex', () => {
    it('is null when nothing is cached, and never scans', async () => {
      expect(await peekTrackIndex('c1')).toBeNull();
      expect(contextLoads()).toBe(0);
      expect(cache.set).not.toHaveBeenCalled();
    });

    it('is null when the cached index is stale', async () => {
      await getTrackIndex('c1');
      writeSegmentation('f3');
      expect(await peekTrackIndex('c1')).toBeNull();
      expect(contextLoads()).toBe(1);
    });

    it('is the cached index while its stamp holds', async () => {
      const built = await getTrackIndex('c1');
      expect(await peekTrackIndex('c1')).toEqual(built);
      expect(contextLoads()).toBe(1);
    });
  });
});
