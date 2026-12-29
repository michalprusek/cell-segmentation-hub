/**
 * Which `/segment` requests carry `frame_shifts`, and what happens when the
 * ML does not say it applied them.
 *
 * A drift-corrected or registered video frame is stored with a zero-filled
 * border the microtubule model would trace; the shifts let the ML hide it.
 * Only the microtubule model accepts the field (the route answers 400 for any
 * other), and only a shifted frame sends it. An ML older than the field drops
 * it without an error, so the answer's missing echo is logged.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { SegmentationService } from '../segmentationService';
import { ImageService } from '../imageService';
import { PrismaClient } from '@prisma/client';
import axios from 'axios';
import { getStorageProvider } from '../../storage/index';
import { logger } from '../../utils/logger';
import { frameShiftsFor } from '../video/frameShifts';

vi.mock('axios');
vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn(),
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
}));
vi.mock('../imageService');
vi.mock('../previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));
vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../utils/config', () => ({
  config: {
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    NODE_ENV: 'test',
    JWT_SECRET: 'test-secret',
    JWT_REFRESH_SECRET: 'test-refresh-secret',
    DATABASE_URL: 'file:./test.db',
    STORAGE_TYPE: 'local',
    STORAGE_LOCAL_PATH: '/tmp/test-storage',
    UPLOAD_DIR: '/uploads',
  },
}));
vi.mock('../../storage/index', () => ({ getStorageProvider: vi.fn() }));
// The sidecar reading is frameShifts.test.ts's; here only what it answers.
vi.mock('../video/frameShifts', async importOriginal => ({
  ...(await importOriginal<typeof import('../video/frameShifts')>()),
  frameShiftsFor: vi.fn(),
}));

const CHANNELS = [{ name: 'IRM', type: 'irm' }];
const FRAME = {
  id: 'frame-80',
  name: 'film.nd2 (frame 80)',
  projectId: 'project-id',
  parentVideoId: 'container-1',
  frameIndex: 80,
  originalPath: 'projects/p/images/container-1/frames/0080/IRM.png',
  width: 1440,
  height: 1452,
  mimeType: 'image/png',
  pixelSizeUm: null as number | null,
};

describe('SegmentationService — frame_shifts on /segment', () => {
  let service: SegmentationService;
  let post: Mock;
  let image: typeof FRAME;
  let projectType: string;
  let channels: unknown[];
  let getBuffer: Mock;

  /** The value of one multipart field, or null when it was not sent. */
  const field = (name: string): string | null => {
    const body = (post.mock.calls[0]?.[1] as Buffer).toString();
    const m = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`).exec(
      body
    );
    return m ? m[1]! : null;
  };

  const answer = (extra: Record<string, unknown> = {}): void => {
    post.mockResolvedValue({
      status: 200,
      data: {
        success: true,
        polygons: [],
        polylines: [],
        model_used: 'microtubule',
        threshold_used: 0.995,
        processing_time: 1,
        image_size: { width: 1440, height: 1452 },
        ...extra,
      },
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    image = { ...FRAME };
    projectType = 'microtubules';
    channels = CHANNELS;
    getBuffer = vi.fn(() => Promise.resolve(Buffer.from('image')));
    const prisma = {
      segmentation: {
        upsert: vi.fn().mockResolvedValue({ id: 'seg-1' }),
        findUnique: vi.fn().mockResolvedValue(null),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      image: {
        findUnique: vi.fn(() => Promise.resolve({ channels })),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
      },
      project: {
        findUnique: vi.fn(() =>
          Promise.resolve({ type: projectType, pixelSizeUm: null })
        ),
      },
    } as unknown as PrismaClient;
    const imageService = {
      getImageById: vi.fn(() => Promise.resolve(image)),
      updateSegmentationStatus: vi.fn().mockResolvedValue(undefined),
    } as unknown as ImageService;

    post = vi.fn();
    answer();
    (axios.create as Mock).mockReturnValue({
      post,
      get: vi.fn(),
      interceptors: {
        request: { use: vi.fn() },
        response: { use: vi.fn() },
      },
    });
    (getStorageProvider as Mock).mockReturnValue({
      getBuffer,
      getFileUrl: vi.fn(),
      saveFile: vi.fn(),
      deleteFile: vi.fn(),
    });
    service = new SegmentationService(prisma, imageService);
  });

  const run = (model: string): Promise<unknown> =>
    service
      .requestSegmentation({
        imageId: image.id,
        model: model as never,
        userId: 'user-1',
        detectHoles: true,
      })
      // Persisting the result is not what is under test here.
      .catch(error => error);

  it("sends a shifted MT frame's steps, read for the file it sends", async () => {
    vi.mocked(frameShiftsFor).mockResolvedValue([
      [3, -2],
      [-6, -5],
    ]);
    answer({
      frame_shifts_applied: [
        [3, -2],
        [-6, -5],
      ],
    });
    await run('microtubule');
    expect(field('frame_shifts')).toBe('[[3,-2],[-6,-5]]');
    expect(frameShiftsFor).toHaveBeenCalledWith(FRAME.originalPath, CHANNELS);
    // The ML said it applied them: nothing to warn about.
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('did not apply frame_shifts'),
      expect.anything(),
      expect.anything()
    );
  });

  it('segments a gap of a sparse channel on the picture that stands in for it', async () => {
    channels = [{ name: 'IRM', type: 'irm', sparseFill: { '80': 78 } }];
    vi.mocked(frameShiftsFor).mockResolvedValue(null);
    await run('microtubule');
    const shown = 'projects/p/images/container-1/frames/0078/IRM.png';
    expect(getBuffer).toHaveBeenCalledWith(shown);
    // With the steps of the frame the picture is from.
    expect(frameShiftsFor).toHaveBeenCalledWith(shown, channels);
  });

  it('sends no field for an unshifted frame', async () => {
    vi.mocked(frameShiftsFor).mockResolvedValue(null);
    await run('microtubule');
    expect(field('frame_shifts')).toBeNull();
  });

  it('sends no field for a still image or another model', async () => {
    image.parentVideoId = null as unknown as string;
    await run('microtubule');
    expect(field('frame_shifts')).toBeNull();
    expect(frameShiftsFor).not.toHaveBeenCalled();

    post.mockClear();
    image = { ...FRAME };
    projectType = 'spheroid';
    await run('hrnet');
    expect(field('frame_shifts')).toBeNull();
    expect(frameShiftsFor).not.toHaveBeenCalled();
  });

  it('warns when the ML answers a shifted frame without applying them', async () => {
    vi.mocked(frameShiftsFor).mockResolvedValue([[-6, -5]]);
    answer(); // an ML older than the field drops it without an error
    await run('microtubule');
    expect(field('frame_shifts')).toBe('[[-6,-5]]');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('ML /segment did not apply frame_shifts'),
      'FrameShifts',
      expect.objectContaining({ imageId: FRAME.id, frameShifts: [[-6, -5]] })
    );
  });
});
