import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  imageFindUnique: vi.fn(),
  projectFindUnique: vi.fn(),
}));
vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    image: { findUnique: db.imageFindUnique },
    project: { findUnique: db.projectFindUnique },
  },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../sharingService', () => ({ getProjectAccess: vi.fn() }));
vi.mock('../trajectorySetStore', () => ({ getSetById: vi.fn() }));

import { getProjectAccess } from '../../sharingService';
import { getSetById, type KymoSetRecord } from '../trajectorySetStore';
import {
  checkContainerAccess,
  checkProjectAccess,
  checkSetAccess,
} from '../kymographAccess';

const UPDATED = new Date('2026-11-20T10:00:00.000Z');

function containerRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    projectId: 'p1',
    name: 'video.nd2',
    isVideoContainer: true,
    channels: [{ name: 'GFP' }],
    pixelSizeUm: 0.1,
    frameIntervalMs: 500,
    updatedAt: UPDATED,
    ...overrides,
  };
}

const SET = { id: 's1', projectId: 'p9', containerId: 'c1' } as KymoSetRecord;

const access = vi.mocked(getProjectAccess);

beforeEach(() => {
  vi.clearAllMocks();
  for (const mock of [db.imageFindUnique, db.projectFindUnique, access]) {
    mock.mockReset();
  }
  vi.mocked(getSetById).mockReset();
});

describe('checkContainerAccess', () => {
  it('no user -> 401, nothing is read', async () => {
    expect(await checkContainerAccess(undefined, 'c1')).toEqual({
      status: 401,
      container: null,
    });
    expect(db.imageFindUnique).not.toHaveBeenCalled();
    expect(access).not.toHaveBeenCalled();
  });

  it('missing row -> 404', async () => {
    db.imageFindUnique.mockResolvedValueOnce(null);
    expect(await checkContainerAccess('u1', 'c1')).toEqual({
      status: 404,
      container: null,
    });
    expect(access).not.toHaveBeenCalled();
  });

  it('a row that is not a video container -> 404', async () => {
    db.imageFindUnique.mockResolvedValueOnce(
      containerRow({ isVideoContainer: false })
    );
    // The project would let the user in: only the kind of row refuses.
    access.mockResolvedValue({ hasAccess: true, isOwner: true });
    expect(await checkContainerAccess('u1', 'c1')).toEqual({
      status: 404,
      container: null,
    });
  });

  it('no access to the project -> 403 and no row', async () => {
    db.imageFindUnique.mockResolvedValueOnce(containerRow());
    access.mockResolvedValueOnce({ hasAccess: false, isOwner: false });
    expect(await checkContainerAccess('u1', 'c1')).toEqual({
      status: 403,
      container: null,
    });
    expect(access).toHaveBeenCalledWith('p1', 'u1');
  });

  it.each([
    ['the owner', { hasAccess: true, isOwner: true }],
    ['an accepted share', { hasAccess: true, isOwner: false, shareId: 'sh1' }],
  ])('%s -> 200 with the row, without isVideoContainer', async (_l, answer) => {
    db.imageFindUnique.mockResolvedValueOnce(containerRow());
    access.mockResolvedValueOnce(answer);

    const result = await checkContainerAccess('u1', 'c1');

    expect(db.imageFindUnique).toHaveBeenCalledWith({
      where: { id: 'c1' },
      select: {
        id: true,
        projectId: true,
        name: true,
        isVideoContainer: true,
        channels: true,
        pixelSizeUm: true,
        frameIntervalMs: true,
        frameTimesMs: true,
        frameCount: true,
        updatedAt: true,
      },
    });
    expect(access).toHaveBeenCalledWith('p1', 'u1');
    expect(result).toEqual({
      status: 200,
      container: {
        id: 'c1',
        projectId: 'p1',
        name: 'video.nd2',
        channels: [{ name: 'GFP' }],
        pixelSizeUm: 0.1,
        frameIntervalMs: 500,
        // The row fixture has no clock: no recorded times (the nominal one).
        frameTimesMs: null,
        frameCount: null,
        updatedAt: UPDATED,
      },
    });
    expect(result.container).not.toHaveProperty('isVideoContainer');
  });
});

