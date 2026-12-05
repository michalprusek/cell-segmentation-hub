import { logger } from './logger';

/**
 * Bounded-concurrency map. Workers share a cursor; the first thrown error
 * short-circuits remaining work and is rethrown after in-flight tasks
 * settle. Subsequent concurrent errors are logged so they aren't lost.
 *
 * - `shouldAbort()` is polled before each item for user-initiated cancellation.
 * - `onProgress(completed, total)` fires after each successful completion.
 *   Order is non-deterministic; counts are accurate.
 */
export const mapWithConcurrency = async <T>(
  items: T[],
  concurrency: number,
  task: (item: T, index: number) => Promise<void>,
  options: {
    shouldAbort?: () => boolean;
    onProgress?: (completed: number, total: number) => void;
    abortMessage?: string;
  } = {}
): Promise<void> => {
  const total = items.length;
  if (total === 0) {
    return;
  }

  const limit = Math.max(1, Math.min(concurrency, total));
  let nextIndex = 0;
  let completed = 0;
  let firstError: unknown = undefined;
  let aborted = false;

  const worker = async (): Promise<void> => {
    while (true) {
      if (firstError !== undefined || aborted) {
        return;
      }
      if (options.shouldAbort?.()) {
        aborted = true;
        return;
      }
      const i = nextIndex++;
      if (i >= total) {
        return;
      }
      try {
        await task(items[i] as T, i);
      } catch (err) {
        if (firstError === undefined) {
          firstError = err;
        } else {
          logger.error(
            'mapWithConcurrency: secondary task error suppressed by first-error short-circuit',
            err instanceof Error ? err : new Error(String(err)),
            'concurrency'
          );
        }
        return;
      }
      completed += 1;
      options.onProgress?.(completed, total);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));

  if (firstError !== undefined) {
    throw firstError;
  }
  if (aborted) {
    throw new Error(options.abortMessage ?? 'Operation aborted');
  }
};

/**
 * A counting semaphore that bounds how many async tasks run at once,
 * queueing the rest in FIFO call order (no starvation: a permit always goes
 * to whichever caller has waited longest).
 *
 * Purpose: `mapWithConcurrency` only bounds concurrency WITHIN one stage. A
 * pipeline that runs several independently-concurrency-limited stages at
 * once (e.g. via `Promise.all`) can still fire `stageA.limit + stageB.limit +
 * stageC.limit` requests simultaneously at a single shared downstream
 * service — exactly what happened to the microtubule export against the
 * ML service (single `uvicorn --workers 1`): `mt-metrics` +
 * `mt-background-rois` + a bounded-but-still-concurrent batch of kymograph
 * requests all landed on it at once, and one export alone produced 893
 * "Exceeded concurrency limit" warnings.
 *
 * A single `Semaphore` instance shared across all of a job's ML-bound stages
 * makes the limit apply to the WHOLE job rather than per-stage.
 *
 * A permit can also be taken ahead of the work (`acquire`, `tryAcquire`) and
 * handed to `run` later. The segmentation queue needs that: it takes the ML
 * slot BEFORE it claims a row, so a row it marks 'processing' is one that can
 * be sent at once (`services/mlInferenceSlots.ts`).
 */
export class Semaphore {
  /** The number of permits; a bad value (0, negative, NaN) is floored at 1. */
  readonly capacity: number;
  private available: number;
  private readonly queue: Array<(permit: SemaphorePermit) => void> = [];

  constructor(concurrency: number) {
    this.capacity = Number.isFinite(concurrency)
      ? Math.max(1, Math.floor(concurrency))
      : 1;
    this.available = this.capacity;
  }

  /** Run `task`, waiting for a free permit first and releasing it afterwards
   *  (success or failure) — never leaks a permit on a thrown error.
   *
   *  With `permit`, the task runs under that permit instead of a new one
   *  (taking a second would deadlock a caller that already holds the only
   *  one), and it is released when the task ends. */
  async run<T>(task: () => Promise<T>, permit?: SemaphorePermit): Promise<T> {
    if (permit?.released) {
      throw new Error('Semaphore.run was handed a permit already released');
    }
    const held = permit ?? (await this.acquire());
    try {
      return await task();
    } finally {
      held.release();
    }
  }

