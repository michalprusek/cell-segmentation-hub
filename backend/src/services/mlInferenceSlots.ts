import { config } from '../utils/config';
import { Semaphore } from '../utils/concurrency';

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
 * was still there. Waiting HERE instead costs nothing: no timer runs, and
 * nothing is computed for a caller that has gone.
 *
 * THE TIMER STARTS ONLY ONCE THE SLOT IS HELD. axios 1.20 arms its timeout in
 * the adapter, i.e. when `post()` is called; with `maxRedirects` != 0 (axios'
 * default) the transport is follow-redirects 1.16, which starts that timer
 * when the request is given a socket (`index.js:217-270`). So every caller must
 * CALL `post()` inside `run()`, never build the request promise first.
 *
 * Every task given to `run()` must be bounded by such a timeout: a holder that
 * never settles would hold the slot, and with it every ML-bound path, forever.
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
