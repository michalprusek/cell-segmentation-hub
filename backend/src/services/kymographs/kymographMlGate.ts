/**
 * One permit in front of the ML service's kymograph endpoint, per backend
 * process. Waiting interactive requests (the editor) all go before waiting
 * preview ones (the project page's thumbnails), and those before waiting
 * background ones (exports, the kymograph store's prefill); each kind is
 * served in arrival order. The thumbnails are what a user is looking at:
 * behind the prefill, every chunk of them waited for a chunk of KymoButler
 * detections (about 2.3 s each in production, 2026-12-18).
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

function acquire(
  priority: Priority,
  signal: AbortSignal | undefined
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new KymographRequestAbortedError());
  }
  if (active === 0) {
    active = 1;
    return Promise.resolve();
  }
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
  });
}

/** Hands the permit straight to the next waiter, or frees it. */
function release(): void {
  const next =
    waiting.interactive.shift() ??
    waiting.preview.shift() ??
    waiting.background.shift();
  if (next) {
    next.grant();
  } else {
    active = 0;
  }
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
