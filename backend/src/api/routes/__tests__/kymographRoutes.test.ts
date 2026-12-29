/**
 * The /api/kymographs routes over real HTTP: the real router, the real
 * validation chains and the real `ResponseHelper`. The services behind them
 * are stubbed; their error classes and `toSetDto` are the real ones, because
 * the routes map errors by class and answer sets in their wire form.
 */
import request from 'supertest';
import express from 'express';
import http from 'http';
import { once } from 'events';
import type { AddressInfo } from 'net';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

vi.mock('../../../middleware/auth');
vi.mock('../../../utils/logger');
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
  checkContainerAccess: vi.fn(),
  checkProjectAccess: vi.fn(),
  checkSetAccess: vi.fn(),
}));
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
vi.mock('../../../services/kymographs/kymographRender', () => ({
  renderKymographTrack: vi.fn(),
}));
const storeRequest = vi.hoisted(() => vi.fn());
vi.mock('../../../services/kymographs/kymographStoreService', () => ({
  kymographStoreService: { request: storeRequest },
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

import { kymographRoutes } from '../kymographRoutes';
import { authenticate } from '../../../middleware/auth';
import { logger } from '../../../utils/logger';
import { ResponseHelper } from '../../../utils/response';
import type {
  KymoRenderRequest,
  KymoRenderResponse,
  KymoTrajectory,
} from '../../../types/kymograph';
import {
  KymographChannelCoverageError,
  KymographTrackNotFoundError,
} from '../../../services/kymographService';
import { KymographRequestAbortedError } from '../../../services/kymographs/kymographMlGate';
import {
  checkContainerAccess,
  checkProjectAccess,
  checkSetAccess,
  type KymoContainerRow,
} from '../../../services/kymographs/kymographAccess';
import {
  getContainerTracks,
  listProjectVideos,
} from '../../../services/kymographs/kymographCatalog';
import { renderKymographTrack } from '../../../services/kymographs/kymographRender';
import {
  KymoSetConflictError,
  KymoSetNotFoundError,
  KymoSetStateError,
  acceptSet,
  attachOrphan,
  deleteSetById,
  deleteSetByTrack,
  loadReconciledSets,
  saveSet,
  toSetDto,
  type KymoSetRecord,
} from '../../../services/kymographs/trajectorySetStore';
import type { TrackIndex } from '../../../services/kymographs/trackIndex';
import { KymoTrajectoryInvalidError } from '../../../services/kymographs/trajectoryValidation';

const containerAccess = vi.mocked(checkContainerAccess);
const projectAccess = vi.mocked(checkProjectAccess);
const setAccess = vi.mocked(checkSetAccess);
const videos = vi.mocked(listProjectVideos);
const tracks = vi.mocked(getContainerTracks);
const render = vi.mocked(renderKymographTrack);
const reconcile = vi.mocked(loadReconciledSets);
const save = vi.mocked(saveSet);
const removeByTrack = vi.mocked(deleteSetByTrack);
const removeById = vi.mocked(deleteSetById);
const accept = vi.mocked(acceptSet);
const attach = vi.mocked(attachOrphan);

const P = '22222222-2222-4222-8222-222222222222';
const C = '11111111-1111-4111-8111-111111111111';
const OTHER_C = '44444444-4444-4444-8444-444444444444';
const S = '33333333-3333-4333-8333-333333333333';
const T = 'track_0123456789';
const HASH = 'a'.repeat(40);

const CONTAINER: KymoContainerRow = {
  id: C,
  projectId: P,
  name: 'video.nd2',
  channels: [{ name: 'GFP' }, { name: 'IRM', type: 'irm' }],
  pixelSizeUm: 0.1,
  frameIntervalMs: 500,
  updatedAt: new Date('2026-12-01T10:00:00Z'),
};

const TRAJECTORIES: KymoTrajectory[] = [
  {
    id: 'a1',
    source: 'edited',
    points: [
      [0, 3.5],
      [4, 7.25],
    ],
  },
];
const DETECTION = {
  kymobutlerWeights: 'finetuned',
  intensityWidth: 5,
  minIntensityMinusBg: 0,
};

const INDEX = {
  containerId: C,
  stamp: 'stamp-1',
  frames: [{ frameIndex: 0, imageId: 'f0' }],
  tracks: [],
} as unknown as TrackIndex;

function record(over: Partial<KymoSetRecord> = {}): KymoSetRecord {
  return {
    id: S,
    projectId: P,
    containerId: C,
    trackId: T,
    channel: 'GFP',
    trajectories: TRAJECTORIES,
    fingerprint: { seedFrameIndex: 0, nColumns: 101, frames: { '0': 'h0' } },
    status: 'ok',
    changedFrames: null,
    detection: null,
    version: 4,
    updatedById: 'someone',
    createdAt: new Date('2026-12-01T09:00:00Z'),
    updatedAt: new Date('2026-12-01T09:30:00Z'),
    ...over,
  };
}

const RENDER_ANSWER = {
  containerId: C,
  trackId: T,
  channel: 'GFP',
  mode: 'auto',
  trajectoriesOrigin: 'auto',
  geometryHash: HASH,
} as unknown as KymoRenderResponse;

const base = `/api/kymographs`;
const tracksUrl = (c = C) => `${base}/videos/${c}/tracks`;
const renderUrl = (t = T, c = C) => `${base}/videos/${c}/tracks/${t}/render`;
const setUrl = (channel = 'GFP', t = T, c = C) =>
  `${base}/videos/${c}/tracks/${t}/sets/${channel}`;
const acceptUrl = (channel = 'GFP') => `${setUrl(channel)}/accept`;
const attachUrl = (setId = S) => `${base}/sets/${setId}/attach`;
const setByIdUrl = (setId = S) => `${base}/sets/${setId}`;

const saveBody = (over: Record<string, unknown> = {}) => ({
  trajectories: TRAJECTORIES,
  expectedVersion: 3,
  // As the editor sends it: null with a create, the set's id with an update.
  expectedSetId: over.expectedVersion === null ? null : S,
  detection: DETECTION,
  expectedGeometryHash: HASH,
  ...over,
});

let app: express.Application;

function nothingReachedAService(): void {
  for (const fn of [
    containerAccess,
    projectAccess,
    setAccess,
    videos,
    tracks,
    render,
    reconcile,
    save,
    removeByTrack,
    removeById,
    accept,
    attach,
  ]) {
    expect(fn).not.toHaveBeenCalled();
  }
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

/** Sends `path` exactly as written. supertest resolves `..` segments (also
 *  percent-encoded) before sending, so it cannot send what a raw client can. */
async function rawRequest(
  method: string,
  path: string,
  payload?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const data = payload === undefined ? '' : JSON.stringify(payload);
  try {
    return await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          agent: false,
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(data),
          },
        },
        res => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', chunk => (text += chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              body: text ? JSON.parse(text) : {},
            })
          );
        }
      );
      req.on('error', reject);
      req.end(data);
    });
  } finally {
    server.close();
  }
}

