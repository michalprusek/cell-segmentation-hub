import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/exports';
import { useInViewOnce } from '@/hooks/useInViewOnce';
import { getKymographTracks, kymographKeys } from '@/lib/kymographApi';
import { missingPreviewUrls } from '@/lib/kymographPreviewRequests';
import type { RequestThrottle } from '@/lib/requestThrottle';
import { cn } from '@/lib/utils';
import type { KymoVideoSummary } from '@/types/kymograph';
import KymographCard from './KymographCard';
import {
  KYMO_CARDS_PER_PAGE,
  placeholderFootprint,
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
  /** must be stable (useCallback): called from an effect, with the URLs of
   *  the channel's previews that are not rendered yet */
  onPreviewsMissing: (
    containerId: string,
    channel: string,
    missing: readonly string[]
  ) => void;
  /** Every section's track list is read through this one-slot queue: one
   *  read in flight at a time for the whole view (see ProjectKymographView). */
  tracksRequests: RequestThrottle;
}

const NO_FRAMES: readonly number[] = Object.freeze([]);

/**
 * The kymographs of one tracked video: a header with its counts, then one
 * card per microtubule. The track list is read only once the section comes
 * near the viewport, and until then the section keeps the room its cards
 * will take (see CardsPlaceholder).
 */
export default function KymographVideoSection({
  projectId,
  video,
  selectedChannel,
  refusedPreviews,
  onPreviewsMissing,
  tracksRequests,
}: KymographVideoSectionProps): JSX.Element {
  const { t } = useLanguage();
  const headingId = useId();
  const [inViewRef, inView] = useInViewOnce<HTMLElement>();
  const [shown, setShown] = useState(KYMO_CARDS_PER_PAGE);

  const { channel, fallback } = sectionChannel(video, selectedChannel);
  const refused =
    channel !== null && refusedPreviews.has(`${video.containerId}:${channel}`);

  // This section's own reads of the list on its channel, for the poll cap.
  // A fresh count on mount and on a channel change; never the cache entry's
  // dataUpdateCount, which the editor's reads and saves and every socket
  // update of the same list raise as well.
  const reads = useRef<{ channel: string | null; count: number }>({
    channel,
    count: 0,
  });

  const query = useQuery({
    // The editor's key: a saved set invalidates this list too.
    queryKey: kymographKeys.tracks(video.containerId),
    queryFn: ({ signal }) => {
      if (reads.current.channel !== channel) {
        reads.current = { channel, count: 0 };
      }
      reads.current.count += 1;
      return tracksRequests.schedule(
        () => getKymographTracks(video.containerId, signal),
        signal
      );
    },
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
    // every 20 s, at most 30 reads per channel. A socket update that makes
    // every preview ready stops it without a refetch.
    refetchInterval: q =>
      previewPollInterval(
        q.state.data,
        channel,
        refused,
        reads.current.channel === channel ? reads.current.count : 0
      ),
  });
  const data = query.data;

  useEffect(() => {
    if (!data || channel === null) return;
    const missing = missingPreviewUrls(data.tracks, channel);
    if (missing.length > 0) {
      onPreviewsMissing(video.containerId, channel, missing);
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
      ) : (
        // Not near the viewport yet, waiting for its turn, or being read.
        <CardsPlaceholder video={video} reading={inView} />
      )}
    </section>
  );
}

/**
 * The room a section's cards will take, kept until its list is read.
 *
 * Why: every section is mounted at once, and each reads its list once it
 * comes within the observer's margin (400 px) of the viewport. A section that
 * is only its header (about 56 px with the gap) put every section within that
 * margin at the first observer callback. Measured on a throwaway stack
 * (2026-12-03, 1280 x 800, a project of six tracked 300-frame videos with no
 * cached index): all six GET .../tracks left in the same millisecond, and the
 * backend's six index builds ended 3.6 to 14.4 s later, one after another, on
 * its one event loop. Each of those reads may build its video's track index
 * cold (see useInViewOnce).
 *
 * A placeholder card is as tall as a card whose kymograph has more rows than
 * columns, the usual case (its thumbnail is then 10rem tall): on the clone of
 * a real 300-frame video, 97 of 148 kymographs. A wider one is lower, so the
 * room is rather too much than too little, except for a near-square
 * kymograph in a column wider than 10rem (one or two columns, a narrow
 * window).
 */
function CardsPlaceholder({
  video,
  reading,
}: {
  video: KymoVideoSummary;
  /** near the viewport: its list is being read or waits for its turn */
  reading: boolean;
}): JSX.Element {
  const { cards, showMore } = placeholderFootprint(video);
  return (
    <div
      aria-hidden
      data-testid="kymo-section-placeholder"
      // One pulse per section, not one per card: an animated element gets a
      // compositor layer of its own.
      className={cn('space-y-3', reading && 'animate-pulse')}
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
        {Array.from({ length: cards }, (_, i) => (
          // The card's box: border, p-2, gap-1.5, thumbnail, label row.
          <div
            key={i}
            data-testid="kymo-card-placeholder"
            className="flex flex-col gap-1.5 rounded-md border border-gray-200 p-2 dark:border-gray-700"
          >
            <div className="h-40 rounded bg-gray-100 dark:bg-gray-800" />
            <div className="h-5 w-12 rounded bg-gray-100 dark:bg-gray-800" />
          </div>
        ))}
      </div>
      {showMore && (
        <div className="h-9 w-36 rounded-md bg-gray-100 dark:bg-gray-800" />
      )}
    </div>
  );
}
