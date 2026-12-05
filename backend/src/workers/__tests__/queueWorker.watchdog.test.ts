/**
 * The queue worker's watchdog (`MAX_PROCESSING_MS`, 10 minutes).
 *
 * A cycle holds the process-wide ML slot from before it claims a row until
 * the ML has answered. If something before the POST never settles, the
 * watchdog must give that slot back (every ML caller waits for it), and the
 * cycle it took over must not touch the state of the cycle after it. A slot
 * that carries an inference request is left alone: that request is bounded
 * by its own timeout, and taking its slot would send the next request into a
 * busy ML.
 */
import { QueueWorker } from '../queueWorker';
import { QueueService, QueueBatch } from '../../services/queueService';
import {
  mlInferenceSlots,
  runMlInference,
} from '../../services/mlInferenceSlots';

vi.mock('../../utils/config', () => ({
  config: {
    NODE_ENV: 'test',
    SEGMENTATION_SERVICE_URL: 'http://localhost:8000',
  },
}));
vi.mock('../../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../services/queueService');
vi.mock('../../services/segmentationService');
vi.mock('../../services/imageService');

const MINUTE = 60 * 1000;

const flush = async () => {
  for (let i = 0; i < 50; i++) {
    await Promise.resolve();
  }
};

/** A few worker ticks: timers due now, then the promises they started. */
const ticks = async (n = 5) => {
  for (let i = 0; i < n; i++) {
    await flush();
    vi.advanceTimersByTime(100);
  }
  await flush();
};

const batch = (id: string): QueueBatch => ({
  id,
  items: [{ imageId: `img-${id}` } as QueueBatch['items'][number]],
  model: 'hrnet',
  threshold: 0.5,
  priority: 0,
  estimatedProcessingTime: 1,
});

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => (resolve = r));
  return { promise, resolve };
};

