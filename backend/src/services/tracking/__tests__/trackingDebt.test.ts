/**
 * What a video container still owes the tracker (trackingDebt.ts), against an
 * in-memory `video_tracking` table: the states a row moves through, the
 * compare-and-set that keeps a debt a later frame renewed, and what the
 * project's pages are told.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Prisma } from '@prisma/client';

interface Row {
  containerId: string;
  state: string;
  requestedAt: Date;
  updatedAt: Date;
}

const { rows, containers, videoTracking, emitToProject, getInstance, loggerError } =
  vi.hoisted(() => {
    const rows = new Map<string, Row>();
    const containers = new Map<string, { projectId: string; name: string }>();
    type Where = {
      containerId?: string | { in: string[] };
      state?: string | { not?: string; in?: string[] };
      requestedAt?: Date;
      container?: { projectId: string };
    };
    const matches = (row: Row, where: Where = {}): boolean => {
      const { containerId, state, requestedAt, container } = where;
      if (typeof containerId === 'string' && row.containerId !== containerId) {
        return false;
      }
      if (
        containerId &&
        typeof containerId === 'object' &&
        !containerId.in.includes(row.containerId)
      ) {
        return false;
      }
      if (typeof state === 'string' && row.state !== state) return false;
      if (state && typeof state === 'object') {
        if (state.not !== undefined && row.state === state.not) return false;
        if (state.in && !state.in.includes(row.state)) return false;
      }
      if (requestedAt && row.requestedAt.getTime() !== requestedAt.getTime()) {
        return false;
      }
      if (
        container &&
        containers.get(row.containerId)?.projectId !== container.projectId
      ) {
        return false;
      }
      return true;
    };
    const videoTracking = {
      updateMany: vi.fn(
        async ({ where, data }: { where: Where; data: Partial<Row> }) => {
          let count = 0;
          for (const row of rows.values()) {
            if (matches(row, where)) {
              Object.assign(row, data, { updatedAt: new Date() });
              count++;
            }
          }
          return { count };
        }
      ),
      create: vi.fn(async ({ data }: { data: Omit<Row, 'updatedAt'> }) => {
        if (rows.has(data.containerId)) {
          // Called long after the imports resolved.
          throw new Prisma.PrismaClientKnownRequestError(
            'Unique constraint failed on the fields: (`containerId`)',
            { code: 'P2002', clientVersion: 'test' }
          );
        }
        const row = { ...data, updatedAt: new Date() };
        rows.set(data.containerId, row);
        return row;
      }),
      findUnique: vi.fn(
        async ({ where }: { where: { containerId: string } }) =>
          rows.get(where.containerId) ?? null
      ),
      deleteMany: vi.fn(async ({ where }: { where: Where }) => {
        let count = 0;
        for (const [id, row] of [...rows]) {
          if (matches(row, where)) {
            rows.delete(id);
            count++;
          }
        }
        return { count };
      }),
      findMany: vi.fn(async ({ where }: { where: Where }) =>
        [...rows.values()]
          .filter(row => matches(row, where))
          .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime())
          .map(row => ({
            ...row,
            container: { name: containers.get(row.containerId)?.name ?? '' },
          }))
      ),
    };
    const emitToProject = vi.fn();
    return {
      rows,
      containers,
      videoTracking,
      emitToProject,
      getInstance: vi.fn(() => ({ emitToProject })),
      loggerError: vi.fn(),
    };
  });

vi.mock('../../../db/prismaClient', () => ({
  prisma: {
    videoTracking,
    image: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        containers.get(where.id) ?? null
      ),
    },
  },
}));
vi.mock('../../websocketService', () => ({
  WebSocketService: { getInstance },
}));
vi.mock('../../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: loggerError },
}));

import {
  beginTrackingPass,
  dropTrackingDebt,
  markTrackingOwed,
  readTrackingDebts,
  readUnsettledTracking,
  setTrackingState,
  settleTracking,
  tracksVideosOf,
} from '../trackingDebt';
import { onTrackingStateChange } from '../trackingEvents';

const T1 = new Date('2026-12-19T08:00:00.000Z');
const T2 = new Date('2026-12-19T08:00:05.000Z');
const T3 = new Date('2026-12-19T08:00:09.000Z');

/** The states the project was told, in order. */
const announced = () =>
  emitToProject.mock.calls.map(([projectId, event, payload]) => [
    projectId,
    event,
    payload.containerId,
    payload.state,
  ]);

