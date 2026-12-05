/**
 * After a client timeout the ML slot is kept until the ML is free again.
 *
 * The ML computes a request whose client has gone. Handing the slot on at
 * the timeout sent the next request (often the same image's retry) into the
 * ML to wait behind that work with its own timer running. `runMlInference`
 * therefore drains first: it polls GET /api/v1/status until
 * `inference_busy` is false, the field is absent, the ML stops answering, or
 * the abandoned request's own timeout has passed again.
 *
 * The status endpoint below is a real socket: it answers what the test tells
 * it, one reading per poll.
 */
import http from 'http';
import type { AddressInfo } from 'net';

// src/test/setup.ts mocks axios for every file; the drain's status read
// must go over a real connection here.
vi.unmock('axios');

const h = vi.hoisted(() => ({ url: '' }));

vi.mock('../../utils/config', () => ({
  config: {
    get SEGMENTATION_SERVICE_URL() {
      return h.url;
    },
    NODE_ENV: 'test',
  },
}));
vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  DRAIN_MAX_STATUS_FAILURES,
  PermitRevokedError,
  drainAbandonedInference,
  isCarryingMlRequest,
  mlInferenceSlots,
  runMlInference,
} from '../mlInferenceSlots';
import { logger } from '../../utils/logger';

/** One status answer: a JSON body, or an HTTP error status. */
type Reading = { busy?: boolean } | { fail: number };

/** A fake ML status endpoint: answers `readings` in order, then repeats the
 *  last one. Records what each poll looked like. */
function startStatus(readings: Reading[]): Promise<{
  server: http.Server;
  polls: Array<{ url: string; connection: string | undefined }>;
  set: (next: Reading[]) => void;
}> {
  let queue = [...readings];
  const polls: Array<{ url: string; connection: string | undefined }> = [];
  const server = http.createServer((req, res) => {
    polls.push({ url: req.url ?? '', connection: req.headers.connection });
    const reading = queue.length > 1 ? queue.shift()! : queue[0]!;
    if ('fail' in reading) {
      res.statusCode = reading.fail;
      res.end('{"detail":"Failed to get service status"}');
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        status: 'idle',
        is_processing: false,
        ...(reading.busy === undefined
          ? {}
          : { inference_busy: reading.busy, inference_pending: 0 }),
      })
    );
  });
  return new Promise(resolve =>
    server.listen(0, '127.0.0.1', () => {
      h.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve({
        server,
        polls,
        set: next => {
          queue = [...next];
        },
      });
    })
  );
}

const close = (server: http.Server) =>
  new Promise(resolve => server.close(resolve));

const timeoutError = () =>
  Object.assign(new Error('timeout of 300ms exceeded'), {
    code: 'ECONNABORTED',
  });

afterEach(() => {
  expect(mlInferenceSlots.inUse).toBe(0);
  vi.mocked(logger.warn).mockClear();
});

