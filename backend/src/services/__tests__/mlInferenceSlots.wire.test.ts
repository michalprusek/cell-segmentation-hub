/**
 * The ML slot against a real socket.
 *
 * The server below behaves like the ML service where it matters: it holds
 * every request it was sent until it has computed it, and it computes a
 * request whose client has left (uvicorn on h11 never cancels one). Here
 * "computed" is the test's word: each request waits at the server until the
 * test answers it, so nothing below depends on how long anything takes.
 *
 * Three different callers — two `SegmentationService` instances (the queue
 * worker's and the editor's) and the public API client — must reach the
 * server one at a time, in the order they asked. Without the slot (the
 * 2026-12-04 dispatch) the second and third arrive while the first is still
 * held, and wait inside the ML with their timers running.
 *
 * A request whose client timed out keeps the slot until the ML reports that
 * it has finished the abandoned work (GET /api/v1/status `inference_busy`).
 *
 * The last part sends a queue item through the real `QueueService` and
 * `SegmentationService` to the same server answering the way the ML does for
 * a file it cannot decode, and for a crash: the first must fail at once with
 * the ML's words, the second must be retried.
 */
import http from 'http';
import type { AddressInfo } from 'net';

// A request is answered by the test, not by a clock; the timeout only has to
// be one that nothing reaches, except where a test shortens it on purpose.
const NEVER_MS = 60_000;

// src/test/setup.ts mocks axios for every file; this one needs the real
// client, follow-redirects and its timer.
vi.unmock('axios');

const h = vi.hoisted(() => ({ url: '', timeoutMs: 60_000 }));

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
    getBuffer: async () => Buffer.from('image bytes'),
  }),
}));
vi.mock('../previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));
// QueueService's neighbours that would reach a database or the tracker.
vi.mock('../tracking/trackerService', () => ({
  scheduleTrackingForContainer: vi.fn(),
}));
vi.mock('../tracking/temporalVote', () => ({ noteFreshFrame: vi.fn() }));
vi.mock('../staticChannelProjectionService', () => ({
  projectStaticChannelResult: vi.fn(),
}));
vi.mock('../../constants/imageLimits', async importOriginal => ({
  ...(await importOriginal<typeof import('../../constants/imageLimits')>()),
  segmentationTimeoutMs: () => h.timeoutMs,
}));

import { SegmentationService } from '../segmentationService';
import { QueueService } from '../queueService';
import { segmentWithMl } from '../../api/v1/mlClient';
import { mlInferenceSlots } from '../mlInferenceSlots';

const mlAnswer = {
  success: true,
  polygons: [
    {
      id: 'p1',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
      type: 'external',
    },
  ],
  model_used: 'hrnet',
  threshold_used: 0.5,
  processing_time: 1.5,
  image_size: { width: 100, height: 100 },
};

/** What the fake ML answers next: status and JSON body. */
const answer = { status: 200, body: mlAnswer as unknown };

type FakeMl = {
  server: http.Server;
  /** File names of the requests, in the order they reached the server. */
  arrived: string[];
  /** Requests whose client closed the connection before the answer. */
  abandoned: string[];
  /** Requests at the server not computed yet, now and at most. */
  held: number;
  peakHeld: number;
  /** `false`: answer at once. `true`: hold every request for `computeNext`. */
  hold: boolean;
  /** Compute the oldest held request (answering it if its client is there). */
  computeNext: () => void;
  /** What GET /api/v1/status reports as `inference_busy`, and its reads. */
  busy: boolean;
  statusReads: number;
};

function startFakeMl(): Promise<FakeMl> {
  const pending: Array<() => void> = [];
  const ml = {
    arrived: [] as string[],
    abandoned: [] as string[],
    held: 0,
    peakHeld: 0,
    hold: false,
    busy: false,
    statusReads: 0,
    computeNext: () => pending.shift()?.(),
  } as Omit<FakeMl, 'server'>;
  const server = http.createServer((req, res) => {
    if (req.url === '/api/v1/status') {
      ml.statusReads += 1;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ inference_busy: ml.busy }));
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const name =
        /filename="([^"]+)"/.exec(
          Buffer.concat(chunks).toString('latin1')
        )?.[1] ?? '?';
      ml.arrived.push(name);
      ml.held += 1;
      ml.peakHeld = Math.max(ml.peakHeld, ml.held);
      res.on('close', () => {
        if (!res.writableEnded) {
          ml.abandoned.push(name);
        }
      });
      const compute = () => {
        ml.held -= 1;
        if (!res.destroyed) {
          res.statusCode = answer.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(answer.body));
        }
      };
      if (ml.hold) {
        pending.push(compute);
      } else {
        compute();
      }
    });
  });
  return new Promise(resolve =>
    server.listen(0, '127.0.0.1', () =>
      resolve(Object.assign(ml, { server }) as FakeMl)
    )
  );
}

