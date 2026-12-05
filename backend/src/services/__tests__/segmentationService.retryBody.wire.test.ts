/**
 * A request the ML refused at the TCP level is retried with its whole body.
 *
 * `SegmentationService`'s response interceptor retries ECONNREFUSED /
 * ENOTFOUND / ETIMEDOUT after 2, 4 and 8 s with the same axios config. The
 * body used to be the form-data STREAM, which the refused first attempt had
 * already drained: the retry then sent its headers, the original
 * Content-Length and no body, and both ends waited for the axios timeout
 * (300 s to 45 min) while the request held the process-wide ML slot. It
 * happens on almost every ML restart, because while the ML is down the item
 * in flight spends nearly all its time in that backoff.
 *
 * The port below refuses the first connection (nothing listens on it) and a
 * server comes up as soon as the first refusal is logged, so the 2 s retry
 * meets a live ML. It must arrive with every byte of the body and be
 * answered, for `/segment` and for `/batch-segment` alike.
 */
import http from 'http';
import type { AddressInfo } from 'net';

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
/** A body big enough that a drained stream cannot pass for a sent one. */
const IMAGE = Buffer.alloc(200_000, 7);
vi.mock('../../storage/index', () => ({
  getStorageProvider: () => ({ getBuffer: async () => IMAGE }),
}));
vi.mock('../previews/previewService', () => ({
  previewService: { notifyChanged: vi.fn(), notifyContainerChanged: vi.fn() },
  removePreviews: vi.fn(),
}));
// Short, so that the old hang fails the test in seconds, not minutes.
vi.mock('../../constants/imageLimits', async importOriginal => ({
  ...(await importOriginal<typeof import('../../constants/imageLimits')>()),
  segmentationTimeoutMs: () => 8000,
}));

// The real helper, watched: the body must be the bytes IT built (one copy of
// the parts, not form.getBuffer()'s one per part), built once for both sends.
vi.mock('../../utils/multipartBody', async importOriginal => {
  const actual =
    await importOriginal<typeof import('../../utils/multipartBody')>();
  return { multipartBody: vi.fn(actual.multipartBody) };
});

import { SegmentationService } from '../segmentationService';
import { mlInferenceSlots } from '../mlInferenceSlots';
import { logger } from '../../utils/logger';
import { multipartBody } from '../../utils/multipartBody';

const polygon = {
  id: 'p1',
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ],
  type: 'external',
};
const segmentAnswer = {
  success: true,
  polygons: [polygon],
  model_used: 'hrnet',
  threshold_used: 0.5,
  processing_time: 0.1,
  image_size: { width: 100, height: 100 },
};

type Seen = {
  url: string;
  declaredLength: number;
  received: Buffer;
  ended: boolean;
};

function makeService(): SegmentationService {
  const prisma = {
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
    segmentationQueue: { count: vi.fn().mockResolvedValue(0) },
  };
  const imageService = {
    getImageById: vi.fn(async (id: string) => image(id)),
    updateSegmentationStatus: vi.fn().mockResolvedValue(undefined),
  };
  return new SegmentationService(prisma as never, imageService as never);
}

const image = (id: string) => ({
  id,
  name: `${id}.png`,
  originalPath: `${id}.png`,
  mimeType: 'image/png',
  width: 100,
  height: 100,
  projectId: 'project-1',
});

async function freePort(): Promise<number> {
  const probe = http.createServer();
  await new Promise<void>(r => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise(r => probe.close(r));
  return port;
}

function startMl(port: number, seen: Seen[]): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const s: Seen = {
      url: req.url ?? '',
      declaredLength: Number(req.headers['content-length']),
      received: Buffer.alloc(0),
      ended: false,
    };
    seen.push(s);
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      s.received = Buffer.concat(chunks);
      s.ended = true;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify(
          s.url === '/api/v1/batch-segment'
            ? { results: [segmentAnswer] }
            : segmentAnswer
        )
      );
    });
  });
  return new Promise(resolve =>
    server.listen(port, '127.0.0.1', () => resolve(server))
  );
}

/** The ML received exactly the bytes `multipartBody` built, and the body was
 *  built once although the request went out twice. */
function expectBodyFromMultipartBody(seen: Seen[]): void {
  expect(multipartBody).toHaveBeenCalledTimes(1);
  const built = vi.mocked(multipartBody).mock.results[0]?.value as Buffer;
  expect(seen[0]?.received.equals(built)).toBe(true);
}

/** Nothing listens at first; the ML comes up once the first attempt was
 *  refused and its retry is waiting out the backoff. */
async function refusedThenUp(
  send: (svc: SegmentationService) => Promise<unknown>
): Promise<{ outcome: unknown; seen: Seen[] }> {
  const port = await freePort();
  h.url = `http://127.0.0.1:${port}`;
  const seen: Seen[] = [];
  const call = send(makeService()).then(
    value => ({ ok: true, value }),
    error => ({ ok: false, error: String(error) })
  );
  await vi.waitFor(
    () =>
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('ECONNREFUSED'),
        'SegmentationService'
      ),
    { timeout: 5000 }
  );
  const ml = await startMl(port, seen);
  try {
    return { outcome: await call, seen };
  } finally {
    await new Promise(r => ml.close(r));
  }
}

describe('a request retried after a refused connection', () => {
  beforeEach(() => {
    vi.mocked(logger.warn).mockClear();
    vi.mocked(multipartBody).mockClear();
  });

  afterEach(() => {
    expect(mlInferenceSlots.inUse).toBe(0);
  });

  it('/segment: the retry carries the whole body and is answered', async () => {
    const { outcome, seen } = await refusedThenUp(svc =>
      svc.requestSegmentation({
        imageId: 'img-1',
        model: 'hrnet',
        userId: 'user-1',
      })
    );

    expect((outcome as { error?: string }).error).toBeUndefined();
    expect(outcome).toMatchObject({ ok: true, value: { success: true } });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('/api/v1/segment');
    expect(seen[0]?.ended).toBe(true);
    expect(seen[0]?.received.length).toBe(seen[0]?.declaredLength);
    expect(seen[0]?.received.includes(IMAGE)).toBe(true);
    expectBodyFromMultipartBody(seen);
  }, 20000);

  it('/batch-segment: the retry carries the whole body and is answered', async () => {
    const { outcome, seen } = await refusedThenUp(svc =>
      svc.requestBatchSegmentation([image('img-2') as never], 'hrnet', 0.5)
    );

    expect((outcome as { error?: string }).error).toBeUndefined();
    expect(outcome).toMatchObject({
      ok: true,
      value: [expect.objectContaining({ success: true })],
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('/api/v1/batch-segment');
    expect(seen[0]?.ended).toBe(true);
    expect(seen[0]?.received.length).toBe(seen[0]?.declaredLength);
    expect(seen[0]?.received.includes(IMAGE)).toBe(true);
    expectBodyFromMultipartBody(seen);
    // The batch request's own timeout is 5 min: what used to hang here would
    // fail on the test's 20 s limit instead.
  }, 20000);
});
