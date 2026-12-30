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
  computeMTGeometryWithTracks,
  videoPixelScale,
  MT_MAX_VIDEO_UM_PER_PX,
  type MTMetricsOptions,
  type MTMetricsRow,
} from '../mtMetricsExporter';
import { logger } from '../../../utils/logger';
import { config } from '../../../utils/config';

describe('videoPixelScale', () => {
  // Two real ND2 films of one project (2026-12-18): 0.0722 and 0.0731 µm/px.
  it("prefers the video's own pixel size to the export's", () => {
    expect(videoPixelScale(0.0722, 0.0731)).toBe(0.0722);
    expect(videoPixelScale(0.0731, 0.0731)).toBe(0.0731);
  });
  it("fills in the export's scale for a video without a usable one", () => {
    for (const own of [null, undefined, 0, -1, Number.NaN]) {
      expect(videoPixelScale(own, 0.1)).toBe(0.1);
    }
  });
  it('lets a typed scale override every video', () => {
    expect(videoPixelScale(0.0722, 0.1, true)).toBe(0.1);
    // An override without a usable value overrides nothing.
    expect(videoPixelScale(0.0722, null, true)).toBe(0.0722);
    expect(videoPixelScale(0.0722, 0, true)).toBe(0.0722);
  });
  it('is null when neither is known', () => {
    expect(videoPixelScale(null, null)).toBeNull();
    expect(videoPixelScale(undefined, undefined, true)).toBeNull();
  });
  // A TIFF whose only calibration is 72 dpi in inches reads as 352.78 µm/px
  // (extract_tiff_stack.py's resolution-tag fallback): a print resolution,
  // which must not replace the project's or the dialog's microscope scale.
  it("passes over a print resolution for the export's scale", () => {
    const dpi72 = 25_400 / 72;
    expect(videoPixelScale(dpi72, 0.073)).toBe(0.073);
    expect(videoPixelScale(25_400 / 2400, 0.073)).toBe(0.073);
    expect(videoPixelScale(dpi72, null)).toBeNull();
    // The bound itself is still a usable microscope scale.
    expect(videoPixelScale(MT_MAX_VIDEO_UM_PER_PX, 0.073)).toBe(
      MT_MAX_VIDEO_UM_PER_PX
    );
    expect(videoPixelScale(1.6, 0.073)).toBe(1.6);
  });

  // The dialog prefills from the videos' own calibration, so a one-video
  // project of a 72 dpi TIFF sends 352.78 as the prefill: it must not come
  // back in as the fill-in. Typed, it is the user's call.
  it('passes over a print resolution offered as the fill-in, not when typed', () => {
    const dpi72 = 25_400 / 72;
    expect(videoPixelScale(dpi72, dpi72)).toBeNull();
    expect(videoPixelScale(null, dpi72)).toBeNull();
    expect(videoPixelScale(0.0722, dpi72)).toBe(0.0722);
    expect(videoPixelScale(dpi72, dpi72, true)).toBe(dpi72);
  });
});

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

// The global test setup replaces fs/promises with bare mocks. Answering
// `undefined`, `readFile` would describe a container whose sidecars exist and
// cannot be read; by default a container here has none.
const noSidecars = (async (file: unknown) => {
  throw Object.assign(new Error(`ENOENT: ${String(file)}`), { code: 'ENOENT' });
}) as unknown as typeof fsp.readFile;

beforeEach(() => {
  vi.mocked(fsp.readFile).mockImplementation(noSidecars);
});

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
    // The scale those two used, on the row itself.
    expect(r.pixelSizeUm).toBe(scale);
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
    expect(rows[0].pixelSizeUm).toBeNull();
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

  it('takes a machine name before the display name of another channel', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        ...containerRow,
        channels: [
          { name: 'TIRF_488', displayName: 'TIRF_488_2' },
          { name: 'TIRF_488_2', displayName: 'TIRF_488_2' },
        ],
      },
    ]);
    axiosPostMock.mockResolvedValueOnce(mlResponse);

    await computeMTMetrics(
      [makeFrame({ segmentation: { polygons: frameSeg } })],
      'proj-1',
      { ...BASE_OPTIONS, channels: ['TIRF_488_2'] }
    );

    const [, body] = axiosPostMock.mock.calls[0];
    expect(body.channel_indices).toEqual([1]);
    expect(body.channel_names).toEqual(['TIRF_488_2']);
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
// Channels the upload corrected for uneven illumination: named by the
// container's flat_field.json, measured from the stored frames, and stamped
// with the label from that file. `readFile` answers from `files` by absolute
// path and the real reader in containerSidecars.ts parses what it returns.
// ---------------------------------------------------------------------------

