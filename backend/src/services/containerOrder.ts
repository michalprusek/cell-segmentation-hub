import { createKeyedQueue } from '../utils/concurrency';

/** The longest a write waits for the one before it. Far above one that works (a
 *  share of 300 frames takes up to 2.6 s), below the client's 120 s. */
const MAX_WAIT_MS = 60_000;

/**
 * The bulk writes of one video, one at a time: its saves, the propagates into it,
 * and the projection of a static channel's result. Compare-and-set keeps the
 * saves correct without it; it decides which of two gets refused. The projection
 * writes unconditionally, and without it would overwrite what a propagate has
 * just reported as written, or lose a deadlock against it.
 *
 * Not reentrant: what runs inside must not ask for the same video again.
 */
export const inContainerOrder = createKeyedQueue(MAX_WAIT_MS);