describe('QueueWorker watchdog', () => {
  let worker: QueueWorker;
  let queue: Record<string, ReturnType<typeof vi.fn>>;
  /** The slot each dispatch was given, in order. */
  let dispatched: QueueBatch[];
  const watchdogFirings = () =>
    queue.resetStuckItems.mock.calls.filter(call => call[0] === 0).length;

  beforeEach(() => {
    vi.useFakeTimers();
    (QueueWorker as unknown as { instance: unknown }).instance = null;
    dispatched = [];
    let n = 0;
    queue = {
      hasQueuedItems: vi.fn().mockResolvedValue(true),
      getMultipleBatches: vi.fn(async () => [batch(`b${n++}`)]),
      processMultipleBatches: vi.fn(),
      setQueueWorker: vi.fn(),
      resetStuckItems: vi.fn().mockResolvedValue(0),
      getQueueHealthStatus: vi.fn().mockResolvedValue({ healthy: true }),
    };
    vi.mocked(QueueService.getInstance).mockReturnValue(
      queue as unknown as QueueService
    );
    worker = QueueWorker.getInstance({} as never);
  });

  afterEach(async () => {
    worker.stop();
    dispatched.forEach(b => b.slot?.release());
    await flush();
    vi.useRealTimers();
    expect(mlInferenceSlots.inUse).toBe(0);
  });

  it('frees the slot of a cycle that hangs before its ML request, and dispatches again', async () => {
    // A batch that never settles and never reaches the ML (a database or
    // storage await that went silent): it keeps the slot it was given.
    queue.processMultipleBatches.mockImplementationOnce(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        await new Promise(() => undefined);
      }
    );
    queue.processMultipleBatches.mockImplementation(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        batches[0]!.slot!.release(); // this one reaches the ML and answers
      }
    );

    worker.start();
    await ticks(); // 0.5 s
    expect(dispatched).toHaveLength(1);
    expect(mlInferenceSlots.inUse).toBe(1);

    vi.advanceTimersByTime(10 * MINUTE - 1000);
    await flush();
    expect(watchdogFirings()).toBe(0); // not before the 10 minutes are up
    expect(dispatched).toHaveLength(1);

    vi.advanceTimersByTime(1000);
    await ticks();
    expect(watchdogFirings()).toBe(1);
    expect(dispatched[0]!.slot!.released).toBe(true);
    expect(dispatched.length).toBeGreaterThan(1);
    expect(dispatched[1]!.slot).not.toBe(dispatched[0]!.slot);
    // Its image was put back to 'queued' to be sent again, so the next
    // claim does not keep it out as work in progress.
    expect(queue.getMultipleBatches.mock.calls[1]).toEqual([1, new Set()]);
    // The slot is free again for everybody else.
    worker.stop();
    await flush();
    expect(mlInferenceSlots.inUse).toBe(0);
  });

  it('lets the cycle it took over end without clearing the state of the cycle after it', async () => {
    const endA = deferred();
    queue.processMultipleBatches.mockImplementationOnce(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        await endA.promise; // hung, then wakes up long after
      }
    );
    queue.processMultipleBatches.mockImplementation(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        await new Promise(() => undefined); // B: holds its slot
      }
    );

    worker.start();
    await ticks();
    vi.advanceTimersByTime(10 * MINUTE + 200);
    await ticks();
    expect(watchdogFirings()).toBe(1);

    // A wakes up and its cycle ends while B holds the slot.
    endA.resolve();
    await ticks();
    expect(dispatched).toHaveLength(2);
    // No third cycle in line behind B: A's end left B's state alone...
    expect(mlInferenceSlots.waiting).toBe(0);
    // ...including B's watchdog clock, which fires for B in its turn.
    vi.advanceTimersByTime(10 * MINUTE + 200);
    await ticks();
    expect(watchdogFirings()).toBe(2);
  });

  it('does not send what a cycle read after the watchdog took it over', async () => {
    const read = deferred();
    queue.getMultipleBatches.mockImplementationOnce(async () => {
      await read.promise; // the database went silent
      return [batch('stale')];
    });
    queue.processMultipleBatches.mockImplementation(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        batches[0]!.slot!.release();
      }
    );

    worker.start();
    await ticks();
    vi.advanceTimersByTime(10 * MINUTE + 200);
    await ticks();
    expect(watchdogFirings()).toBe(1);
    worker.stop(); // no new cycles from here on

    read.resolve();
    await ticks();
    expect(dispatched.map(b => b.id)).not.toContain('stale');
  });

  it('keeps the image of a batch still saving out of the next claim, until that save is 10 minutes past the answer', async () => {
    // The ML answered; the save goes on (here: forever). The 5-minute sweep
    // may put its row back to 'queued' meanwhile; it must not be sent again.
    queue.processMultipleBatches.mockImplementationOnce(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        batches[0]!.slot!.release();
        await new Promise(() => undefined);
      }
    );
    queue.processMultipleBatches.mockImplementation(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        batches[0]!.slot!.release();
      }
    );

    worker.start();
    await ticks();
    expect(queue.getMultipleBatches.mock.calls[0]).toEqual([1, new Set()]);
    expect(queue.hasQueuedItems.mock.calls.at(-1)).toEqual([
      new Set(['img-b0']),
    ]);
    expect(queue.getMultipleBatches.mock.calls[1]).toEqual([
      1,
      new Set(['img-b0']),
    ]);

    // A save that has not ended 10 minutes after the answer is hung: its
    // row is the sweep's, and the next claim may take it again.
    vi.advanceTimersByTime(10 * MINUTE + 200);
    await ticks();
    expect(queue.getMultipleBatches.mock.calls.at(-1)).toEqual([1, new Set()]);
  });

  it('leaves a slot alone while it carries an ML request, however long it runs', async () => {
    // A 498 Mpx frame can run past 10 minutes; its POST has a 45-minute
    // timeout. The slot is the request's until the ML answers.
    const answer = deferred();
    queue.processMultipleBatches.mockImplementationOnce(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        await runMlInference(() => answer.promise, {
          slot: batches[0]!.slot,
          timeoutMs: 45 * MINUTE,
        });
      }
    );
    queue.processMultipleBatches.mockImplementation(
      async (batches: QueueBatch[]) => {
        dispatched.push(...batches);
        batches[0]!.slot!.release();
      }
    );

    worker.start();
    await ticks();
    vi.advanceTimersByTime(30 * MINUTE);
    await ticks();

    expect(watchdogFirings()).toBe(0);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]!.slot!.released).toBe(false);

    answer.resolve();
    await ticks();
    expect(dispatched[0]!.slot!.released).toBe(true);
    expect(dispatched.length).toBeGreaterThan(1);
  });
});
