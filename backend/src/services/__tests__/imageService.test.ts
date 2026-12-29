/**
 * imageService.test.ts — consolidated core suite for ImageService.
 *
 * Covers every ImageService path that does NOT require a real
 * LocalStorageProvider instance (getStorageProvider returns a plain
 * `storageMock`, so `storage instanceof LocalStorageProvider` is false and
 * getImageBuffer throws — which is exactly what the getVideoFrameForDisplay
 * null-path tests exercise). The display/conversion pipeline that DOES need a
 * real LocalStorageProvider lives in imageService.display.test.ts.
 *
 * Organized by concern:
 *   - uploadImages / uploadImagesWithProgress
 *   - getProjectImages (listing, pagination, calibration bubble)
 *   - getImageById
 *   - deleteImage (storage cleanup + video-container directory)
 *   - deleteBatch (cascade cleanup, partial failure, WS emit)
 *   - getImageStats
 *   - updateSegmentationStatus (permission + WebSocket emit gating)
 *   - reorderImages
 *   - getVideoFrameForDisplay (null paths)
 *   - removeConvertedFile
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';

// ─── Mocks (declared before the source import) ───────────────────────────────

const prismaMock = {
  project: { findFirst: vi.fn() as ReturnType<typeof vi.fn> },
  image: {
    create: vi.fn() as ReturnType<typeof vi.fn>,
    findMany: vi.fn() as ReturnType<typeof vi.fn>,
    findFirst: vi.fn() as ReturnType<typeof vi.fn>,
    findUnique: vi.fn() as ReturnType<typeof vi.fn>,
    count: vi.fn() as ReturnType<typeof vi.fn>,
    delete: vi.fn() as ReturnType<typeof vi.fn>,
    update: vi.fn() as ReturnType<typeof vi.fn>,
    updateMany: vi.fn() as ReturnType<typeof vi.fn>,
    aggregate: vi.fn() as ReturnType<typeof vi.fn>,
    groupBy: vi.fn() as ReturnType<typeof vi.fn>,
  },
  user: { findUnique: vi.fn() as ReturnType<typeof vi.fn> },
  $transaction: vi.fn() as ReturnType<typeof vi.fn>,
};

const storageMock = {
  upload: vi.fn() as ReturnType<typeof vi.fn>,
  getUrl: vi.fn() as ReturnType<typeof vi.fn>,
  delete: vi.fn() as ReturnType<typeof vi.fn>,
};

// WebSocket + fs/promises mocks are hoisted because the source imports
// `websocketService` eagerly (a direct, non-deferred reference in the vi.mock
// factory would otherwise hit a TDZ). `wsInstanceMock` is a persistent object
// so `toHaveBeenCalled` assertions hold across the emit-gating describes.
const { wsInstanceMock, webSocketServiceMock, fsRmMock } = vi.hoisted(() => {
  const wsInstanceMock = {
    emitToUser: vi.fn(),
    broadcastProjectUpdate: vi.fn(),
    emitDashboardUpdate: vi.fn(),
  };
  return {
    wsInstanceMock,
    webSocketServiceMock: { getInstance: vi.fn(() => wsInstanceMock) },
    // fs.rm used by the video-container delete branch (dynamic
    // `import('fs/promises')`).
    fsRmMock: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../../db', () => ({ prisma: prismaMock }));

vi.mock('../../storage/index', () => ({
  getStorageProvider: vi.fn(() => storageMock),
  // A real class so `instanceof LocalStorageProvider` works (returns false for
  // the plain storageMock) and the static generateKey call in uploadImages
  // resolves. getImageBuffer therefore throws for storageMock — the behavior
  // the getVideoFrameForDisplay null-path tests depend on.
  LocalStorageProvider: class LocalStorageProvider {
    static generateKey(_userId: string, _projectId: string, filename: string) {
      return `uploads/${filename}`;
    }
  },
}));

vi.mock('../websocketService', () => ({
  WebSocketService: webSocketServiceMock,
}));

vi.mock('../userService', () => ({
  getUserStats: vi.fn().mockResolvedValue({
    totalProjects: 1,
    totalImages: 10,
    processedImages: 5,
    imagesUploadedToday: 2,
    storageUsed: '100 MB',
    storageUsedBytes: 100_000_000,
  }),
}));

vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    UPLOAD_DIR: '/tmp/uploads',
    STORAGE_TYPE: 'local',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
  },
}));

vi.mock('../../utils/getBaseUrl', () => ({
  getBaseUrl: vi.fn(() => 'http://localhost:3001'),
}));

vi.mock('sharp', () => ({
  default: vi.fn(() => ({
    png: vi.fn().mockReturnThis(),
    toBuffer: vi.fn().mockResolvedValue(Buffer.from('converted')),
  })),
}));

vi.mock('fs', () => ({
  promises: {
    readFile: vi.fn().mockResolvedValue(Buffer.from('data')),
    writeFile: vi.fn().mockResolvedValue(undefined),
    mkdir: vi.fn().mockResolvedValue(undefined),
    unlink: vi.fn().mockResolvedValue(undefined),
    readdir: vi.fn().mockResolvedValue([]),
    stat: vi.fn().mockResolvedValue({ size: 100, mtimeMs: Date.now() }),
    access: vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })),
    rm: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('fs/promises', () => ({
  default: { rm: fsRmMock, mkdir: vi.fn(), readdir: vi.fn() },
  rm: fsRmMock,
}));

import { ImageService, buildDisplayUrl } from '../imageService';
import { getBaseUrl } from '../../utils/getBaseUrl';

/** Every `rm` the service made, through either fs entry point. */
function allRmCalls(): Array<[string, unknown]> {
  return [
    ...fsRmMock.mock.calls,
    ...vi.mocked(fsModuleForRm.promises).rm.mock.calls,
  ].map(c => [String(c[0]), c[1]] as [string, unknown]);
}

import { cellSensJpeg, cellSensTiff } from '../../test/fixtures/cellSens';
import { logger } from '../../utils/logger';
import { getStorageProvider } from '../../storage/index';
import * as fsModule from 'fs';
import * as fsModuleForRm from 'fs';

const mockGetStorageProvider = getStorageProvider as ReturnType<typeof vi.fn>;

// ─── Fixtures / helpers ──────────────────────────────────────────────────────

const makeService = () => new ImageService(prismaMock as never);

const mockProject = { id: 'proj-1', userId: 'user-1' };

const mockUploadResult = {
  originalPath: 'uploads/test.jpg',
  thumbnailPath: 'uploads/test_thumb.jpg',
  fileSize: 1024,
  width: 800,
  height: 600,
  mimeType: 'image/jpeg',
};

const makeFile = (name = 'test.jpg', mimetype = 'image/jpeg') => ({
  originalname: name,
  buffer: Buffer.from('fake-image-data'),
  mimetype,
  size: 1024,
});