function makePrisma() {
  return {
    project: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ type: 'spheroid', pixelSizeUm: null }),
    },
    segmentation: { upsert: vi.fn().mockResolvedValue({ id: 'seg-1' }) },
    image: {
      findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    segmentationQueue: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
  };
}

function makeImageService() {
  return {
    getImageById: vi.fn(async (id: string) => ({
      id,
      name: `${id}.png`,
      originalPath: `${id}.png`,
      mimeType: 'image/png',
      width: 100,
      height: 100,
      projectId: 'project-1',
    })),
    updateSegmentationStatus: vi.fn().mockResolvedValue(undefined),
  };
}

function makeService(): SegmentationService {
  return new SegmentationService(
    makePrisma() as never,
    makeImageService() as never
  );
}

describe('ML slot, end to end over a socket', () => {
  let ml: FakeMl;

  beforeAll(async () => {
    ml = await startFakeMl();
    h.url = `http://127.0.0.1:${(ml.server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise(resolve => ml.server.close(resolve));
  });

  afterEach(() => {
    answer.status = 200;
    answer.body = mlAnswer;
    ml.hold = false;
    ml.busy = false;
    h.timeoutMs = NEVER_MS;
    expect(mlInferenceSlots.inUse).toBe(0);
  });

  it('lets three callers reach the ML one at a time, in the order they asked', async () => {
    ml.hold = true;
    ml.arrived.length = 0;
    ml.peakHeld = 0;
    const queueWorker = makeService();
    const editor = makeService();

    // Each caller starts once the one before it is at the ML or in line, so
    // the order they asked in is known.
    const calls: Array<Promise<unknown>> = [];
    calls.push(
      queueWorker.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        userId: 'user-1',
      })
    );
    await vi.waitFor(() => expect(ml.arrived).toEqual(['img-1.png']));
    calls.push(
      editor.requestSegmentation({
        imageId: 'img-2',
        model: 'hrnet',
        userId: 'user-1',
      })
    );
    await vi.waitFor(() => expect(mlInferenceSlots.waiting).toBe(1));
    calls.push(
      segmentWithMl({
        image: Buffer.from('image bytes'),
        filename: 'upload.png',
        model: 'hrnet',
        page: 0,
        maxPixels: 10_000,
        timeoutMs: NEVER_MS,
      })
    );
    await vi.waitFor(() => expect(mlInferenceSlots.waiting).toBe(2));
    expect(ml.arrived).toEqual(['img-1.png']);

    ml.computeNext();
    await vi.waitFor(() =>
      expect(ml.arrived).toEqual(['img-1.png', 'img-2.png'])
    );
    ml.computeNext();
    await vi.waitFor(() =>
      expect(ml.arrived).toEqual(['img-1.png', 'img-2.png', 'upload.png'])
    );
    ml.computeNext();

    const outcomes = await Promise.allSettled(calls);
    // The reasons, not just 'rejected', so a failure says what happened.
    expect(
      outcomes.map(o => (o.status === 'rejected' ? String(o.reason) : o.status))
    ).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(ml.peakHeld).toBe(1);
  });

  it("keeps the queue's slot after a client timeout until the ML has finished the abandoned request", async () => {
    ml.hold = true;
    ml.busy = true;
    // The drain's ceiling is this same timeout, and it bounds the drain's
    // sleep: long enough that only a wrong drain releases the slot between
    // its first status read and the checks below.
    h.timeoutMs = 1500;
    const slot = await mlInferenceSlots.acquire(); // as the queue worker does
    let settled = false;
    const call = makeService()
      .requestSegmentation(
        { imageId: 'img-9', model: 'hrnet', userId: 'user-1' },
        { slot }
      )
      .finally(() => {
        settled = true;
      });
    const outcome = call.catch((e: unknown) => String(e));

    // The client gave up; the ML still computes the request.
    await vi.waitFor(() => expect(ml.abandoned).toContain('img-9.png'), {
      timeout: 5000,
    });
    await vi.waitFor(() => expect(settled || ml.statusReads > 0).toBe(true));
    expect(settled).toBe(false);
    expect(slot.released).toBe(false);

    ml.computeNext();
    ml.busy = false;
    expect(await outcome).toMatch(/timeout of 1500ms exceeded/);
    expect(slot.released).toBe(true);
  }, 15_000);

  describe('a queue item the ML refuses', () => {
    const run = async (retryCount = 0) => {
      const prisma = makePrisma();
      const imageService = makeImageService();
      const segmentation = new SegmentationService(
        prisma as never,
        imageService as never
      );
      (QueueService as unknown as { instance: unknown }).instance = undefined;
      const queue = new QueueService(
        prisma as never,
        segmentation,
        imageService as never
      );
      const ws = {
        emitSegmentationUpdate: vi.fn(),
        emitSegmentationComplete: vi.fn(),
        emitQueueStatsUpdate: vi.fn(),
      };
      queue.setWebSocketService(ws as never);
      const item = {
        id: 'qe-1',
        imageId: 'img-1',
        projectId: 'project-1',
        userId: 'user-1',
        model: 'sperm',
        threshold: 0.5,
        priority: 0,
        status: 'queued',
        retryCount,
        detectHoles: false,
        channel: null,
        mergeChannels: [],
        error: null,
        createdAt: new Date(),
        startedAt: null,
        completedAt: null,
      };
      prisma.project.findUnique.mockResolvedValue({
        type: 'sperm',
        pixelSizeUm: null,
      });
      // As the worker does: the slot first, then the batch runs under it.
      // A request that waited for a slot of its own would never be sent.
      const slot = await mlInferenceSlots.acquire();
      await queue.processBatch([item as never], slot);
      expect(slot.released).toBe(true);
      expect(mlInferenceSlots.inUse).toBe(0);
      // The row as this attempt claimed it: what its settlement is fenced on.
      const claimed = prisma.segmentationQueue.updateMany.mock.calls[0]![0] as {
        data: { startedAt: Date };
      };
      const claim = {
        id: 'qe-1',
        status: 'processing',
        startedAt: claimed.data.startedAt,
        retryCount,
      };
      return { prisma, imageService, ws, claim };
    };

    it('fails at once, and the user is shown the ML detail', async () => {
      const detail = 'The file could not be decoded as an image: OSError';
      answer.status = 400;
      answer.body = { detail };
      const before = ml.arrived.length;

      const { prisma, imageService, ws, claim } = await run();

      expect(ml.arrived.length - before).toBe(1);
      // No retry: the claim is the only queue-row update.
      expect(prisma.segmentationQueue.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.segmentationQueue.deleteMany).toHaveBeenCalledWith({
        where: claim,
      });
      expect(imageService.updateSegmentationStatus).toHaveBeenLastCalledWith(
        'img-1',
        'failed',
        'user-1'
      );
      expect(ws.emitSegmentationUpdate).toHaveBeenLastCalledWith(
        'user-1',
        expect.objectContaining({ status: 'failed', error: detail })
      );
    });

    it('is retried when the ML crashed instead', async () => {
      answer.status = 500;
      answer.body = { detail: { error: 'Inference failed', message: 'OOM' } };

      const { prisma, claim } = await run();

      expect(prisma.segmentationQueue.updateMany).toHaveBeenLastCalledWith({
        where: claim,
        data: expect.objectContaining({
          status: 'queued',
          retryCount: 1,
          error: 'Segmentation service error: Inference failed: OOM',
        }),
      });
      expect(prisma.segmentationQueue.deleteMany).not.toHaveBeenCalled();
    });
  });
});
