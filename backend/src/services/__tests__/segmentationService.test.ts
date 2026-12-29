/**
 * segmentationService.test.ts — consolidated core coverage.
 *
 * Merges the former *.gaps, *.gaps3, *.gaps4, *.gaps5, *.batch-fix,
 * *.resolveChannelPath and *.ssot files into one coherent suite organised by
 * concern:
 *   - saveSegmentationResults  (polygon validation / filtering / persistence)
 *   - getSegmentationResults   (single-image read mapping)
 *   - getBatchSegmentationResults
 *   - updateSegmentationResults (manual edit + cross-frame propagation)
 *   - deleteSegmentationResults
 *   - getProjectSegmentationStats
 *   - requestSegmentation       (HTTP error branches)
 *   - requestBatchSegmentation  (result-index alignment + error branches)
 *   - batchProcess
 *   - checkServiceHealth
 *   - resolveChannelPath        (pure channel-path util)
 *   - polygon-field SSOT round-trip
 *
 * Concurrency/pooling lives in *.concurrent; track-ops in *.trackOps; sperm
 * polyline round-trips in *.sperm.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../utils/config', () => ({
  config: {
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    STORAGE_TYPE: 'local',
    STORAGE_LOCAL_PATH: '/tmp/test-storage',
    UPLOAD_DIR: '/tmp/uploads',
    NODE_ENV: 'test',
  },
}));

vi.mock('../../storage/index', () => ({
  getStorageProvider: vi.fn(() => ({
    getBuffer: vi.fn().mockResolvedValue(Buffer.from('fake-image-data')),
    store: vi.fn(),
    saveFile: vi.fn(),
    deleteFile: vi.fn(),
  })),
}));

vi.mock('../previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));
vi.mock('../imageService');

// The cross-frame tracker is fire-and-forget and talks to the ML service;
// stub it so batchProcess's dispatch can be asserted without a network call.
vi.mock('../tracking/trackerService', () => ({
  scheduleTrackingForContainer: vi.fn(),
}));
// The debt write is mocked; which project types owe tracking is the real rule.
vi.mock('../tracking/trackingDebt', async importOriginal => ({
  ...(await importOriginal<typeof import('../tracking/trackingDebt')>()),
  markTrackingOwed: vi.fn(),
}));

// Single hoisted axios client for the HTTP-touching paths (requestSegmentation,
// requestBatchSegmentation, batchProcess, checkServiceHealth).
const { mockHttpClientPost, mockHttpClientGet, mockMlStatusGet } = vi.hoisted(
  () => ({
    mockHttpClientPost: vi.fn(),
    mockHttpClientGet: vi.fn(),
    // GET /api/v1/status, which a client timeout polls before it gives the
    // ML slot back (mlInferenceSlots.ts `drainAbandonedInference`).
    mockMlStatusGet: vi.fn(),
  })
);

const mockHttpClient = {
  get: mockHttpClientGet,
  post: mockHttpClientPost,
  interceptors: {
    request: { use: vi.fn() },
    response: { use: vi.fn() },
  },
};

vi.mock('axios', () => ({
  default: { create: vi.fn(() => mockHttpClient), get: mockMlStatusGet },
}));

import {
  MlRequestRejectedError,
  SegmentationService,
  mlDetailText,
} from '../segmentationService';
import { scheduleTrackingForContainer } from '../tracking/trackerService';
import { markTrackingOwed } from '../tracking/trackingDebt';
import { PermitRevokedError, mlInferenceSlots } from '../mlInferenceSlots';
import { getStorageProvider } from '../../storage/index';
import type { SegmentationPolygon } from '../segmentationService';
import { ImageService } from '../imageService';
import { logger } from '../../utils/logger';
import { resolveChannelPath } from '../../utils/channelPath';
import {
  PolygonValidator,
  OPTIONAL_POLYGON_FIELDS,
} from '../../utils/polygonValidation';

// ─── shared fixtures / helpers ────────────────────────────────────────────────

function makePrisma() {
  const prisma: any = {
    segmentation: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      // The save path's compare-and-set writes run inside an interactive
      // transaction against these.
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn(),
      upsert: vi.fn(),
      create: vi.fn(),
      update: vi.fn(() => ({ __op: 'update' })),
      delete: vi.fn(),
      deleteMany: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
    },
    image: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    project: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
    // Both overloads: an array of ops, or an interactive callback that gets
    // this same mock as its transaction client.
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => unknown)(prisma)
        : Promise.all(arg as unknown[])
    ),
    $queryRaw: vi.fn(),
  };
  return prisma;
}

function makeImageService() {
  return {
    getImageById: vi.fn(),
    updateSegmentationStatus: vi.fn().mockResolvedValue(undefined),
  };
}

function makeService(prisma = makePrisma(), imageService = makeImageService()) {
  const svc = new SegmentationService(
    prisma as unknown as PrismaClient,
    imageService as unknown as ImageService
  );
  return { svc, prisma, imageService };
}

const makePolygon = (
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id: 'poly-1',
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ],
  type: 'external',
  area: 50,
  confidence: 0.9,
  ...overrides,
});

function makeImage(overrides: Record<string, unknown> = {}) {
  return {
    id: 'img-1',
    name: 'test.jpg',
    originalPath: 'projects/p1/images/img-1/original.jpg',
    mimeType: 'image/jpeg',
    width: 100,
    height: 100,
    projectId: 'proj-1',
    parentVideoId: null,
    ...overrides,
  };
}

function makeSegResult(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    polygons: [
      {
        id: 'p1',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 0, y: 10 },
        ],
        type: 'external',
        confidence: 0.9,
        area: 50,
      },
    ],
    polylines: [],
    model_used: 'hrnet',
    threshold_used: 0.5,
    confidence: 0.9,
    processing_time: 200,
    image_size: { width: 100, height: 100 },
    ...overrides,
  };
}

// getProjectSegmentationStats uses server-side aggregation
// (segmentation.aggregate + segmentation.groupBy + a $queryRaw polygon count).
// Derive those mock returns from a flat array of segmentation rows.
function mockSegStatsFromRows(
  prisma: ReturnType<typeof makePrisma>,
  rows: Array<{
    polygons?: string;
    confidence?: number | null;
    model?: string | null;
  }>
) {
  const count = rows.length;
  // Prisma's _avg ignores NULLs: average only the non-null confidences (and
  // return null when there are none). Dividing by all rows would diverge from
  // the real nullable-field aggregate and could hide bugs.
  const confidences = rows
    .map(r => r.confidence)
    .filter((c): c is number => c != null);
  const avgConfidence = confidences.length
    ? confidences.reduce((s, c) => s + c, 0) / confidences.length
    : null;
  prisma.segmentation.aggregate.mockResolvedValue({
    _avg: { confidence: avgConfidence },
    _count: { _all: count },
  });

  const modelCounts = new Map<string, number>();
  for (const r of rows) {
    if (r.model) {
      modelCounts.set(r.model, (modelCounts.get(r.model) ?? 0) + 1);
    }
  }
  prisma.segmentation.groupBy.mockResolvedValue(
    [...modelCounts].map(([model, c]) => ({ model, _count: { _all: c } }))
  );

  const totalPolygons = rows.reduce((s, r) => {
    try {
      const parsed = JSON.parse(r.polygons ?? '[]');
      return s + (Array.isArray(parsed) ? parsed.length : 0);
    } catch {
      return s;
    }
  }, 0);
  prisma.$queryRaw.mockResolvedValue([{ total: BigInt(totalPolygons) }]);
}

// ═══════════════════════════════════════════════════════════════════════════
// saveSegmentationResults — polygon validation / filtering / persistence
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — saveSegmentationResults', () => {
  let svc: SegmentationService;
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc, prisma } = makeService());
    prisma.segmentation.upsert.mockResolvedValue({ id: 'seg-1' });
  });

  const save = (
    polygons: unknown[],
    model = 'hrnet',
    processingTime: number | null = null,
    w: number | null = null,
    h: number | null = null
  ) =>
    svc.saveSegmentationResults(
      'img-1',
      polygons as unknown as SegmentationPolygon[],
      model,
      0.5,
      null,
      processingTime,
      w,
      h,
      'user-1'
    );

  const savedPolys = () =>
    JSON.parse(prisma.segmentation.upsert.mock.calls[0][0].update.polygons);

  it('upserts once with width/height and the requested model', async () => {
    await save([makePolygon()], 'hrnet', 2000, 800, 600);
    expect(prisma.segmentation.upsert).toHaveBeenCalledOnce();
    const call = prisma.segmentation.upsert.mock.calls[0][0];
    expect(call.update.imageWidth).toBe(800);
    expect(call.update.imageHeight).toBe(600);
    expect(call.create.model).toBe('hrnet');
  });

  it('filters out polygons with fewer than 3 points', async () => {
    const bad = makePolygon({
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    });
    const good = makePolygon({ id: 'poly-good' });
    await save([bad, good]);
    const saved = savedPolys();
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('poly-good');
  });

  it('accepts a polyline with exactly 2 points (geometry=polyline minPoints=2)', async () => {
    const twoPointPolyline = makePolygon({
      id: 'line-1',
      geometry: 'polyline',
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ],
    });
    await save([twoPointPolyline], 'sperm');
    const saved = savedPolys();
    expect(saved).toHaveLength(1);
    expect(saved[0].geometry).toBe('polyline');
  });

  it('filters out polygons with invalid point coordinates (NaN)', async () => {
    const nan = makePolygon({
      points: [
        { x: NaN, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ],
    });
    const good = makePolygon({ id: 'poly-ok' });
    await save([nan, good]);
    const saved = savedPolys();
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('poly-ok');
  });

  it('filters out polygons with Infinity coordinates', async () => {
    const inf = makePolygon({
      id: 'inf-poly',
      points: [
        { x: Infinity, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ],
    });
    const good = makePolygon({ id: 'ok-poly' });
    await save([inf, good]);
    const saved = savedPolys();
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('ok-poly');
  });

  it('filters out polygons with an invalid type', async () => {
    const badType = makePolygon({ type: 'unknown' });
    const good = makePolygon({ id: 'good' });
    await save([badType, good]);
    const saved = savedPolys();
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('good');
  });

  it('filters out an internal polygon whose parentIds contains a non-string element', async () => {
    const badInternal = makePolygon({
      id: 'bad-internal',
      type: 'internal',
      parentIds: [42 as unknown as string],
    });
    const good = makePolygon({ id: 'good-ext' });
    await save([badInternal, good]);
    const saved = savedPolys();
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('good-ext');
  });

  it('clears invalid (dangling) parent_id references', async () => {
    const internal = makePolygon({
      id: 'internal-1',
      type: 'internal',
      parentIds: ['does-not-exist'],
    });
    await save([internal]);
    const saved = savedPolys();
    expect(saved[0].parent_id).toBeUndefined();
  });

  it('merges polylines (sperm model) preserving geometry/partClass/instanceId', async () => {
    const polygon = makePolygon({ id: 'closed-1' });
    const polyline = {
      id: 'open-1',
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ],
      type: 'external',
      area: 0,
      confidence: 0.8,
      geometry: 'polyline',
      partClass: 'head',
      instanceId: 'sperm-1',
    };
    await save([polygon, polyline], 'sperm');
    const saved = savedPolys();
    const savedPolyline = saved.find((p: any) => p.id === 'open-1');
    expect(savedPolyline).toBeDefined();
    expect(savedPolyline.geometry).toBe('polyline');
    expect(savedPolyline.partClass).toBe('head');
    expect(savedPolyline.instanceId).toBe('sperm-1');
  });

  it('auto-assigns an id to polygons that arrive without one', async () => {
    const noId = {
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 5, y: 5 },
      ],
      type: 'external',
      area: 12,
      confidence: 0.7,
    };
    await save([noId]);
    expect(savedPolys()[0].id).toBe('polygon_1');
  });

  it('stores zero dimensions when width/height are null', async () => {
    await save([makePolygon()]);
    const call = prisma.segmentation.upsert.mock.calls[0][0];
    expect(call.update.imageWidth).toBe(0);
    expect(call.update.imageHeight).toBe(0);
  });

  it('stores processingTime as null when input is null', async () => {
    await save([makePolygon()]);
    const call = prisma.segmentation.upsert.mock.calls[0][0];
    expect(call.update.processingTime).toBeNull();
    expect(call.create.processingTime).toBeNull();
  });

  it('computes averageConfidence correctly across multiple polygons', async () => {
    await save([
      makePolygon({ id: 'p1', confidence: 1.0 }),
      makePolygon({ id: 'p2', confidence: 0.6 }),
    ]);
    const call = prisma.segmentation.upsert.mock.calls[0][0];
    // averageConfidence = (1.0 + 0.6) / 2 = 0.8
    expect(call.update.confidence).toBeCloseTo(0.8, 5);
    expect(call.create.confidence).toBeCloseTo(0.8, 5);
  });

  it('averageConfidence is 0 when no polygons pass validation', async () => {
    await save([makePolygon({ type: 'bad_type' })]);
    expect(prisma.segmentation.upsert.mock.calls[0][0].create.confidence).toBe(
      0
    );
  });

  it('tells the preview service which image changed', async () => {
    const { previewService } = await import('../previews/previewService');
    const { svc: svc2, prisma: prisma2 } = makeService();
    prisma2.segmentation.upsert.mockResolvedValue({ id: 'seg-1' });

    await svc2.saveSegmentationResults(
      'img-1',
      [makePolygon() as unknown as SegmentationPolygon],
      'hrnet',
      0.5,
      null,
      null,
      100,
      100,
      'user-1'
    );

    expect(vi.mocked(previewService.notifyChanged)).toHaveBeenCalledWith([
      'img-1',
    ]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// getSegmentationResults — single-image read mapping
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — getSegmentationResults', () => {
  const imageId = 'img-get-1';
  const userId = 'user-get-1';
  let svc: SegmentationService;
  let prisma: ReturnType<typeof makePrisma>;
  let imageService: ReturnType<typeof makeImageService>;

  const makeSegRow = (
    polygons: unknown[],
    extra: Record<string, unknown> = {}
  ) => ({
    id: 'seg-row-1',
    imageId,
    polygons: JSON.stringify(polygons),
    model: 'hrnet',
    threshold: 0.5,
    confidence: 0.85,
    processingTime: 3000,
    imageWidth: 1024,
    imageHeight: 768,
    updatedAt: new Date('2026-01-01T12:00:00Z'),
    ...extra,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc, prisma, imageService } = makeService());
    imageService.getImageById.mockResolvedValue({ id: imageId, name: 'test.png' });
  });

  it('an image that is not there, or not the user’s, is a 404', async () => {
    imageService.getImageById.mockResolvedValue(null);
    await expect(
      svc.getSegmentationResults(imageId, userId)
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('returns null and logs debug when no segmentation row exists', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(null);
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result).toBeNull();
    expect(logger.debug).toHaveBeenCalledWith(
      'No segmentation data found for image',
      'SegmentationService',
      { imageId }
    );
  });

  it('returns [] polygons and logs a parse error on malformed JSON', async () => {
    prisma.segmentation.findUnique.mockResolvedValue({
      imageId,
      polygons: 'invalid-json{',
      model: 'hrnet',
      threshold: 0.5,
      confidence: 0.8,
      processingTime: 2000,
      imageWidth: 800,
      imageHeight: 600,
    });
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result).toBeDefined();
    expect(result?.polygons).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to parse polygons JSON',
      expect.any(Error),
      'PolygonValidator',
      expect.objectContaining({ imageId })
    );
  });

  it('preserves trackId and name on polylines (MT cross-frame identity)', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(
      makeSegRow([
        {
          id: 'mt-1',
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
          type: 'external',
          area: 0,
          confidence: 0.9,
          geometry: 'polyline',
          trackId: 'track-abc',
          name: 'MT-1',
        },
      ])
    );
    const poly = (await svc.getSegmentationResults(imageId, userId))!.polygons[0];
    expect(poly.trackId).toBe('track-abc');
    expect(poly.name).toBe('MT-1');
  });

  it('strips _embedding from the response (server-only blob)', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(
      makeSegRow([
        {
          id: 'mt-2',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
          ],
          type: 'external',
          area: 0,
          confidence: 0.9,
          geometry: 'polyline',
          trackId: 'track-xyz',
          _embedding: Array(32).fill(0.1),
        },
      ])
    );
    const poly = (await svc.getSegmentationResults(imageId, userId))!
      .polygons[0] as any;
    expect(poly._embedding).toBeUndefined();
    expect(poly.trackId).toBe('track-xyz');
  });

  it('converts parent_id to a parentIds array', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(
      makeSegRow([
        {
          id: 'int-1',
          points: [
            { x: 0, y: 0 },
            { x: 2, y: 0 },
            { x: 2, y: 2 },
          ],
          type: 'internal',
          area: 4,
          confidence: 0.8,
          parent_id: 'ext-parent-1',
        },
      ])
    );
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result!.polygons[0].parentIds).toEqual(['ext-parent-1']);
  });

  it('propagates partClass and instanceId on polylines (sperm fields)', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(
      makeSegRow([
        {
          id: 's-1',
          points: [
            { x: 0, y: 0 },
            { x: 5, y: 5 },
          ],
          type: 'external',
          area: 0,
          confidence: 0.85,
          geometry: 'polyline',
          partClass: 'head',
          instanceId: 'sperm-42',
        },
      ])
    );
    const poly = (await svc.getSegmentationResults(imageId, userId))!.polygons[0];
    expect(poly.partClass).toBe('head');
    expect(poly.instanceId).toBe('sperm-42');
    expect((poly as any).geometry).toBe('polyline');
  });

  it('surfaces updatedAt as an ISO string (resegment poll)', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(makeSegRow([makePolygon()]));
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result!.updatedAt).toBe('2026-01-01T12:00:00.000Z');
  });

  it('surfaces imageWidth / imageHeight from the DB row', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(makeSegRow([makePolygon()]));
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result!.imageWidth).toBe(1024);
    expect(result!.imageHeight).toBe(768);
    expect(result!.image_size).toEqual({ width: 1024, height: 768 });
  });

  it('returns imageWidth/imageHeight = 0 when the DB values are null', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(
      makeSegRow([makePolygon()], { imageWidth: null, imageHeight: null })
    );
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result!.imageWidth).toBe(0);
    expect(result!.imageHeight).toBe(0);
    expect(result!.image_size).toEqual({ width: 0, height: 0 });
  });

  it('converts processingTime from ms (DB) to seconds (response)', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(
      makeSegRow([makePolygon()], { processingTime: 4500 })
    );
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result!.processing_time).toBe(4.5);
  });

  it('returns processing_time = null when processingTime is null in the DB', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(
      makeSegRow([makePolygon()], { processingTime: null })
    );
    const result = await svc.getSegmentationResults(imageId, userId);
    expect(result!.processing_time).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// getBatchSegmentationResults
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — getBatchSegmentationResults', () => {
  const userId = 'test-user-id';
  const imageIds = ['img-1', 'img-2', 'img-3'];
  let svc: SegmentationService;
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc, prisma } = makeService());
  });

  it('fetches batch segmentation results with valid JSON data', async () => {
    prisma.image.findMany.mockResolvedValue([
      { id: 'img-1' },
      { id: 'img-2' },
      { id: 'img-3' },
    ]);

    const mockPolygons = [
      {
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
        ],
        area: 100,
        confidence: 0.95,
        type: 'external',
      },
    ];

    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-1',
        polygons: JSON.stringify(mockPolygons),
        model: 'hrnet',
        threshold: 0.5,
        confidence: 0.95,
        processingTime: 2500,
        imageWidth: 800,
        imageHeight: 600,
      },
      {
        imageId: 'img-2',
        polygons: JSON.stringify([]),
        model: 'hrnet',
        threshold: 0.5,
        confidence: null,
        processingTime: 1200,
        imageWidth: 1024,
        imageHeight: 768,
      },
    ]);

    const results = await svc.getBatchSegmentationResults(imageIds, userId);

    expect(prisma.image.findMany).toHaveBeenCalledWith({
      where: { id: { in: imageIds }, project: { userId } },
      select: { id: true },
    });
    expect(prisma.segmentation.findMany).toHaveBeenCalledWith({
      where: { imageId: { in: ['img-1', 'img-2', 'img-3'] } },
    });

    expect(results['img-1']).toMatchObject({
      success: true,
      polygons: expect.arrayContaining([
        expect.objectContaining({
          points: mockPolygons[0].points,
          area: mockPolygons[0].area,
          confidence: mockPolygons[0].confidence,
          type: mockPolygons[0].type,
        }),
      ]),
      model_used: 'hrnet',
      threshold_used: 0.5,
      confidence: 0.95,
      processing_time: 2.5,
      image_size: { width: 800, height: 600 },
      imageWidth: 800,
      imageHeight: 600,
    });
    expect(results['img-2']).toEqual({
      success: true,
      polygons: [],
      model_used: 'hrnet',
      threshold_used: 0.5,
      confidence: null,
      processing_time: 1.2,
      image_size: { width: 1024, height: 768 },
      imageWidth: 1024,
      imageHeight: 768,
    });
    expect(results['img-3']).toBeNull();
  });

  it('handles null segmentation results gracefully', async () => {
    prisma.image.findMany.mockResolvedValue([{ id: 'img-1' }, { id: 'img-2' }]);
    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-1',
        polygons: null,
        model: 'hrnet',
        threshold: 0.5,
        confidence: null,
        processingTime: null,
        imageWidth: null,
        imageHeight: null,
      },
    ]);

    const results = await svc.getBatchSegmentationResults(
      ['img-1', 'img-2'],
      userId
    );

    expect(results['img-1']).toEqual({
      success: true,
      polygons: [],
      model_used: 'hrnet',
      threshold_used: 0.5,
      confidence: null,
      processing_time: null,
      image_size: { width: 0, height: 0 },
      imageWidth: 0,
      imageHeight: 0,
    });
    expect(results['img-2']).toBeNull();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('handles malformed JSON polygons gracefully', async () => {
    prisma.image.findMany.mockResolvedValue([{ id: 'img-1' }, { id: 'img-2' }]);
    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-1',
        polygons: 'invalid-json{',
        model: 'hrnet',
        threshold: 0.5,
        confidence: 0.8,
        processingTime: 3000,
        imageWidth: 800,
        imageHeight: 600,
      },
      {
        imageId: 'img-2',
        polygons: 'null',
        model: 'unet',
        threshold: 0.3,
        confidence: 0.7,
        processingTime: 2000,
        imageWidth: 1024,
        imageHeight: 768,
      },
    ]);

    const results = await svc.getBatchSegmentationResults(
      ['img-1', 'img-2'],
      userId
    );

    expect(results['img-1']).toEqual({
      success: true,
      polygons: [],
      model_used: 'hrnet',
      threshold_used: 0.5,
      confidence: 0.8,
      processing_time: 3,
      image_size: { width: 800, height: 600 },
      imageWidth: 800,
      imageHeight: 600,
    });
    expect(results['img-2']).toEqual({
      success: true,
      polygons: [],
      model_used: 'unet',
      threshold_used: 0.3,
      confidence: 0.7,
      processing_time: 2,
      image_size: { width: 1024, height: 768 },
      imageWidth: 1024,
      imageHeight: 768,
    });
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to parse polygons JSON',
      expect.any(Error),
      'PolygonValidator',
      expect.objectContaining({ imageId: 'img-1' })
    );
  });

  it('respects user access permissions (inaccessible images absent, accessible-but-unsegmented null)', async () => {
    prisma.image.findMany.mockResolvedValue([{ id: 'img-1' }, { id: 'img-3' }]);
    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-1',
        polygons: JSON.stringify([]),
        model: 'hrnet',
        threshold: 0.5,
        confidence: 0.8,
        processingTime: 1000,
        imageWidth: 800,
        imageHeight: 600,
      },
    ]);

    const results = await svc.getBatchSegmentationResults(imageIds, userId);
    expect(results['img-1']).toBeDefined();
    expect(results['img-2']).toBeUndefined(); // not accessible → absent
    expect(results['img-3']).toBeNull(); // accessible but no segmentation
  });

  it('handles different batch sizes efficiently', async () => {
    prisma.image.findMany.mockResolvedValue([{ id: 'img-1' }]);
    prisma.segmentation.findMany.mockResolvedValue([]);
    let results = await svc.getBatchSegmentationResults(['img-1'], userId);
    expect(Object.keys(results)).toHaveLength(1);

    const largeImageIds = Array.from({ length: 100 }, (_, i) => `img-${i}`);
    prisma.image.findMany.mockResolvedValue(largeImageIds.map(id => ({ id })));
    prisma.segmentation.findMany.mockResolvedValue([]);
    results = await svc.getBatchSegmentationResults(largeImageIds, userId);
    expect(Object.keys(results)).toHaveLength(100);
    Object.values(results).forEach(result => expect(result).toBeNull());
  });

  it('handles an empty imageIds array', async () => {
    prisma.image.findMany.mockResolvedValue([]);
    prisma.segmentation.findMany.mockResolvedValue([]);
    const results = await svc.getBatchSegmentationResults([], userId);
    expect(results).toEqual({});
    expect(prisma.image.findMany).toHaveBeenCalledWith({
      where: { id: { in: [] }, project: { userId } },
      select: { id: true },
    });
  });

  it('propagates database errors (and logs with context)', async () => {
    const databaseError = new Error('Database connection failed');
    prisma.image.findMany.mockRejectedValue(databaseError);

    await expect(
      svc.getBatchSegmentationResults(imageIds, userId)
    ).rejects.toThrow('Database connection failed');
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to batch fetch segmentation results',
      databaseError,
      'SegmentationService',
      { imageCount: 3, userId }
    );
  });

  it('processes complex polygon data (parent_id → parentIds)', async () => {
    const complexPolygons = [
      {
        points: [
          { x: 10.5, y: 20.3 },
          { x: 30.7, y: 25.1 },
          { x: 35.2, y: 45.8 },
          { x: 15.9, y: 40.4 },
        ],
        area: 625.75,
        confidence: 0.92,
        type: 'external',
        parent_id: null,
      },
      {
        points: [
          { x: 20, y: 30 },
          { x: 25, y: 30 },
          { x: 25, y: 35 },
          { x: 20, y: 35 },
        ],
        area: 25,
        confidence: 0.88,
        type: 'internal',
        parent_id: 'polygon-1',
      },
    ];

    prisma.image.findMany.mockResolvedValue([{ id: 'img-1' }]);
    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-1',
        polygons: JSON.stringify(complexPolygons),
        model: 'cbam_resunet',
        threshold: 0.7,
        confidence: 0.9,
        processingTime: 5500,
        imageWidth: 1920,
        imageHeight: 1080,
      },
    ]);

    const results = await svc.getBatchSegmentationResults(['img-1'], userId);
    const resultPolygons = (results['img-1'] as any).polygons;
    expect(resultPolygons).toHaveLength(2);
    expect(resultPolygons[0].points).toHaveLength(4);
    expect(resultPolygons[0].area).toBe(625.75);
    expect(resultPolygons[1].type).toBe('internal');
    expect(resultPolygons[1].parentIds).toEqual(['polygon-1']);
  });

  it('logs debug information on success', async () => {
    prisma.image.findMany.mockResolvedValue([{ id: 'img-1' }]);
    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-1',
        polygons: JSON.stringify([]),
        model: 'hrnet',
        threshold: 0.5,
        confidence: 0.8,
        processingTime: 1000,
        imageWidth: 800,
        imageHeight: 600,
      },
    ]);

    await svc.getBatchSegmentationResults(['img-1'], userId);
    expect(logger.debug).toHaveBeenCalledWith(
      'Batch segmentation results fetched successfully',
      'SegmentationService',
      { requestedImages: 1, accessibleImages: 1, resultsFound: 1 }
    );
  });

  it('preserves trackId and name in the batch response', async () => {
    prisma.image.findMany.mockResolvedValue([{ id: 'img-mt' }]);
    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-mt',
        polygons: JSON.stringify([
          {
            id: 'mt-batch',
            points: [
              { x: 0, y: 0 },
              { x: 5, y: 5 },
            ],
            type: 'external',
            area: 0,
            confidence: 0.9,
            geometry: 'polyline',
            trackId: 'track-batch',
            name: 'MT-batch',
          },
        ]),
        model: 'microtubule',
        threshold: 0.5,
        confidence: 0.9,
        processingTime: null,
        imageWidth: 512,
        imageHeight: 512,
      },
    ]);

    const results = await svc.getBatchSegmentationResults(['img-mt'], userId);
    const poly = (results['img-mt'] as any).polygons[0];
    expect(poly.trackId).toBe('track-batch');
    expect(poly.name).toBe('MT-batch');
  });

  it('strips _embedding from the batch response', async () => {
    prisma.image.findMany.mockResolvedValue([{ id: 'img-emb' }]);
    prisma.segmentation.findMany.mockResolvedValue([
      {
        imageId: 'img-emb',
        polygons: JSON.stringify([
          {
            id: 'poly-emb',
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
            type: 'external',
            area: 0,
            confidence: 0.9,
            geometry: 'polyline',
            trackId: 'track-emb',
            _embedding: [0.1, 0.2, 0.3],
          },
        ]),
        model: 'microtubule',
        threshold: 0.5,
        confidence: 0.9,
        processingTime: 3000,
        imageWidth: 200,
        imageHeight: 200,
      },
    ]);

    const results = await svc.getBatchSegmentationResults(['img-emb'], userId);
    expect((results['img-emb'] as any).polygons[0]._embedding).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// updateSegmentationResults — manual edit + cross-frame propagation
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — updateSegmentationResults', () => {
  const imageId = 'img-upd-1';
  const userId = 'user-upd-1';
  let svc: SegmentationService;
  let prisma: ReturnType<typeof makePrisma>;
  let imageService: ReturnType<typeof makeImageService>;

  const makePolygons = () => [
    {
      id: 'p-1',
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 5, y: 5 },
      ],
      type: 'external' as const,
      area: 12,
      confidence: 0.88,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc, prisma, imageService } = makeService());
    imageService.getImageById.mockResolvedValue({
      id: imageId,
      name: 'test.png',
      projectId: 'proj-1',
      parentVideoId: null,
    });
  });

  it('throws when the image is not found (no access)', async () => {
    imageService.getImageById.mockResolvedValue(null);
    await expect(
      svc.updateSegmentationResults(imageId, makePolygons() as any, userId)
    ).rejects.toThrow('Image not found or no access');
  });

  it('creates a new segmentation row when none exists', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(null);
    prisma.segmentation.create.mockResolvedValue({
      id: 'new-seg-1',
      imageId,
      model: 'manual',
      threshold: 0.5,
      confidence: 0.88,
      imageWidth: null,
      imageHeight: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await svc.updateSegmentationResults(
      imageId,
      makePolygons() as any,
      userId
    );
    expect(prisma.segmentation.create).toHaveBeenCalledOnce();
    expect(prisma.segmentation.create.mock.calls[0][0].data.model).toBe('manual');
    expect(result.status).toBe('completed');
  });

  it('creates a segmentation with dimensions when provided', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(null);
    prisma.segmentation.create.mockResolvedValue({
      id: 'seg-dim',
      imageId,
      model: 'manual',
      threshold: 0.5,
      confidence: 0.88,
      imageWidth: 1024,
      imageHeight: 768,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await svc.updateSegmentationResults(
      imageId,
      makePolygons() as any,
      userId,
      1024,
      768
    );
    const createCall = prisma.segmentation.create.mock.calls[0][0].data;
    expect(createCall.imageWidth).toBe(1024);
    expect(createCall.imageHeight).toBe(768);
    expect(result.imageWidth).toBe(1024);
  });

  it('updates an existing segmentation and runs a transaction', async () => {
    prisma.segmentation.findUnique.mockResolvedValue({
      id: 'existing-seg-1',
      imageId,
      polygons: JSON.stringify([makePolygon()]),
      model: 'hrnet',
      threshold: 0.5,
      confidence: 0.9,
      imageWidth: 800,
      imageHeight: 600,
    });
    prisma.image.findMany.mockResolvedValue([]); // no siblings
    prisma.segmentation.findUniqueOrThrow.mockResolvedValue({
      id: 'existing-seg-1',
      imageId,
      model: 'hrnet',
      threshold: 0.5,
      confidence: 0.88,
      imageWidth: 800,
      imageHeight: 600,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await svc.updateSegmentationResults(
      imageId,
      makePolygons() as any,
      userId
    );
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(result.id).toBe('existing-seg-1');
    expect(result.status).toBe('completed');
  });

  it('converts a parentIds array to parent_id in the DB polygon', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(null);
    prisma.segmentation.create.mockResolvedValue({
      id: 'seg-parent',
      imageId,
      model: 'manual',
      threshold: 0.5,
      confidence: 0.8,
      imageWidth: null,
      imageHeight: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await svc.updateSegmentationResults(
      imageId,
      [
        {
          id: 'int-p',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
          ],
          type: 'internal' as const,
          area: 1,
          confidence: 0.75,
          parentIds: ['ext-id-1'],
        },
      ] as any,
      userId
    );

    const dbPolygons = JSON.parse(
      prisma.segmentation.create.mock.calls[0][0].data.polygons
    );
    expect(dbPolygons[0].parent_id).toBe('ext-id-1');
    expect(dbPolygons[0].parentIds).toBeUndefined();
  });

  it('preserves trackId and name on update (MT cross-frame identity)', async () => {
    prisma.segmentation.findUnique.mockResolvedValue(null);
    prisma.segmentation.create.mockResolvedValue({
      id: 'seg-mt',
      imageId,
      model: 'manual',
      threshold: 0.5,
      confidence: 0.9,
      imageWidth: null,
      imageHeight: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await svc.updateSegmentationResults(
      imageId,
      [
        {
          id: 'mt-poly',
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
          type: 'external' as const,
          area: 0,
          confidence: 0.9,
          geometry: 'polyline' as const,
          trackId: 'track-42',
          name: 'MT-42',
        },
      ] as any,
      userId
    );

    const dbPolygons = JSON.parse(
      prisma.segmentation.create.mock.calls[0][0].data.polygons
    );
    expect(dbPolygons[0].trackId).toBe('track-42');
    expect(dbPolygons[0].name).toBe('MT-42');
  });

  describe('the status of a frame annotated by hand', () => {
    const stored = {
      id: 'seg-1',
      imageId,
      updatedAt: new Date('2026-11-30T10:00:00.000Z'),
      polygons: '[]',
      model: 'spheroid',
      threshold: 0.5,
      confidence: 0,
      imageWidth: 10,
      imageHeight: 10,
    };
    const drawn = [
      {
        id: 'p1',
        points: [
          { x: 0, y: 0 },
          { x: 5, y: 0 },
          { x: 5, y: 5 },
        ],
        type: 'external' as const,
        area: 12,
        confidence: 1,
      },
    ];
    const save = async (segmentationStatus: string, polygons: unknown[]) => {
      imageService.getImageById.mockResolvedValue({
        id: imageId,
        name: 'f.png',
        projectId: 'p',
        parentVideoId: null,
        segmentationStatus,
      });
      prisma.segmentation.findUnique.mockResolvedValue(stored);
      prisma.segmentation.findUniqueOrThrow.mockResolvedValue({
        ...stored,
        createdAt: new Date(),
        updatedAt: storedAt,
      });
      return svc.updateSegmentationResults(imageId, polygons as any, userId);
    };
    // What the database answers the write with.
    const storedAt = new Date('2026-12-01T10:00:07.000Z');

    // The model found nothing (or failed) and left an empty row. The editor
    // loads `segmented` frames only, so without the status what the user drew
    // is gone from the canvas on the next visit. Whatever the status was when
    // the save READ it: a run that failed while the save was on its way leaves
    // `failed` behind. Conditional, so one that is queued or processing keeps
    // its status; that run settles it.
    it.each(['no_segmentation', 'failed', 'queued', 'processing', 'segmented'])(
      'a save of polygons onto a frame read as %s makes it segmented unless a run has it',
      async status => {
        await save(status, drawn);
        expect(imageService.updateSegmentationStatus).toHaveBeenCalledTimes(1);
        expect(imageService.updateSegmentationStatus).toHaveBeenCalledWith(
          imageId,
          'segmented',
          userId,
          {
            from: ['no_segmentation', 'failed'],
            segmentationAt: storedAt,
          }
        );
      }
    );

    it.each(['no_segmentation', 'failed'])(
      'a save of no polygons leaves a %s frame as it is',
      async status => {
        await save(status, []);
        expect(imageService.updateSegmentationStatus).not.toHaveBeenCalled();
      }
    );

    // The polygons are committed by then; reporting the save as failed would
    // make the user repeat it.
    it('a status that cannot be written does not fail the save', async () => {
      imageService.updateSegmentationStatus.mockRejectedValueOnce(
        new Error('db')
      );
      await expect(save('no_segmentation', drawn)).resolves.toEqual(
        expect.objectContaining({ id: 'seg-1' })
      );
    });
  });

  it('propagates track renames and deletes to sibling frames', async () => {
    imageService.getImageById.mockResolvedValue({
      id: imageId,
      name: 'frame.png',
      projectId: 'proj-vid',
      parentVideoId: 'vid-1',
    });

    const previousPolygons = [
      {
        id: 'mt-a',
        trackId: 'track-1',
        name: 'MT-old',
        points: [
          { x: 0, y: 0 },
          { x: 5, y: 5 },
        ],
        type: 'external',
        geometry: 'polyline',
        area: 0,
        confidence: 0.9,
      },
      {
        id: 'mt-b',
        trackId: 'track-2',
        name: 'MT-B',
        points: [
          { x: 1, y: 1 },
          { x: 6, y: 6 },
        ],
        type: 'external',
        geometry: 'polyline',
        area: 0,
        confidence: 0.9,
      },
    ];
    prisma.segmentation.findUnique.mockResolvedValue({
      id: 'seg-vid-1',
      imageId,
      updatedAt: new Date('2026-11-30T10:00:00.000Z'),
      polygons: JSON.stringify(previousPolygons),
      model: 'microtubule',
      threshold: 0.5,
      confidence: 0.9,
      imageWidth: 512,
      imageHeight: 512,
    });

    const siblingPolygons = [
      {
        id: 'sib-a',
        trackId: 'track-1',
        name: 'MT-old',
        points: [
          { x: 2, y: 2 },
          { x: 7, y: 7 },
        ],
        type: 'external',
        geometry: 'polyline',
        area: 0,
        confidence: 0.85,
      },
      {
        id: 'sib-b',
        trackId: 'track-2',
        name: 'MT-B',
        points: [
          { x: 3, y: 3 },
          { x: 8, y: 8 },
        ],
        type: 'external',
        geometry: 'polyline',
        area: 0,
        confidence: 0.85,
      },
    ];
    prisma.image.findMany.mockResolvedValue([
      {
        id: 'sibling-frame-1',
        segmentation: {
          id: 'seg-sib-1',
          polygons: JSON.stringify(siblingPolygons),
        },
      },
    ]);

    // New polygons: track-1 renamed, track-2 deleted.
    const newPolys = [
      {
        id: 'mt-a',
        trackId: 'track-1',
        name: 'MT-renamed',
        points: [
          { x: 0, y: 0 },
          { x: 5, y: 5 },
        ],
        type: 'external' as const,
        geometry: 'polyline' as const,
        area: 0,
        confidence: 0.9,
      },
    ];

    prisma.segmentation.findUniqueOrThrow.mockResolvedValue({
      id: 'seg-vid-1',
      imageId,
      model: 'microtubule',
      threshold: 0.5,
      confidence: 0.9,
      imageWidth: 512,
      imageHeight: 512,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // A save that deletes a track across the video must carry the version it
    // was built on (here: the stored row's).
    const result = await svc.updateSegmentationResults(
      imageId,
      newPolys as any,
      userId,
      undefined,
      undefined,
      '2026-11-30T10:00:00.000Z'
    );

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    // main update + at least one sibling update, both compare-and-set
    expect(
      prisma.segmentation.updateMany.mock.calls.length
    ).toBeGreaterThanOrEqual(2);
    expect(result.id).toBe('seg-vid-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// deleteSegmentationResults
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — deleteSegmentationResults', () => {
  let svc: SegmentationService;
  let prisma: ReturnType<typeof makePrisma>;
  let imageService: ReturnType<typeof makeImageService>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc, prisma, imageService } = makeService());
  });

  it('deletes segmentation and resets image status', async () => {
    imageService.getImageById.mockResolvedValue({ id: 'img-del', name: 'x.png' });
    prisma.segmentation.deleteMany.mockResolvedValue({ count: 1 });

    await svc.deleteSegmentationResults('img-del', 'user-1');
    expect(prisma.segmentation.deleteMany).toHaveBeenCalledWith({
      where: { imageId: 'img-del' },
    });
    expect(imageService.updateSegmentationStatus).toHaveBeenCalledWith(
      'img-del',
      'no_segmentation',
      'user-1'
    );
  });

  it('throws when the image is not found or no access', async () => {
    imageService.getImageById.mockResolvedValue(null);
    await expect(
      svc.deleteSegmentationResults('bad-img', 'user-1')
    ).rejects.toThrow('Image not found or no access');
    expect(prisma.segmentation.deleteMany).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// getProjectSegmentationStats
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — getProjectSegmentationStats', () => {
  let svc: SegmentationService;
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc, prisma } = makeService());
  });

  it('throws when the project is not found', async () => {
    prisma.project.findFirst.mockResolvedValue(null);
    await expect(
      svc.getProjectSegmentationStats('bad-proj', 'user-1')
    ).rejects.toThrow('Project not found or no access');
  });

  it('tallies model usage counts and average confidence', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 'proj-1' });
    prisma.image.count.mockResolvedValue(5);
    mockSegStatsFromRows(prisma, [
      {
        polygons: JSON.stringify([makePolygon(), makePolygon()]),
        confidence: 0.9,
        model: 'hrnet',
      },
      { polygons: JSON.stringify([makePolygon()]), confidence: 0.8, model: 'hrnet' },
      {
        polygons: JSON.stringify([makePolygon()]),
        confidence: 0.7,
        model: 'cbam_resunet',
      },
    ]);

    const stats = await svc.getProjectSegmentationStats('proj-1', 'user-1');
    expect(stats.totalImages).toBe(5);
    expect(stats.processedImages).toBe(3);
    expect(stats.totalPolygons).toBe(4);
    expect(stats.models.hrnet).toBe(2);
    expect(stats.models.cbam_resunet).toBe(1);
    expect(stats.averageConfidence).toBeCloseTo((0.9 + 0.8 + 0.7) / 3, 5);
  });

  it('returns zeros when no segmentation data exists', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 'proj-empty' });
    prisma.image.count.mockResolvedValue(3);
    mockSegStatsFromRows(prisma, []);

    const stats = await svc.getProjectSegmentationStats('proj-empty', 'user-1');
    expect(stats.processedImages).toBe(0);
    expect(stats.totalPolygons).toBe(0);
    expect(stats.averageConfidence).toBe(0);
    expect(stats.models).toEqual({});
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// requestSegmentation — HTTP error branches
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — requestSegmentation HTTP error branches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The ML is free when a timed-out request asks.
    mockMlStatusGet.mockReset();
    mockMlStatusGet.mockResolvedValue({ data: { inference_busy: false } });
  });

  const axiosErr = (extra: Record<string, unknown>) =>
    Object.assign(new Error((extra.message as string) ?? 'err'), {
      isAxiosError: true,
      response: undefined,
      config: {},
      ...extra,
    });

  it('throws "Image not found" when getImageById returns null', async () => {
    const { svc, imageService } = makeService();
    imageService.getImageById.mockResolvedValueOnce(null);
    await expect(
      svc.requestSegmentation({
        imageId: 'img-missing',
        model: 'hrnet',
        threshold: 0.5,
        userId: 'user-1',
      })
    ).rejects.toThrow('Image not found or no access');
  });

  it('throws model incompatibility when the model is not allowed for the project type', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'wound' });
    await expect(
      svc.requestSegmentation({
        imageId: 'img-1',
        model: 'sperm' as never,
        threshold: 0.5,
        userId: 'user-1',
      })
    ).rejects.toThrow(/not compatible with project type/);
  });

  it('throws "ML service unavailable" on ECONNREFUSED', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    mockHttpClientPost.mockRejectedValueOnce(
      axiosErr({ message: 'connection refused', code: 'ECONNREFUSED' })
    );
    await expect(
      svc.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        threshold: 0.5,
        userId: 'user-1',
      })
    ).rejects.toThrow('ML service unavailable');
  });

  it('throws "ML service not responding" on ETIMEDOUT, once the ML is free', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    mockHttpClientPost.mockRejectedValueOnce(
      axiosErr({ message: 'timed out', code: 'ETIMEDOUT' })
    );
    await expect(
      svc.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        threshold: 0.5,
        userId: 'user-1',
      })
    ).rejects.toThrow('ML service not responding');
    expect(mockMlStatusGet).toHaveBeenCalledTimes(1);
    expect(mockMlStatusGet.mock.calls[0]?.[0]).toBe(
      'http://localhost:8000/api/v1/status'
    );
  });

  // The ML judged the REQUEST: the same image gets the same answer every
  // time, so the queue must not retry it, and the reason the user sees is the
  // ML's own detail, verbatim.
  it.each([
    [
      400,
      'The file could not be decoded as an image: OSError',
      'The file could not be decoded as an image: OSError',
    ],
    [
      413,
      {
        error: 'image_too_large',
        width: 9000,
        height: 8000,
        pixels: 72_000_000,
        max_pixels: 64_000_000,
      },
      'The image is 9000 x 8000 px, more than the 64000000 px this model accepts',
    ],
    [415, 'Unsupported media type', 'Unsupported media type'],
    [
      422,
      [{ loc: ['body', 'file'], msg: 'Field required', type: 'missing' }],
      'body.file: Field required',
    ],
  ])(
    'throws MlRequestRejectedError carrying the ML detail for HTTP %i',
    async (status, detail, message) => {
      const { svc, imageService, prisma } = makeService();
      imageService.getImageById.mockResolvedValueOnce(makeImage());
      prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
      mockHttpClientPost.mockRejectedValueOnce(
        axiosErr({
          message: `Request failed with status code ${status}`,
          response: { status, statusText: 'refused', data: { detail } },
        })
      );
      const error = await svc
        .requestSegmentation({
          imageId: 'img-1',
          model: 'hrnet',
          threshold: 0.5,
          userId: 'user-1',
        })
        .catch(e => e);
      expect(error).toBeInstanceOf(MlRequestRejectedError);
      expect(error.status).toBe(status);
      expect(error.message).toBe(message);
    }
  );

  it('names the status when the ML refuses without a detail', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    mockHttpClientPost.mockRejectedValueOnce(
      axiosErr({ response: { status: 400, data: {} } })
    );
    const error = await svc
      .requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        threshold: 0.5,
        userId: 'user-1',
      })
      .catch(e => e);
    expect(error).toBeInstanceOf(MlRequestRejectedError);
    expect(error.message).toBe('The ML service refused the image (HTTP 400)');
  });

  it.each([
    ['a 500', { response: { status: 500, data: { detail: 'oops' } } }],
    ['a 503', { response: { status: 503, data: {} } }],
    [
      'a timeout',
      { code: 'ECONNABORTED', message: 'timeout of 300000ms exceeded' },
    ],
    ['a refused connection', { code: 'ECONNREFUSED' }],
  ])(
    'does NOT call %s a refusal: it may pass on retry',
    async (_label, failure) => {
      const { svc, imageService, prisma } = makeService();
      imageService.getImageById.mockResolvedValueOnce(makeImage());
      prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
      mockHttpClientPost.mockRejectedValueOnce(axiosErr(failure));
      const error = await svc
        .requestSegmentation({
          imageId: 'img-1',
          model: 'hrnet',
          threshold: 0.5,
          userId: 'user-1',
        })
        .catch(e => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(MlRequestRejectedError);
    }
  );

  it('throws "Segmentation service error" for HTTP 500', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    mockHttpClientPost.mockRejectedValueOnce(
      axiosErr({
        message: 'internal error',
        response: {
          status: 500,
          statusText: 'Internal Server Error',
          data: { detail: 'oops' },
        },
      })
    );
    await expect(
      svc.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        threshold: 0.5,
        userId: 'user-1',
      })
    ).rejects.toThrow('Segmentation service error');
  });

  it('throws a generic "Segmentation error" for an unknown (non-axios) error', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    mockHttpClientPost.mockRejectedValueOnce(
      Object.assign(new Error('weird failure'), {
        isAxiosError: false,
        response: undefined,
        config: {},
      })
    );
    await expect(
      svc.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        threshold: 0.5,
        userId: 'user-1',
      })
    ).rejects.toThrow('Segmentation error: weird failure');
  });

  it('logs but does not re-throw when updateSegmentationStatus fails inside the error handler', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    imageService.updateSegmentationStatus
      .mockResolvedValueOnce(undefined) // 'processing'
      .mockRejectedValueOnce(new Error('WS down')); // 'failed' inside catch
    mockHttpClientPost.mockRejectedValueOnce(
      Object.assign(new Error('weird failure'), {
        isAxiosError: false,
        response: undefined,
        config: {},
      })
    );
    // The original segmentation error propagates, not the WS error.
    await expect(
      svc.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        threshold: 0.5,
        userId: 'user-1',
      })
    ).rejects.toThrow('Segmentation error');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// requestBatchSegmentation — result-index alignment + error branches
// ═══════════════════════════════════════════════════════════════════════════

// The queue's watchdog revokes the slot of an attempt that stalled before its
// ML request, and a newer attempt may then hold the image. The old attempt,
// waking up, must not write the image's status over the newer one's.
describe('SegmentationService — an attempt whose ML slot was revoked', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const request = {
    imageId: 'img-1',
    model: 'hrnet' as const,
    threshold: 0.5,
    userId: 'user-1',
  };

  it('requestSegmentation writes nothing and sends nothing', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    const slot = await mlInferenceSlots.acquire();
    slot.release(); // the watchdog

    await expect(
      svc.requestSegmentation(request, { slot })
    ).rejects.toBeInstanceOf(PermitRevokedError);
    expect(imageService.updateSegmentationStatus).not.toHaveBeenCalled();
    expect(mockHttpClientPost).not.toHaveBeenCalled();
  });

  it('requestSegmentation revoked while it read the file: no "failed" over the newer attempt', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValueOnce(makeImage());
    prisma.project.findUnique.mockResolvedValueOnce({ type: 'spheroid' });
    const slot = await mlInferenceSlots.acquire();
    vi.mocked(getStorageProvider).mockReturnValueOnce({
      getBuffer: vi.fn(async () => {
        slot.release(); // the watchdog, while storage was slow
        return Buffer.from('fake-image-data');
      }),
    } as never);

    await expect(
      svc.requestSegmentation(request, { slot })
    ).rejects.toBeInstanceOf(PermitRevokedError);
    // Its 'processing' was written while it still held the slot; nothing
    // after the revocation.
    expect(imageService.updateSegmentationStatus.mock.calls).toEqual([
      ['img-1', 'processing', 'user-1'],
    ]);
    expect(mockHttpClientPost).not.toHaveBeenCalled();
  });

  it('requestBatchSegmentation passes the revocation on instead of failing the images', async () => {
    const { svc } = makeService();
    const slot = await mlInferenceSlots.acquire();
    slot.release();

    await expect(
      svc.requestBatchSegmentation(
        [makeImage()] as never,
        'hrnet',
        0.5,
        false,
        {
          slot,
        }
      )
    ).rejects.toBeInstanceOf(PermitRevokedError);
    expect(mockHttpClientPost).not.toHaveBeenCalled();
  });
});

describe('SegmentationService — requestBatchSegmentation', () => {
  let svc: SegmentationService;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc } = makeService());
  });

  // ── polyline models + honestly-empty results ───────────────────────────────
  // A polyline model (microtubule v5H, sperm) answers with `polygons: []` and
  // its detections under `polylines`. The batch mapper used to gate on
  // `result.success && result.polygons` and then copy only `polygons`, so such
  // a frame came back as a FAILED result with no shapes, and the queue would
  // record a fully segmented frame as `no_segmentation`.
  //
  // Latent, not observed: `BATCH_LIMITS` in queueService caps every model at 1,
  // so `requestBatchSegmentation` is unreachable from the queue today and every
  // item takes the `requestSegmentation` branch (which does keep polylines).
  // These pin the mapper so re-enabling batching cannot silently lose them.

  it('preserves polylines from a polyline model', async () => {
    const images = [makeImage({ id: 'img-mt', originalPath: 'frame.png' })];
    // Shape copied from a live production microtubule row.
    const polyline = {
      id: 'polyline_1',
      points: [
        { x: 447, y: 8 },
        { x: 465, y: 25 },
        { x: 467, y: 25 },
      ],
      type: 'external',
      class: 'microtubule',
      geometry: 'polyline',
      instanceId: 'mt_c1a01b00',
      confidence: 1,
      vertices_count: 3,
    };
    mockHttpClientPost.mockResolvedValueOnce({
      data: {
        results: [
          {
            success: true,
            polygons: [],
            polylines: [polyline],
            model_used: 'microtubule',
            threshold_used: 0.97,
            confidence: 1,
            processing_time: 4.5,
            image_size: { width: 512, height: 512 },
          },
        ],
        processing_time: 4.5,
      },
    });

    const results = await svc.requestBatchSegmentation(
      images as never[],
      'microtubule'
    );

    expect(results[0].success).toBe(true);
    expect(results[0].polylines).toHaveLength(1);
    expect(results[0].polylines?.[0]).toMatchObject({
      geometry: 'polyline',
      instanceId: 'mt_c1a01b00',
      points: [
        { x: 447, y: 8 },
        { x: 465, y: 25 },
        { x: 467, y: 25 },
      ],
    });
    expect(results[0].error).toBeUndefined();
  });

  it('accepts a successful result that carries no polygons key at all', async () => {
    const images = [makeImage({ id: 'img-mt', originalPath: 'frame.png' })];
    mockHttpClientPost.mockResolvedValueOnce({
      data: {
        results: [
          {
            success: true,
            polylines: [],
            model_used: 'microtubule',
            threshold_used: 0.97,
            processing_time: 4.5,
            image_size: { width: 512, height: 512 },
          },
        ],
      },
    });

    const results = await svc.requestBatchSegmentation(
      images as never[],
      'microtubule'
    );

    // A missing key is not a failure. It used to produce
    // `success: false, error: 'No polygons found'`, which the queue then
    // retried three times before marking the image failed.
    expect(results[0].success).toBe(true);
    expect(results[0].polygons).toEqual([]);
    expect(results[0].error).toBeUndefined();
  });

  it('reports an empty-but-successful result as success, not as an error', async () => {
    const images = [makeImage({ id: 'img-blank', originalPath: 'blank.png' })];
    mockHttpClientPost.mockResolvedValueOnce({
      data: {
        results: [
          {
            success: true,
            polygons: [],
            polylines: [],
            model_used: 'hrnet',
            threshold_used: 0.5,
            confidence: null,
            processing_time: 0.2,
            image_size: { width: 100, height: 100 },
          },
        ],
      },
    });

    const results = await svc.requestBatchSegmentation(images as never[]);

    // An image with nothing on it is a completed run.
    expect(results[0].success).toBe(true);
    expect(results[0].polygons).toEqual([]);
    expect(results[0].error).toBeUndefined();
  });

  it('maps results correctly when a middle image is invalid', async () => {
    const images = [
      makeImage({ id: 'img1', originalPath: 'path/to/image1.jpg' }),
      makeImage({ id: 'img2', originalPath: null }), // invalid
      makeImage({ id: 'img3', originalPath: 'path/to/image3.jpg' }),
    ];
    mockHttpClientPost.mockResolvedValueOnce({
      data: {
        results: [
          {
            success: true,
            polygons: [{ points: [[0, 0], [100, 0], [100, 100], [0, 100]] }],
            model_used: 'hrnet',
            threshold_used: 0.5,
            confidence: 0.95,
            processing_time: 0.5,
            image_size: { width: 1024, height: 768 },
          },
          {
            success: true,
            polygons: [{ points: [[50, 50], [150, 50], [150, 150], [50, 150]] }],
            model_used: 'hrnet',
            threshold_used: 0.5,
            confidence: 0.92,
            processing_time: 0.6,
            image_size: { width: 1024, height: 768 },
          },
        ],
        processing_time: 1.1,
      },
    });

    const results = await svc.requestBatchSegmentation(images as never[]);
    expect(results).toHaveLength(3);
    expect(results[0].success).toBe(true);
    expect(results[0].confidence).toBe(0.95);
    expect(results[1].success).toBe(false);
    expect(results[1].polygons).toHaveLength(0);
    expect(results[1].error).toBe('Image skipped or invalid');
    // Third image must get the SECOND ML result, not undefined.
    expect(results[2].success).toBe(true);
    expect(results[2].confidence).toBe(0.92);
  });

  it('maps the last image correctly when the first images are invalid', async () => {
    const images = [
      makeImage({ id: 'img1', originalPath: null }),
      makeImage({ id: 'img2', originalPath: undefined }),
      makeImage({ id: 'img3', originalPath: 'path/to/image3.jpg' }),
    ];
    mockHttpClientPost.mockResolvedValueOnce({
      data: {
        results: [
          {
            success: true,
            polygons: [
              { points: [[0, 0], [100, 0], [100, 100], [0, 100]] },
              { points: [[200, 200], [300, 200], [300, 300], [200, 300]] },
            ],
            model_used: 'hrnet',
            threshold_used: 0.5,
            confidence: 0.98,
            processing_time: 0.8,
            image_size: { width: 1024, height: 768 },
          },
        ],
        processing_time: 0.8,
      },
    });

    const results = await svc.requestBatchSegmentation(images as never[]);
    expect(results).toHaveLength(3);
    expect(results[0].success).toBe(false);
    expect(results[1].success).toBe(false);
    expect(results[2].success).toBe(true);
    expect(results[2].polygons).toHaveLength(2);
    expect(results[2].confidence).toBe(0.98);
    expect(results[2].model_used).toBe('hrnet');
  });

  it('maps mixed valid/invalid images across a larger batch', async () => {
    const images = [
      makeImage({ id: 'img0', originalPath: 'path/0.jpg' }),
      makeImage({ id: 'img1', originalPath: null }),
      makeImage({ id: 'img2', originalPath: 'path/2.jpg' }),
      makeImage({ id: 'img3', originalPath: undefined }),
      makeImage({ id: 'img4', originalPath: 'path/4.jpg' }),
    ];
    mockHttpClientPost.mockResolvedValueOnce({
      data: {
        results: [
          { success: true, polygons: [{ points: [[0, 0]] }], confidence: 0.91 },
          { success: true, polygons: [{ points: [[1, 1]] }], confidence: 0.92 },
          { success: true, polygons: [{ points: [[2, 2]] }], confidence: 0.93 },
        ],
      },
    });

    const results = await svc.requestBatchSegmentation(images as never[]);
    expect(results).toHaveLength(5);
    expect(results[0].confidence).toBe(0.91);
    expect(results[1].success).toBe(false);
    expect(results[2].confidence).toBe(0.92);
    expect(results[3].success).toBe(false);
    expect(results[4].success).toBe(true);
    expect(results[4].confidence).toBe(0.93);
    expect(results[4].polygons).toHaveLength(1);
  });

  it('returns all-failed results when every image is invalid', async () => {
    const images = [
      makeImage({ id: 'img1', originalPath: null }),
      makeImage({ id: 'img2', originalPath: undefined }),
      makeImage({ id: 'img3', originalPath: '' }),
    ];
    mockHttpClientPost.mockResolvedValueOnce({
      data: { results: [], processing_time: 0 },
    });

    const results = await svc.requestBatchSegmentation(images as never[]);
    expect(results).toHaveLength(3);
    results.forEach(result => {
      expect(result.success).toBe(false);
      expect(result.error).toBe('Image skipped or invalid');
    });
  });

  it('returns failed results for all images on an Axios error', async () => {
    const images = [
      makeImage({ id: 'img-1', originalPath: 'p.jpg' }),
      makeImage({ id: 'img-2', originalPath: 'p2.jpg' }),
    ];
    mockHttpClientPost.mockRejectedValueOnce(
      Object.assign(new Error('network error'), {
        isAxiosError: true,
        response: undefined,
        config: {},
      })
    );

    const results = await svc.requestBatchSegmentation(
      images as never[],
      'hrnet',
      0.5,
      true
    );
    expect(results).toHaveLength(2);
    expect(results[0].success).toBe(false);
    expect(results[1].success).toBe(false);
    expect(results[0].error).toBeDefined();
  });

  it('returns failed results on a non-axios error', async () => {
    const images = [makeImage({ id: 'img-1', originalPath: 'p.jpg' })];
    mockHttpClientPost.mockRejectedValueOnce(new Error('generic fail'));
    const results = await svc.requestBatchSegmentation(images as never[]);
    expect(results[0].success).toBe(false);
  });

  it('returns failed results when the ML response lacks data.results', async () => {
    const images = [makeImage({ id: 'img-1', originalPath: 'p.jpg' })];
    mockHttpClientPost.mockResolvedValueOnce({
      data: { notResults: true },
      status: 200,
    });
    const results = await svc.requestBatchSegmentation(images as never[]);
    expect(results).toHaveLength(1);
    expect(results[0].success).toBe(false);
    expect(results[0].error).toBeDefined();
  });

  it('warns and stops when there are more ML results than valid images', async () => {
    const images = [makeImage({ id: 'img-1', originalPath: 'p.jpg' })];
    mockHttpClientPost.mockResolvedValueOnce({
      data: {
        results: [
          {
            success: true,
            polygons: [{ id: 'p1', points: [[0, 0], [1, 0], [0, 1]], type: 'external' }],
            model_used: 'hrnet',
            threshold_used: 0.5,
            confidence: 0.9,
            processing_time: 100,
            image_size: { width: 100, height: 100 },
          },
          {
            success: true,
            polygons: [],
            model_used: 'hrnet',
            threshold_used: 0.5,
            confidence: 0.9,
            processing_time: 100,
            image_size: { width: 100, height: 100 },
          },
        ],
        processing_time: 200,
      },
    });
    const results = await svc.requestBatchSegmentation(images as never[]);
    expect(results).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// batchProcess
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — batchProcess', () => {
  const upsertRow = {
    id: 's1',
    imageId: 'img-1',
    polygons: '[]',
    model: 'hrnet',
    threshold: 0.5,
    confidence: 0.9,
    imageWidth: 100,
    imageHeight: 100,
    createdAt: new Date(),
    updatedAt: new Date(),
    processingTime: 200,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('counts all successes when every image succeeds', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById.mockResolvedValue(makeImage());
    prisma.project.findUnique.mockResolvedValue({ type: 'spheroid' });
    mockHttpClientPost.mockResolvedValue({ data: makeSegResult() });
    prisma.segmentation.upsert.mockResolvedValue(upsertRow);
    installImageTable(prisma, [
      { id: 'img-1', parentVideoId: null },
      { id: 'img-2', parentVideoId: null },
    ]);

    const result = await svc.batchProcess(['img-1', 'img-2'], 'hrnet', 0.5, 'user-1');
    expect(result.successful).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.results).toHaveLength(2);
    expect(result.results[0].success).toBe(true);
  });

  it('increments the failed count when an image is not found', async () => {
    const { svc, imageService, prisma } = makeService();
    imageService.getImageById
      .mockResolvedValueOnce(makeImage())
      .mockResolvedValueOnce(null); // second image not found
    prisma.project.findUnique.mockResolvedValue({ type: 'spheroid' });
    mockHttpClientPost.mockResolvedValue({ data: makeSegResult() });
    prisma.segmentation.upsert.mockResolvedValue(upsertRow);
    installImageTable(prisma, [
      { id: 'img-1', parentVideoId: null },
      { id: 'img-2', parentVideoId: null },
    ]);

    const result = await svc.batchProcess(['img-1', 'img-2'], 'hrnet', 0.5, 'user-1');
    expect(result.successful).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.results[1].success).toBe(false);
    expect(result.results[1].error).toMatch(/Image not found/);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Cross-frame tracking dispatch (regression: editor Resegment lost trackIds)
  //
  // `POST /api/segmentation/batch` — the editor's Resegment button — reaches
  // the model through batchProcess and NOT through the queue, so it never hit
  // queueService's `scheduleTrackingForContainer` call. Measured on production
  // 2026-09-01: the container below came back with 4 polylines per frame and
  // ZERO trackIds through this endpoint, and with 4 stable trackIds through
  // `POST /api/queue/batch`. Without a trackId the editor's "delete whole
  // track" / "propagate forward" / per-track colour all silently degrade to
  // single-frame behaviour.
  //
  // Ids and row shapes below are the real production rows (project
  // 3bcbfdec-606e-4a02-a373-6a023560fa57, type `microtubules`), not invented
  // ones, so the fixture cannot quietly disagree with the table it stands in
  // for.
  // ─────────────────────────────────────────────────────────────────────────
  const MT_CONTAINER_A = '3b032806-bdf0-4d85-997f-8c7212e4c3f8';
  const MT_A_FRAMES = [
    'e4d0cfc1-4baf-4a76-acc9-f06061962138', // frameIndex 0
    '8b6edf6f-cb08-45df-a89a-161a98d13347', // frameIndex 1
    'eb503df0-46df-4ae2-be2b-344afd1e4a49', // frameIndex 2
  ];
  const MT_CONTAINER_B = '0969e275-3b2a-4b07-8943-1bb44c6ad6e4';
  const MT_B_FRAME = '83b15b61-036e-4a23-8531-1fa04a29230a';
  const STANDALONE_IMAGE = '014f1495-2d9e-40db-b7e2-b3bd4e51b55b';

  /**
   * Stand-in for the `images` table that honours BOTH halves of the where
   * clause batchProcess builds. Filtering inside the fake rather than
   * hand-picking the rows is deliberate: if the `parentVideoId: { not: null }`
   * predicate were dropped from the query, a standalone image would leak into
   * the container set here instead of being hidden by a convenient fixture.
   */
  function installImageTable(
    prisma: ReturnType<typeof makePrisma>,
    rows: Array<{ id: string; parentVideoId: string | null }>,
    projectType?: string
  ) {
    prisma.image.findMany.mockImplementation(((args: {
      where?: { id?: { in?: string[] }; parentVideoId?: { not?: unknown } };
    }) => {
      const ids = args?.where?.id?.in;
      const framesOnly = args?.where?.parentVideoId?.not === null;
      return Promise.resolve(
        rows
          .filter(r => (ids ? ids.includes(r.id) : true))
          .filter(r => (framesOnly ? r.parentVideoId !== null : true))
          .map(r => ({
            parentVideoId: r.parentVideoId,
            ...(projectType ? { project: { type: projectType } } : {}),
          }))
      );
    }) as never);
  }

  /** Every image resolves, segments and saves. */
  function installHappyPath(
    prisma: ReturnType<typeof makePrisma>,
    imageService: ReturnType<typeof makeImageService>
  ) {
    imageService.getImageById.mockImplementation(((id: string) =>
      Promise.resolve(makeImage({ id, name: 'twochan.tif (frame 1)' }))) as never);
    prisma.project.findUnique.mockResolvedValue({ type: 'microtubules' });
    mockHttpClientPost.mockResolvedValue({
      data: makeSegResult({ model_used: 'microtubule' }),
    });
    prisma.segmentation.upsert.mockResolvedValue(upsertRow);
  }

  it('schedules tracking once per container, not once per frame', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    installImageTable(prisma, [
      ...MT_A_FRAMES.map(id => ({ id, parentVideoId: MT_CONTAINER_A })),
      { id: MT_B_FRAME, parentVideoId: MT_CONTAINER_B },
    ]);

    await svc.batchProcess(
      [...MT_A_FRAMES, MT_B_FRAME],
      'microtubule',
      0.5,
      'user-1'
    );

    // 4 frames, 2 containers → 2 calls. One call per frame would re-run a
    // multi-minute ML pass three times over on container A.
    expect(vi.mocked(scheduleTrackingForContainer)).toHaveBeenCalledTimes(2);
    const scheduled = vi
      .mocked(scheduleTrackingForContainer)
      .mock.calls.map(c => c[0]);
    expect(new Set(scheduled)).toEqual(
      new Set([MT_CONTAINER_A, MT_CONTAINER_B])
    );
  });

  // An export started while the pass is still to come must wait for it
  // (tracking/trackingDebt.ts): each container's debt is recorded, once,
  // before its pass is scheduled.
  it('records that each microtubule container owes tracking before it schedules it', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    installImageTable(
      prisma,
      [
        ...MT_A_FRAMES.map(id => ({ id, parentVideoId: MT_CONTAINER_A })),
        { id: MT_B_FRAME, parentVideoId: MT_CONTAINER_B },
      ],
      'microtubules'
    );
    vi.mocked(markTrackingOwed).mockClear();

    await svc.batchProcess(
      [...MT_A_FRAMES, MT_B_FRAME],
      'microtubule',
      0.5,
      'user-1'
    );

    const marked = vi.mocked(markTrackingOwed).mock.calls.map(c => c[0]);
    expect(marked.sort()).toEqual([MT_CONTAINER_A, MT_CONTAINER_B].sort());
    // Each container's debt is in place before its own pass is scheduled.
    const order = (fn: unknown, id: string) => {
      const m = (
        fn as { mock: { calls: unknown[][]; invocationCallOrder: number[] } }
      ).mock;
      return m.invocationCallOrder[m.calls.findIndex(c => c[0] === id)];
    };
    for (const id of [MT_CONTAINER_A, MT_CONTAINER_B]) {
      expect(order(markTrackingOwed, id)).toBeLessThan(
        order(scheduleTrackingForContainer, id)
      );
    }
  });

  it('records no debt for a project type the tracker gives no track ids', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    installImageTable(
      prisma,
      [{ id: MT_B_FRAME, parentVideoId: MT_CONTAINER_B }],
      'spheroid'
    );
    prisma.project.findUnique.mockResolvedValue({ type: 'spheroid' });
    mockHttpClientPost.mockResolvedValue({
      data: makeSegResult({ model_used: 'hrnet' }),
    });
    vi.mocked(markTrackingOwed).mockClear();

    await svc.batchProcess([MT_B_FRAME], 'hrnet', 0.5, 'user-1');

    expect(markTrackingOwed).not.toHaveBeenCalled();
    expect(vi.mocked(scheduleTrackingForContainer)).toHaveBeenCalledWith(
      MT_CONTAINER_B
    );
  });

  it('does not schedule tracking for standalone images', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    installImageTable(prisma, [{ id: STANDALONE_IMAGE, parentVideoId: null }]);

    await svc.batchProcess([STANDALONE_IMAGE], 'microtubule', 0.5, 'user-1');

    expect(vi.mocked(scheduleTrackingForContainer)).not.toHaveBeenCalled();
  });

  it('schedules only the container when a batch mixes frames and standalone images', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    installImageTable(prisma, [
      { id: MT_A_FRAMES[0], parentVideoId: MT_CONTAINER_A },
      { id: STANDALONE_IMAGE, parentVideoId: null },
    ]);

    await svc.batchProcess(
      [MT_A_FRAMES[0], STANDALONE_IMAGE],
      'microtubule',
      0.5,
      'user-1'
    );

    expect(vi.mocked(scheduleTrackingForContainer)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(scheduleTrackingForContainer)).toHaveBeenCalledWith(
      MT_CONTAINER_A
    );
  });

  it('still schedules when only some frames of the container succeeded', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    // Middle frame is gone; requestSegmentation throws and marks it 'failed',
    // which trackerService counts as a FINAL status on purpose.
    imageService.getImageById.mockImplementation(((id: string) =>
      Promise.resolve(
        id === MT_A_FRAMES[1] ? null : makeImage({ id })
      )) as never);
    installImageTable(
      prisma,
      MT_A_FRAMES.map(id => ({ id, parentVideoId: MT_CONTAINER_A }))
    );

    const result = await svc.batchProcess(
      MT_A_FRAMES,
      'microtubule',
      0.5,
      'user-1'
    );

    expect(result.successful).toBe(2);
    expect(result.failed).toBe(1);
    expect(vi.mocked(scheduleTrackingForContainer)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(scheduleTrackingForContainer)).toHaveBeenCalledWith(
      MT_CONTAINER_A
    );
  });

  it('does not schedule when every frame of the container failed', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    imageService.getImageById.mockResolvedValue(null);
    installImageTable(
      prisma,
      MT_A_FRAMES.map(id => ({ id, parentVideoId: MT_CONTAINER_A }))
    );

    const result = await svc.batchProcess(
      MT_A_FRAMES,
      'microtubule',
      0.5,
      'user-1'
    );

    // No Segmentation row changed, so the previous pass's trackIds are still
    // the answer — re-running would cost an ML call to re-derive them.
    expect(result.successful).toBe(0);
    expect(vi.mocked(scheduleTrackingForContainer)).not.toHaveBeenCalled();
  });

  it('returns the batch result even when the container lookup fails', async () => {
    const { svc, imageService, prisma } = makeService();
    installHappyPath(prisma, imageService);
    prisma.image.findMany.mockRejectedValue(new Error('connection reset'));

    // The segmentations are already committed; a tracking-dispatch failure
    // must not turn a successful batch into an HTTP 500.
    const result = await svc.batchProcess(
      [MT_A_FRAMES[0]],
      'microtubule',
      0.5,
      'user-1'
    );

    expect(result.successful).toBe(1);
    expect(vi.mocked(scheduleTrackingForContainer)).not.toHaveBeenCalled();
    expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
      expect.stringContaining('cross-frame tracking'),
      expect.any(Error),
      'SegmentationService',
      expect.anything()
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// checkServiceHealth
// ═══════════════════════════════════════════════════════════════════════════

describe('SegmentationService — checkServiceHealth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns false and logs when the HTTP client throws', async () => {
    const { svc } = makeService();
    mockHttpClientGet.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await svc.checkServiceHealth()).toBe(false);
    expect(vi.mocked(logger.error)).toHaveBeenCalled();
  });

  it('returns false when the health response is not "healthy"', async () => {
    const { svc } = makeService();
    mockHttpClientGet.mockResolvedValueOnce({ data: { status: 'degraded' } });
    expect(await svc.checkServiceHealth()).toBe(false);
  });

  it('returns true when the health response says "healthy"', async () => {
    const { svc } = makeService();
    mockHttpClientGet.mockResolvedValueOnce({ data: { status: 'healthy' } });
    expect(await svc.checkServiceHealth()).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// resolveChannelPath — pure channel-path util
// ═══════════════════════════════════════════════════════════════════════════

describe('resolveChannelPath', () => {
  it('returns the original path unchanged when channel is undefined', () => {
    const p = 'projects/p1/images/v1/frames/0010/640_nm.png';
    expect(resolveChannelPath(p, undefined)).toBe(p);
  });

  it('returns the original path unchanged when channel is null', () => {
    const p = 'projects/p1/images/v1/frames/0010/640_nm.png';
    expect(resolveChannelPath(p, null)).toBe(p);
  });

  it('returns the original path unchanged when channel is empty string', () => {
    const p = 'projects/p1/images/v1/frames/0010/640_nm.png';
    expect(resolveChannelPath(p, '')).toBe(p);
  });

  it('swaps the channel segment for a frame path', () => {
    const p = 'projects/p1/images/v1/frames/0010/640_nm.png';
    expect(resolveChannelPath(p, '488_nm')).toBe(
      'projects/p1/images/v1/frames/0010/488_nm.png'
    );
  });

  it('preserves the extension when swapping channels', () => {
    const p = 'projects/p1/images/v1/frames/0050/ch_0.tif';
    expect(resolveChannelPath(p, 'ch_1')).toBe(
      'projects/p1/images/v1/frames/0050/ch_1.tif'
    );
  });

  it('handles multi-digit frame indices', () => {
    const p = 'projects/p1/images/v1/frames/12345/488_nm.png';
    expect(resolveChannelPath(p, '640_nm')).toBe(
      'projects/p1/images/v1/frames/12345/640_nm.png'
    );
  });

  it('is a no-op for non-frame paths (standalone image)', () => {
    const p = 'projects/p1/images/img1/original.png';
    expect(resolveChannelPath(p, '488_nm')).toBe(p);
  });

  it('is a no-op for paths without a /frames/ segment', () => {
    const p = 'projects/p1/images/v1/thumbnail.jpg';
    expect(resolveChannelPath(p, '488_nm')).toBe(p);
  });

  it('regression: the exact path shape we saw in production', () => {
    const p =
      'projects/ff6b0bde-bc68-4b69-ac06-8cb178696494/images/1f43f42e-7c49-4209-aec4-d945840db885/frames/0097/640_nm.png';
    expect(resolveChannelPath(p, '488_nm')).toBe(
      'projects/ff6b0bde-bc68-4b69-ac06-8cb178696494/images/1f43f42e-7c49-4209-aec4-d945840db885/frames/0097/488_nm.png'
    );
  });

  it('only rewrites the last /frames/<n>/ segment', () => {
    const p = 'projects/p1/images/v1/frames/0001/488_nm.png';
    expect(resolveChannelPath(p, '640_nm')).toBe(
      'projects/p1/images/v1/frames/0001/640_nm.png'
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// polygon-field SSOT round-trip
// ═══════════════════════════════════════════════════════════════════════════

describe('polygon-field SSOT round-trip', () => {
  const IMAGE_ID = 'img-ssot-1';
  const USER_ID = 'user-ssot-1';
  let svc: SegmentationService;
  let prisma: ReturnType<typeof makePrisma>;
  let imageService: ReturnType<typeof makeImageService>;

  /** A polygon carrying every optional field plus an _embedding blob. */
  const fullPolygon = (): Record<string, unknown> => ({
    id: 'poly-1',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ],
    type: 'external',
    area: 42,
    confidence: 0.9,
    geometry: 'polyline',
    partClass: 'head',
    instanceId: 'sperm-7',
    trackId: 'track-99',
    name: 'Tail A',
    // The model's own semantic class. `metricsCalculator` separates a
    // microcapsule's membrane from the capsule on exactly this field, so
    // losing it does not merely drop a label: the membrane becomes a measured
    // object and doubles every microcapsule row in the export.
    class: 'membrane',
    complete: true,
    mtType: 'mt-type-3',
    // Which soma a neurite belongs to. Losing it does not degrade a
    // number — it erases the assignment the user corrected by hand.
    somaId: 'polygon_12',
    _embedding: [
      [1, 2, 3],
      [4, 5, 6],
    ],
  });

  beforeEach(() => {
    vi.clearAllMocks();
    ({ svc, prisma, imageService } = makeService());
    imageService.getImageById.mockResolvedValue({
      id: IMAGE_ID,
      projectId: 'proj-1',
      parentVideoId: null,
      originalPath: '/x.png',
    });
    prisma.image.findMany.mockResolvedValue([]);
  });

  it('OPTIONAL_POLYGON_FIELDS registers all metadata fields and NOT _embedding', () => {
    const keys = OPTIONAL_POLYGON_FIELDS.map(f => f.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'partClass',
        'instanceId',
        'trackId',
        'name',
        'class',
        'complete',
        'mtType',
        'somaId',
      ])
    );
    expect(keys).not.toContain('_embedding');
  });

  it('save → getSegmentationResults preserves every optional field and strips _embedding', async () => {
    let storedJson = '';
    prisma.segmentation.upsert.mockImplementation(async (args: any) => {
      storedJson = args.create.polygons;
      return { id: 'seg-1' };
    });

    await svc.saveSegmentationResults(
      IMAGE_ID,
      [fullPolygon() as unknown as SegmentationPolygon],
      'sperm',
      0.5,
      null,
      1000,
      640,
      480,
      USER_ID,
      false
    );

    // The DB JSON carries the optional fields AND _embedding (server-side).
    const stored = JSON.parse(storedJson) as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(1);
    expect(stored[0].partClass).toBe('head');
    expect(stored[0].instanceId).toBe('sperm-7');
    expect(stored[0].trackId).toBe('track-99');
    expect(stored[0].name).toBe('Tail A');
    expect(stored[0].class).toBe('membrane');
    expect(stored[0].geometry).toBe('polyline');
    expect(stored[0]._embedding).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);

    // Serve it back: optional fields survive, _embedding is stripped.
    prisma.segmentation.findUnique.mockResolvedValue({
      polygons: storedJson,
      model: 'sperm',
      threshold: 0.5,
      confidence: 0.9,
      processingTime: 1000,
      imageWidth: 640,
      imageHeight: 480,
      updatedAt: new Date(),
    });

    const served = await svc.getSegmentationResults(IMAGE_ID, USER_ID);
    expect(served).not.toBeNull();
    const p = served!.polygons[0] as Record<string, unknown>;
    expect(p.partClass).toBe('head');
    expect(p.instanceId).toBe('sperm-7');
    expect(p.trackId).toBe('track-99');
    expect(p.name).toBe('Tail A');
    // The read path is where this was lost: the validator builds its output
    // from a whitelist, so a field missing from OPTIONAL_POLYGON_FIELDS is
    // dropped on the way OUT even though the DB still holds it. The editor
    // then saves back what it was served, and the DB loses it too.
    expect(p.class).toBe('membrane');
    expect(p.complete).toBe(true);
    expect(p.mtType).toBe('mt-type-3');
    expect(p.somaId).toBe('polygon_12');
    expect(p.geometry).toBe('polyline');
    expect(p._embedding).toBeUndefined();
  });

  it('updateSegmentationResults → getSegmentationResults round-trips fields, converts parentIds, strips _embedding', async () => {
    let updatedJson = '';
    prisma.segmentation.findUnique.mockResolvedValue({
      id: 'seg-1',
      polygons: '[]',
      model: 'manual',
      threshold: 0.5,
    });
    prisma.segmentation.updateMany.mockImplementation(async (args: any) => {
      updatedJson = args.data.polygons;
      return { count: 1 };
    });
    prisma.segmentation.findUniqueOrThrow.mockResolvedValue({
      id: 'seg-1',
      imageId: IMAGE_ID,
      model: 'manual',
      threshold: 0.5,
      confidence: 0.9,
      imageWidth: 640,
      imageHeight: 480,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const wirePoly = {
      ...fullPolygon(),
      type: 'internal',
      parentIds: ['parent-xyz'],
    };

    await svc.updateSegmentationResults(
      IMAGE_ID,
      [wirePoly as unknown as SegmentationPolygon],
      USER_ID,
      640,
      480
    );

    // DB JSON: parentIds[] collapsed to parent_id, fields + _embedding kept.
    const stored = JSON.parse(updatedJson) as Array<Record<string, unknown>>;
    expect(stored[0].parent_id).toBe('parent-xyz');
    expect(stored[0].parentIds).toBeUndefined();
    expect(stored[0].partClass).toBe('head');
    expect(stored[0].trackId).toBe('track-99');
    expect(stored[0].name).toBe('Tail A');
    expect(stored[0].class).toBe('membrane');
    expect(stored[0]._embedding).toBeDefined();

    // Serve it: parent_id -> parentIds[], _embedding stripped.
    prisma.segmentation.findUnique.mockResolvedValue({
      polygons: updatedJson,
      model: 'manual',
      threshold: 0.5,
      confidence: 0.9,
      processingTime: null,
      imageWidth: 640,
      imageHeight: 480,
      updatedAt: new Date(),
    });

    const served = await svc.getSegmentationResults(IMAGE_ID, USER_ID);
    const p = served!.polygons[0] as Record<string, unknown>;
    expect(p.parentIds).toEqual(['parent-xyz']);
    expect(p.partClass).toBe('head');
    expect(p.trackId).toBe('track-99');
    expect(p.name).toBe('Tail A');
    // THE path this bug was reported on: the user edits a microcapsule
    // segmentation and saves. Before the fix the editor had never been served
    // `class`, so the update wrote it away and the membrane stopped being a
    // membrane — silently, with the export doubling on the next run.
    expect(p.class).toBe('membrane');
    expect((p as { parent_id?: unknown }).parent_id).toBeUndefined();
    expect(p._embedding).toBeUndefined();
  });

  it('validator drops unknown/junk fields from untrusted input (security boundary)', () => {
    const dirty = {
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
      ],
      type: 'external',
      trackId: 'keep-me',
      arbitraryJunk: { nested: true },
      _embedding: [[9, 9, 9]],
    };
    const result = PolygonValidator.validateSinglePolygon(dirty, 0) as Record<
      string,
      unknown
    >;
    expect(result).not.toBeNull();
    expect(result.trackId).toBe('keep-me');
    expect(result.arbitraryJunk).toBeUndefined();
    expect(result._embedding).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// mlDetailText — the ML's `detail`, in the three shapes it comes in
// ═══════════════════════════════════════════════════════════════════════════

describe('mlDetailText', () => {
  it('reads the 500 envelope instead of printing [object Object]', () => {
    expect(
      mlDetailText({ error: 'Inference failed', message: 'CUDA out of memory' })
    ).toBe('Inference failed: CUDA out of memory');
  });

  it('keeps a string, and has nothing to say for an empty one or none', () => {
    expect(mlDetailText('Unknown model')).toBe('Unknown model');
    expect(mlDetailText('  ')).toBeNull();
    expect(mlDetailText(undefined)).toBeNull();
  });

  it('falls back to JSON for an object it does not know', () => {
    expect(mlDetailText({ reason: 'x' })).toBe('{"reason":"x"}');
  });
});
