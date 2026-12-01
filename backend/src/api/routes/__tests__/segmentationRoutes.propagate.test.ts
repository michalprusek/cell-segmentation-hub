/**
 * The propagate routes over real HTTP: the real router, the real
 * validation chain, the real controller and the real `ResponseHelper`. Only
 * the service's methods are stubbed — and `VideoAccessError` is kept
 * real, because the controller maps it to 404 by `instanceof`.
 */
import request from 'supertest';
import express from 'express';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

const stubs = vi.hoisted(() => ({
  batch: vi.fn(),
  single: vi.fn(),
  toImages: vi.fn(),
}));

vi.mock('../../../middleware/auth');
vi.mock('../../../utils/logger');
vi.mock('../../../db');
vi.mock('../../../services/imageService');
vi.mock('../../../services/segmentationService', async importOriginal => ({
  ...(await importOriginal<
    typeof import('../../../services/segmentationService')
  >()),
  SegmentationService: class {
    propagateTracksGeometryForward = stubs.batch;
    propagateTrackGeometryForward = stubs.single;
    propagateTracksToImages = stubs.toImages;
  },
}));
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

import { segmentationRoutes } from '../segmentationRoutes';
import { authenticate } from '../../../middleware/auth';
import {
  PropagateTargetError,
  VideoAccessError,
} from '../../../services/segmentationService';

const videoId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const BATCH = `/api/segmentation/videos/${videoId}/tracks/propagate-batch`;
const SINGLE = `/api/segmentation/videos/${videoId}/tracks/propagate`;

// Bent, so a route that reordered or dropped a point would show.
const bent = (trackId?: string | null) => ({
  ...(trackId === undefined ? {} : { trackId }),
  geometry: 'polyline',
  points: [
    { x: 10, y: 40 },
    { x: 25.5, y: 31.25 },
    { x: 48, y: 36 },
  ],
});
const answer = (trackId: string) => ({
  trackId,
  framesUpdated: 3,
  framesChanged: 2,
  framesUnchanged: 1,
  framesSkipped: 0,
});

