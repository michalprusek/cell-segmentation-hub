import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { kymographKeys, listKymographVideos } from '@/lib/kymographApi';
import type { KymoVideoSummary } from '@/types/kymograph';

export interface KymographVideosState {
  videos: readonly KymoVideoSummary[];
  hasTrackedVideos: boolean;
  isLoading: boolean;
}

// The same array every render while nothing is loaded: a fresh [] would
// re-run every effect and memo that depends on the list.
const NO_VIDEOS: readonly KymoVideoSummary[] = Object.freeze([]);

/**
 * The kymograph summary of a project's videos. The project page and the export
 * dialog read it through this one query key, so they share one request.
 */
export function useKymographVideos(
  projectId: string | undefined,
  enabled: boolean
): KymographVideosState {
  const query = useQuery({
    queryKey: kymographKeys.videos(projectId ?? ''),
    queryFn: ({ signal }) => listKymographVideos(projectId as string, signal),
    enabled: enabled && !!projectId,
    // The app keeps a query fresh for 60 s (App.tsx). Set mutations invalidate
    // this list, but a segmentation, a tracking run or an edit in the video
    // editor does not, so a return to the page or an opened export dialog
    // would show old track flags and counts. Only staleTime covers both: the
    // dialog turns the query on with `enabled`, which refetchOnMount ignores.
    staleTime: 0,
  });
  const videos = query.data ?? NO_VIDEOS;
  const hasTrackedVideos = useMemo(
    () => videos.some(v => v.hasTracks),
    [videos]
  );
  return { videos, hasTrackedVideos, isLoading: query.isLoading };
}
