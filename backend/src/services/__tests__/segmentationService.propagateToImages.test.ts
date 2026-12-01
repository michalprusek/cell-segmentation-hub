/**
 * `propagateTracksToImages`: microtubules stamped into other images of the
 * project. Run against an in-memory database with the pieces that decide the
 * outcome (the projectId filter, compare-and-set on `updatedAt`, the unique
 * `imageId`, the status gate, rollback of a failed transaction).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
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
  keys: ['mt_a', 'track_a'],
  name: 'alpha',
  mtType: 'label-1',
  points: [
    { x: 10, y: 40 },
    { x: 25.5, y: 31.25 },
    { x: 48, y: 36 },
  ],
};
const MT_B = {
  keys: ['mt_b'],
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
const COPY_A = ['mt_a', 'track_a'];
const COPY_B = ['mt_b'];

const select = (row: ImageRow) => {
  const s = segs.find(x => x.imageId === row.id);
  return { ...row, segmentation: s ? { ...s } : null };
};

function database() {
  const tx = {
    segmentation: {
      findFirst: vi.fn(
        async ({ where }) =>
          segs.find(
            s =>
              s.imageId === where.imageId &&
              s.updatedAt.getTime() === where.updatedAt?.getTime()
          ) ?? null
      ),
      updateMany: vi.fn(async ({ where, data }) => {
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
        const row = images.find(
          i =>
            i.id === where.id &&
            !where.segmentationStatus.notIn.includes(i.segmentationStatus)
        );
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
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

    it('finds it by any one of the ids the microtubule had', async () => {
      await run(['a'], [MT_A]);
      // From another frame of the video: another instance, the same track.
      await run(['a'], [{ ...moved, keys: ['mt_frame2', 'track_a'] }]);
      // After a tracker pass: another track, the same instance.
      await run(['a'], [{ ...moved, keys: ['mt_a', 'track_new'] }]);
      expect(copiesIn('a')).toEqual([
        ['mt_a', 'track_a', 'mt_frame2', 'track_new'],
      ]);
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
      const keysOfCopyInA = polygonsOf('a')[0]!.copyOf as string[];
      const before = polygonsOf('b')[0]!;
      images.find(i => i.id === 'a')!.segmentationStatus = 'segmented';
      await service.propagateTracksToImages(
        'a',
        ['b'],
        [{ ...moved, keys: keysOfCopyInA }],
        'user'
      );
      expect(polygonsOf('b')).toEqual([
        { ...before, points: moved.points },
      ]);
    });

    // A source in a video gets a new track with every tracker pass.
    it('never forgets the first of the ids it goes by, nor the latest', async () => {
      for (let n = 0; n < 100; n++) {
        await run(['a'], [{ ...MT_A, keys: ['mt_a', `track_${n}`] }]);
      }
      const [copy] = polygonsOf('a');
      expect(polygonsOf('a')).toHaveLength(1);
      expect(copy!.copyOf).toHaveLength(60);
      expect(copy!.copyOf).toEqual(
        expect.arrayContaining(['mt_a', 'track_0', 'track_99'])
      );
      // And settles: the same once more changes nothing.
      const res = await run(['a'], [{ ...MT_A, keys: ['mt_a', 'track_99'] }]);
      expect(res[0]!.outcome).toBe('unchanged');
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

      it('two copies that come with one track get two', async () => {
        // The tracker joined the one on this frame with the other on that.
        await run(['vid'], [MT_A, MT_B]);
        const track = polygonsOf('v0')[0]!.trackId;
        segs.find(s => s.imageId === 'v0')!.polygons = JSON.stringify(
          polygonsOf('v0').map(p => ({ ...p, trackId: track }))
        );
        segs.find(s => s.imageId === 'v1')!.polygons = '[]';
        await run(['vid'], [MT_A, MT_B]);
        const tracks = polygonsOf('v1').map(p => p.trackId);
        expect(new Set(tracks).size).toBe(2);
        expect(tracks).toContain(track);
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
      const before = JSON.stringify(segs);
      expect(await run(['a'], [MT_A])).toEqual([result('a')]);
      expect(statusOf('a')).toBe('segmented');
      expect(JSON.stringify(segs)).toBe(before);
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
    const back = (targetIds: string[], keys: string[], more: any[] = []) =>
      service.propagateTracksToImages(
        'a',
        targetIds,
        [{ ...MT_A, keys, points: [{ x: 0, y: 0 }, { x: 9, y: 9 }] }, ...more],
        'user'
      );

    beforeEach(() => {
      // A video in which the microtubule moves, and a copy of it in `a`.
      segs.push(
        seg('v0', [{ ...ORIGINAL_A, instanceId: 'mt_v0' }]),
        seg('v1', [
          { ...ORIGINAL_A, instanceId: 'mt_v1', points: [{ x: 11, y: 0 }, { x: 12, y: 5 }] },
        ]),
        seg('a', [])
      );
    });

    it('are never overwritten by their own copy, on any frame', async () => {
      const before = JSON.stringify(segs);
      expect(await back(['vid'], ['mt_v0', 'track_a', 'mt_copy'])).toEqual([
        result('vid', { outcome: 'original', imageIds: [], skippedOriginals: 1 }),
      ]);
      expect(JSON.stringify(segs)).toBe(before);
    });

    it('also after a tracker pass, when only one frame is still known by its id', async () => {
      for (const id of ['v0', 'v1']) {
        segs.find(s => s.imageId === id)!.polygons = JSON.stringify(
          polygonsOf(id).map(p => ({ ...p, trackId: 'track_new' }))
        );
      }
      const before = JSON.stringify(segs);
      const res = await back(['vid'], ['mt_v0', 'track_a']);
      expect(res[0]!.outcome).toBe('original');
      expect(JSON.stringify(segs)).toBe(before);
    });

    it('are known by the track alone', async () => {
      const before = JSON.stringify(segs);
      const res = await back(['vid'], ['mt_gone', 'track_a']);
      expect(res[0]!.outcome).toBe('original');
      expect(JSON.stringify(segs)).toBe(before);
    });

    it('are known by one frame, whichever it is', async () => {
      segs.find(s => s.imageId === 'v0')!.polygons = JSON.stringify([other]);
      const before = JSON.stringify(segs);
      const res = await back(['vid'], ['mt_v1']);
      expect(res[0]!.outcome).toBe('original');
      expect(JSON.stringify(segs)).toBe(before);
    });

    // A copy in between is a copy, although what is propagated goes by its id.
    it('are not what is only a copy itself: that follows', async () => {
      await service.propagateTracksToImages('a', ['b'], [MT_A], 'user');
      const copyInB = polygonsOf('b')[0]!;
      const shape = [{ x: 0, y: 0 }, { x: 9, y: 9 }];
      await service.propagateTracksToImages(
        'a',
        ['b'],
        [
          {
            ...MT_A,
            keys: ['mt_a', 'track_a', copyInB.instanceId as string, 'mt_next'],
            points: shape,
          },
        ],
        'user'
      );
      expect(polygonsOf('b')).toMatchObject([
        { id: copyInB.id, instanceId: copyInB.instanceId, points: shape },
      ]);
    });

    it('take the others, and say that one was left alone', async () => {
      const res = await back(['vid'], ['mt_v0', 'track_a'], [MT_B]);
      expect(res).toEqual([
        result('vid', { imageIds: ['v0', 'v1'], skippedOriginals: 1 }),
      ]);
      expect(copiesIn('v1')).toEqual([null, COPY_B]);
      expect(polygonsOf('v1')[0]!.points).toEqual([
        { x: 11, y: 0 },
        { x: 12, y: 5 },
      ]);
    });
  });

  // On every frame of a video a microtubule is another instance; the track that
  // joins them is a new one after each tracker pass.
  describe('from a video', () => {
    const native = (instanceId: string, trackId: string, x = 0) => ({
      ...ORIGINAL_A,
      instanceId,
      trackId,
      points: [
        { x, y: 0 },
        { x: x + 5, y: 5 },
      ],
    });
    const frames = (trackId: string) => {
      segs = segs.filter(s => !['v0', 'v1'].includes(s.imageId));
      segs.push(
        seg('v0', [native('mt_v0', trackId), { ...other, trackId: 'track_2' }]),
        seg('v1', [native('mt_v1', trackId, 11)])
      );
    };
    const from = (frame: string, targets: string[], keys: string[]) =>
      service.propagateTracksToImages(
        frame,
        targets,
        [{ keys, points: MT_A.points }],
        'user'
      );

    it('a copy made from one frame is found from another, after a tracker pass', async () => {
      frames('track_1');
      await from('v0', ['a'], ['mt_v0', 'track_1']);
      const [copy] = polygonsOf('a');
      frames('track_2nd_pass');
      await from('v1', ['a'], ['mt_v1', 'track_2nd_pass']);
      expect(polygonsOf('a')).toHaveLength(1);
      expect(polygonsOf('a')[0]).toMatchObject({
        id: copy!.id,
        copyOf: ['mt_v0', 'track_1', 'mt_v1', 'track_2nd_pass'],
      });
    });

    // Nothing the two were sent with is the same, and the video is not at hand
    // when one is propagated to the other.
    it('copies made from different frames are of one family all the same', async () => {
      frames('track_1');
      await from('v0', ['a'], ['mt_v0', 'track_1']);
      frames('track_2nd_pass');
      await from('v1', ['b'], ['mt_v1', 'track_2nd_pass']);
      const copy = polygonsOf('a')[0]!;
      await service.propagateTracksToImages(
        'b',
        ['a'],
        [{ keys: polygonsOf('b')[0]!.copyOf as string[], points: MT_B.points }],
        'user'
      );
      expect(polygonsOf('a')).toMatchObject([
        { id: copy.id, points: MT_B.points },
      ]);
    });

    it('the name it has on the first frame is kept, whatever order they are stored in', async () => {
      frames('track_1');
      images.reverse();
      await from('v1', ['a'], ['mt_v1', 'track_1']);
      expect(copiesIn('a')).toEqual([['mt_v1', 'track_1', 'mt_v0']]);
    });

    // Two of them on one track: the names there could be either's.
    it('two microtubules the tracker has joined stay apart', async () => {
      segs.push(
        seg('v0', [native('mt_x', 'twice'), native('mt_y', 'twice', 50)]),
        seg('v1', [native('mt_z', 'twice', 99)])
      );
      const both = (dx: number) =>
        service.propagateTracksToImages(
          'v0',
          ['a'],
          ['mt_x', 'mt_y'].map((key, i) => ({
            keys: [key],
            points: [
              { x: dx + 100 * i, y: 0 },
              { x: dx + 100 * i + 5, y: 5 },
            ],
          })),
          'user'
        );
      await both(0);
      await both(1);
      expect(copiesIn('a')).toEqual([['mt_x'], ['mt_y']]);
      expect(
        polygonsOf('a').map(p => (p.points as Array<{ x: number }>)[0]!.x)
      ).toEqual([1, 101]);
    });

    it('a name that another of them was sent with is that one’s', async () => {
      segs.push(
        seg('v0', [native('mt_x', 'track_x')]),
        seg('v1', [native('mt_y', 'track_x', 9)])
      );
      await service.propagateTracksToImages(
        'v0',
        ['a'],
        [
          { keys: ['track_x'], points: MT_A.points },
          { keys: ['mt_y'], points: MT_B.points },
        ],
        'user'
      );
      expect(copiesIn('a')).toEqual([['track_x'], ['mt_y']]);
    });

    it('another microtubule of the video is not taken for it', async () => {
      frames('track_1');
      await from('v0', ['a'], ['mt_v0', 'track_1']);
      await from('v0', ['a'], ['mt_other', 'track_2']);
      expect(copiesIn('a')).toEqual([
        ['mt_v0', 'track_1'],
        ['mt_other', 'track_2'],
      ]);
    });

    it('reads no other frames for a picture, or for a video of one frame', async () => {
      await run(['a']);
      // The targets, then what `a` holds.
      expect(db.image.findMany).toHaveBeenCalledTimes(2);
      segs.push(seg('o0', [native('mt_o', 'track_o')]));
      await from('o0', ['a'], ['mt_o', 'track_o']);
      expect(copiesIn('a')[2]).toEqual(['mt_o', 'track_o']);
    });

    it('frames that cannot be read, or hold nothing, are no hindrance', async () => {
      frames('track_1');
      segs.find(s => s.imageId === 'v1')!.polygons = '{broken';
      expect((await from('v0', ['a'], ['mt_v0', 'track_1']))[0]!.outcome).toBe(
        'changed'
      );
      segs = segs.filter(s => s.imageId !== 'v1');
      expect((await from('v0', ['b'], ['mt_v0', 'track_1']))[0]!.outcome).toBe(
        'changed'
      );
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

    it('is written when all it holds are these copies: the request was sent twice', async () => {
      await run(['a'], [MT_A, MT_B], ['a']);
      const res = await run(['a'], [MT_A, MT_B], ['a']);
      expect(res[0]!.outcome).toBe('unchanged');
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

    it.each([
      ['one key', ['mt_a']],
      ['one of several', ['mt_z', 'track_a']],
    ])('two microtubules known by the same id: %s', async (_name, keys) => {
      await expect(
        run(['a'], [MT_A, MT_B, { ...MT_B, keys }])
      ).rejects.toBeInstanceOf(PropagateTargetError);
      expect(db.image.findMany).not.toHaveBeenCalled();
    });

    it('a microtubule that names one id twice is no such case', async () => {
      const res = await run(['a'], [{ ...MT_A, keys: ['mt_a', 'mt_a'] }]);
      expect(res[0]!.outcome).toBe('changed');
      expect(copiesIn('a')).toEqual([['mt_a']]);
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

  it.each([[undefined], [null], ['mt_a'], [[]], [[1, null]], [{}]])(
    'is dropped when it is no list of ids: %j',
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
