import { useEffect, useLayoutEffect, useRef } from 'react';
import WebSocketManager from '@/services/webSocketManager';
import {
  VIDEO_TRACKING_LISTENER_EVENT,
  type VideoTrackingStateData,
} from '@/types/videoTracking';

/**
 * Calls `onDone` when a tracking pass of this video is over, also when it
 * failed: it writes frame by frame and may have written some. The message
 * goes to the project's room, which the editor's segmentation queue has joined.
 * Null listens to nothing.
 */
export function useTrackingDone(
  containerId: string | null,
  onDone: () => void
): void {
  // The latest callback without re-subscribing when it changes.
  const latest = useRef(onDone);
  useLayoutEffect(() => {
    latest.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (!containerId) return;
    const manager = WebSocketManager.getInstance();
    const listener = (message: unknown) => {
      const { containerId: id, state } = message as VideoTrackingStateData;
      if (id === containerId && (state === 'done' || state === 'failed')) {
        latest.current();
      }
    };
    manager.on(VIDEO_TRACKING_LISTENER_EVENT, listener);
    return () => manager.off(VIDEO_TRACKING_LISTENER_EVENT, listener);
  }, [containerId]);
}
