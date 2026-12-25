import { describe, it, expect, beforeEach, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { findUnique: vi.fn() },
    project: { count: vi.fn(), findMany: vi.fn() },
    image: { count: vi.fn(), groupBy: vi.fn() },
  },
}));

vi.mock('../../db', () => ({ prisma: prismaMock }));
vi.mock('../../utils/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import { getDashboardStats, DASHBOARD_PROCESSED_STATUSES } from '../userService';
import { getUserProjects } from '../projectService';

const USER = 'user-1';
const SINCE = new Date('2026-12-02T23:00:00.000Z');

type ImageWhere = {
  project?: unknown;
  isVideoContainer?: boolean;
  segmentationStatus?: { in: string[] };
  createdAt?: { gte: Date };
};

describe('getDashboardStats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.project.count.mockResolvedValue(361);
    // A distinct answer per query shape, so a swapped or missing filter shows
    // up as a wrong number rather than passing by coincidence.
    prismaMock.image.count.mockImplementation(
      async ({ where }: { where: ImageWhere }) => {
        if (where.segmentationStatus) return 700;
        if (where.createdAt) return 12;
        return 1000;
      }
    );
  });

  it('returns the four totals, each from its own query', async () => {
    await expect(getDashboardStats(USER, SINCE)).resolves.toEqual({
      projectCount: 361,
      imageCount: 1000,
      processedImageCount: 700,
      uploadedSinceCount: 12,
    });
    expect(prismaMock.project.count).toHaveBeenCalledTimes(1);
    expect(prismaMock.image.count).toHaveBeenCalledTimes(3);
  });

  it('counts the projects of the project list: owned and accepted shares', async () => {
    await getDashboardStats(USER, SINCE);
    expect(prismaMock.project.count).toHaveBeenCalledWith({
      where: {
        OR: [
          { userId: USER },
          { shares: { some: { sharedWithId: USER, status: 'accepted' } } },
        ],
      },
    });
  });

  it('counts gallery rows only, in those projects, never a video container', async () => {
    await getDashboardStats(USER, SINCE);
    const wheres = prismaMock.image.count.mock.calls.map(
      ([arg]: [{ where: ImageWhere }]) => arg.where
    );
    for (const where of wheres) {
      expect(where.isVideoContainer).toBe(false);
      expect(where.project).toEqual(
        prismaMock.project.count.mock.calls[0][0].where
      );
    }
  });

  it('counts both processed statuses the app writes', async () => {
    await getDashboardStats(USER, SINCE);
    const processed = prismaMock.image.count.mock.calls
      .map(([arg]: [{ where: ImageWhere }]) => arg.where)
      .find(w => w.segmentationStatus);
    expect(DASHBOARD_PROCESSED_STATUSES).toEqual(['completed', 'segmented']);
    expect(processed?.segmentationStatus).toEqual({
      in: ['completed', 'segmented'],
    });
    expect(processed?.createdAt).toBeUndefined();
  });

  it('counts uploads from the caller-supplied instant, not a server midnight', async () => {
    await getDashboardStats(USER, SINCE);
    const today = prismaMock.image.count.mock.calls
      .map(([arg]: [{ where: ImageWhere }]) => arg.where)
      .find(w => w.createdAt);
    expect(today?.createdAt).toEqual({ gte: SINCE });
    expect(today?.segmentationStatus).toBeUndefined();
  });

  // The invariant the shared helper exists for: the "Projects" tile and the
  // project grid beside it filter projects the same way.
  it('uses the same project filter as the project list', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: USER });
    prismaMock.project.findMany.mockResolvedValue([]);
    prismaMock.image.groupBy.mockResolvedValue([]);

    await getUserProjects(USER, {
      page: 1,
      limit: 10,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    } as Parameters<typeof getUserProjects>[1]);
    const listWhere = prismaMock.project.count.mock.calls[0][0].where;

    prismaMock.project.count.mockClear();
    await getDashboardStats(USER, SINCE);
    const statsWhere = prismaMock.project.count.mock.calls[0][0].where;

    expect(statsWhere).toEqual(listWhere);
  });
});
