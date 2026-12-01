import { createHash } from 'crypto';
import { beforeAll, describe, it, expect, vi } from 'vitest';

vi.mock('../../../db/prismaClient', () => ({
  prisma: { image: { findMany: vi.fn(), findUnique: vi.fn() } },
}));

import type {
  KymographContainerContext,
  KymographContextFrame,
} from '../kymographContext';
import {
  buildTrackIndexFromContext,
  buildTrackIndexWithStats,
  canonicalPolylineHash,
  isTrackablePolyline,
  nearestPresentFrame,
  numpyPairwiseSum,
  roundHalfEven,
  rowHashesFor,
  seedArcFromRc,
  seedColumns,
  seedColumnsFromRc,
  trackGeometryHash,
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
 *  other polyline the index must not take are in between. */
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
        pl('b2', 'tB', B2),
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
      polylines: [b(13), pl('a3', 'tA', a3, { name: 'late' })],
    },
    { id: 'f4', frameIndex: 4, polylines: [b(14)] },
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
