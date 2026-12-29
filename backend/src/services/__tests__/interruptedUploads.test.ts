import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as path from 'path';

const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  updateMany: vi.fn(),
}));
const rm = vi.hoisted(() => vi.fn());
vi.mock('fs/promises', () => ({ default: { rm }, rm }));
// One client for both: what matters is that both writes go through the callback.
const transaction = vi.hoisted(() => vi.fn());
vi.mock('../../db/prismaClient', () => ({
  prisma: { image: { findMany: db.findMany }, $transaction: transaction },
}));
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
  db.updateMany.mockResolvedValue({ count: 1 });
  transaction.mockImplementation(
    (run: (tx: { image: typeof db }) => Promise<unknown>) => run({ image: db })
  );
});

/** What the two reads find: the pending uploads, then the failed ones. */
const rows = (pending: unknown[], failed: unknown[] = pending) =>
  db.findMany.mockResolvedValueOnce(pending).mockResolvedValueOnce(failed);

describe('endInterruptedUploads', () => {
  it('touches nothing when no upload is pending or failed', async () => {
    rows([], []);
    expect(await endInterruptedUploads()).toBe(0);
    expect(db.deleteMany).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(rm).not.toHaveBeenCalled();
  });

  it('ends each pending container as a failed upload: no frames, no files', async () => {
    rows([
      { id: 'v1', projectId: 'p1', name: 'a.nd2' },
      { id: 'v2', projectId: 'p2', name: 'b.nd2' },
    ]);
    expect(await endInterruptedUploads()).toBe(2);

    // Only pending VIDEO containers: a still image has no such state.
    expect(db.findMany.mock.calls[0][0].where).toEqual({
      isVideoContainer: true,
      segmentationStatus: 'pending_extraction',
    });
    expect(db.updateMany.mock.calls.map(c => c[0])).toEqual(
      ['v1', 'v2'].map(id => ({
        where: { id, segmentationStatus: 'pending_extraction' },
        data: { segmentationStatus: 'extraction_failed' },
      }))
    );
    expect(db.deleteMany.mock.calls.map(c => c[0])).toEqual([
      { where: { parentVideoId: 'v1' } },
      { where: { parentVideoId: 'v2' } },
    ]);
    expect(rm.mock.calls.map(c => c[0])).toEqual([
      dirOf('p1', 'v1'),
      dirOf('p2', 'v2'),
    ]);
  });

  it('leaves an upload alone that finished after the list was read', async () => {
    const v2 = { id: 'v2', projectId: 'p2', name: 'b.nd2' };
    rows([{ id: 'done', projectId: 'p1', name: 'a.nd2' }, v2], [v2]);
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await endInterruptedUploads()).toBe(1);
    expect(db.deleteMany.mock.calls.map(c => c[0])).toEqual([
      { where: { parentVideoId: 'v2' } },
    ]);
    expect(rm.mock.calls.map(c => c[0])).toEqual([dirOf('p2', 'v2')]);
  });

  it('removes what an earlier start could not, of failed uploads only', async () => {
    rows([], [{ id: 'old', projectId: 'p1' }]);
    expect(await endInterruptedUploads()).toBe(0);
    expect(db.findMany.mock.calls[1][0].where).toEqual({
      isVideoContainer: true,
      segmentationStatus: 'extraction_failed',
    });
    expect(rm.mock.calls.map(c => c[0])).toEqual([dirOf('p1', 'old')]);
    expect(db.deleteMany).not.toHaveBeenCalled();
  });

  it('a directory that cannot be removed is logged, and the upload has ended', async () => {
    rows([{ id: 'v1', projectId: 'p1', name: 'a' }]);
    rm.mockRejectedValue(new Error('EACCES'));
    expect(await endInterruptedUploads()).toBe(1);
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledTimes(1));
    expect(db.updateMany).toHaveBeenCalledTimes(1);
  });
});
