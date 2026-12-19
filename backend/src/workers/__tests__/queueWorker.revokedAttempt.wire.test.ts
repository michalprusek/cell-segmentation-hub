/**
 * An attempt whose ML slot the watchdog revoked writes nothing when it wakes.
 *
 * The interleaving (CodeRabbit on #681): attempt A claims row R and stalls
 * before its ML request (here: reading the image). Ten minutes on, the
 * watchdog releases A's slot and puts R back to 'queued'; attempt B claims R
 * and sends it. Then A wakes up. `runMlInference` refuses A's released slot,
 * and before the fix A then marked the image 'failed' (requestSegmentation's
 * catch) and settled R as if it were still A's: B's 'processing' row went
 * back to 'queued' with A's retry count, while B was still at the ML.
 *
 * Real `QueueWorker`, `QueueService` and `SegmentationService` over an
 * in-memory segmentation_queue table, an ML service on a real socket that
 * answers when the test says, and an `ImageService` that records every
 * status write and holds the first image read. Only `Date` is faked, so that
 * the test can jump it 11 minutes; the worker's ticks, axios and the sockets
 * run on real timers.
 */
import http from 'http';
import type { AddressInfo } from 'net';

// src/test/setup.ts mocks axios for every file; this one needs the real one.
vi.unmock('axios');

const h = vi.hoisted(() => ({
  url: '',
  /** Image reads (`getImageById`), in order. */
  imageReads: 0,
  /** Released by the test: the first image read waits for it. */
  firstRead: Promise.resolve() as Promise<void>,
  /** Which `getImageById` call stalls on `firstRead`: 1 is the queue's own
   *  read, 2 is the one inside `requestSegmentation`. */
  stallOnRead: 1,
  /** Every `updateSegmentationStatus(imageId, status)`, in order. */
  statusWrites: [] as Array<[string, string]>,
}));

vi.mock('../../utils/config', () => ({
  config: {
    get SEGMENTATION_SERVICE_URL() {
      return h.url;
    },
    NODE_ENV: 'test',
    STORAGE_TYPE: 'local',
  },
}));
vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../storage/index', () => ({
  getStorageProvider: () => ({
    getBuffer: async () => Buffer.alloc(1000, 7),
  }),
}));
vi.mock('../../services/previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));
vi.mock('../../services/tracking/trackerService', () => ({
  scheduleTrackingForContainer: vi.fn(),
}));
vi.mock('../../services/tracking/temporalVote', () => ({
  noteFreshFrame: vi.fn(),
}));
vi.mock('../../services/staticChannelProjectionService', () => ({
  projectStaticChannelResult: vi.fn(),
}));
vi.mock('../../services/imageService', () => ({
  ImageService: class {
    async getImageById(id: string) {
      h.imageReads += 1;
      if (h.imageReads === h.stallOnRead) {
        await h.firstRead;
      }
      return {
        id,
        name: `${id}.png`,
        originalPath: `${id}.png`,
        mimeType: 'image/png',
        width: 100,
        height: 100,
        projectId: 'p',
        parentVideoId: null,
      };
    }
    async updateSegmentationStatus(id: string, status: string) {
      h.statusWrites.push([id, status]);
    }
  },
}));

import { QueueWorker } from '../queueWorker';
import { QueueService } from '../../services/queueService';
import { mlInferenceSlots } from '../../services/mlInferenceSlots';

const MINUTE = 60_000;

type Row = Record<string, unknown> & {
  id: string;
  imageId: string;
  status: string;
  priority: number;
  retryCount: number;
  createdAt: Date;
  startedAt: Date | null;
};

const rows = new Map<string, Row>();
/** Every `image.updateMany` the queue made (its 'processing' at a claim, or
 *  a correction of an image left on 'processing'). */
const imageUpdates: unknown[] = [];

const same = (value: unknown, want: unknown): boolean =>
  want instanceof Date
    ? value instanceof Date && value.getTime() === want.getTime()
    : value === want;

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (want === undefined) {
      return true;
    }
    if (key === 'OR') {
      return (want as Array<Record<string, unknown>>).some(w =>
        matches(row, w)
      );
    }
    const value = row[key];
    if (want === null) {
      return value === null;
    }
    if (typeof want === 'object' && !(want instanceof Date)) {
      const w = want as { in?: unknown[]; notIn?: unknown[]; lt?: Date };
      return (
        (!w.in || w.in.includes(value)) &&
        (!w.notIn || !w.notIn.includes(value)) &&
        (!w.lt || (value instanceof Date && value < w.lt))
      );
    }
    return same(value, want);
  });
}

