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
  trackPolylineMatches,
  upsertTrackPolyline,
} from '../segmentationService';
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
  trackId: 'track_a',
  instanceId: 'mt_a',
  name: 'alpha',
  mtType: 'label-1',
  geometry: 'polyline' as const,
  points: [
    { x: 10, y: 40 },
    { x: 25.5, y: 31.25 },
    { x: 48, y: 36 },
  ],
};
const MT_B = {
  trackId: 'mt_b0b0b0b0',
  geometry: 'polyline' as const,
  points: [
    { x: 301, y: 7 },
    { x: 333, y: 99.5 },
  ],
};
const other = {
  id: 'other-1',
  trackId: 'track_other',
  type: 'external',
  geometry: 'polyline',
  points: [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ],
};

const select = (row: ImageRow) => {
  const s = segs.find(x => x.imageId === row.id);
  return { ...row, segmentation: s ? { ...s } : null };
};

function database() {
  const tx = {
    segmentation: {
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
        const imageId = data.image.connect.id;
        if (segs.some(s => s.imageId === imageId)) {
          throw new Prisma.PrismaClientKnownRequestError('unique', {
            code: 'P2002',
            clientVersion: 'test',
          });
        }
        const { image: _image, ...rest } = data;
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

  const run = (targetIds: string[], polylines: any[] = [MT_A, MT_B]) =>
    service.propagateTracksToImages('src', targetIds, polylines, 'user');

  beforeEach(() => {
    vi.clearAllMocks();
    beforeWrite = null;
    images = [
      image('src', { segmentationStatus: 'segmented' }),
      image('a'),
      image('b'),
      image('vid', { isVideoContainer: true }),
      image('v0', { parentVideoId: 'vid', frameIndex: 0 }),
      image('v1', { parentVideoId: 'vid', frameIndex: 1 }),
    ];
    segs = [seg('src', [other])];
    db = database();
    getImageById = vi.fn(async (id: string) =>
      images.find(i => i.id === id) ?? null
    );
    service = new SegmentationService(
      db as unknown as PrismaClient,
      { getImageById } as unknown as ImageService
    );
  });

  it('gives an image without a segmentation one that holds the microtubules', async () => {
    const res = await run(['a']);

    expect(res).toEqual([
      {
        targetId: 'a',
        outcome: 'changed',
        changedImageIds: ['a'],
        skippedFrames: 0,
      },
    ]);
    const [a, b] = polygonsOf('a');
    expect(a).toMatchObject({
      trackId: 'track_a',
      instanceId: 'mt_a',
      name: 'alpha',
      mtType: 'label-1',
      type: 'external',
      geometry: 'polyline',
      points: MT_A.points,
    });
    expect(b).toMatchObject({ trackId: 'mt_b0b0b0b0', points: MT_B.points });
    expect(b).not.toHaveProperty('mtType');
    expect(a.id).not.toBe(b.id);
    expect(segs.find(s => s.imageId === 'a')).toMatchObject({
      model: 'manual',
      imageWidth: 640,
      imageHeight: 480,
    });
    // The editor loads a segmentation only where the status says there is one.
    expect(statusOf('a')).toBe('segmented');
    expect(previewService.notifyChanged).toHaveBeenCalledWith(['a']);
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
    const res = await run(['vid']);

    expect(res[0]).toEqual({
      targetId: 'vid',
      outcome: 'changed',
      changedImageIds: ['v0', 'v1'],
      skippedFrames: 0,
    });
    expect(polygonsOf('v0').map(p => p.trackId)).toEqual([
      'track_a',
      'mt_b0b0b0b0',
    ]);
    expect(polygonsOf('v1').map(p => p.trackId)).toEqual([
      'track_other',
      'track_a',
      'mt_b0b0b0b0',
    ]);
    expect([statusOf('v0'), statusOf('v1')]).toEqual([
      'segmented',
      'segmented',
    ]);
    expect(previewService.notifyContainerChanged).toHaveBeenCalledWith('vid');
    expect(previewService.notifyChanged).not.toHaveBeenCalled();
  });

  it('adds to what an image holds and overwrites only the same track', async () => {
    segs.push(
      seg('a', [
        other,
        { ...other, id: 'old-copy', trackId: 'track_a', mtType: 'label-9' },
      ])
    );
    await run(['a']);
    const polygons = polygonsOf('a');
    expect(polygons).toHaveLength(3);
    expect(polygons[0]).toEqual(other);
    const copies = polygons.filter(p => p.trackId === 'track_a');
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({
      points: MT_A.points,
      mtType: 'label-1',
    });
  });

  it('writes nothing when the image already holds exactly these microtubules', async () => {
    await run(['a']);
    const before = JSON.stringify(segs);
    vi.mocked(previewService.notifyChanged).mockClear();
    db.$transaction.mockClear();

    const res = await run(['a']);

    expect(res[0]).toMatchObject({ outcome: 'unchanged', changedImageIds: [] });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(JSON.stringify(segs)).toBe(before);
    expect(previewService.notifyChanged).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<ImageRow>]>([
    ['another width', { width: 641 }],
    ['another height', { height: 481 }],
    ['swapped sides', { width: 480, height: 640 }],
    ['an unknown width', { width: null }],
    ['an unknown height', { height: null }],
  ])('leaves an image of %s alone', async (_name, over) => {
    Object.assign(images.find(i => i.id === 'a')!, over);
    const res = await run(['a', 'b']);
    expect(res.map(r => r.outcome)).toEqual(['size_differs', 'changed']);
    expect(segs.some(s => s.imageId === 'a')).toBe(false);
    expect(statusOf('a')).toBe('no_segmentation');
  });

  it('does not take two unknown sizes for the same size', async () => {
    for (const id of ['src', 'a']) {
      Object.assign(images.find(i => i.id === id)!, {
        width: null,
        height: null,
      });
    }
    expect((await run(['a']))[0]?.outcome).toBe('size_differs');
  });

  it.each(['queued', 'processing'])(
    'leaves an image that is %s alone: the result would replace the copies',
    async status => {
      images.find(i => i.id === 'a')!.segmentationStatus = status;
      const res = await run(['a', 'b']);
      expect(res.map(r => r.outcome)).toEqual(['busy', 'changed']);
      expect(segs.some(s => s.imageId === 'a')).toBe(false);
      expect(statusOf('a')).toBe(status);
    }
  );

  it('leaves a whole video alone while one of its frames is being segmented', async () => {
    images.find(i => i.id === 'v1')!.segmentationStatus = 'processing';
    expect((await run(['vid']))[0]).toMatchObject({
      outcome: 'busy',
      changedImageIds: [],
    });
    expect(segs.some(s => s.imageId === 'v0')).toBe(false);
  });

  it('never overwrites polygons it cannot read', async () => {
    segs.push(seg('a', '{broken'), seg('v0', '{broken'));
    const res = await run(['a', 'vid']);
    expect(res).toEqual([
      {
        targetId: 'a',
        outcome: 'unreadable',
        changedImageIds: [],
        skippedFrames: 1,
      },
      {
        targetId: 'vid',
        outcome: 'changed',
        changedImageIds: ['v1'],
        skippedFrames: 1,
      },
    ]);
    expect(segs.find(s => s.imageId === 'a')?.polygons).toBe('{broken');
    expect(segs.find(s => s.imageId === 'v0')?.polygons).toBe('{broken');
  });

  describe('a target written by somebody else meanwhile', () => {
    it('is read again, so nothing of theirs is lost', async () => {
      segs.push(seg('a', []));
      beforeWrite = () => {
        const row = segs.find(s => s.imageId === 'a')!;
        row.polygons = JSON.stringify([other]);
        row.updatedAt = at(5);
      };
      const res = await run(['a']);
      expect(res[0]?.outcome).toBe('changed');
      expect(polygonsOf('a').map(p => p.trackId)).toEqual([
        'track_other',
        'track_a',
        'mt_b0b0b0b0',
      ]);
    });

    it('is read again when it was segmented for the first time', async () => {
      beforeWrite = () => segs.push(seg('a', [other], 5));
      await run(['a']);
      expect(polygonsOf('a').map(p => p.trackId)).toEqual([
        'track_other',
        'track_a',
        'mt_b0b0b0b0',
      ]);
    });

    it('is not written when a segmentation was started on it', async () => {
      beforeWrite = () => {
        images.find(i => i.id === 'v1')!.segmentationStatus = 'queued';
      };
      const res = await run(['vid']);
      expect(res[0]?.outcome).toBe('busy');
      // Rolled back: v0 was written before v1 was found queued.
      expect(segs.some(s => s.imageId === 'v0')).toBe(false);
    });

    it('is a conflict when that keeps happening, and the others are written', async () => {
      segs.push(seg('a', []));
      const commit = db.$transaction.getMockImplementation()!;
      db.$transaction.mockImplementation(async fn => {
        const row = segs.find(s => s.imageId === 'a')!;
        row.updatedAt = new Date(row.updatedAt.getTime() + 1);
        return commit(fn);
      });
      const res = await run(['a', 'b']);
      expect(res.map(r => [r.targetId, r.outcome])).toEqual([
        ['a', 'conflict'],
        ['b', 'changed'],
      ]);
      expect(polygonsOf('a')).toEqual([]);
    });

    it('a lost deadlock is a race too, anything else is an error', async () => {
      db.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientUnknownRequestError(
          'Error: PostgresError { code: "40P01", message: "deadlock detected" }',
          { clientVersion: 'test' }
        )
      );
      expect((await run(['a']))[0]?.outcome).toBe('changed');

      db.$transaction.mockRejectedValueOnce(new Error('connection lost'));
      await expect(run(['b'])).rejects.toThrow('connection lost');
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
      ['an image of another project', ['a', 'x'], () => {
        images.push(image('x', { projectId: 'p2' }));
      }],
      ['an image that does not exist', ['a', 'nope'], () => {}],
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
      await expect(
        run(['a'], [MT_A, { ...MT_B, points }])
      ).rejects.toThrow(/at least 2/);
      expect(db.image.findMany).not.toHaveBeenCalled();
    });
  });

  it('names a target once however often it was sent', async () => {
    const res = await run(['a', 'A', 'a']);
    expect(res).toHaveLength(1);
    expect(polygonsOf('a')).toHaveLength(2);
  });
});

describe('the place of a propagated copy', () => {
  // The exports number the microtubules of a picture in list order.
  const list = (...tracks: string[]) =>
    tracks.map(trackId => ({ ...other, id: `id-${trackId}`, trackId }));
  const after = (stored: unknown[]) =>
    (
      upsertTrackPolyline(stored, 'track_a', MT_A, () => 'copy') as Array<
        Record<string, unknown>
      >
    ).map(p => [p.id, p.trackId]);

  it('is that of the one it replaces', () => {
    expect(after(list('t1', 'track_a', 't3'))).toEqual([
      ['id-t1', 't1'],
      ['copy', 'track_a'],
      ['id-t3', 't3'],
    ]);
    expect(after(list('track_a', 't2'))[0]).toEqual(['copy', 'track_a']);
  });

  it('is that of the FIRST one where the track was held twice', () => {
    expect(after(list('t1', 'track_a', 't3', 'track_a', 't5'))).toEqual([
      ['id-t1', 't1'],
      ['copy', 'track_a'],
      ['id-t3', 't3'],
      ['id-t5', 't5'],
    ]);
  });

  it('is the end where the track is new', () => {
    expect(after(list('t1', 't2')).at(-1)).toEqual(['copy', 'track_a']);
  });
});

describe('the type label of a propagated copy', () => {
  const typed = { ...other, mtType: 'label-9' };
  const bare = { ...MT_B, trackId: 'track_other', points: other.points };

  it('is the one sent, else the one the frame already has', () => {
    const copy = (polyline: any) =>
      (upsertTrackPolyline([typed], 'track_other', polyline, () => 'n').at(
        -1
      ) as any).mtType;
    expect(copy({ ...bare, mtType: 'label-1' })).toBe('label-1');
    expect(copy(bare)).toBe('label-9');
    expect(copy({ ...bare, mtType: null })).toBe('label-9');
    expect(copy({ ...bare, mtType: '' })).toBe('label-9');
  });

  it('is compared only when one is sent', () => {
    const matches = (polyline: any) =>
      trackPolylineMatches([typed], 'track_other', polyline);
    expect(matches(bare)).toBe(true);
    expect(matches({ ...bare, mtType: null })).toBe(true);
    expect(matches({ ...bare, mtType: 'label-9' })).toBe(true);
    expect(matches({ ...bare, mtType: 'label-1' })).toBe(false);
  });
});