/** Full-featured Image DB row; override any field per test. */
const makeImage = (overrides: Record<string, unknown> = {}) => ({
  id: 'img-1',
  name: 'test.jpg',
  originalPath: 'uploads/test.jpg',
  thumbnailPath: 'uploads/test_thumb.jpg',
  projectId: 'proj-1',
  fileSize: BigInt(1024),
  width: 800,
  height: 600,
  mimeType: 'image/jpeg',
  segmentationStatus: 'no_segmentation',
  isVideoContainer: false,
  parentVideoId: null,
  frameIndex: null,
  displayOrder: 0,
  pixelSizeUm: null,
  frameIntervalMs: null,
  channels: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const paginationOpts = {
  page: 1,
  limit: 10,
  sortBy: 'createdAt' as const,
  sortOrder: 'desc' as const,
};

// getImageStats uses server-side aggregation (image.aggregate + two
// image.groupBy calls) rather than loading rows. Derive those mock returns
// from a flat array of rows so per-test data stays readable, summing fileSize
// in bigint space to mirror Prisma's BigInt aggregate (guards fileSize
// overflow regressions).
function mockImageStatsRows(
  rows: Array<{
    fileSize?: number | bigint | null;
    segmentationStatus?: string;
    mimeType?: string | null;
  }>
) {
  prismaMock.image.aggregate.mockResolvedValueOnce({
    _count: { _all: rows.length },
    _sum: { fileSize: rows.reduce((s, r) => s + BigInt(r.fileSize ?? 0), 0n) },
  });

  const groupCount = (values: Array<string | null | undefined>, field: string) => {
    const counts = new Map<string, number>();
    for (const v of values) {
      if (v != null) {
        counts.set(v, (counts.get(v) ?? 0) + 1);
      }
    }
    return [...counts].map(([k, c]) => ({ [field]: k, _count: { _all: c } }));
  };

  prismaMock.image.groupBy
    .mockResolvedValueOnce(
      groupCount(rows.map(r => r.segmentationStatus), 'segmentationStatus')
    )
    .mockResolvedValueOnce(groupCount(rows.map(r => r.mimeType), 'mimeType'));
}

// Clears call history AND resets Prisma/storage one-time queues (global
// clearMocks does not clear `.mockResolvedValueOnce` queues, so an unconsumed
// one would leak into the next test once these describes share a process).
// Factory implementations that tests rely on are re-established afterwards.
beforeEach(() => {
  vi.clearAllMocks();

  for (const m of [
    prismaMock.project.findFirst,
    prismaMock.image.create,
    prismaMock.image.findMany,
    prismaMock.image.findFirst,
    prismaMock.image.findUnique,
    prismaMock.image.count,
    prismaMock.image.delete,
    prismaMock.image.update,
    prismaMock.image.updateMany,
    prismaMock.image.aggregate,
    prismaMock.image.groupBy,
    prismaMock.user.findUnique,
    prismaMock.$transaction,
    storageMock.upload,
    storageMock.getUrl,
    storageMock.delete,
  ]) {
    m.mockReset();
  }

  mockGetStorageProvider.mockReturnValue(storageMock);
  webSocketServiceMock.getInstance.mockReturnValue(wsInstanceMock);
  storageMock.upload.mockResolvedValue(mockUploadResult);
  storageMock.getUrl.mockImplementation(async (p: string) => `http://host/${p}`);
  storageMock.delete.mockResolvedValue(undefined);
});

// ─── uploadImages / uploadImagesWithProgress ─────────────────────────────────

describe('ImageService — uploadImages', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
  });

  it('verifies project ownership, uploads files, and returns ImageWithUrls', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    prismaMock.image.create.mockResolvedValueOnce(makeImage());

    const result = await service.uploadImages('proj-1', 'user-1', [makeFile()]);

    expect(prismaMock.project.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'proj-1' }),
      })
    );
    expect(storageMock.upload).toHaveBeenCalledTimes(1);
    expect(prismaMock.image.create).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(1);
    expect(result[0]).toHaveProperty('originalUrl');
    expect(result[0]).toHaveProperty('displayUrl');
    expect(result[0].id).toBe('img-1');
  });

  it('throws forbidden and skips upload when project not found', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.uploadImages('bad-project', 'user-1', [makeFile()])
    ).rejects.toThrow('Access denied to this project');

    expect(storageMock.upload).not.toHaveBeenCalled();
  });

  it('continues past a single-file failure and returns only the successful uploads', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    storageMock.upload
      .mockResolvedValueOnce(mockUploadResult)
      .mockRejectedValueOnce(new Error('Storage error'));
    prismaMock.image.create.mockResolvedValueOnce(makeImage({ name: 'test.jpg' }));

    const result = await service.uploadImages('proj-1', 'user-1', [
      makeFile('good.jpg'),
      makeFile('bad.jpg'),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('test.jpg');
  });

  it('throws when ALL files fail to upload (zero uploaded)', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    storageMock.upload.mockRejectedValue(new Error('disk full'));

    await expect(
      service.uploadImages('proj-1', 'user-1', [makeFile('a.png', 'image/png')])
    ).rejects.toThrow();
  });
});

describe('ImageService — uploadImagesWithProgress', () => {
  it('throws "Access denied" when project not found', async () => {
    const service = makeService();
    prismaMock.project.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.uploadImagesWithProgress(
        'proj-missing',
        'user-1',
        [makeFile('test.png', 'image/png')],
        'batch-1',
        vi.fn()
      )
    ).rejects.toThrow();
  });
});

// ─── Upload reads the cellSens calibration (2026-10-14) ───────────────────────

describe('ImageService — upload stores the pixel size read from the file', () => {
  const dp28 = { ...mockUploadResult, width: 4104, height: 2174 };
  const jpegFile = (buffer: Buffer) => ({ ...makeFile('Image_1.jpg'), buffer });
  const createdPixelSize = () =>
    (prismaMock.image.create.mock.calls[0]?.[0] as { data: Record<string, unknown> })
      .data.pixelSizeUm;

  beforeEach(() => {
    prismaMock.project.findFirst.mockResolvedValue(mockProject);
    prismaMock.image.create.mockResolvedValue(makeImage());
  });

  it('uploadImages writes the cellSens scale onto the new row', async () => {
    storageMock.upload.mockResolvedValueOnce(dp28);
    await makeService().uploadImages('proj-1', 'user-1', [
      jpegFile(cellSensJpeg()),
    ]);
    expect(createdPixelSize()).toBe(0.08625);
  });

  it('uploadImagesWithProgress writes the cellSens scale onto the new row', async () => {
    storageMock.upload.mockResolvedValueOnce(dp28);
    await makeService().uploadImagesWithProgress(
      'proj-1',
      'user-1',
      [jpegFile(cellSensJpeg())],
      'batch-1',
      vi.fn()
    );
    expect(createdPixelSize()).toBe(0.08625);
  });

  // The calibration is checked against the size the STORED file decodes to,
  // so the stored dimensions must be what reaches the reader.
  it('stores null when the stored size does not match the calibration', async () => {
    storageMock.upload.mockResolvedValueOnce({
      ...dp28,
      width: 2052,
      height: 1087,
    });
    await makeService().uploadImages('proj-1', 'user-1', [
      jpegFile(cellSensJpeg()),
    ]);
    expect(createdPixelSize()).toBeNull();
  });

  it('writes the scale of a cellSens XV TIFF too', async () => {
    storageMock.upload.mockResolvedValueOnce({
      ...mockUploadResult,
      width: 2052,
      height: 1086,
      mimeType: 'image/tiff',
    });
    await makeService().uploadImages('proj-1', 'user-1', [
      { ...makeFile('Image_7.tif', 'image/tiff'), buffer: cellSensTiff() },
    ]);
    expect(createdPixelSize()).toBe(0.1725);
  });

  it('stores null for a file without cellSens metadata, and still uploads it', async () => {
    const result = await makeService().uploadImages('proj-1', 'user-1', [
      makeFile(),
    ]);
    expect(result).toHaveLength(1);
    expect(createdPixelSize()).toBeNull();
  });
});

