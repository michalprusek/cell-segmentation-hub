/**
 * Every tracked filopodium of one MEDUSA video: mirror of
 * backend/src/services/tracking/filopodiaTrackOverview.ts
 * (`GET /api/segmentation/videos/:id/filopodia-tracks`).
 */

/** `[frameIndex, centreX, centreY, tipX, tipY, lengthPx]`, image pixels. */
export type FilopodiumRow = [number, number, number, number, number, number];

export interface FilopodiaTrack {
  trackId: string;
  /** One row per frame the filopodium was found in, ascending. */
  rows: FilopodiumRow[];
}

export interface FilopodiaTrackOverview {
  containerId: string;
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** `frameIndex` of every frame of the video, ascending. A deleted frame
   *  leaves a gap in it. */
  frames: number[];
  tracks: FilopodiaTrack[];
  /** Outlines of all frames that belong to no track. */
  untracked: number;
}

const isRow = (v: unknown): v is FilopodiumRow =>
  Array.isArray(v) && v.length === 6 && v.every(n => Number.isFinite(n));

const positive = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

/** The response with malformed tracks and rows left out: one bad row must not
 *  take the canvas down. */
export function parseFilopodiaTrackOverview(
  containerId: string,
  data: unknown
): FilopodiaTrackOverview {
  const raw = (data ?? {}) as Record<string, unknown>;
  const tracks = (Array.isArray(raw.tracks) ? raw.tracks : []).flatMap(
    (t: unknown): FilopodiaTrack[] => {
      const { trackId, rows } = (t ?? {}) as Record<string, unknown>;
      const good = Array.isArray(rows) ? rows.filter(isRow) : [];
      return typeof trackId === 'string' && trackId && good.length > 0
        ? [{ trackId, rows: good }]
        : [];
    }
  );
  return {
    containerId,
    pixelSizeUm: positive(raw.pixelSizeUm),
    frameIntervalMs: positive(raw.frameIntervalMs),
    frames: (Array.isArray(raw.frames) ? raw.frames : []).filter(
      (f: unknown): f is number => Number.isInteger(f)
    ),
    tracks,
    untracked: positive(raw.untracked) ?? 0,
  };
}