describe('checkContainerAccess: the video scale', () => {
  // The kymograph editor reads `pixelSizeUm` from here (the catalog's
  // "calibrated" flag); a print resolution must look uncalibrated, as it does
  // to the kymograph service and the MT metrics sheets.
  it.each([
    [0.0722, 0.0722],
    [10, 10],
    [25_400 / 2400, null],
    [25_400 / 72, null],
    [0, null],
    [null, null],
  ])('pixelSizeUm %s -> %s', async (stored, expected) => {
    db.imageFindUnique.mockResolvedValueOnce(
      containerRow({ pixelSizeUm: stored })
    );
    access.mockResolvedValueOnce({ hasAccess: true, isOwner: true });
    const result = await checkContainerAccess('u1', 'c1');
    expect(result.container?.pixelSizeUm).toBe(expected);
  });
});

describe('checkProjectAccess', () => {
  it('no user -> 401, nothing is read', async () => {
    expect(await checkProjectAccess(undefined, 'p1')).toBe(401);
    expect(db.projectFindUnique).not.toHaveBeenCalled();
    expect(access).not.toHaveBeenCalled();
  });

  it('missing project -> 404 BEFORE the access predicate is asked (it cannot tell missing from forbidden)', async () => {
    db.projectFindUnique.mockResolvedValueOnce(null);
    access.mockResolvedValue({ hasAccess: false, isOwner: false });

    expect(await checkProjectAccess('u1', 'p1')).toBe(404);
    expect(db.projectFindUnique).toHaveBeenCalledWith({
      where: { id: 'p1' },
      select: { id: true },
    });
    expect(access).not.toHaveBeenCalled();
  });

  it('no access -> 403', async () => {
    db.projectFindUnique.mockResolvedValueOnce({ id: 'p1' });
    access.mockResolvedValueOnce({ hasAccess: false, isOwner: false });
    expect(await checkProjectAccess('u1', 'p1')).toBe(403);
    expect(access).toHaveBeenCalledWith('p1', 'u1');
  });

  it('access -> 200', async () => {
    db.projectFindUnique.mockResolvedValueOnce({ id: 'p1' });
    access.mockResolvedValueOnce({ hasAccess: true, isOwner: false });
    expect(await checkProjectAccess('u1', 'p1')).toBe(200);
  });
});

describe('checkSetAccess', () => {
  it('no user -> 401, nothing is read', async () => {
    expect(await checkSetAccess(undefined, 's1')).toEqual({
      status: 401,
      set: null,
    });
    expect(getSetById).not.toHaveBeenCalled();
  });

  it('missing set -> 404', async () => {
    vi.mocked(getSetById).mockResolvedValueOnce(null);
    expect(await checkSetAccess('u1', 's1')).toEqual({ status: 404, set: null });
    expect(getSetById).toHaveBeenCalledWith('s1');
  });

  it('judges the project of the SET', async () => {
    vi.mocked(getSetById).mockResolvedValueOnce(SET);
    db.projectFindUnique.mockResolvedValueOnce({ id: 'p9' });
    access.mockResolvedValueOnce({ hasAccess: true, isOwner: true });

    expect(await checkSetAccess('u1', 's1')).toEqual({ status: 200, set: SET });
    expect(db.projectFindUnique).toHaveBeenCalledWith({
      where: { id: 'p9' },
      select: { id: true },
    });
    expect(access).toHaveBeenCalledWith('p9', 'u1');
  });

  it('no access to the set’s project -> 403 and no set', async () => {
    vi.mocked(getSetById).mockResolvedValueOnce(SET);
    db.projectFindUnique.mockResolvedValueOnce({ id: 'p9' });
    access.mockResolvedValueOnce({ hasAccess: false, isOwner: false });

    expect(await checkSetAccess('u1', 's1')).toEqual({ status: 403, set: null });
  });
});
