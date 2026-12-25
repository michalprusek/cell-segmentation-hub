/**
 * /api/images/:imageId/display-settings over real HTTP: the real router, the
 * real validation middleware and the real schema. The service's database
 * functions are stubbed; `displaySettingsSchema` is the real one.
 */
import request from 'supertest';
import express from 'express';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { MockedFunction } from 'vitest';

vi.mock('../../../middleware/auth');
vi.mock('../../../utils/logger');
vi.mock('../../../db/prismaClient', () => ({ prisma: {} }));
vi.mock(
  '../../../services/imageDisplaySettingsService',
  async importOriginal => ({
    ...(await importOriginal<
      typeof import('../../../services/imageDisplaySettingsService')
    >()),
    resolveDisplaySubject: vi.fn(),
    getDisplaySettings: vi.fn(),
    saveDisplaySettings: vi.fn(),
    deleteDisplaySettings: vi.fn(),
  })
);

import imageDisplaySettingsRoutes from '../imageDisplaySettingsRoutes';
import { authenticate } from '../../../middleware/auth';
import {
  deleteDisplaySettings,
  getDisplaySettings,
  resolveDisplaySubject,
  saveDisplaySettings,
} from '../../../services/imageDisplaySettingsService';

const FRAME_ID = '11111111-1111-4111-8111-111111111111';
const CONTAINER_ID = '22222222-2222-4222-8222-222222222222';
const URL = `/api/images/${FRAME_ID}/display-settings`;

const SETTINGS = {
  v: 1,
  brightness: 80,
  contrast: 130,
  activeWindowChannel: 'TIRF_640',
  windows: { TIRF_640: { min: 3000, max: 3600 } },
};

const resolve = vi.mocked(resolveDisplaySubject);
const get = vi.mocked(getDisplaySettings);
const save = vi.mocked(saveDisplaySettings);
const remove = vi.mocked(deleteDisplaySettings);
const auth = authenticate as MockedFunction<typeof authenticate>;

let impersonating = false;
let app: express.Express;

beforeEach(() => {
  for (const m of [resolve, get, save, remove, auth]) m.mockReset();
  impersonating = false;
  auth.mockImplementation(async (req, _res, next) => {
    const r = req as express.Request & {
      user?: unknown;
      impersonator?: unknown;
    };
    r.user = { id: 'user-1', email: 'u@example.com' };
    if (impersonating) {
      r.impersonator = { id: 'admin-1', email: 'a@x', sessionId: 's' };
    }
    next();
  });
  resolve.mockResolvedValue({ status: 200, subjectId: CONTAINER_ID });
  app = express();
  app.use(express.json());
  app.use('/api/images', imageDisplaySettingsRoutes);
  // Stands in for imageRoutes, mounted after this router in routes/index.ts.
  app.get('/api/images/:imageId/display', (_req, res) => {
    res.status(299).end();
  });
});

describe('GET', () => {
  it('answers the stored settings for the resolved subject, never cached', async () => {
    const updatedAt = new Date('2026-12-07T10:00:00.000Z');
    get.mockResolvedValue({ settings: SETTINGS as never, updatedAt });

    const res = await request(app).get(URL);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toEqual({
      settings: SETTINGS,
      updatedAt: '2026-12-07T10:00:00.000Z',
    });
    expect(resolve).toHaveBeenCalledWith('user-1', FRAME_ID);
    expect(get).toHaveBeenCalledWith('user-1', CONTAINER_ID);
  });

  it('answers nulls when nothing is stored', async () => {
    get.mockResolvedValue({ settings: null, updatedAt: null });
    const res = await request(app).get(URL);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ settings: null, updatedAt: null });
  });

  it('answers 404 when the subject does not resolve, and reads nothing', async () => {
    resolve.mockResolvedValue({ status: 404, subjectId: null });
    const res = await request(app).get(URL);
    expect(res.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });

  it('answers 400 for an id that is not a uuid', async () => {
    const res = await request(app).get('/api/images/not-a-uuid/display-settings');
    expect(res.status).toBe(400);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('answers 500 when the database fails', async () => {
    resolve.mockRejectedValue(new Error('db down'));
    const res = await request(app).get(URL);
    expect(res.status).toBe(500);
  });
});

describe('PUT', () => {
  it('stores the body under the RESOLVED subject, not the frame id in the URL', async () => {
    save.mockResolvedValue(new Date('2026-12-07T11:00:00.000Z'));

    const res = await request(app).put(URL).send(SETTINGS);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ updatedAt: '2026-12-07T11:00:00.000Z' });
    expect(save).toHaveBeenCalledWith('user-1', CONTAINER_ID, SETTINGS);
  });

  it('refuses an invalid body with 400 before resolving anything', async () => {
    const res = await request(app)
      .put(URL)
      .send({ ...SETTINGS, brightness: 500 });
    expect(res.status).toBe(400);
    expect(resolve).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('refuses __proto__ as a channel key', async () => {
    const res = await request(app)
      .put(URL)
      .set('Content-Type', 'application/json')
      .send(
        '{"v":1,"brightness":100,"contrast":100,"activeWindowChannel":null,' +
          '"windows":{"__proto__":{"min":0,"max":1}}}'
      );
    expect(res.status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it('answers 404 for an image the user cannot see, and writes nothing', async () => {
    resolve.mockResolvedValue({ status: 404, subjectId: null });
    const res = await request(app).put(URL).send(SETTINGS);
    expect(res.status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });

  it('writes nothing while an admin impersonates the user (204)', async () => {
    impersonating = true;
    const res = await request(app).put(URL).send(SETTINGS);
    expect(res.status).toBe(204);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('DELETE', () => {
  it('forgets the resolved subject (204)', async () => {
    remove.mockResolvedValue(undefined);
    const res = await request(app).delete(URL);
    expect(res.status).toBe(204);
    expect(remove).toHaveBeenCalledWith('user-1', CONTAINER_ID);
  });

  it('deletes nothing while an admin impersonates the user (204)', async () => {
    impersonating = true;
    const res = await request(app).delete(URL);
    expect(res.status).toBe(204);
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('mounting', () => {
  it('does not authenticate requests it does not answer (the public /display route behind it)', async () => {
    const res = await request(app).get(`/api/images/${FRAME_ID}/display`);
    expect(res.status).toBe(299);
    expect(auth).not.toHaveBeenCalled();
  });
});
