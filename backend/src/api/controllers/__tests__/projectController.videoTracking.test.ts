/**
 * GET /api/projects/:id/video-tracking: the project's videos that still owe
 * cross-frame tracking or whose tracking failed (tracking/trackingDebt.ts),
 * for the project page and the export dialog.
 */

import request from 'supertest';
import express from 'express';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { hasProjectAccess, readTrackingDebts } = vi.hoisted(() => ({
  hasProjectAccess: vi.fn(),
  readTrackingDebts: vi.fn(),
}));

vi.mock('../../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: 'test-access-secret-for-testing-only-32-characters-long',
    JWT_REFRESH_SECRET: 'test-refresh-secret-for-testing-only-32-characters-long',
  },
}));
vi.mock('../../../services/projectService');
vi.mock('../../../services/sharingService', () => ({ hasProjectAccess }));
vi.mock('../../../services/tracking/trackingDebt', () => ({ readTrackingDebts }));
vi.mock('../../../utils/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { getVideoTracking } from '../projectController';

function makeApp(user: { id: string } | null) {
  const app = express();
  app.get(
    '/projects/:id/video-tracking',
    (req, _res, next) => {
      if (user) (req as unknown as { user: unknown }).user = user;
      next();
    },
    getVideoTracking
  );
  return app;
}

describe('GET /projects/:id/video-tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hasProjectAccess.mockResolvedValue({ hasAccess: true });
  });

  it("lists the project's videos that owe tracking, or whose tracking failed", async () => {
    readTrackingDebts.mockResolvedValue([
      {
        containerId: 'vid',
        name: 'film.tif',
        state: 'running',
        requestedAt: new Date('2026-12-19T08:00:00.000Z'),
        updatedAt: new Date('2026-12-19T08:01:00.000Z'),
      },
      {
        containerId: 'vid-2',
        name: 'second.tif',
        state: 'failed',
        requestedAt: new Date('2026-12-19T07:00:00.000Z'),
        updatedAt: new Date('2026-12-19T07:30:00.000Z'),
      },
    ]);

    const res = await request(makeApp({ id: 'user-1' })).get(
      '/projects/proj-1/video-tracking'
    );

    expect(res.status).toBe(200);
    expect(readTrackingDebts).toHaveBeenCalledWith('proj-1');
    expect(hasProjectAccess).toHaveBeenCalledWith('proj-1', 'user-1');
    expect(res.body.data).toEqual({
      videos: [
        {
          containerId: 'vid',
          name: 'film.tif',
          state: 'running',
          updatedAt: '2026-12-19T08:01:00.000Z',
        },
        {
          containerId: 'vid-2',
          name: 'second.tif',
          state: 'failed',
          updatedAt: '2026-12-19T07:30:00.000Z',
        },
      ],
    });
  });

  it('an empty list when nothing is owed', async () => {
    readTrackingDebts.mockResolvedValue([]);
    const res = await request(makeApp({ id: 'user-1' })).get(
      '/projects/proj-1/video-tracking'
    );
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ videos: [] });
  });

  it('says nothing about a project the caller cannot open', async () => {
    hasProjectAccess.mockResolvedValue({ hasAccess: false });
    const res = await request(makeApp({ id: 'user-2' })).get(
      '/projects/proj-1/video-tracking'
    );
    expect(res.status).toBe(404);
    expect(readTrackingDebts).not.toHaveBeenCalled();
  });

  it('refuses a request without a user', async () => {
    const res = await request(makeApp(null)).get('/projects/proj-1/video-tracking');
    expect(res.status).toBe(401);
    expect(readTrackingDebts).not.toHaveBeenCalled();
  });
});
