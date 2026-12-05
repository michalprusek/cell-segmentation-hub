/**
 * A row the 5-minute stuck sweep re-queued while its first dispatch was still
 * running is not sent to the ML a second time.
 *
 * The cycle ends when the ML has answered, and the next one starts at once,
 * while the first batch still saves the answer and deletes its row. A frame
 * whose inference took over 5 minutes (75-150 Mpx frames take 5-10) has by
 * then been put back to 'queued' by `resetStuckItems(5)`, so the next cycle
 * found it first in line and sent it again: another 5-10 minutes on the only
 * inference slot, and a second result written over the first.
 *
 * Real `QueueWorker` and `QueueService` over an in-memory segmentation_queue
 * table, a `SegmentationService` whose ML request runs through the real
 * `runMlInference` and whose save the test holds open. Each image the ML was
 * sent is recorded.
 */
vi.mock('../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
  },
}));
vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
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
vi.mock('../../services/previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));

const h = vi.hoisted(() => ({
  /** Images the ML was sent, in order. */
  sent: [] as string[],
  /** The ML's answer to each request still at the ML. */
  atMl: [] as Array<(answer: unknown) => void>,
  /** Holds requestSegmentation's own save until the test opens it. */
  saveOpen: Promise.resolve() as Promise<void>,
}));

vi.mock('../../services/segmentationService', async () => {
  const { runMlInference } = await import('../../services/mlInferenceSlots');
  class MlRequestRejectedError extends Error {}
  class SegmentationService {
    async requestSegmentation(
      request: { imageId: string },
      options: { slot?: never } = {}
    ) {
      const answer = await runMlInference(
        () =>
          new Promise(resolve => {
            h.sent.push(request.imageId);
            h.atMl.push(resolve);
          }),
        { slot: options.slot, timeoutMs: 600_000 }
      );
      await h.saveOpen; // its own save, after the slot is back
      return answer;
    }
    async saveSegmentationResults() {}
  }
  return { SegmentationService, MlRequestRejectedError };
});
vi.mock('../../services/imageService', () => ({
  ImageService: class {
    async getImageById(id: string) {
      return { id, name: `${id}.png`, width: 100, height: 100 };
    }
    async updateSegmentationStatus() {}
  },
}));

import { QueueWorker } from '../queueWorker';
import { QueueService } from '../../services/queueService';
import { mlInferenceSlots } from '../../services/mlInferenceSlots';

type Row = Record<string, unknown> & {
  id: string;
  imageId: string;
  status: string;
  priority: number;
  createdAt: Date;
  startedAt: Date | null;
};

const rows = new Map<string, Row>();
/** Reads of 'queued' rows: each worker cycle makes at least one. */
let queuedReads = 0;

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
    return value === want;
  });
}

const inOrder = (list: Row[]) =>
  list.sort(
    (a, b) =>
      b.priority - a.priority || a.createdAt.getTime() - b.createdAt.getTime()
  );

const prisma = {
  segmentationQueue: {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      if (where.status === 'queued') {
        queuedReads += 1;
      }
      return (
        inOrder([...rows.values()].filter(r => matches(r, where)))[0] ?? null
      );
    },
    findMany: async ({
      where,
      take,
    }: {
      where: Record<string, unknown>;
      take?: number;
    }) => {
      const list = inOrder([...rows.values()].filter(r => matches(r, where)));
      return take ? list.slice(0, take) : list;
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
      return Object.assign(row, data);
    },
    delete: async ({ where }: { where: { id: string } }) => {
      if (!rows.delete(where.id)) {
        throw Object.assign(new Error('Record not found'), { code: 'P2025' });
      }
      return {};
    },
    count: async () => rows.size,
  },
  image: {
    updateMany: async () => ({ count: 1 }),
    findUnique: async () => null,
    findMany: async () => [],
  },
};

const polygon = {
  points: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
  ],
};

describe('a row the stuck sweep re-queued while it was still at the ML', () => {
  let worker: QueueWorker;
  let queue: QueueService;

  beforeEach(() => {
    rows.clear();
    h.sent.length = 0;
    h.atMl.length = 0;
    queuedReads = 0;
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
      createdAt: new Date(Date.now() - 60_000),
      channel: null,
      mergeChannels: [],
    });
    (QueueWorker as unknown as { instance: unknown }).instance = null;
    (QueueService as unknown as { instance: unknown }).instance = null;
    worker = new QueueWorker(prisma as never, 20);
    queue = QueueService.getInstance(
      prisma as never,
      null as never,
      null as never
    );
  });

  afterEach(async () => {
    worker.stop();
    h.atMl.forEach(answer => answer({ success: true, polygons: [] }));
    await vi.waitFor(() => expect(mlInferenceSlots.inUse).toBe(0));
  });

  it('is not sent again while its first dispatch still saves the answer', async () => {
    let openSave!: () => void;
    h.saveOpen = new Promise<void>(resolve => (openSave = resolve));

    worker.start();
    await vi.waitFor(() => expect(h.sent).toEqual(['imgR']));
    expect(rows.get('R')?.status).toBe('processing');

    // Six minutes later the ML is still on it, and the minute sweep runs.
    rows.get('R')!.startedAt = new Date(Date.now() - 6 * 60_000);
    expect(await queue.resetStuckItems(5)).toBe(1);
    expect(rows.get('R')?.status).toBe('queued');

    // The ML answers; the save is held open. The worker goes on cycling.
    h.atMl.shift()!({
      success: true,
      polygons: [polygon],
      image_size: { width: 100, height: 100 },
    });
    // Until the worker has looked at the queue a few times, or sent again.
    const readsAtAnswer = queuedReads;
    await vi.waitFor(
      () =>
        expect(queuedReads - readsAtAnswer >= 6 || h.sent.length > 1).toBe(
          true
        ),
      { timeout: 5000 }
    );
    expect(h.sent).toEqual(['imgR']);

    // The save ends and deletes the row; nothing is left to send.
    openSave();
    await vi.waitFor(() => expect(rows.has('R')).toBe(false));
    const readsAfterSave = queuedReads;
    await vi.waitFor(
      () =>
        expect(queuedReads - readsAfterSave >= 4 || h.sent.length > 1).toBe(
          true
        ),
      { timeout: 5000 }
    );
    expect(h.sent).toEqual(['imgR']);
  });
});
