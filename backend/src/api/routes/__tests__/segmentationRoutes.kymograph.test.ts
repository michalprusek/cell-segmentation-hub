/**
 * POST /api/segmentation/kymograph over real HTTP: the real router, the real
 * validation chain and the real `ResponseHelper` (segmentationRoutes.test.ts
 * stubs it, which is why this endpoint has its own file). The access check
 * and the kymograph builder are stubbed; the builder's error classes are the
 * real ones, because the route maps them by class.
 */
import request from 'supertest';
import express from 'express';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

vi.mock('../../../middleware/auth');
vi.mock('../../../utils/logger');
vi.mock('../../../db');
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock('../../../services/segmentationService', async importOriginal => ({
  ...(await importOriginal<
    typeof import('../../../services/segmentationService')
  >()),
  SegmentationService: class {},
}));
vi.mock('../../../services/imageService');
vi.mock('../../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    PORT: 3001,
    HOST: 'localhost',
    DATABASE_URL: 'file:./test.db',
    JWT_ACCESS_SECRET: 'test-secret-at-least-32-chars-long-for-test',
    JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-chars-long',
    REDIS_URL: 'redis://localhost:6379',
    ML_SERVICE_URL: 'http://localhost:8000',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
    FROM_EMAIL: 'test@example.com',
    FROM_NAME: 'Test',
    UPLOAD_DIR: './uploads',
    EMAIL_SERVICE: 'none',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    WS_ALLOWED_ORIGINS: 'http://localhost:3000',
  },
}));
vi.mock('../../../services/cacheService', () => ({
  cacheService: { get: vi.fn(), set: vi.fn() },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));
vi.mock('../../../services/kymographs/kymographAccess', () => ({
  checkContainerAccess: vi.fn(),
}));
vi.mock('../../../services/kymographService', async importOriginal => ({
  ...(await importOriginal<
    typeof import('../../../services/kymographService')
  >()),
  buildKymograph: vi.fn(),
}));

import { segmentationRoutes } from '../segmentationRoutes';
import { authenticate } from '../../../middleware/auth';
import { logger } from '../../../utils/logger';
import { ResponseHelper } from '../../../utils/response';
import {
  buildKymograph,
  KymographChannelCoverageError,
  type KymographServiceResult,
} from '../../../services/kymographService';
import { KymographRequestAbortedError } from '../../../services/kymographs/kymographMlGate';
import {
  checkContainerAccess,
  type KymoContainerRow,
} from '../../../services/kymographs/kymographAccess';

const build = vi.mocked(buildKymograph);
const access = vi.mocked(checkContainerAccess);

const C = '11111111-1111-4111-8111-111111111111';
const URL = '/api/segmentation/kymograph';

const CONTAINER: KymoContainerRow = {
  id: C,
  projectId: '22222222-2222-4222-8222-222222222222',
  name: 'video.nd2',
  channels: [{ name: 'GFP' }],
  pixelSizeUm: 0.1,
  frameIntervalMs: 500,
  updatedAt: new Date('2026-12-01T10:00:00Z'),
};

const BODY = {
  videoContainerId: C,
  polylineId: 'polyline_3',
  frameIndex: 2,
  sourceChannel: 'GFP',
  channelColor: '#00FF00',
  detectVelocity: true,
  intensityWidth: 7,
  lineWidth: 3,
  lineReduce: 'max',
  minIntensityMinusBg: 2.5,
};

function result(trackId: string | null): KymographServiceResult {
  return {
    pngBase64: 'iVBOR',
    lengthPx: 101,
    rowFrames: [0, 2],
    trackId,
    kymobutlerWeights: 'finetuned',
    tracks: [
      {
        id: 'a1',
        source: 'auto',
        points: [
          [0, 3.5],
          [2, 7.25],
        ],
        timeEdge: 'last',
      },
    ],
  } as unknown as KymographServiceResult;
}

/** Sends `req`, gives up on it after 50 ms the way a client that left does,
 *  and swallows the timeout. */
async function leaveAfter50ms(req: request.Test): Promise<void> {
  await req.timeout(50).then(
    () => undefined,
    () => undefined
  );
}

const flushImmediate = () => new Promise(resolve => setImmediate(resolve));

let app: express.Application;

beforeEach(() => {
  build.mockReset();
  access.mockReset();
  (authenticate as MockedFunction<typeof authenticate>).mockImplementation(
    async (req, _res, next) => {
      (req as express.Request & { user?: unknown }).user = {
        id: 'test-user-id',
        email: 'test@example.com',
      };
      next();
    }
  );
  access.mockResolvedValue({ status: 200, container: CONTAINER });
  app = express();
  app.use(express.json());
  app.use('/api/segmentation', segmentationRoutes);
});

describe('POST /api/segmentation/kymograph', () => {
  it.each([
    [{ videoContainerId: 'x' }, 'videoContainerId'],
    [{ frameIndex: -1 }, 'frameIndex'],
    [{ sourceChannel: '../a' }, 'sourceChannel'],
  ])('answers 400 to %j', async (over, field) => {
    const res = await request(app)
      .post(URL)
      .send({ ...BODY, ...over })
      .expect(400);
    expect(res.body).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(res.body.details).toHaveProperty(field);
    expect(access).not.toHaveBeenCalled();
    expect(build).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'Unauthorized'],
    [404, 'Video container not found'],
    [403, 'Access denied to this project'],
  ] as const)(
    'answers access %i with %s and builds nothing',
    async (status, message) => {
      access.mockResolvedValue({ status, container: null });
      const res = await request(app).post(URL).send(BODY);
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({ success: false, error: message });
      expect(access).toHaveBeenCalledWith('test-user-id', C);
      expect(build).not.toHaveBeenCalled();
    }
  );

  it('an access check that fails is a 500 with its message, not a 403', async () => {
    access.mockRejectedValue(new Error('connection lost'));
    const res = await request(app).post(URL).send(BODY).expect(500);
    expect(res.body).toMatchObject({
      success: false,
      code: 'GENERIC_ERROR',
      error: 'connection lost',
    });
    expect(build).not.toHaveBeenCalled();
  });

  it.each(['track_a', null])(
    'builds with the request and the abort signal, and answers the whole result (trackId %s)',
    async trackId => {
      build.mockResolvedValue(result(trackId));
      const res = await request(app).post(URL).send(BODY).expect(200);
      expect(build).toHaveBeenCalledTimes(1);
      expect(build).toHaveBeenCalledWith(
        {
          videoContainerId: C,
          polylineId: 'polyline_3',
          frameIndex: 2,
          sourceChannel: 'GFP',
          channelColor: '#00FF00',
          detectVelocity: true,
          intensityWidth: 7,
          lineWidth: 3,
          lineReduce: 'max',
          minIntensityMinusBg: 2.5,
          // A detecting call does not draw from the raw samples.
          includeRaw: false,
          useCache: true,
        },
        { signal: expect.any(AbortSignal), priority: 'interactive' }
      );
      expect(res.body).toEqual({
        success: true,
        data: JSON.parse(JSON.stringify(result(trackId))),
      });
      expect(res.body.data.rowFrames).toEqual([0, 2]);
      expect(res.body.data.trackId).toBe(trackId);
    }
  );

  it('sends a time edge the ML did not report (an ml older than the flag) as none', async () => {
    const answered = result('track_a');
    answered.tracks = answered.tracks?.map(t => ({ ...t, timeEdge: null }));
    build.mockResolvedValue(answered);
    const res = await request(app).post(URL).send(BODY).expect(200);
    expect(res.body.data.tracks).toEqual([
      expect.objectContaining({ id: 'a1', timeEdge: 'none' }),
    ]);
  });

  it('leaves the optional settings out when the body has none', async () => {
    build.mockResolvedValue(result(null));
    await request(app)
      .post(URL)
      .send({
        videoContainerId: C,
        polylineId: 'polyline_3',
        frameIndex: 0,
        sourceChannel: 'GFP',
      })
      .expect(200);
    const input = build.mock.calls[0][0];
    expect(input.detectVelocity).toBe(false);
    // The image-only call is the editor's picture: it asks for the raw samples.
    expect(input.includeRaw).toBe(true);
    expect(input.useCache).toBe(true);
    for (const key of [
      'channelColor',
      'intensityWidth',
      'lineWidth',
      'lineReduce',
      'minIntensityMinusBg',
    ] as const) {
      expect(input[key]).toBeUndefined();
    }
  });

  it('a dropped waiter is a 499 with an empty body', async () => {
    build.mockRejectedValue(new KymographRequestAbortedError());
    const res = await request(app).post(URL).send(BODY);
    expect(res.status).toBe(499);
    expect(res.text).toBe('');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a channel only part of the video has is a 422 with its own code', async () => {
    build.mockRejectedValue(new KymographChannelCoverageError('GFP', 2, 5));
    const res = await request(app).post(URL).send(BODY).expect(422);
    expect(res.body.code).toBe('KYMOGRAPH_CHANNEL_COVERAGE');
  });

  it('any other error is a 500 GENERIC_ERROR with its message', async () => {
    build.mockRejectedValue(new Error('ML unreachable'));
    const res = await request(app).post(URL).send(BODY).expect(500);
    expect(res.body).toMatchObject({
      success: false,
      code: 'GENERIC_ERROR',
      error: 'ML unreachable',
    });
  });

  it('a client that leaves while its build waits aborts the signal the build was given', async () => {
    let stubDone = false;
    let sawAborted: boolean | undefined;
    build.mockImplementation(async (_input, options) => {
      try {
        await new Promise(resolve =>
          options.signal.addEventListener('abort', resolve, { once: true })
        );
        sawAborted = options.signal.aborted;
        throw new KymographRequestAbortedError();
      } finally {
        stubDone = true;
      }
    });

    await leaveAfter50ms(request(app).post(URL).send(BODY));
    await vi.waitFor(() => expect(stubDone).toBe(true));
    await flushImmediate();

    expect(sawAborted).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a client that left while its build was in flight gets no response written', async () => {
    let stubDone = false;
    let sawAborted: boolean | undefined;
    build.mockImplementation(async (_input, options) => {
      try {
        await new Promise(resolve =>
          options.signal.addEventListener('abort', resolve, { once: true })
        );
        sawAborted = options.signal.aborted;
        return result('track_a');
      } finally {
        stubDone = true;
      }
    });
    const success = vi.spyOn(ResponseHelper, 'success');

    await leaveAfter50ms(request(app).post(URL).send(BODY));
    await vi.waitFor(() => expect(stubDone).toBe(true));
    await flushImmediate();

    expect(sawAborted).toBe(true);
    expect(success).not.toHaveBeenCalled();
  });
});