const inOrder = (list: Row[]) =>
  list.sort(
    (a, b) =>
      b.priority - a.priority || a.createdAt.getTime() - b.createdAt.getTime()
  );

// Rows go out as copies, as Prisma returns fresh objects.
const prisma = {
  segmentationQueue: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      const row = inOrder([...rows.values()].filter(r => matches(r, where)))[0];
      return row ? { ...row } : null;
    },
    findMany: async ({
      where,
      take,
    }: {
      where: Record<string, unknown>;
      take?: number;
    }) => {
      const list = inOrder([...rows.values()].filter(r => matches(r, where)));
      return (take ? list.slice(0, take) : list).map(r => ({ ...r }));
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => {
      let count = 0;
      for (const row of rows.values()) {
        if (matches(row, where)) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return { count };
    },
    update: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => {
      const row = rows.get(where.id);
      if (!row) {
        throw Object.assign(new Error('Record not found'), { code: 'P2025' });
      }
      return { ...Object.assign(row, data) };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      if (!rows.delete(where.id)) {
        throw Object.assign(new Error('Record not found'), { code: 'P2025' });
      }
      return {};
    },
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      let count = 0;
      for (const row of [...rows.values()]) {
        if (matches(row, where)) {
          rows.delete(row.id);
          count += 1;
        }
      }
      return { count };
    },
    count: async () => rows.size,
  },
  image: {
    updateMany: async (arg: unknown) => {
      imageUpdates.push(arg);
      return { count: 1 };
    },
    findUnique: async () => null,
    findMany: async () => [],
  },
  project: {
    findUnique: async () => ({ type: 'spheroid', pixelSizeUm: null }),
  },
};

/** The ML: holds every /segment until the test answers it. */
const ml = {
  server: null as http.Server | null,
  waiting: [] as http.ServerResponse[],
  answer(status: number, body: unknown) {
    const res = this.waiting.shift()!;
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  },
};
let segmentRequests = 0;

function startMl(): Promise<void> {
  ml.server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url === '/api/v1/segment') {
        segmentRequests += 1;
        ml.waiting.push(res);
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ inference_busy: false }));
    });
  });
  return new Promise(resolve =>
    ml.server!.listen(0, '127.0.0.1', () => {
      h.url = `http://127.0.0.1:${(ml.server!.address() as AddressInfo).port}`;
      resolve();
    })
  );
}

