import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import type { Polygon } from '@/lib/segmentation';
import {
  TRACK_VIEW_STORAGE_KEY,
  colorRange,
  isTrackFiltered,
  readTrackViewSettings,
  rowAt,
  settingsFor,
  summarizeTracks,
  trackColor,
  type TrackSummary,
  type TrackViewSettings,
} from '../utils/filopodiaTracks';

/** Under one prefix, so an edit can refresh whichever video is open. */
export const filopodiaTrackKeys = {
  all: ['filopodia-tracks'] as const,
  video: (containerId: string) => ['filopodia-tracks', containerId] as const,
};

export interface FilopodiaTrackView {
  /** 'error' also when a later read failed: what is shown is then the last
   *  state that could be read. */
  status: 'loading' | 'error' | 'ready';
  /** `frameIndex` of every frame of the video, ascending; empty until read. */
  frames: readonly number[];
  /** By track number. */
  tracks: readonly TrackSummary[];
  /** The tracks the filters leave, in the same order. */
  shown: readonly TrackSummary[];
  untracked: number;
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** As they apply to this video (`settingsFor`). */
  settings: TrackViewSettings;
  setSettings: (change: Partial<TrackViewSettings>) => void;
  /** Ends of the colour scale; null when colour stands for the track. */
  range: [number, number] | null;
  /** Null as well when the track is not of this video, or no longer: a filter
   *  for it alone would hide everything. */
  selectedTrackId: string | null;
  /** Whether the filters hide this outline. */
  hides: (polygon: Polygon) => boolean;
  /** Outline colour while colour stands for a magnitude, else undefined: the
   *  canvas then colours by track on its own. */
  outlineColor: (
    trackId: string | undefined,
    frame: number
  ) => string | undefined;
  retry: () => void;
}

const NO_TRACKS: readonly TrackSummary[] = Object.freeze([]);
const NO_FRAMES: readonly number[] = Object.freeze([]);

/** Private browsing and full storage throw here; the view works without. */
function readStored(): string | null {
  try {
    return localStorage.getItem(TRACK_VIEW_STORAGE_KEY);
  } catch {
    return null;
  }
}
function store(settings: TrackViewSettings): void {
  try {
    localStorage.setItem(TRACK_VIEW_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Not remembered, that is all.
  }
}

interface Params {
  /** The video on screen, or null when it is not a MEDUSA one. */
  containerId: string | null;
  selectedTrackId: string | null;
}

/**
 * The track view of a MEDUSA video: its tracks over all frames, the display
 * settings (kept per browser) and what follows from both. Null for any other
 * image.
 *
 * One memoised object, because the editor's layout re-renders on every pan
 * step and the overlay and the panel must not.
 *
 * The positions are the stored ones. The editor invalidates
 * `filopodiaTrackKeys.all` whenever it learns of a change to them: its own
 * save, a new segmentation, a tracking pass.
 */
export function useFilopodiaTrackView({
  containerId,
  selectedTrackId: wanted,
}: Params): FilopodiaTrackView | null {
  const { data, isError, refetch } = useQuery({
    queryKey: filopodiaTrackKeys.video(containerId ?? ''),
    queryFn: () => apiClient.getFilopodiaTracks(containerId as string),
    enabled: !!containerId,
    staleTime: 60_000,
  });

  const [kept, setKept] = useState<TrackViewSettings>(() =>
    readTrackViewSettings(readStored())
  );
  const setSettings = useCallback((change: Partial<TrackViewSettings>) => {
    setKept(now => ({ ...now, ...change }));
  }, []);
  useEffect(() => {
    if (containerId) store(kept);
  }, [containerId, kept]);

  const frames = data?.frames ?? NO_FRAMES;
  const settings = useMemo(
    () => (frames.length > 0 ? settingsFor(kept, frames) : kept),
    [kept, frames]
  );

  const tracks = useMemo(
    () => (data ? summarizeTracks(data) : NO_TRACKS),
    [data]
  );
  const byId = useMemo(
    () => new Map(tracks.map(t => [t.trackId, t])),
    [tracks]
  );
  const selectedTrackId = wanted && byId.has(wanted) ? wanted : null;
  // Over all tracks, so a filter does not repaint those it leaves.
  const range = useMemo(
    () => colorRange(tracks, settings.colorBy),
    [tracks, settings.colorBy]
  );

  return useMemo(() => {
    if (!containerId) return null;
    return {
      status: isError ? 'error' : data ? 'ready' : 'loading',
      frames,
      tracks,
      shown: tracks.filter(t => !isTrackFiltered(t, settings, selectedTrackId)),
      untracked: data?.untracked ?? 0,
      pixelSizeUm: data?.pixelSizeUm ?? null,
      frameIntervalMs: data?.frameIntervalMs ?? null,
      settings,
      setSettings,
      range,
      selectedTrackId,
      hides: polygon =>
        !!polygon.trackId &&
        isTrackFiltered(byId.get(polygon.trackId), settings, selectedTrackId),
      outlineColor: (trackId, frame) => {
        const track = trackId ? byId.get(trackId) : undefined;
        return track && range
          ? trackColor(track, rowAt(track.rows, frame), settings.colorBy, range)
          : undefined;
      },
      retry: () => void refetch(),
    };
  }, [
    containerId,
    data,
    isError,
    frames,
    tracks,
    byId,
    range,
    settings,
    setSettings,
    selectedTrackId,
    refetch,
  ]);
}
