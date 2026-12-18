// Rules of the project page's kymograph view, kept out of the components so
// that a component file exports only components (fast refresh).
import { defaultKymographChannel } from '@/lib/kymographGeometry';
import type {
  KymoChannelDto,
  KymoTrackSummary,
  KymoTracksResponse,
  KymoVideoSummary,
} from '@/types/kymograph';

/** Cards per section before "show more". Each card's preview is a request to
 *  `/api`, which nginx limits to 30 r/s with a burst of 80
 *  (docker/nginx/nginx.production.conf, zone `api`). The backend renders
 *  these first (`KYMO_PREVIEW_SHOWN_ITEMS` in
 *  backend/src/services/kymographs/kymographPreviewService.ts): keep the two
 *  equal. */
export const KYMO_CARDS_PER_PAGE = 30;

/** How often a section re-reads its tracks while previews are being rendered,
 *  in case the socket message that announces them is missed. */
export const KYMO_PREVIEW_POLL_MS = 20_000;

/** At most this many reads per section and channel, about 10 minutes of
 *  polling. Counted by the section itself, from its mount or its last channel
 *  change: the cache entry's `dataUpdateCount` also counts the editor's reads,
 *  every set mutation and every socket update of the same list, so a list
 *  used for a while had no polls left before the first one. */
export const KYMO_PREVIEW_POLL_MAX = 30;

export type KymoPreviewState = 'ready' | 'pending' | 'unavailable';

export interface KymoSectionCounts {
  frames: number;
  microtubules: number | null;
  edited: number;
  needsReview: number;
}

export function trackedVideos(
  videos: readonly KymoVideoSummary[]
): KymoVideoSummary[] {
  return videos.filter(v => v.hasTracks);
}

/** The channels of the tracked videos, merged by name in video order; the
 *  first video that has a name describes it. */
export function unionChannels(
  videos: readonly KymoVideoSummary[]
): KymoChannelDto[] {
  const byName = new Map<string, KymoChannelDto>();
  for (const v of trackedVideos(videos)) {
    for (const channel of v.channels) {
      if (!byName.has(channel.name)) byName.set(channel.name, channel);
    }
  }
  return [...byName.values()];
}

/** The channel a video's section shows: the project's choice when the video
 *  has it, else the video's default, flagged so the section can say so. */
export function sectionChannel(
  video: KymoVideoSummary,
  selected: string | null
): { channel: string | null; fallback: boolean } {
  if (selected !== null && video.channels.some(c => c.name === selected)) {
    return { channel: selected, fallback: false };
  }
  return {
    channel: defaultKymographChannel(video.channels),
    fallback: selected !== null,
  };
}

/**
 * The numbers in a section's header. The loaded track list wins over the
 * project summary: reading it reconciled the saved sets just now.
 *
 * While a video is being segmented or tracked, a saved set whose microtubule
 * is gone for the moment is listed under `orphans` with its own status. It has
 * no card here, so it is not counted, although the summary's `saved` still
 * counts it; the editor is where it is shown.
 */
export function sectionCounts(
  video: KymoVideoSummary,
  tracks: KymoTracksResponse | undefined,
  channel: string | null
): KymoSectionCounts {
  const frames = tracks ? tracks.frames.length : video.frameCount;
  const microtubules = tracks ? tracks.tracks.length : video.trackCount;
  if (channel === null) {
    return { frames, microtubules, edited: 0, needsReview: 0 };
  }
  if (tracks) {
    // A track's `sets` holds only sets that are not orphaned.
    const edited = tracks.tracks.filter(t => t.sets[channel] !== undefined);
    return {
      frames,
      microtubules,
      edited: edited.length,
      needsReview: edited.filter(t => t.sets[channel].status === 'needs_review')
        .length,
    };
  }
  const counts = video.sets[channel];
  return {
    frames,
    microtubules,
    edited: counts?.saved ?? 0,
    needsReview: counts?.needsReview ?? 0,
  };
}

/** A ready preview is shown even when a render was refused: the file exists. */
export function previewState(
  track: KymoTrackSummary,
  channel: string,
  refused: boolean
): KymoPreviewState {
  const preview = track.previews[channel];
  if (!preview) return 'unavailable';
  if (preview.ready) return 'ready';
  return refused ? 'unavailable' : 'pending';
}

/** Whether some track of the list waits for its preview on this channel. */
export function needsPreviews(
  tracks: KymoTracksResponse,
  channel: string
): boolean {
  return tracks.tracks.some(t => {
    const preview = t.previews[channel];
    return preview !== undefined && !preview.ready;
  });
}

/** React Query's `refetchInterval` for a section: poll while a preview of its
 *  channel is pending and the render was not refused, up to the cap. `reads`
 *  is how often the section itself has read the list on this channel. */
export function previewPollInterval(
  tracks: KymoTracksResponse | undefined,
  channel: string | null,
  refused: boolean,
  reads: number
): number | false {
  return tracks &&
    channel &&
    !refused &&
    needsPreviews(tracks, channel) &&
    reads < KYMO_PREVIEW_POLL_MAX
    ? KYMO_PREVIEW_POLL_MS
    : false;
}

/**
 * The room a section keeps for its cards before its list is read: its first
 * page of cards, and the "Show more" button when there are more. A video whose
 * count is unknown gets a whole page and the button: `trackCount` is null
 * exactly when its track index is not cached, the expensive case.
 */
export function placeholderFootprint(video: KymoVideoSummary): {
  cards: number;
  showMore: boolean;
} {
  if (video.trackCount === null) {
    return { cards: KYMO_CARDS_PER_PAGE, showMore: true };
  }
  return {
    cards: Math.min(video.trackCount, KYMO_CARDS_PER_PAGE),
    showMore: video.trackCount > KYMO_CARDS_PER_PAGE,
  };
}
