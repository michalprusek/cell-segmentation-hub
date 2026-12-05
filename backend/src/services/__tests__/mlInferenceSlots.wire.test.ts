/**
 * The ML slot against a real socket.
 *
 * The server below behaves like the ML service where it matters: it computes
 * one request at a time, in arrival order, and it finishes a request whose
 * client has left (uvicorn on h11 never cancels one). Three different callers
 * — two `SegmentationService` instances (the queue worker's and the editor's)
 * and the public API client — send at once, each with a timeout shorter than
 * two requests' work.
 *
 * With the slot, the server never holds more than one request and every
 * request gets its whole timeout for its own work. Without it (the 2026-12-04
 * dispatch), the second and third requests time out while waiting in the
 * server, which then computes them anyway.
 *
 * The second part sends a queue item through the real `QueueService` and
 * `SegmentationService` to the same server answering the way the ML does for
 * a file it cannot decode, and for a crash: the first must fail at once with
 * the ML's words, the second must be retried.
 */
import http from 'http';
import type { AddressInfo } from 'net';

const WORK_MS = 1500;
// Longer than one request's work, shorter than two: a request that waited at
// the server for another one times out, one that waited here does not.
const TIMEOUT_MS = 2250;

// src/test/setup.ts mocks axios for every file; this one needs the real
// client, follow-redirects and its timer.
vi.unmock('axios');

const h = vi.hoisted(() => ({ url: '' }));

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
  segmentationTimeoutMs: () => TIMEOUT_MS,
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

/** One slot, FIFO, and abandoned requests are still computed. */
function startFakeMl(): Promise<{
  server: http.Server;
  stats: { arrived: number; computed: number; peakHeld: number };
}> {
  const stats = { arrived: 0, computed: 0, peakHeld: 0 };
  let held = 0;
  let slot: Promise<void> = Promise.resolve();
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      stats.arrived += 1;
      held += 1;
      stats.peakHeld = Math.max(stats.peakHeld, held);
      slot = slot
        .then(() => new Promise<void>(r => setTimeout(r, WORK_MS)))
        .then(() => {
          held -= 1;
          stats.computed += 1;
          if (!res.destroyed) {
            res.statusCode = answer.status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(answer.body));
          }
        });
    });
  });
  return new Promise(resolve =>
    server.listen(0, '127.0.0.1', () => resolve({ server, stats }))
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
  let server: http.Server;
  let stats: { arrived: number; computed: number; peakHeld: number };

  beforeAll(async () => {
    ({ server, stats } = await startFakeMl());
    h.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  afterEach(() => {
    answer.status = 200;
    answer.body = mlAnswer;
  });

  it('serialises three callers so that none times out waiting in the ML', async () => {
    const queueWorker = makeService();
    const editor = makeService();

    const outcomes = await Promise.allSettled([
      queueWorker.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        userId: 'user-1',
      }),
      editor.requestSegmentation({
        imageId: 'img-2',
        model: 'hrnet',
        userId: 'user-1',
      }),
      segmentWithMl({
        image: Buffer.from('image bytes'),
        filename: 'upload.png',
        model: 'hrnet',
        page: 0,
        maxPixels: 10_000,
        timeoutMs: TIMEOUT_MS,
      }),
    ]);

    // The reasons, not just 'rejected', so a failure says what happened.
    expect(
      outcomes.map(o => (o.status === 'rejected' ? String(o.reason) : o.status))
    ).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(stats.arrived).toBe(3);
    expect(stats.peakHeld).toBe(1);
    expect(mlInferenceSlots.inUse).toBe(0);
  });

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
      return { prisma, imageService, ws };
    };

    it('fails at once, and the user is shown the ML detail', async () => {
      const detail = 'The file could not be decoded as an image: OSError';
      answer.status = 400;
      answer.body = { detail };
      const before = stats.arrived;

      const { prisma, imageService, ws } = await run();

      expect(stats.arrived - before).toBe(1);
      expect(prisma.segmentationQueue.update).not.toHaveBeenCalled(); // no retry
      expect(prisma.segmentationQueue.delete).toHaveBeenCalledWith({
        where: { id: 'qe-1' },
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

      const { prisma } = await run();

      expect(prisma.segmentationQueue.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'qe-1' },
          data: expect.objectContaining({
            status: 'queued',
            retryCount: 1,
            error: 'Segmentation service error: Inference failed: OOM',
          }),
        })
      );
      expect(prisma.segmentationQueue.delete).not.toHaveBeenCalled();
    });
  });
});
