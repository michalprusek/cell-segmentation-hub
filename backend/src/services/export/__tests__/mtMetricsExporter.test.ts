/**
 * Unit tests for mtMetricsExporter.ts
 *
 * Exercises the pure-logic helpers that can run without a real ML service:
 *   - resolveChannelIndices (name / displayName matching, skipped channels)
 *   - detectFileKind       (extension + MIME fallback)
 *   - safeParsePolygons    (valid JSON, bad JSON, non-array)
 *   - CHANNEL_NAME_RE      validation inside computeMTMetrics
 *   - computeMTGeometry    (geometry-only, px→µm conversion)
 *   - computeMTMetrics     (grouping, empty-channels early exit, ML payload
 *                           shape, px→µm conversion on ML response)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

// ---------------------------------------------------------------------------
// Mock config FIRST — it process.exit(1)s when env is incomplete.
// ---------------------------------------------------------------------------
vi.mock('../../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    SEGMENTATION_SERVICE_URL: 'http://ml-mock:8000',
    UPLOAD_DIR: '/app/uploads',
  },
}));

// ---------------------------------------------------------------------------
// Hoist prisma + axios mocks so they're available in factory closures.
// ---------------------------------------------------------------------------
const { prismaMock, axiosPostMock } = vi.hoisted(() => ({
  prismaMock: {
    image: {
      findMany: vi.fn() as ReturnType<typeof vi.fn>,
    },
  },
  axiosPostMock: vi.fn() as ReturnType<typeof vi.fn>,
}));

vi.mock('../../../db/prismaClient', () => ({ prisma: prismaMock }));
vi.mock('axios', () => ({
  default: { post: axiosPostMock },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// ---------------------------------------------------------------------------
// Import after mocks are in place.
// ---------------------------------------------------------------------------
import {
  computeMTMetrics,
  computeMTGeometry,
  type MTMetricsOptions,
  type MTMetricsRow,
} from '../mtMetricsExporter';
import { logger } from '../../../utils/logger';
import { config } from '../../../utils/config';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFrame(
  overrides: Partial<{
    id: string;
    name: string | null;
    parentVideoId: string | null;
    frameIndex: number | null;
    isVideoContainer: boolean;
    segmentation: { polygons: string | null } | null;
  }> = {}
) {
  const id = overrides.id ?? 'frame-1';
  return {
    id,
    // Default the human-readable name to the id so `imageName`-based
    // assertions read the same token the tests pass as `id`.
    name: id,
    parentVideoId: 'video-1',
    frameIndex: 0,
    isVideoContainer: false,
    segmentation: null,
    ...overrides,
  };
}

function polylineJson(
  points: Array<{ x: number; y: number }>,
  extra: Record<string, unknown> = {}
) {
  return JSON.stringify([
    {
      geometry: 'polyline',
      points,
      instanceId: 'inst-abc',
      trackId: 'track-42',
      ...extra,
    },
  ]);
}

const BASE_OPTIONS: MTMetricsOptions = {
  thicknessPx: 3,
  marginMultiplier: 1.5,
  channels: ['DAPI'],
  pixelToMicrometerScale: 0.1,
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('computeMTGeometry', () => {
  it('returns empty array when there are no frames', () => {
    expect(computeMTGeometry([], null)).toEqual([]);
  });

  it('emits rows grouped by video, frame-ascending, regardless of input order', () => {
    const rows = computeMTGeometry(
      [
        makeFrame({ id: 'b2', parentVideoId: 'vidB', frameIndex: 2, segmentation: { polygons: polylineJson([{ x: 0, y: 0 }, { x: 5, y: 0 }]) } }),
        makeFrame({ id: 'a1', parentVideoId: 'vidA', frameIndex: 1, segmentation: { polygons: polylineJson([{ x: 0, y: 0 }, { x: 5, y: 0 }]) } }),
        makeFrame({ id: 'b0', parentVideoId: 'vidB', frameIndex: 0, segmentation: { polygons: polylineJson([{ x: 0, y: 0 }, { x: 5, y: 0 }]) } }),
        makeFrame({ id: 'a0', parentVideoId: 'vidA', frameIndex: 0, segmentation: { polygons: polylineJson([{ x: 0, y: 0 }, { x: 5, y: 0 }]) } }),
      ],
      null
    );
    // vidA (frame 0, 1) then vidB (frame 0, 2).
    expect(rows.map(r => `${r.imageName}@${r.frameIndex}`)).toEqual([
      'a0@0',
      'a1@1',
      'b0@0',
      'b2@2',
    ]);
  });

  it('skips video containers and frames without parentVideoId / frameIndex', () => {
    const rows = computeMTGeometry(
      [
        makeFrame({ isVideoContainer: true }),
        makeFrame({ parentVideoId: null }),
        makeFrame({ frameIndex: null }),
      ],
      null
    );
    expect(rows).toHaveLength(0);
  });

  it('skips frames with no segmentation data', () => {
    const rows = computeMTGeometry([makeFrame({ segmentation: null })], 0.5);
    expect(rows).toHaveLength(0);
  });

  it('resolves the mtType label id to the class name via the palette', () => {
    const rows = computeMTGeometry(
      [
        makeFrame({
          segmentation: {
            polygons: polylineJson(
              [
                { x: 0, y: 0 },
                { x: 5, y: 0 },
              ],
              { mtType: 'mt_type_a' }
            ),
          },
        }),
      ],
      null,
      new Map([['mt_type_a', 'alpha-tubulin']])
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].mtType).toBe('alpha-tubulin');
  });

  it('leaves mtType blank for an untyped polyline or unknown label id', () => {
    const untyped = computeMTGeometry(
      [
        makeFrame({
          segmentation: {
            polygons: polylineJson([
              { x: 0, y: 0 },
              { x: 5, y: 0 },
            ]),
          },
        }),
      ],
      null,
      new Map([['mt_type_a', 'alpha-tubulin']])
    );
    expect(untyped[0].mtType).toBe('');

    const unknownId = computeMTGeometry(
      [
        makeFrame({
          segmentation: {
            polygons: polylineJson(
              [
                { x: 0, y: 0 },
                { x: 5, y: 0 },
              ],
              { mtType: 'mt_type_missing' }
            ),
          },
        }),
      ],
      null,
      new Map([['mt_type_a', 'alpha-tubulin']])
    );
    expect(unknownId[0].mtType).toBe('');
  });

  it('skips polygons (closed geometry) and only emits polylines', () => {
    const polygons = JSON.stringify([
      {
        geometry: 'polygon',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 0 },
        ],
      },
      {
        geometry: 'polyline',
        points: [
          { x: 0, y: 0 },
          { x: 3, y: 4 },
        ],
      },
    ]);
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons } })],
      null
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].channel).toBe('');
  });

  it('skips polylines with fewer than 2 points', () => {
    const bad = JSON.stringify([
      { geometry: 'polyline', points: [{ x: 0, y: 0 }] },
    ]);
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: bad } })],
      null
    );
    expect(rows).toHaveLength(0);
  });

  it('computes arc-length correctly for a 3-4-5 right triangle polyline', () => {
    // (0,0)→(3,0)→(3,4): segments = 3 + 4 = 7 px
    const pts = [
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 4 },
    ];
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: polylineJson(pts) } })],
      null
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].lengthPx).toBeCloseTo(7, 5);
  });

  it('converts px→µm when scale is provided', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ];
    const scale = 0.25;
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: polylineJson(pts) } })],
      scale
    );
    expect(rows[0].lengthPx).toBeCloseTo(10, 5);
    expect(rows[0].lengthUm).toBeCloseTo(2.5, 5);
  });

  it('leaves lengthUm as null when scale is null', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
    ];
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: polylineJson(pts) } })],
      null
    );
    expect(rows[0].lengthUm).toBeNull();
  });

  it('sets intensity columns to null (geometry-only row)', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: polylineJson(pts) } })],
      null
    );
    const r = rows[0];
    expect(r.areaPx).toBeNull();
    expect(r.areaUm2).toBeNull();
    expect(r.pixelCount).toBeNull();
    expect(r.sumIntensity).toBeNull();
    expect(r.meanIntensity).toBeNull();
    expect(r.stdIntensity).toBeNull();
    expect(r.medianBackground).toBeNull();
    expect(r.signalMinusBackground).toBeNull();
  });

  it('uses trackId / instanceId from the polygon, falling back to generated id', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    const withIds = JSON.stringify([
      {
        geometry: 'polyline',
        points: pts,
        instanceId: 'my-inst',
        trackId: 'my-track',
      },
    ]);
    const withoutIds = JSON.stringify([{ geometry: 'polyline', points: pts }]);

    const [r1] = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: withIds } })],
      null
    );
    expect(r1.instanceId).toBe('my-inst');
    expect(r1.trackId).toBe('my-track');

    const [r2] = computeMTGeometry(
      [makeFrame({ id: 'abcd1234', segmentation: { polygons: withoutIds } })],
      null
    );
    expect(r2.instanceId).toMatch(/^mt_abcd1234/);
    expect(r2.trackId).toBeNull();
  });

  it('labels instances MT1, MT2, … in first-appearance order', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    // Two distinct instances plus a polyline with no instanceId.
    const seg = JSON.stringify([
      { geometry: 'polyline', points: pts, instanceId: 'inst-a' },
      { geometry: 'polyline', points: pts, instanceId: 'inst-b' },
      { geometry: 'polyline', points: pts },
    ]);
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: seg } })],
      null
    );
    expect(rows).toHaveLength(3);
    expect(rows[0].label).toBe('MT1');
    expect(rows[1].label).toBe('MT2');
    // No instanceId → no badge on the image → empty label in metrics.
    expect(rows[2].label).toBe('');
  });

  it('reuses the same MT label for repeated segments of one instance', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    // Instance "inst-a" appears in two rows (e.g. head + tail); both share MT1.
    const seg = JSON.stringify([
      { geometry: 'polyline', points: pts, instanceId: 'inst-a' },
      { geometry: 'polyline', points: pts, instanceId: 'inst-b' },
      { geometry: 'polyline', points: pts, instanceId: 'inst-a' },
    ]);
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: seg } })],
      null
    );
    expect(rows.map(r => r.label)).toEqual(['MT1', 'MT2', 'MT1']);
  });

  it('emits one row per polyline across multiple frames', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    const seg = { polygons: polylineJson(pts) };
    const frames = [
      makeFrame({ id: 'f1', frameIndex: 0, segmentation: seg }),
      makeFrame({ id: 'f2', frameIndex: 1, segmentation: seg }),
    ];
    const rows = computeMTGeometry(frames, null);
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.frameIndex)).toEqual([0, 1]);
  });
});

// ---------------------------------------------------------------------------
// computeMTMetrics — logic paths that do NOT hit the real ML service
// ---------------------------------------------------------------------------

describe('computeMTMetrics — early-exit paths (no ML call)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty array when there are no frame images (all-channels default still needs frames)', async () => {
    // Empty `channels` no longer short-circuits (it now means "all channels");
    // an empty FRAME list is what makes this a no-op with no ML call.
    const result = await computeMTMetrics([], 'proj-1', {
      ...BASE_OPTIONS,
      channels: [],
    });
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('throws on invalid channel name (special chars)', async () => {
    await expect(
      computeMTMetrics([makeFrame()], 'proj-1', {
        ...BASE_OPTIONS,
        channels: ['bad channel!'],
      })
    ).rejects.toThrow(/Invalid channel name/);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('throws on channel name exceeding 64 characters', async () => {
    const tooLong = 'a'.repeat(65);
    await expect(
      computeMTMetrics([makeFrame()], 'proj-1', {
        ...BASE_OPTIONS,
        channels: [tooLong],
      })
    ).rejects.toThrow(/Invalid channel name/);
  });

  it('returns empty array when all images are video containers', async () => {
    const result = await computeMTMetrics(
      [makeFrame({ isVideoContainer: true })],
      'proj-1',
      BASE_OPTIONS
    );
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('returns empty array when no image has a parentVideoId', async () => {
    const result = await computeMTMetrics(
      [makeFrame({ parentVideoId: null })],
      'proj-1',
      BASE_OPTIONS
    );
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('returns empty array when container DB row is missing', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([]);
    const result = await computeMTMetrics(
      [makeFrame()],
      'proj-1',
      BASE_OPTIONS
    );
    expect(result.rows).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('skips container when fileKind cannot be detected', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        id: 'video-1',
        originalPath: 'projects/p1/images/video-1/original.avi',
        mimeType: 'video/avi',
        channels: [{ name: 'DAPI' }],
      },
    ]);
    const result = await computeMTMetrics(
      [makeFrame()],
      'proj-1',
      BASE_OPTIONS
    );
    expect(result.rows).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('skips container when channels JSON is empty', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        id: 'video-1',
        originalPath: 'projects/p1/video.nd2',
        mimeType: 'image/nd2',
        channels: [],
      },
    ]);
    const result = await computeMTMetrics(
      [makeFrame()],
      'proj-1',
      BASE_OPTIONS
    );
    expect(result.rows).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('skips container when selected channels do not overlap container channels', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        id: 'video-1',
        originalPath: 'projects/p1/video.nd2',
        mimeType: null,
        channels: [{ name: 'GFP', displayName: 'Green' }],
      },
    ]);
    // 'DAPI' not in the container's channel list
    const result = await computeMTMetrics(
      [makeFrame()],
      'proj-1',
      BASE_OPTIONS
    );
    expect(result.rows).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('skips video when all frames have no polylines', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        id: 'video-1',
        originalPath: 'projects/p1/video.nd2',
        mimeType: null,
        channels: [{ name: 'DAPI' }],
      },
    ]);
    // Frame with polygon (not polyline)
    const polygonOnly = JSON.stringify([
      {
        geometry: 'polygon',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 0 },
        ],
      },
    ]);
    const result = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: polygonOnly } })],
      'proj-1',
      BASE_OPTIONS
    );
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// computeMTMetrics — successful ML call and response mapping
// ---------------------------------------------------------------------------

describe('computeMTMetrics — ML request payload and response mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const containerRow = {
    id: 'video-1',
    originalPath: 'projects/p1/video.nd2',
    mimeType: null,
    channels: [{ name: 'BF' }, { name: 'DAPI' }],
  };

  const frameSeg = polylineJson(
    [
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ],
    { instanceId: 'inst-1', trackId: 'track-7' }
  );

  const mlResponse = {
    data: {
      rows: [
        {
          frame_index: 0,
          image_id: 'frame-1',
          instance_id: 'inst-1',
          track_id: 'track-7',
          channel: 'DAPI',
          length_px: 28.28,
          area_px: 56.56,
          pixel_count: 100,
          sum_intensity: 5000,
          mean_intensity: 50,
          median_intensity: 48,
          std_intensity: 5,
          median_background: 10,
          mean_background: 12,
          signal_minus_background: 40,
        },
      ],
      frames_processed: 1,
      frame_height: 512,
      frame_width: 512,
    },
  };

  it('sends correct ML request payload (path, fileKind, channelIndices, frames)', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    expect(axiosPostMock).toHaveBeenCalledOnce();
    const [url, body] = axiosPostMock.mock.calls[0];

    expect(url).toBe('http://ml-mock:8000/api/v1/mt-metrics');
    expect(body.file_kind).toBe('nd2');
    // 'DAPI' is at index 1 in the container channels array
    expect(body.channel_indices).toEqual([1]);
    expect(body.channel_names).toEqual(['DAPI']);
    expect(body.original_path).toContain('/app/uploads');
    expect(body.original_path).toContain('projects/p1/video.nd2');
    expect(body.thickness_px).toBe(3);
    expect(body.margin_multiplier).toBe(1.5);
  });

  it('empty channels => samples ALL container channels (always-on, no opt-in)', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: [] }
    );

    expect(axiosPostMock).toHaveBeenCalledOnce();
    const [, body] = axiosPostMock.mock.calls[0];
    // Container has [BF, DAPI]; an empty request must sample BOTH, in order.
    expect(body.channel_indices).toEqual([0, 1]);
    expect(body.channel_names).toEqual(['BF', 'DAPI']);
  });

  it('maps channel_summaries (whole-image per-channel totals) from ML', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      { ...containerRow, name: 'video.nd2' },
    ]);
    axiosPostMock.mockResolvedValueOnce({
      data: {
        ...mlResponse.data,
        channel_summaries: [
          {
            channel: 'DAPI',
            total_intensity: 123456,
            mean_intensity: 6.7,
            pixel_count: 18432,
            frames: 3,
          },
        ],
      },
    });

    const { channelSummaries } = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    expect(channelSummaries).toHaveLength(1);
    expect(channelSummaries[0]).toEqual({
      video: 'video.nd2',
      channel: 'DAPI',
      totalIntensity: 123456,
      meanIntensity: 6.7,
      pixelCount: 18432,
      frames: 3,
    });
  });

  it('tolerates an ML response without channel_summaries (stale ML build)', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    axiosPostMock.mockResolvedValueOnce(mlResponse); // no channel_summaries field

    const { channelSummaries } = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    expect(channelSummaries).toEqual([]);
  });

  it('maps ML response rows to MTMetricsRow with px→µm conversion', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    const scale = 0.1;
    const { rows } = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, pixelToMicrometerScale: scale, channels: ['DAPI'] }
    );

    expect(rows).toHaveLength(1);
    const r = rows[0];

    expect(r.frameIndex).toBe(0);
    expect(r.imageName).toBe('frame-1');
    // Label matches the "MT1" badge the visualization draws for this instance.
    expect(r.label).toBe('MT1');
    expect(r.instanceId).toBe('inst-1');
    expect(r.trackId).toBe('track-7');
    expect(r.channel).toBe('DAPI');
    expect(r.lengthPx).toBeCloseTo(28.28, 3);
    expect(r.lengthUm).toBeCloseTo(28.28 * scale, 6);
    expect(r.areaPx).toBeCloseTo(56.56, 3);
    expect(r.areaUm2).toBeCloseTo(56.56 * scale * scale, 6);
    expect(r.pixelCount).toBe(100);
    expect(r.sumIntensity).toBe(5000);
    expect(r.meanIntensity).toBe(50);
    expect(r.medianIntensity).toBe(48);
    expect(r.stdIntensity).toBe(5);
    expect(r.medianBackground).toBe(10);
    expect(r.meanBackground).toBe(12);
    expect(r.signalMinusBackground).toBe(40);
  });

  // Faithfully mirrors the real ML contract: /mt-metrics echoes each polyline's
  // image_id + instance_id back unchanged (mt_metrics.py:415).
  const echoMlResponse = async (
    _url: string,
    body: { frames: Array<{ frame_index: number; polylines: Array<{ image_id: string; instance_id: string }> }> }
  ) => ({
    data: {
      rows: body.frames.flatMap(f =>
        f.polylines.map(pl => ({
          ...mlResponse.data.rows[0],
          frame_index: f.frame_index,
          image_id: pl.image_id,
          instance_id: pl.instance_id,
        }))
      ),
      frames_processed: body.frames.length,
      frame_height: 512,
      frame_width: 512,
    },
  });

  it('leaves the label empty for a polyline with no instanceId (intensity path)', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    // One polyline WITHOUT an instanceId → sent to ML with a synthetic id that
    // is absent from the label map, so the row must come back with label ''.
    const seg = JSON.stringify([
      {
        geometry: 'polyline',
        points: [
          { x: 10, y: 20 },
          { x: 30, y: 40 },
        ],
      },
    ]);
    axiosPostMock.mockImplementationOnce(echoMlResponse);

    const { rows } = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: seg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('');
    expect(rows[0].instanceId).toMatch(/^mt_/);
    // A legitimate empty label must NOT be reported as join drift.
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('label join drift'),
      expect.anything(),
      expect.anything()
    );
  });

  it('joins labels by instance_id regardless of ML row order', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    const seg = JSON.stringify([
      {
        geometry: 'polyline',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        instanceId: 'inst-a',
        trackId: 't-a',
      },
      {
        geometry: 'polyline',
        points: [
          { x: 2, y: 2 },
          { x: 3, y: 3 },
        ],
        instanceId: 'inst-b',
        trackId: 't-b',
      },
    ]);
    // ML returns the rows REVERSED — labels must still resolve by id, proving
    // the join is id-based (not positional).
    axiosPostMock.mockImplementationOnce(async (url: string, body) => {
      const res = await echoMlResponse(url, body);
      res.data.rows.reverse();
      return res;
    });

    const { rows } = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: seg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    const labelById = Object.fromEntries(rows.map(r => [r.instanceId, r.label]));
    expect(labelById['inst-a']).toBe('MT1');
    expect(labelById['inst-b']).toBe('MT2');
  });

  it('warns and blanks the label when ML returns an unsent instance_id', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    // ML returns an instance_id we never sent → genuine join drift.
    axiosPostMock.mockResolvedValueOnce({
      data: {
        rows: [
          {
            ...mlResponse.data.rows[0],
            image_id: 'frame-1',
            instance_id: 'ghost-id',
          },
        ],
        frames_processed: 1,
        frame_height: 512,
        frame_width: 512,
      },
    });

    const { rows } = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    expect(rows[0].label).toBe('');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('label join drift'),
      'mtMetricsExporter',
      expect.objectContaining({ instanceId: 'ghost-id' })
    );
  });

  it('sets lengthUm and areaUm2 to null when scale is null', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    const { rows } = await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, pixelToMicrometerScale: null, channels: ['DAPI'] }
    );

    expect(rows[0].lengthUm).toBeNull();
    expect(rows[0].areaUm2).toBeNull();
  });

  it('re-throws when ML request fails', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    axiosPostMock.mockRejectedValueOnce(new Error('ML timeout'));

    await expect(
      computeMTMetrics(
        [makeFrame({ segmentation: { polygons: frameSeg } })],
        'proj-1',
        { ...BASE_OPTIONS, channels: ['DAPI'] }
      )
    ).rejects.toThrow('ML timeout');
  });

  it('resolves channel by displayName when name does not match', async () => {
    const containerWithDisplayNames = {
      ...containerRow,
      channels: [
        { name: 'ch0', displayName: 'Blue' },
        { name: 'ch1', displayName: 'DAPI' },
      ],
    };
    prismaMock.image.findMany.mockResolvedValueOnce([
      containerWithDisplayNames,
    ]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      // Select by displayName
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    const [, body] = axiosPostMock.mock.calls[0];
    // 'DAPI' matches displayName of ch1 → index 1; canonical name is 'ch1'
    expect(body.channel_indices).toEqual([1]);
    expect(body.channel_names).toEqual(['ch1']);
  });

  it('detects TIFF file kind from extension', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        ...containerRow,
        originalPath: 'projects/p1/video.tiff',
        mimeType: null,
      },
    ]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.file_kind).toBe('tiff');
  });

  it('detects ND2 file kind from mimeType when extension is ambiguous', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        ...containerRow,
        originalPath: 'projects/p1/video.dat',
        mimeType: 'image/nd2',
      },
    ]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.file_kind).toBe('nd2');
  });

  it('includes only frames that have polylines in the payload', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([containerRow]);
    axiosPostMock.mockResolvedValueOnce({
      data: {
        rows: [],
        frames_processed: 1,
        frame_height: 512,
        frame_width: 512,
      },
    });

    const polygonOnly = JSON.stringify([
      {
        geometry: 'polygon',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 0 },
        ],
      },
    ]);

    await computeMTMetrics(
      [
        makeFrame({
          id: 'f1',
          frameIndex: 0,
          segmentation: { polygons: frameSeg },
        }),
        // Frame with only a closed polygon — should NOT appear in payload
        makeFrame({
          id: 'f2',
          frameIndex: 1,
          segmentation: { polygons: polygonOnly },
        }),
      ],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.frames).toHaveLength(1);
    expect(body.frames[0].image_id).toBe('f1');
  });

  it('flattens rows from multiple videos into a single result array', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      { ...containerRow, id: 'video-1' },
      { ...containerRow, id: 'video-2' },
    ]);

    const singleRow = (imageId: string) => ({
      data: {
        rows: [{ ...mlResponse.data.rows[0], image_id: imageId }],
        frames_processed: 1,
        frame_height: 512,
        frame_width: 512,
      },
    });

    axiosPostMock
      .mockResolvedValueOnce(singleRow('frame-a'))
      .mockResolvedValueOnce(singleRow('frame-b'));

    const { rows } = await computeMTMetrics(
      [
        makeFrame({
          id: 'frame-a',
          parentVideoId: 'video-1',
          segmentation: { polygons: frameSeg },
        }),
        makeFrame({
          id: 'frame-b',
          parentVideoId: 'video-2',
          segmentation: { polygons: frameSeg },
        }),
      ],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['DAPI'] }
    );

    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.imageName)).toEqual(['frame-a', 'frame-b']);
  });
});

// ---------------------------------------------------------------------------
// safeParsePolygons — accessed indirectly via computeMTGeometry
// ---------------------------------------------------------------------------

describe('safeParsePolygons (via computeMTGeometry)', () => {
  it('handles null segmentation gracefully', () => {
    expect(() =>
      computeMTGeometry([makeFrame({ segmentation: null })], null)
    ).not.toThrow();
  });

  it('handles malformed JSON gracefully', () => {
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: '{not: valid json' } })],
      null
    );
    expect(rows).toEqual([]);
  });

  it('handles non-array JSON gracefully', () => {
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: '"just a string"' } })],
      null
    );
    expect(rows).toEqual([]);
  });

  it('handles empty array', () => {
    const rows = computeMTGeometry(
      [makeFrame({ segmentation: { polygons: '[]' } })],
      null
    );
    expect(rows).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Sparse channels (a channel the microscope refreshed every N-th frame)
//
// The forward fill from PR #377 redirects the READ path; the original ND2/TIFF
// still holds the constant fill the acquisition software wrote for the frames
// it never exposed. `mt_metrics.py` samples that original, so the export has to
// tell it which frames are gaps — and label the rows it gets back, or a run of
// repeated intensities reads as a genuine flat stretch of a time series.
// ---------------------------------------------------------------------------

describe('computeMTMetrics — sparse channels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const sparseContainer = {
    id: 'video-1',
    name: 'sparse.nd2',
    originalPath: 'projects/p1/video.nd2',
    mimeType: null,
    channels: [
      {
        name: 'IRM',
        type: 'irm',
        sparseSource: true,
        // Acquired on 0 and 3; 1, 2 and 4 read from the previous real frame.
        sparseFill: { '1': 0, '2': 0, '4': 3 },
      },
      { name: 'TIRF_488', type: 'fluorescent' },
    ],
  };

  const denseContainer = {
    id: 'video-1',
    name: 'dense.nd2',
    originalPath: 'projects/p1/video.nd2',
    mimeType: null,
    channels: [{ name: 'IRM' }, { name: 'TIRF_488' }],
  };

  const seg = polylineJson(
    [
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ],
    { instanceId: 'inst-1', trackId: 'track-7' }
  );

  const emptyMlResponse = {
    data: { rows: [], frames_processed: 0, frame_height: 5, frame_width: 5 },
  };

  /** One ML row; `source` defaults to the row's own frame (an ordinary row). */
  const mlRow = (
    frame: number,
    channel: string,
    source: number = frame
  ): Record<string, unknown> => ({
    frame_index: frame,
    image_id: `frame-${frame}`,
    instance_id: 'inst-1',
    track_id: 'track-7',
    channel,
    source_frame_index: source,
    length_px: 28.28,
    area_px: 56,
    pixel_count: 100,
    sum_intensity: 5000,
    mean_intensity: 50,
    median_intensity: 48,
    std_intensity: 5,
    median_background: 10,
    mean_background: 12,
    signal_minus_background: 40,
  });

  const framesIn = (indices: number[]) =>
    indices.map(i =>
      makeFrame({
        id: `frame-${i}`,
        frameIndex: i,
        segmentation: { polygons: seg },
      })
    );

  const allChannels = { ...BASE_OPTIONS, channels: [] };

  it('sends the gap→anchor map for a sparse channel', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([sparseContainer]);
    axiosPostMock.mockResolvedValueOnce(emptyMlResponse);

    await computeMTMetrics(framesIn([0, 1]), 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.sparse_fill).toEqual({ IRM: { '1': 0, '2': 0, '4': 3 } });
  });

  it('omits sparse_fill entirely for a dense container', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([denseContainer]);
    axiosPostMock.mockResolvedValueOnce(emptyMlResponse);

    await computeMTMetrics(framesIn([0, 1]), 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.sparse_fill).toBeUndefined();
  });

  it('drops malformed sparseFill entries rather than forwarding them', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        ...sparseContainer,
        channels: [
          {
            name: 'IRM',
            sparseSource: true,
            sparseFill: {
              '1': 0,
              // Not a frame index, and not a frame index target. `null` is the
              // one that matters: a Number() coercion would send it as frame 0
              // and invent a redirect nothing recorded.
              'not-a-frame': 2,
              '3': -1,
              '5': 'nope',
              '7': null,
              '9': 1.5,
            },
          },
        ],
      },
    ]);
    axiosPostMock.mockResolvedValueOnce(emptyMlResponse);

    await computeMTMetrics(framesIn([0, 1]), 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.sparse_fill).toEqual({ IRM: { '1': 0 } });
  });

  it('ignores sparseFill on a channel not flagged sparseSource', async () => {
    // `sparseSource` is a fact the extractor measured on the source volume.
    // A stray map without it must not silently redirect a real frame's read.
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        ...sparseContainer,
        channels: [{ name: 'IRM', sparseFill: { '1': 0 } }],
      },
    ]);
    axiosPostMock.mockResolvedValueOnce(emptyMlResponse);

    await computeMTMetrics(framesIn([0, 1]), 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.sparse_fill).toBeUndefined();
  });

  it('carries source_frame_index into channelFrameSource per channel', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([sparseContainer]);
    axiosPostMock.mockResolvedValueOnce({
      data: {
        rows: [
          mlRow(0, 'IRM', 0),
          mlRow(0, 'TIRF_488', 0),
          // Frame 1 acquired TIRF but not IRM: only IRM is a repeat.
          mlRow(1, 'IRM', 0),
          mlRow(1, 'TIRF_488', 1),
        ],
        frames_processed: 2,
        frame_height: 5,
        frame_width: 5,
      },
    });

    const { rows } = await computeMTMetrics(
      framesIn([0, 1]),
      'proj-1',
      allChannels
    );

    expect(
      rows.map(r => `${r.frameIndex}/${r.channel}=${r.channelFrameSource}`)
    ).toEqual(['0/IRM=0', '0/TIRF_488=0', '1/IRM=0', '1/TIRF_488=1']);
  });

  it('carries a head gap forward: the stand-in can be a LATER frame', async () => {
    // Gaps before a channel's first exposure read forward from it
    // (`plan_sparse_channels`), so consumers must compare the two columns for
    // equality rather than assume channelFrameSource < frameIndex.
    prismaMock.image.findMany.mockResolvedValueOnce([sparseContainer]);
    axiosPostMock.mockResolvedValueOnce({
      data: {
        rows: [mlRow(0, 'IRM', 2), mlRow(1, 'IRM', 2), mlRow(2, 'IRM', 2)],
        frames_processed: 3,
        frame_height: 5,
        frame_width: 5,
      },
    });

    const { rows } = await computeMTMetrics(
      framesIn([0, 1, 2]),
      'proj-1',
      allChannels
    );

    expect(rows.map(r => r.channelFrameSource)).toEqual([2, 2, 2]);
    expect(rows[0].channelFrameSource).toBeGreaterThan(rows[0].frameIndex);
  });

});

