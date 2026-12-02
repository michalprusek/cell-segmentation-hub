import { useEffect, useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useLanguage } from '@/contexts/exports';
import { useInViewOnce } from '@/hooks/useInViewOnce';
import { getKymographTracks, kymographKeys } from '@/lib/kymographApi';
import type { KymoVideoSummary } from '@/types/kymograph';
import KymographCard from './KymographCard';
import {
  KYMO_CARDS_PER_PAGE,
  needsPreviews,
  previewPollInterval,
  previewState,
  sectionChannel,
  sectionCounts,
} from './kymographProjectView';

export interface KymographVideoSectionProps {
  projectId: string;
  video: KymoVideoSummary;
  /** The project's channel; a video without it shows its own default. */
  selectedChannel: string | null;
  /** keys `${containerId}:${channel}` whose render the server refused (queued false, missing > 0) */
  refusedPreviews: ReadonlySet<string>;
  /** must be stable (useCallback): called from an effect */
  onPreviewsMissing: (containerId: string, channel: string) => void;
}

const NO_FRAMES: readonly number[] = Object.freeze([]);

/**
 * The kymographs of one tracked video: a header with its counts, then one
 * card per microtubule. The track list is read only once the section comes
 * near the viewport.
 */
export default function KymographVideoSection({
  projectId,
  video,
  selectedChannel,
  refusedPreviews,
  onPreviewsMissing,
}: KymographVideoSectionProps): JSX.Element {
  const { t } = useLanguage();
  const headingId = useId();
  const [inViewRef, inView] = useInViewOnce<HTMLElement>();
  const [shown, setShown] = useState(KYMO_CARDS_PER_PAGE);

  const { channel, fallback } = sectionChannel(video, selectedChannel);
  const refused =
    channel !== null && refusedPreviews.has(`${video.containerId}:${channel}`);

  const query = useQuery({
    // The editor's key: a saved set invalidates this list too.
    queryKey: kymographKeys.tracks(video.containerId),
    queryFn: ({ signal }) => getKymographTracks(video.containerId, signal),
    enabled: inView,
    // The app keeps a query fresh for 60 s (App.tsx), and this GET is where
    // saved sets are reconciled: a list cached before a visit to the video
    // editor would show the trackIds, badges and thumbnails of the geometry
    // from before that edit or re-track.
    staleTime: 0,
    // Why poll as well as listen: a missed socket event (a dropped
    // connection, a job that finished before the subscription was live, a
    // session whose socket never joined the project room) would leave the
    // cards on "Rendering…" until a reload. So the list is re-read while a
    // preview of this channel is pending and its render was not refused,
    // every 20 s, at most 30 times. A socket update that makes every preview
    // ready stops it without a refetch.
    refetchInterval: q =>
      previewPollInterval(
        q.state.data,
        channel,
        refused,
        q.state.dataUpdateCount
      ),
  });
  const data = query.data;

  useEffect(() => {
    if (data && channel !== null && needsPreviews(data, channel)) {
      onPreviewsMissing(video.containerId, channel);
    }
  }, [data, channel, video.containerId, onPreviewsMissing]);

  const frames = useMemo(
    () => data?.frames.map(f => f.frameIndex) ?? NO_FRAMES,
    [data]
  );
  const counts = sectionCounts(video, data, channel);
  const tracks = data?.tracks ?? [];
  const remaining = tracks.length - shown;

  return (
    <section ref={inViewRef} aria-labelledby={headingId} className="space-y-3">
      <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2
          id={headingId}
          className="truncate text-base font-semibold text-gray-900 dark:text-gray-100"
        >
          {video.name}
        </h2>
        <div className="flex flex-wrap gap-x-3 text-xs tabular-nums text-gray-500 dark:text-gray-400">
          <span>
            {t('kymographProject.section.frames', { count: counts.frames })}
          </span>
          <span>
            {counts.microtubules === null
              ? t('kymographProject.section.microtubulesUnknown')
              : t('kymographProject.section.microtubules', {
                  count: counts.microtubules,
                })}
          </span>
          <span>
            {t('kymographProject.section.edited', { count: counts.edited })}
          </span>
          <span>
            {t('kymographProject.section.needsReview', {
              count: counts.needsReview,
            })}
          </span>
        </div>
      </header>

      {fallback && channel !== null && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {t('kymographProject.section.channelMissing', {
            channel: selectedChannel,
            fallback: channel,
          })}
        </p>
      )}

      {query.isError ? (
        <div className="flex items-center gap-3 text-sm text-red-600 dark:text-red-400">
          <span>{t('kymographProject.section.loadFailed')}</span>
          <Button
            size="sm"
            variant="outline"
            // Never onClick={query.refetch}: the click event would arrive as
            // refetch options.
            onClick={() => void query.refetch()}
          >
            {t('kymographProject.section.retry')}
          </Button>
        </div>
      ) : query.isLoading ? (
        <div
          aria-hidden
          className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3"
        >
          {[0, 1, 2, 3].map(i => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      ) : data && tracks.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {t('kymographProject.section.empty')}
        </p>
      ) : data ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
            {tracks.slice(0, shown).map(track => (
              <KymographCard
                key={track.trackId}
                projectId={projectId}
                containerId={video.containerId}
                track={track}
                channel={channel}
                frames={frames}
                previewState={
                  channel !== null
                    ? previewState(track, channel, refused)
                    : 'unavailable'
                }
              />
            ))}
          </div>
          {remaining > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShown(n => n + KYMO_CARDS_PER_PAGE)}
            >
              {t('kymographProject.section.showMore', { count: remaining })}
            </Button>
          )}
        </>
      ) : null}
    </section>
  );
}
