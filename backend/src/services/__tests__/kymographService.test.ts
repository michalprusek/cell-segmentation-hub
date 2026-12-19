/**
 * kymographService.test.ts
 *
 * Behavioral tests for buildKymograph():
 *  - Input validation (sourceChannel regex, channelColor hex format)
 *  - Prisma lookups: container-not-found, non-container, channel whitelist
 *  - Frame lookups: no-frames, seed-frame-missing, polyline-missing
 *  - ML POST payload: tracked vs static-line mode, channelColor forwarding,
 *    coordinate mapping (x,y → row,col), framePngPath construction
 *  - Response mapping from ML data envelope
 *  - Axios error propagation
 *  - Redis response cache: hit/miss, staleness on edit, per-parameter keying,
 *    what is deliberately NOT cached, and degradation when Redis is down
 *  - Polygon fetch cost: which frames' `polygons` the service reads at all
 *  - Prefetched per-container rows (`containerContext`): no queries, no
 *    behaviour change, one parse per frame however many builds
 *
 * ...and for buildKymographBatch(): that the bodies it carries are the SAME
 * bodies the single path posts (that equivalence is the whole reason the batch
 * is a transport rather than a second renderer), and that one item's failure
 * costs one item.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fsp from 'fs/promises';
import * as path from 'path';

// Hoist mocks before all imports so the factory runs first.
vi.mock('../../db/prismaClient', () => ({
  prisma: {
    image: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

vi.mock('../../utils/config', () => ({
  config: {
    UPLOAD_DIR: '/uploads',
    SEGMENTATION_SERVICE_URL: 'http://ml:8000',
    NODE_ENV: 'test',
  },
}));

vi.mock('../../utils/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('axios');

// In-memory stand-in for the Redis-backed cacheService. Values round-trip
// through JSON exactly as Redis stores them, so a hit can never hand back the
// very object the miss produced. Keyed by namespace as well: a tracked render
// also caches the container's track index, under its own namespace.
const cacheMocks = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  type Options = { namespace?: string; ttl?: number };
  const at = (key: string, opts?: Options) => `${opts?.namespace}:${key}`;
  return {
    store,
    get: vi.fn(async (key: string, opts?: Options) =>
      store.has(at(key, opts)) ? store.get(at(key, opts)) : null
    ),
    set: vi.fn(async (key: string, value: unknown, opts?: Options) => {
      store.set(at(key, opts), JSON.parse(JSON.stringify(value)));
      return true;
    }),
  };
});

vi.mock('../cacheService', () => ({
  cacheService: { get: cacheMocks.get, set: cacheMocks.set },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));

import {
  buildKymograph,
  buildKymographBatch,
  everyTrackHasTimeEdge,
  kymographFlatFieldStamp,
  KymographTrackNotFoundError,
  loadKymographContainerContext,
  mlBodyOutputPixels,
  withWireTimeEdges,
  type KymographServiceResult,
} from '../kymographService';
import {
  forgetKymographAnswerVersion,
  kymographAnswerVersion,
} from '../kymographs/kymographMlVersion';
import {
  NOT_A_CONTAINER_ERROR,
  NO_FRAMES_ERROR,
} from '../kymographs/kymographContext';
import { clearTrackFramePlanCache } from '../kymographs/trackFramePlan';
import {
  KymographRequestAbortedError,
  kymographMlGateStatus,
  runOnKymographMl,
} from '../kymographs/kymographMlGate';
import { prisma } from '../../db/prismaClient';
import { logger } from '../../utils/logger';
import axios from 'axios';

const mockPrisma = prisma as unknown as {
  image: {
    findUnique: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
  };
};
const mockAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Staleness tokens the cache key is built from. Distinct values so a test
 *  that bumps one cannot accidentally collide with the other. */
const CONTAINER_UPDATED_AT = new Date('2026-08-30T09:00:00.000Z');
const IMAGE_UPDATED_AT = new Date('2026-08-30T10:00:00.000Z');
const SEG_UPDATED_AT = new Date('2026-08-30T11:00:00.000Z');

function makeContainer(overrides?: object) {
  return {
    id: 'container-1',
    projectId: 'project-1',
    isVideoContainer: true,
    channels: [] as Array<{ name: string }>,
    updatedAt: CONTAINER_UPDATED_AT,
    ...overrides,
  };
}

function makeFrame(
  frameIndex: number,
  polygons: object[] | null,
  overrides?: object
) {
  return {
    id: `frame-${frameIndex}`,
    frameIndex,
    updatedAt: IMAGE_UPDATED_AT,
    segmentation: polygons
      ? { polygons: JSON.stringify(polygons), updatedAt: SEG_UPDATED_AT }
      : null,
    ...overrides,
  };
}

const POLYLINE_STATIC = {
  id: 'poly-1',
  points: [
    { x: 10, y: 20 },
    { x: 30, y: 40 },
  ],
  geometry: 'polyline',
};

const POLYLINE_TRACKED = {
  ...POLYLINE_STATIC,
  trackId: 'track-abc',
};