describe('drainAbandonedInference: how it ends', () => {
  it('waits while the ML is busy and ends when it is idle', async () => {
    const { server, polls } = await startStatus([
      { busy: true },
      { busy: true },
      { busy: false },
    ]);
    try {
      await expect(drainAbandonedInference(60_000, 5)).resolves.toBe('idle');
      expect(polls.map(p => p.url)).toEqual([
        '/api/v1/status',
        '/api/v1/status',
        '/api/v1/status',
      ]);
      // The probe's own connection, never a pooled inference socket.
      expect(polls.every(p => p.connection === 'close')).toBe(true);
    } finally {
      await close(server);
    }
  });

  it('ends at once when the ML does not report inference_busy (an older ML)', async () => {
    const { server, polls } = await startStatus([{}]);
    try {
      await expect(drainAbandonedInference(60_000, 5)).resolves.toBe(
        'no_busy_field'
      );
      expect(polls).toHaveLength(1);
    } finally {
      await close(server);
    }
  });

  it(`ends after ${DRAIN_MAX_STATUS_FAILURES} failed reads in a row (the ML is down)`, async () => {
    const { server, polls } = await startStatus([{ fail: 503 }]);
    try {
      await expect(drainAbandonedInference(60_000, 5)).resolves.toBe(
        'status_unreachable'
      );
      expect(polls).toHaveLength(DRAIN_MAX_STATUS_FAILURES);
    } finally {
      await close(server);
    }
  });

  it('counts only failures IN A ROW: a busy reading in between starts over', async () => {
    const { server, polls } = await startStatus([
      { fail: 503 },
      { fail: 500 },
      { busy: true },
      { fail: 503 },
      { fail: 503 },
      { busy: false },
    ]);
    try {
      await expect(drainAbandonedInference(60_000, 5)).resolves.toBe('idle');
      expect(polls).toHaveLength(6);
    } finally {
      await close(server);
    }
  });

  it('ends when nothing listens any more (connection refused)', async () => {
    const { server } = await startStatus([{ busy: true }]);
    await close(server);
    await expect(drainAbandonedInference(60_000, 5)).resolves.toBe(
      'status_unreachable'
    );
  });

  it('ends at the ceiling when the ML stays busy, not before', async () => {
    // The drain's clock is faked (Date only; the poll timer and the sockets
    // stay real): the endpoint moves it on at each read, so the result does
    // not depend on how fast a read is. Reads 1-3 land 0, 30 and 59.999 s
    // into a 60 s ceiling; read 4 at 60 s is the last.
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = new Date('2026-12-05T10:00:00.000Z').getTime();
    vi.setSystemTime(t0);
    const at = [0, 30_000, 59_999, 60_000, 90_000];
    const { server, polls } = await startStatus([{ busy: true }]);
    server.prependListener('request', () => {
      vi.setSystemTime(t0 + (at[polls.length] ?? 90_000));
    });
    try {
      await expect(drainAbandonedInference(60_000, 5)).resolves.toBe('ceiling');
      expect(polls).toHaveLength(4);
    } finally {
      vi.useRealTimers();
      await close(server);
    }
  });

  it('logs one line with the outcome and the time it took', async () => {
    const { server } = await startStatus([{ busy: true }, { busy: false }]);
    try {
      await drainAbandonedInference(60_000, 5);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(/^ML slot held \d+ ms after a client timeout/),
        'mlInferenceSlots',
        expect.objectContaining({
          outcome: 'idle',
          durationMs: expect.any(Number),
          ceilingMs: 60_000,
          statusReads: 2,
        })
      );
    } finally {
      await close(server);
    }
  });
});

describe('runMlInference', () => {
  it('keeps the slot after a client timeout until the ML is idle, then rethrows', async () => {
    const { server, polls, set } = await startStatus([{ busy: true }]);
    try {
      const slot = await mlInferenceSlots.acquire(); // as the queue does
      let settled = false;
      const call = runMlInference(() => Promise.reject(timeoutError()), {
        slot,
        timeoutMs: 60_000,
      }).finally(() => {
        settled = true;
      });
      const outcome = call.catch((e: unknown) => e);

      await vi.waitFor(() => expect(polls.length).toBeGreaterThan(0));
      expect(settled).toBe(false);
      expect(slot.released).toBe(false);
      expect(isCarryingMlRequest(slot)).toBe(true);
      const editor = mlInferenceSlots.acquire();
      expect(mlInferenceSlots.waiting).toBe(1); // nobody gets in meanwhile

      set([{ busy: false }]);
      expect(await outcome).toMatchObject({ code: 'ECONNABORTED' });
      expect(slot.released).toBe(true);
      expect(isCarryingMlRequest(slot)).toBe(false);
      (await editor).release();
    } finally {
      await close(server);
    }
  }, 15_000);

  it.each([
    ['a refused connection', { code: 'ECONNREFUSED' }],
    ['an answer of 500', { response: { status: 500 } }],
    ['an answer of 422', { response: { status: 422 } }],
  ])('does not drain after %s', async (_label, failure) => {
    const { server, polls } = await startStatus([{ busy: true }]);
    try {
      await expect(
        runMlInference(() => Promise.reject(failure), { timeoutMs: 60_000 })
      ).rejects.toBe(failure);
      expect(polls).toHaveLength(0);
    } finally {
      await close(server);
    }
  });

  it('does not drain after an answer', async () => {
    const { server, polls } = await startStatus([{ busy: true }]);
    try {
      let carried = false;
      const slot = await mlInferenceSlots.acquire();
      await expect(
        runMlInference(
          async () => {
            carried = isCarryingMlRequest(slot);
            return 'answer';
          },
          { slot, timeoutMs: 60_000 }
        )
      ).resolves.toBe('answer');
      expect(carried).toBe(true);
      expect(slot.released).toBe(true);
      expect(polls).toHaveLength(0);
    } finally {
      await close(server);
    }
  });

  it('refuses a slot that was already released, as revoked', async () => {
    // Only the queue's watchdog releases a slot before its holder used it;
    // the attempt is superseded, and its callers tell that from a failure
    // by the class (requestSegmentation, settleFailedItem).
    const slot = await mlInferenceSlots.acquire();
    slot.release();
    const request = vi.fn();
    await expect(
      runMlInference(request, { slot, timeoutMs: 1000 })
    ).rejects.toBeInstanceOf(PermitRevokedError);
    expect(request).not.toHaveBeenCalled();
  });
});
