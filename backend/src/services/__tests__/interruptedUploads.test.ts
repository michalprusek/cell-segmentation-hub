import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as path from 'path';

const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  updateMany: vi.fn(),
}));
const rm = vi.hoisted(() => vi.fn());
vi.mock('fs/promises', () => ({ default: { rm }, rm }));
vi.mock('../../db/prismaClient', () => ({ prisma: { image: db } }));
vi.mock('../../utils/config', () => ({ config: { UPLOAD_DIR: '/uploads' } }));
vi.mock('../../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '../../utils/logger';
import { endInterruptedUploads } from '../interruptedUploads';

const dirOf = (project: string, id: string) =>
  path.join('/uploads', 'projects', project, 'images', id);

beforeEach(() => {
  vi.clearAllMocks();
  rm.mockReset().mockResolvedValue(undefined);
  db.deleteMany.mockResolvedValue({ count: 0 });
  db.updateMany.mockResolvedValue({ count: 0 });
});

describe('endInterruptedUploads', () => {
  it('touches nothing when no upload is pending', async () => {
    db.findMany.mockResolvedValue([]);
    expect(await endInterruptedUploads()).toBe(0);
    expect(db.deleteMany).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(rm).not.toHaveBeenCalled();
  });

  it('ends each pending container as a failed upload: no frames, no files', async () => {
    db.findMany.mockResolvedValue([
      { id: 'v1', projectId: 'p1', name: 'a.nd2' },
      { id: 'v2', projectId: 'p2', name: 'b.nd2' },
    ]);
    expect(await endInterruptedUploads()).toBe(2);

    // Only pending VIDEO containers: a still image has no such state.
    expect(db.findMany.mock.calls[0][0].where).toEqual({
      isVideoContainer: true,
      segmentationStatus: 'pending_extraction',
    });
    expect(db.deleteMany).toHaveBeenCalledWith({
      where: { parentVideoId: { in: ['v1', 'v2'] } },
    });
    expect(db.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['v1', 'v2'] },
        segmentationStatus: 'pending_extraction',
      },
      data: { segmentationStatus: 'extraction_failed' },
    });
    // The frames' rows first: a crash in between leaves the containers pending.
    expect(db.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      db.updateMany.mock.invocationCallOrder[0]
    );
    expect(rm.mock.calls.map(c => c[0])).toEqual([
      dirOf('p1', 'v1'),
      dirOf('p2', 'v2'),
    ]);
  });

  it('a directory that cannot be removed is logged, and the upload has ended', async () => {
    db.findMany.mockResolvedValue([{ id: 'v1', projectId: 'p1', name: 'a' }]);
    rm.mockRejectedValue(new Error('EACCES'));
    expect(await endInterruptedUploads()).toBe(1);
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledTimes(1));
    expect(db.updateMany).toHaveBeenCalledTimes(1);
  });
});