const ML_RESPONSE = {
  data: {
    png_base64: 'iVBOR',
    csv_base64: 'ZnJhbW',
    frame_count: 2,
    length_px: 55,
  },
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('buildKymograph', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cacheMocks.store.clear();
    // The frame-plan LRU is module state, keyed by a stamp that does not see
    // polygon content: two tests with equal frame rows would share a plan.
    clearTrackFramePlanCache();
    mockAxios.post = vi.fn().mockResolvedValue(ML_RESPONSE);
  });

  // ── Input validation ──────────────────────────────────────────────────────

  describe('input validation', () => {
    it('rejects sourceChannel with path separators', async () => {
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: '../etc/passwd',
        })
      ).rejects.toThrow('Invalid sourceChannel');
    });

    it('rejects sourceChannel with spaces', async () => {
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'chan nel',
        })
      ).rejects.toThrow('Invalid sourceChannel');
    });

    it('accepts a valid alphanumeric sourceChannel without DB call', async () => {
      // Fails on DB (container not found) but never on the regex guard.
      mockPrisma.image.findUnique.mockResolvedValue(null);
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM-1',
        })
      ).rejects.toThrow('videoContainerId does not refer');
    });

    it('rejects channelColor that is not a hex #RRGGBB', async () => {
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
          channelColor: 'red',
        })
      ).rejects.toThrow('Invalid channelColor');
    });

    it('accepts a valid #RRGGBB channelColor', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(null);
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
          channelColor: '#ff00aa',
        })
      ).rejects.toThrow('videoContainerId does not refer');
      // Regex passed — error is from the DB lookup, not validation.
    });
  });

  // ── Prisma lookups ────────────────────────────────────────────────────────

  describe('container lookup', () => {
    it('throws when container row is null', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(null);
      await expect(
        buildKymograph({
          videoContainerId: 'missing',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('videoContainerId does not refer to a video container');
    });

    it('throws when row exists but isVideoContainer=false', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ isVideoContainer: false })
      );
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('videoContainerId does not refer to a video container');
    });

    it('throws when sourceChannel is not in declared channel list', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ channels: [{ name: 'BF' }, { name: 'GFP' }] })
      );
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('Unknown source channel: IRM');
    });

    it('allows any sourceChannel when channels array is empty', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue([]);
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('No frames found');
    });
  });

  describe('frame lookups', () => {
    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
    });

    it('throws when no frames exist for container', async () => {
      mockPrisma.image.findMany.mockResolvedValue([]);
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('No frames found for the given video container');
    });

    it('throws when the requested frameIndex is not among frames', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(1, [POLYLINE_STATIC]),
      ]);
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'p',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('Frame 0 not found in container');
    });

    it('throws when polylineId is not found in the seed frame', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [{ id: 'other-poly', points: [] }]),
      ]);
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'poly-missing',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('Polyline poly-missing not found in frame 0');
    });

    it('throws when the seed polyline has no points array', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [{ id: 'poly-1' /* no points */ }]),
      ]);
      await expect(
        buildKymograph({
          videoContainerId: 'c',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('Polyline poly-1 not found in frame 0');
    });
  });

  // ── ML POST payload ───────────────────────────────────────────────────────

  describe('ML POST payload construction', () => {
    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ projectId: 'proj-42' })
      );
    });

    it('maps point coordinates as [y, x] (row, col) in polyline_rc', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.frames[0].polyline_rc).toEqual([
        [20, 10], // y=20, x=10
        [40, 30], // y=40, x=30
      ]);
    });

    it('builds the correct image_path with padded frame index', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(3, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 3,
        sourceChannel: 'BF',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.frames[0].image_path).toBe(
        '/uploads/projects/proj-42/images/container-1/frames/0003/BF.png'
      );
    });

    it('posts to /api/v1/kymograph on the configured ML URL', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      expect(mockAxios.post.mock.calls[0][0]).toBe(
        'http://ml:8000/api/v1/kymograph'
      );
    });

    it('sets tracked=false and sends no target_width in static-line mode', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.tracked).toBe(false);
      // The ML service sizes the column axis from the seed polyline's arc
      // length and has ignored `target_width` since 2026-09-01. Sending a
      // value it ignores would read as a setting that does something.
      expect(body).not.toHaveProperty('target_width');
    });

    it('sends intensity_width 5 when the caller passes none', async () => {
      // The default the export runs on, and therefore what decides every
      // intensity column in velocity_metrics.xlsx. Raised 3 -> 5 on
      // 2026-09-01; must match the ML field default and the editor modal.
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      expect(mockAxios.post.mock.calls[0][1].intensity_width).toBe(5);
    });

    it('omits line_width / line_reduce when the caller wants a plain line', async () => {
      // The whole backward-compatibility story: a caller that never heard of
      // the line width posts byte-for-byte the body it posted before the field
      // existed, and the ML service renders the identical kymograph.
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body).not.toHaveProperty('line_width');
      expect(body).not.toHaveProperty('line_reduce');
    });

    it('omits the intensity floor when the caller sets none', async () => {
      // Same backward-compatibility story as line_width above, and it matters
      // more here: the ML model is `extra="forbid"`, so posting the field to an
      // ml container that has not been recreated yet 422s every kymograph.
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
        'min_intensity_minus_bg'
      );
    });

    it('forwards the intensity floor when the caller sets one', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        detectVelocity: true,
        minIntensityMinusBg: 18.5,
      });

      // Not rounded: real values sit in the tens (9-51 counts above background
      // on a 488 nm production container), where a whole count is a coarse step.
      expect(mockAxios.post.mock.calls[0][1].min_intensity_minus_bg).toBe(18.5);
    });

    it('treats a zero or negative floor as off rather than as an error', async () => {
      // It arrives from a number input the user can empty; a blank field has to
      // restore the unfiltered view, not fail the request.
      for (const value of [0, -5]) {
        mockAxios.post.mockClear();
        mockPrisma.image.findMany.mockResolvedValue([
          makeFrame(0, [POLYLINE_STATIC]),
        ]);
        await buildKymograph({
          videoContainerId: 'container-1',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'IRM',
          minIntensityMinusBg: value,
          useCache: false,
        });
        expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
          'min_intensity_minus_bg'
        );
      }
    });

    it('forwards line_width and line_reduce when the caller asks for a band', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        lineWidth: 9,
        lineReduce: 'max',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.line_width).toBe(9);
      expect(body.line_reduce).toBe('max');
    });

    it('clamps an out-of-range line width instead of letting the ML 422 it', async () => {
      // Defence in depth: the route validates 1..51 first, but this service is
      // also called from the export, which does not go through it.
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        lineWidth: 999,
      });

      expect(mockAxios.post.mock.calls[0][1].line_width).toBe(51);
    });

    it('drops line_reduce at width 1, where it cannot change a pixel', async () => {
      // One sample per column: mean and max of it are the same number. Sending
      // the choice anyway would split the response cache for nothing.
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        lineWidth: 1,
        lineReduce: 'max',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body).not.toHaveProperty('line_width');
      expect(body).not.toHaveProperty('line_reduce');
    });

    it('sets tracked=true when the seed polyline has a trackId', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_TRACKED]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.tracked).toBe(true);
    });

    it('omits channel_color when not provided', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body).not.toHaveProperty('channel_color');
    });

    it('includes channel_color when provided', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        channelColor: '#aabbcc',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.channel_color).toBe('#aabbcc');
    });

    it('samples the nearest present frame where T is absent', async () => {
      // T is in frames 0 (the seed) and 3; frames 1 and 2 lack it.
      const unrelated = { id: 'unrelated', points: [{ x: 99, y: 99 }] };
      const frames = [
        makeFrame(0, [POLYLINE_TRACKED]),
        makeFrame(1, [unrelated]),
        makeFrame(2, [unrelated]),
        makeFrame(3, [
          {
            id: 'poly-frame3',
            geometry: 'polyline',
            points: [
              { x: 5, y: 6 },
              { x: 7, y: 8 },
            ],
            trackId: 'track-abc',
          },
        ]),
      ];
      mockPrisma.image.findMany.mockResolvedValue(frames);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const body = mockAxios.post.mock.calls[0][1];
      // Frame 1 is nearer frame 0 and samples T there, the seed geometry
      // ([y,x] = [20,10], [40,30]).
      expect(body.frames[1].polyline_rc).toEqual([
        [20, 10],
        [40, 30],
      ]);
      // Frame 2 is nearer frame 3. Filling every gap from the seed would give
      // it the seed geometry instead.
      expect(body.frames[2].polyline_rc).toEqual([
        [6, 5],
        [8, 7],
      ]);
    });

    it('in tracked mode uses sibling polyline geometry when found', async () => {
      // Two points and the polyline geometry: a one-point sibling is not a
      // trackable polyline, so the row would fall back to the seed instead.
      const sibling = {
        id: 'poly-frame1',
        geometry: 'polyline',
        points: [
          { x: 5, y: 6 },
          { x: 7, y: 8 },
        ],
        trackId: 'track-abc',
      };
      const frames = [
        makeFrame(0, [POLYLINE_TRACKED]),
        makeFrame(1, [sibling]),
      ];
      mockPrisma.image.findMany.mockResolvedValue(frames);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.frames[1].polyline_rc).toEqual([
        [6, 5],
        [8, 7],
      ]);
    });
  });

  // ── Flat-field profile ────────────────────────────────────────────────────
  //
  // flat_field.json and registration.json as the container directory holds
  // them. The global test setup replaces fs/promises with bare mocks, so
  // `readFile` answers from `files` by absolute path (ENOENT otherwise) and
  // the real readers in containerSidecars.ts parse them.

  describe('flat-field profile', () => {
    const containerDir = path.join(
      '/uploads',
      'projects',
      'proj-42',
      'images',
      'container-1'
    );
    const files = new Map<string, string>();

    const profile = {
      schema: 'spheroseg.flat_field/1',
      id: 'a1b2c3d4e5f6',
      label: 'insol.nd2:488:a1b2c3d4e5f6',
      degree: 1,
      coefficients: [1, 0.05, -0.05],
      width: 64,
      height: 64,
      offset: 109.5,
      offset_source: 'estimated',
      reference: { file: 'insol.nd2', channel: '488' },
      n_fields: 4,
      fit_r2: 0.99,
      corner_over_centre: [0.7, 0.68, 0.66, 0.65],
      signal_above_offset: 820,
      clipped_fraction: 0,
    };

    beforeEach(() => {
      files.clear();
      vi.mocked(fsp.readFile).mockImplementation((async (file: unknown) => {
        const content = files.get(String(file));
        if (content === undefined) {
          throw Object.assign(new Error(`ENOENT: ${String(file)}`), {
            code: 'ENOENT',
          });
        }
        return content;
      }) as unknown as typeof fsp.readFile);
      files.set(
        path.join(containerDir, 'flat_field.json'),
        JSON.stringify({
          schema: 'spheroseg.flat_field_sidecar/1',
          createdAt: '2026-12-18T00:00:00Z',
          references: ['insol.nd2'],
          channels: { TIRF_488: profile, added_561: profile },
          skipped: {},
        })
      );
      // Frame 0 of TIRF_488 (C index 1) is stored shifted; frame 1 is not.
      files.set(
        path.join(containerDir, 'registration.json'),
        JSON.stringify({
          channels: ['IRM', 'TIRF_488'],
          frames: {
            '0': [
              [0, 0],
              [2, -3],
            ],
            '1': [
              [0, 0],
              [0, 0],
            ],
          },
        })
      );
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({
          projectId: 'proj-42',
          channels: [
            { name: 'IRM', type: 'irm' },
            { name: 'TIRF_488', type: 'fluorescent' },
            { name: 'added_561', type: 'fluorescent', pngBacked: true },
          ],
        })
      );
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, [POLYLINE_STATIC]),
      ]);
    });

    afterEach(() => {
      vi.mocked(fsp.readFile).mockReset();
    });

    const request = (sourceChannel: string, detectVelocity = true) =>
      buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel,
        detectVelocity,
      });

    it('sends the channel profile with its stored shifts and names it', async () => {
      mockAxios.post.mockResolvedValue({
        data: {
          ...ML_RESPONSE.data,
          tracks: [],
          flat_field_profile: 'insol.nd2:488:a1b2c3d4e5f6',
        },
      });

      const result = await request('TIRF_488');

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.flat_field.shifts).toEqual({ '0': [2, -3] });
      expect(body.flat_field.profile).toMatchObject({
        schema: 'spheroseg.flat_field/1',
        degree: 1,
        coefficients: [1, 0.05, -0.05],
        width: 64,
        height: 64,
      });
      // Rebuilt from known keys; the ML derives the id and label itself.
      expect(body.flat_field.profile).not.toHaveProperty('label');
      expect(result.flatFieldProfile).toBe('insol.nd2:488:a1b2c3d4e5f6');
    });

    it('sends nothing without detection: nothing is measured', async () => {
      const result = await request('TIRF_488', false);

      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty('flat_field');
      expect(result.flatFieldProfile).toBeNull();
    });

    it('sends nothing for a channel without a profile', async () => {
      const result = await request('IRM');

      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty('flat_field');
      expect(result.flatFieldProfile).toBeNull();
    });

    it('sends nothing for an added channel, even with a profile on file', async () => {
      await request('added_561');

      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty('flat_field');
    });

    // Not flat-field: every request of a shifted frame names its registration
    // and drift steps, so the ML never samples the zero border they left.
    it("sends each shifted frame's steps, with or without detection", async () => {
      files.set(
        path.join(containerDir, 'drift.json'),
        JSON.stringify({ applied: { '0': [1, -1] } })
      );
      await request('TIRF_488', false);
      const frames = mockAxios.post.mock.calls[0][1].frames as Array<
        Record<string, unknown>
      >;
      const byFrame = new Map(frames.map(f => [f.frame, f]));
      // registration = composed [2, -3] − drift [1, -1]; then the drift.
      expect(byFrame.get(0)?.frame_shifts).toEqual([
        [1, -2],
        [1, -1],
      ]);
      // Frame 1 is stored unshifted: nothing is added to its entry.
      expect(byFrame.get(1)?.frame_shifts).toBeUndefined();

      // IRM: composed [0, 0] at frame 0, so its registration step undoes the
      // drift's; both are sent, as each zero-filled its own border.
      mockAxios.post.mockClear();
      await request('IRM', false);
      const irm = mockAxios.post.mock.calls[0][1].frames as Array<
        Record<string, unknown>
      >;
      expect(irm.find(f => f.frame === 0)?.frame_shifts).toEqual([
        [-1, 1],
        [1, -1],
      ]);
      // An added channel: its alignment shift is not recorded for a video
      // channel, so no steps can be named (a known gap, frameShifts.ts).
      mockAxios.post.mockClear();
      await request('added_561', false);
      const added = mockAxios.post.mock.calls[0][1].frames as Array<
        Record<string, unknown>
      >;
      expect(added.every(f => !('frame_shifts' in f))).toBe(true);
    });

    // An ML older than the field refuses it (`extra='forbid'`) with a 422
    // naming `frames[i].frame_shifts`: asked again without it on any frame,
    // logged, and not cached, since a current ML answers the key otherwise.
    it('asks an ML older than frame_shifts once more without them, and caches nothing', async () => {
      files.set(
        path.join(containerDir, 'drift.json'),
        JSON.stringify({ applied: { '0': [1, -1] } })
      );
      (axios as unknown as { isAxiosError: unknown }).isAxiosError = (
        e: { isAxiosError?: boolean } | null
      ) => e?.isAxiosError === true;
      mockAxios.post = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('Request failed with status code 422'), {
            isAxiosError: true,
            response: {
              status: 422,
              data: {
                detail: [
                  {
                    type: 'extra_forbidden',
                    loc: ['body', 'frames', 0, 'frame_shifts'],
                    msg: 'Extra inputs are not permitted',
                  },
                ],
              },
            },
          })
        )
        .mockResolvedValue({ data: { ...ML_RESPONSE.data, tracks: [] } });

      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'TIRF_488',
        detectVelocity: false,
        useCache: true,
      });

      expect(mockAxios.post).toHaveBeenCalledTimes(2);
      const first = mockAxios.post.mock.calls[0][1];
      const second = mockAxios.post.mock.calls[1][1];
      expect(
        (first.frames as Array<Record<string, unknown>>).some(
          f => 'frame_shifts' in f
        )
      ).toBe(true);
      expect(
        (second.frames as Array<Record<string, unknown>>).every(
          f => !('frame_shifts' in f)
        )
      ).toBe(true);
      // Only the refused field went: the frames and the rest are as sent.
      const strip = (frames: Array<Record<string, unknown>>) =>
        frames.map(({ frame_shifts: _shifts, ...rest }) => rest);
      expect(second.frames).toEqual(strip(first.frames));
      expect({ ...second, frames: null }).toEqual({ ...first, frames: null });
      expect(cacheMocks.set).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'ML refused frame_shifts: kymograph asked again without it',
        'KymographService',
        expect.objectContaining({ zeroBorder: 'sampled' })
      );
    });

    // The kymograph store names its trajectories by this stamp
    // (kymographRenderStore.ts): it must change with whatever is sent.
    describe('the stamp of what is sent', () => {
      const CONTAINER = {
        id: 'container-1',
        projectId: 'proj-42',
        channels: [
          { name: 'IRM', type: 'irm' },
          { name: 'TIRF_488', type: 'fluorescent' },
          { name: 'added_561', type: 'fluorescent', pngBacked: true },
        ],
      };
      const sidecar = (channels: Record<string, unknown>) =>
        files.set(
          path.join(containerDir, 'flat_field.json'),
          JSON.stringify({
            schema: 'spheroseg.flat_field_sidecar/1',
            createdAt: '2026-12-18T00:00:00Z',
            references: ['insol.nd2'],
            channels,
            skipped: {},
          })
        );

      const stampOf = async (channel: string) =>
        (await kymographFlatFieldStamp(CONTAINER, channel)).stamp;
      const NONE = { stamp: 'none', profileId: null };

      it("is 'none' where nothing is sent", async () => {
        expect(await kymographFlatFieldStamp(CONTAINER, 'IRM')).toEqual(NONE);
        expect(await kymographFlatFieldStamp(CONTAINER, 'added_561')).toEqual(
          NONE
        );
        expect(await kymographFlatFieldStamp(CONTAINER, 'gone')).toEqual(NONE);
        files.delete(path.join(containerDir, 'flat_field.json'));
        expect(await kymographFlatFieldStamp(CONTAINER, 'TIRF_488')).toEqual(
          NONE
        );
      });

      it('names the id of the profile sent, which is not itself sent', async () => {
        const first = await kymographFlatFieldStamp(CONTAINER, 'TIRF_488');
        expect(first.profileId).toBe('a1b2c3d4e5f6');
        sidecar({ TIRF_488: { ...profile, id: undefined } });
        expect(await kymographFlatFieldStamp(CONTAINER, 'TIRF_488')).toEqual({
          stamp: first.stamp,
          profileId: null,
        });
      });

      it('is a hash of what is sent, and changes with the profile and the shifts', async () => {
        const first = await stampOf('TIRF_488');
        expect(first).toMatch(/^[0-9a-f]{40}$/);
        expect(await stampOf('TIRF_488')).toBe(first);

        sidecar({
          TIRF_488: { ...profile, coefficients: [1, 0.06, -0.05] },
        });
        const otherProfile = await stampOf('TIRF_488');
        expect(otherProfile).not.toBe(first);

        sidecar({ TIRF_488: profile });
        expect(await stampOf('TIRF_488')).toBe(first);
        files.set(
          path.join(containerDir, 'registration.json'),
          JSON.stringify({
            channels: ['IRM', 'TIRF_488'],
            frames: {
              '0': [
                [0, 0],
                [1, -3],
              ],
            },
          })
        );
        const otherShifts = await stampOf('TIRF_488');
        expect(otherShifts).not.toBe(first);
        expect(otherShifts).not.toBe(otherProfile);
      });
    });
  });

  // ── Response mapping ──────────────────────────────────────────────────────

  describe('response mapping', () => {
    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
    });

    it('maps ML response fields to the service result shape', async () => {
      const result = await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      expect(result).toEqual({
        pngBase64: 'iVBOR',
        csvBase64: 'ZnJhbW',
        frameCount: 2,
        lengthPx: 55,
        tracked: false,
        sourceChannel: 'IRM',
        pixelSizeUm: null,
        frameIntervalMs: null,
        // Neither recorded times nor an interval: no clock, null.
        timeBasis: null,
        filteredTrackCount: 0,
        // Both default to 0 when the ML service does not report them — an ml
        // container that predates the intensity floor omits the fields.
        filteredDimTrackCount: 0,
        unmeasuredTrackCount: 0,
        // A static seed: the render is of no track.
        trackId: null,
        rowFrames: [0],
        // An ml container without the field answers nothing; null, not absent.
        kymobutlerWeights: null,
        // Likewise: no profile was sent, so nothing was corrected.
        flatFieldProfile: null,
        // Not asked for: null, not absent.
        rawPngBase64: null,
        rawRange: null,
        // The answer names no version (an ml container older than the
        // field): null, and nothing of it is kept in the store.
        answerVersion: null,
      });
    });

    it('handles ML response wrapped under a data envelope', async () => {
      mockAxios.post.mockResolvedValue({
        data: {
          data: {
            png_base64: 'A',
            csv_base64: 'B',
            frame_count: 1,
            length_px: 10,
          },
        },
      });

      const result = await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });
      expect(result.pngBase64).toBe('A');
    });

    it('propagates tracked=true in result when polyline has trackId', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_TRACKED]),
      ]);
      const result = await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });
      expect(result.tracked).toBe(true);
    });
  });

  // ── Kymograph rows to frame indices ───────────────────────────────────────

  describe('row -> frame mapping', () => {
    /** Frames with a gap: row 2 of the kymograph is frame 5, not frame 2. */
    const GAP_FRAMES = [0, 1, 5, 6];
    const mlPhase = (t0: number, t1: number) => ({
      direction: 1,
      t0,
      t1,
      v_pxframe: 1,
      displacement_px: 1,
      intensity_signal: null,
      intensity_background: null,
      intensity_minus_bg: null,
    });
    const mlTrack = (overrides: object) => ({
      net_pxframe: 1,
      snr: 2,
      total_run_time_frames: 2,
      total_run_displacement_px: 2,
      edge: 'none',
      intensity_signal: null,
      intensity_background: null,
      intensity_minus_bg: null,
      bright: false,
      phases: [],
      ...overrides,
    });
    /** A detected track without the id and source keys at all. */
    const DETECTED_BARE = mlTrack({
      points: [
        [1, 4],
        [2, 3],
        [3, 2],
        [7, 1],
        [1.5, 1],
      ],
      phases: [mlPhase(2, 3), mlPhase(3, 9)],
    });
    /** What the ML really sends for a detected track: both keys null. */
    const DETECTED = { ...DETECTED_BARE, id: null, source: null };
    const SUPPLIED = mlTrack({
      id: 'm_00000001',
      source: 'manual',
      points: [
        [0, 1],
        [1, 2],
      ],
    });
    const answer = (overrides: object) => ({
      data: { ...ML_RESPONSE.data, ...overrides },
    });

    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ frameIntervalMs: 500 })
      );
      mockPrisma.image.findMany.mockResolvedValue(
        GAP_FRAMES.map(f => makeFrame(f, [POLYLINE_STATIC]))
      );
      mockAxios.post = vi.fn().mockResolvedValue(
        answer({
          tracks: [DETECTED, SUPPLIED],
          kymobutler_weights: 'finetuned',
        })
      );
    });

    const render = () =>
      buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'GFP',
        detectVelocity: true,
      });

    it('reports points and phases as frame indices across a gap', async () => {
      const res = await render();

      expect(res.rowFrames).toEqual([0, 1, 5, 6]);
      // Rows 7 (past the last row) and 1.5 (not a row) are dropped.
      expect(res.tracks[0]).toMatchObject({
        id: 'a1',
        source: 'auto',
        points: [
          [1, 4],
          [5, 3],
          [6, 2],
        ],
      });
      // The phase ending on row 9 is dropped.
      expect(res.tracks[0].phases).toHaveLength(1);
      // (3 - 2) rows x 0.5 s. Rows 2..3 are frames 5..6, so this phase does
      // not straddle the gap; the next test covers one that does.
      expect(res.tracks[0].phases[0]).toMatchObject({
        startFrame: 5,
        endFrame: 6,
        durationS: 0.5,
      });
      expect(res.tracks[1]).toMatchObject({
        id: 'm_00000001',
        source: 'manual',
        points: [
          [0, 1],
          [1, 2],
        ],
      });
      expect(res.kymobutlerWeights).toBe('finetuned');
      // A static seed: no track was served.
      expect(res.trackId).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith(
        'Kymograph rows out of range',
        'KymographService',
        expect.objectContaining({
          videoContainerId: 'container-1',
          droppedPoints: 2,
          droppedPhases: 1,
        })
      );
    });

    it('counts the duration of a phase that straddles the gap in rows, not frames', async () => {
      mockAxios.post = vi.fn().mockResolvedValue(
        answer({
          tracks: [
            mlTrack({
              points: [
                [1, 1],
                [2, 2],
              ],
              phases: [mlPhase(1, 2)],
            }),
          ],
        })
      );
      const res = await render();

      // Rows 1..2 are frames 1..5: one row interval is 0.5 s, while the four
      // frame intervals between them would make it 2 s.
      expect(res.tracks[0].phases).toHaveLength(1);
      expect(res.tracks[0].phases[0]).toMatchObject({
        startFrame: 1,
        endFrame: 5,
        durationS: 0.5,
      });
    });

    it('names a detected track whose id and source keys are absent the same way', async () => {
      mockAxios.post = vi
        .fn()
        .mockResolvedValue(answer({ tracks: [DETECTED_BARE, SUPPLIED] }));
      const res = await render();

      expect(res.tracks.map(t => [t.id, t.source])).toEqual([
        ['a1', 'auto'],
        ['m_00000001', 'manual'],
      ]);
      // No `kymobutler_weights` in the payload.
      expect(res.kymobutlerWeights).toBeNull();
    });

    it('warns about nothing when every row is in range', async () => {
      mockAxios.post = vi
        .fn()
        .mockResolvedValue(answer({ tracks: [SUPPLIED] }));
      await render();
      expect(logger.warn).not.toHaveBeenCalledWith(
        'Kymograph rows out of range',
        expect.anything(),
        expect.anything()
      );
    });

    it('counts a duplicated frame row once in track mode', async () => {
      const tracked = {
        id: 'p',
        geometry: 'polyline',
        trackId: 'track_a',
        points: [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
        ],
      };
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [tracked]),
        makeFrame(1, [tracked]),
        makeFrame(1, [tracked], { id: 'frame-1b' }),
        makeFrame(2, [tracked]),
      ]);
      const res = await buildKymograph({
        videoContainerId: 'container-1',
        trackId: 'track_a',
        sourceChannel: 'GFP',
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.frames.map((f: { frame: number }) => f.frame)).toEqual([
        0, 1, 2,
      ]);
      expect(res.rowFrames).toEqual([0, 1, 2]);
    });
  });

  // ── Error propagation ─────────────────────────────────────────────────────

  describe('error propagation', () => {
    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
    });

    it('propagates axios errors from the ML service', async () => {
      mockAxios.post.mockRejectedValue(new Error('ML service unreachable'));
      await expect(
        buildKymograph({
          videoContainerId: 'container-1',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('ML service unreachable');
    });

    it('propagates prisma errors from findMany', async () => {
      mockPrisma.image.findMany.mockRejectedValue(new Error('DB timeout'));
      await expect(
        buildKymograph({
          videoContainerId: 'container-1',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).rejects.toThrow('DB timeout');
    });
  });

  // ── Corrupt polygon JSON ──────────────────────────────────────────────────

  describe('corrupt polygon JSON in frames', () => {
    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
    });

    // Tracked seed on purpose: static-line mode never reads another frame's
    // polygons at all, so a corrupt frame can only be exercised via a trackId.
    it('falls back to static seed when a frame has invalid JSON polygons', async () => {
      const frames = [
        makeFrame(0, [POLYLINE_TRACKED]),
        makeFrame(1, null, {
          segmentation: { polygons: 'NOT_JSON', updatedAt: SEG_UPDATED_AT },
        }),
      ];
      mockPrisma.image.findMany.mockResolvedValue(frames);
      // Should not throw — corrupt JSON causes fallback to seed geometry.
      await expect(
        buildKymograph({
          videoContainerId: 'container-1',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'IRM',
        })
      ).resolves.toBeDefined();

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.frames[1].polyline_rc).toEqual([
        [20, 10],
        [40, 30],
      ]);
    });
  });

  // ── Velocity mapping (detectVelocity) ──────────────────────────────────────
  describe('velocity mapping', () => {
    const ML_WITH_TRACKS = {
      data: {
        png_base64: 'iVBOR',
        csv_base64: 'ZnJhbW',
        frame_count: 2,
        length_px: 55,
        tracks: [
          {
            points: [
              [0, 10],
              [1, 11],
            ],
            net_pxframe: 0.5,
            snr: 4.2,
            total_run_time_frames: 4,
            total_run_displacement_px: 2,
            edge: 'right',
            intensity_signal: 800,
            intensity_background: 100,
            intensity_minus_bg: 700,
          },
        ],
      },
    };

    beforeEach(() => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      mockAxios.post = vi.fn().mockResolvedValue(ML_WITH_TRACKS);
    });

    const call = (detectVelocity: boolean) =>
      buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'GFP',
        detectVelocity,
      });

    it('forwards detect_velocity and converts px/frame → µm/s with calibration', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0.07245, frameIntervalMs: 400 })
      );
      const res = await call(true);

      // Forwards detection + intensity width + calibration + velocity cut-off
      // so the ML service can drop non-processive tracks before rendering.
      expect(mockAxios.post.mock.calls[0][1]).toMatchObject({
        detect_velocity: true,
        intensity_width: 5,
        min_net_velocity_um_s: 0.01,
        pixel_size_um: 0.07245,
        frame_interval_ms: 400,
      });
      // 1 px/frame = pixelSizeUm / (frameIntervalMs/1000) µm/s
      const factor = 0.07245 / (400 / 1000);
      expect(res.tracks).toHaveLength(1);
      expect(res.tracks?.[0].netVelocityPxPerFrame).toBe(0.5);
      expect(res.tracks?.[0].netVelocityUmPerSec).toBeCloseTo(0.5 * factor, 9);
      // Run length = displacement_px × pixelSizeUm; run time = frames × s/frame.
      expect(res.tracks?.[0].totalRunLengthUm).toBeCloseTo(2 * 0.07245, 9);
      expect(res.tracks?.[0].totalRunTimeS).toBeCloseTo(4 * (400 / 1000), 9);
      // Intensity + edge pass through unchanged (calibration-independent).
      expect(res.tracks?.[0].intensitySignal).toBe(800);
      expect(res.tracks?.[0].intensityBackground).toBe(100);
      expect(res.tracks?.[0].intensityMinusBackground).toBe(700);
      expect(res.tracks?.[0].edge).toBe('right');
      // An ml container older than the time-edge flag sends none: null, which
      // is not 'none' and keeps the answer out of every cache.
      expect(res.tracks?.[0].timeEdge).toBeNull();
      // Bright flag defaults to false when the ML track omits it.
      expect(res.tracks?.[0].bright).toBe(false);
      expect(res.pixelSizeUm).toBe(0.07245);
      expect(res.frameIntervalMs).toBe(400);
    });

    it('passes the time-edge flag through from the ML response', async () => {
      mockAxios.post = vi.fn().mockResolvedValue({
        data: {
          ...ML_WITH_TRACKS.data,
          tracks: [{ ...ML_WITH_TRACKS.data.tracks[0], time_edge: 'both' }],
        },
      });
      const res = await call(true);
      expect(res.tracks?.[0].timeEdge).toBe('both');
    });

    it('passes the bright outlier flag through from the ML response', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0.07245, frameIntervalMs: 400 })
      );
      mockAxios.post = vi.fn().mockResolvedValue({
        data: {
          ...ML_WITH_TRACKS.data,
          tracks: [{ ...ML_WITH_TRACKS.data.tracks[0], bright: true }],
        },
      });
      const res = await call(true);
      expect(res.tracks?.[0].bright).toBe(true);
    });

    it('returns null µm/s + null run totals but keeps px/frame & intensity when uncalibrated', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: null, frameIntervalMs: null })
      );
      const res = await call(true);

      expect(res.tracks?.[0].netVelocityUmPerSec).toBeNull();
      expect(res.tracks?.[0].netVelocityPxPerFrame).toBe(0.5);
      expect(res.tracks?.[0].totalRunLengthUm).toBeNull();
      expect(res.tracks?.[0].totalRunTimeS).toBeNull();
      // Intensity + edge are still reported (they don't need calibration).
      expect(res.tracks?.[0].intensityMinusBackground).toBe(700);
      expect(res.tracks?.[0].edge).toBe('right');
      // Without calibration the µm/s cut-off can't be applied → no
      // pixel_size_um / frame_interval_ms forwarded to the ML service.
      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
        'pixel_size_um'
      );
      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
        'frame_interval_ms'
      );
      expect(res.pixelSizeUm).toBeNull();
    });

    it('treats frameIntervalMs=0 as uncalibrated for time/velocity (no divide-by-zero)', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0.07245, frameIntervalMs: 0 })
      );
      const res = await call(true);
      // No frame interval → velocity µm/s and run time s are null...
      expect(res.tracks?.[0].netVelocityUmPerSec).toBeNull();
      expect(res.tracks?.[0].totalRunTimeS).toBeNull();
      // ...but pixel size is valid, so run LENGTH stays calibrated.
      expect(res.tracks?.[0].totalRunLengthUm).toBeCloseTo(2 * 0.07245, 9);
      // frame_interval_ms=0 must NOT be forwarded (ML field is gt=0 → 422).
      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
        'frame_interval_ms'
      );
    });

    it('treats pixelSizeUm=0 as uncalibrated for length (consistent with the >0 forwarding guard)', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0, frameIntervalMs: 400 })
      );
      const res = await call(true);
      // pixelSizeUm=0 means no length/velocity calibration → null, NOT 0 µm.
      expect(res.tracks?.[0].totalRunLengthUm).toBeNull();
      expect(res.tracks?.[0].netVelocityUmPerSec).toBeNull();
      expect(res.tracks?.[0].totalRunTimeS).toBeCloseTo(4 * (400 / 1000), 9);
      // pixel_size_um=0 must NOT be forwarded (ML field is gt=0).
      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
        'pixel_size_um'
      );
    });

    it.each([
      ['a 72 dpi TIFF', 25_400 / 72],
      ['a 2400 dpi print resolution', 25_400 / 2400],
    ])(
      'passes over %s as no calibration, the MT metrics sheet rule (mtScale.plausibleVideoScale)',
      async (_label, printScale) => {
        mockPrisma.image.findUnique.mockResolvedValue(
          makeContainer({ pixelSizeUm: printScale, frameIntervalMs: 400 })
        );
        const res = await call(true);
        // In px, like a video without a pixel size -- never ~4800x too long.
        expect(res.pixelSizeUm).toBeNull();
        expect(res.tracks?.[0].totalRunLengthUm).toBeNull();
        expect(res.tracks?.[0].netVelocityUmPerSec).toBeNull();
        expect(res.tracks?.[0].netVelocityPxPerFrame).toBe(0.5);
        // ...and the ML's µm/s cut-off is not computed on the print scale.
        expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
          'pixel_size_um'
        );
      }
    );

    it('keeps a microscope scale up to the limit (10 µm/px)', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 10, frameIntervalMs: 400 })
      );
      const res = await call(true);
      expect(res.pixelSizeUm).toBe(10);
      expect(mockAxios.post.mock.calls[0][1]).toHaveProperty(
        'pixel_size_um',
        10
      );
    });

    it('scales run length + velocity by px_per_column (long MT, compressed column axis)', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0.07245, frameIntervalMs: 400 })
      );
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_WITH_TRACKS.data, px_per_column: 2.5 },
      });
      const res = await call(true);
      // 1 column now spans 2.5 px → µm-per-column = 0.07245 × 2.5.
      const umPerCol = 0.07245 * 2.5;
      expect(res.tracks?.[0].totalRunLengthUm).toBeCloseTo(2 * umPerCol, 9);
      expect(res.tracks?.[0].netVelocityUmPerSec).toBeCloseTo(
        (0.5 * umPerCol) / (400 / 1000),
        9
      );
      // Run time is unaffected by px_per_column (purely temporal).
      expect(res.tracks?.[0].totalRunTimeS).toBeCloseTo(4 * (400 / 1000), 9);
    });

    describe('on the recorded clock (the times the microscope stored)', () => {
      // Four frames with a 25 s pause before frame 1 and 5 s steps after it,
      // the shape of a real 5 s ND2 film (2026-12-18). The recording starts at
      // 100 ms; times are counted from the first frame.
      const RECORDED = {
        pixelSizeUm: 0.1,
        frameIntervalMs: 5000,
        frameTimesMs: [100, 25_100, 30_100, 35_100],
        frameCount: 4,
      };
      const ML_ROWS = {
        data: {
          ...ML_WITH_TRACKS.data,
          frame_count: 4,
          tracks: [
            {
              ...ML_WITH_TRACKS.data.tracks[0],
              // 3 columns over rows 0..3: 1 column per row.
              points: [
                [0, 10],
                [3, 13],
              ],
              net_pxframe: 1,
              total_run_time_frames: 1,
              total_run_displacement_px: 1,
              phases: [
                { direction: 1, t0: 0, t1: 1, v_pxframe: 1, displacement_px: 1, intensity_signal: null, intensity_background: null, intensity_minus_bg: null },
                { direction: 0, t0: 1, t1: 3, v_pxframe: 0, displacement_px: 0, intensity_signal: null, intensity_background: null, intensity_minus_bg: null },
              ],
            },
          ],
        },
      };

      beforeEach(() => {
        mockPrisma.image.findMany.mockResolvedValue(
          [0, 1, 2, 3].map(f => makeFrame(f, [POLYLINE_STATIC]))
        );
        mockAxios.post = vi.fn().mockResolvedValue(ML_ROWS);
      });

      it('sends the row times and converts over the time that really passed', async () => {
        mockPrisma.image.findUnique.mockResolvedValue(makeContainer(RECORDED));
        const res = await call(true);

        expect(mockAxios.post.mock.calls[0][1].row_times_ms).toEqual([
          0, 25_000, 30_000, 35_000,
        ]);
        // Never the nominal interval for a recorded video's cut-off.
        expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
          'frame_interval_ms'
        );
        expect(res.timeBasis).toBe('recorded');
        const tr = res.tracks![0];
        // 3 columns x 0.1 µm over 35 s, not over 3 x 5 s.
        expect(tr.netVelocityUmPerSec).toBeCloseTo(0.3 / 35, 9);
        expect(tr.netVelocityPxPerFrame).toBe(1);
        // The run is rows 0..1: the 25 s pause, not one 5 s interval.
        expect(tr.phases[0].durationS).toBeCloseTo(25, 9);
        expect(tr.phases[0].velocityUmPerSec).toBeCloseTo(0.1 / 25, 9);
        expect(tr.phases[1].durationS).toBeCloseTo(10, 9);
        expect(tr.phases[1].velocityUmPerSec).toBe(0);
        // Run time sums the run phases only.
        expect(tr.totalRunTimeS).toBeCloseTo(25, 9);
        // Length does not depend on the clock.
        expect(tr.totalRunLengthUm).toBeCloseTo(0.1, 9);
      });

      // An ML older than the field (`extra='forbid'`) refuses the request.
      it('asks an ML older than row_times_ms once more without it, and caches nothing', async () => {
        mockPrisma.image.findUnique.mockResolvedValue(makeContainer(RECORDED));
        (axios as unknown as { isAxiosError: unknown }).isAxiosError = (
          e: { isAxiosError?: boolean } | null
        ) => e?.isAxiosError === true;
        mockAxios.post = vi
          .fn()
          .mockRejectedValueOnce(
            Object.assign(new Error('Request failed with status code 422'), {
              isAxiosError: true,
              response: {
                status: 422,
                data: {
                  detail: [
                    {
                      type: 'extra_forbidden',
                      loc: ['body', 'row_times_ms'],
                      msg: 'Extra inputs are not permitted',
                    },
                  ],
                },
              },
            })
          )
          .mockResolvedValue(ML_ROWS);

        const res = await buildKymograph({
          videoContainerId: 'container-1',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'GFP',
          detectVelocity: true,
          useCache: true,
        });

        expect(mockAxios.post).toHaveBeenCalledTimes(2);
        const { row_times_ms: sentTimes, ...rest } = mockAxios.post.mock.calls[0][1];
        expect(sentTimes).toEqual([0, 25_000, 30_000, 35_000]);
        expect(mockAxios.post.mock.calls[1][1]).toEqual(rest);
        expect(mockAxios.post.mock.calls[1][1]).not.toHaveProperty('frame_interval_ms');
        // Node still converts on the recorded clock.
        expect(res.timeBasis).toBe('recorded');
        expect(res.tracks![0].netVelocityUmPerSec).toBeCloseTo(0.3 / 35, 9);
        expect(cacheMocks.set).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          'ML refused row_times_ms: kymograph asked again without it',
          'KymographService',
          expect.objectContaining({ videoContainerId: 'container-1', cutOff: 'off' })
        );
      });

      it('stays on the nominal clock, body unchanged, without usable times', async () => {
        for (const frameTimesMs of [null, [100, 25_100, 30_100]]) {
          mockAxios.post.mockClear();
          mockPrisma.image.findUnique.mockResolvedValue(
            makeContainer({ ...RECORDED, frameTimesMs })
          );
          const res = await call(true);

          expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
            'row_times_ms'
          );
          expect(mockAxios.post.mock.calls[0][1].frame_interval_ms).toBe(5000);
          expect(res.timeBasis).toBe('nominal');
          const tr = res.tracks![0];
          expect(tr.netVelocityUmPerSec).toBeCloseTo((1 * 0.1) / 5, 9);
          expect(tr.phases[0].durationS).toBeCloseTo(5, 9);
          expect(tr.phases[1].durationS).toBeCloseTo(10, 9);
          expect(tr.totalRunTimeS).toBeCloseTo(5, 9);
        }
      });
    });

    it('surfaces velocity_error and filtered_track_count from the ML response', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0.07245, frameIntervalMs: 400 })
      );
      mockAxios.post = vi.fn().mockResolvedValue({
        data: {
          ...ML_WITH_TRACKS.data,
          tracks: [],
          velocity_error: 'boom',
          filtered_track_count: 3,
        },
      });
      const res = await call(true);
      expect(res.velocityError).toBe('boom');
      expect(res.filteredTrackCount).toBe(3);
    });

    it('omits tracks and the detect_velocity flag when not requested', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockAxios.post = vi.fn().mockResolvedValue(ML_RESPONSE);
      const res = await call(false);

      expect(mockAxios.post.mock.calls[0][1]).not.toHaveProperty(
        'detect_velocity'
      );
      expect(res.tracks).toBeUndefined();
    });
  });

  // ── An ML older than include_raw ─────────────────────────────────────────
  describe('an ML older than include_raw', () => {
    const INPUT = {
      videoContainerId: 'container-1',
      polylineId: 'poly-1',
      frameIndex: 0,
      sourceChannel: 'IRM',
      includeRaw: true,
      useCache: true,
    };
    /** What FastAPI answers a field `extra='forbid'` does not know
     *  (`validation_exception_handler` in api/main.py). */
    const refused = (field: string) =>
      Object.assign(new Error('Request failed with status code 422'), {
        isAxiosError: true,
        response: {
          status: 422,
          data: {
            detail: [
              {
                type: 'extra_forbidden',
                loc: ['body', field],
                msg: 'Extra inputs are not permitted',
              },
            ],
          },
        },
      });

    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, [POLYLINE_STATIC]),
      ]);
      (axios as unknown as { isAxiosError: unknown }).isAxiosError = (
        e: { isAxiosError?: boolean } | null
      ) => e?.isAxiosError === true;
    });

    it('is asked once more without it, and the answer has no raw samples and is not cached', async () => {
      mockAxios.post = vi
        .fn()
        .mockRejectedValueOnce(refused('include_raw'))
        .mockResolvedValue(ML_RESPONSE);
      const res = await buildKymograph(INPUT);
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
      expect(mockAxios.post.mock.calls[0][1].include_raw).toBe(true);
      expect(mockAxios.post.mock.calls[1][1]).not.toHaveProperty('include_raw');
      // Everything else of the body is the same.
      const { include_raw: _first, ...firstRest } = mockAxios.post.mock.calls[0][1];
      expect(mockAxios.post.mock.calls[1][1]).toEqual(firstRest);
      expect(res.pngBase64).toBe('iVBOR');
      expect(res.rawPngBase64).toBeNull();
      expect(cacheMocks.set).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'ML refused include_raw: kymograph asked again without it',
        'KymographService',
        expect.objectContaining({ videoContainerId: 'container-1' })
      );
    });

    it('a 422 for another field is not asked again', async () => {
      mockAxios.post = vi.fn().mockRejectedValue(refused('line_width'));
      await expect(buildKymograph(INPUT)).rejects.toThrow('422');
      expect(mockAxios.post).toHaveBeenCalledTimes(1);
    });

    it('a request that did not send it is not asked again', async () => {
      mockAxios.post = vi.fn().mockRejectedValue(refused('include_raw'));
      await expect(
        buildKymograph({ ...INPUT, includeRaw: false })
      ).rejects.toThrow('422');
      expect(mockAxios.post).toHaveBeenCalledTimes(1);
    });

    it('a refusal of the retry is the error', async () => {
      mockAxios.post = vi.fn().mockRejectedValue(refused('include_raw'));
      await expect(buildKymograph(INPUT)).rejects.toThrow('422');
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });
  });

  // ── The ML's answer version ───────────────────────────────────────────────
  describe('the answer version', () => {
    const INPUT = {
      videoContainerId: 'container-1',
      polylineId: 'poly-1',
      frameIndex: 0,
      sourceChannel: 'IRM',
    };

    beforeEach(() => {
      forgetKymographAnswerVersion();
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
    });

    it('is mapped, and noted as the ML current one without asking it', async () => {
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_RESPONSE.data, answer_version: '2026-12-18.1+finetuned:33bf' },
      });
      const res = await buildKymograph(INPUT);
      expect(res.answerVersion).toBe('2026-12-18.1+finetuned:33bf');
      expect(await kymographAnswerVersion()).toBe('2026-12-18.1+finetuned:33bf');
    });

    it('an answer of an ML older than the field names none', async () => {
      const res = await buildKymograph(INPUT);
      expect(res.answerVersion).toBeNull();
    });
  });

  describe('timeEdge at the exits', () => {
    const base = { tracks: [{ timeEdge: 'first' }, { timeEdge: null }] } as unknown as KymographServiceResult;

    it('everyTrackHasTimeEdge is false when one track lacks it, true for none or all', () => {
      expect(everyTrackHasTimeEdge(base)).toBe(false);
      expect(everyTrackHasTimeEdge({ ...base, tracks: undefined })).toBe(true);
      expect(
        everyTrackHasTimeEdge({ ...base, tracks: [base.tracks![0]] })
      ).toBe(true);
    });

    it("withWireTimeEdges sends an unknown flag as 'none' and leaves a known one", () => {
      expect(withWireTimeEdges(base).tracks?.map(t => t.timeEdge)).toEqual([
        'first',
        'none',
      ]);
      const known = { ...base, tracks: [base.tracks![0]] };
      expect(withWireTimeEdges(known)).toBe(known);
    });
  });

  // ── Response cache ─────────────────────────────────────────────────────────
  describe('response cache', () => {
    // The cache is opt-IN; the kymograph route is the caller that opts in.
    const INPUT = {
      videoContainerId: 'container-1',
      polylineId: 'poly-1',
      frameIndex: 0,
      sourceChannel: 'IRM',
      useCache: true,
    };

    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, [POLYLINE_STATIC]),
      ]);
    });

    /** The key `buildKymograph` looked up on its Nth call. */
    const lookupKey = (call: number): string =>
      cacheMocks.get.mock.calls[call][0] as string;

    it('serves a repeat request from cache without calling the ML service', async () => {
      const cold = await buildKymograph(INPUT);
      expect(mockAxios.post).toHaveBeenCalledTimes(1);
      expect(cacheMocks.set).toHaveBeenCalledTimes(1);

      const warm = await buildKymograph(INPUT);
      expect(mockAxios.post).toHaveBeenCalledTimes(1);
      expect(warm).toEqual(cold);
      expect(lookupKey(1)).toBe(lookupKey(0));
    });

    it('a request for the raw samples never reads an entry without them', async () => {
      await buildKymograph(INPUT);
      await buildKymograph({ ...INPUT, includeRaw: true });
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post.mock.calls[1][1].include_raw).toBe(true);
    });

    it('an answer that lacks the raw samples it was asked for is not cached', async () => {
      // The default ML answer here carries no raw fields. Cached, it would sit
      // under the raw key for 30 minutes and every editor open in that time
      // would get a picture it cannot window.
      await buildKymograph({ ...INPUT, includeRaw: true });
      expect(cacheMocks.set).not.toHaveBeenCalled();
      mockAxios.post = vi.fn().mockResolvedValue({
        data: {
          png_base64: 'iVBOR',
          csv_base64: 'ZnJhbW',
          frame_count: 2,
          length_px: 55,
          raw_png_b64: 'UkFX',
          raw_min: 1,
          raw_max: 9,
        },
      });
      const second = await buildKymograph({ ...INPUT, includeRaw: true });
      expect(mockAxios.post).toHaveBeenCalledTimes(1);
      expect(second.rawPngBase64).toBe('UkFX');
      expect(cacheMocks.set).toHaveBeenCalledTimes(1);
    });

    it('an answer whose track lacks time_edge (an ML older than the flag) is served but not cached', async () => {
      const track = {
        points: [
          [0, 10],
          [1, 11],
        ],
        net_pxframe: 0.5,
        snr: 4.2,
        total_run_time_frames: 4,
        total_run_displacement_px: 2,
        edge: 'right',
        intensity_signal: 800,
        intensity_background: 100,
        intensity_minus_bg: 700,
      };
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_RESPONSE.data, tracks: [track] },
      });
      const first = await buildKymograph({ ...INPUT, detectVelocity: true });
      expect(first.tracks?.[0].timeEdge).toBeNull();
      expect(cacheMocks.set).not.toHaveBeenCalled();
      await buildKymograph({ ...INPUT, detectVelocity: true });
      expect(mockAxios.post).toHaveBeenCalledTimes(2);

      // The same answer with the flag is cached.
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_RESPONSE.data, tracks: [{ ...track, time_edge: 'none' }] },
      });
      await buildKymograph({ ...INPUT, detectVelocity: true });
      expect(cacheMocks.set).toHaveBeenCalledTimes(1);
    });

    it('a warm hit does not read any frame polygons', async () => {
      await buildKymograph(INPUT);
      mockPrisma.image.findMany.mockClear();

      await buildKymograph(INPUT);
      // Exactly one query: the frame metadata. No polygons are fetched.
      expect(mockPrisma.image.findMany).toHaveBeenCalledTimes(1);
      const select = mockPrisma.image.findMany.mock.calls[0][0].select;
      expect(select.segmentation.select).not.toHaveProperty('polygons');
    });

    it('MISSES the cache after an edit bumps Segmentation.updatedAt', async () => {
      const cold = await buildKymograph(INPUT);
      expect(cold.pngBase64).toBe('iVBOR');

      // Same container, same frames, same polyline id — the user moved a
      // vertex, so only the geometry and Prisma's @updatedAt change.
      const edited = {
        ...POLYLINE_STATIC,
        points: [
          { x: 11, y: 21 },
          { x: 31, y: 41 },
        ],
      };
      const bumped = new Date(SEG_UPDATED_AT.getTime() + 1000);
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, null, {
          segmentation: {
            polygons: JSON.stringify([edited]),
            updatedAt: bumped,
          },
        }),
        makeFrame(1, null, {
          segmentation: {
            polygons: JSON.stringify([edited]),
            updatedAt: bumped,
          },
        }),
      ]);
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_RESPONSE.data, png_base64: 'AFTER_EDIT' },
      });

      const warm = await buildKymograph(INPUT);
      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(1);
      // The re-render sampled the MOVED polyline, and the caller got it.
      expect(mockAxios.post.mock.calls[0][1].frames[0].polyline_rc).toEqual([
        [21, 11],
        [41, 31],
      ]);
      expect(warm.pngBase64).toBe('AFTER_EDIT');
    });

    it('MISSES the cache when the intensity floor changes', async () => {
      // The floor is applied by the ML service (so the overlay stays in step
      // with the table), which means a different floor is a different response
      // and has to be a different key. Without it the modal would serve the
      // previous threshold's tracks and the control would look inert — the
      // failure mode is silent, which is why it is pinned here.
      // The two calls differ in the floor and NOTHING else — including
      // `detectVelocity`, which would otherwise change the key on its own and
      // let this test pass with the floor missing from it.
      const withVelocity = { ...INPUT, detectVelocity: true };
      const cold = await buildKymograph(withVelocity);
      expect(cold.pngBase64).toBe('iVBOR');

      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_RESPONSE.data, png_base64: 'FILTERED' },
      });
      const warm = await buildKymograph({
        ...withVelocity,
        minIntensityMinusBg: 20,
      });

      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(1);
      expect(mockAxios.post.mock.calls[0][1].min_intensity_minus_bg).toBe(20);
      expect(warm.pngBase64).toBe('FILTERED');
    });

    it('MISSES the cache when a frame image row is rewritten', async () => {
      await buildKymograph(INPUT);
      // A re-extracted channel PNG changes the pixels the kymograph samples
      // while leaving the segmentation untouched.
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC], {
          updatedAt: new Date(IMAGE_UPDATED_AT.getTime() + 1000),
        }),
        makeFrame(1, [POLYLINE_STATIC]),
      ]);

      await buildKymograph(INPUT);
      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('MISSES the cache when a frame is added to the container', async () => {
      await buildKymograph(INPUT);
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, [POLYLINE_STATIC]),
        makeFrame(2, [POLYLINE_STATIC]),
      ]);

      await buildKymograph(INPUT);
      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('never touches Redis for a caller that did not opt in', async () => {
      // The export fan-out's shape: renders every polyline once and never
      // re-reads the result, so it must not fill a noeviction Redis.
      const exportInput = { ...INPUT, useCache: undefined };
      await buildKymograph(exportInput);
      await buildKymograph(exportInput);

      expect(cacheMocks.get).not.toHaveBeenCalled();
      expect(cacheMocks.set).not.toHaveBeenCalled();
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('MISSES the cache when the seed frame is edited outside the frameFilter', async () => {
      // The seed polyline is the geometry every frame falls back to, so an
      // edit to it must invalidate even though its own frame is not rendered.
      const filtered = { ...INPUT, frameFilter: [1, 2] };
      const frames = (seedUpdatedAt: Date) => [
        makeFrame(0, [POLYLINE_STATIC], {
          segmentation: {
            polygons: JSON.stringify([POLYLINE_STATIC]),
            updatedAt: seedUpdatedAt,
          },
        }),
        makeFrame(1, [POLYLINE_STATIC]),
        makeFrame(2, [POLYLINE_STATIC]),
      ];
      mockPrisma.image.findMany.mockResolvedValue(frames(SEG_UPDATED_AT));
      await buildKymograph(filtered);

      mockPrisma.image.findMany.mockResolvedValue(
        frames(new Date(SEG_UPDATED_AT.getTime() + 1000))
      );
      await buildKymograph(filtered);

      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('MISSES the cache when the video gains recorded frame times', async () => {
      // A backfill writes the times; the stored µm/s and seconds were on the
      // nominal clock and must not be served again.
      await buildKymograph(INPUT);
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ frameTimesMs: [0, 4000], frameCount: 2 })
      );
      await buildKymograph(INPUT);
      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('MISSES the cache when the frame SET changes but its size does not', async () => {
      await buildKymograph(INPUT);
      // Frame 1 deleted, frame 5 present: same count, different frames, so a
      // key that carried only the frame count would wrongly hit.
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(5, [POLYLINE_STATIC]),
      ]);

      await buildKymograph(INPUT);
      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('MISSES the cache when the container row changes', async () => {
      await buildKymograph(INPUT);
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({
          updatedAt: new Date(CONTAINER_UPDATED_AT.getTime() + 1000),
        })
      );

      await buildKymograph(INPUT);
      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('keys separately on every render parameter', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC, { ...POLYLINE_STATIC, id: 'poly-2' }]),
        makeFrame(1, [POLYLINE_STATIC, { ...POLYLINE_STATIC, id: 'poly-2' }]),
      ]);
      const variants = [
        INPUT,
        { ...INPUT, polylineId: 'poly-2' },
        { ...INPUT, frameIndex: 1 },
        { ...INPUT, sourceChannel: 'TIRF' },
        { ...INPUT, channelColor: '#ff0000' },
        { ...INPUT, detectVelocity: true },
        { ...INPUT, detectVelocity: true, renderOverlay: true },
        { ...INPUT, renderProfiles: true },
        { ...INPUT, intensityWidth: 7 },
        // The line width changes the sampled matrix itself, so two widths must
        // never share an entry — a hit would show the user the same picture
        // after they moved the control.
        { ...INPUT, lineWidth: 5 },
        { ...INPUT, lineWidth: 5, lineReduce: 'max' as const },
        { ...INPUT, frameFilter: [0] },
        { ...INPUT, includeCsv: false },
        { ...INPUT, videoContainerId: 'container-2' },
      ];
      for (const variant of variants) {
        await buildKymograph(variant);
      }

      const keys = cacheMocks.get.mock.calls.map(c => c[0]);
      expect(new Set(keys).size).toBe(variants.length);
      // Every one of them was a miss, so every one reached the ML service.
      expect(mockAxios.post).toHaveBeenCalledTimes(variants.length);
    });

    it('caches calibration alongside the container timestamp', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0.07245 })
      );
      await buildKymograph(INPUT);
      // Same updatedAt (a raw-SQL backfill does not bump it), new calibration.
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ pixelSizeUm: 0.1 })
      );
      await buildKymograph(INPUT);

      expect(lookupKey(1)).not.toBe(lookupKey(0));
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('does not cache a response whose velocity detection crashed', async () => {
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_RESPONSE.data, velocity_error: 'blob detector blew up' },
      });
      await buildKymograph({ ...INPUT, detectVelocity: true });
      expect(cacheMocks.set).not.toHaveBeenCalled();

      // The next request retries the ML service instead of replaying the error.
      await buildKymograph({ ...INPUT, detectVelocity: true });
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('does not cache a response the ML service returned without a PNG', async () => {
      mockAxios.post = vi
        .fn()
        .mockResolvedValue({ data: { ...ML_RESPONSE.data, png_base64: '' } });
      await buildKymograph(INPUT);
      expect(cacheMocks.set).not.toHaveBeenCalled();
    });

    it('does not cache a response over the 4 MB entry limit', async () => {
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { ...ML_RESPONSE.data, csv_base64: 'x'.repeat(5 * 1024 * 1024) },
      });
      const result = await buildKymograph(INPUT);
      // Still returned to the caller — only the store is skipped.
      expect(result.csvBase64).toHaveLength(5 * 1024 * 1024);
      expect(cacheMocks.set).not.toHaveBeenCalled();
    });

    it('renders normally when Redis is unavailable', async () => {
      // executeRedisCommand swallows a dead client: get resolves null, set false.
      cacheMocks.get.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      cacheMocks.set.mockResolvedValueOnce(false).mockResolvedValueOnce(false);

      const first = await buildKymograph(INPUT);
      const second = await buildKymograph(INPUT);
      expect(first).toEqual(second);
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('serves a CSV caller a fresh render, not a cached includeCsv:false result', async () => {
      mockAxios.post = vi
        .fn()
        .mockResolvedValueOnce({
          data: { ...ML_RESPONSE.data, csv_base64: null },
        })
        .mockResolvedValue(ML_RESPONSE);

      const withoutCsv = await buildKymograph({ ...INPUT, includeCsv: false });
      expect(withoutCsv.csvBase64).toBeNull();
      const withCsv = await buildKymograph(INPUT);

      expect(mockAxios.post).toHaveBeenCalledTimes(2);
      expect(withCsv.csvBase64).toBe('ZnJhbW');
    });

    describe('of tracked microtubules', () => {
      /** The calls of a cache mock made for the response cache. A tracked
       *  render also reads and writes the track index, under its own
       *  namespace. `optsAt` is where the options argument sits. */
      const responseCacheCalls = (
        mock: ReturnType<typeof vi.fn>,
        optsAt: number
      ) =>
        mock.mock.calls.filter(c => c[optsAt]?.namespace === 'kymograph');
      const responseCacheKeys = () =>
        responseCacheCalls(cacheMocks.get, 1).map(c => c[0] as string);

      /** Frames 0..4: `track_a` in frames 1 and 3 with different geometry,
       *  `track_b` in every frame. */
      const trackedFrames = () =>
        [0, 1, 2, 3, 4].map(f =>
          makeFrame(f, [
            ...(f === 1
              ? [{ ...POLYLINE_STATIC, id: 'p1', trackId: 'track_a' }]
              : []),
            ...(f === 3
              ? [
                  {
                    id: 'p3',
                    geometry: 'polyline',
                    trackId: 'track_a',
                    points: [
                      { x: 12, y: 22 },
                      { x: 34, y: 44 },
                    ],
                  },
                ]
              : []),
            {
              id: `b${f}`,
              geometry: 'polyline',
              trackId: 'track_b',
              points: [
                { x: 50, y: 60 },
                { x: 70, y: 80 },
              ],
            },
          ])
        );
      const base = {
        videoContainerId: 'container-1',
        sourceChannel: 'IRM',
        useCache: true,
      };

      beforeEach(() => {
        mockPrisma.image.findMany.mockResolvedValue(trackedFrames());
      });

      it('keys a trackId render apart from a legacy polyline render of the same MT, and two MTs apart', async () => {
        await buildKymograph({ ...base, trackId: 'track_a' });
        await buildKymograph({ ...base, polylineId: 'p1', frameIndex: 1 });
        await buildKymograph({ ...base, trackId: 'track_b' });

        expect(mockAxios.post).toHaveBeenCalledTimes(3);
        expect(new Set(responseCacheKeys()).size).toBe(3);
        expect(responseCacheCalls(cacheMocks.set, 2)).toHaveLength(3);

        // The legacy request again: a warm hit, still naming its track.
        const warm = await buildKymograph({
          ...base,
          polylineId: 'p1',
          frameIndex: 1,
        });
        expect(mockAxios.post).toHaveBeenCalledTimes(3);
        expect(warm.trackId).toBe('track_a');
      });

      it('never caches a measure request', async () => {
        const measure = {
          ...base,
          trackId: 'track_a',
          detectVelocity: true,
          trajectories: [
            {
              id: 'm_00000001',
              source: 'manual' as const,
              points: [
                [1, 2],
                [3, 4],
              ] as Array<[number, number]>,
            },
          ],
        };
        await buildKymograph(measure);
        await buildKymograph(measure);

        expect(mockAxios.post).toHaveBeenCalledTimes(2);
        expect(responseCacheCalls(cacheMocks.get, 1)).toEqual([]);
        expect(responseCacheCalls(cacheMocks.set, 2)).toEqual([]);
      });

      it('never writes a track-mode render that used a frameFilter', async () => {
        const profiles = { ...base, trackId: 'track_a', frameFilter: [0, 2] };
        await buildKymograph(profiles);
        await buildKymograph(profiles);

        expect(mockAxios.post).toHaveBeenCalledTimes(2);
        // Looked up, never written.
        expect(responseCacheKeys()).toHaveLength(2);
        expect(responseCacheCalls(cacheMocks.set, 2)).toEqual([]);
      });

      it('never writes a frameFilter render of a polyline whose track serves it', async () => {
        // No trackId in the request, but the seed p1 is tracked, so the render
        // is the track's: a row can sample frame 3's polyline, which the key
        // does not stamp.
        const legacy = {
          ...base,
          polylineId: 'p1',
          frameIndex: 1,
          frameFilter: [0, 2],
        };
        const first = await buildKymograph(legacy);
        await buildKymograph(legacy);

        expect(first.trackId).toBe('track_a');
        expect(mockAxios.post).toHaveBeenCalledTimes(2);
        expect(responseCacheKeys()).toHaveLength(2);
        expect(responseCacheCalls(cacheMocks.set, 2)).toEqual([]);
      });
    });
  });

  // ── Polygon fetch cost ─────────────────────────────────────────────────────
  describe('polygon fetch cost', () => {
    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
    });

    /** `where` of the Nth image.findMany call. */
    const whereOf = (call: number) =>
      mockPrisma.image.findMany.mock.calls[call][0].where;

    it('reads frame metadata without the polygons column', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      const select = mockPrisma.image.findMany.mock.calls[0][0].select;
      expect(select).not.toHaveProperty('polygons');
      expect(select.segmentation.select).toEqual({ updatedAt: true });
    });

    it('reads only the seed frame polygons in static-line mode', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, [POLYLINE_STATIC]),
        makeFrame(2, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 1,
        sourceChannel: 'IRM',
      });

      // Metadata, then the seed frame's polygons. Nothing else: the other
      // frames reuse the seed geometry, so their polygons are never read.
      expect(mockPrisma.image.findMany).toHaveBeenCalledTimes(2);
      expect(whereOf(1).frameIndex).toEqual({ in: [1] });
    });

    it('a tracked seed reads its own frame, then loads the container once for the plan', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_TRACKED]),
        makeFrame(1, [POLYLINE_TRACKED]),
        makeFrame(2, [POLYLINE_TRACKED]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });

      // Metadata, the seed frame (is it tracked?), the container stamp, then
      // the whole container once for the track's frame plan.
      expect(mockPrisma.image.findMany).toHaveBeenCalledTimes(4);
      expect(mockPrisma.image.findMany.mock.calls[0][0].select).toEqual({
        id: true,
        frameIndex: true,
        updatedAt: true,
        segmentation: { select: { updatedAt: true } },
      });
      expect(whereOf(1).frameIndex).toEqual({ in: [0] });
      expect(mockPrisma.image.findMany.mock.calls[2][0].select).toEqual({
        id: true,
        frameIndex: true,
        segmentation: { select: { id: true, updatedAt: true } },
      });
      const contextQuery = mockPrisma.image.findMany.mock.calls[3][0];
      expect(contextQuery.where).toEqual({ parentVideoId: 'container-1' });
      expect(contextQuery.select.segmentation.select.polygons).toBe(true);
      // Asserted structurally: a mocked Prisma cannot reproduce the duplicate
      // (parentVideoId, frameIndex) rows this ordering exists to disambiguate,
      // but dropping it would silently let one cache key back two renders.
      expect(contextQuery.orderBy).toEqual([
        { frameIndex: 'asc' },
        { id: 'asc' },
      ]);
    });

    it('a tracked seed with a profiles selection samples only the selected rows', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_TRACKED]),
        makeFrame(1, [POLYLINE_TRACKED]),
        makeFrame(2, [POLYLINE_TRACKED]),
        makeFrame(3, [POLYLINE_TRACKED]),
      ]);
      // No detectVelocity: profiles are the one track-mode use of a selection.
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        frameFilter: [0, 2],
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.tracked).toBe(true);
      expect(body.frames.map((f: { frame: number }) => f.frame)).toEqual([
        0, 2,
      ]);
    });

    it("a tracked seed selected alone still samples T's plan row", async () => {
      // The row comes from the track's frame plan even when the selection is
      // the seed's own frame, so it follows the plan's rule for T's polyline
      // in a frame: the first TRACKABLE one. The one-point stub listed first
      // carries T too, and is skipped.
      const stub = { id: 'stub', trackId: 'track-abc', points: [{ x: 9, y: 9 }] };
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [stub, POLYLINE_TRACKED]),
        makeFrame(1, [POLYLINE_TRACKED]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        frameFilter: [0],
      });

      const body = mockAxios.post.mock.calls[0][1];
      expect(body.frames.map((f: { frame: number }) => f.frame)).toEqual([0]);
      expect(body.frames[0].polyline_rc).toEqual([
        [20, 10],
        [40, 30],
      ]);
    });

    it('orders frame metadata by frameIndex, then id', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      });
      expect(mockPrisma.image.findMany.mock.calls[0][0].orderBy).toEqual([
        { frameIndex: 'asc' },
        { id: 'asc' },
      ]);
    });

    it('loads a container context with the same frame order as fetchPolygonsByFrame', async () => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      await loadKymographContainerContext('container-1');
      expect(mockPrisma.image.findMany.mock.calls[0][0].orderBy).toEqual([
        { frameIndex: 'asc' },
        { id: 'asc' },
      ]);
    });

    it('loads a container context with everything a build reads from it', async () => {
      const container = makeContainer({
        channels: [{ name: 'IRM' }],
        pixelSizeUm: 0.5,
        frameIntervalMs: 200,
      });
      mockPrisma.image.findUnique.mockResolvedValue(container);
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, null),
      ]);

      const ctx = await loadKymographContainerContext('container-1');

      expect(ctx).toEqual({
        container: {
          id: 'container-1',
          projectId: 'project-1',
          channels: [{ name: 'IRM' }],
          pixelSizeUm: 0.5,
          frameIntervalMs: 200,
          // The recorded clock's inputs; absent on this row, so null.
          frameTimesMs: null,
          frameCount: null,
          updatedAt: CONTAINER_UPDATED_AT,
        },
        frames: [
          {
            id: 'frame-0',
            frameIndex: 0,
            updatedAt: IMAGE_UPDATED_AT,
            segmentationUpdatedAt: SEG_UPDATED_AT,
            polygonsJson: JSON.stringify([POLYLINE_STATIC]),
          },
          // A frame without a segmentation still has an image to sample.
          {
            id: 'frame-1',
            frameIndex: 1,
            updatedAt: IMAGE_UPDATED_AT,
            segmentationUpdatedAt: null,
            polygonsJson: null,
          },
        ],
      });
      // The mock answers whatever is asked, so what is asked for is asserted too.
      expect(mockPrisma.image.findUnique.mock.calls).toEqual([
        [
          {
            where: { id: 'container-1' },
            select: {
              id: true,
              projectId: true,
              isVideoContainer: true,
              channels: true,
              pixelSizeUm: true,
              frameIntervalMs: true,
              frameTimesMs: true,
              frameCount: true,
              updatedAt: true,
            },
          },
        ],
      ]);
      expect(mockPrisma.image.findMany).toHaveBeenCalledTimes(1);
      const { where, select } = mockPrisma.image.findMany.mock.calls[0][0];
      expect(where).toEqual({ parentVideoId: 'container-1' });
      expect(select).toEqual({
        id: true,
        frameIndex: true,
        updatedAt: true,
        segmentation: { select: { polygons: true, updatedAt: true } },
      });
    });

    it('refuses to load a context without frames, or of an image that is no container', async () => {
      mockPrisma.image.findMany.mockResolvedValue([]);
      await expect(
        loadKymographContainerContext('container-1')
      ).rejects.toThrow(NO_FRAMES_ERROR);

      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
      ]);
      for (const row of [null, makeContainer({ isVideoContainer: false })]) {
        mockPrisma.image.findUnique.mockResolvedValue(row);
        await expect(
          loadKymographContainerContext('container-1')
        ).rejects.toThrow(NOT_A_CONTAINER_ERROR);
      }
    });
  });

  // ── Prefetched per-container rows ────────────────────────────────────────
  //
  // Every kymograph of one container reads the identical container + frame
  // rows, so a caller building many of them (the MT export: up to 60
  // microtubules x every channel) loads them once and passes them in. These
  // guard that the shortcut is real (no queries at all) AND that it does not
  // change the request that reaches the ML service.
  describe('prefetched containerContext', () => {
    const CONTEXT = {
      container: {
        id: 'container-1',
        projectId: 'project-1',
        channels: [{ name: 'IRM' }, { name: 'GFP' }],
        pixelSizeUm: 0.5,
        frameIntervalMs: 200,
        updatedAt: CONTAINER_UPDATED_AT,
      },
      frames: [
        {
          id: 'frame-0',
          frameIndex: 0,
          updatedAt: IMAGE_UPDATED_AT,
          segmentationUpdatedAt: SEG_UPDATED_AT,
          polygonsJson: JSON.stringify([POLYLINE_STATIC]),
        },
        {
          id: 'frame-1',
          frameIndex: 1,
          updatedAt: IMAGE_UPDATED_AT,
          segmentationUpdatedAt: SEG_UPDATED_AT,
          polygonsJson: JSON.stringify([POLYLINE_STATIC]),
        },
      ],
    };

    it('issues NO database queries when the rows are supplied', async () => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue([]);

      const res = await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        containerContext: structuredClone(CONTEXT),
      });

      expect(mockPrisma.image.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.image.findMany).not.toHaveBeenCalled();
      expect(res.pixelSizeUm).toBe(0.5);
      expect(res.frameIntervalMs).toBe(200);
    });

    it('builds the identical ML request it would have built from the DB', async () => {
      // Same rows, once through the DB and once prefetched: the POSTed body
      // must be byte-identical, or the export would silently drift from the
      // editor modal.
      mockPrisma.image.findUnique.mockResolvedValue(
        makeContainer({ channels: CONTEXT.container.channels })
      );
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [POLYLINE_STATIC]),
        makeFrame(1, [POLYLINE_STATIC]),
      ]);
      const args = {
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
      };
      await buildKymograph(args);
      const fromDb = JSON.stringify(mockAxios.post.mock.calls[0][1]);

      mockAxios.post = vi.fn().mockResolvedValue(ML_RESPONSE);
      await buildKymograph({
        ...args,
        containerContext: {
          ...structuredClone(CONTEXT),
          // pixelSize/frameInterval are absent from makeContainer(), so match
          // it here: the payload, not the calibration, is what is compared.
          container: {
            ...CONTEXT.container,
            pixelSizeUm: null,
            frameIntervalMs: null,
          },
        },
      });
      expect(JSON.stringify(mockAxios.post.mock.calls[0][1])).toBe(fromDb);
    });

    it('rejects a context belonging to a different container', async () => {
      // Silent-and-plausible otherwise: frame paths are built from the
      // context's projectId and the input's container id, so the mismatch
      // would render another container's frames under this one's calibration.
      await expect(
        buildKymograph({
          videoContainerId: 'container-2',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'IRM',
          containerContext: structuredClone(CONTEXT),
        })
      ).rejects.toThrow('containerContext is for container-1, not container-2');
      expect(mockAxios.post).not.toHaveBeenCalled();
    });

    it('still whitelists the channel against the prefetched container', async () => {
      // A context is channel-agnostic — one load serves every channel — so the
      // per-call check cannot be skipped just because the rows came in ready.
      await expect(
        buildKymograph({
          videoContainerId: 'container-1',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'RFP',
          containerContext: structuredClone(CONTEXT),
        })
      ).rejects.toThrow('Unknown source channel: RFP');
    });

    it('parses each frame ONCE across repeated tracked-mode builds', async () => {
      // The reuse that matters for a 300-frame container: without memoisation
      // every build re-parses every frame's polygon JSON (~30 MB per build,
      // on the single Node event loop).
      const context = {
        ...structuredClone(CONTEXT),
        frames: [
          {
            id: 'frame-0',
            frameIndex: 0,
            updatedAt: IMAGE_UPDATED_AT,
            segmentationUpdatedAt: SEG_UPDATED_AT,
            polygonsJson: JSON.stringify([POLYLINE_TRACKED]),
          },
          {
            id: 'frame-1',
            frameIndex: 1,
            updatedAt: IMAGE_UPDATED_AT,
            segmentationUpdatedAt: SEG_UPDATED_AT,
            polygonsJson: JSON.stringify([POLYLINE_TRACKED]),
          },
        ],
      };
      const parseSpy = vi.spyOn(JSON, 'parse');
      const before = parseSpy.mock.calls.length;
      for (let i = 0; i < 5; i++) {
        mockAxios.post = vi.fn().mockResolvedValue(ML_RESPONSE);
        await buildKymograph({
          videoContainerId: 'container-1',
          polylineId: 'poly-1',
          frameIndex: 0,
          sourceChannel: 'IRM',
          containerContext: context,
        });
      }
      const polygonParses = parseSpy.mock.calls
        .slice(before)
        .filter(c => String(c[0]).includes('"poly-1"')).length;
      parseSpy.mockRestore();
      // 2 frames, 5 builds: 2 parses, not 10.
      expect(polygonParses).toBe(2);
    });

    it('still uses the response cache when the rows are prefetched', async () => {
      // The two optimisations compose: a context removes the queries, the
      // cache removes the ML render. A context is stamped with the same
      // updatedAt tokens the metadata query supplies, so the key is built the
      // same way on both paths.
      const cached = {
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        useCache: true,
        containerContext: structuredClone(CONTEXT),
      };
      await buildKymograph(cached);
      expect(mockAxios.post).toHaveBeenCalledTimes(1);

      await buildKymograph({ ...cached, containerContext: structuredClone(CONTEXT) });
      expect(mockAxios.post).toHaveBeenCalledTimes(1);

      // And an edit to a frame still invalidates it, exactly as on the DB path.
      const edited = structuredClone(CONTEXT);
      edited.frames[1].segmentationUpdatedAt = new Date(
        SEG_UPDATED_AT.getTime() + 1000
      );
      await buildKymograph({ ...cached, containerContext: edited });
      expect(mockAxios.post).toHaveBeenCalledTimes(2);
    });

    it('a duplicated frame row resolves to the FIRST row, as fetchPolygonsByFrame does', async () => {
      const other = {
        ...POLYLINE_STATIC,
        points: [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ],
      };
      const ctx = structuredClone(CONTEXT);
      ctx.frames = [
        {
          ...ctx.frames[0],
          id: 'frame-0a',
          polygonsJson: JSON.stringify([POLYLINE_STATIC]),
        },
        {
          ...ctx.frames[0],
          id: 'frame-0b',
          polygonsJson: JSON.stringify([other]),
        },
      ];
      await buildKymograph({
        videoContainerId: 'container-1',
        polylineId: 'poly-1',
        frameIndex: 0,
        sourceChannel: 'IRM',
        containerContext: ctx,
      });
      expect(mockAxios.post.mock.calls[0][1].frames[0].polyline_rc).toEqual([
        [20, 10],
        [40, 30],
      ]);
    });

    // The first row wins even when it is the one without a segmentation. Looking
    // past it would find a polyline that nothing else attributes to this frame.
    it.each([
      ['from a prefetched context', true],
      ['from the database', false],
    ])(
      'an unsegmented first duplicate leaves its frame without polylines, %s',
      async (_path, prefetched) => {
        mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
        mockPrisma.image.findMany.mockResolvedValue([
          makeFrame(0, null, { id: 'frame-0a' }),
          makeFrame(0, [POLYLINE_STATIC], { id: 'frame-0b' }),
        ]);
        await expect(
          buildKymograph({
            videoContainerId: 'container-1',
            polylineId: 'poly-1',
            frameIndex: 0,
            sourceChannel: 'IRM',
            ...(prefetched
              ? {
                  containerContext:
                    await loadKymographContainerContext('container-1'),
                }
              : {}),
          })
        ).rejects.toThrow('Polyline poly-1 not found in frame 0');
        expect(mockAxios.post).not.toHaveBeenCalled();
      }
    );
  });

  // ── Track mode ─────────────────────────────────────────────────────────────
  //
  // The kymograph of a tracked microtubule is defined by the track, not by the
  // frame or polyline it was opened from: a row for every frame, each sampled
  // along T's polyline there or at its nearest present frame.
  describe('track mode', () => {
    type Pt = { x: number; y: number };
    const T = 'track_a';
    const P1: Pt[] = [
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ];
    const P3: Pt[] = [
      { x: 12, y: 22 },
      { x: 34, y: 44 },
    ];
    const BAD: Pt[] = [
      { x: 50, y: 60 },
      { x: 70, y: 80 },
    ];
    const untracked = (f: number): Pt[] => [
      { x: f, y: 1 },
      { x: f, y: 9 },
    ];
    const rc = (points: Pt[]) => points.map(p => [p.y, p.x]);

    /** Frames 0..4. T is in frames 1 and 3, with different geometry; every
     *  frame also holds an untracked polyline `u<f>`, and frame 0 one whose
     *  trackId no route would accept. */
    const polygonsOf = (f: number): object[] => {
      const polygons: object[] = [
        { id: `u${f}`, geometry: 'polyline', points: untracked(f) },
      ];
      if (f === 0) {
        polygons.push({
          id: 'bad',
          geometry: 'polyline',
          trackId: 'bad id',
          points: BAD,
        });
      }
      if (f === 1) {
        polygons.push({ id: 'p1', geometry: 'polyline', trackId: T, points: P1 });
      }
      if (f === 3) {
        polygons.push({ id: 'p3', geometry: 'polyline', trackId: T, points: P3 });
      }
      return polygons;
    };
    const frameRows = () => [0, 1, 2, 3, 4].map(f => makeFrame(f, polygonsOf(f)));
    const contextOf = () => ({
      container: {
        id: 'container-1',
        projectId: 'project-1',
        channels: [],
        pixelSizeUm: null,
        frameIntervalMs: null,
        updatedAt: CONTAINER_UPDATED_AT,
      },
      frames: frameRows().map(row => ({
        id: row.id,
        frameIndex: row.frameIndex,
        updatedAt: row.updatedAt,
        segmentationUpdatedAt: row.segmentation?.updatedAt ?? null,
        polygonsJson: row.segmentation?.polygons ?? null,
      })),
    });

    const base = { videoContainerId: 'container-1', sourceChannel: 'IRM' };
    const posted = (call = 0) => mockAxios.post.mock.calls[call][1];
    const framesOf = (body: { frames: Array<{ frame: number }> }) =>
      body.frames.map(f => f.frame);
    const rowsOf = (body: { frames: Array<{ polyline_rc: number[][] }> }) =>
      body.frames.map(f => f.polyline_rc);

    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      mockPrisma.image.findMany.mockResolvedValue(frameRows());
    });

    it('samples every frame with T at its nearest present frame (ties -> earlier)', async () => {
      await buildKymograph({ ...base, trackId: T });
      const body = posted();
      expect(framesOf(body)).toEqual([0, 1, 2, 3, 4]);
      // Frame 2 is as far from 1 as from 3 and takes the earlier one.
      expect(rowsOf(body)).toEqual([rc(P1), rc(P1), rc(P1), rc(P3), rc(P3)]);
      expect(body.tracked).toBe(true);
    });

    it('builds the same body whichever frame a legacy request was opened from', async () => {
      await buildKymograph({ ...base, polylineId: 'p3', frameIndex: 3 });
      await buildKymograph({ ...base, polylineId: 'p1', frameIndex: 1 });
      await buildKymograph({ ...base, trackId: T });
      const [a, b, c] = mockAxios.post.mock.calls.map(x => x[1]);
      expect(a).toEqual(c);
      expect(b).toEqual(c);
    });

    it('throws KymographTrackNotFoundError for a track with no trackable polyline', async () => {
      const call = buildKymograph({ ...base, trackId: 'track_zz' });
      await expect(call).rejects.toBeInstanceOf(KymographTrackNotFoundError);
      await expect(call).rejects.toMatchObject({
        name: 'KymographTrackNotFoundError',
        message: 'Track track_zz not found in container container-1',
      });
      expect(mockAxios.post).not.toHaveBeenCalled();
    });

    it('keeps a profiles selection, the lowest kept row seeding the kymograph', async () => {
      await buildKymograph({ ...base, trackId: T, frameFilter: [4, 2] });
      const body = posted();
      expect(framesOf(body)).toEqual([2, 4]);
      // Row 2 falls back to frame 1 on the tie, so the seed the ML sizes the
      // kymograph from is P1.
      expect(rowsOf(body)).toEqual([rc(P1), rc(P3)]);

      await buildKymograph({
        ...base,
        polylineId: 'p1',
        frameIndex: 1,
        frameFilter: [2, 4],
      });
      expect(posted(1)).toEqual(body);
    });

    it('refuses a selection with detection in track mode', async () => {
      const refused = [
        { ...base, trackId: T, frameFilter: [2], detectVelocity: true },
        {
          ...base,
          trackId: T,
          frameFilter: [2],
          detectVelocity: true,
          trajectories: [],
        },
        {
          ...base,
          polylineId: 'p1',
          frameIndex: 1,
          frameFilter: [2],
          detectVelocity: true,
        },
      ];
      for (const input of refused) {
        await expect(buildKymograph(input)).rejects.toThrow(
          'frameFilter is not supported in track mode'
        );
      }
      expect(mockAxios.post).not.toHaveBeenCalled();

      // A static line keeps both: the rule is about tracks only.
      await buildKymograph({
        ...base,
        polylineId: 'u0',
        frameIndex: 0,
        frameFilter: [2],
        detectVelocity: true,
      });
      expect(framesOf(posted())).toEqual([2]);
    });

    it('detects along the whole track, whether asked by trackId or from a frame', async () => {
      // The velocity analysis and the kymograph export: detection, no selection.
      const asked = [
        { trackId: T, detectVelocity: true },
        { polylineId: 'p1', frameIndex: 1, detectVelocity: true },
        { polylineId: 'p3', frameIndex: 3, detectVelocity: true },
      ];
      for (const input of asked) {
        const result = await buildKymograph({ ...base, ...input });
        expect(result.trackId).toBe(T);
      }
      const bodies = mockAxios.post.mock.calls.map(x => x[1]);
      expect(bodies).toHaveLength(3);
      for (const body of bodies) {
        expect(framesOf(body)).toEqual([0, 1, 2, 3, 4]);
        expect(rowsOf(body)).toEqual([rc(P1), rc(P1), rc(P1), rc(P3), rc(P3)]);
        expect(body.tracked).toBe(true);
        expect(body.detect_velocity).toBe(true);
      }

      // The export sends the same inputs through the batch endpoint.
      mockAxios.post = vi.fn().mockResolvedValue({
        data: { results: asked.map(() => ({ kymograph: ML_RESPONSE.data })) },
      });
      const outcomes = await buildKymographBatch(
        asked.map(input => ({ ...base, ...input }))
      );
      expect(outcomes.map(o => o.error)).toEqual([undefined, undefined, undefined]);
      expect(outcomes.map(o => o.result?.trackId)).toEqual([T, T, T]);
      expect(posted()).toEqual({ items: bodies });
    });

    it('serves a profiles selection of a track with the cache on, which has no seed frame', async () => {
      const result = await buildKymograph({
        ...base,
        trackId: T,
        frameFilter: [2, 4],
        useCache: true,
      });
      expect(result.trackId).toBe(T);
      expect(framesOf(posted())).toEqual([2, 4]);
    });

    it('checks the shape of the request before touching the database', async () => {
      await expect(
        buildKymograph({ ...base, trackId: 'bad id' })
      ).rejects.toThrow('Invalid trackId');
      await expect(buildKymograph({ ...base })).rejects.toThrow(
        'polylineId and frameIndex are required without trackId'
      );
      await expect(
        buildKymograph({ ...base, polylineId: 'p1' })
      ).rejects.toThrow('polylineId and frameIndex are required without trackId');
      const trajectories = [
        {
          id: 'm_1',
          source: 'manual' as const,
          points: [
            [1, 0],
            [3, 1],
          ] as Array<[number, number]>,
        },
      ];
      for (const input of [
        { ...base, polylineId: 'p1', frameIndex: 1, trajectories, detectVelocity: true },
        { ...base, trackId: T, trajectories },
        { ...base, trackId: T, trajectories, detectVelocity: false },
      ]) {
        await expect(buildKymograph(input)).rejects.toThrow(
          'trajectories require trackId and detectVelocity'
        );
      }
      expect(mockPrisma.image.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.image.findMany).not.toHaveBeenCalled();
    });

    it('keeps an untracked seed, and one with an unusable trackId, a static line', async () => {
      await buildKymograph({ ...base, polylineId: 'u0', frameIndex: 0 });
      await buildKymograph({ ...base, polylineId: 'bad', frameIndex: 0 });
      const [plain, bad] = mockAxios.post.mock.calls.map(x => x[1]);
      expect(plain.tracked).toBe(false);
      expect(rowsOf(plain)).toEqual(Array(5).fill(rc(untracked(0))));
      expect(bad.tracked).toBe(false);
      expect(rowsOf(bad)).toEqual(Array(5).fill(rc(BAD)));
    });

    it('builds the same body from a prefetched context without a query', async () => {
      await buildKymograph({ ...base, trackId: T });
      await buildKymograph({ ...base, polylineId: 'p3', frameIndex: 3 });
      const [fromDbTrack, fromDbLegacy] = mockAxios.post.mock.calls.map(
        x => x[1]
      );
      mockPrisma.image.findMany.mockClear();
      mockPrisma.image.findUnique.mockClear();
      mockAxios.post.mockClear();

      await buildKymograph({ ...base, trackId: T, containerContext: contextOf() });
      await buildKymograph({
        ...base,
        polylineId: 'p3',
        frameIndex: 3,
        containerContext: contextOf(),
      });

      expect(posted(0)).toEqual(fromDbTrack);
      expect(posted(1)).toEqual(fromDbLegacy);
      expect(mockPrisma.image.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.image.findUnique).not.toHaveBeenCalled();
    });

    it('sends the same track body through the batch endpoint', async () => {
      await buildKymograph({ ...base, trackId: T });
      const single = posted();
      mockAxios.post = vi
        .fn()
        .mockResolvedValue({ data: { results: [{ kymograph: ML_RESPONSE.data }] } });

      const out = await buildKymographBatch([{ ...base, trackId: T }]);

      expect(mockAxios.post.mock.calls[0][0]).toBe(
        'http://ml:8000/api/v1/kymograph/batch'
      );
      expect(posted()).toEqual({ items: [single] });
      expect(out[0].result?.tracked).toBe(true);
    });

    it('logs which track reached the ML', async () => {
      await buildKymograph({ ...base, trackId: T });
      expect(logger.info).toHaveBeenCalledWith(
        'Kymograph generated',
        'KymographService',
        expect.objectContaining({ trackId: T, tracked: true, frames: 5 })
      );

      // A request for one frame's polyline that is tracked reached the ML as
      // its track's kymograph, and the log says which track.
      vi.mocked(logger.info).mockClear();
      await buildKymograph({ ...base, polylineId: 'p3', frameIndex: 3 });
      expect(logger.info).toHaveBeenCalledWith(
        'Kymograph generated',
        'KymographService',
        expect.objectContaining({ trackId: T, tracked: true, polylineId: 'p3' })
      );

      vi.mocked(logger.info).mockClear();
      await buildKymograph({ ...base, polylineId: 'u0', frameIndex: 0 });
      expect(logger.info).toHaveBeenCalledWith(
        'Kymograph generated',
        'KymographService',
        expect.objectContaining({ trackId: null, polylineId: 'u0' })
      );
    });

    it('names the track the request was served for', async () => {
      const served = async (input: object) =>
        (await buildKymograph({ ...base, ...input })).trackId;

      expect(await served({ trackId: T })).toBe(T);
      // A transient URL whose polyline has become tracked is how the editor
      // learns which microtubule it is showing.
      expect(await served({ polylineId: 'p3', frameIndex: 3 })).toBe(T);
      expect(await served({ polylineId: 'p1', frameIndex: 1 })).toBe(T);
      expect(await served({ polylineId: 'u0', frameIndex: 0 })).toBeNull();
      expect(await served({ polylineId: 'bad', frameIndex: 0 })).toBeNull();

      mockAxios.post = vi.fn().mockResolvedValue({
        data: {
          results: [
            { kymograph: ML_RESPONSE.data },
            { kymograph: ML_RESPONSE.data },
          ],
        },
      });
      const outcomes = await buildKymographBatch([
        { ...base, trackId: T },
        { ...base, polylineId: 'u0', frameIndex: 0 },
      ]);
      expect(outcomes.map(o => o.result.trackId)).toEqual([T, null]);
    });
  });

  // ── Measuring supplied trajectories ───────────────────────────────────────

  describe('measure supplied trajectories', () => {
    const T = 'track_a';
    /** Arc 4 px -> 5 columns, so the last column is 4. */
    const polyline = {
      id: 'p',
      geometry: 'polyline',
      trackId: T,
      points: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
      ],
    };
    const base = {
      videoContainerId: 'container-1',
      trackId: T,
      sourceChannel: 'GFP',
      detectVelocity: true,
      minIntensityMinusBg: 7,
    };
    const posted = () => mockAxios.post.mock.calls[0][1];

    beforeEach(() => {
      mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
      // Rows 0..3 are frames 10..13.
      mockPrisma.image.findMany.mockResolvedValue(
        [10, 11, 12, 13].map(f => makeFrame(f, [polyline]))
      );
    });

    it('sends them as rows and in-range columns, without the intensity floor', async () => {
      await buildKymograph({
        ...base,
        trajectories: [
          {
            id: 'a1',
            source: 'auto',
            points: [
              [10, 0.5],
              [12, 3.2],
            ],
          },
          {
            id: 'm_00000001',
            source: 'manual',
            points: [
              [11, 99],
              [13, 2],
            ],
          },
          // Frame 9 is not a row: one point is left, too few to measure.
          {
            id: 'e',
            source: 'edited',
            points: [
              [9, 1],
              [10, 1],
            ],
          },
        ],
      });

      const body = posted();
      expect(body.tracks).toEqual([
        {
          id: 'a1',
          source: 'auto',
          points: [
            [0, 0.5],
            [2, 3.2],
          ],
        },
        // Column 99 is clamped to the last column.
        {
          id: 'm_00000001',
          source: 'manual',
          points: [
            [1, 4],
            [3, 2],
          ],
        },
      ]);
      // The floor would drop trajectories a human kept.
      expect(body).not.toHaveProperty('min_intensity_minus_bg');
      expect(body.detect_velocity).toBe(true);
    });

    it('sends an empty saved set as nothing to measure, not as a request to detect', async () => {
      await buildKymograph({ ...base, trajectories: [] });
      expect(posted().tracks).toEqual([]);
      expect(posted()).not.toHaveProperty('min_intensity_minus_bg');
    });

    it('leaves the body of a request without trajectories as it was', async () => {
      await buildKymograph(base);
      expect(posted()).not.toHaveProperty('tracks');
      expect(posted().min_intensity_minus_bg).toBe(7);
    });
  });
});

