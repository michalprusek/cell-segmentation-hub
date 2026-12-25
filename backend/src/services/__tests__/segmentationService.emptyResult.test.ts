/**
 * When a segmentation result counts as empty.
 *
 * A polyline model (microtubule, sperm) answers under `polylines` with
 * `polygons: []`. Counting `polygons` alone logged "Segmentation returned 0
 * polygons" on every microtubule frame (76 times for one film, 2026-12-18)
 * although the database had every polyline, and flagged each healthy result
 * with a "No polygons detected" error. Empty means neither.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { SegmentationService } from '../segmentationService';
import { ImageService } from '../imageService';
import { PrismaClient } from '@prisma/client';
import axios from 'axios';
import { getStorageProvider } from '../../storage/index';
import { logger } from '../../utils/logger';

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
  },
}));
vi.mock('../../storage/index', () => ({ getStorageProvider: vi.fn() }));

const IMAGE = {
  id: 'img-1',
  name: 'irm.tif',
  projectId: 'project-id',
  parentVideoId: null,
  frameIndex: null,
  originalPath: 'projects/p/images/irm.tif',
  width: 1024,
  height: 1024,
  mimeType: 'image/tiff',
  pixelSizeUm: null,
};

const POLYLINE = {
  id: 'polyline_1',
  geometry: 'polyline',
  points: [
    { x: 10, y: 10 },
    { x: 40, y: 12 },
  ],
};
const POLYGON = {
  id: 'polygon_1',
  type: 'external',
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
  ],
};

describe('SegmentationService — an empty result is one with neither polygons nor polylines', () => {
  let service: SegmentationService;
  let post: Mock;
  let save: Mock;
  let findProject: Mock;

  const answer = (body: Record<string, unknown>) =>
    post.mockResolvedValue({
      status: 200,
      data: {
        success: true,
        polygons: [],
        model_used: 'microtubule',
        threshold_used: 0.5,
        processing_time: 1,
        image_size: { width: 1024, height: 1024 },
        ...body,
      },
    });

  const emptyWarnings = () =>
    (logger.warn as Mock).mock.calls.filter(([message]) =>
      String(message).startsWith('Segmentation returned 0 polygons')
    );

  /** What was handed to the database write. */
  const saved = () => save.mock.calls[0]?.[1] as { error?: string };

  beforeEach(() => {
    vi.clearAllMocks();
    findProject = vi.fn();
    const prisma = {
      segmentation: {
        upsert: vi.fn().mockResolvedValue({ id: 'seg-1' }),
        findUnique: vi.fn().mockResolvedValue(null),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      image: {
        findUnique: vi.fn().mockResolvedValue({ pixelSizeUm: null }),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
      },
      project: { findUnique: findProject },
    } as unknown as PrismaClient;
    const imageService = {
      getImageById: vi.fn(() => Promise.resolve({ ...IMAGE })),
      updateSegmentationStatus: vi.fn().mockResolvedValue(undefined),
    } as unknown as ImageService;

    post = vi.fn();
    (axios.create as Mock).mockReturnValue({
      post,
      get: vi.fn(),
      interceptors: {
        request: { use: vi.fn() },
        response: { use: vi.fn() },
      },
    });
    (getStorageProvider as Mock).mockReturnValue({
      getBuffer: vi.fn(() => Promise.resolve(Buffer.from('image'))),
      getFileUrl: vi.fn(),
      saveFile: vi.fn(),
      deleteFile: vi.fn(),
    });
    service = new SegmentationService(prisma, imageService);
    // The write itself is not under test: only what reaches it.
    save = vi
      .spyOn(
        service as unknown as {
          saveSegmentationResultsInternal: (...a: unknown[]) => Promise<void>;
        },
        'saveSegmentationResultsInternal'
      )
      .mockResolvedValue(undefined) as unknown as Mock;
  });

  const run = (model = 'microtubule', projectType = 'microtubules') => {
    findProject.mockResolvedValue({
      id: 'project-id',
      type: projectType,
      pixelSizeUm: null,
    });
    return service
      .requestSegmentation({
        imageId: IMAGE.id,
        model: model as never,
        userId: 'user-1',
        detectHoles: true,
      })
      // What happens after the write (previews, events) is not under test.
      .catch(error => error);
  };

  it('a microtubule frame with polylines and no polygons is not empty', async () => {
    answer({ polygons: [], polylines: [POLYLINE, { ...POLYLINE, id: 'polyline_2' }] });

    await run();

    expect(save).toHaveBeenCalledTimes(1);
    expect(emptyWarnings()).toHaveLength(0);
    expect(saved().error).toBeUndefined();
  });

  it('a result with neither is empty: warned and flagged', async () => {
    answer({ polygons: [], polylines: [] });

    await run();

    expect(save).toHaveBeenCalledTimes(1);
    expect(emptyWarnings()).toHaveLength(1);
    expect(saved().error).toMatch(/No polygons detected/);
  });

  it('a result without a polylines field and no polygons is empty', async () => {
    answer({ polygons: [] });

    await run('hrnet', 'spheroid');

    expect(emptyWarnings()).toHaveLength(1);
    expect(saved().error).toMatch(/No polygons detected/);
  });

  it('a polygon result is not empty', async () => {
    answer({ polygons: [POLYGON] });

    await run('hrnet', 'spheroid');

    expect(emptyWarnings()).toHaveLength(0);
    expect(saved().error).toBeUndefined();
  });
});
