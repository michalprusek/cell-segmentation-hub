import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import apiClient from '@/lib/api';
import { useLanguage } from '@/contexts/useLanguage';
import { useWebSocket } from '@/contexts/useWebSocket';
import WebSocketManager from '@/services/webSocketManager';
import { kymographKeys } from '@/lib/kymographApi';
import { filopodiaTrackKeys } from '@/pages/segmentation/hooks/useFilopodiaTrackView';
import { ALL_SEGMENTATION_POLYGONS } from '@/pages/segmentation/hooks/segmentationPolygonCache';
import {
  VIDEO_TRACKING_LISTENER_EVENT,
  owesTracking,
  type VideoTrackingEntry,
  type VideoTrackingStateData,
} from '@/types/videoTracking';

export const videoTrackingKeys = {
  project: (projectId: string) => ['video-tracking', projectId] as const,
};

/** How often the list is read again while a video owes tracking. The socket
 *  event says when it changes; this covers a message the page missed (a
 *  reconnect, a tab that slept). */
export const VIDEO_TRACKING_POLL_MS = 15_000;

// The same array every render while nothing is loaded.
const NONE: readonly VideoTrackingEntry[] = Object.freeze([]);

export interface VideoTrackingView {
  /** Every video that owes tracking or whose tracking failed. */
  videos: readonly VideoTrackingEntry[];
  /** Those an export waits for ('pending' or 'running'). */
  owing: readonly VideoTrackingEntry[];
  /** Those whose tracking failed: exported without track ids. */
  failed: readonly VideoTrackingEntry[];
}

/**
 * The project's videos whose cross-frame tracking is still to come or failed
 * (services/tracking/trackingDebt.ts on the backend). The project page and the
 * export dialog read it through one query key.
 *
 * `notify` toasts when a video's tracking finished or failed. Only one caller
 * on a page may set it (the project page's panel), or every message would be
 * toasted once per caller. The toast comes from the socket message alone: a
 * poll that notices the same change says nothing.
 */
export function useVideoTracking(
  projectId: string | undefined,
  { enabled, notify = false }: { enabled: boolean; notify?: boolean }
): VideoTrackingView {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const { manager: contextManager, isConnected } = useWebSocket();
  const active = enabled && !!projectId;

  const query = useQuery({
    queryKey: videoTrackingKeys.project(projectId ?? ''),
    queryFn: () => apiClient.getVideoTracking(projectId as string),
    enabled: active,
    // A tracking pass ends without anything else on the page changing.
    staleTime: 0,
    refetchInterval: q =>
      (q.state.data ?? NONE).some(owesTracking)
        ? VIDEO_TRACKING_POLL_MS
        : false,
  });

  // The latest translator without re-subscribing when it changes.
  const tRef = useRef(t);
  useLayoutEffect(() => {
    tRef.current = t;
  }, [t]);

  useEffect(() => {
    if (!active || !projectId) return;
    const manager = contextManager || WebSocketManager.getInstance();
    const listener = (data: unknown) => {
      const message = data as VideoTrackingStateData;
      if (message.projectId !== projectId) return;
      void queryClient.invalidateQueries({
        queryKey: videoTrackingKeys.project(projectId),
      });
      if (message.state === 'done' || message.state === 'failed') {
        // The pass wrote new track ids into the outlines, a failed one into
        // some of them. The editor paints a frame it has cached whatever its
        // age, so what an earlier visit left there has to go.
        queryClient.removeQueries({ queryKey: ALL_SEGMENTATION_POLYGONS });
        void queryClient.invalidateQueries({
          queryKey: filopodiaTrackKeys.all,
        });
      }
      if (message.state === 'done') {
        // The kymograph view lists a video by whether it has tracks.
        void queryClient.invalidateQueries({
          queryKey: kymographKeys.videos(projectId),
        });
      }
      if (!notify) return;
      if (message.state === 'done') {
        toast.success(
          tRef.current('videoTracking.doneToast', { name: message.name })
        );
      } else if (message.state === 'failed') {
        toast.warning(
          tRef.current('videoTracking.failedToast', { name: message.name }),
          { duration: 12000 }
        );
      }
    };
    manager.on(VIDEO_TRACKING_LISTENER_EVENT, listener);
    return () => manager.off(VIDEO_TRACKING_LISTENER_EVENT, listener);
  }, [active, projectId, notify, contextManager, queryClient]);

  // The event goes to the project room; a reconnect loses every room. It
  // never leaves: the rest of the page uses the same room.
  useEffect(() => {
    if (!active || !projectId || !isConnected) return;
    const manager = contextManager || WebSocketManager.getInstance();
    manager.joinProject(projectId);
  }, [active, projectId, isConnected, contextManager]);

  const videos = query.data ?? NONE;
  return useMemo(
    () => ({
      videos,
      owing: videos.filter(owesTracking),
      failed: videos.filter(v => v.state === 'failed'),
    }),
    [videos]
  );
}
