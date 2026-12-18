/**
 * One permit in front of the ML service's kymograph endpoint, per backend
 * process. Waiting interactive requests (the editor) all go before waiting
 * preview ones (thumbnails), and those before waiting background ones
 * (exports, the editor's neighbour prefetch, the kymograph store's prefill);
 * each kind is served in arrival order.
 *
 * The tiers alone do not put a section's first thumbnails ahead of the
 * prefill. The thumbnail job sends its chunks one after another and writes
 * PNGs in between, so when its chunk ends nothing waits as 'preview' and the
 * prefill's next chunk, already waiting, takes the permit: the two alternated
 * (2026-12-18, production: 264 thumbnails took 12.7 s beside the store's
 * detection chunks, five 60-item chunks of about 1.5 s each without them).
 * So the thumbnail service also HOLDS background work while the chunk of
 * cards a section shows is pending (`holdBackgroundForShownPreviews`):
 * background waiters then do not start even on a free permit, until every
 * hold is released or has outlived its cap. Interactive and preview requests
 * are never held. The cap bounds what a leaked hold can cost.
 *
 * The permit costs no throughput: the ML runs kymographs one at a time anyway,
 * on `_KYMOGRAPH_EXECUTOR`, a `max_workers=1` pool in
 * `backend/segmentation/api/tracker_kymograph.py`.
 *
 * Why the queue has to live here and not at the ML: a request that reached the
 * ML cannot be taken back. The ML image runs uvicorn 0.54.0 on h11 (httptools
 * is not installed), and in `uvicorn/protocols/http/h11_impl.py` a dropped
 * connection only sets `cycle.disconnected = True` in `connection_lost`; the
 * endpoint is never cancelled. Production runs one uvicorn worker
 * (`--workers 1` in `docker-compose.production.yml`), so the one-slot executor
 * finishes an abandoned request regardless.
 *
 * Hence the `signal` governs only the WAIT for the permit. A waiter whose
 * client left before its turn is dropped without running. A task that already
 * holds the permit keeps it until the ML answers, even when its client has
 * left: releasing it early would send the next request into the ML's queue,
 * where it can no longer be dropped, and stepping quickly through
 * microtubules would pile up abandoned kymograph jobs there again.
 *
 * Only the ML HTTP call goes through the gate; database work does not.
 */

export class KymographRequestAbortedError extends Error {
  constructor(
    message = 'Kymograph request dropped: its client left before it reached the ML'
  ) {
    super(message);
    this.name = 'KymographRequestAbortedError';
  }
}

export type KymographMlPriority = 'interactive' | 'preview' | 'background';
type Priority = KymographMlPriority;

interface Waiter {
  grant: () => void;
}

let active = 0;
const waiting: Record<Priority, Waiter[]> = {
  interactive: [],
  preview: [],
  background: [],
};

/** Longest a hold keeps background work waiting, from when it was taken. A
 *  shown chunk is one ML request of at most a minute's kymographs (a cold one
 *  took about 5 s in production, 2026-12-18), plus the queue in front of it. */
export const SHOWN_PREVIEW_HOLD_MAX_MS = 15_000;

/** Hold id -> the time (ms) at which it stops holding. */
const holds = new Map<number, number>();
let nextHoldId = 1;
let holdTimer: ReturnType<typeof setTimeout> | null = null;

function backgroundHeld(): boolean {
  const now = Date.now();
  for (const [id, until] of holds) {
    if (until <= now) {
      holds.delete(id);
    }
  }
  return holds.size > 0;
}

/** Wakes the queue when the earliest hold runs out, if anything is held. */
function armHoldTimer(): void {
  if (holdTimer !== null) {
    clearTimeout(holdTimer);
    holdTimer = null;
  }
  if (holds.size === 0 || waiting.background.length === 0) {
    return;
  }
  const delay = Math.max(0, Math.min(...holds.values()) - Date.now());
  holdTimer = setTimeout(() => {
    holdTimer = null;
    dispatch();
  }, delay);
  holdTimer.unref?.();
}

/** Gives a free permit to the next waiter it may go to. */
function dispatch(): void {
  if (active !== 0) {
    return;
  }
  const next =
    waiting.interactive.shift() ??
    waiting.preview.shift() ??
    (backgroundHeld() ? undefined : waiting.background.shift());
  if (next) {
    active = 1;
    next.grant();
  } else {
    armHoldTimer();
  }
}

/**
 * Keeps background work from starting until the returned function is called
 * or `maxMs` has passed, whichever comes first. The thumbnail service takes
 * one per section whose shown cards it has yet to render. Calling the
 * returned function again does nothing.
 */
export function holdBackgroundForShownPreviews(
  maxMs: number = SHOWN_PREVIEW_HOLD_MAX_MS
): () => void {
  const id = nextHoldId++;
  holds.set(id, Date.now() + maxMs);
  return () => {
    if (holds.delete(id)) {
      dispatch();
    }
  };
}

function acquire(
  priority: Priority,
  signal: AbortSignal | undefined
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new KymographRequestAbortedError());
  }
  // Every request joins its queue, even on a free permit, so a held
  // background request cannot overtake one that was held before it.
  return new Promise<void>((resolve, reject) => {
    const queue = waiting[priority];
    const onAbort = (): void => {
      const at = queue.indexOf(waiter);
      if (at >= 0) {
        queue.splice(at, 1);
      }
      reject(new KymographRequestAbortedError());
    };
    const waiter: Waiter = {
      grant: () => {
        // From here on the request is the ML's: its signal no longer matters.
        signal?.removeEventListener('abort', onAbort);
        resolve();
      },
    };
    queue.push(waiter);
    signal?.addEventListener('abort', onAbort, { once: true });
    dispatch();
  });
}

/** Hands the permit to the next waiter it may go to, or frees it. */
function release(): void {
  active = 0;
  dispatch();
}

/**
 * Runs `task` (the ML HTTP call) once it holds the permit. Rejects with
 * `KymographRequestAbortedError`, without running `task`, when `signal` aborts
 * before the permit is granted. Do not pass `signal` to the HTTP call itself.
 */
export function runOnKymographMl<T>(
  priority: Priority,
  signal: AbortSignal | undefined,
  task: () => Promise<T>
): Promise<T> {
  return acquire(priority, signal).then(() =>
    // `then(task)` turns a synchronous throw into a rejection, so the permit
    // is released either way.
    Promise.resolve().then(task).finally(release)
  );
}

export function kymographMlGateStatus(): {
  active: number;
  waitingInteractive: number;
  waitingPreview: number;
  waitingBackground: number;
} {
  return {
    active,
    waitingInteractive: waiting.interactive.length,
    waitingPreview: waiting.preview.length,
    waitingBackground: waiting.background.length,
  };
}