// ─── getProjectImages (listing, pagination, calibration bubble) ──────────────

describe('ImageService — getProjectImages', () => {
  let service: ImageService;

  beforeEach(() => {
    service = makeService();
    prismaMock.user.findUnique.mockResolvedValue({ email: 'user@test.com' });
    prismaMock.project.findFirst.mockResolvedValue(mockProject);
  });

  it('returns paginated images with a pagination object', async () => {
    prismaMock.image.count.mockResolvedValueOnce(1);
    prismaMock.image.findMany.mockResolvedValueOnce([makeImage()]);

    const result = await service.getProjectImages('proj-1', 'user-1', paginationOpts);

    expect(result.images).toHaveLength(1);
    expect(result.pagination).toEqual(
      expect.objectContaining({ page: 1, limit: 10, total: 1, totalPages: 1 })
    );
    expect(result.images[0]).toHaveProperty('originalUrl');
  });

  it('filters by segmentation status when provided', async () => {
    prismaMock.image.count.mockResolvedValueOnce(0);
    prismaMock.image.findMany.mockResolvedValueOnce([]);

    await service.getProjectImages('proj-1', 'user-1', {
      ...paginationOpts,
      status: 'completed' as never,
    });

    expect(prismaMock.image.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ segmentationStatus: 'completed' }),
      })
    );
  });

  // Every value `sortBy` can take is NON-UNIQUE (name, createdAt, updatedAt,
  // segmentationStatus), and with a non-total order Postgres may sequence tied
  // rows differently for each `skip`/`take` query — so a caller paging through
  // a project sees one row twice and another not at all. A bulk frame
  // extraction gives every frame of a video the SAME timestamp, which makes
  // the tie total rather than incidental.
  it.each(['createdAt', 'updatedAt', 'name'] as const)(
    'appends the id tiebreaker when sorting by %s, keeping the order total',
    async sortBy => {
      prismaMock.image.count.mockResolvedValueOnce(0);
      prismaMock.image.findMany.mockResolvedValueOnce([]);

      await service.getProjectImages('proj-1', 'user-1', {
        ...paginationOpts,
        sortBy: sortBy as never,
      });

      const orderBy = prismaMock.image.findMany.mock.calls[0][0].orderBy;
      expect(Array.isArray(orderBy)).toBe(true);
      // The caller's sort still leads — it is the API contract here, unlike the
      // gallery endpoint whose order nothing reads.
      expect(orderBy[0]).toEqual({ [sortBy]: paginationOpts.sortOrder });
      expect(orderBy[orderBy.length - 1]).toEqual({ id: 'asc' });
    }
  );

  it('excludes video container rows (isVideoContainer:false in where)', async () => {
    prismaMock.image.count.mockResolvedValueOnce(0);
    prismaMock.image.findMany.mockResolvedValueOnce([]);

    await service.getProjectImages('proj-1', 'user-1', paginationOpts);

    const findCall = prismaMock.image.findMany.mock.calls[0][0];
    expect(findCall.where).toMatchObject({ isVideoContainer: false });
  });

  it('pagination: hasNext=true, hasPrev=false on page 1 when more pages remain', async () => {
    prismaMock.image.count.mockResolvedValueOnce(25);
    prismaMock.image.findMany.mockResolvedValueOnce([makeImage()]);

    const result = await service.getProjectImages('proj-1', 'user-1', {
      ...paginationOpts,
      limit: 10,
    });

    expect(result.pagination.totalPages).toBe(3);
    expect(result.pagination.hasNext).toBe(true);
    expect(result.pagination.hasPrev).toBe(false);
  });

  it('pagination: hasPrev=true and hasNext=true on page 2', async () => {
    prismaMock.image.count.mockResolvedValueOnce(25);
    prismaMock.image.findMany.mockResolvedValueOnce([makeImage()]);

    const result = await service.getProjectImages('proj-1', 'user-1', {
      ...paginationOpts,
      page: 2,
      limit: 10,
    });

    expect(result.pagination.hasPrev).toBe(true);
    expect(result.pagination.hasNext).toBe(true);
  });

  it('pagination: hasNext=false and hasPrev=false on the only page', async () => {
    prismaMock.image.count.mockResolvedValueOnce(5);
    prismaMock.image.findMany.mockResolvedValueOnce([makeImage()]);

    const result = await service.getProjectImages('proj-1', 'user-1', {
      ...paginationOpts,
      limit: 10,
    });

    expect(result.pagination.hasNext).toBe(false);
    expect(result.pagination.hasPrev).toBe(false);
  });

  it('bubbles pixelSizeUm/frameIntervalMs from the parent container onto frame rows', async () => {
    const frame = makeImage({
      id: 'frame-1',
      parentVideoId: 'container-1',
      pixelSizeUm: null,
      frameIntervalMs: null,
    });
    prismaMock.image.count.mockResolvedValueOnce(1);
    prismaMock.image.findMany
      .mockResolvedValueOnce([frame])
      .mockResolvedValueOnce([
        { id: 'container-1', pixelSizeUm: 0.065, frameIntervalMs: 250 },
      ]);

    const result = await service.getProjectImages('proj-1', 'user-1', paginationOpts);

    expect(result.images[0].pixelSizeUm).toBe(0.065);
    expect(result.images[0].frameIntervalMs).toBe(250);
  });

  it('keeps frame calibration null when the container calibration is null', async () => {
    const frame = makeImage({ id: 'frame-null', parentVideoId: 'container-null' });
    prismaMock.image.count.mockResolvedValueOnce(1);
    prismaMock.image.findMany
      .mockResolvedValueOnce([frame])
      .mockResolvedValueOnce([
        { id: 'container-null', pixelSizeUm: null, frameIntervalMs: null },
      ]);

    const result = await service.getProjectImages('proj-1', 'user-1', paginationOpts);

    expect(result.images[0].pixelSizeUm).toBeNull();
    expect(result.images[0].frameIntervalMs).toBeNull();
  });

  it('keeps a standalone image own calibration when parentVideoId is null', async () => {
    const standalone = makeImage({
      id: 'standalone-1',
      parentVideoId: null,
      pixelSizeUm: 0.12,
    });
    prismaMock.image.count.mockResolvedValueOnce(1);
    prismaMock.image.findMany.mockResolvedValueOnce([standalone]);

    const result = await service.getProjectImages('proj-1', 'user-1', paginationOpts);

    expect(result.images[0].pixelSizeUm).toBe(0.12);
  });

  it('warns when a frame references a missing parent container (orphan drift)', async () => {
    const frame = makeImage({ id: 'orphan-frame', parentVideoId: 'ghost-container' });
    prismaMock.image.count.mockResolvedValueOnce(1);
    prismaMock.image.findMany
      .mockResolvedValueOnce([frame])
      .mockResolvedValueOnce([]);

    await service.getProjectImages('proj-1', 'user-1', paginationOpts);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('calibration bubble will fall through'),
      'ImageService',
      expect.objectContaining({ missingParentIds: ['ghost-container'] })
    );
  });

  it('throws when user not found', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.getProjectImages('proj-1', 'user-1', paginationOpts)
    ).rejects.toThrow('User not found');
  });

  it('throws forbidden when project not accessible', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.getProjectImages('proj-1', 'user-1', paginationOpts)
    ).rejects.toThrow('Access denied to this project');
  });
});