beforeEach(() => {
  for (const fn of [
    containerAccess,
    projectAccess,
    setAccess,
    videos,
    tracks,
    render,
    reconcile,
    save,
    removeByTrack,
    removeById,
    accept,
    attach,
  ]) {
    (fn as MockedFunction<(...args: unknown[]) => unknown>).mockReset();
  }
  (authenticate as MockedFunction<typeof authenticate>).mockImplementation(
    async (req, _res, next) => {
      (req as express.Request & { user?: unknown }).user = {
        id: 'test-user-id',
        email: 'test@example.com',
      };
      next();
    }
  );
  containerAccess.mockResolvedValue({ status: 200, container: CONTAINER });
  projectAccess.mockResolvedValue(200);
  setAccess.mockResolvedValue({ status: 200, set: record() });
  reconcile.mockResolvedValue({ index: INDEX, sets: [] });
  app = express();
  app.use(express.json());
  app.use('/api/kymographs', kymographRoutes);
});

describe('validation answers 400 VALIDATION_ERROR before any access check', () => {
  async function expect400(
    res: { status: number; body: Record<string, unknown> },
    field: string
  ) {
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(res.body.details).toHaveProperty(field);
    nothingReachedAService();
  }

  it('a containerId that is not a UUID', async () => {
    await expect400(await request(app).get(tracksUrl('x')), 'containerId');
  });

  it('a projectId that is not a UUID', async () => {
    await expect400(
      await request(app).get(`${base}/projects/x/videos`),
      'projectId'
    );
  });

  it('a setId that is not a UUID, on attach and on delete', async () => {
    await expect400(
      await request(app)
        .post(attachUrl('x'))
        .send({ trackId: T, expectedVersion: 1 }),
      'setId'
    );
    await expect400(
      await request(app).delete(`${setByIdUrl('x')}?expectedVersion=1`),
      'setId'
    );
  });

  it("a trackId 'a b'", async () => {
    await expect400(
      await request(app)
        .post(renderUrl('a%20b'))
        .send({ channel: 'GFP', mode: 'image' }),
      'trackId'
    );
  });

  // Every route with a channel in its path checks it before anything else:
  // the declared-channel check later on lets any name through on a video
  // that declares no channels.
  it.each(['..', 'toString'])(
    'channel %s in a render body and in each set path',
    async channel => {
      await expect400(
        await request(app).post(renderUrl()).send({ channel, mode: 'image' }),
        'channel'
      );
      await expect400(
        await rawRequest('PUT', setUrl(channel), saveBody()),
        'channel'
      );
      await expect400(
        await rawRequest('DELETE', `${setUrl(channel)}?expectedVersion=1`),
        'channel'
      );
      await expect400(
        await rawRequest('POST', `${setUrl(channel)}/accept`, {
          expectedVersion: 1,
        }),
        'channel'
      );
    }
  );

  it.each([
    [{ mode: 'x' }, 'mode'],
    [{ lineWidth: 52 }, 'lineWidth'],
    [{ intensityWidth: 0 }, 'intensityWidth'],
    [{ channelColor: 'red' }, 'channelColor'],
    [{ lineReduce: 'median' }, 'lineReduce'],
    [{ minIntensityMinusBg: -1 }, 'minIntensityMinusBg'],
    [{ includeImage: 'false' }, 'includeImage'],
    // The render reads `includeCsv === true`: a string would silently mean
    // no CSV.
    [{ includeCsv: 'true' }, 'includeCsv'],
    [{ mode: 'image', trajectories: TRAJECTORIES }, 'trajectories'],
    [{ mode: 'measure' }, 'trajectories'],
    // express-validator runs isIn / isInt / isFloat on each element of a
    // list, so a list of valid values (or an empty one) would pass as if it
    // were one value.
    [{ mode: ['auto'] }, 'mode'],
    [{ mode: [] }, 'mode'],
    [{ lineWidth: [3] }, 'lineWidth'],
    [{ lineReduce: ['max'] }, 'lineReduce'],
    [{ intensityWidth: [7] }, 'intensityWidth'],
    [{ minIntensityMinusBg: [1] }, 'minIntensityMinusBg'],
  ])('render %j', async (over, field) => {
    await expect400(
      await request(app)
        .post(renderUrl())
        .send({ channel: 'GFP', mode: 'auto', ...over }),
      field
    );
  });

  it.each([
    [{ expectedVersion: 0 }, 'expectedVersion'],
    [{ expectedVersion: '1' }, 'expectedVersion'],
    [{ expectedVersion: undefined }, 'expectedVersion'],
    [{ detection: { intensityWidth: 5 } }, 'detection'],
  ])('PUT %j', async (over, field) => {
    await expect400(
      await request(app).put(setUrl()).send(saveBody(over)),
      field
    );
  });

  it('DELETE without ?expectedVersion', async () => {
    await expect400(await request(app).delete(setUrl()), 'expectedVersion');
    await expect400(await request(app).delete(setByIdUrl()), 'expectedVersion');
  });

  // The last one is a repeated parameter, which Express parses as a list.
  it.each(['0', '-1', '2&expectedVersion=3'])(
    'DELETE with ?expectedVersion=%s',
    async version => {
      await expect400(
        await request(app).delete(`${setUrl()}?expectedVersion=${version}`),
        'expectedVersion'
      );
      await expect400(
        await request(app).delete(
          `${setByIdUrl()}?expectedVersion=${version}`
        ),
        'expectedVersion'
      );
    }
  );

  it('accept and attach without a positive integer expectedVersion', async () => {
    await expect400(
      await request(app)
        .post(acceptUrl())
        .send({
          expectedVersion: 0,
          expectedSetId: S,
          expectedGeometryHash: HASH,
        }),
      'expectedVersion'
    );
    await expect400(
      await request(app).post(attachUrl()).send({ trackId: T }),
      'expectedVersion'
    );
    await expect400(
      await request(app)
        .post(acceptUrl())
        .send({
          expectedVersion: [4],
          expectedSetId: S,
          expectedGeometryHash: HASH,
        }),
      'expectedVersion'
    );
    await expect400(
      await request(app)
        .post(attachUrl())
        .send({ trackId: T, expectedVersion: [4] }),
      'expectedVersion'
    );
    await expect400(
      await request(app)
        .post(attachUrl())
        .send({ trackId: 'a b', expectedVersion: 1 }),
      'trackId'
    );
  });

  // A write by (track, channel) names the set it was built on: a set made
  // again on the same key starts at version 1 again (`requireSameSet`).
  it.each([
    ['an update without expectedSetId', { expectedSetId: undefined }],
    ['an update with expectedSetId null', { expectedSetId: null }],
    ['an update whose set id is not a UUID', { expectedSetId: 's1' }],
    ['an update whose set id is a list', { expectedSetId: [S] }],
    ['a create that names a set', { expectedVersion: null, expectedSetId: S }],
  ])('PUT: %s', async (_label, over) => {
    await expect400(
      await request(app).put(setUrl()).send(saveBody(over)),
      'expectedSetId'
    );
  });

  it.each([undefined, null, 's1', [S]])(
    'accept with expectedSetId %j',
    async expectedSetId => {
      await expect400(
        await request(app).post(acceptUrl()).send({
          expectedVersion: 4,
          expectedSetId,
          expectedGeometryHash: HASH,
        }),
        'expectedSetId'
      );
    }
  );

  // The last one is a repeated parameter, which Express parses as a list.
  it.each(['', '&expectedSetId=s1', `&expectedSetId=${S}&expectedSetId=${S}`])(
    'DELETE by track with ?expectedVersion=2%s',
    async extra => {
      await expect400(
        await request(app).delete(`${setUrl()}?expectedVersion=2${extra}`),
        'expectedSetId'
      );
    }
  );
});

