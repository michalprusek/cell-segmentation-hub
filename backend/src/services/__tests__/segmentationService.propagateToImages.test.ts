/**
 * `propagateTracksToImages`: microtubules stamped into other images of the
 * project. Run against an in-memory database with the pieces that decide the
 * outcome (the projectId filter, compare-and-set on `updatedAt`, the unique
 * `imageId`, the status gate, rollback of a failed transaction).
 */
import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  PropagateTargetError,
  SegmentationService,
  VideoAccessError,
  upsertTrackPolyline,
} from '../segmentationService';
import { PolygonValidator } from '../../utils/polygonValidation';
import { ImageService } from '../imageService';
import { previewService } from '../previews/previewService';

vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../utils/config', () => ({
  config: {
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    STORAGE_TYPE: 'local',
    UPLOAD_DIR: '/tmp/uploads',
    NODE_ENV: 'test',
  },
}));
vi.mock('../../storage');
vi.mock('../previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));
vi.mock('../imageService');

interface ImageRow {
  id: string;
  projectId: string;
  isVideoContainer: boolean;
  parentVideoId: string | null;
  frameIndex: number | null;
  width: number | null;
  height: number | null;
  segmentationStatus: string;
}
interface SegRow {
  id: string;
  imageId: string;
  polygons: string;
  updatedAt: Date;
  [extra: string]: unknown;
}

let images: ImageRow[];
let segs: SegRow[];
let queue: Array<{ imageId: string; status: string; startedAt: Date | null }>;
/** Runs once, between the read of a target and its transaction. */
let beforeWrite: (() => void) | null;
/** What happened in the transactions, in order. */
let steps: string[];
/** How many more times somebody else has these rows. */
let inUse: number;
const ROW_IN_USE = () =>
  new Prisma.PrismaClientKnownRequestError('could not obtain lock on row', {
    code: 'P2010',
    clientVersion: 'test',
    meta: { code: '55P03' },
  });

const image = (id: string, over: Partial<ImageRow> = {}): ImageRow => ({
  id,
  projectId: 'p1',
  isVideoContainer: false,
  parentVideoId: null,
  frameIndex: null,
  width: 640,
  height: 480,
  segmentationStatus: 'no_segmentation',
  ...over,
});
const at = (ms: number): Date => new Date(1_700_000_000_000 + ms);
const seg = (imageId: string, polygons: unknown, ms = 0): SegRow => ({
  id: `seg-${imageId}`,
  imageId,
  polygons: typeof polygons === 'string' ? polygons : JSON.stringify(polygons),
  updatedAt: at(ms),
});
const polygonsOf = (imageId: string): Array<Record<string, unknown>> =>
  JSON.parse(segs.find(s => s.imageId === imageId)?.polygons ?? '[]');
const statusOf = (imageId: string): string =>
  images.find(i => i.id === imageId)!.segmentationStatus;

// Two bent microtubules sharing no coordinate, so one cannot stand in for the
// other and a swapped x/y would show.
const MT_A = {
  key: 'mt_a',
  name: 'alpha',
  mtType: 'label-1',
  points: [
    { x: 10, y: 40 },
    { x: 25.5, y: 31.25 },
    { x: 48, y: 36 },
  ],
};
const MT_B = {
  key: 'mt_b',
  points: [
    { x: 301, y: 7 },
    { x: 333, y: 99.5 },
  ],
};
/** The microtubules as they are in the picture they come from. */
const ORIGINAL_A = {
  id: 'polyline_1',
  type: 'external',
  geometry: 'polyline',
  class: 'microtubule',
  instanceId: 'mt_a',
  trackId: 'track_a',
  points: MT_A.points,
};
const other = {
  id: 'other-1',
  trackId: 'track_other',
  instanceId: 'mt_other',
  type: 'external',
  geometry: 'polyline',
  points: [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ],
};
/** What each polygon of an image is a copy of; null for an original. */
const copiesIn = (imageId: string) =>
  polygonsOf(imageId).map(p => p.copyOf ?? null);
const COPY_A = 'mt_a';
const COPY_B = 'mt_b';

const select = (row: ImageRow) => {
  const s = segs.find(x => x.imageId === row.id);
  return { ...row, segmentation: s ? { ...s } : null };
};

function database() {
  const tx = {
    $queryRaw: vi.fn(
      async (sql: TemplateStringsArray, ids: { values: string[] }) => {
        const text = sql.join('?');
        expect(text).toMatch(/ FOR NO KEY UPDATE NOWAIT$/);
        if (inUse > 0) {
          inUse -= 1;
          throw ROW_IN_USE();
        }
        steps.push(`lock ${/"(\w+)"/.exec(text)![1]} ${ids.values.join()}`);
      }
    ),
    segmentation: {
      updateMany: vi.fn(async ({ where, data }) => {
        steps.push('write');
        const row = segs.find(
          s =>
            s.id === where.id &&
            s.updatedAt.getTime() === where.updatedAt.getTime()
        );
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
      create: vi.fn(async ({ data }) => {
        steps.push('write');
        const { imageId, ...rest } = data;
        if (segs.some(s => s.imageId === imageId)) {
          throw new Prisma.PrismaClientKnownRequestError('unique', {
            code: 'P2002',
            clientVersion: 'test',
          });
        }
        segs.push({
          id: `seg-${imageId}`,
          imageId,
          updatedAt: at(0),
          ...rest,
        });
      }),
    },
    image: {
      updateMany: vi.fn(async ({ where, data }) => {
        const rows = images.filter(
          i =>
            where.id.in.includes(i.id) &&
            !where.segmentationStatus?.notIn.includes(i.segmentationStatus)
        );
        rows.forEach(row => Object.assign(row, data));
        return { count: rows.length };
      }),
    },
  };
  return {
    ...tx,
    segmentationQueue: {
      findFirst: vi.fn(async ({ where }) => {
        const [running, cancelled] = where.OR;
        return (
          queue.find(
            row =>
              where.imageId.in.includes(row.imageId) &&
              (running.status.in.includes(row.status) ||
                (row.status === cancelled.status &&
                  row.startedAt !== null &&
                  row.startedAt > cancelled.startedAt.gt))
          ) ?? null
        );
      }),
    },
    image: {
      ...tx.image,
      findMany: vi.fn(async ({ where, orderBy }) => {
        const rows = images.filter(
          i =>
            (where.id?.in
              ? where.id.in.includes(i.id)
              : where.id === undefined || i.id === where.id) &&
            (where.projectId === undefined ||
              i.projectId === where.projectId) &&
            (where.parentVideoId === undefined ||
              i.parentVideoId === where.parentVideoId)
        );
        if (orderBy) {
          rows.sort((a, b) => (a.frameIndex ?? 0) - (b.frameIndex ?? 0));
        }
        return rows.map(select);
      }),
    },
    $transaction: vi.fn(async (run: (t: typeof tx) => Promise<unknown>) => {
      beforeWrite?.();
      beforeWrite = null;
      const before = JSON.stringify({ images, segs });
      try {
        return await run(tx);
      } catch (err) {
        const saved = JSON.parse(before);
        images = saved.images;
        segs = saved.segs.map((s: SegRow) => ({
          ...s,
          updatedAt: new Date(s.updatedAt),
        }));
        throw err;
      }
    }),
  };
}

describe('propagateTracksToImages', () => {
  let db: ReturnType<typeof database>;
  let service: SegmentationService;
  let getImageById: ReturnType<typeof vi.fn>;

  const run = (targetIds: string[], polylines: any[] = [MT_A, MT_B], empty?: string[]) =>
    service.propagateTracksToImages('src', targetIds, polylines, 'user', empty);
  const result = (targetId: string, over: object = {}) => ({
    targetId,
    outcome: 'changed',
    imageIds: [targetId],
    skippedFrames: 0,
    skippedOriginals: 0,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    beforeWrite = null;
    steps = [];
    inUse = 0;
    queue = [];
    images = [
      image('src', { segmentationStatus: 'segmented' }),
      image('a'),
      image('b'),
      image('vid', { isVideoContainer: true }),
      image('v0', { parentVideoId: 'vid', frameIndex: 0 }),
      image('v1', { parentVideoId: 'vid', frameIndex: 1 }),
      image('one', { isVideoContainer: true }),
      image('o0', { parentVideoId: 'one', frameIndex: 0 }),
    ];
    segs = [seg('src', [ORIGINAL_A])];
    db = database();
    getImageById = vi.fn(
      async (id: string) => images.find(i => i.id === id) ?? null
    );
    service = new SegmentationService(
      db as unknown as PrismaClient,
      { getImageById } as unknown as ImageService
    );
  });

  it('gives an image without a segmentation one that holds the copies', async () => {
    expect(await run(['a'])).toEqual([result('a')]);

    const [a, b] = polygonsOf('a');
    expect(a).toEqual({
      id: expect.any(String),
      type: 'external',
      class: 'microtubule',
      geometry: 'polyline',
      area: 0,
      confidence: 1,
      instanceId: expect.stringMatching(/^mt_[0-9a-f]{8}$/),
      name: 'alpha',
      mtType: 'label-1',
      copyOf: COPY_A,
      points: MT_A.points,
    });
    expect(b).toMatchObject({ copyOf: COPY_B, points: MT_B.points });
    expect(b).not.toHaveProperty('mtType');
    expect(b).not.toHaveProperty('name');
    expect(a!.id).not.toBe(b!.id);
    expect(segs.find(s => s.imageId === 'a')).toMatchObject({
      model: 'manual',
      imageWidth: 640,
      imageHeight: 480,
    });
    // The editor loads a segmentation only where the status says there is one.
    expect(statusOf('a')).toBe('segmented');
    expect(previewService.notifyChanged).toHaveBeenCalledWith(['a']);
  });

  // Shared ids would let a copy stand in for the original wherever something
  // goes by them: the exports name microtubules by them across files.
  it('a copy has ids of its own, different in every target', async () => {
    await run(['a', 'b', 'vid']);
    const ids = ['a', 'b', 'v0'].flatMap(id =>
      polygonsOf(id).map(p => p.instanceId)
    );
    expect(new Set(ids).size).toBe(6);
    expect(ids).not.toContain('mt_a');
    expect(ids).not.toContain('mt_b');
    for (const id of ['a', 'b', 'v0', 'v1']) {
      for (const p of polygonsOf(id)) {
        expect(p.trackId).not.toBe('track_a');
      }
    }
  });

  it('a picture has no tracks, a video of several frames does: one per microtubule', async () => {
    await run(['a', 'one', 'vid']);
    for (const id of ['a', 'o0']) {
      for (const p of polygonsOf(id)) expect(p).not.toHaveProperty('trackId');
    }
    const [v0, v1] = [polygonsOf('v0'), polygonsOf('v1')];
    expect(v0.map(p => p.trackId)).toEqual(v1.map(p => p.trackId));
    expect(v0.map(p => p.instanceId)).toEqual(v1.map(p => p.instanceId));
    expect(new Set(v0.map(p => p.trackId)).size).toBe(2);
    expect(v0[0]!.trackId).toMatch(/^mt_[0-9a-f]{8}$/);
  });

  it('writes every named image and nothing else, the source included', async () => {
    const sourceBefore = JSON.stringify(segs[0]);
    const res = await run(['b', 'a']);
    expect(res.map(r => [r.targetId, r.outcome])).toEqual([
      ['b', 'changed'],
      ['a', 'changed'],
    ]);
    expect(segs.map(s => s.imageId).sort()).toEqual(['a', 'b', 'src']);
    expect(JSON.stringify(segs[0])).toBe(sourceBefore);
  });

  it('puts them on every frame of a video', async () => {
    segs.push(seg('v1', [other]));
    expect(await run(['vid'])).toEqual([
      result('vid', { imageIds: ['v0', 'v1'] }),
    ]);
    expect(copiesIn('v0')).toEqual([COPY_A, COPY_B]);
    expect(copiesIn('v1')).toEqual([null, COPY_A, COPY_B]);
    expect([statusOf('v0'), statusOf('v1')]).toEqual(['segmented', 'segmented']);
    expect(previewService.notifyContainerChanged).toHaveBeenCalledWith('vid');
    expect(previewService.notifyChanged).not.toHaveBeenCalled();
  });

  describe('propagating again', () => {
    const moved = { ...MT_A, points: [{ x: 90, y: 91 }, { x: 92, y: 93 }] };

    it('writes nothing when the images already hold exactly these', async () => {
      await run(['a', 'vid']);
      const before = JSON.stringify(segs);
      vi.mocked(previewService.notifyChanged).mockClear();
      db.$transaction.mockClear();
      expect(await run(['a', 'vid'])).toEqual([
        result('a', { outcome: 'unchanged' }),
        result('vid', { outcome: 'unchanged', imageIds: ['v0', 'v1'] }),
      ]);
      expect(db.$transaction).not.toHaveBeenCalled();
      expect(JSON.stringify(segs)).toBe(before);
      expect(previewService.notifyChanged).not.toHaveBeenCalled();
    });

    it('changes the copy where it stands, and only the copy', async () => {
      segs.push(seg('a', [other]));
      await run(['a']);
      const before = polygonsOf('a');
      await run(['a'], [moved]);
      const after = polygonsOf('a');
      expect(after[0]).toEqual(other);
      expect(after[1]).toEqual({ ...before[1], points: moved.points });
      expect(after[2]).toEqual(before[2]);
    });

    it('finds it although the tracker has renamed the copy', async () => {
      await run(['vid'], [MT_A]);
      for (const id of ['v0', 'v1']) {
        const row = segs.find(s => s.imageId === id)!;
        row.polygons = JSON.stringify(
          polygonsOf(id).map(p => ({ ...p, trackId: 'track_reminted' }))
        );
      }
      await run(['vid'], [moved]);
      for (const id of ['v0', 'v1']) {
        expect(polygonsOf(id)).toMatchObject([
          { trackId: 'track_reminted', points: moved.points },
        ]);
      }
    });

    it('a frame that lost its copy gets it back as part of the same track', async () => {
      await run(['vid'], [MT_A]);
      const { trackId, instanceId } = polygonsOf('v0')[0]!;
      segs.find(s => s.imageId === 'v1')!.polygons = '[]';
      await run(['vid'], [MT_A]);
      expect(polygonsOf('v1')).toMatchObject([{ trackId, instanceId }]);
    });

    it('of two that the tracker tells apart it joins the one of the first frame', async () => {
      await run(['vid'], [MT_A]);
      const first = polygonsOf('v0')[0]!;
      images.push(image('v2', { parentVideoId: 'vid', frameIndex: 2 }));
      segs.find(s => s.imageId === 'v1')!.polygons = JSON.stringify([
        { ...first, id: 'p', instanceId: 'mt_late', trackId: 'track_late' },
      ]);
      await run(['vid'], [MT_A]);
      expect(polygonsOf('v2')).toMatchObject([
        { instanceId: first.instanceId, trackId: first.trackId },
      ]);
    });

    it('takes the name and the label along, also when the source has none any more', async () => {
      await run(['a'], [MT_A]);
      await run(['a'], [{ ...MT_A, name: 'beta', mtType: 'label-2' }]);
      expect(polygonsOf('a')).toMatchObject([
        { name: 'beta', mtType: 'label-2' },
      ]);
      const res = await run(['a'], [{ ...MT_A, name: null, mtType: null }]);
      expect(res[0]!.outcome).toBe('changed');
      expect(polygonsOf('a')[0]).not.toHaveProperty('name');
      expect(polygonsOf('a')[0]).not.toHaveProperty('mtType');
    });

    it('leaves one copy where there were two', async () => {
      await run(['a'], [MT_A]);
      const [copy] = polygonsOf('a');
      segs.find(s => s.imageId === 'a')!.polygons = JSON.stringify([
        copy,
        other,
        { ...copy, id: 'second' },
      ]);
      await run(['a'], [MT_A]);
      expect(polygonsOf('a').map(p => p.id)).toEqual([copy!.id, 'other-1']);
    });

    it('from a copy reaches the same copies', async () => {
      await run(['a', 'b'], [MT_A]);
      const before = polygonsOf('b')[0]!;
      await service.propagateTracksToImages(
        'a',
        ['b'],
        [{ ...moved, key: polygonsOf('a')[0]!.copyOf as string }],
        'user'
      );
      expect(polygonsOf('b')).toEqual([{ ...before, points: moved.points }]);
    });

    // The tracker can take two microtubules for one. What it says is no reason to
    // touch a copy of another one.
    it('leaves the copy of another microtubule alone, whatever its track', async () => {
      await run(['a', 'vid']);
      for (const id of ['v0', 'v1']) {
        segs.find(x => x.imageId === id)!.polygons = JSON.stringify(
          polygonsOf(id).map(p => ({ ...p, trackId: 'joined' }))
        );
      }
      const b = (id: string) => polygonsOf(id).find(p => p.copyOf === COPY_B);
      const before = ['a', 'v0', 'v1'].map(b);
      await run(['a', 'vid'], [moved]);
      expect(['a', 'v0', 'v1'].map(b)).toEqual(before);
      expect(copiesIn('v0')).toEqual([COPY_A, COPY_B]);
    });

    describe('onto a frame where somebody else has the track of the copies', () => {
      // The tracker joined the copies with the same filament as the model found
      // it on a frame that was segmented again.
      const native = () => ({
        ...other,
        id: 'native',
        instanceId: 'mt_native',
        trackId: polygonsOf('v0')[0]!.trackId,
      });

      it('the copy there gets a track of its own', async () => {
        await run(['vid'], [MT_A]);
        const joined = native();
        segs.find(s => s.imageId === 'v1')!.polygons = JSON.stringify([joined]);
        await run(['vid'], [MT_A]);
        const [first, copy] = polygonsOf('v1');
        expect(first).toEqual(joined);
        expect(copy!.copyOf).toEqual(COPY_A);
        expect(copy!.trackId).toMatch(/^mt_[0-9a-f]{8}$/);
        expect(copy!.trackId).not.toBe(joined.trackId);
      });

      it('the same one on every frame that lacks the copy, taken or not', async () => {
        images.push(
          image('v2', { parentVideoId: 'vid', frameIndex: 2 }),
          image('v3', { parentVideoId: 'vid', frameIndex: 3 })
        );
        await run(['vid'], [MT_A]);
        const joined = native();
        const set = (id: string, polygons: unknown[]) => {
          segs.find(s => s.imageId === id)!.polygons = JSON.stringify(polygons);
        };
        set('v1', [joined]);
        set('v2', [joined]);
        set('v3', []);
        await run(['vid'], [MT_A]);
        const copies = ['v1', 'v2', 'v3'].map(
          id => polygonsOf(id).find(p => p.copyOf)!
        );
        expect(copies[0]!.trackId).toMatch(/^mt_[0-9a-f]{8}$/);
        expect(new Set(copies.map(p => p.trackId)).size).toBe(1);
        expect(copies[0]!.trackId).not.toBe(joined.trackId);
        // ... which is theirs alone, so the next one that is missing joins it.
        set('v3', []);
        await run(['vid'], [MT_A]);
        expect(polygonsOf('v3')[0]!.trackId).toBe(copies[0]!.trackId);
      });

      it('two copies that come with one track get two, the same on every frame', async () => {
        images.push(
          image('v2', { parentVideoId: 'vid', frameIndex: 2 }),
          image('v3', { parentVideoId: 'vid', frameIndex: 3 })
        );
        // The tracker joined the one on this frame with the other on that.
        await run(['vid'], [MT_A, MT_B]);
        const set = (id: string, polygons: unknown[]) => {
          segs.find(s => s.imageId === id)!.polygons = JSON.stringify(polygons);
        };
        const [a, b] = polygonsOf('v0');
        set('v0', [{ ...a, trackId: 'joined' }]);
        set('v1', [{ ...b, trackId: 'joined' }]);
        set('v2', []);
        set('v3', []);
        await run(['vid'], [MT_A, MT_B]);
        const tracks = ['v2', 'v3'].map(id => polygonsOf(id).map(p => p.trackId));
        expect(new Set(tracks[0]).size).toBe(2);
        expect(tracks[1]).toEqual(tracks[0]);
        for (const id of ['v0', 'v1']) {
          expect(new Set(polygonsOf(id).map(p => p.trackId)).size).toBe(2);
        }
      });

      it('and an instance of its own', async () => {
        await run(['vid'], [MT_A]);
        const twin = {
          ...native(),
          instanceId: polygonsOf('v0')[0]!.instanceId,
        };
        segs.find(s => s.imageId === 'v1')!.polygons = JSON.stringify([twin]);
        await run(['vid'], [MT_A]);
        expect(polygonsOf('v1')[1]!.instanceId).not.toBe(twin.instanceId);
      });
    });

    // The editor shows a segmentation only where the status says there is one.
    it('puts a status right that says there is nothing', async () => {
      await run(['a'], [MT_A]);
      images.find(i => i.id === 'a')!.segmentationStatus = 'failed';
      const before = polygonsOf('a');
      const { updatedAt } = segs.find(s => s.imageId === 'a')!;
      expect(await run(['a'], [MT_A])).toEqual([result('a')]);
      expect(statusOf('a')).toBe('segmented');
      expect(polygonsOf('a')).toEqual(before);
      // Stamped, which holds the row until the status is written.
      expect(
        segs.find(s => s.imageId === 'a')!.updatedAt.getTime()
      ).toBeGreaterThan(updatedAt.getTime());
    });

    it('but not when the copies are gone by then: those are placed anew', async () => {
      await run(['a'], [MT_A]);
      images.find(i => i.id === 'a')!.segmentationStatus = 'no_segmentation';
      beforeWrite = () => {
        segs = segs.filter(s => s.imageId !== 'a');
      };
      expect(await run(['a'], [MT_A])).toEqual([result('a')]);
      expect(copiesIn('a')).toEqual([COPY_A]);
      expect(statusOf('a')).toBe('segmented');
    });
  });

  describe('the images the microtubules come from', () => {
    const shape = [
      { x: 0, y: 0 },
      { x: 9, y: 9 },
    ];
    const back = (targetIds: string[], key: string, more: any[] = []) =>
      service.propagateTracksToImages(
        'a',
        targetIds,
        [{ ...MT_A, key, points: shape }, ...more],
        'user'
      );
    const native = (instanceId: string, x: number) => ({
      ...ORIGINAL_A,
      instanceId,
      points: [
        { x, y: 0 },
        { x: x + 1, y: 5 },
      ],
    });

    beforeEach(() => {
      // A video in which the microtubule moves (on every frame another instance),
      // and a copy of it in `a`.
      segs.push(
        seg('v0', [native('mt_v0', 1)]),
        seg('v1', [native('mt_v1', 11)]),
        seg('a', [])
      );
    });

    it.each(['mt_v0', 'mt_v1'])(
      'are never overwritten by their own copy, on any frame: %s',
      async key => {
        const before = JSON.stringify(segs);
        expect(await back(['vid'], key)).toEqual([
          result('vid', {
            outcome: 'original',
            imageIds: [],
            skippedOriginals: 1,
          }),
        ]);
        expect(JSON.stringify(segs)).toBe(before);
      }
    );

    it('are known by the instance, whatever the tracker calls them', async () => {
      for (const id of ['v0', 'v1']) {
        segs.find(s => s.imageId === id)!.polygons = JSON.stringify(
          polygonsOf(id).map(p => ({ ...p, trackId: 'track_new' }))
        );
      }
      expect((await back(['vid'], 'mt_v0'))[0]!.outcome).toBe('original');
    });

    it('are not what merely has the same track', async () => {
      expect((await back(['vid'], 'track_a'))[0]!.outcome).toBe('changed');
      expect(copiesIn('v0')).toEqual([null, 'track_a']);
      expect(polygonsOf('v0')[0]).toEqual(native('mt_v0', 1));
    });

    // A copy in between is a copy, although its own id is what is propagated.
    it('are not what is only a copy itself', async () => {
      await service.propagateTracksToImages('a', ['b'], [MT_A], 'user');
      const [copy] = polygonsOf('b');
      expect(
        (await back(['b'], copy!.instanceId as string))[0]!.outcome
      ).toBe('changed');
    });

    it('also on a frame nothing is written to', async () => {
      images.find(i => i.id === 'v1')!.width = 641;
      expect((await back(['vid'], 'mt_v1'))[0]!.outcome).toBe('original');
    });

    it('are also what says it is a copy of nothing', async () => {
      segs.find(s => s.imageId === 'v0')!.polygons = JSON.stringify([
        { ...native('mt_v0', 1), copyOf: '' },
      ]);
      expect((await back(['vid'], 'mt_v0'))[0]!.outcome).toBe('original');
    });

    it('take the others, and say that one was left alone', async () => {
      const res = await back(['vid'], 'mt_v0', [MT_B]);
      expect(res).toEqual([
        result('vid', { imageIds: ['v0', 'v1'], skippedOriginals: 1 }),
      ]);
      expect(copiesIn('v1')).toEqual([null, COPY_B]);
      expect(polygonsOf('v1')[0]).toEqual(native('mt_v1', 11));
    });
  });

  describe('an image the caller took for empty', () => {
    it('is left alone when it has been segmented since', async () => {
      segs.push(seg('a', [other]));
      expect(await run(['a', 'b'], [MT_A], ['a', 'b'])).toEqual([
        result('a', { outcome: 'segmented', imageIds: [] }),
        result('b'),
      ]);
      expect(polygonsOf('a')).toEqual([other]);
    });

    it('a video is, when one frame has been', async () => {
      segs.push(seg('v1', [other]));
      const res = await run(['vid'], [MT_A], ['VID']);
      expect(res[0]!.outcome).toBe('segmented');
      expect(segs.some(s => s.imageId === 'v0')).toBe(false);
    });

    it('a video is, when a frame nothing is written to has been', async () => {
      images.find(i => i.id === 'v1')!.width = 641;
      segs.push(seg('v1', [other]));
      const res = await run(['vid'], [MT_A], ['vid']);
      expect(res[0]!.outcome).toBe('segmented');
      expect(segs.some(s => s.imageId === 'v0')).toBe(false);
    });

    it('is written when all it holds are these copies: the request was sent twice', async () => {
      await run(['a'], [MT_A, MT_B], ['a']);
      const res = await run(['a'], [MT_A, MT_B], ['a']);
      expect(res[0]!.outcome).toBe('unchanged');
    });

    it('is left alone when it holds copies of something else', async () => {
      await run(['a'], [MT_B], ['a']);
      const res = await run(['a'], [MT_A], ['a']);
      expect(res[0]!.outcome).toBe('segmented');
      expect(copiesIn('a')).toEqual([COPY_B]);
    });

    it('is written when it holds a row without polygons', async () => {
      segs.push(seg('a', []));
      expect((await run(['a'], [MT_A], ['a']))[0]!.outcome).toBe('changed');
    });
  });

  it.each<[string, Partial<ImageRow>]>([
    ['another width', { width: 641 }],
    ['another height', { height: 481 }],
    ['swapped sides', { width: 480, height: 640 }],
    ['an unknown width', { width: null }],
    ['an unknown height', { height: null }],
  ])('leaves an image of %s alone', async (_name, over) => {
    Object.assign(images.find(i => i.id === 'a')!, over);
    expect(await run(['a', 'b'])).toEqual([
      result('a', { outcome: 'size_differs', imageIds: [], skippedFrames: 1 }),
      result('b'),
    ]);
    expect(segs.some(s => s.imageId === 'a')).toBe(false);
    expect(statusOf('a')).toBe('no_segmentation');
  });

  it('does not take two unknown sizes for the same size', async () => {
    for (const id of ['src', 'a']) {
      Object.assign(images.find(i => i.id === id)!, { width: null, height: null });
    }
    expect((await run(['a']))[0]?.outcome).toBe('size_differs');
  });

  it('a frame of another size in a video is left out and counted', async () => {
    images.find(i => i.id === 'v1')!.width = 10;
    expect(await run(['vid'])).toEqual([
      result('vid', { imageIds: ['v0'], skippedFrames: 1 }),
    ]);
  });

  describe('a segmentation that is waiting or running: its result would replace the copies', () => {
    it.each(['queued', 'processing'])('status %s', async status => {
      images.find(i => i.id === 'a')!.segmentationStatus = status;
      const res = await run(['a', 'b']);
      expect(res.map(r => r.outcome)).toEqual(['busy', 'changed']);
      expect(segs.some(s => s.imageId === 'a')).toBe(false);
      expect(statusOf('a')).toBe(status);
    });

    it('on one frame holds for the whole video', async () => {
      images.find(i => i.id === 'v1')!.segmentationStatus = 'processing';
      expect((await run(['vid']))[0]).toMatchObject({
        outcome: 'busy',
        imageIds: [],
      });
      expect(segs.some(s => s.imageId === 'v0')).toBe(false);
    });

    const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
    it.each<[string, string, Date | null, string]>([
      ['queued, though the status says nothing', 'queued', null, 'busy'],
      ['running', 'processing', minutesAgo(1), 'busy'],
      // Cancelled, it still runs at the ML service and stores its result.
      ['cancelled a minute ago while running', 'cancelled', minutesAgo(1), 'busy'],
      ['cancelled before it started', 'cancelled', null, 'changed'],
      // The row of a run the backend did not live to finish.
      ['cancelled long ago', 'cancelled', minutesAgo(16), 'changed'],
      ['failed', 'failed', minutesAgo(1), 'changed'],
    ])('a queue row that is %s', async (_name, status, startedAt, outcome) => {
      queue = [{ imageId: 'v1', status, startedAt }];
      expect((await run(['vid', 'a'])).map(r => r.outcome)).toEqual([
        outcome,
        'changed',
      ]);
    });
  });

  it.each(['{broken', '{}', '[null]', '[1]', '["x"]'])(
    'never overwrites polygons it cannot read: %s',
    async stored => {
      segs.push(seg('a', stored), seg('v0', stored));
      expect(await run(['a', 'vid', 'b'])).toEqual([
        result('a', { outcome: 'unreadable', imageIds: [], skippedFrames: 1 }),
        result('vid', { imageIds: ['v1'], skippedFrames: 1 }),
        result('b'),
      ]);
      expect(segs.find(s => s.imageId === 'a')?.polygons).toBe(stored);
      expect(segs.find(s => s.imageId === 'v0')?.polygons).toBe(stored);
    }
  );

  describe('a target written by somebody else meanwhile', () => {
    it('is read again, so nothing of theirs is lost', async () => {
      segs.push(seg('a', []));
      beforeWrite = () => {
        const row = segs.find(s => s.imageId === 'a')!;
        row.polygons = JSON.stringify([other]);
        row.updatedAt = at(5);
      };
      expect((await run(['a']))[0]?.outcome).toBe('changed');
      expect(copiesIn('a')).toEqual([null, COPY_A, COPY_B]);
    });

    it('is read again when it was segmented for the first time', async () => {
      beforeWrite = () => segs.push(seg('a', [other], 5));
      await run(['a']);
      expect(copiesIn('a')).toEqual([null, COPY_A, COPY_B]);
    });

    it('is not written when a segmentation was started on it', async () => {
      beforeWrite = () => {
        images.find(i => i.id === 'v1')!.segmentationStatus = 'queued';
      };
      expect((await run(['vid']))[0]?.outcome).toBe('busy');
      // Rolled back: v0 was written before v1 was found queued.
      expect(segs.some(s => s.imageId === 'v0')).toBe(false);
    });

    // Deleting images and a forced re-segmentation take the same rows, each in
    // its own order: waiting for one while holding another is a deadlock, and
    // Postgres ends whichever it picks.
    describe('who still has its rows', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
      });
      afterEach(() => {
        vi.useRealTimers();
      });
      let waited: number;
      const settled = async <T>(work: Promise<T>): Promise<T> => {
        waited = 0;
        let done = false;
        void work.then(
          () => (done = true),
          () => (done = true)
        );
        while (!done) {
          await new Promise(resolve => setImmediate(resolve));
          if (vi.getTimerCount() > 0) waited += 100;
          await vi.advanceTimersByTimeAsync(100);
        }
        return work;
      };

      it('all of them are taken before the first is written', async () => {
        await settled(run(['vid']));
        expect(steps).toEqual([
          'lock images v0,v1',
          'lock segmentations v0,v1',
          'write',
          'write',
        ]);
      });

      it('is waited for with nothing held, and read again', async () => {
        inUse = 2;
        beforeWrite = () => segs.push(seg('a', [other], 5));
        expect((await settled(run(['a'])))[0]?.outcome).toBe('changed');
        expect(copiesIn('a')).toEqual([null, COPY_A, COPY_B]);
        expect(waited).toBe(900);
        expect(db.$transaction).toHaveBeenCalledTimes(3);
      });

      it('nobody is waited for when only the version moved', async () => {
        segs.push(seg('a', []));
        beforeWrite = () => {
          segs.find(s => s.imageId === 'a')!.updatedAt = at(5);
        };
        expect((await settled(run(['a'])))[0]?.outcome).toBe('changed');
        expect(waited).toBe(0);
      });

      it('is a conflict in the end', async () => {
        inUse = 3;
        expect((await settled(run(['a', 'b']))).map(r => r.outcome)).toEqual([
          'conflict',
          'changed',
        ]);
        expect(segs.some(s => s.imageId === 'a')).toBe(false);
      });
    });

    it('another failure of the locking is no conflict', async () => {
      db.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('syntax error', {
          code: 'P2010',
          clientVersion: 'test',
          meta: { code: '42601' },
        })
      );
      expect((await run(['a']))[0]?.outcome).toBe('failed');
      expect(db.$transaction).toHaveBeenCalledTimes(1);
    });

    it('is a conflict when that keeps happening, and the others are written', async () => {
      segs.push(seg('a', []));
      const commit = db.$transaction.getMockImplementation()!;
      let tries = 0;
      db.$transaction.mockImplementation(async fn => {
        const row = segs.find(s => s.imageId === 'a')!;
        row.updatedAt = new Date(row.updatedAt.getTime() + 1);
        tries += 1;
        return commit(fn);
      });
      const res = await run(['a', 'b']);
      expect(res).toEqual([
        result('a', { outcome: 'conflict', imageIds: [] }),
        result('b'),
      ]);
      expect(polygonsOf('a')).toEqual([]);
      expect(tries).toBe(4);
    });

    const known = (code: string) =>
      new Prisma.PrismaClientKnownRequestError('x', {
        code,
        clientVersion: 'test',
      });
    it.each<[string, Error]>([
      [
        'a lost deadlock',
        new Prisma.PrismaClientUnknownRequestError(
          'Error: PostgresError { code: "40P01", message: "deadlock detected" }',
          { clientVersion: 'test' }
        ),
      ],
      ['a write conflict', known('P2034')],
      ['a row that is there by now', known('P2002')],
      ['an image that is gone', known('P2003')],
    ])('%s is a race: read and tried again', async (_name, error) => {
      db.$transaction.mockRejectedValueOnce(error);
      expect((await run(['a']))[0]?.outcome).toBe('changed');
      expect(db.$transaction).toHaveBeenCalledTimes(2);
    });

    it('any other error concerns that image alone', async () => {
      db.$transaction.mockRejectedValueOnce(new Error('connection lost'));
      expect(await run(['a', 'b'])).toEqual([
        result('a', { outcome: 'failed', imageIds: [] }),
        result('b'),
      ]);
      expect(db.$transaction).toHaveBeenCalledTimes(2);
    });
  });

  it('stamps a version strictly after the one it read', async () => {
    const ahead = Date.now() + 60_000;
    segs.push({ ...seg('a', []), updatedAt: new Date(ahead) });
    await run(['a']);
    expect(
      segs.find(s => s.imageId === 'a')!.updatedAt.getTime()
    ).toBeGreaterThan(ahead);
  });

  describe('refuses before anything is written', () => {
    it.each<[string, string[], () => void]>([
      ['a single frame of a video', ['a', 'v0'], () => {}],
      ['the source itself', ['a', 'src'], () => {}],
      ['the video the source is a frame of', ['a', 'vid'], () => {
        images.find(i => i.id === 'src')!.parentVideoId = 'vid';
      }],
    ])('%s', async (_name, targetIds, arrange) => {
      arrange();
      await expect(run(targetIds)).rejects.toBeInstanceOf(PropagateTargetError);
      expect(segs.map(s => s.imageId)).toEqual(['src']);
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('two microtubules with the same key', async () => {
      await expect(
        run(['a'], [MT_A, MT_B, { ...MT_B, key: 'mt_a' }])
      ).rejects.toBeInstanceOf(PropagateTargetError);
      expect(db.image.findMany).not.toHaveBeenCalled();
    });

    it('a source the user cannot reach', async () => {
      getImageById.mockResolvedValueOnce(null);
      await expect(run(['a'])).rejects.toBeInstanceOf(VideoAccessError);
      expect(getImageById).toHaveBeenCalledWith('src', 'user');
      expect(db.image.findMany).not.toHaveBeenCalled();
    });

    it.each([
      ['one point', [{ x: 1, y: 1 }]],
      ['a coordinate that is not finite', [{ x: 1, y: 1 }, { x: NaN, y: 2 }]],
    ])('a polyline of %s, also behind a good one', async (_name, points) => {
      await expect(run(['a'], [MT_A, { ...MT_B, points }])).rejects.toThrow(
        /at least 2/
      );
      expect(db.image.findMany).not.toHaveBeenCalled();
    });
  });

  // Deleted since it was listed, most likely.
  // A long video takes seconds, and a target can wait behind a save.
  it('nothing more is written once the share has ended', async () => {
    const commit = db.$transaction.getMockImplementation()!;
    db.$transaction.mockImplementation(async fn => {
      const done = await commit(fn);
      getImageById.mockResolvedValue(null);
      return done;
    });
    const res = await run(['a', 'vid', 'b']);
    expect(res.map(r => r.outcome)).toEqual(['changed', 'missing', 'missing']);
    expect(segs.map(s => s.imageId).sort()).toEqual(['a', 'src']);
  });

  it('a target that is not in the project concerns nobody else', async () => {
    images.push(image('x', { projectId: 'p2' }));
    expect(await run(['nope', 'a', 'x', 'b'])).toEqual([
      result('nope', { outcome: 'missing', imageIds: [] }),
      result('a'),
      result('x', { outcome: 'missing', imageIds: [] }),
      result('b'),
    ]);
    expect(segs.some(s => s.imageId === 'x')).toBe(false);
    expect(statusOf('x')).toBe('no_segmentation');
  });

  it.each(['a', 'vid'])(
    'a target that is gone by the time it is read: %s',
    async id => {
      const read = db.image.findMany.getMockImplementation()!;
      let reads = 0;
      db.image.findMany.mockImplementation(async query => {
        reads += 1;
        return reads === 1 ? read(query) : [];
      });
      expect(await run([id])).toEqual([
        result(id, { outcome: 'missing', imageIds: [] }),
      ]);
    }
  );

  it('names a target once however often it was sent', async () => {
    expect(await run(['a', 'A', 'a'])).toHaveLength(1);
    expect(polygonsOf('a')).toHaveLength(2);
  });
});

// Survives the untrusted path (a save sends the polygons back): losing it would
// make the next propagate add a second copy instead of changing this one.
describe('copyOf on the save path', () => {
  const through = (copyOf: unknown) =>
    (
      PolygonValidator.parsePolygonData(
        JSON.stringify([{ ...other, copyOf }])
      ).polygons[0] as unknown as Record<string, unknown>
    ).copyOf;

  it('is kept', () => {
    expect(through(COPY_A)).toEqual(COPY_A);
  });

  it.each([[undefined], [null], [''], [7], [[]], [['mt_a']], [{}]])(
    'is dropped when it is no id: %j',
    value => {
      expect(through(value)).toBeUndefined();
    }
  );
});

// The exports number the microtubules of a picture in list order.
it('a propagate forward puts the polyline in the place of the one it replaces', () => {
  const stored = [
    { ...other },
    { ...other, id: 'x', trackId: 't2' },
    { ...other, id: 'again' },
  ];
  const ids = (trackId: string) =>
    (
      upsertTrackPolyline(
        stored,
        trackId,
        { points: MT_B.points },
        () => 'new'
      ) as Array<Record<string, unknown>>
    ).map(p => p.id);
  expect(ids('track_other')).toEqual(['new', 'x']);
  expect(ids('t2')).toEqual(['other-1', 'new', 'again']);
  expect(ids('t3')).toEqual(['other-1', 'x', 'again', 'new']);
});
