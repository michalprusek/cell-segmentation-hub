import axios from 'axios';
import { Agent as HttpAgent } from 'http';
import { Agent as HttpsAgent } from 'https';
import { config } from '../utils/config';
import { logger } from '../utils/logger';
import { Semaphore, type SemaphorePermit } from '../utils/concurrency';

/**
 * ONE gate, process-wide, in front of every backend request that occupies the
 * ML service's inference slot:
 *
 *   - `POST /api/v1/segment`: the queue and the editor's Resegment
 *     (`SegmentationService.requestSegmentation`, whichever instance), and the
 *     public API, synchronous and jobs (`api/v1/mlClient.ts`);
 *   - `POST /api/v1/batch-segment` (`requestBatchSegmentation`);
 *   - `POST /api/v1/microtubule/temporal-vote` (`tracking/temporalVote.ts`).
 *
 * WHY. The ML service runs all three on ONE executor slot under one lock
 * (`backend/segmentation/api/routes.py`: `_inference_lock` :66,
 * `_INFERENCE_EXECUTOR = ThreadPoolExecutor(max_workers=1)` :99-101). A request
 * sent while the slot is busy waits INSIDE the ML, and the caller's axios
 * timeout runs while it waits; the ML never cancels a request whose caller left.
 * On 2026-12-04 the queue sent 4 at a time and the editor's Resegment up to 4
 * more (each `SegmentationService` instance had its own limit of 4): 58 requests
 * timed out after waiting up to 1 371 s in the ML for 1-5 s of work each, the
 * ML still computed every one of them (3 567 s, 39 % of its busy time), and 29
 * retries reached the ML while the abandoned first attempt of the same image
 * was still there. Waiting HERE instead costs nothing: no timer runs while a
 * request waits for the slot, and the ML computes nothing for it meanwhile.
 *
 * A CLIENT TIMEOUT DOES NOT FREE THE ML. The request's caller has gone, but
 * the ML still computes what it was sent; handing the slot on at that moment
 * would send the next request (often the same image's retry) straight into
 * the ML to wait behind the abandoned work with its own timer running, the
 * very thing this gate is for. So `runMlInference` keeps the slot after a
 * timeout until the ML reports its inference slot free
 * (`drainAbandonedInference`). One route is outside this gate: `/frap/targets`
 * goes from nginx straight to the ML and takes `_inference_lock` there
 * (`api/frap_targets.py`); the ML's `inference_busy` counts it, so the drain
 * waits for it too, but a request sent while it runs still waits in the ML.
 *
 * THE TIMER STARTS ONLY ONCE THE SLOT IS HELD. axios 1.20 arms its timeout in
 * the adapter, i.e. when `post()` is called; with `maxRedirects` != 0 (axios'
 * default) the transport is follow-redirects 1.16, which starts that timer
 * when the request is given a socket (`index.js:217-270`). So every caller must
 * CALL `post()` inside `runMlInference`, never build the request promise
 * first.
 *
 * Every inference request goes through `runMlInference`, which must be given
 * that request's timeout: a holder that never settles would hold the slot,
 * and with it every ML-bound path, forever. The queue worker's watchdog relies
 * on it (`isCarryingMlRequest`).
 *
 * CAPACITY: `ML_INFERENCE_CONCURRENCY` (default 1, the ML's slot count). Raise
 * it only together with the ML's executor. More here than there is exactly the
 * 2026-12-04 incident. History: the queue used to send 4 at a time for 4 CUDA
 * streams (3cc84dfe, 2025-09) and then capped microtubule and neurite at one
 * (`SERIAL_DISPATCH_MODELS`, #156, 2026-05-12) because four concurrent
 * microtubule inferences ran the card out of memory ("Tried to allocate 26 MiB
 * … 8.00 GiB allowed"). The ML has serialised every model itself since #536
 * (2026-09-10), and this gate at 1 makes that cap redundant, so it is gone; an
 * ML with more slots would have to bound GPU memory per model again first.
 */
export const mlInferenceSlots = new Semaphore(config.ML_INFERENCE_CONCURRENCY);

/**
 * The ML's probes (`checkServiceHealth`, the drain below) get connections of
 * their own and a short timeout. On 2026-12-04 the health probe shared the
 * 4-socket inference pool and 144 of 167 probes waited more than 5 s for a
 * socket, the longest about 523 s, behind segmentation requests: the probe
 * measured the queue, not the service.
 */
export const ML_PROBE_TIMEOUT_MS = 5000;
export const ML_PROBE_HTTP_AGENT = new HttpAgent({ keepAlive: false });
export const ML_PROBE_HTTPS_AGENT = new HttpsAgent({ keepAlive: false });

/** How often the drain asks the ML whether it is still computing. */
export const DRAIN_POLL_MS = 2000;
/** Status reads in a row that fail before the drain takes the ML for down. */
export const DRAIN_MAX_STATUS_FAILURES = 3;

/** Why a drain ended. */
export type DrainOutcome =
  /** `inference_busy` is false: nothing runs or waits in the ML. */
  | 'idle'
  /** The ML does not report `inference_busy` (an ML from before PR #680):
   *  nothing to wait on, so as before, the slot is handed on at once, while
   *  the abandoned inference may still run. The drain protects nothing
   *  against such an ML, which is why that ML deploys BEFORE this backend. */
  | 'no_busy_field'
  /** `DRAIN_MAX_STATUS_FAILURES` status reads in a row failed: the ML is
   *  down or restarting, and computes nothing that anybody would wait for. */
  | 'status_unreachable'
  /** Still busy after as long as the abandoned request itself was given. */
  | 'ceiling';