describe('propagate routes', () => {
  let app: express.Application;

  beforeEach(() => {
    stubs.batch.mockReset();
    stubs.single.mockReset();
    stubs.toImages.mockReset();
    (authenticate as MockedFunction<typeof authenticate>).mockImplementation(
      async (req, _res, next) => {
        (req as express.Request & { user?: unknown }).user = {
          id: 'test-user-id',
          email: 'test@example.com',
        };
        next();
      }
    );
    app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use('/api/segmentation', segmentationRoutes);
  });

  describe('POST /videos/:videoId/tracks/propagate-batch', () => {
    it('hands the service every polyline, in order, and answers { results }', async () => {
      const polylines = [bent('t1'), bent(null), bent()];
      const results = [answer('t1'), answer('mt_aaaaaaaa'), answer('mt_bbbbbbbb')];
      stubs.batch.mockResolvedValue(results);

      // The index arrives as a string from some clients; the service must
      // still get a number.
      const res = await request(app)
        .post(BATCH)
        .send({ fromFrameIndex: '3', polylines })
        .expect(200);

      expect(stubs.batch).toHaveBeenCalledTimes(1);
      expect(stubs.batch).toHaveBeenCalledWith(
        videoId,
        3,
        polylines,
        'test-user-id'
      );
      expect(stubs.single).not.toHaveBeenCalled();
      expect(res.body.data).toEqual({ results });
    });

    it('accepts a coordinate that JSON writes with an exponent', async () => {
      // `isNumeric()` refused this, and in a batch one such vertex refused
      // the whole selection.
      stubs.batch.mockResolvedValue([answer('t1')]);
      const polyline = bent('t1');
      polyline.points[0] = { x: 5e-7, y: 1.5e21 };
      expect(JSON.stringify(polyline)).toContain('5e-7');

      await request(app)
        .post(BATCH)
        .send({ fromFrameIndex: 0, polylines: [polyline] })
        .expect(200);
      expect(stubs.batch.mock.calls[0]?.[2]).toEqual([polyline]);
    });

    const withPoints = (points: unknown) => ({
      fromFrameIndex: 0,
      polylines: [bent('t1'), { geometry: 'polyline', points }],
    });
    it.each<[string, unknown]>([
      ['fromFrameIndex negative', { fromFrameIndex: -1, polylines: [bent()] }],
      ['fromFrameIndex fractional', { fromFrameIndex: 1.5, polylines: [bent()] }],
      ['fromFrameIndex missing', { polylines: [bent()] }],
      ['polylines missing', { fromFrameIndex: 0 }],
      ['polylines empty', { fromFrameIndex: 0, polylines: [] }],
      ['polylines not an array', { fromFrameIndex: 0, polylines: bent() }],
      ['an element that is a number', { fromFrameIndex: 0, polylines: [5] }],
      ['an element that is null', { fromFrameIndex: 0, polylines: [null] }],
      ['points missing', withPoints(undefined)],
      ['a single point', withPoints([{ x: 1, y: 1 }])],
      ['points that are numbers', withPoints([1, 2])],
      ['x a numeric STRING', withPoints([{ x: '5', y: 1 }, { x: 2, y: 2 }])],
      ['x null', withPoints([{ x: null, y: 1 }, { x: 2, y: 2 }])],
      ['y missing', withPoints([{ x: 1 }, { x: 2, y: 2 }])],
      [
        'trackId a number',
        { fromFrameIndex: 0, polylines: [{ ...bent(), trackId: 7 }] },
      ],
      [
        'name a number',
        { fromFrameIndex: 0, polylines: [{ ...bent(), name: 3 }] },
      ],
      [
        'an unknown geometry',
        { fromFrameIndex: 0, polylines: [{ ...bent(), geometry: 'circle' }] },
      ],
    ])('refuses %s with 400 and never reaches the service', async (_n, body) => {
      const res = await request(app)
        .post(BATCH)
        .send(body as object);
      expect(res.status).toBe(400);
      expect(stubs.batch).not.toHaveBeenCalled();
    });

    it('refuses a non-UUID video id', async () => {
      await request(app)
        .post('/api/segmentation/videos/not-a-uuid/tracks/propagate-batch')
        .send({ fromFrameIndex: 0, polylines: [bent()] })
        .expect(400);
      expect(stubs.batch).not.toHaveBeenCalled();
    });

    it('takes 2000 polylines and refuses 2001', async () => {
      stubs.batch.mockResolvedValue([]);
      const many = (n: number) => ({
        fromFrameIndex: 0,
        polylines: Array.from({ length: n }, (_, i) => bent(`t${i}`)),
      });
      await request(app).post(BATCH).send(many(2000)).expect(200);
      expect(stubs.batch).toHaveBeenCalledTimes(1);
      await request(app).post(BATCH).send(many(2001)).expect(400);
      expect(stubs.batch).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Error, number]>([
      ['a video the user cannot reach', new VideoAccessError(), 404],
      [
        'a degenerate polyline',
        new Error('Propagated polyline needs at least 2 points'),
        400,
      ],
      [
        'a non-finite coordinate',
        new Error('Propagated polyline needs at least 2 finite points'),
        400,
      ],
      ['anything else', new Error('connection reset'), 500],
    ])('maps %s to its status', async (_n, error, status) => {
      stubs.batch.mockRejectedValue(error);
      await request(app)
        .post(BATCH)
        .send({ fromFrameIndex: 0, polylines: [bent('t1')] })
        .expect(status);
    });
  });

  describe('POST /videos/:videoId/tracks/propagate', () => {
    it('hands the service the one polyline', async () => {
      stubs.single.mockResolvedValue(answer('t1'));
      const res = await request(app)
        .post(SINGLE)
        .send({ fromFrameIndex: 4, polyline: bent('t1') })
        .expect(200);
      expect(stubs.single).toHaveBeenCalledWith(
        videoId,
        4,
        bent('t1'),
        'test-user-id'
      );
      expect(stubs.batch).not.toHaveBeenCalled();
      expect(res.body.data).toEqual(answer('t1'));
    });

    it('accepts an exponent coordinate and refuses a numeric string', async () => {
      stubs.single.mockResolvedValue(answer('t1'));
      const tiny = bent('t1');
      tiny.points[0] = { x: 5e-7, y: 3 };
      await request(app)
        .post(SINGLE)
        .send({ fromFrameIndex: 0, polyline: tiny })
        .expect(200);

      const stringy = { ...bent('t1'), points: [{ x: '5', y: 1 }, { x: 2, y: 2 }] };
      await request(app)
        .post(SINGLE)
        .send({ fromFrameIndex: 0, polyline: stringy })
        .expect(400);
      expect(stubs.single).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST /images/:imageId/tracks/propagate-to-images', () => {
    const imageId = 'b2c3d4e5-f6a7-4901-bcde-f23456789012';
    const target = (n: number) =>
      `c3d4e5f6-a7b8-4012-8def-${String(n).padStart(12, '0')}`;
    const URL = `/api/segmentation/images/${imageId}/tracks/propagate-to-images`;
    const line = (keys: unknown) => ({ keys, points: bent().points });
    const typed = { ...line(['mt_1', 't1']), mtType: 'label-1', name: 'a' };
    const body = (over: object = {}) => ({
      targetIds: [target(1), target(2)],
      polylines: [typed, line(['mt_2'])],
      ...over,
    });

    it('hands the service the source, the targets and every polyline, and answers { targets }', async () => {
      const targets = [
        { targetId: target(1), outcome: 'changed', imageIds: [target(1)], skippedFrames: 0, skippedOriginals: 0 },
        { targetId: target(2), outcome: 'busy', imageIds: [], skippedFrames: 0, skippedOriginals: 0 },
      ];
      stubs.toImages.mockResolvedValue(targets);
      const res = await request(app)
        .post(URL)
        .send(body({ emptyTargetIds: [target(2)] }))
        .expect(200);
      expect(stubs.toImages.mock.calls).toEqual([
        [imageId, body().targetIds, body().polylines, 'test-user-id', [target(2)]],
      ]);
      expect(res.body.data).toEqual({ targets });
    });

    it('takes a request that says nothing about empty targets, names or labels', async () => {
      stubs.toImages.mockResolvedValue([]);
      await request(app)
        .post(URL)
        .send(body({ polylines: [{ ...typed, name: null, mtType: null }] }))
        .expect(200);
      expect(stubs.toImages.mock.calls[0]?.[4]).toBeUndefined();
    });

    it.each<[string, object]>([
      ['targetIds missing', body({ targetIds: undefined })],
      ['targetIds empty', body({ targetIds: [] })],
      ['targetIds not an array', body({ targetIds: target(1) })],
      ['a target that is no UUID', body({ targetIds: [target(1), 'nope'] })],
      ['a target that is an array', body({ targetIds: [[target(1)]] })],
      ['emptyTargetIds not an array', body({ emptyTargetIds: target(1) })],
      ['an empty target that is no UUID', body({ emptyTargetIds: ['nope'] })],
      ['an empty target that is an array', body({ emptyTargetIds: [[target(1)]] })],
      ['polylines missing', body({ polylines: undefined })],
      ['polylines empty', body({ polylines: [] })],
      ['an element that is null', body({ polylines: [null] })],
      ['a single point', body({ polylines: [{ ...typed, points: [{ x: 1, y: 1 }] }] })],
      ['x a numeric STRING', body({ polylines: [{ ...typed, points: [{ x: '5', y: 1 }, { x: 2, y: 2 }] }] })],
      ['y missing', body({ polylines: [{ ...typed, points: [{ x: 5 }, { x: 2, y: 2 }] }] })],
      // Known by nothing, the same request sent twice would leave two copies.
      ['no keys', body({ polylines: [line(undefined)] })],
      ['an empty list of keys', body({ polylines: [line([])] })],
      ['keys that are a string', body({ polylines: [line('mt_1')] })],
      ['65 keys', body({ polylines: [line(Array.from({ length: 65 }, (_, i) => `k${i}`))] })],
      ['an empty key', body({ polylines: [line(['mt_1', ''])] })],
      ['a key that is a number', body({ polylines: [line([1])] })],
      ['a key that is an array', body({ polylines: [line([['mt_1']])] })],
      ['a key of 201 characters', body({ polylines: [line(['x'.repeat(201)])] })],
      ['an mtType that is a number', body({ polylines: [{ ...typed, mtType: 3 }] })],
      ['an mtType that is an array', body({ polylines: [{ ...typed, mtType: ['a'] }] })],
      ['an mtType of 201 characters', body({ polylines: [{ ...typed, mtType: 'x'.repeat(201) }] })],
      ['a name that is a number', body({ polylines: [{ ...typed, name: 3 }] })],
      ['a name that is an array', body({ polylines: [{ ...typed, name: ['a'] }] })],
    ])('refuses %s with 400 and never reaches the service', async (_n, sent) => {
      const res = await request(app).post(URL).send(sent);
      expect(res.status).toBe(400);
      expect(stubs.toImages).not.toHaveBeenCalled();
    });

    it('refuses a non-UUID source', async () => {
      await request(app)
        .post('/api/segmentation/images/nope/tracks/propagate-to-images')
        .send(body())
        .expect(400);
      expect(stubs.toImages).not.toHaveBeenCalled();
    });

    it('takes 2000 targets and refuses 2001', async () => {
      stubs.toImages.mockResolvedValue([]);
      const many = (n: number) =>
        body({ targetIds: Array.from({ length: n }, (_, i) => target(i)) });
      await request(app).post(URL).send(many(2000)).expect(200);
      await request(app).post(URL).send(many(2001)).expect(400);
      expect(stubs.toImages).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Error, number]>([
      ['a source the user cannot reach', new VideoAccessError(), 404],
      ['a target it cannot have', new PropagateTargetError('not in this project'), 400],
      ['a degenerate polyline', new Error('Propagated polyline needs at least 2 points'), 400],
      ['anything else', new Error('db gone'), 500],
    ])('answers %s with its own status', async (_n, error, status) => {
      stubs.toImages.mockRejectedValue(error);
      const res = await request(app).post(URL).send(body());
      expect(res.status).toBe(status);
    });
  });

});