describe('expectedGeometryHash on PUT and accept', () => {
  it('is a required key', async () => {
    const body = saveBody();
    delete (body as Record<string, unknown>).expectedGeometryHash;
    const res = await request(app).put(setUrl()).send(body).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details).toHaveProperty('expectedGeometryHash');
    expect(save).not.toHaveBeenCalled();

    const acceptRes = await request(app)
      .post(acceptUrl())
      .send({ expectedVersion: 4, expectedSetId: S })
      .expect(400);
    expect(acceptRes.body.code).toBe('VALIDATION_ERROR');
    expect(acceptRes.body.details).toHaveProperty('expectedGeometryHash');
    expect(accept).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('refuses anything but 40 lowercase hex', async () => {
    for (const value of [
      'G'.repeat(40),
      'A'.repeat(40),
      'a'.repeat(39),
      'a'.repeat(41),
      7,
    ]) {
      const res = await request(app)
        .put(setUrl())
        .send(saveBody({ expectedGeometryHash: value }))
        .expect(400);
      expect(res.body.details).toHaveProperty('expectedGeometryHash');
      const acceptRes = await request(app)
        .post(acceptUrl())
        .send({
          expectedVersion: 4,
          expectedSetId: S,
          expectedGeometryHash: value,
        })
        .expect(400);
      expect(acceptRes.body.details).toHaveProperty('expectedGeometryHash');
    }
    expect(save).not.toHaveBeenCalled();
    expect(accept).not.toHaveBeenCalled();
  });

  it('accepts null and forwards it', async () => {
    save.mockResolvedValue(record({ version: 1 }));
    await request(app)
      .put(setUrl())
      .send(saveBody({ expectedVersion: null, expectedGeometryHash: null }))
      .expect(200);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: null,
        expectedSetId: null,
        expectedGeometryHash: null,
      })
    );
    accept.mockResolvedValue(record({ version: 5 }));
    await request(app)
      .post(acceptUrl())
      .send({
          expectedVersion: 4,
          expectedSetId: S,
          expectedGeometryHash: null,
        })
      .expect(200);
    expect(accept).toHaveBeenCalledWith(
      expect.objectContaining({ expectedGeometryHash: null })
    );
  });
});