// ---------------------------------------------------------------------------
// mlBodyOutputPixels
// ---------------------------------------------------------------------------

describe('mlBodyOutputPixels', () => {
  const f = (frame: number, rc: number[][]) => ({
    frame,
    polyline_rc: rc,
    image_path: '/x.png',
  });

  it('uses the lowest frame as seed and Python half-to-even columns', () => {
    const halfPixelArc = [
      [0, 0],
      [0, 2.5],
    ];
    const body = {
      frames: Array.from({ length: 10 }, (_, i) => f(i + 1, halfPixelArc)),
      tracked: false,
      intensity_width: 5,
      min_net_velocity_um_s: 0.01,
    };
    // 10 frames x 3 columns; Math.round would say 40.
    expect(mlBodyOutputPixels(body)).toBe(30);
    // The seed is frame 2, the lower one: arc 9 is 10 columns.
    expect(
      mlBodyOutputPixels({
        ...body,
        frames: [
          f(5, halfPixelArc),
          f(2, [
            [0, 0],
            [0, 9],
          ]),
        ],
      })
    ).toBe(20);
    // Between two higher ones it is neither the first nor the last of the list.
    expect(
      mlBodyOutputPixels({
        ...body,
        frames: [
          f(5, halfPixelArc),
          f(2, [
            [0, 0],
            [0, 9],
          ]),
          f(7, halfPixelArc),
        ],
      })
    ).toBe(30);
    expect(mlBodyOutputPixels({ ...body, frames: [f(0, [[1, 1]])] })).toBe(0);
    expect(mlBodyOutputPixels({ ...body, frames: [] })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// buildKymographBatch
// ---------------------------------------------------------------------------

describe('buildKymographBatch', () => {
  const POLY_A = {
    id: 'poly-a',
    points: [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ],
    geometry: 'polyline',
  };
  const POLY_B = {
    id: 'poly-b',
    points: [
      { x: 5, y: 6 },
      { x: 7, y: 8 },
    ],
    geometry: 'polyline',
  };

  const inputFor = (polylineId: string, overrides?: object) => ({
    videoContainerId: 'container-1',
    polylineId,
    frameIndex: 0,
    sourceChannel: 'IRM',
    ...overrides,
  });

  const item = (overrides?: object) => ({
    kymograph: {
      png_base64: 'iVBOR',
      csv_base64: 'ZnJhbW',
      frame_count: 2,
      length_px: 55,
      ...overrides,
    },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    cacheMocks.store.clear();
    clearTrackFramePlanCache();
    mockPrisma.image.findUnique.mockResolvedValue(
      makeContainer({ projectId: 'proj-42' })
    );
    mockPrisma.image.findMany.mockResolvedValue([
      makeFrame(0, [POLY_A, POLY_B]),
      makeFrame(1, [POLY_A, POLY_B]),
    ]);
  });

  it('carries exactly the bodies the single endpoint would have posted', async () => {
    // The claim the whole change rests on. If these ever diverge, the batch is
    // no longer a transport for the same render and the exported numbers are
    // free to move — so compare the bodies, not the results.
    mockAxios.post = vi.fn().mockResolvedValue({ data: ML_RESPONSE.data });
    await buildKymograph(inputFor('poly-a'));
    await buildKymograph(inputFor('poly-b'));
    const single = mockAxios.post.mock.calls.map(c => c[1]);

    mockAxios.post = vi.fn().mockResolvedValue({
      data: { results: [item(), item()] },
    });
    await buildKymographBatch([inputFor('poly-a'), inputFor('poly-b')]);

    expect(mockAxios.post).toHaveBeenCalledTimes(1);
    expect(mockAxios.post.mock.calls[0][0]).toBe(
      'http://ml:8000/api/v1/kymograph/batch'
    );
    expect(mockAxios.post.mock.calls[0][1]).toEqual({ items: single });
  });

  it('returns one outcome per input, in input order', async () => {
    mockAxios.post = vi.fn().mockResolvedValue({
      data: {
        results: [item({ length_px: 11 }), item({ length_px: 22 })],
      },
    });
    const out = await buildKymographBatch([
      inputFor('poly-a'),
      inputFor('poly-b'),
    ]);
    expect(out.map(o => o.result?.lengthPx)).toEqual([11, 22]);
  });

  it("maps each item's rows to that item's own frames", async () => {
    // Row 0 is frame 0 in the first item and frame 1 in the second, which
    // renders only frame 1.
    const track = {
      points: [[0, 2]],
      net_pxframe: 0,
      snr: 1,
      total_run_time_frames: 0,
      total_run_displacement_px: 0,
      edge: 'none',
      intensity_signal: null,
      intensity_background: null,
      intensity_minus_bg: null,
      bright: false,
    };
    mockAxios.post = vi.fn().mockResolvedValue({
      data: {
        results: [item({ tracks: [track] }), item({ tracks: [track] })],
      },
    });
    const out = await buildKymographBatch([
      inputFor('poly-a', { detectVelocity: true }),
      inputFor('poly-b', { detectVelocity: true, frameFilter: [1] }),
    ]);

    expect(out.map(o => o.result?.rowFrames)).toEqual([[0, 1], [1]]);
    expect(out.map(o => o.result?.tracks?.[0].points)).toEqual([
      [[0, 2]],
      [[1, 2]],
    ]);
  });

  it('turns a per-item ML error into that item only', async () => {
    mockAxios.post = vi.fn().mockResolvedValue({
      data: {
        results: [{ error: 'Seed-frame polyline has 1 vertex(es)' }, item()],
      },
    });
    const out = await buildKymographBatch([
      inputFor('poly-a'),
      inputFor('poly-b'),
    ]);
    expect(out[0].result).toBeUndefined();
    expect(out[0].error?.message).toContain('1 vertex(es)');
    expect(out[1].result?.pngBase64).toBe('iVBOR');
  });

  it('does not send an input whose body could not be built, and keeps the rest aligned', async () => {
    // A missing polyline throws in Node, before the request. The surviving
    // items must still map back to THEIR inputs — an off-by-one here would
    // publish one microtubule's velocities under another's name.
    mockAxios.post = vi.fn().mockResolvedValue({
      data: { results: [item({ length_px: 99 })] },
    });
    const out = await buildKymographBatch([
      inputFor('poly-missing'),
      inputFor('poly-b'),
    ]);
    expect(mockAxios.post.mock.calls[0][1].items).toHaveLength(1);
    expect(out[0].error?.message).toContain('poly-missing');
    expect(out[1].result?.lengthPx).toBe(99);
  });

  it('never posts at all when every input failed to build', async () => {
    mockAxios.post = vi.fn();
    const out = await buildKymographBatch([inputFor('poly-missing')]);
    expect(mockAxios.post).not.toHaveBeenCalled();
    expect(out[0].error).toBeInstanceOf(Error);
  });

  it('fails every item of a request whose result count does not match', async () => {
    // Without this the k-th result would be read as the k-th item's kymograph
    // and one microtubule's numbers would ship under another's name. Reported
    // per item rather than thrown, because a batch may now travel as several
    // requests and the ones that succeeded are still valid.
    mockAxios.post = vi.fn().mockResolvedValue({ data: { results: [item()] } });
    const out = await buildKymographBatch([
      inputFor('poly-a'),
      inputFor('poly-b'),
    ]);
    expect(out.map(o => o.result)).toEqual([undefined, undefined]);
    expect(out[0].error?.message).toContain('1 result(s) for 2 item(s)');
    expect(out[1].error?.message).toContain('1 result(s) for 2 item(s)');
  });

  it('reports an ML request failure against its own items only', async () => {
    // e.g. an ml container old enough not to have /kymograph/batch, or a
    // network drop. Every item of that request fails; none is misattributed.
    mockAxios.post = vi
      .fn()
      .mockRejectedValue(new Error('Request failed with status code 404'));
    const out = await buildKymographBatch([
      inputFor('poly-a'),
      inputFor('poly-b'),
    ]);
    expect(out.map(o => o.error?.message)).toEqual([
      'Request failed with status code 404',
      'Request failed with status code 404',
    ]);
  });

  describe('output-size budget', () => {
    /** A polyline of a known arc length, so the item's output size (frames x
     *  columns) is arithmetic rather than a guess. The ML column rule is one
     *  column per pixel of the seed frame's arc length. */
    const longPoly = (id: string, arcPx: number) => ({
      id,
      points: [
        { x: 0, y: 0 },
        { x: 0, y: arcPx },
      ],
      geometry: 'polyline',
    });

    /** 2 frames x (arc + 1) columns per item. At 2 000 000 px of arc that is
     *  4 000 002 output pixels, so ONE item already exceeds the 3 840 000
     *  budget and two can never share a request. */
    const ARC = 2_000_000;

    beforeEach(() => {
      mockPrisma.image.findMany.mockResolvedValue([
        makeFrame(0, [longPoly('poly-a', ARC), longPoly('poly-b', ARC)]),
        makeFrame(1, [longPoly('poly-a', ARC), longPoly('poly-b', ARC)]),
      ]);
    });

    it('splits into as many ML requests as the budget allows', async () => {
      // The ML service refuses an oversized batch (413). Before the column cap
      // was removed this could not arise: 64 items of 200 columns was the
      // budget, so the item cap and the size bound were the same statement.
      mockAxios.post = vi
        .fn()
        .mockResolvedValue({ data: { results: [item()] } });
      const out = await buildKymographBatch([
        inputFor('poly-a'),
        inputFor('poly-b'),
      ]);

      expect(mockAxios.post).toHaveBeenCalledTimes(2);
      expect(mockAxios.post.mock.calls[0][1].items).toHaveLength(1);
      expect(mockAxios.post.mock.calls[1][1].items).toHaveLength(1);
      expect(out.map(o => o.result?.lengthPx)).toEqual([55, 55]);
    });

    it('keeps the results of a request that already succeeded', async () => {
      // The reason a failure is per item and not a throw: discarding a whole
      // channel's finished kymographs because a later request dropped would be
      // strictly worse than what the un-split batch did.
      mockAxios.post = vi
        .fn()
        .mockResolvedValueOnce({ data: { results: [item({ length_px: 7 })] } })
        .mockRejectedValueOnce(new Error('socket hang up'));
      const out = await buildKymographBatch([
        inputFor('poly-a'),
        inputFor('poly-b'),
      ]);

      expect(out[0].result?.lengthPx).toBe(7);
      expect(out[1].error?.message).toBe('socket hang up');
    });

    it('sends a single oversized item on its own rather than refusing it', async () => {
      // `/kymograph` renders any one kymograph regardless of size, and the ML
      // batch endpoint exempts a one-item batch for that reason. A 621-frame
      // movie of a 2000 px microtubule must not become unexportable.
      mockAxios.post = vi
        .fn()
        .mockResolvedValue({ data: { results: [item()] } });
      const out = await buildKymographBatch([inputFor('poly-a')]);

      expect(mockAxios.post).toHaveBeenCalledTimes(1);
      expect(mockAxios.post.mock.calls[0][1].items).toHaveLength(1);
      expect(out[0].result?.lengthPx).toBe(55);
    });
  });

  it('forwards include_csv:false and maps the null back', async () => {
    mockAxios.post = vi.fn().mockResolvedValue({
      data: { results: [item({ csv_base64: null })] },
    });
    const out = await buildKymographBatch([
      inputFor('poly-a', { includeCsv: false }),
    ]);
    expect(mockAxios.post.mock.calls[0][1].items[0].include_csv).toBe(false);
    expect(out[0].result?.csvBase64).toBeNull();
  });

  it('forwards include_raw:true and maps the raw matrix and its range back', async () => {
    mockAxios.post = vi.fn().mockResolvedValue({
      data: {
        results: [
          item({ raw_png_b64: 'UkFX', raw_min: 101.25, raw_max: 4000.5 }),
        ],
      },
    });
    const out = await buildKymographBatch([
      inputFor('poly-a', { includeRaw: true }),
    ]);
    expect(mockAxios.post.mock.calls[0][1].items[0].include_raw).toBe(true);
    expect(out[0].result?.rawPngBase64).toBe('UkFX');
    expect(out[0].result?.rawRange).toEqual([101.25, 4000.5]);
  });

  it('omits include_raw when the caller did not ask, and answers null', async () => {
    mockAxios.post = vi.fn().mockResolvedValue({ data: { results: [item()] } });
    const out = await buildKymographBatch([
      inputFor('poly-a', { includeRaw: false }),
    ]);
    expect(mockAxios.post.mock.calls[0][1].items[0]).not.toHaveProperty(
      'include_raw'
    );
    expect(out[0].result?.rawPngBase64).toBeNull();
    expect(out[0].result?.rawRange).toBeNull();
  });

  it.each([
    ['no range', { raw_png_b64: 'UkFX' }],
    ['a null end', { raw_png_b64: 'UkFX', raw_min: null, raw_max: 9 }],
    ['a non-number end', { raw_png_b64: 'UkFX', raw_min: '1', raw_max: 9 }],
    ['a range without the PNG', { raw_min: 1, raw_max: 9 }],
  ])(
    'a raw answer with %s is no raw answer at all',
    async (_label, fields) => {
      // The editor cannot window a matrix without its range, nor a range
      // without the matrix: both or neither.
      mockAxios.post = vi
        .fn()
        .mockResolvedValue({ data: { results: [item(fields)] } });
      const out = await buildKymographBatch([
        inputFor('poly-a', { includeRaw: true }),
      ]);
      expect(out[0].result?.rawPngBase64).toBeNull();
      expect(out[0].result?.rawRange).toBeNull();
    }
  );

  it('omits include_csv entirely when the caller did not opt out', async () => {
    // So a caller that never heard of the field posts byte-for-byte the body
    // it posted before the field existed.
    mockAxios.post = vi.fn().mockResolvedValue({ data: { results: [item()] } });
    await buildKymographBatch([inputFor('poly-a')]);
    expect(mockAxios.post.mock.calls[0][1].items[0]).not.toHaveProperty(
      'include_csv'
    );
  });

  it('never touches the response cache', async () => {
    // The export renders every polyline exactly once; caching them would fill
    // a `noeviction` Redis with entries nothing will read.
    mockAxios.post = vi.fn().mockResolvedValue({ data: { results: [item()] } });
    await buildKymographBatch([inputFor('poly-a', { useCache: true })]);
    expect(cacheMocks.get).not.toHaveBeenCalled();
    expect(cacheMocks.set).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The ML gate (the real one: the permit is module state of kymographMlGate)
// ---------------------------------------------------------------------------

describe('ML gate', () => {
  const POLY = {
    id: 'poly-a',
    points: [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ],
    geometry: 'polyline',
  };
  const input = (overrides?: object) => ({
    videoContainerId: 'container-1',
    polylineId: 'poly-a',
    frameIndex: 0,
    sourceChannel: 'IRM',
    ...overrides,
  });
  const SINGLE_URL = 'http://ml:8000/api/v1/kymograph';
  const BATCH_URL = 'http://ml:8000/api/v1/kymograph/batch';
  const batchAnswer = { data: { results: [{ kymograph: ML_RESPONSE.data }] } };

  function deferred<T = void>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
      resolve = res;
    });
    return { promise, resolve };
  }

  /** Takes a place in the gate the way a render does, with a task the test
   *  ends. `running` turns true once it holds the permit. */
  function holdGate(priority: 'interactive' | 'background') {
    const task = deferred();
    const state = { running: false };
    const done = runOnKymographMl(priority, undefined, () => {
      state.running = true;
      return task.promise;
    });
    return {
      state,
      release: async () => {
        task.resolve();
        await done;
      },
    };
  }

  /** A promise's outcome, so a rejection is observed without an unhandled
   *  rejection while the test is still arranging. */
  const outcomeOf = <T>(p: Promise<T>) =>
    p.then(
      value => ({ value, error: undefined as unknown }),
      (error: unknown) => ({ value: undefined as T, error })
    );

  const waitingTotal = () => {
    const s = kymographMlGateStatus();
    return s.waitingInteractive + s.waitingPreview + s.waitingBackground;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    cacheMocks.store.clear();
    clearTrackFramePlanCache();
    mockPrisma.image.findUnique.mockResolvedValue(makeContainer());
    mockPrisma.image.findMany.mockResolvedValue([
      makeFrame(0, [POLY]),
      makeFrame(1, [POLY]),
    ]);
    mockAxios.post = vi.fn(async (url: string) =>
      url === BATCH_URL ? batchAnswer : ML_RESPONSE
    );
  });

  afterEach(() => {
    // Every test hands the permit back; one left taken would stall the rest.
    expect(kymographMlGateStatus()).toEqual({
      active: 0,
      waitingInteractive: 0,
      waitingPreview: 0,
      waitingBackground: 0,
    });
  });

  it('a request whose client left while queued never reaches the ML', async () => {
    const hold = holdGate('background');
    const ctl = new AbortController();
    let outcome: { value: unknown; error: unknown };
    try {
      const render = outcomeOf(
        buildKymograph(input(), { signal: ctl.signal })
      );
      await vi.waitFor(() => {
        expect(mockAxios.post).not.toHaveBeenCalled();
        expect(kymographMlGateStatus()).toMatchObject({
          waitingInteractive: 1,
        });
      });
      ctl.abort();
      outcome = await render;
    } finally {
      await hold.release();
    }

    expect(outcome.error).toBeInstanceOf(KymographRequestAbortedError);
    expect(
      mockAxios.post.mock.calls.filter(c => c[0] === SINGLE_URL)
    ).toEqual([]);
  });

  it('interactive single overtakes a queued background batch', async () => {
    const hold = holdGate('background');
    let batch: Promise<unknown>;
    let single: Promise<unknown>;
    let queuedAs: ReturnType<typeof kymographMlGateStatus>;
    try {
      // The batch queues first, so arrival order alone would serve it first.
      batch = buildKymographBatch([input()]);
      await vi.waitFor(() => expect(waitingTotal()).toBe(1));
      single = buildKymograph(input());
      await vi.waitFor(() => expect(waitingTotal()).toBe(2));
      queuedAs = kymographMlGateStatus();
    } finally {
      await hold.release();
    }
    await Promise.all([batch, single]);

    expect(mockAxios.post.mock.calls.map(c => c[0])).toEqual([
      SINGLE_URL,
      BATCH_URL,
    ]);
    expect(queuedAs).toMatchObject({
      waitingInteractive: 1,
      waitingPreview: 0,
      waitingBackground: 1,
    });
  });

  it('an explicit priority overrides the default of either entry point', async () => {
    const hold = holdGate('background');
    let single: Promise<unknown>;
    let batch: Promise<unknown>;
    let queuedAs: ReturnType<typeof kymographMlGateStatus>;
    try {
      // The single render queues first, so arrival order alone, or the two
      // defaults, would serve it first.
      single = buildKymograph(input(), { priority: 'background' });
      await vi.waitFor(() => expect(waitingTotal()).toBe(1));
      batch = buildKymographBatch([input()], { priority: 'interactive' });
      await vi.waitFor(() => expect(waitingTotal()).toBe(2));
      queuedAs = kymographMlGateStatus();
    } finally {
      await hold.release();
    }
    await Promise.all([single, batch]);

    expect(mockAxios.post.mock.calls.map(c => c[0])).toEqual([
      BATCH_URL,
      SINGLE_URL,
    ]);
    expect(queuedAs).toMatchObject({
      waitingInteractive: 1,
      waitingPreview: 0,
      waitingBackground: 1,
    });
  });

  it('an in-flight render finishes for a client that left', async () => {
    const answer = deferred<typeof ML_RESPONSE>();
    mockAxios.post = vi.fn(() => answer.promise);
    const ctl = new AbortController();

    const render = buildKymograph(input(), { signal: ctl.signal });
    await vi.waitFor(() => expect(mockAxios.post).toHaveBeenCalledTimes(1));
    ctl.abort();
    // The ML finishes an abandoned request anyway, so the permit stays taken
    // until it answers.
    expect(kymographMlGateStatus().active).toBe(1);
    answer.resolve(ML_RESPONSE);

    await expect(render).resolves.toMatchObject({ pngBase64: 'iVBOR' });
    // The signal never reaches the HTTP call.
    expect(mockAxios.post.mock.calls[0][2]).toStrictEqual({ timeout: 600000 });
  });

  it('a batch chunk aborted while queued fails its own items only', async () => {
    // Each item is over the output budget, so the two travel as two requests.
    const longPoly = (id: string) => ({
      id,
      geometry: 'polyline',
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 2_000_000 },
      ],
    });
    mockPrisma.image.findMany.mockResolvedValue([
      makeFrame(0, [longPoly('poly-a'), longPoly('poly-b')]),
      makeFrame(1, [longPoly('poly-a'), longPoly('poly-b')]),
    ]);
    const firstAnswer = deferred<typeof batchAnswer>();
    mockAxios.post = vi.fn(() => firstAnswer.promise);
    const ctl = new AbortController();

    const first = holdGate('background');
    let second: ReturnType<typeof holdGate>;
    let outcomes: Awaited<ReturnType<typeof buildKymographBatch>>;
    let waitingAfterAbort: number;
    try {
      const batch = buildKymographBatch(
        [
          input({ polylineId: 'poly-missing' }),
          input({ polylineId: 'poly-a' }),
          input({ polylineId: 'poly-b' }),
        ],
        { signal: ctl.signal }
      );
      // The first request waits behind `first`; `second` queues behind it.
      await vi.waitFor(() => expect(waitingTotal()).toBe(1));
      second = holdGate('background');
      await first.release();
      await vi.waitFor(() => expect(mockAxios.post).toHaveBeenCalledTimes(1));
      firstAnswer.resolve(batchAnswer);
      // `second` now holds the permit and the batch's second request waits.
      await vi.waitFor(() => {
        expect(second.state.running).toBe(true);
        expect(waitingTotal()).toBe(1);
      });
      ctl.abort();
      // The abort listener runs synchronously: the waiter is gone at once.
      waitingAfterAbort = waitingTotal();
      // Released before the batch is awaited, so a request that ignored the
      // abort would reach the ML here instead of hanging the test.
      await second.release();
      outcomes = await batch;
    } finally {
      await first.release();
      await second?.release();
    }

    expect(mockAxios.post).toHaveBeenCalledTimes(1);
    // The batch's signal never reaches its HTTP call either: aborting it must
    // not cancel a request the ML would finish anyway.
    expect(mockAxios.post.mock.calls[0][2]).toStrictEqual({ timeout: 600000 });
    expect(waitingAfterAbort).toBe(0);
    expect(outcomes[0].error?.message).toContain('poly-missing');
    expect(outcomes[1].result?.pngBase64).toBe('iVBOR');
    expect(outcomes[2].result).toBeUndefined();
    expect(outcomes[2].error).toBeInstanceOf(KymographRequestAbortedError);
  });

  it('serves a cache hit without waiting for the gate', async () => {
    const cached = input({ useCache: true });
    const cold = await buildKymograph(cached);
    const hold = holdGate('interactive');
    let warm: Promise<unknown>;
    let served: unknown;
    try {
      warm = buildKymograph(cached).then(result => {
        served = result;
      });
      await vi.waitFor(() => expect(served).toBeDefined());
    } finally {
      await hold.release();
    }
    await warm;

    expect(served).toEqual(cold);
    expect(mockAxios.post).toHaveBeenCalledTimes(1);
  });
});
