/**
 * Which kymographs the ML would compute now: its answer version, the
 * `KYMOGRAPH_ANSWER_REVISION` of `tracker_kymograph.py`, the default BiNet
 * weights (name and pinned SHA256) and the installed versions of the
 * libraries the answer depends on (`KYMOGRAPH_LIBRARIES` there). The
 * kymograph store (`kymographRenderStore.ts`) names it in every version it
 * keeps, so an ml deploy that would answer differently (a raised revision,
 * other weights, a library bump) makes every kept answer a miss, with no
 * Node change.
 *
 * Asked of the ML (`GET /api/v1/kymograph/version`, a cached string there)
 * at most every `ML_VERSION_FRESH_MS`, and noted from every kymograph answer
 * (`answer_version`), so the first render after an ml deploy already knows
 * the new one. A render waits for the question only while no version is
 * known; once one is, a due question goes in the background and the known
 * version answers meanwhile: the store exists so that opening a microtubule
 * does not wait on a busy ML. Writes stay right through that: an answer is
 * kept only under the version the ML that computed it named
 * (`answerVersion` of the service result).
 *
 * null = keep nothing: an ML older than the endpoint (404, or an answer
 * without `answer_version`), one whose default weights do not resolve, or no
 * answer yet.
 */

import axios from 'axios';
import { config } from '../../utils/config';
import { logger } from '../../utils/logger';

/** How long a version is used before the ML is asked again. */
export const ML_VERSION_FRESH_MS = 30_000;

/** How long to wait for the answer: the endpoint returns a kept string. */
const PROBE_TIMEOUT_MS = 5_000;

/** After a question that got no answer, how long until the next one: a
 *  render does not wait 5 s on every call while the ML restarts. */
const RETRY_MS = 5_000;

const LOG_CONTEXT = 'KymographStore';

let known: string | null = null;
let askAfter = 0;
let asking: Promise<void> | null = null;

async function ask(): Promise<void> {
  try {
    const res = await axios.get(
      `${config.SEGMENTATION_SERVICE_URL}/api/v1/kymograph/version`,
      { timeout: PROBE_TIMEOUT_MS }
    );
    noteKymographAnswerVersion(res.data?.answer_version);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      // An ML older than the endpoint names no version.
      noteKymographAnswerVersion(null);
      return;
    }
    // Busy, restarting or unreachable: what is known stays.
    askAfter = Date.now() + RETRY_MS;
    logger.warn('Kymograph ML version not answered', LOG_CONTEXT, {
      known,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function askOnce(): Promise<void> {
  if (!asking) {
    asking = ask().finally(() => {
      asking = null;
    });
  }
  return asking;
}

/** The ML's answer version, or null when nothing may be kept. */
export async function kymographAnswerVersion(): Promise<string | null> {
  if (Date.now() < askAfter) {
    return known;
  }
  if (known !== null) {
    void askOnce();
    return known;
  }
  await askOnce();
  return known;
}

/** What the ML said, in an answer or to the question: a string names the
 *  version, anything else (an ML older than the field, or one that cannot
 *  name its weights) keeps nothing. */
export function noteKymographAnswerVersion(named: unknown): void {
  const next = typeof named === 'string' && named.length > 0 ? named : null;
  if (next !== known) {
    logger.info('Kymograph ML version', LOG_CONTEXT, {
      from: known,
      to: next,
    });
  }
  known = next;
  askAfter = Date.now() + ML_VERSION_FRESH_MS;
}

/** Forget what is known, so the next call asks: for tests. */
export function forgetKymographAnswerVersion(): void {
  known = null;
  askAfter = 0;
  asking = null;
}