describe('access', () => {
  const codes = [
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
  ] as const;

  it.each(codes)(
    'the project of GET videos: %i becomes %s',
    async (status, code) => {
      projectAccess.mockResolvedValue(status);
      const res = await request(app).get(`${base}/projects/${P}/videos`);
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({ success: false, code });
      expect(projectAccess).toHaveBeenCalledWith('test-user-id', P);
      expect(videos).not.toHaveBeenCalled();
    }
  );

  it('an access check that fails is a 500 with its message, not a 403', async () => {
    const failure = new Error('connection lost');
    projectAccess.mockRejectedValue(failure);
    containerAccess.mockRejectedValue(failure);
    setAccess.mockRejectedValue(failure);
    for (const res of [
      await request(app).get(`${base}/projects/${P}/videos`),
      await request(app).get(tracksUrl()),
      await request(app).delete(`${setByIdUrl()}?expectedVersion=2`),
    ]) {
      expect(res.status).toBe(500);
      expect(res.body).toMatchObject({
        success: false,
        error: 'connection lost',
      });
    }
    for (const fn of [videos, tracks, removeById]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  const underContainer: Array<[string, () => request.Test]> = [
    ['GET tracks', () => request(app).get(tracksUrl())],
    [
      'POST render',
      () => request(app).post(renderUrl()).send({ channel: 'GFP', mode: 'auto' }),
    ],
    ['PUT set', () => request(app).put(setUrl()).send(saveBody())],
    ['DELETE set', () => request(app).delete(`${setUrl()}?expectedVersion=2&expectedSetId=${S}`)],
    [
      'POST accept',
      () =>
        request(app)
          .post(acceptUrl())
          .send({
          expectedVersion: 2,
          expectedSetId: S,
          expectedGeometryHash: HASH,
        }),
    ],
  ];

  for (const [name, send] of underContainer) {
    it.each(codes)(`${name}: %i becomes %s`, async (status, code) => {
      containerAccess.mockResolvedValue({ status, container: null });
      const res = await send();
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({ success: false, code });
      expect(containerAccess).toHaveBeenCalledWith('test-user-id', C);
      for (const fn of [tracks, render, reconcile, save, removeByTrack, accept]) {
        expect(fn).not.toHaveBeenCalled();
      }
    });
  }

  const onSet: Array<[string, () => request.Test]> = [
    [
      'POST attach',
      () => request(app).post(attachUrl()).send({ trackId: T, expectedVersion: 2 }),
    ],
    ['DELETE set by id', () => request(app).delete(`${setByIdUrl()}?expectedVersion=2`)],
  ];

  for (const [name, send] of onSet) {
    it.each(codes)(`${name}: %i becomes %s`, async (status, code) => {
      setAccess.mockResolvedValue({ status, set: null });
      const res = await send();
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({ success: false, code });
      expect(setAccess).toHaveBeenCalledWith('test-user-id', S);
      for (const fn of [reconcile, attach, removeById]) {
        expect(fn).not.toHaveBeenCalled();
      }
    });
  }

  const withChannel: Array<[string, (channel: string) => request.Test]> = [
    [
      'POST render',
      channel =>
        request(app).post(renderUrl()).send({ channel, mode: 'auto' }),
    ],
    ['PUT set', channel => request(app).put(setUrl(channel)).send(saveBody())],
    [
      'DELETE set',
      channel =>
        request(app).delete(
          `${setUrl(channel)}?expectedVersion=2&expectedSetId=${S}`
        ),
    ],
    [
      'POST accept',
      channel =>
        request(app)
          .post(`${setUrl(channel)}/accept`)
          .send({
          expectedVersion: 2,
          expectedSetId: S,
          expectedGeometryHash: HASH,
        }),
    ],
  ];

  for (const [name, send] of withChannel) {
    it(`${name}: a channel the container does not declare is a 400`, async () => {
      const res = await send('Cy5');
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        success: false,
        code: 'VALIDATION_ERROR',
      });
      expect(res.body.details).toHaveProperty('channel');
      for (const fn of [render, reconcile, save, removeByTrack, accept]) {
        expect(fn).not.toHaveBeenCalled();
      }
    });
  }
});

describe('GET lists', () => {
  it('GET /projects/:projectId/videos answers listProjectVideos', async () => {
    const list = [{ containerId: C, name: 'video.nd2' }];
    videos.mockResolvedValue(list as never);
    const res = await request(app).get(`${base}/projects/${P}/videos`).expect(200);
    expect(videos).toHaveBeenCalledWith(P);
    expect(res.body).toEqual({ success: true, data: list });
  });

  it('GET /videos/:containerId/tracks answers getContainerTracks of the checked row', async () => {
    const answer = { containerId: C, tracks: [], orphans: [] };
    tracks.mockResolvedValue(answer as never);
    const res = await request(app).get(tracksUrl()).expect(200);
    expect(tracks).toHaveBeenCalledWith(CONTAINER);
    expect(res.body).toEqual({ success: true, data: answer });
  });

  it('GET tracks queues the kymograph store of every channel the video declares', async () => {
    tracks.mockResolvedValue({ containerId: C, tracks: [], orphans: [] } as never);
    await request(app).get(tracksUrl()).expect(200);
    expect(storeRequest.mock.calls).toEqual([
      [C, 'GFP'],
      [C, 'IRM'],
    ]);
  });

  it('a failing list is a 500 with its message', async () => {
    tracks.mockRejectedValue(new Error('db down'));
    const res = await request(app).get(tracksUrl()).expect(500);
    expect(res.body).toMatchObject({ success: false, error: 'db down' });
    expect(storeRequest).not.toHaveBeenCalled();
  });
});

describe('POST render', () => {
  const body: KymoRenderRequest = {
    channel: 'GFP',
    mode: 'measure',
    channelColor: '#00FF00',
    lineWidth: 3,
    lineReduce: 'max',
    intensityWidth: 7,
    minIntensityMinusBg: 2.5,
    trajectories: TRAJECTORIES,
    includeImage: false,
    includeCsv: true,
  };

  it('hands the service the checked row, the track and the body, with the abort signal', async () => {
    render.mockResolvedValue(RENDER_ANSWER);
    const success = vi.spyOn(ResponseHelper, 'success');
    const res = await request(app).post(renderUrl()).send(body).expect(200);
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith(
      { container: CONTAINER, trackId: T, request: body },
      { signal: expect.any(AbortSignal), priority: 'interactive' }
    );
    expect(res.body).toEqual({ success: true, data: RENDER_ANSWER });
    expect(success).toHaveBeenCalledTimes(1);
  });

  it('?priority=background is handed on: an image asked for ahead waits after every editor request', async () => {
    render.mockResolvedValue(RENDER_ANSWER);
    await request(app)
      .post(`${renderUrl()}?priority=background`)
      .send({ channel: 'GFP', mode: 'image' })
      .expect(200);
    expect(render.mock.calls[0][1]).toEqual({
      signal: expect.any(AbortSignal),
      priority: 'background',
    });
  });

  it.each([['interactive'], ['urgent'], ['']])(
    '?priority=%s is refused: the editor sends nothing or background',
    async priority => {
      await request(app)
        .post(`${renderUrl()}?priority=${priority}`)
        .send({ channel: 'GFP', mode: 'image' })
        .expect(400);
      expect(render).not.toHaveBeenCalled();
    }
  );

  it('passes only the fields of a render request on', async () => {
    render.mockResolvedValue(RENDER_ANSWER);
    await request(app)
      .post(renderUrl())
      .send({ channel: 'GFP', mode: 'image', projectId: P })
      .expect(200);
    expect(render.mock.calls[0][0].request).not.toHaveProperty('projectId');
  });

  it('an invalid trajectory is a 422 with the reason', async () => {
    render.mockRejectedValue(
      new KymoTrajectoryInvalidError({
        trajectoryId: 'a1',
        reason: 'frame_not_in_video',
      })
    );
    const res = await request(app).post(renderUrl()).send(body).expect(422);
    expect(res.body).toMatchObject({
      success: false,
      code: 'KYMOGRAPH_TRAJECTORY_INVALID',
      details: { trajectoryId: 'a1', reason: 'frame_not_in_video' },
    });
  });

  it('a track that is not in the index is a 404 KYMOGRAPH_TRACK_NOT_FOUND', async () => {
    render.mockRejectedValue(new KymographTrackNotFoundError(T, C));
    const res = await request(app).post(renderUrl()).send(body).expect(404);
    expect(res.body).toMatchObject({
      success: false,
      code: 'KYMOGRAPH_TRACK_NOT_FOUND',
    });
  });

  it('a channel only part of the video has is a 422 KYMOGRAPH_CHANNEL_COVERAGE', async () => {
    render.mockRejectedValue(new KymographChannelCoverageError('GFP', 2, 5));
    const res = await request(app).post(renderUrl()).send(body).expect(422);
    expect(res.body).toMatchObject({
      success: false,
      code: 'KYMOGRAPH_CHANNEL_COVERAGE',
    });
  });

  it('a dropped waiter is a 499 with an empty body', async () => {
    render.mockRejectedValue(new KymographRequestAbortedError());
    const res = await request(app).post(renderUrl()).send(body);
    expect(res.status).toBe(499);
    expect(res.text).toBe('');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('any other error is a 500 with its message', async () => {
    render.mockRejectedValue(new Error('ML unreachable'));
    const res = await request(app).post(renderUrl()).send(body).expect(500);
    expect(res.body).toMatchObject({
      success: false,
      error: 'ML unreachable',
    });
  });

  it('a client that left while its render was in flight gets no response written', async () => {
    let stubDone = false;
    let sawAborted: boolean | undefined;
    render.mockImplementation(async (_input, options) => {
      try {
        await new Promise(resolve =>
          options.signal.addEventListener('abort', resolve, { once: true })
        );
        sawAborted = options.signal.aborted;
        return RENDER_ANSWER;
      } finally {
        stubDone = true;
      }
    });
    const success = vi.spyOn(ResponseHelper, 'success');

    await leaveAfter50ms(request(app).post(renderUrl()).send(body));
    await vi.waitFor(() => expect(stubDone).toBe(true));
    await flushImmediate();

    expect(sawAborted).toBe(true);
    expect(success).not.toHaveBeenCalled();
  });

  it('a waiter dropped by a real abort is not logged as a failure', async () => {
    let stubDone = false;
    let sawAborted: boolean | undefined;
    render.mockImplementation(async (_input, options) => {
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

    await leaveAfter50ms(request(app).post(renderUrl()).send(body));
    await vi.waitFor(() => expect(stubDone).toBe(true));
    await flushImmediate();

    expect(sawAborted).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('PUT set', () => {
  it('reconciles before it saves', async () => {
    save.mockResolvedValue(record());
    await request(app).put(setUrl()).send(saveBody()).expect(200);
    expect(reconcile).toHaveBeenCalledWith(C);
    expect(reconcile.mock.invocationCallOrder[0]).toBeLessThan(
      save.mock.invocationCallOrder[0]
    );
  });

  it('saves with the reconciled index and answers the set in wire form', async () => {
    const saved = record({ version: 4 });
    save.mockResolvedValue(saved);
    const res = await request(app).put(setUrl()).send(saveBody()).expect(200);
    expect(save).toHaveBeenCalledWith({
      projectId: P,
      containerId: C,
      trackId: T,
      channel: 'GFP',
      trajectories: TRAJECTORIES,
      detection: DETECTION,
      expectedVersion: 3,
      expectedSetId: S,
      expectedGeometryHash: HASH,
      userId: 'test-user-id',
      index: INDEX,
    });
    expect(res.body).toEqual({
      success: true,
      data: JSON.parse(JSON.stringify(toSetDto(saved))),
    });
  });

  // A render of a saved, supplied or plain image answers `detection: null`,
  // and the editor saves what the render sent: a hand-drawn set, or a set
  // saved again, carries no detection.
  it.each([
    ['a create', null],
    ['an update', 3],
  ])('%s without a detection is saved with detection null', async (_l, expectedVersion) => {
    save.mockResolvedValue(record({ version: 4 }));
    await request(app)
      .put(setUrl())
      .send(saveBody({ detection: null, expectedVersion }))
      .expect(200);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ detection: null, expectedVersion })
    );
  });

  it('a version conflict is a 409 with the current set', async () => {
    const current = record({ version: 4, status: 'needs_review', changedFrames: [2] });
    save.mockRejectedValue(
      new KymoSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', current)
    );
    const res = await request(app).put(setUrl()).send(saveBody()).expect(409);
    expect(res.body).toMatchObject({
      success: false,
      code: 'KYMOGRAPH_SET_VERSION_CONFLICT',
    });
    expect(res.body.details).toEqual({
      currentVersion: 4,
      set: JSON.parse(JSON.stringify(toSetDto(current))),
      geometryChanged: false,
    });
  });

  it('a conflict without a current set says so with nulls', async () => {
    save.mockRejectedValue(
      new KymoSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', null)
    );
    const res = await request(app)
      .put(setUrl())
      .send(saveBody({ expectedVersion: null }))
      .expect(409);
    expect(res.body.code).toBe('KYMOGRAPH_SET_VERSION_CONFLICT');
    expect(res.body.details).toEqual({
      currentVersion: null,
      set: null,
      geometryChanged: false,
    });
  });

  it.each([
    ['a create', null],
    ['an update', 3],
  ])('%s refused by the geometry check is a 409 that says so', async (_l, expectedVersion) => {
    save.mockRejectedValue(
      new KymoSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', null, true)
    );
    const res = await request(app)
      .put(setUrl())
      .send(saveBody({ expectedVersion }))
      .expect(409);
    expect(res.body.code).toBe('KYMOGRAPH_SET_VERSION_CONFLICT');
    expect(res.body.details).toEqual({
      currentVersion: null,
      set: null,
      geometryChanged: true,
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion, expectedGeometryHash: HASH })
    );
  });

  it('a create whose key an orphan holds is a 409 KYMOGRAPH_SET_ORPHANED carrying the orphan', async () => {
    const orphan = record({ version: 7, status: 'orphaned' });
    save.mockRejectedValue(
      new KymoSetConflictError('KYMOGRAPH_SET_ORPHANED', orphan)
    );
    const res = await request(app)
      .put(setUrl())
      .send(saveBody({ expectedVersion: null }))
      .expect(409);
    expect(res.body.code).toBe('KYMOGRAPH_SET_ORPHANED');
    expect(res.body.details).toEqual({
      currentVersion: 7,
      set: JSON.parse(JSON.stringify(toSetDto(orphan))),
      geometryChanged: false,
    });
    expect(res.body.details.set.id).toBe(S);
  });

  it('a track that is gone is a 404 KYMOGRAPH_TRACK_NOT_FOUND', async () => {
    save.mockRejectedValue(new KymoSetStateError('KYMOGRAPH_TRACK_NOT_FOUND'));
    const res = await request(app).put(setUrl()).send(saveBody()).expect(404);
    expect(res.body.code).toBe('KYMOGRAPH_TRACK_NOT_FOUND');
  });

  it('invalid trajectories are a 422 with the reason', async () => {
    save.mockRejectedValue(
      new KymoTrajectoryInvalidError({ trajectoryId: null, reason: 'not_an_array' })
    );
    const res = await request(app)
      .put(setUrl())
      .send(saveBody({ trajectories: 'x' }))
      .expect(422);
    expect(res.body).toMatchObject({
      code: 'KYMOGRAPH_TRAJECTORY_INVALID',
      details: { trajectoryId: null, reason: 'not_an_array' },
    });
  });
});

describe('DELETE set by track', () => {
  it('deletes at the given version and answers { success: true }', async () => {
    removeByTrack.mockResolvedValue(undefined);
    const res = await request(app)
      .delete(`${setUrl()}?expectedVersion=2&expectedSetId=${S}`)
      .expect(200);
    expect(removeByTrack).toHaveBeenCalledWith({
      containerId: C,
      trackId: T,
      channel: 'GFP',
      expectedVersion: 2,
      expectedSetId: S,
    });
    expect(res.body).toEqual({ success: true });
  });

  it('no such set is a 404 NOT_FOUND', async () => {
    removeByTrack.mockRejectedValue(new KymoSetNotFoundError());
    const res = await request(app)
      .delete(`${setUrl()}?expectedVersion=2&expectedSetId=${S}`)
      .expect(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('another version is a 409 with the current set', async () => {
    removeByTrack.mockRejectedValue(
      new KymoSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', record({ version: 5 }))
    );
    const res = await request(app)
      .delete(`${setUrl()}?expectedVersion=2&expectedSetId=${S}`)
      .expect(409);
    expect(res.body.details.currentVersion).toBe(5);
  });
});

describe('POST accept', () => {
  it('reconciles first, then accepts with the reconciled index', async () => {
    const accepted = record({ version: 5 });
    accept.mockResolvedValue(accepted);
    const res = await request(app)
      .post(acceptUrl())
      .send({
          expectedVersion: 4,
          expectedSetId: S,
          expectedGeometryHash: HASH,
        })
      .expect(200);
    expect(reconcile).toHaveBeenCalledWith(C);
    expect(reconcile.mock.invocationCallOrder[0]).toBeLessThan(
      accept.mock.invocationCallOrder[0]
    );
    expect(accept).toHaveBeenCalledWith({
      containerId: C,
      trackId: T,
      channel: 'GFP',
      expectedVersion: 4,
      expectedSetId: S,
      expectedGeometryHash: HASH,
      userId: 'test-user-id',
      index: INDEX,
    });
    expect(res.body.data).toEqual(JSON.parse(JSON.stringify(toSetDto(accepted))));
  });

  it('an orphaned set is a 422 KYMOGRAPH_SET_ORPHANED', async () => {
    accept.mockRejectedValue(new KymoSetStateError('KYMOGRAPH_SET_ORPHANED'));
    const res = await request(app)
      .post(acceptUrl())
      .send({
          expectedVersion: 4,
          expectedSetId: S,
          expectedGeometryHash: HASH,
        })
      .expect(422);
    expect(res.body.code).toBe('KYMOGRAPH_SET_ORPHANED');
  });

  it('an Accept refused by the geometry check is a 409 that says so', async () => {
    accept.mockRejectedValue(
      new KymoSetConflictError('KYMOGRAPH_SET_VERSION_CONFLICT', null, true)
    );
    const res = await request(app)
      .post(acceptUrl())
      .send({
          expectedVersion: 4,
          expectedSetId: S,
          expectedGeometryHash: HASH,
        })
      .expect(409);
    expect(res.body.code).toBe('KYMOGRAPH_SET_VERSION_CONFLICT');
    expect(res.body.details).toEqual({
      currentVersion: null,
      set: null,
      geometryChanged: true,
    });
  });
});

describe('POST attach', () => {
  it("checks the set, reconciles the SET's container, then attaches", async () => {
    const orphan = record({ containerId: OTHER_C, status: 'orphaned' });
    setAccess.mockResolvedValue({ status: 200, set: orphan });
    const attached = record({ containerId: OTHER_C, status: 'needs_review', version: 5 });
    attach.mockResolvedValue(attached);
    const res = await request(app)
      .post(attachUrl())
      .send({ trackId: T, expectedVersion: 4 })
      .expect(200);
    expect(setAccess).toHaveBeenCalledWith('test-user-id', S);
    expect(reconcile).toHaveBeenCalledWith(OTHER_C);
    expect(setAccess.mock.invocationCallOrder[0]).toBeLessThan(
      reconcile.mock.invocationCallOrder[0]
    );
    expect(reconcile.mock.invocationCallOrder[0]).toBeLessThan(
      attach.mock.invocationCallOrder[0]
    );
    expect(attach).toHaveBeenCalledWith({
      setId: S,
      trackId: T,
      expectedVersion: 4,
      userId: 'test-user-id',
      index: INDEX,
    });
    expect(res.body.data).toEqual(JSON.parse(JSON.stringify(toSetDto(attached))));
  });

  it.each([
    [new KymoSetStateError('KYMOGRAPH_SET_NOT_ORPHANED'), 422, 'KYMOGRAPH_SET_NOT_ORPHANED'],
    [new KymoSetConflictError('KYMOGRAPH_SET_EXISTS', record({ id: 'other' })), 409, 'KYMOGRAPH_SET_EXISTS'],
    [new KymoSetStateError('KYMOGRAPH_TRACK_NOT_FOUND'), 404, 'KYMOGRAPH_TRACK_NOT_FOUND'],
    [new KymoSetNotFoundError(), 404, 'NOT_FOUND'],
  ])('%s is a %i %s', async (error, status, code) => {
    attach.mockRejectedValue(error);
    const res = await request(app)
      .post(attachUrl())
      .send({ trackId: T, expectedVersion: 4 });
    expect(res.status).toBe(status);
    expect(res.body.code).toBe(code);
  });
});

describe('DELETE set by id', () => {
  it('checks the set, then deletes it at the given version', async () => {
    removeById.mockResolvedValue(undefined);
    const res = await request(app)
      .delete(`${setByIdUrl()}?expectedVersion=2`)
      .expect(200);
    expect(setAccess).toHaveBeenCalledWith('test-user-id', S);
    expect(setAccess.mock.invocationCallOrder[0]).toBeLessThan(
      removeById.mock.invocationCallOrder[0]
    );
    expect(removeById).toHaveBeenCalledWith({ setId: S, expectedVersion: 2 });
    expect(res.body).toEqual({ success: true });
  });
});