describe('computeMTMetrics — channels corrected for uneven illumination', () => {
  const sidecarPath = path.join(
    config.UPLOAD_DIR,
    'projects',
    'p1',
    'flat_field.json'
  );
  const LABEL = 'insol.nd2:488:a1b2c3d4e5f6';
  /** A plane over a 100 x 100 frame: F = 1 + 0.5·xn + 0.1·yn, so by hand
   *  1 + 0.01·(x − 49.5) + 0.002·(y − 49.5) at a sensor pixel. */
  const PROFILE = {
    schema: 'spheroseg.flat_field/1',
    label: LABEL,
    width: 100,
    height: 100,
    degree: 1,
    terms: [
      [0, 0],
      [0, 1],
      [1, 0],
    ],
    coefficients: [1, 0.1, 0.5],
  };
  const lightAt = (x: number, y: number) =>
    1 + 0.01 * (x - 49.5) + 0.002 * (y - 49.5);
  const files = new Map<string, string>();

  beforeEach(() => {
    vi.clearAllMocks();
    files.clear();
    vi.mocked(fsp.readFile).mockImplementation((async (file: unknown) => {
      return files.get(String(file)) ?? noSidecars(String(file));
    }) as unknown as typeof fsp.readFile);
  });

  afterEach(() => {
    // An answer a test queued and did not use must not reach the next one.
    axiosPostMock.mockReset();
  });

  const container = {
    id: 'video-1',
    name: 'movie.nd2',
    originalPath: 'projects/p1/original.nd2',
    mimeType: null,
    frameCount: 1,
    channels: [
      { name: 'IRM', type: 'irm' },
      { name: 'TIRF_488', type: 'fluorescent' },
      { name: 'TIRF_640', type: 'fluorescent' },
      { name: 'added_561', type: 'fluorescent', pngBacked: true },
    ] as Record<string, unknown>[],
  };

  const correct = (...names: string[]) =>
    files.set(
      sidecarPath,
      JSON.stringify({
        schema: 'spheroseg.flat_field_sidecar/2',
        channels: Object.fromEntries(names.map(n => [n, PROFILE])),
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

  const mlRow = (channel: string) => ({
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
  });

  /** Export `container`, the ML answering one row and total per channel. */
  async function run(
    order: string[] = [],
    {
      over = {},
      answer = {},
      options = {},
    }: Record<string, Record<string, unknown>> = {},
    exported = frames
  ) {
    prismaMock.image.findMany.mockResolvedValueOnce([{ ...container, ...over }]);
    axiosPostMock.mockResolvedValueOnce({
      data: {
        rows: order.map(mlRow),
        channel_summaries: order.map(channel => ({
          channel,
          total_intensity: 1,
          mean_intensity: 1,
          pixel_count: 1,
          frames: 1,
        })),
        frames_processed: 1,
        frame_height: PROFILE.height,
        frame_width: PROFILE.width,
        ...answer,
      },
    });
    const result = await computeMTMetrics(exported, 'proj-1', {
      ...BASE_OPTIONS,
      channels: [],
      ...options,
    });
    const [, body, request] = axiosPostMock.mock.calls[0] ?? [];
    return { ...result, body, request };
  }

  it('measures them from the stored frames, the others from the original', async () => {
    // An added channel was never corrected, whatever the file says of its name.
    correct('TIRF_488', 'added_561');
    const { body, rows, channelSummaries, skipped } = await run([
      'IRM',
      'TIRF_640',
      'added_561',
      'TIRF_488',
    ]);

    expect(body).toMatchObject({
      channel_names: ['IRM', 'TIRF_640'],
      channel_indices: [0, 2],
      corrected_channels: ['TIRF_488'],
      png_channels: ['added_561'],
      // Competition pairs them all, in the container's order.
      fluorescent_channels: ['TIRF_488', 'TIRF_640', 'added_561'],
    });
    // The sheet keeps the container's channel order, whatever the ML's.
    expect(rows.map(r => [r.channel, r.flatFieldProfile])).toEqual([
      ['IRM', null],
      ['TIRF_488', LABEL],
      ['TIRF_640', null],
      ['added_561', null],
    ]);
    expect(channelSummaries.map(s => s.channel)).toEqual(
      rows.map(r => r.channel)
    );
    expect(skipped).toEqual([]);
  });

  it('says how much light the microtubule got, for a corrected channel only', async () => {
    correct('TIRF_488', 'added_561');
    const { rows } = await run(['IRM', 'TIRF_488', 'TIRF_640', 'added_561']);
    expect(rows.map(r => r.relativeIllumination)).toEqual([
      null,
      // The line runs from (1, 1) to (3, 3).
      expect.closeTo(lightAt(2, 2), 9),
      null,
      null,
    ]);
  });

  /** The container's shifts: `sums[frame]` of TIRF_488 (registration + drift,
   *  among other channels' own), `drift[frame]` of the whole frame. */
  const shifted = (
    sums: Record<string, number[]>,
    drift: Record<string, number[]> = {}
  ) => {
    const put = (name: string, content: unknown) =>
      files.set(
        path.join(path.dirname(sidecarPath), name),
        JSON.stringify(content)
      );
    put('registration.json', {
      channels: ['IRM', 'TIRF_488', 'TIRF_640'],
      frames: Object.fromEntries(
        Object.entries(sums).map(([t, sum]) => [t, [[9, 9], sum, [7, 7]]])
      ),
    });
    put('drift.json', { applied: drift });
  };

  /** `frames` with one microtubule along the given points on each. */
  const drawn = (...lines: number[][][]) =>
    lines.map((points, t) =>
      makeFrame({
        id: `frame-${t}`,
        frameIndex: t,
        segmentation: {
          polygons: polylineJson(
            points.map(([x, y]) => ({ x, y })),
            { instanceId: 'inst-1', trackId: 'track-7' }
          ),
        },
      })
    );

  it('reads the light at the sensor pixel of the frame that was measured', async () => {
    correct('TIRF_488');
    // Frame 1 is a gap of the channel and shows frame 0's picture, which was
    // stored moved by dy = -20, dx = -30.
    shifted({ '0': [-20, -30], '1': [5, 5] });
    const line = [
      [1, 1],
      [3, 3],
    ];
    const { body, rows } = await run(
      [],
      {
        over: {
          frameCount: 2,
          channels: container.channels.map(c =>
            c.name === 'TIRF_488'
              ? { ...c, sparseSource: true, sparseFill: { '1': 0 } }
              : c
          ),
        },
        answer: {
          rows: [0, 1].map(t => ({
            ...mlRow('TIRF_488'),
            frame_index: t,
            image_id: `frame-${t}`,
            source_frame_index: 0,
          })),
        },
      },
      drawn(line, line)
    );
    // The ML can stand the frame in only when it is told to.
    expect(body.corrected_channels).toEqual(['TIRF_488']);
    expect(body.sparse_fill).toEqual({ TIRF_488: { '1': 0 } });
    expect(rows.map(r => [r.frameIndex, r.channelFrameSource])).toEqual([
      [0, 0],
      [1, 0],
    ]);
    for (const row of rows) {
      expect(row.relativeIllumination).toBeCloseTo(lightAt(32, 22), 9);
    }
  });

  it('leaves out the border of two shifts that cancel out', async () => {
    correct('TIRF_488');
    // Registration +10 in x, then drift -10: the sum is nothing, but the last
    // ten columns are empty.
    shifted({ '0': [0, 0] }, { '0': [0, -10] });
    const { rows } = await run(
      ['TIRF_488'],
      {},
      drawn([
        [29.5, 50],
        [99, 50],
      ])
    );
    // Columns 30 to 89 are left of it.
    expect(rows[0].relativeIllumination).toBeCloseTo(lightAt(59.5, 50), 9);
  });

  it.each(['registration.json', 'drift.json'])(
    'gives no light, and says why, when %s cannot be read',
    async name => {
      correct('TIRF_488');
      shifted({ '0': [1, 1] }, { '0': [1, 1] });
      files.set(path.join(path.dirname(sidecarPath), name), '{"channels": ["I');
      const { rows, skipped } = await run(['TIRF_488', 'added_561'], {
        options: { channels: ['TIRF_488', 'added_561'] },
      });
      expect(rows.map(r => r.meanIntensity)).toEqual([111, 111]);
      expect(rows.map(r => r.relativeIllumination)).toEqual([null, null]);
      expect(skipped).toEqual([
        expect.stringMatching(
          new RegExp(`movie\\.nd2.*of TIRF_488 is blank.*${name}`)
        ),
      ]);
    }
  );

  it('says which channels an unreadable registration.json left without their shift', async () => {
    files.set(
      path.join(path.dirname(sidecarPath), 'registration.json'),
      '{"channels": ["IRM", "TIRF_4'
    );
    const { body, skipped } = await run(['IRM', 'TIRF_488', 'added_561'], {
      options: { channels: ['IRM', 'TIRF_488', 'added_561'] },
    });
    expect(body.channel_offsets).toBeUndefined();
    expect(skipped).toEqual([
      expect.stringMatching(/IRM, TIRF_488 were measured without their shift/),
    ]);
  });

  it('does not ask for the records of the upload when only an added channel is exported', async () => {
    files.set(sidecarPath, '{"schema": "sph');
    files.set(
      path.join(path.dirname(sidecarPath), 'registration.json'),
      '{"channels": ["IRM", "TIRF_4'
    );
    const { rows, skipped } = await run(['added_561'], {
      options: { channels: ['added_561'] },
    });
    expect(rows.map(r => r.channel)).toEqual(['added_561']);
    expect(skipped).toEqual([]);
  });

  it('gives no light for a frame its registration.json leaves out', async () => {
    correct('TIRF_488');
    shifted({ '1': [1, 1] });
    const { rows } = await run(['TIRF_488']);
    expect(rows[0].relativeIllumination).toBeNull();
  });

  it.each([
    ['wider', { frame_width: 120 }],
    ['higher', { frame_height: 120 }],
  ])('gives no light, and says why, when the picture is %s than the profile', async (_what, answer) => {
    correct('TIRF_488');
    const { rows, skipped } = await run(['TIRF_488', 'added_561'], { answer });
    expect(rows.map(r => r.meanIntensity)).toEqual([111, 111]);
    expect(rows[0].flatFieldProfile).toBe(LABEL);
    expect(rows[0].relativeIllumination).toBeNull();
    expect(skipped).toEqual([
      expect.stringMatching(/movie\.nd2.*of TIRF_488 is blank.*size/),
    ]);
  });

  it('names a channel pair the same way in every video of the export', async () => {
    const videos = [
      ['v1', 'A', 'B'],
      ['v2', 'B', 'A'],
    ];
    prismaMock.image.findMany.mockResolvedValueOnce(
      videos.map(([id, ...names]) => ({
        ...container,
        id,
        channels: names.map(name => ({ name, type: 'fluorescent' })),
      }))
    );
    for (const [id, first, second] of videos) {
      axiosPostMock.mockResolvedValueOnce({
        data: {
          rows: [first, second].map(c => ({ ...mlRow(c), image_id: id })),
          // In the order of the video's own channels, as the ML answers.
          competition: [
            {
              frame_index: 0,
              image_id: id,
              instance_id: 'inst-1',
              channel_a: first,
              channel_b: second,
              competition: 0.5,
              anticorrelation: -0.9,
            },
          ],
          channel_summaries: [],
          frames_processed: 1,
          frame_height: 100,
          frame_width: 100,
        },
      });
    }
    const { competition, fluorescentChannels } = await computeMTMetrics(
      videos.map(([id]) =>
        makeFrame({
          id,
          parentVideoId: id,
          segmentation: { polygons: seg },
        })
      ),
      'proj-1',
      { ...BASE_OPTIONS, channels: [] }
    );
    expect(fluorescentChannels).toEqual(['A', 'B']);
    const pair = { competition_A_B: 0.5, anticorrelation_A_B: -0.9 };
    expect([...competition.values()].map(v => ({ ...v }))).toEqual([pair, pair]);
  });

  it('leaves a stored id alone when a made up one would take it', async () => {
    const line = [
      { x: 1, y: 1 },
      { x: 3, y: 3 },
    ];
    const polylines = [undefined, 'mt_frame-0_2', 'foo', 'foo', 'foo_2'].map(
      instanceId => ({ geometry: 'polyline', points: line, instanceId })
    );
    const { body } = await run(['IRM'], {}, [
      makeFrame({
        id: 'frame-0',
        segmentation: { polygons: JSON.stringify(polylines) },
      }),
    ]);
    expect(
      body.frames[0].polylines.map(
        (p: { instance_id: string }) => p.instance_id
      )
    ).toEqual(['mt_frame-0_2_2', 'mt_frame-0_2', 'foo', 'foo_3', 'foo_2']);
  });

  it('gives each of two polylines without an id its own light', async () => {
    correct('TIRF_488');
    // Drawn by hand: no instanceId, and as many points as each other.
    const upright = (x: number) => ({
      geometry: 'polyline',
      points: [
        { x, y: 40 },
        { x, y: 60 },
      ],
    });
    const { body, rows } = await run(
      [],
      {
        answer: {
          rows: ['mt_frame-0_2', 'mt_frame-0_2_2'].map(instance_id => ({
            ...mlRow('TIRF_488'),
            instance_id,
          })),
        },
      },
      [
        makeFrame({
          id: 'frame-0',
          frameIndex: 0,
          segmentation: {
            polygons: JSON.stringify([upright(10), upright(90)]),
          },
        }),
      ]
    );
    expect(
      body.frames[0].polylines.map(
        (p: { instance_id: string }) => p.instance_id
      )
    ).toEqual(['mt_frame-0_2', 'mt_frame-0_2_2']);
    expect(rows.map(r => r.relativeIllumination)).toEqual([
      expect.closeTo(lightAt(10, 50), 9),
      expect.closeTo(lightAt(90, 50), 9),
    ]);
  });

  // 0 is a frame without an exposure: a corrected picture has no other zeros.
  it.each([null, 0])('gives no light where the mean is %s', async mean => {
    correct('TIRF_488');
    const { rows } = await run([], {
      answer: { rows: [{ ...mlRow('TIRF_488'), mean_intensity: mean }] },
    });
    expect(rows[0].flatFieldProfile).toBe(LABEL);
    expect(rows[0].relativeIllumination).toBeNull();
  });

  it('sends the field only for a corrected container', async () => {
    const { body, rows } = await run(['TIRF_488']);
    expect(body.channel_names).toEqual(['IRM', 'TIRF_488', 'TIRF_640']);
    expect(body.corrected_channels).toBeUndefined();
    expect(rows[0].flatFieldProfile).toBeNull();
  });

  it('exports no intensities when it cannot tell which channels are corrected', async () => {
    files.set(sidecarPath, '{"schema": "spheroseg.flat_field_sidecar/2", "chan');
    const { rows, skipped } = await run(['TIRF_488']);
    expect(axiosPostMock).not.toHaveBeenCalled();
    expect(rows).toEqual([]);
    expect(skipped).toEqual([
      expect.stringMatching(/movie\.nd2.*flat_field\.json.*cannot be read/),
    ]);
  });

  it('measures the right channel of the file after the one before it was removed', async () => {
    const { body } = await run(['TIRF_640'], {
      over: {
        channels: [
          { name: 'TIRF_488', type: 'fluorescent', sourceIndex: 1 },
          { name: 'TIRF_640', type: 'fluorescent', sourceIndex: 2 },
        ],
      },
    });
    expect(body.channel_names).toEqual(['TIRF_488', 'TIRF_640']);
    expect(body.channel_indices).toEqual([1, 2]);
  });

  it('says when an exported frame a stored channel covers came back without a row', async () => {
    correct('TIRF_488');
    // Rows for the corrected channel, none for the added one.
    const { skipped } = await run(['IRM', 'TIRF_640', 'TIRF_488']);
    expect(skipped).toEqual([
      expect.stringMatching(/movie\.nd2: .*added_561 .* on 1 of the exported frames/),
    ]);
  });

  it('says nothing of frames that never had the channel, nor of ones the user deleted', async () => {
    correct('TIRF_488');
    const { skipped } = await run(['IRM', 'TIRF_640', 'TIRF_488'], {
      over: {
        frameCount: 6,
        channels: container.channels.map(c =>
          c.pngBacked ? { ...c, frameIds: ['another-frame'] } : c
        ),
      },
      // What the ML counts over the whole file: five frames deleted since.
      answer: { missing_frames: { TIRF_488: 5 } },
    });
    expect(skipped).toEqual([]);
  });

  it('gives a long movie time to read its stored frames, however few are exported', async () => {
    correct('TIRF_488');
    // One frame of four channels stays at the one-minute floor; the totals of
    // two of them read 5000 stored frames each (the default 2 MP).
    const { request } = await run([], { over: { frameCount: 5000 } });
    expect(request.timeout).toBe((4 * 2.5 + 2 * 5000 * 0.2) * 3 * 1000);
  });
});

// ---------------------------------------------------------------------------
// Growth columns — wired through BOTH exporter paths (`mtGrowthRate.ts` holds
// the arithmetic and its own unit tests; these check the plumbing: the per-video
// grouping, the frame interval from the container, one value per polyline on
// every channel row, and the copy check fed with the stored points).
// ---------------------------------------------------------------------------

describe('growth columns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** A tracked polyline of `length` px; `bend` makes each frame a different
   *  shape, so it is a re-detection and not a rigid copy of the last one. */
  const tracked = (length: number, bend: number, extra = {}) =>
    polylineJson(
      [
        { x: 10, y: 50 },
        { x: 10 + length / 2, y: 50 + bend },
        { x: 10 + length, y: 50 },
      ],
      { instanceId: `i_${length}_${bend}`, trackId: 'T1', ...extra }
    );

  // Frame 2 is not exported: the rate across it must use 2 frames, not 1.
  const frames = [
    makeFrame({ id: 'fr0', frameIndex: 0, segmentation: { polygons: tracked(30, 0.1) } }),
    makeFrame({ id: 'fr1', frameIndex: 1, segmentation: { polygons: tracked(33, 0.2) } }),
    makeFrame({ id: 'fr3', frameIndex: 3, segmentation: { polygons: tracked(39, 0.3) } }),
  ];
  const ML_LENGTH: Record<number, number> = { 0: 30.5, 1: 33.25, 3: 39.75 };

  it('computeMTMetrics stamps the change against the previous observation on every channel row', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        id: 'video-1',
        originalPath: 'projects/p1/video.nd2',
        mimeType: null,
        channels: [{ name: 'BF' }, { name: 'DAPI' }],
        frameIntervalMs: 2000,
      },
    ]);
    axiosPostMock.mockImplementationOnce(
      async (
        _url: string,
        body: {
          channel_names: string[];
          frames: Array<{
            frame_index: number;
            polylines: Array<{ image_id: string; instance_id: string; track_id: string | null }>;
          }>;
        }
      ) => ({
        data: {
          rows: body.frames.flatMap(f =>
            f.polylines.flatMap(pl =>
              body.channel_names.map(channel => ({
                frame_index: f.frame_index,
                image_id: pl.image_id,
                instance_id: pl.instance_id,
                track_id: pl.track_id,
                channel,
                source_frame_index: f.frame_index,
                // The ML's own length, NOT the Node polyline length: the
                // change must be the difference of the lengthPx cells.
                length_px: ML_LENGTH[f.frame_index],
                area_px: 10,
                pixel_count: 10,
                sum_intensity: 1,
                mean_intensity: 1,
                median_intensity: 1,
                std_intensity: 0,
                median_background: 0,
                mean_background: 0,
                signal_minus_background: 1,
              }))
            )
          ),
          frames_processed: body.frames.length,
          frame_height: 512,
          frame_width: 512,
        },
      })
    );

    const { rows, trackGrowth } = await computeMTMetrics(frames, 'proj-1', {
      ...BASE_OPTIONS,
      channels: [],
      pixelToMicrometerScale: 0.1,
    });

    // The per-track table: one row for T1, from the ML's lengths (30.5,
    // 33.25, 39.75 at 0, 2, 6 s): Sxy = 29, Sxx = 56/3 -> 1.5536 px/s.
    expect(trackGrowth).toEqual([
      expect.objectContaining({
        video: 'video-1',
        trackId: 'T1',
        observations: 3,
        firstFrameIndex: 0,
        lastFrameIndex: 3,
        timeSpanS: 6,
        timeBasis: 'nominal',
        pixelSizeUm: 0.1,
      }),
    ]);
    expect(trackGrowth[0].growthSlopeUmPerMin).toBeCloseTo(
      (29 / (56 / 3)) * 0.1 * 60,
      9
    );

    expect(rows).toHaveLength(6); // 3 frames x 2 channels
    const at = (f: number) => rows.filter(r => r.frameIndex === f);
    for (const r of at(0)) {
      expect(r.lengthChangePx).toBeNull();
      expect(r.growthRatePxPerFrame).toBeNull();
    }
    for (const r of at(1)) {
      expect(r.lengthChangePx).toBeCloseTo(33.25 - 30.5, 9);
      expect(r.framesSincePrevious).toBe(1);
      expect(r.growthRatePxPerFrame).toBeCloseTo(2.75, 9);
      // 2.75 px * 0.1 µm/px over 2 s -> 8.25 µm/min
      expect(r.growthRateUmPerMin).toBeCloseTo(8.25, 9);
    }
    for (const r of at(3)) {
      expect(r.lengthChangePx).toBeCloseTo(r.lengthPx - at(1)[0].lengthPx, 9);
      expect(r.framesSincePrevious).toBe(2);
      expect(r.growthRatePxPerFrame).toBeCloseTo(6.5 / 2, 9);
      expect(r.growthRateUmPerMin).toBeCloseTo((6.5 * 0.1) / (4000 / 60_000), 9);
    }
  });

  it('computeMTMetrics leaves µm/min blank when the video has no frame interval', async () => {
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        id: 'video-1',
        originalPath: 'projects/p1/video.nd2',
        mimeType: null,
        channels: [{ name: 'DAPI' }],
        frameIntervalMs: null,
      },
    ]);
    axiosPostMock.mockImplementationOnce(
      async (
        _url: string,
        body: {
          frames: Array<{
            frame_index: number;
            polylines: Array<{ image_id: string; instance_id: string; track_id: string | null }>;
          }>;
        }
      ) => ({
        data: {
          rows: body.frames.flatMap(f =>
            f.polylines.map(pl => ({
              frame_index: f.frame_index,
              image_id: pl.image_id,
              instance_id: pl.instance_id,
              track_id: pl.track_id,
              channel: 'DAPI',
              source_frame_index: f.frame_index,
              length_px: ML_LENGTH[f.frame_index],
              area_px: 10,
              pixel_count: 10,
              sum_intensity: 1,
              mean_intensity: 1,
              median_intensity: 1,
              std_intensity: 0,
              median_background: 0,
              mean_background: 0,
              signal_minus_background: 1,
            }))
          ),
          frames_processed: body.frames.length,
          frame_height: 512,
          frame_width: 512,
        },
      })
    );

    const { rows } = await computeMTMetrics(frames, 'proj-1', {
      ...BASE_OPTIONS,
      channels: ['DAPI'],
    });
    const f1 = rows.find(r => r.frameIndex === 1)!;
    expect(f1.growthRatePxPerFrame).toBeCloseTo(2.75, 9);
    expect(f1.growthRateUmPerMin).toBeNull();
  });

  it('computeMTGeometryWithTracks gives the per-track table from the stored polylines', () => {
    const { rows, trackGrowth } = computeMTGeometryWithTracks(
      frames,
      0.1,
      new Map(),
      new Map([
        [
          'video-1',
          { frameIntervalMs: 1000, channels: [{ name: 'IRM' }], name: 'film.nd2' },
        ],
      ])
    );
    expect(rows.map(r => r.frameIndex)).toEqual([0, 1, 3]);
    expect(trackGrowth).toHaveLength(1);
    const t = trackGrowth[0];
    expect(t).toMatchObject({
      video: 'film.nd2',
      trackId: 'T1',
      observations: 3,
      firstFrameIndex: 0,
      lastFrameIndex: 3,
      timeSpanS: 3,
      timeBasis: 'nominal',
      pixelSizeUm: 0.1,
    });
    // Same lengths as the rows' lengthPx, on t = 0, 1, 3 s.
    const [a, b, c] = rows.map(r => r.lengthPx);
    const sxy = (-4 / 3) * (a - (a + b + c) / 3) + (-1 / 3) * (b - (a + b + c) / 3) + (5 / 3) * (c - (a + b + c) / 3);
    expect(t.growthSlopeUmPerMin).toBeCloseTo((sxy / (14 / 3)) * 0.1 * 60, 9);
    // The rows themselves are what computeMTGeometry returns.
    expect(
      computeMTGeometry(frames, 0.1, new Map(), new Map([
        ['video-1', { frameIntervalMs: 1000, channels: [{ name: 'IRM' }], name: 'film.nd2' }],
      ]))
    ).toEqual(rows);
  });

  it('computeMTGeometry computes the same columns from the stored polylines', () => {
    const rows = computeMTGeometry(frames, 0.1, new Map(), new Map([
      ['video-1', { frameIntervalMs: 1000, channels: [{ name: 'IRM' }] }],
    ]));
    expect(rows.map(r => r.frameIndex)).toEqual([0, 1, 3]);
    expect(rows[0].growthRatePxPerFrame).toBeNull();
    expect(rows[1].lengthChangePx).toBeCloseTo(rows[1].lengthPx - rows[0].lengthPx, 9);
    expect(rows[1].framesSincePrevious).toBe(1);
    expect(rows[2].framesSincePrevious).toBe(2);
    expect(rows[2].growthRatePxPerFrame).toBeCloseTo(
      (rows[2].lengthPx - rows[1].lengthPx) / 2,
      9
    );
    expect(rows[2].growthRateUmPerMin).toBeCloseTo(
      ((rows[2].lengthPx - rows[1].lengthPx) * 0.1) / (2000 / 60_000),
      9
    );
  });

  it('computeMTGeometry divides by the recorded time across a pause', () => {
    // Frame 2 came 28 s after frame 1 instead of 2 s (an acquisition pause);
    // the nominal interval stored beside the times is the median step.
    const rows = computeMTGeometry(frames, 0.1, new Map(), new Map([
      [
        'video-1',
        {
          frameIntervalMs: 2000,
          frameTimesMs: [100, 2100, 30_100, 32_100],
          frameCount: 4,
          channels: [{ name: 'IRM' }],
        },
      ],
    ]));
    expect(rows.map(r => r.frameIndex)).toEqual([0, 1, 3]);
    expect(rows[0]).toMatchObject({ frameTimeS: 0, timeBasis: 'recorded' });
    expect(rows[1].secondsSincePrevious).toBeCloseTo(2, 9);
    // Frame 3 against frame 1: 30 s of real time, not 2 x 2 s.
    expect(rows[2].framesSincePrevious).toBe(2);
    expect(rows[2].secondsSincePrevious).toBeCloseTo(30, 9);
    expect(rows[2].frameTimeS).toBeCloseTo(32, 9);
    expect(rows[2].growthRateUmPerMin).toBeCloseTo(
      ((rows[2].lengthPx - rows[1].lengthPx) * 0.1) / (30 / 60),
      9
    );
  });

  it("computeMTGeometry converts each video with its own pixel size unless one was typed", () => {
    const videos = new Map([
      ['video-1', { frameIntervalMs: 1000, pixelSizeUm: 0.0722, channels: [] }],
    ]);
    const own = computeMTGeometry(frames, 0.1, new Map(), videos);
    expect(own[0].lengthUm).toBeCloseTo(own[0].lengthPx * 0.0722, 9);
    // Each row (frames 0, 1 and 3 of the one video) says which scale it used:
    // the video's own, here.
    expect(own.map(r => r.pixelSizeUm)).toEqual([0.0722, 0.0722, 0.0722]);
    expect(own[1].growthRateUmPerMin).toBeCloseTo(
      ((own[1].lengthPx - own[0].lengthPx) * 0.0722) / (1 / 60),
      9
    );
    // Typed in the export dialog: replaces the file's.
    const typed = computeMTGeometry(frames, 0.1, new Map(), videos, true);
    expect(typed[0].lengthUm).toBeCloseTo(typed[0].lengthPx * 0.1, 9);
    expect(typed.map(r => r.pixelSizeUm)).toEqual([0.1, 0.1, 0.1]);
    // A video without one falls back to the export's scale.
    const none = computeMTGeometry(frames, 0.1, new Map(), new Map([
      ['video-1', { frameIntervalMs: 1000, pixelSizeUm: null, channels: [] }],
    ]));
    expect(none[0].lengthUm).toBeCloseTo(none[0].lengthPx * 0.1, 9);
    expect(none[0].pixelSizeUm).toBe(0.1);
  });

  it('computeMTGeometry without the container still gives px/frame, not µm/min', () => {
    const rows = computeMTGeometry(frames, 0.1);
    expect(rows[1].growthRatePxPerFrame).not.toBeNull();
    expect(rows[1].growthRateUmPerMin).toBeNull();
  });

  it('computeMTGeometry blanks a propagated copy and measures across it', () => {
    const copied = tracked(33, 0.2, { instanceId: 'i_copy' });
    const rows = computeMTGeometry(
      [
        makeFrame({ id: 'fr0', frameIndex: 0, segmentation: { polygons: tracked(30, 0.1) } }),
        makeFrame({ id: 'fr1', frameIndex: 1, segmentation: { polygons: tracked(33, 0.2) } }),
        // Frames 2 and 3: the editor's propagate — frame 1's vertices verbatim.
        makeFrame({ id: 'fr2', frameIndex: 2, segmentation: { polygons: copied } }),
        makeFrame({ id: 'fr3', frameIndex: 3, segmentation: { polygons: copied } }),
        makeFrame({ id: 'fr4', frameIndex: 4, segmentation: { polygons: tracked(41, 0.5) } }),
      ],
      null
    );
    expect(rows[2].lengthChangePx).toBeNull();
    expect(rows[3].lengthChangePx).toBeNull();
    expect(rows[4].framesSincePrevious).toBe(3);
    expect(rows[4].lengthChangePx).toBeCloseTo(rows[4].lengthPx - rows[1].lengthPx, 9);
  });

  it('computeMTGeometry blanks the gap frames of a sparse segmentation channel', () => {
    const rows = computeMTGeometry(frames, null, new Map(), new Map([
      [
        'video-1',
        {
          frameIntervalMs: 1000,
          channels: [
            { name: 'IRM', isSegmentationSource: true, sparseSource: true, sparseFill: { '1': 0 } },
          ],
        },
      ],
    ]));
    expect(rows[1].growthRatePxPerFrame).toBeNull(); // frame 1 reads frame 0
    expect(rows[2].framesSincePrevious).toBe(3); // frame 3 against frame 0
  });

  it('keeps two videos apart even when their trackIds collide', () => {
    const rows = computeMTGeometry(
      [
        makeFrame({ id: 'a0', parentVideoId: 'vidA', frameIndex: 0, segmentation: { polygons: tracked(30, 0.1) } }),
        makeFrame({ id: 'b1', parentVideoId: 'vidB', frameIndex: 1, segmentation: { polygons: tracked(50, 0.2) } }),
      ],
      null
    );
    // Same trackId 'T1' in both, but each is the first observation in its video.
    expect(rows.every(r => r.lengthChangePx === null)).toBe(true);
  });
});