describe('an attempt whose ML slot the watchdog revoked', () => {
  const T0 = Date.parse('2026-12-05T10:00:00.000Z');
  let worker: QueueWorker;
  let releaseFirstRead!: () => void;
  let rejectFirstRead!: (error: Error) => void;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    rows.clear();
    imageUpdates.length = 0;
    h.imageReads = 0;
    h.stallOnRead = 1;
    h.statusWrites.length = 0;
    h.firstRead = new Promise<void>((resolve, reject) => {
      releaseFirstRead = resolve;
      rejectFirstRead = reject;
    });
    segmentRequests = 0;
    rows.set('R', {
      id: 'R',
      imageId: 'imgR',
      projectId: 'p',
      userId: 'u1',
      model: 'hrnet',
      threshold: 0.5,
      priority: 0,
      status: 'queued',
      detectHoles: false,
      retryCount: 0,
      error: null,
      startedAt: null,
      completedAt: null,
      createdAt: new Date(T0 - MINUTE),
      channel: null,
      mergeChannels: [],
    });
    await startMl();
    (QueueWorker as unknown as { instance: unknown }).instance = null;
    (QueueService as unknown as { instance: unknown }).instance = null;
    worker = new QueueWorker(prisma as never, 20);
  });

  afterEach(async () => {
    releaseFirstRead();
    worker.stop();
    await vi.waitFor(() => {
      while (ml.waiting.length > 0) {
        ml.answer(500, { detail: 'test over' });
      }
      expect(mlInferenceSlots.inUse).toBe(0);
    });
    ml.server?.closeAllConnections();
    await new Promise(resolve => ml.server?.close(resolve));
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('leaves the row and the image of the attempt that claimed them after it', async () => {
    const dispatches = vi.spyOn(
      QueueService.prototype,
      'processMultipleBatches'
    );
    worker.start();

    // A claims R and stalls reading its image, before any ML request.
    await vi.waitFor(() => expect(h.imageReads).toBe(1));
    const claimedByA = { ...rows.get('R')! };
    expect(claimedByA).toMatchObject({ status: 'processing', retryCount: 0 });

    // Eleven minutes on, the watchdog takes A over and puts R back; B claims
    // R and sends it.
    vi.setSystemTime(T0 + 11 * MINUTE);
    await vi.waitFor(() => expect(segmentRequests).toBe(1), {
      timeout: 5000,
    });
    const claimedByB = { ...rows.get('R')! };
    expect(claimedByB).toMatchObject({ status: 'processing', retryCount: 1 });
    expect(claimedByB.startedAt!.getTime()).toBeGreaterThanOrEqual(
      T0 + 11 * MINUTE
    );
    const statusWritesBeforeA = h.statusWrites.length;
    const imageUpdatesBeforeA = imageUpdates.length;

    // A wakes up, and its dispatch runs to its end.
    releaseFirstRead();
    expect(dispatches).toHaveBeenCalledTimes(2);
    await dispatches.mock.results[0]!.value;

    // Nothing of A's: R is still B's claim, and the image was not written
    // ('failed', 'queued' or 'processing') by an attempt that no longer
    // owns it. A sent nothing to the ML either.
    expect(rows.get('R')).toEqual(claimedByB);
    expect(h.statusWrites.slice(statusWritesBeforeA)).toEqual([]);
    expect(imageUpdates.slice(imageUpdatesBeforeA)).toEqual([]);
    expect(segmentRequests).toBe(1);

    // B still owns R: an ordinary failure of B is retried as always.
    worker.stop();
    ml.answer(500, { detail: { error: 'Inference failed', message: 'OOM' } });
    await vi.waitFor(() => expect(rows.get('R')?.status).toBe('queued'));
    expect(rows.get('R')).toMatchObject({ retryCount: 2, startedAt: null });
    expect(h.statusWrites.slice(statusWritesBeforeA)).toEqual([
      ['imgR', 'failed'], // requestSegmentation's own catch
      ['imgR', 'queued'], // the queue's retry
    ]);
  }, 20_000);
  it('writes nothing when the stuck read of a revoked attempt fails instead of answering', async () => {
    // A stalls in requestSegmentation's OWN image read (the queue's read has
    // answered), so the late rejection reaches requestSegmentation's catch,
    // not the queue's.
    h.stallOnRead = 2;
    const dispatches = vi.spyOn(
      QueueService.prototype,
      'processMultipleBatches'
    );
    worker.start();

    await vi.waitFor(() => expect(h.imageReads).toBe(2));
    vi.setSystemTime(T0 + 11 * MINUTE);
    await vi.waitFor(() => expect(segmentRequests).toBe(1), {
      timeout: 5000,
    });
    const claimedByB = { ...rows.get('R')! };
    expect(claimedByB).toMatchObject({ status: 'processing', retryCount: 1 });
    const statusWritesBeforeA = h.statusWrites.length;
    const imageUpdatesBeforeA = imageUpdates.length;

    // A's stuck image read now REJECTS (an ordinary error, not
    // PermitRevokedError): A must still write nothing, because its slot was
    // taken before it reached the ML.
    rejectFirstRead(new Error('connection to the database lost'));
    expect(dispatches).toHaveBeenCalledTimes(2);
    await dispatches.mock.results[0]!.value;

    expect(rows.get('R')).toEqual(claimedByB);
    expect(h.statusWrites.slice(statusWritesBeforeA)).toEqual([]);
    expect(imageUpdates.slice(imageUpdatesBeforeA)).toEqual([]);
    expect(segmentRequests).toBe(1);
  }, 20_000);
});
