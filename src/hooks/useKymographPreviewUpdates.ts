import { useEffect, useLayoutEffect, useRef } from 'react';
import { useWebSocket } from '@/contexts/useWebSocket';
import WebSocketManager from '@/services/webSocketManager';
import type { KymographPreviewsUpdatedData } from '@/types/kymograph';

/**
 * Kymograph previews of this project, as the server finishes rendering them
 * (one message per rendered chunk of a video and channel). See `applyKymographPreviewUpdate` for
 * what to do with a message.
 *
 * The hook joins the project room itself, because the kymograph editor has
 * nothing else that does. A reconnect loses every room, so it joins whenever
 * the socket is (again) connected, not just on mount. It never leaves: the
 * project page may be using the same room.
 *
 * Not the only path: the track list always carries the current preview URLs,
 * so a re-list after a missed message converges anyway.
 */
export function useKymographPreviewUpdates(
  projectId: string | undefined,
  onUpdate: (data: KymographPreviewsUpdatedData) => void
): void {
  const { manager: contextManager, isConnected } = useWebSocket();
  // The latest callback without re-subscribing when its identity changes.
  // Synced in a layout effect, not during render: React documents a
  // render-phase ref write as unsupported.
  const onUpdateRef = useRef(onUpdate);
  useLayoutEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    if (!projectId) return;
    const manager = contextManager || WebSocketManager.getInstance();
    const listener = (data: unknown) => {
      const message = data as KymographPreviewsUpdatedData;
      if (message.projectId !== projectId) return;
      onUpdateRef.current({
        ...message,
        previews: message.previews.filter(
          p =>
            typeof p?.trackId === 'string' && typeof p?.previewUrl === 'string'
        ),
      });
    };
    manager.on('kymograph-previews-updated', listener);
    return () => manager.off('kymograph-previews-updated', listener);
  }, [projectId, contextManager]);

  useEffect(() => {
    if (!projectId || !isConnected) return;
    const manager = contextManager || WebSocketManager.getInstance();
    manager.joinProject(projectId);
  }, [projectId, isConnected, contextManager]);
}