// ─── getImageById ─────────────────────────────────────────────────────────────

describe('ImageService — getImageById', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
    prismaMock.project.findFirst.mockResolvedValue(mockProject);
  });

  it('returns null (and skips the image lookup) when user not found', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(null);

    const result = await service.getImageById('img-1', 'user-1');

    expect(result).toBeNull();
    expect(prismaMock.image.findFirst).not.toHaveBeenCalled();
  });

  it('an invitation gives access only once it is accepted', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(null);

    await service.getImageById('img-1', 'user-1');

    const { where } = prismaMock.image.findFirst.mock.calls[0][0];
    expect(where.project.OR[1].shares.some.OR).toEqual([
      { sharedWithId: 'user-1', status: 'accepted' },
      { email: 'u@test.com', status: 'accepted' },
    ]);
  });

  it('returns null when image not found (no permission)', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(null);

    const result = await service.getImageById('img-1', 'user-1');

    expect(result).toBeNull();
  });

  it('returns ImageWithUrls including thumbnailUrl when thumbnailPath is set', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({ project: mockProject })
    );

    const result = await service.getImageById('img-1', 'user-1');

    expect(result).not.toBeNull();
    expect(result!.id).toBe('img-1');
    expect(result!.originalUrl).toBe('http://host/uploads/test.jpg');
    expect(result!.thumbnailUrl).toBe('http://host/uploads/test_thumb.jpg');
  });

  it('omits thumbnailUrl when thumbnailPath is null', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({ thumbnailPath: null, project: mockProject })
    );

    const result = await service.getImageById('img-1', 'user-1');

    expect(result!.thumbnailUrl).toBeUndefined();
  });

  it('returns a previewUrl that moves when the segmentation is saved again', async () => {
    const at = (iso: string) => ({ id: 'seg-1', updatedAt: new Date(iso) });
    const urlFor = async (segmentation: unknown) => {
      prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
      prismaMock.image.findFirst.mockResolvedValueOnce(
        makeImage({ project: mockProject, segmentation })
      );
      const result = await service.getImageById('img-1', 'user-1');
      return result!.previewUrl;
    };

    const bare = await urlFor(null);
    const first = await urlFor(at('2026-10-24T10:00:00.000Z'));
    const again = await urlFor(at('2026-10-24T10:00:00.000Z'));
    const edited = await urlFor(at('2026-10-24T10:00:00.001Z'));

    expect(bare).toMatch(/^\/api\/images\/img-1\/preview\?v=[0-9a-f]{16}$/);
    expect(first).toBe(again);
    expect(first).not.toBe(bare);
    expect(edited).not.toBe(first);
  });

  it('does not leak the segmentation stamp into the image payload', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({
        project: mockProject,
        segmentation: { id: 'seg-1', updatedAt: new Date() },
      })
    );

    const result = await service.getImageById('img-1', 'user-1');

    expect(result).not.toHaveProperty('segmentation');
  });

  it('includes a displayUrl pointing at the image display endpoint', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({ project: mockProject })
    );

    const result = await service.getImageById('img-1', 'user-1');

    expect(result!.displayUrl).toContain('/api/images/img-1/display');
  });

  // Production sets API_BASE_URL to `https://<host>/api`; the URL was
  // `/api/api/images/<id>/display`, a 404 (2026-12-16).
  it('does not double /api when the base URL already ends in /api', async () => {
    vi.mocked(getBaseUrl).mockReturnValueOnce('https://spheroseg.example/api/');
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({ project: mockProject })
    );

    const result = await service.getImageById('img-1', 'user-1');

    expect(result!.displayUrl).toBe(
      'https://spheroseg.example/api/images/img-1/display'
    );
  });

  it('builds the fallback from DEFAULT_BASE_URL the same way', async () => {
    vi.mocked(getBaseUrl).mockReturnValueOnce('');
    vi.stubEnv('DEFAULT_BASE_URL', 'http://api');
    try {
      prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
      prismaMock.image.findFirst.mockResolvedValueOnce(
        makeImage({ project: mockProject })
      );

      const result = await service.getImageById('img-1', 'user-1');

      expect(result!.displayUrl).toBe('http://api/api/images/img-1/display');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('buildDisplayUrl', () => {
  it.each([
    ['https://spheroseg.example', 'https://spheroseg.example/api/images/i/display'],
    ['https://spheroseg.example/', 'https://spheroseg.example/api/images/i/display'],
    ['https://spheroseg.example/api', 'https://spheroseg.example/api/images/i/display'],
    ['https://spheroseg.example/api//', 'https://spheroseg.example/api/images/i/display'],
    ['https://example.org/spheroseg/api', 'https://example.org/spheroseg/api/images/i/display'],
    // A host called `api` keeps its name (a regex over the whole string
    // turned this into http://api/images/..., a different path).
    ['http://api', 'http://api/api/images/i/display'],
    ['http://api:3001/', 'http://api:3001/api/images/i/display'],
    ['http://api/api', 'http://api/api/images/i/display'],
    ['/api', '/api/images/i/display'],
  ])('%s -> %s', (base, expected) => {
    expect(buildDisplayUrl(base, 'i')).toBe(expected);
  });
});

// ─── deleteImage (storage cleanup + video-container directory) ────────────────

describe('ImageService — deleteImage', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
    // emitProjectStatsUpdate issues two image.count queries.
    prismaMock.image.count.mockResolvedValue(3);
    prismaMock.user.findUnique.mockResolvedValue({ email: 'u@test.com' });
  });

  it('throws forbidden and skips storage when the image is not found', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(null);

    await expect(service.deleteImage('img-1', 'bad-user')).rejects.toThrow(
      'Access denied to this image'
    );
    expect(storageMock.delete).not.toHaveBeenCalled();
  });

  it('deletes originalPath and thumbnailPath from storage, then the DB row', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());
    prismaMock.image.delete.mockResolvedValueOnce(makeImage());

    await service.deleteImage('img-1', 'user-1');

    expect(storageMock.delete).toHaveBeenCalledWith('uploads/test.jpg');
    expect(storageMock.delete).toHaveBeenCalledWith('uploads/test_thumb.jpg');
    expect(prismaMock.image.delete).toHaveBeenCalledWith({ where: { id: 'img-1' } });
  });

  it.each([
    ['a gap that stays still shows it', 1, false],
    ['no gap that stays shows it', 0, true],
  ])('a deleted frame of a sparse channel: %s', async (_, gapsLeft, removed) => {
    const picture = 'projects/p/images/vid-1/frames/0000/IRM.png';
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({
        originalPath: picture,
        parentVideoId: 'vid-1',
        frameIndex: 0,
      })
    );
    prismaMock.image.delete.mockResolvedValueOnce({});
    prismaMock.image.findUnique.mockResolvedValueOnce({
      channels: [{ name: 'IRM', sparseFill: { '1': 0, '2': 0, '4': 3 } }],
    });
    prismaMock.image.count.mockResolvedValueOnce(gapsLeft);

    await service.deleteImage('img-1', 'user-1');

    expect(prismaMock.image.count).toHaveBeenCalledWith({
      where: { parentVideoId: 'vid-1', frameIndex: { in: [1, 2] } },
    });
    const deleted = storageMock.delete.mock.calls.map(c => c[0]);
    expect(deleted.includes(picture)).toBe(removed);
    expect(deleted).toContain('uploads/test_thumb.jpg');
  });

  it('does NOT delete a thumbnail from storage when thumbnailPath is null', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(makeImage({ thumbnailPath: null }));
    prismaMock.image.delete.mockResolvedValueOnce({});

    await service.deleteImage('img-1', 'user-1');

    expect(storageMock.delete).toHaveBeenCalledTimes(1);
    expect(storageMock.delete).toHaveBeenCalledWith('uploads/test.jpg');
  });

  it('wraps and rethrows a storage.delete failure', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());
    storageMock.delete.mockRejectedValueOnce(new Error('disk full'));

    await expect(service.deleteImage('img-1', 'user-1')).rejects.toThrow('disk full');
  });

  it('emits a project stats update after a successful deletion', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());
    prismaMock.image.delete.mockResolvedValueOnce({});

    await service.deleteImage('img-1', 'user-1');

    expect(wsInstanceMock.emitToUser).toHaveBeenCalled();
    expect(wsInstanceMock.broadcastProjectUpdate).toHaveBeenCalled();
  });

  it('recursively removes the container directory when isVideoContainer=true (round-2 GAP-4)', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({
        id: 'vid-1',
        name: 'clip.mp4',
        originalPath: 'vid-1/original.mp4',
        thumbnailPath: 'vid-1/thumbnail.jpg',
        isVideoContainer: true,
      })
    );
    prismaMock.image.findMany.mockResolvedValueOnce([
      { id: 'frame-a', segmentationThumbnailPath: 'o/p/segmentation_thumbnails/a.jpg' },
    ]);
    prismaMock.image.delete.mockResolvedValueOnce({});

    await service.deleteImage('vid-1', 'user-1');

    const rm = allRmCalls();
    const containerRm = rm.find(([p]) => p === '/tmp/uploads/projects/proj-1/images/vid-1');
    expect(containerRm?.[1]).toEqual({ recursive: true, force: true });
    expect(prismaMock.image.delete).toHaveBeenCalledWith({ where: { id: 'vid-1' } });
    // The cascade takes the frame rows; their previews and legacy thumbnails
    // are files it cannot see.
    expect(rm.map(([p]) => p)).toContain('/tmp/uploads/projects/proj-1/previews/frame-a');
    expect(storageMock.delete).toHaveBeenCalledWith('o/p/segmentation_thumbnails/a.jpg');
    // Kymograph thumbnails live beside the container directory, not under it.
    expect(allRmCalls()).toContainEqual(['/tmp/uploads/projects/proj-1/kymographs/vid-1', { recursive: true, force: true }]);
  });

  it('removes the derived files of a still: display cache, previews, legacy thumbnail', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({
        id: 'img-7',
        segmentationThumbnailPath: 'o/p/segmentation_thumbnails/seg_1.jpg',
      })
    );
    prismaMock.image.delete.mockResolvedValueOnce({});

    await service.deleteImage('img-7', 'user-1');

    const paths = allRmCalls().map(([p]) => p);
    expect(paths).toContain('/tmp/uploads/converted/img-7.png');
    expect(paths).toContain('/tmp/uploads/projects/proj-1/previews/img-7');
    expect(storageMock.delete).toHaveBeenCalledWith('o/p/segmentation_thumbnails/seg_1.jpg');
  });

  it('deletes the row BEFORE any file, so a failed delete leaves no dangling row', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());
    prismaMock.image.delete.mockRejectedValueOnce(new Error('FK violation'));

    await expect(service.deleteImage('img-1', 'user-1')).rejects.toThrow('FK violation');

    expect(storageMock.delete).not.toHaveBeenCalled();
    expect(allRmCalls()).toEqual([]);
  });

  it('does NOT touch the filesystem container directory for non-video images', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(
      makeImage({
        id: 'img-99',
        originalPath: 'img-99/photo.jpg',
        thumbnailPath: 'img-99/photo-thumb.jpg',
        isVideoContainer: false,
      })
    );
    prismaMock.image.delete.mockResolvedValueOnce({});

    await service.deleteImage('img-99', 'user-1');

    const rmCalls = fsRmMock.mock.calls.map(c => c[0] as string);
    expect(rmCalls.find(p => p.endsWith('/images/img-99'))).toBeUndefined();
    expect(storageMock.delete).toHaveBeenCalledWith('img-99/photo.jpg');
    expect(allRmCalls().map(([p]) => p).some(p => p.includes('/kymographs/'))).toBe(false);
  });
});

