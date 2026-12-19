/**
 * The kymograph thumbnail routes over real HTTP: the real router, the real
 * shared validation (`kymographRouteValidation.ts`) and the real
 * `ResponseHelper`. Only the access check and the preview service are
 * stubbed; the GET serves a real file, so the caching headers are the ones
 * `res.sendFile` really sends.
 */
import request from 'supertest';
import express from 'express';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

const s = vi.hoisted(() => ({
  requestRender: vi.fn(),
  resolvePreviewFile: vi.fn(),
  access: vi.fn(),
  requestStore: vi.fn(),
}));
vi.mock('../../../middleware/auth');
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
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
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock('../../../services/cacheService', () => ({
  cacheService: { get: vi.fn(), set: vi.fn() },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));
vi.mock('../../../services/kymographs/kymographAccess', () => ({
  checkContainerAccess: s.access,
  checkProjectAccess: vi.fn(),
  checkSetAccess: vi.fn(),
}));
vi.mock('../../../services/kymographs/kymographPreviewService', () => ({
  kymographPreviewService: {
    requestRender: s.requestRender,
    resolvePreviewFile: s.resolvePreviewFile,
  },
}));
vi.mock('../../../services/kymographs/kymographStoreService', () => ({
  kymographStoreService: { request: s.requestStore },
}));
// Real toChannelDtos (isDeclaredChannel uses it); the two DB readers stubbed.
vi.mock(
  '../../../services/kymographs/kymographCatalog',
  async importOriginal => ({
    ...(await importOriginal<
      typeof import('../../../services/kymographs/kymographCatalog')
    >()),
    listProjectVideos: vi.fn(),
    getContainerTracks: vi.fn(),
  })
);
// Only for the seam describe below (the real kymographRoutes imports them):
vi.mock('../../../services/kymographs/kymographRender', () => ({
  renderKymographTrack: vi.fn(),
}));
vi.mock(
  '../../../services/kymographs/trajectorySetStore',
  async importOriginal => ({
    ...(await importOriginal<
      typeof import('../../../services/kymographs/trajectorySetStore')
    >()),
    loadReconciledSets: vi.fn(),
    saveSet: vi.fn(),
    deleteSetByTrack: vi.fn(),
    deleteSetById: vi.fn(),
    acceptSet: vi.fn(),
    attachOrphan: vi.fn(),
  })
);

import { kymographPreviewRoutes } from '../kymographPreviewRoutes';
import { kymographRoutes } from '../kymographRoutes';
import { authenticate } from '../../../middleware/auth';

const P = 'c0ffee00-0000-4000-8000-000000000001';
const C = 'c0ffee00-0000-4000-8000-000000000002';
const V = 'aaaaaaaaaaaaaaaa';
const ROW = {
  id: C,
  projectId: P,
  name: 'v',
  channels: [
    { name: 'IRM', type: 'irm' },
    { name: 'GFP', type: 'fluorescent' },
  ],
  pixelSizeUm: null,
  frameIntervalMs: null,
  updatedAt: new Date(0),
};
const tmp = mkdtempSync(path.join(os.tmpdir(), 'kymo-preview-route-'));
const PNG = path.join(tmp, 'x.png');
const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
writeFileSync(PNG, PNG_BYTES);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const binaryParser = (
  res: NodeJS.ReadableStream & { setEncoding?: unknown },
  cb: (e: Error | null, b: Buffer) => void
) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

const previewsUrl = (containerId = C) =>
  `/api/kymographs/videos/${containerId}/previews`;
const fileUrl = (trackId = 'track_a', channel = 'GFP', query = '') =>
  `/api/kymographs/previews/${C}/${trackId}/${channel}${query}`;

let app: express.Application;
beforeEach(() => {
  vi.clearAllMocks();
  (authenticate as MockedFunction<typeof authenticate>).mockImplementation(
    async (req, _res, next) => {
      (req as express.Request & { user?: unknown }).user = {
        id: 'test-user-id',
        email: 'test@example.com',
      };
      next();
    }
  );
  s.access.mockResolvedValue({ status: 200, container: ROW });
  app = express();
  app.use(express.json());
  app.use('/api/kymographs', kymographPreviewRoutes);
});

describe('POST /api/kymographs/videos/:containerId/previews', () => {
  it('queues a render: 202 with the result', async () => {
    s.requestRender.mockResolvedValue({ queued: true, missing: 5 });
    const res = await request(app).post(previewsUrl()).send({ channel: 'GFP' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({
      success: true,
      data: { queued: true, missing: 5 },
    });
    expect(s.requestRender).toHaveBeenCalledWith(C, 'GFP');
    expect(s.access).toHaveBeenCalledWith('test-user-id', C);
  });

  it('queues the kymograph store of the channel too: its microtubules open next', async () => {
    s.requestRender.mockResolvedValue({ queued: true, missing: 5 });
    await request(app).post(previewsUrl()).send({ channel: 'GFP' });
    expect(s.requestStore).toHaveBeenCalledTimes(1);
    expect(s.requestStore).toHaveBeenCalledWith(C, 'GFP');
  });

  it('200 when nothing is missing', async () => {
    s.requestRender.mockResolvedValue({ queued: false, missing: 0 });
    const res = await request(app).post(previewsUrl()).send({ channel: 'GFP' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { queued: false, missing: 0 },
    });
    // The store is its own job: full thumbnails say nothing about it.
    expect(s.requestStore).toHaveBeenCalledWith(C, 'GFP');
  });

  // Thumbnails backed off after a failed render are still missing, but no
  // job will render them: the status follows `queued`, not `missing`.
  it('200 when every missing thumbnail is backed off', async () => {
    s.requestRender.mockResolvedValue({ queued: false, missing: 3 });
    const res = await request(app).post(previewsUrl()).send({ channel: 'GFP' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { queued: false, missing: 3 },
    });
  });

  it.each(['a/b', '..', 'toString', ''])(
    '400 VALIDATION_ERROR for channel %j',
    async channel => {
      const res = await request(app).post(previewsUrl()).send({ channel });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.details.channel).toBeDefined();
      expect(s.requestRender).not.toHaveBeenCalled();
      expect(s.access).not.toHaveBeenCalled();
    }
  );

  it('400 VALIDATION_ERROR for a body without channel', async () => {
    const res = await request(app).post(previewsUrl()).send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details.channel).toBeDefined();
    expect(s.requestRender).not.toHaveBeenCalled();
  });

  it('400 for a channel the video does not have', async () => {
    const res = await request(app).post(previewsUrl()).send({ channel: 'RFP' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details.channel).toBeDefined();
    expect(s.requestRender).not.toHaveBeenCalled();
    expect(s.requestStore).not.toHaveBeenCalled();
  });

  it('accepts any safe channel when the video declares none', async () => {
    s.access.mockResolvedValue({
      status: 200,
      container: { ...ROW, channels: null },
    });
    s.requestRender.mockResolvedValue({ queued: true, missing: 1 });
    const res = await request(app).post(previewsUrl()).send({ channel: 'RFP' });
    expect(res.status).toBe(202);
    expect(s.requestRender).toHaveBeenCalledWith(C, 'RFP');
  });

  it('400 for a non-UUID containerId', async () => {
    const res = await request(app)
      .post(previewsUrl('x'))
      .send({ channel: 'GFP' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(s.requestRender).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
  ])('POST maps access %i to %s', async (status, code) => {
    s.access.mockResolvedValue({ status, container: null });
    const res = await request(app).post(previewsUrl()).send({ channel: 'GFP' });
    expect(res.status).toBe(status);
    expect(res.body.code).toBe(code);
    expect(s.requestRender).not.toHaveBeenCalled();
    expect(s.requestStore).not.toHaveBeenCalled();
  });

  it('500 when the render request fails', async () => {
    s.requestRender.mockRejectedValue(new Error('db down'));
    const res = await request(app).post(previewsUrl()).send({ channel: 'GFP' });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('db down');
  });
});

describe('GET /api/kymographs/previews/:containerId/:trackId/:channel', () => {
  it('serves the exact version as immutable', async () => {
    s.resolvePreviewFile.mockResolvedValue({
      filePath: PNG,
      version: V,
      current: true,
    });
    const res = await request(app)
      .get(fileUrl('track_a', 'GFP', `?v=${V}`))
      .buffer(true)
      .parse(binaryParser);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe(
      'private, max-age=31536000, immutable'
    );
    expect(res.headers.etag).toBe('"aaaaaaaaaaaaaaaa"');
    expect(res.headers['content-type']).toMatch(/^image\/png/);
    expect(Buffer.compare(res.body as Buffer, PNG_BYTES)).toBe(0);
    expect(s.resolvePreviewFile).toHaveBeenCalledWith(C, 'track_a', 'GFP', V);
  });

  it('serves a stale or absent version uncached, tagged with the current one', async () => {
    s.resolvePreviewFile.mockResolvedValue({
      filePath: PNG,
      version: 'bbbbbbbbbbbbbbbb',
      current: false,
    });
    const res = await request(app)
      .get(fileUrl('track_a', 'GFP', '?v=0000000000000000'))
      .buffer(true)
      .parse(binaryParser);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers.etag).toBe('"bbbbbbbbbbbbbbbb"');
    expect(s.resolvePreviewFile).toHaveBeenCalledWith(
      C,
      'track_a',
      'GFP',
      '0000000000000000'
    );
  });

  it('revalidates the uncached answer by ETag', async () => {
    s.resolvePreviewFile.mockResolvedValue({
      filePath: PNG,
      version: 'bbbbbbbbbbbbbbbb',
      current: false,
    });
    const res = await request(app)
      .get(fileUrl('track_a', 'GFP', '?v=0000000000000000'))
      .set('If-None-Match', '"bbbbbbbbbbbbbbbb"');
    expect(res.status).toBe(304);
  });

  it('passes a malformed v as null', async () => {
    s.resolvePreviewFile.mockResolvedValue(null);
    await request(app).get(fileUrl('track_a', 'GFP', '?v=ZZ'));
    await request(app).get(fileUrl('track_a', 'GFP', '?v=AAAAAAAAAAAAAAAA'));
    expect(s.resolvePreviewFile).toHaveBeenCalledTimes(2);
    expect(s.resolvePreviewFile).toHaveBeenNthCalledWith(
      1,
      C,
      'track_a',
      'GFP',
      null
    );
    expect(s.resolvePreviewFile).toHaveBeenNthCalledWith(
      2,
      C,
      'track_a',
      'GFP',
      null
    );
  });

  it('404 no-store when there is no file', async () => {
    s.resolvePreviewFile.mockResolvedValue(null);
    const res = await request(app).get(fileUrl('track_a', 'GFP', `?v=${V}`));
    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toBe('');
  });

  it('a file pruned between resolve and send answers 404 no-store', async () => {
    s.resolvePreviewFile.mockResolvedValue({
      filePath: path.join(tmp, 'gone.png'),
      version: V,
      current: true,
    });
    const res = await request(app).get(fileUrl('track_a', 'GFP', `?v=${V}`));
    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.etag).toBeUndefined();
    // Set for the file before the send failed; an empty 404 is not a PNG.
    expect(res.headers['content-type']).toBeUndefined();
  });

  it.each([403, 404])(
    'answers 404, not 403, to a user without access (%i)',
    async status => {
      s.access.mockResolvedValue({ status, container: null });
      const res = await request(app).get(fileUrl('track_a', 'GFP', `?v=${V}`));
      expect(res.status).toBe(404);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(s.resolvePreviewFile).not.toHaveBeenCalled();
    }
  );

  it('answers 401 to a request without a user', async () => {
    s.access.mockResolvedValue({ status: 401, container: null });
    const res = await request(app).get(fileUrl('track_a', 'GFP', `?v=${V}`));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
    expect(s.resolvePreviewFile).not.toHaveBeenCalled();
  });

  it('400 for a trackId outside the id pattern', async () => {
    const res = await request(app).get(fileUrl('a%20b', 'GFP', `?v=${V}`));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(s.resolvePreviewFile).not.toHaveBeenCalled();
  });

  it('400 for a channel the video does not have, after the access check', async () => {
    const res = await request(app).get(fileUrl('track_a', 'RFP', `?v=${V}`));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(s.access).toHaveBeenCalledWith('test-user-id', C);
    expect(s.resolvePreviewFile).not.toHaveBeenCalled();
  });

  // A video that declares no channels accepts any channel, so only the
  // format check stands between an unsafe name and the file lookup.
  it.each(['toString', '__proto__', 'a%20b'])(
    '400 VALIDATION_ERROR for channel %j on a video that declares none',
    async channel => {
      s.access.mockResolvedValue({
        status: 200,
        container: { ...ROW, channels: null },
      });
      s.resolvePreviewFile.mockResolvedValue(null);
      const res = await request(app).get(
        fileUrl('track_a', channel, `?v=${V}`)
      );
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.details.channel).toBeDefined();
      expect(s.resolvePreviewFile).not.toHaveBeenCalled();
    }
  );
});

// Both routers share /api/kymographs and the editor's is mounted first: a
// preview request must pass through it untouched.
describe('mounted after the real kymographRoutes', () => {
  it('reaches the preview handlers through it', async () => {
    const app2 = express();
    app2.use(express.json());
    app2.use('/api/kymographs', kymographRoutes);
    app2.use('/api/kymographs', kymographPreviewRoutes);

    s.requestRender.mockResolvedValue({ queued: true, missing: 1 });
    const post = await request(app2)
      .post(previewsUrl())
      .send({ channel: 'GFP' });
    expect(post.status).toBe(202);

    s.resolvePreviewFile.mockResolvedValue(null);
    const get = await request(app2).get(fileUrl());
    expect(get.status).toBe(404);
    expect(get.headers['cache-control']).toBe('no-store');
    expect(s.resolvePreviewFile).toHaveBeenCalledTimes(1);
  });
});