describe('trackingDebt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rows.clear();
    containers.clear();
    containers.set('vid', { projectId: 'proj', name: 'film.tif' });
    containers.set('vid-2', { projectId: 'proj', name: 'second.tif' });
    containers.set('vid-other', { projectId: 'other', name: 'elsewhere.tif' });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T1);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks the videos of microtubule and filopodia projects only', () => {
    expect(tracksVideosOf('microtubules')).toBe(true);
    expect(tracksVideosOf('filopodia')).toBe(true);
    for (const other of ['spheroid', 'wound', 'sperm', 'neurite', null, undefined]) {
      expect(tracksVideosOf(other)).toBe(false);
    }
  });

  it('the first frame creates the debt and tells the project; later frames only move it', async () => {
    await markTrackingOwed('vid');
    vi.setSystemTime(T2);
    await markTrackingOwed('vid');

    expect(rows.get('vid')).toMatchObject({ state: 'pending', requestedAt: T2 });
    // One event for a 76-frame batch, not 76.
    expect(announced()).toEqual([['proj', 'videoTrackingState', 'vid', 'pending']]);
    expect(emitToProject.mock.calls[0][2]).toMatchObject({
      projectId: 'proj',
      name: 'film.tif',
    });
  });

  it('a frame segmented after a failure owes a pass again, and says so', async () => {
    rows.set('vid', { containerId: 'vid', state: 'failed', requestedAt: T1, updatedAt: T1 });
    vi.setSystemTime(T2);

    await markTrackingOwed('vid');

    expect(rows.get('vid')).toMatchObject({ state: 'pending', requestedAt: T2 });
    expect(announced()).toEqual([['proj', 'videoTrackingState', 'vid', 'pending']]);
  });

  it('two frames that create it at the same moment both count', async () => {
    // The other frame's create lands between our look and our create.
    videoTracking.create.mockImplementationOnce(async () => {
      rows.set('vid', { containerId: 'vid', state: 'pending', requestedAt: T1, updatedAt: T1 });
      throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      });
    });
    vi.setSystemTime(T2);

    await expect(markTrackingOwed('vid')).resolves.toBeUndefined();

    expect(rows.get('vid')).toMatchObject({ state: 'pending', requestedAt: T2 });
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('a database that refuses the write is logged, never thrown at the segmenting', async () => {
    videoTracking.updateMany.mockRejectedValueOnce(new Error('db restarting'));

    await expect(markTrackingOwed('vid')).resolves.toBeUndefined();

    expect(loggerError).toHaveBeenCalledTimes(1);
  });

  it('a pass marks it running and learns what it covers', async () => {
    await markTrackingOwed('vid');
    emitToProject.mockClear();

    await expect(beginTrackingPass('vid')).resolves.toEqual(T1);

    expect(rows.get('vid')?.state).toBe('running');
    expect(announced()).toEqual([['proj', 'videoTrackingState', 'vid', 'running']]);
  });

  it('every change is told in this process too, for an export waiting on it', async () => {
    const heard: Array<[string, string]> = [];
    const stop = onTrackingStateChange((containerId, state) => {
      heard.push([containerId, state]);
    });
    try {
      await markTrackingOwed('vid');
      const coveredAt = await beginTrackingPass('vid');
      await settleTracking('vid', coveredAt as Date);
    } finally {
      stop();
    }

    expect(heard).toEqual([
      ['vid', 'pending'],
      ['vid', 'running'],
      ['vid', 'done'],
    ]);
  });

  it('a pass on a video that owes nothing writes nothing', async () => {
    await expect(beginTrackingPass('vid')).resolves.toBeNull();
    expect(rows.size).toBe(0);
    expect(emitToProject).not.toHaveBeenCalled();
  });

  it('a pass that converged on what it read settles the debt, and says done', async () => {
    await markTrackingOwed('vid');
    const covered = await beginTrackingPass('vid');
    emitToProject.mockClear();

    await expect(settleTracking('vid', covered!)).resolves.toBe(true);

    expect(rows.has('vid')).toBe(false);
    expect(announced()).toEqual([['proj', 'videoTrackingState', 'vid', 'done']]);
  });

  it('a frame segmented during the pass keeps the debt: back to pending, and the tracker runs again', async () => {
    await markTrackingOwed('vid');
    const covered = await beginTrackingPass('vid');
    vi.setSystemTime(T3);
    await markTrackingOwed('vid'); // a frame the pass did not read
    emitToProject.mockClear();

    await expect(settleTracking('vid', covered!)).resolves.toBe(false);

    expect(rows.get('vid')).toMatchObject({ state: 'pending', requestedAt: T3 });
    expect(announced()).toEqual([['proj', 'videoTrackingState', 'vid', 'pending']]);
  });

  it('a debt deleted meanwhile (its video deleted) is settled', async () => {
    await expect(settleTracking('vid', T1)).resolves.toBe(true);
    expect(emitToProject).not.toHaveBeenCalled();
  });

  it('a state it already has is not announced again', async () => {
    await markTrackingOwed('vid');
    emitToProject.mockClear();

    await setTrackingState('vid', 'pending');
    await setTrackingState('vid', 'failed');
    await setTrackingState('vid', 'failed');

    expect(announced()).toEqual([['proj', 'videoTrackingState', 'vid', 'failed']]);
  });

  it('a video whose frames are gone drops its debt', async () => {
    await markTrackingOwed('vid');
    emitToProject.mockClear();

    await dropTrackingDebt('vid');
    await dropTrackingDebt('vid');

    expect(rows.size).toBe(0);
    expect(announced()).toEqual([['proj', 'videoTrackingState', 'vid', 'done']]);
  });

  it('with no socket server the state is still written', async () => {
    getInstance.mockImplementationOnce(() => {
      throw new Error('WebSocketService not initialized');
    });

    await markTrackingOwed('vid');

    expect(rows.get('vid')?.state).toBe('pending');
    expect(loggerError).not.toHaveBeenCalled();
  });

  it("reads a project's debts with their names, all or those asked for", async () => {
    await markTrackingOwed('vid');
    vi.setSystemTime(T2);
    await markTrackingOwed('vid-2');
    await markTrackingOwed('vid-other');
    await setTrackingState('vid-2', 'failed');

    expect(
      (await readTrackingDebts('proj')).map(d => [d.containerId, d.name, d.state])
    ).toEqual([
      ['vid', 'film.tif', 'pending'],
      ['vid-2', 'second.tif', 'failed'],
    ]);
    expect((await readTrackingDebts('proj', ['vid-2'])).map(d => d.containerId)).toEqual([
      'vid-2',
    ]);
    expect(await readTrackingDebts('proj', [])).toEqual([]);
  });

  it('a backend start resumes what is pending or running, not what failed', async () => {
    await markTrackingOwed('vid');
    await markTrackingOwed('vid-2');
    await markTrackingOwed('vid-other');
    await beginTrackingPass('vid-2');
    await setTrackingState('vid-other', 'failed');

    expect((await readUnsettledTracking()).sort()).toEqual(['vid', 'vid-2']);
  });
});