// ─── deleteBatch (cascade cleanup, partial failure, WS emit) ─────────────────

describe('ImageService — deleteBatch', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
    prismaMock.project.findFirst.mockResolvedValue(mockProject);
  });

  it('deletes multiple images and returns counts', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([makeImage()]);
    prismaMock.$transaction.mockImplementationOnce(async (cb: never) => {
      await (cb as (tx: unknown) => Promise<unknown>)({
        image: {
          delete: vi.fn().mockResolvedValue(makeImage()),
          count: vi.fn().mockResolvedValue(1),
          findFirst: vi.fn(),
        },
      });
    });
    prismaMock.image.count.mockResolvedValueOnce(4).mockResolvedValueOnce(2);

    const result = await service.deleteBatch(['img-1'], 'user-1', 'proj-1');

    expect(result.deletedCount).toBe(1);
    expect(result.failedIds).toHaveLength(0);
  });

  it('throws when no images are found for deletion', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([]);

    await expect(
      service.deleteBatch(['nonexistent'], 'user-1', 'proj-1')
    ).rejects.toThrow('No images found for deletion');
  });

  it('reports not-found image IDs in failedIds and errors', async () => {
    const existing = makeImage({ id: 'img-found', thumbnailPath: null });
    prismaMock.image.findMany.mockResolvedValueOnce([existing]);
    prismaMock.$transaction.mockImplementationOnce(async (cb: never) => {
      await (cb as (tx: unknown) => Promise<unknown>)({
        image: {
          delete: vi.fn().mockResolvedValue(existing),
          count: vi.fn().mockResolvedValue(1),
          findFirst: vi.fn(),
        },
      });
    });
    prismaMock.image.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);

    const result = await service.deleteBatch(
      ['img-found', 'img-missing'],
      'user-1',
      'proj-1'
    );

    expect(result.deletedCount).toBe(1);
    expect(result.failedIds).toContain('img-missing');
    expect(result.errors[0]).toContain('img-missing');
  });

  it('cascades deletion of the orphan container when the last frame is removed', async () => {
    const frame = makeImage({
      id: 'frame-last',
      parentVideoId: 'container-orphan',
      thumbnailPath: null,
    });
    prismaMock.image.findMany.mockResolvedValueOnce([frame]);

    const txDelete = vi.fn().mockResolvedValue({});
    prismaMock.$transaction.mockImplementationOnce(async (cb: never) => {
      await (cb as (tx: unknown) => Promise<unknown>)({
        image: {
          delete: txDelete,
          count: vi.fn().mockResolvedValue(0), // no siblings remain
          findFirst: vi.fn().mockResolvedValue({
            id: 'container-orphan',
            name: 'video.nd2',
            originalPath: 'uploads/video.nd2',
            thumbnailPath: 'uploads/video_thumb.jpg',
            isVideoContainer: true,
          }),
        },
      });
    });
    prismaMock.image.count.mockResolvedValueOnce(0).mockResolvedValueOnce(0);

    const result = await service.deleteBatch(['frame-last'], 'user-1', 'proj-1');

    expect(result.deletedCount).toBe(1);
    // Frame + orphan container both removed (container is bookkeeping-only).
    expect(txDelete).toHaveBeenCalledTimes(2);
    expect(storageMock.delete).toHaveBeenCalledWith('uploads/video.nd2');
    expect(storageMock.delete).toHaveBeenCalledWith('uploads/video_thumb.jpg');
    // ...and the directory holding every channel of every frame, which the
    // batch path used to leave behind (168 directories / 8.6 GB in prod).
    expect(allRmCalls()).toContainEqual([
      '/tmp/uploads/projects/proj-1/images/container-orphan',
      { recursive: true, force: true },
    ]);
    expect(allRmCalls()).toContainEqual(['/tmp/uploads/projects/proj-1/kymographs/container-orphan', { recursive: true, force: true }]);
  });

  it('deletes the thumbnail from storage when thumbnailPath is set', async () => {
    const withThumb = makeImage({ id: 'img-thumb', thumbnailPath: 'uploads/thumb.jpg' });
    prismaMock.image.findMany.mockResolvedValueOnce([withThumb]);
    prismaMock.$transaction.mockImplementationOnce(async (cb: never) => {
      await (cb as (tx: unknown) => Promise<unknown>)({
        image: {
          delete: vi.fn().mockResolvedValue(withThumb),
          count: vi.fn().mockResolvedValue(5),
          findFirst: vi.fn(),
        },
      });
    });
    prismaMock.image.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);

    await service.deleteBatch(['img-thumb'], 'user-1', 'proj-1');

    expect(storageMock.delete).toHaveBeenCalledWith('uploads/thumb.jpg');
  });

  describe('a row that cannot be deleted', () => {
    const images = () => [
      makeImage({ id: 'img-ok', originalPath: 'p/ok.png', thumbnailPath: null }),
      makeImage({ id: 'img-fail', originalPath: 'p/fail.png', thumbnailPath: null }),
    ];
    const gone = () =>
      new Prisma.PrismaClientKnownRequestError('Record not found', {
        code: 'P2025',
        clientVersion: 'test',
      });
    // What Prisma 5 makes of a deadlock: no code, only Postgres' own in the text.
    const deadlock = () =>
      new Prisma.PrismaClientUnknownRequestError(
        'ConnectorError(QueryError(PostgresError { code: "40P01", message: "deadlock detected" }))',
        { clientVersion: 'test' }
      );
    /** Like Postgres: after an error of its own nothing in the transaction counts,
     *  and the COMMIT is a ROLLBACK that does not say so. */
    const attempts = (...deletes: Array<Array<Error | null>>) => {
      const txDelete = vi.fn();
      for (const errors of deletes) {
        prismaMock.$transaction.mockImplementationOnce((cb: never) => {
          txDelete.mockReset();
          for (const error of errors) {
            if (error) txDelete.mockRejectedValueOnce(error);
            else txDelete.mockResolvedValueOnce(undefined);
          }
          return (cb as (tx: unknown) => Promise<unknown>)({
            image: {
              delete: txDelete,
              count: vi.fn().mockResolvedValue(1),
              findFirst: vi.fn().mockResolvedValue(null),
            },
          });
        });
      }
    };
    const run = () =>
      service.deleteBatch(['img-ok', 'img-fail'], 'user-1', 'proj-1');

    beforeEach(() => {
      prismaMock.$transaction.mockReset();
      prismaMock.image.findMany.mockResolvedValueOnce(images());
      prismaMock.image.count.mockResolvedValue(1);
    });

    it('because it was gone already fails alone, and keeps its files', async () => {
      attempts([null, gone()]);
      const result = await run();
      expect(result.deletedCount).toBe(1);
      expect(result.failedIds).toEqual(['img-fail']);
      expect(result.errors).toHaveLength(1);
      expect(storageMock.delete).toHaveBeenCalledWith('p/ok.png');
      expect(storageMock.delete).not.toHaveBeenCalledWith('p/fail.png');
    });

    // Going on, 'img-ok' was counted as deleted, the transaction rolled back, and
    // the original was removed: 22 rows of 149 without their file (2026-12-01).
    it.each<[string, Error]>([
      ['an unknown one', new Error('FK constraint')],
      [
        'one Prisma has a code for',
        new Prisma.PrismaClientKnownRequestError('FK constraint', {
          code: 'P2003',
          clientVersion: 'test',
        }),
      ],
    ])(
      'for any other reason (%s) ends the batch, and no file is touched',
      async (_name, error) => {
        attempts([null, error]);
        await expect(run()).rejects.toThrow('FK constraint');
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
        expect(storageMock.delete).not.toHaveBeenCalled();
        expect(allRmCalls()).toEqual([]);
      }
    );

    it('in a deadlock is deleted the next time, each counted and removed once', async () => {
      attempts([null, deadlock()], [null, null]);
      const result = await run();
      expect(result).toEqual({ deletedCount: 2, failedIds: [], errors: [] });
      expect(storageMock.delete.mock.calls.map(c => c[0]).sort()).toEqual([
        'p/fail.png',
        'p/ok.png',
      ]);
    });

    it('what was gone in the attempt before is not told twice', async () => {
      attempts([gone(), deadlock()], [gone(), null]);
      const result = await run();
      expect(result.deletedCount).toBe(1);
      expect(result.failedIds).toEqual(['img-ok']);
      expect(result.errors).toHaveLength(1);
    });

    it('in three deadlocks fails as a whole', async () => {
      attempts([deadlock()], [deadlock()], [null, deadlock()]);
      await expect(run()).rejects.toThrow('40P01');
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(3);
      expect(storageMock.delete).not.toHaveBeenCalled();
    });

    it('ends the batch also when it is the emptied container', async () => {
      prismaMock.image.findMany.mockReset();
      prismaMock.image.findMany.mockResolvedValueOnce([
        makeImage({ id: 'frame', parentVideoId: 'vid', originalPath: 'p/f.png', thumbnailPath: null }),
      ]);
      const txDelete = vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('aborted'));
      prismaMock.$transaction.mockImplementationOnce((cb: never) =>
        (cb as (tx: unknown) => Promise<unknown>)({
          image: {
            delete: txDelete,
            count: vi.fn().mockResolvedValue(0),
            findFirst: vi.fn().mockResolvedValue({
              id: 'vid',
              name: 'v',
              originalPath: 'p/v.nd2',
              thumbnailPath: null,
              isVideoContainer: true,
            }),
          },
        })
      );
      await expect(
        service.deleteBatch(['frame'], 'user-1', 'proj-1')
      ).rejects.toThrow('aborted');
      expect(storageMock.delete).not.toHaveBeenCalled();
    });

    it('waits longer than five seconds for who holds it', async () => {
      attempts([null, null]);
      await run();
      expect(prismaMock.$transaction.mock.calls[0]![1]).toMatchObject({
        timeout: 60_000,
      });
    });
  });

  it('does not throw when the WebSocket service is unavailable', async () => {
    webSocketServiceMock.getInstance.mockImplementationOnce(() => {
      throw new Error('Not initialized');
    });
    prismaMock.image.findMany.mockResolvedValueOnce([
      makeImage({ id: 'img-ok', originalPath: 'p/ok.png', thumbnailPath: null }),
    ]);
    prismaMock.$transaction.mockImplementationOnce((cb: never) =>
      (cb as (tx: unknown) => Promise<unknown>)({
        image: {
          delete: vi.fn().mockResolvedValue(undefined),
          count: vi.fn().mockResolvedValue(0),
          findFirst: vi.fn().mockResolvedValue(null),
        },
      })
    );
    prismaMock.image.count.mockResolvedValue(0);

    await expect(
      service.deleteBatch(['img-ok'], 'user-1', 'proj-1')
    ).resolves.toBeDefined();
    expect(logger.debug).toHaveBeenCalled();
  });

  it('throws forbidden when project not accessible', async () => {
    prismaMock.project.findFirst.mockReset();
    prismaMock.project.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.deleteBatch(['img-1'], 'user-1', 'proj-1')
    ).rejects.toThrow('Access denied to this project');
  });
});