  /** A permit now, or null when none is free. Never jumps the queue: when
   *  callers are waiting, no permit is free. */
  tryAcquire(): SemaphorePermit | null {
    if (this.available === 0) {
      return null;
    }
    this.available -= 1;
    return this.permit();
  }

  /** Wait for a permit, in FIFO order. With `maxWaitMs`, give up after that
   *  long with `SemaphoreWaitTimeoutError` and leave the queue. */
  acquire(options: { maxWaitMs?: number } = {}): Promise<SemaphorePermit> {
    const free = this.tryAcquire();
    if (free) {
      return Promise.resolve(free);
    }
    return new Promise<SemaphorePermit>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const grant = (permit: SemaphorePermit): void => {
        if (timer) {
          clearTimeout(timer);
        }
        resolve(permit);
      };
      this.queue.push(grant);
      const { maxWaitMs } = options;
      if (maxWaitMs !== undefined) {
        timer = setTimeout(() => {
          const at = this.queue.indexOf(grant);
          if (at !== -1) {
            this.queue.splice(at, 1);
            reject(new SemaphoreWaitTimeoutError(maxWaitMs));
          }
        }, maxWaitMs);
      }
    });
  }

  /** Permits held right now. */
  get inUse(): number {
    return this.capacity - this.available;
  }

  /** Callers waiting for a permit right now. */
  get waiting(): number {
    return this.queue.length;
  }

  private permit(): SemaphorePermit {
    let released = false;
    let markReleased: () => void = () => undefined;
    const whenReleased = new Promise<void>(resolve => {
      markReleased = resolve;
    });
    return {
      get released(): boolean {
        return released;
      },
      whenReleased,
      release: (): void => {
        if (released) {
          return;
        }
        released = true;
        markReleased();
        const next = this.queue.shift();
        if (next) {
          // Hand the permit straight to the next waiter rather than
          // incrementing `available` — keeps FIFO ordering exact under
          // contention, and leaves no gap in which a newcomer's tryAcquire
          // could take it first.
          next(this.permit());
        } else {
          this.available += 1;
        }
      },
    };
  }
}

/** One permit of a `Semaphore`. */
export interface SemaphorePermit {
  /** Give the permit back. Calling it again does nothing. */
  release(): void;
  /** True once released; a released permit cannot be handed to `run`. */
  readonly released: boolean;
  /** Settles when the permit is released, by whoever holds it. */
  readonly whenReleased: Promise<void>;
}

/** `Semaphore.acquire({ maxWaitMs })` found no free permit in time. */
export class SemaphoreWaitTimeoutError extends Error {
  constructor(readonly maxWaitMs: number) {
    super(`No permit became free within ${maxWaitMs} ms`);
    this.name = 'SemaphoreWaitTimeoutError';
  }
}

/**
 * Run `task` through `gate` when one is supplied, otherwise run it directly.
 * Lets every ML-bound call site accept an OPTIONAL shared `Semaphore` (so
 * existing unit tests that call these functions without a gate are
 * unaffected) while production code always threads one through.
 */
export async function runGated<T>(
  gate: Semaphore | undefined,
  task: () => Promise<T>
): Promise<T> {
  return gate ? gate.run(task) : task();
}

/**
 * A queue per key: tasks given the same key run one at a time, in the order
 * they were given; tasks of different keys do not wait for each other. A task
 * that fails fails its own caller only. Holds within this process.
 *
 * No task waits longer than `maxWaitMs`: one that never ends (a database
 * connection that went silent) must not block its key until a restart. It is
 * for tasks that are safe side by side, and only better in order.
 */
export function createKeyedQueue(
  maxWaitMs: number
): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<void>>();
  const withinLimit = (previous: Promise<void>): Promise<void> =>
    new Promise<void>(resolve => {
      const timer = setTimeout(resolve, maxWaitMs);
      void previous.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  return (key, task) => {
    const previous = tails.get(key);
    const run = (
      previous ? withinLimit(previous) : Promise.resolve()
    ).then(task);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) {
        tails.delete(key);
      }
    });
    return run;
  };
}