/** Permits that carry an inference request right now (request or drain). */
const carrying = new WeakSet<SemaphorePermit>();

/**
 * Whether `permit` carries an inference request at this moment, its drain
 * included. Such a holder is bounded by the request's own timeout and the
 * drain's ceiling, so the queue worker's watchdog leaves it alone: taking the
 * slot from it would send the next request into a busy ML.
 */
export const isCarryingMlRequest = (permit: SemaphorePermit): boolean =>
  carrying.has(permit);

/**
 * The slot an attempt was handed is no longer its own: it was released
 * before the attempt used it. In the queue only the worker's watchdog does
 * that (`takeOverHungCycle`), and it puts the attempt's rows back to 'queued'
 * at the same moment, where a newer attempt may already have claimed them.
 * So the attempt it reaches is SUPERSEDED and must write nothing: not the
 * image's status (`SegmentationService.requestSegmentation`) and not its
 * queue row (`QueueService.settleFailedItem`). A new error class, because
 * every other failure of an attempt is the attempt's own to settle.
 */
export class PermitRevokedError extends Error {
  constructor() {
    super('The ML slot of this attempt was revoked; a newer attempt owns it');
    this.name = 'PermitRevokedError';
  }
}

/** Throw `PermitRevokedError` when the caller's slot has been released. */
export function assertSlotHeld(slot: SemaphorePermit | undefined): void {
  if (slot?.released) {
    throw new PermitRevokedError();
  }
}

/** axios gave up waiting for the answer: its own timeout (ECONNABORTED, or
 *  ETIMEDOUT with `transitional.clarifyTimeoutError`), or a socket timeout. */
export const isClientTimeout = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT';
};

/**
 * Send one inference request in a slot of `mlInferenceSlots`: under `slot`
 * when the caller already holds one (the queue takes it before it claims a
 * row), otherwise in the next free one. `request` must CALL `post()` (see
 * above), and `timeoutMs` must be the timeout that post was given.
 *
 * The slot is released when the request has ended, and after a client timeout
 * only once `drainAbandonedInference` says the ML is free: the error reaches
 * the caller after the drain, so a queue cycle keeps counting the request as
 * in flight until then.
 *
 * A slot released before this call is refused with `PermitRevokedError`,
 * before anything is sent.
 */
export async function runMlInference<T>(
  request: () => Promise<T>,
  options: { slot?: SemaphorePermit; timeoutMs: number }
): Promise<T> {
  assertSlotHeld(options.slot);
  const permit = options.slot ?? (await mlInferenceSlots.acquire());
  return mlInferenceSlots.run(async () => {
    carrying.add(permit);
    try {
      return await request();
    } catch (error) {
      if (isClientTimeout(error)) {
        await drainAbandonedInference(options.timeoutMs);
      }
      throw error;
    } finally {
      carrying.delete(permit);
    }
  }, permit);
}

type BusyReading = boolean | 'absent' | 'failed';

/** `inference_busy` of GET /api/v1/status, on the probe's own connection. */
async function readInferenceBusy(): Promise<BusyReading> {
  try {
    const response = await axios.get(
      `${config.SEGMENTATION_SERVICE_URL}/api/v1/status`,
      {
        timeout: ML_PROBE_TIMEOUT_MS,
        headers: { Accept: 'application/json' },
        httpAgent: ML_PROBE_HTTP_AGENT,
        httpsAgent: ML_PROBE_HTTPS_AGENT,
      }
    );
    const busy = (
      response?.data as { inference_busy?: unknown } | null | undefined
    )?.inference_busy;
    return typeof busy === 'boolean' ? busy : 'absent';
  } catch {
    return 'failed';
  }
}

/**
 * Wait, holding the caller's slot, while the ML is busy with the work a
 * timed-out request left there: poll GET /api/v1/status every
 * `DRAIN_POLL_MS` until `inference_busy` is false, or the field is absent (an
 * ML without it), or `DRAIN_MAX_STATUS_FAILURES` reads in a row fail (the ML
 * is down), or `ceilingMs` (the abandoned request's own timeout) has passed.
 * Logs one line with the outcome and how long it took. Only 'idle' says the
 * ML is free; after any other outcome it may still be computing.
 *
 * The ML never cancels an inference that is running when its client leaves.
 * Before this, the slot went to the next caller at the timeout, and on
 * 2026-12-04 that is how 29 retries met their own abandoned first attempt in
 * the ML.
 */
export async function drainAbandonedInference(
  ceilingMs: number,
  pollMs: number = DRAIN_POLL_MS
): Promise<DrainOutcome> {
  const started = Date.now();
  let failures = 0;
  let reads = 0;
  let outcome: DrainOutcome;
  for (;;) {
    const busy = await readInferenceBusy();
    reads += 1;
    if (busy === false) {
      outcome = 'idle';
      break;
    }
    if (busy === 'absent') {
      outcome = 'no_busy_field';
      break;
    }
    failures = busy === 'failed' ? failures + 1 : 0;
    if (failures >= DRAIN_MAX_STATUS_FAILURES) {
      outcome = 'status_unreachable';
      break;
    }
    const left = ceilingMs - (Date.now() - started);
    if (left <= 0) {
      outcome = 'ceiling';
      break;
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, left)));
  }
  const durationMs = Date.now() - started;
  logger.warn(
    `ML slot held ${durationMs} ms after a client timeout, until: ${outcome}`,
    'mlInferenceSlots',
    { outcome, durationMs, ceilingMs, statusReads: reads }
  );
  return outcome;
}