// ─── getImageStats ────────────────────────────────────────────────────────────

describe('ImageService — getImageStats', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
  });

  it('computes totalImages, totalSize, byStatus and byMimeType', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    mockImageStatsRows([
      { fileSize: 500, segmentationStatus: 'segmented', mimeType: 'image/jpeg' },
      { fileSize: 300, segmentationStatus: 'no_segmentation', mimeType: 'image/png' },
      { fileSize: 200, segmentationStatus: 'failed', mimeType: 'image/jpeg' },
    ]);

    const stats = await service.getImageStats('proj-1', 'user-1');

    expect(stats.totalImages).toBe(3);
    expect(stats.totalSize).toBe(1000);
    expect(stats.byStatus.segmented).toBe(1);
    expect(stats.byStatus.no_segmentation).toBe(1);
    expect(stats.byStatus.failed).toBe(1);
    expect(stats.byMimeType['image/jpeg']).toBe(2);
    expect(stats.byMimeType['image/png']).toBe(1);
  });

  it('omits null-mimeType images from byMimeType', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    mockImageStatsRows([
      { fileSize: 100, segmentationStatus: 'no_segmentation', mimeType: null },
    ]);

    const stats = await service.getImageStats('proj-1', 'user-1');

    expect(Object.keys(stats.byMimeType)).toHaveLength(0);
  });

  it('treats null fileSize as 0 in totalSize', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    mockImageStatsRows([
      { fileSize: null, segmentationStatus: 'no_segmentation', mimeType: 'image/png' },
    ]);

    const stats = await service.getImageStats('proj-1', 'user-1');

    expect(stats.totalSize).toBe(0);
  });

  it('ignores unknown segmentationStatus values (not counted in byStatus)', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    mockImageStatsRows([
      { fileSize: 100, segmentationStatus: 'unknown_status', mimeType: 'image/png' },
    ]);

    const stats = await service.getImageStats('proj-1', 'user-1');

    expect(stats.byStatus.no_segmentation).toBe(0);
    expect(stats.byStatus.queued).toBe(0);
    expect(stats.totalImages).toBe(1);
  });

  it('returns all-zero stats for a project with no images', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(mockProject);
    mockImageStatsRows([]);

    const stats = await service.getImageStats('proj-1', 'user-1');

    expect(stats.totalImages).toBe(0);
    expect(stats.totalSize).toBe(0);
    expect(Object.values(stats.byStatus).every(v => v === 0)).toBe(true);
    expect(Object.keys(stats.byMimeType)).toHaveLength(0);
  });

  it('throws forbidden when project not accessible', async () => {
    prismaMock.project.findFirst.mockResolvedValueOnce(null);

    await expect(service.getImageStats('bad-project', 'user-1')).rejects.toThrow(
      'Access denied to this project'
    );
  });
});