// The main export path (computeMTMetrics) has to find copies by itself: the
// ML returns no points, so the copy check needs the points the exporter sent
// (`pointsBySentKey`), and the static/sparse check needs the container's
// `channels`. Without either, a copied frame would read as a zero rate.
describe('growth columns — copied frames on the main path', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const pts = (length: number, bend: number) => [
    { x: 10, y: 50 },
    { x: 10 + length / 2, y: 50 + bend },
    { x: 10 + length, y: 50 },
  ];

  /** ML stub: one TIRF row per polyline sent, with the given ML length. */
  const mlAnswers = (lengthByFrame: Record<number, number>) =>
    axiosPostMock.mockImplementationOnce(
      async (
        _url: string,
        body: {
          frames: Array<{
            frame_index: number;
            polylines: Array<{
              image_id: string;
              instance_id: string;
              track_id: string | null;
            }>;
          }>;
        }
      ) => ({
        data: {
          rows: body.frames.flatMap(f =>
            f.polylines.map(pl => ({
              frame_index: f.frame_index,
              image_id: pl.image_id,
              instance_id: pl.instance_id,
              track_id: pl.track_id,
              channel: 'TIRF',
              source_frame_index: f.frame_index,
              length_px: lengthByFrame[f.frame_index],
              area_px: 10,
              pixel_count: 10,
              sum_intensity: 1,
              mean_intensity: 1,
              median_intensity: 1,
              std_intensity: 0,
              median_background: 0,
              mean_background: 0,
              signal_minus_background: 1,
            }))
          ),
          frames_processed: body.frames.length,
          frame_height: 512,
          frame_width: 512,
        },
      })
    );

  const container = (channels: unknown[]) =>
    prismaMock.image.findMany.mockResolvedValueOnce([
      {
        id: 'video-1',
        originalPath: 'projects/p1/video.nd2',
        mimeType: null,
        channels,
        frameIntervalMs: 1000,
      },
    ]);

  const byFrame = (rows: Array<{ frameIndex: number }>, f: number) =>
    rows.find(r => r.frameIndex === f) as Record<string, unknown>;

  it('blanks the frames a static segmentation channel covers and measures across them', async () => {
    // Every frame re-traced (a different bend), so ONLY the channel metadata
    // can say that frame 1 is the static picture, not an observation.
    container([
      { name: 'IRM', isSegmentationSource: true, staticSource: true, frameIds: ['fr1'] },
      { name: 'TIRF' },
    ]);
    mlAnswers({ 0: 30, 1: 30, 2: 36 });
    const frames = [0, 1, 2].map(i =>
      makeFrame({
        id: `fr${i}`,
        frameIndex: i,
        segmentation: {
          polygons: polylineJson(pts([30, 30, 36][i], 0.1 * (i + 1)), {
            instanceId: `i${i}`,
            trackId: 'T1',
          }),
        },
      })
    );

    const { rows } = await computeMTMetrics(frames, 'proj-1', {
      ...BASE_OPTIONS,
      channels: [],
    });

    expect(rows).toHaveLength(3);
    expect(byFrame(rows, 1).lengthChangePx).toBeNull();
    expect(byFrame(rows, 1).growthRatePxPerFrame).toBeNull();
    expect(byFrame(rows, 2)).toMatchObject({
      lengthChangePx: 6,
      framesSincePrevious: 2,
      growthRatePxPerFrame: 3,
    });
  });

  it('blanks a propagated (rigid) copy, which carries no marker at all', async () => {
    container([{ name: 'TIRF' }]);
    mlAnswers({ 0: 30, 1: 30, 2: 30, 3: 36 });
    const source = pts(30, 0.1);
    const frames = [0, 1, 2, 3].map(i =>
      makeFrame({
        id: `fr${i}`,
        frameIndex: i,
        segmentation: {
          // Frames 1-2: the editor's propagate, same vertices, same instanceId.
          polygons: polylineJson(i === 3 ? pts(36, 0.9) : source, {
            instanceId: i === 3 ? 'i3' : 'i0',
            trackId: 'T1',
          }),
        },
      })
    );

    const { rows } = await computeMTMetrics(frames, 'proj-1', {
      ...BASE_OPTIONS,
      channels: [],
    });

    expect(rows).toHaveLength(4);
    // A zero here would be the copy measured against its own source.
    expect(byFrame(rows, 1).lengthChangePx).toBeNull();
    expect(byFrame(rows, 2).lengthChangePx).toBeNull();
    expect(byFrame(rows, 3)).toMatchObject({
      lengthChangePx: 6,
      framesSincePrevious: 3,
      growthRatePxPerFrame: 2,
    });
  });
});
