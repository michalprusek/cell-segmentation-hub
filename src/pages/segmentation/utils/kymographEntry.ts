import { kymographEditorUrl } from '@/lib/kymographApi';
import { KYMO_LIMITS } from '@/types/kymograph';

/** What the video editor knows of a polyline when it opens its kymograph. */
interface PolylineLike {
  geometry?: string;
  trackId?: string | null;
  points?: ReadonlyArray<{ x: number; y: number }>;
}

const TRACK_ID = new RegExp(KYMO_LIMITS.idPattern);

/**
 * Whether the kymograph editor knows this polyline as a microtubule. Mirrors
 * the backend's `isTrackablePolyline` (services/kymographs/trackIndex.ts)
 * clause for clause: the track index holds exactly these polylines, so any
 * other one, a trackId the routes would refuse included, opens as an
 * untracked polyline and never as `?track=`.
 */
export function isKymographTrackedPolyline(
  p: PolylineLike | null | undefined
): p is PolylineLike & { trackId: string } {
  return (
    p?.geometry === 'polyline' &&
    typeof p.trackId === 'string' &&
    TRACK_ID.test(p.trackId) &&
    Array.isArray(p.points) &&
    p.points.length >= 2 &&
    p.points.every(q => Number.isFinite(q?.x) && Number.isFinite(q?.y))
  );
}

/**
 * The kymograph editor for a polyline of the video editor: its microtubule
 * when it is tracked; else the polyline on `frameIndex` (an `Image.frameIndex`,
 * not a slider position), read-only; without a frame, the first microtubule.
 */
export function kymographUrlForPolyline(
  projectId: string,
  containerId: string,
  polygon: PolylineLike & { id: string },
  frameIndex: number | undefined
): string {
  if (isKymographTrackedPolyline(polygon)) {
    return kymographEditorUrl(projectId, containerId, {
      track: polygon.trackId,
    });
  }
  if (frameIndex === undefined)
    return kymographEditorUrl(projectId, containerId);
  return kymographEditorUrl(projectId, containerId, {
    polyline: polygon.id,
    frame: frameIndex,
  });
}
