/**
 * In-process signal that a container's tracking state changed
 * (trackingDebt.ts announces every change here as well as to the project's
 * socket room). An export waiting for tracking (export/trackingWait.ts) wakes
 * on it instead of reading the table every few seconds, so its polls can be
 * sparse without adding latency.
 *
 * A module of its own, with no imports of the database or the socket server,
 * so the wait can listen without pulling either into its graph.
 *
 * In-process only: it reaches the exports waiting in THIS backend process.
 * That is enough because the backend runs as one replica (CERIT
 * `replicas: 1`, `strategy: Recreate`), which the tracker's in-flight guard
 * assumes as well. With more replicas, an export waiting in one would not
 * hear a change made in another until its next poll (at most
 * `EXPORT_TRACKING_MAX_POLL_MS`), which is late but still correct.
 */

import { EventEmitter } from 'events';

export type TrackingStateChange = 'pending' | 'running' | 'failed' | 'done';

type Listener = (containerId: string, state: TrackingStateChange) => void;

const emitter = new EventEmitter();
// One listener per waiting export; there is no fixed bound worth warning at.
emitter.setMaxListeners(0);

const EVENT = 'change';

/** Tells every listener in this process. Never throws: a listener that
 *  throws is its own bug and must not fail the tracker's write. */
export function emitTrackingStateChange(
  containerId: string,
  state: TrackingStateChange
): void {
  for (const listener of emitter.listeners(EVENT) as Listener[]) {
    try {
      listener(containerId, state);
    } catch {
      // See above.
    }
  }
}

/** Calls `listener` on every change until the returned function is called. */
export function onTrackingStateChange(listener: Listener): () => void {
  emitter.on(EVENT, listener);
  return (): void => {
    emitter.off(EVENT, listener);
  };
}

/** How many listeners are subscribed (tests: a finished wait leaves none). */
export function trackingListenerCount(): number {
  return emitter.listenerCount(EVENT);
}