// ---------------------------------------------------------------------------
// Flat-field profiles: read from the container's flat_field.json (a real file
// in a temp UPLOAD_DIR), sent for volume channels only, and the ML's label
// carried into `flatFieldProfile`.
// ---------------------------------------------------------------------------

describe('computeMTMetrics — flat-field profiles', () => {
  const uploadDirBefore = config.UPLOAD_DIR;
  let dir = '';

  beforeEach(async () => {
    vi.clearAllMocks();
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mt-flat-'));
    await fsp.mkdir(path.join(dir, 'projects', 'p1'), { recursive: true });
    (config as { UPLOAD_DIR: string }).UPLOAD_DIR = dir;
  });

  afterEach(async () => {
    (config as { UPLOAD_DIR: string }).UPLOAD_DIR = uploadDirBefore;
    await fsp.rm(dir, { recursive: true, force: true });
  });

  const container = {
    id: 'video-1',
    name: 'movie.nd2',
    originalPath: 'projects/p1/original.nd2',
    mimeType: null,
    channels: [
      { name: 'IRM', type: 'irm' },
      { name: 'TIRF_488', type: 'fluorescent' },
      { name: 'added_561', type: 'fluorescent', pngBacked: true },
    ],
  };

  /** A degree-1 profile as FlatFieldProfile.to_json() writes it. */
  const profile = (overrides: Record<string, unknown> = {}) => ({
    schema: 'spheroseg.flat_field/1',
    id: 'a1b2c3d4e5f6',
    label: 'insol.nd2:488:a1b2c3d4e5f6',
    degree: 1,
    terms: [
      [0, 0],
      [0, 1],
      [1, 0],
    ],
    coefficients: [1, 0.05, -0.05],
    width: 5,
    height: 5,
    offset: 109.5,
    offset_source: 'estimated',
    reference: {
      file: 'insol.nd2',
      channel: '488',
      source: 'uploaded reference',
      offsetPlanes: 3,
    },
    n_fields: 4,
    fit_r2: 0.99,
    corner_over_centre: [0.7, 0.68, 0.66, 0.65],
    signal_above_offset: 820,
    clipped_fraction: 0,
    ...overrides,
  });

  const writeSidecar = (channels: Record<string, unknown>) =>
    fsp.writeFile(
      path.join(dir, 'projects', 'p1', 'flat_field.json'),
      JSON.stringify({
        schema: 'spheroseg.flat_field_sidecar/1',
        createdAt: '2026-12-18T00:00:00Z',
        references: ['insol.nd2'],
        channels,
        skipped: {},
      })
    );

  const seg = polylineJson(
    [
      { x: 1, y: 1 },
      { x: 3, y: 3 },
    ],
    { instanceId: 'inst-1', trackId: 'track-7' }
  );
  const frames = [
    makeFrame({ id: 'frame-0', frameIndex: 0, segmentation: { polygons: seg } }),
  ];
  const allChannels = { ...BASE_OPTIONS, channels: [] };

  const mlRow = (channel: string, flat: string | null | undefined) => ({
    frame_index: 0,
    image_id: 'frame-0',
    instance_id: 'inst-1',
    track_id: 'track-7',
    channel,
    source_frame_index: 0,
    length_px: 2.83,
    area_px: 9,
    pixel_count: 9,
    sum_intensity: 1000,
    mean_intensity: 111,
    median_intensity: 110,
    std_intensity: 3,
    median_background: 100,
    mean_background: 101,
    signal_minus_background: 15.7,
    ...(flat === undefined ? {} : { flat_field_profile: flat }),
  });

  it('sends the profile of a volume channel and labels its rows', async () => {
    await writeSidecar({
      TIRF_488: profile(),
      // Never sent: an added channel was not acquired with the reference.
      added_561: profile(),
    });
    prismaMock.image.findMany.mockResolvedValueOnce([container]);
    axiosPostMock.mockResolvedValueOnce({
      data: {
        rows: [
          mlRow('IRM', null),
          mlRow('TIRF_488', 'insol.nd2:488:a1b2c3d4e5f6'),
        ],
        frames_processed: 1,
        frame_height: 5,
        frame_width: 5,
      },
    });

    const { rows } = await computeMTMetrics(frames, 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(Object.keys(body.flat_field)).toEqual(['TIRF_488']);
    const sent = body.flat_field.TIRF_488;
    // Rebuilt from known keys: the ML recomputes id and label itself.
    expect(sent).not.toHaveProperty('id');
    expect(sent).not.toHaveProperty('label');
    expect(sent).not.toHaveProperty('terms');
    expect(sent).toMatchObject({
      schema: 'spheroseg.flat_field/1',
      degree: 1,
      coefficients: [1, 0.05, -0.05],
      width: 5,
      height: 5,
      offset: 109.5,
      reference: { file: 'insol.nd2', channel: '488' },
    });
    expect(rows.map(r => [r.channel, r.flatFieldProfile])).toEqual([
      ['IRM', null],
      ['TIRF_488', 'insol.nd2:488:a1b2c3d4e5f6'],
    ]);
  });

  it('sends no flat_field without a sidecar, and every row reads null', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([container]);
    // An ML build from before flat-field correction: no such field at all.
    axiosPostMock.mockResolvedValueOnce({
      data: {
        rows: [mlRow('TIRF_488', undefined)],
        frames_processed: 1,
        frame_height: 5,
        frame_width: 5,
      },
    });

    const { rows } = await computeMTMetrics(frames, 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.flat_field).toBeUndefined();
    expect(rows[0].flatFieldProfile).toBeNull();
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('flat_field.json'),
      expect.anything(),
      expect.anything()
    );
  });

  it.each([
    ['too few coefficients', { coefficients: [1, 0.05] }],
    ['a non-finite coefficient', { coefficients: [1, 'x', 0] }],
    ['another schema', { schema: 'spheroseg.flat_field/2' }],
    ['no frame size', { width: 0 }],
  ])('drops a profile with %s and says so', async (_what, bad) => {
    await writeSidecar({ TIRF_488: profile(bad) });
    prismaMock.image.findMany.mockResolvedValueOnce([container]);
    axiosPostMock.mockResolvedValueOnce({
      data: { rows: [], frames_processed: 1, frame_height: 5, frame_width: 5 },
    });

    await computeMTMetrics(frames, 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.flat_field).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('malformed'),
      'ContainerSidecars',
      { channel: 'TIRF_488' }
    );
  });

  it('a sidecar that is not JSON leaves the export uncorrected, loudly', async () => {
    await fsp.writeFile(
      path.join(dir, 'projects', 'p1', 'flat_field.json'),
      '{"schema": "spheroseg.flat_field_sidecar/1", "chan'
    );
    prismaMock.image.findMany.mockResolvedValueOnce([container]);
    axiosPostMock.mockResolvedValueOnce({
      data: { rows: [], frames_processed: 1, frame_height: 5, frame_width: 5 },
    });

    await computeMTMetrics(frames, 'proj-1', allChannels);

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.flat_field).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('WITHOUT flat-field correction'),
      'ContainerSidecars',
      expect.anything()
    );
  });
});
