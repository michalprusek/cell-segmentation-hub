import type { ProjectImage } from '@/types';
import type { KymoVideoSummary } from '@/types/kymograph';

/**
 * True when the project contains at least one video container with ≥ 2 frames —
 * i.e. a kymograph (which needs a time axis) can be built.
 *
 * The project images listing returns per-FRAME rows (each with `parentVideoId`
 * set), not the video-container rows, so `container.frameCount` is not available
 * here. The reliable signal is therefore "≥ 2 frames share a `parentVideoId`".
 * A container row that happens to carry `frameCount > 1` is also honoured.
 *
 * When this is false — a single-frame container, or only standalone images —
 * the export dialog offers per-image intensity profiles only.
 */
export function projectCanBuildKymograph(images: ProjectImage[]): boolean {
  const framesPerContainer = new Map<string, number>();
  for (const img of images) {
    if (img.isVideoContainer && (img.frameCount ?? 0) > 1) return true;
    if (img.parentVideoId) {
      const n = (framesPerContainer.get(img.parentVideoId) ?? 0) + 1;
      if (n > 1) return true;
      framesPerContainer.set(img.parentVideoId, n);
    }
  }
  return false;
}

/** Containers the exporter treats as tracked: hasTracks AND an index that is not known to be empty
 *  (trackCount null = not indexed yet, kept; 0 = indexed, untracked, where frameFilter still applies).
 *
 *  `hasTracks` alone is a cheap over-approximation on the server (a polygon with
 *  a trackId); the exporter decides by the track index, and a video whose index
 *  holds no track is exported as untracked, with the frame selection applied. */
export function exportTrackedContainerIds(
  videos: readonly KymoVideoSummary[]
): Set<string> {
  return new Set(
    videos
      .filter(v => v.hasTracks && v.trackCount !== 0)
      .map(v => v.containerId)
  );
}

/** Tracked containers with at least one selected AND one unselected frame, in first-seen order of `images`. `undefined` selection = everything.
 *
 *  For a tracked video the export's selection only decides whether the video is
 *  exported: its kymographs are built over every frame. These are the videos
 *  where that differs from what the user picked. */
export function partiallySelectedTrackedVideos(
  images: readonly ProjectImage[],
  selectedImageIds: readonly string[] | undefined,
  trackedContainerIds: ReadonlySet<string>
): string[] {
  if (selectedImageIds === undefined) return [];
  const selected = new Set(selectedImageIds);
  // Insertion order of the Map = first-seen order of the containers.
  const seen = new Map<string, { some: boolean; all: boolean }>();
  for (const img of images) {
    const containerId = img.parentVideoId;
    if (!containerId || !trackedContainerIds.has(containerId)) continue;
    const isSelected = selected.has(img.id);
    const state = seen.get(containerId) ?? { some: false, all: true };
    state.some ||= isSelected;
    state.all &&= isSelected;
    seen.set(containerId, state);
  }
  return [...seen]
    .filter(([, state]) => state.some && !state.all)
    .map(([containerId]) => containerId);
}