// ─── updateSegmentationStatus (permission + WebSocket emit gating) ───────────

describe('ImageService — updateSegmentationStatus', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
    prismaMock.image.update.mockResolvedValue(makeImage());
  });

  it('updates status without a permission check when userId is omitted', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());

    await service.updateSegmentationStatus('img-1', 'segmented');

    expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.image.update).toHaveBeenCalledWith({
      where: { id: 'img-1' },
      data: { segmentationStatus: 'segmented' },
    });
  });

  it('performs the ownership check when userId is provided', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());

    await service.updateSegmentationStatus('img-1', 'processing', 'user-1');

    expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { email: true },
    });
    expect(prismaMock.image.update).toHaveBeenCalled();
  });

  it('throws forbidden (no userId) when the image is not found', async () => {
    prismaMock.image.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.updateSegmentationStatus('bad-image', 'segmented')
    ).rejects.toThrow('Access denied');
  });

  describe('restricted to the statuses it may replace', () => {
    it('writes it conditionally, in one statement', async () => {
      prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());
      prismaMock.image.updateMany.mockResolvedValueOnce({ count: 1 });
      const segmentationAt = new Date('2026-12-01T10:00:00.000Z');
      await service.updateSegmentationStatus('img-1', 'segmented', undefined, {
        from: ['no_segmentation', 'failed'],
        segmentationAt,
      });
      expect(prismaMock.image.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'img-1',
          segmentationStatus: { in: ['no_segmentation', 'failed'] },
          segmentation: { updatedAt: segmentationAt },
        },
        data: { segmentationStatus: 'segmented' },
      });
      expect(prismaMock.image.update).not.toHaveBeenCalled();
    });

    it('announces nothing when the status had moved', async () => {
      prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
      prismaMock.image.findFirst.mockResolvedValueOnce(makeImage());
      prismaMock.image.updateMany.mockResolvedValueOnce({ count: 0 });
      const emit = vi.spyOn(
        service as unknown as { emitProjectStatsUpdate: () => Promise<void> },
        'emitProjectStatsUpdate'
      );
      await service.updateSegmentationStatus('img-1', 'segmented', 'user-1', {
        from: ['no_segmentation'],
        segmentationAt: new Date(),
      });
      expect(emit).not.toHaveBeenCalled();
    });
  });

  it('throws notFound (with userId) when the user is not found', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.updateSegmentationStatus('img-1', 'queued', 'user-ghost')
    ).rejects.toThrow('not found');
  });

  it('throws forbidden (with userId) when the image is not accessible', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: 'u@test.com' });
    prismaMock.image.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.updateSegmentationStatus('img-1', 'queued', 'user-1')
    ).rejects.toThrow('Access denied');
  });

  describe('WebSocket emit gating', () => {
    const baseImage = makeImage({ id: 'img-ws', projectId: 'proj-ws' });
    beforeEach(() => {
      prismaMock.image.findFirst.mockResolvedValue(baseImage);
      prismaMock.image.update.mockResolvedValue({
        ...baseImage,
        segmentationStatus: 'segmented',
      });
      prismaMock.user.findUnique.mockResolvedValue({ email: 'u@test.com' });
    });

    it.each(['segmented', 'failed', 'no_segmentation'] as const)(
      'emits a project stats update for status %s',
      async status => {
        prismaMock.image.count.mockResolvedValueOnce(5).mockResolvedValueOnce(3);

        await service.updateSegmentationStatus('img-ws', status, 'user-1');

        expect(wsInstanceMock.emitToUser).toHaveBeenCalled();
        expect(wsInstanceMock.broadcastProjectUpdate).toHaveBeenCalled();
      }
    );

    it.each(['queued', 'processing'] as const)(
      'does NOT emit a project stats update for status %s',
      async status => {
        await service.updateSegmentationStatus('img-ws', status, 'user-1');

        expect(wsInstanceMock.emitToUser).not.toHaveBeenCalled();
        expect(wsInstanceMock.broadcastProjectUpdate).not.toHaveBeenCalled();
      }
    );
  });
});

