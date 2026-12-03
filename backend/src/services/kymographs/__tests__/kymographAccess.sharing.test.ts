/**
 * The access checks with the REAL sharing predicate behind them; only the
 * database is stubbed. kymographAccess.test.ts stubs the predicate, so it
 * cannot see what the predicate does when the database fails.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const fns = {
    imageFindUnique: vi.fn(),
    projectFindUnique: vi.fn(),
    projectFindFirst: vi.fn(),
    userFindUnique: vi.fn(),
    shareFindFirst: vi.fn(),
    shareCount: vi.fn(),
  };
  return {
    ...fns,
    prisma: {
      image: { findUnique: fns.imageFindUnique },
      project: {
        findUnique: fns.projectFindUnique,
        findFirst: fns.projectFindFirst,
      },
      user: { findUnique: fns.userFindUnique },
      projectShare: { findFirst: fns.shareFindFirst, count: fns.shareCount },
    },
  };
});
// kymographAccess and sharingService import the client from different
// modules; both get the same stub.
vi.mock('../../../db/prismaClient', () => ({ prisma: db.prisma }));
vi.mock('../../../db', () => ({ prisma: db.prisma }));
vi.mock('../../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../emailService', () => ({ sendEmail: vi.fn() }));
vi.mock('../trajectorySetStore', () => ({ getSetById: vi.fn() }));

import { checkContainerAccess, checkProjectAccess } from '../kymographAccess';

const CONTAINER = {
  id: 'c1',
  projectId: 'p1',
  name: 'video.nd2',
  isVideoContainer: true,
  channels: [],
  pixelSizeUm: null,
  frameIntervalMs: null,
  updatedAt: new Date('2026-11-20T10:00:00.000Z'),
};

beforeEach(() => {
  for (const fn of [
    db.imageFindUnique,
    db.projectFindUnique,
    db.projectFindFirst,
    db.userFindUnique,
    db.shareFindFirst,
    db.shareCount,
  ]) {
    fn.mockReset();
  }
  db.imageFindUnique.mockResolvedValue(CONTAINER);
  db.projectFindUnique.mockResolvedValue({ id: 'p1' });
  // Not the owner, a user with an e-mail, no accepted share: no access.
  db.projectFindFirst.mockResolvedValue(null);
  db.userFindUnique.mockResolvedValue({ email: 'u1@example.com' });
  db.shareFindFirst.mockResolvedValue(null);
  db.shareCount.mockResolvedValue(0);
});

describe('the access checks over the real sharing predicate', () => {
  it('the owner -> 200', async () => {
    db.projectFindFirst.mockResolvedValue({ id: 'p1' });
    expect((await checkContainerAccess('u1', 'c1')).status).toBe(200);
    expect(await checkProjectAccess('u1', 'p1')).toBe(200);
  });

  it('an accepted share -> 200', async () => {
    db.shareFindFirst.mockResolvedValue({ id: 'sh1' });
    expect((await checkContainerAccess('u1', 'c1')).status).toBe(200);
    expect(await checkProjectAccess('u1', 'p1')).toBe(200);
  });

  it('neither -> 403', async () => {
    expect(await checkContainerAccess('u1', 'c1')).toEqual({
      status: 403,
      container: null,
    });
    expect(await checkProjectAccess('u1', 'p1')).toBe(403);
  });

  // A database that fails while the predicate runs is a server error (500),
  // not a user without access: the owner must not be told 403.
  it.each([
    ['the owner lookup', db.projectFindFirst],
    ['the user lookup', db.userFindUnique],
    ['the share lookup', db.shareFindFirst],
  ])('a database failure in %s is thrown, not answered as 403', async (_l, query) => {
    query.mockRejectedValue(new Error('connection lost'));
    await expect(checkContainerAccess('u1', 'c1')).rejects.toThrow(
      'connection lost'
    );
    await expect(checkProjectAccess('u1', 'p1')).rejects.toThrow(
      'connection lost'
    );
  });
});