// ─── reorderImages ────────────────────────────────────────────────────────────

describe('ImageService — reorderImages', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
    prismaMock.user.findUnique.mockResolvedValue({ email: 'u@test.com' });
    prismaMock.project.findFirst.mockResolvedValue(mockProject);
  });

  it('throws notFound when the user does not exist', async () => {
    prismaMock.user.findUnique.mockReset();
    prismaMock.user.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.reorderImages('proj-1', 'ghost', ['img-1'], 'all')
    ).rejects.toThrow('not found');
  });

  it('throws forbidden when project not accessible', async () => {
    prismaMock.project.findFirst.mockReset();
    prismaMock.project.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.reorderImages('proj-1', 'user-1', ['img-1'], 'all')
    ).rejects.toThrow('Access denied');
  });

  it("throws when an imageId doesn't belong to the project", async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([{ id: 'img-1' }]);

    await expect(
      service.reorderImages('proj-1', 'user-1', ['img-1', 'img-ghost'], 'all')
    ).rejects.toThrow('do not belong to this project');
  });

  it("throws in 'all' mode when the payload count mismatches the project total", async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([{ id: 'img-1' }, { id: 'img-2' }]);
    prismaMock.image.count.mockResolvedValueOnce(3);

    await expect(
      service.reorderImages('proj-1', 'user-1', ['img-1', 'img-2'], 'all')
    ).rejects.toThrow("mode 'all' requires every project image");
  });

  it("'partial' mode updates listed images and shifts omitted ones to later positions", async () => {
    prismaMock.image.findMany
      .mockResolvedValueOnce([{ id: 'img-a' }, { id: 'img-b' }])
      .mockResolvedValueOnce([{ id: 'img-c' }, { id: 'img-d' }]);
    prismaMock.image.update.mockResolvedValue({});
    prismaMock.$transaction.mockImplementationOnce(async (ops: never) => {
      await Promise.all(ops as unknown as Promise<unknown>[]);
    });

    await service.reorderImages('proj-1', 'user-1', ['img-a', 'img-b'], 'partial');

    expect(prismaMock.$transaction).toHaveBeenCalledOnce();
    const byId = Object.fromEntries(
      prismaMock.image.update.mock.calls.map((c: unknown[]) => {
        const arg = c[0] as { where: { id: string }; data: { displayOrder: number } };
        return [arg.where.id, arg.data.displayOrder];
      })
    );
    expect(byId['img-a']).toBe(0);
    expect(byId['img-b']).toBe(1);
    expect(byId['img-c']).toBe(2);
    expect(byId['img-d']).toBe(3);
  });

  it("'all' mode succeeds when the payload count matches the project total", async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([{ id: 'img-1' }, { id: 'img-2' }]);
    prismaMock.image.count.mockResolvedValueOnce(2);
    prismaMock.image.update.mockResolvedValue({});
    prismaMock.$transaction.mockResolvedValue([]);

    await expect(
      service.reorderImages('proj-1', 'user-1', ['img-1', 'img-2'], 'all')
    ).resolves.toBeUndefined();
  });
});

// ─── getVideoFrameForDisplay (private helper — null paths) ───────────────────

describe('ImageService — getVideoFrameForDisplay', () => {
  let service: ImageService;
  beforeEach(() => {
    service = makeService();
  });

  const callGetVideoFrame = (image: Record<string, unknown>) =>
    (
      service as unknown as {
        getVideoFrameForDisplay(image: unknown): Promise<{
          buffer: Buffer;
          mimeType: string;
          filename: string;
        } | null>;
      }
    ).getVideoFrameForDisplay(image);

  it('returns null when isVideoContainer=false and parentVideoId=null', async () => {
    const result = await callGetVideoFrame(
      makeImage({ isVideoContainer: false, parentVideoId: null })
    );
    expect(result).toBeNull();
  });

  it('returns null when the container has an empty channels array', async () => {
    const result = await callGetVideoFrame(
      makeImage({ isVideoContainer: true, channels: [] })
    );
    expect(result).toBeNull();
  });

  it('returns null when the source channel fails the safe-chars regex', async () => {
    const result = await callGetVideoFrame(
      makeImage({
        isVideoContainer: true,
        channels: [{ name: 'chan/../etc/passwd', isSegmentationSource: true }],
      })
    );
    expect(result).toBeNull();
  });

  it('returns null when getImageBuffer throws (storageMock is not a LocalStorageProvider)', async () => {
    const result = await callGetVideoFrame(
      makeImage({
        isVideoContainer: true,
        channels: [{ name: 'DAPI', isSegmentationSource: true }],
      })
    );
    expect(result).toBeNull();
  });

  it('returns null when a frame parentVideoId lookup finds no container', async () => {
    prismaMock.image.findUnique.mockResolvedValueOnce(null);

    const result = await callGetVideoFrame(
      makeImage({ isVideoContainer: false, parentVideoId: 'container-gone' })
    );
    expect(result).toBeNull();
  });
});
