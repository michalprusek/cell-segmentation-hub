/**
 * The database rows a kymograph is built from: the container, its frames and
 * their polylines. A module of its own, so that the track index and the frame
 * plan can load them without importing `kymographService.ts`, which imports
 * both.
 */

import { prisma } from '../../db/prismaClient';
import { plausibleVideoScale } from '../export/mtScale';

export interface PolylineRecord {
  id: string;
  points?: Array<{ x: number; y: number }>;
  geometry?: string;
  trackId?: string;
  instanceId?: string;
  name?: string;
}

export function parsePolygons(json: string | null | undefined): PolylineRecord[] {
  if (!json) {
    return [];
  }
  try {
    const parsed = JSON.parse(json) as PolylineRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Raised by both frame loaders, so the two cannot drift apart. */
export const NO_FRAMES_ERROR =
  'No frames found for the given video container';

export const NOT_A_CONTAINER_ERROR =
  'videoContainerId does not refer to a video container';

/** What every code path needs about a frame: its identity, its position in
 *  the video, and the two timestamps the response-cache key is stamped with.
 *  Deliberately WITHOUT the polygons column — that is the expensive half, and
 *  is read separately and only when it is actually going to be looked at. */
export interface KymographFrameMeta {
  id: string;
  frameIndex: number | null;
  /** `Image.updatedAt`. */
  updatedAt: Date;
  /** `Segmentation.updatedAt`; null when the frame has no segmentation. */
  segmentationUpdatedAt: Date | null;
}

/** One frame of a prefetched container context. `polygonsJson` is kept RAW
 *  and parsed at most once, into `parsed`, on the first call that reads this
 *  frame's geometry: a 300-frame microtubule container carries ~30 MB of
 *  polygon JSON, and the static-line (untracked) path only ever reads the
 *  seed frame's copy. */
export interface KymographContextFrame extends KymographFrameMeta {
  polygonsJson: string | null;
  /** Memoised `parsePolygons(polygonsJson)` — populated on first read. */
  parsed?: PolylineRecord[];
}

/** The frame's polylines, parsed on the first call and memoised on the frame. */
export function contextFramePolylines(
  frame: KymographContextFrame
): PolylineRecord[] {
  frame.parsed ??= parsePolygons(frame.polygonsJson);
  return frame.parsed;
}

/**
 * Everything `buildKymograph` reads from the database for ONE video container.
 *
 * Every kymograph of a container needs the identical rows — the container
 * record and every frame's segmentation — and only the polyline geometry
 * differs between them. Loading it per call therefore re-fetched the same
 * ~30 MB of polygon JSON once per (microtubule x channel): the export of a
 * real 300-frame, 3-channel, 60-microtubule container issued 180 identical
 * pairs of queries and pulled 5.6 GB through Prisma, all of it decoded and
 * materialised on the single Node event loop (so it stalled the rest of the
 * API too). Callers that build many kymographs for one container load this
 * once and pass it to every call.
 */
export interface KymographContainerContext {
  container: {
    id: string;
    projectId: string;
    channels: unknown;
    pixelSizeUm: number | null;
    frameIntervalMs: number | null;
    /** `Image.frameTimesMs` (recorded clock, see video/frameClock.ts). */
    frameTimesMs: unknown;
    frameCount: number | null;
    /** Part of the response-cache key — covers the rest of the container row,
     *  notably the `channels` JSON. */
    updatedAt: Date;
  };
  /** Every frame of the container, frameIndex-ascending — including frames
   *  with no segmentation, which still contribute an image to sample. */
  frames: KymographContextFrame[];
}

/** The container row, validated as a video container. Shared by both entry
 *  points so the two see the same fields and raise the same error. */
export async function loadKymographContainerRow(
  videoContainerId: string
): Promise<KymographContainerContext['container']> {
  const row = await prisma.image.findUnique({
    where: { id: videoContainerId },
    select: {
      id: true,
      projectId: true,
      isVideoContainer: true,
      channels: true,
      pixelSizeUm: true,
      frameIntervalMs: true,
      frameTimesMs: true,
      frameCount: true,
      updatedAt: true,
    },
  });
  if (!row || !row.isVideoContainer) {
    throw new Error(NOT_A_CONTAINER_ERROR);
  }
  return {
    id: row.id,
    projectId: row.projectId,
    channels: row.channels,
    // A print resolution (a 72 dpi TIFF reads as 352.78 µm/px) is no
    // calibration: the same rule as the MT metrics sheets, so this video's
    // kymographs are in px, not ~4800x too fast in µm/s.
    pixelSizeUm: plausibleVideoScale(row.pixelSizeUm),
    frameIntervalMs: row.frameIntervalMs ?? null,
    frameTimesMs: row.frameTimesMs ?? null,
    frameCount: row.frameCount ?? null,
    updatedAt: row.updatedAt,
  };
}

/** Frame METADATA only — deliberately without `segmentation.polygons`. This
 *  query used to carry the polygons of every frame (56 MB, 459 ms, plus
 *  285 ms of event-loop-blocking JSON.parse on a real 300-frame container)
 *  purely to find one sibling polyline per frame. Everything needed to build
 *  the cache key is here, so a cache hit — and every static-line render — now
 *  costs ~8 ms of database time instead of ~745 ms. */
export async function loadFrameMetadata(
  videoContainerId: string
): Promise<KymographFrameMeta[]> {
  const rows = await prisma.image.findMany({
    where: { parentVideoId: videoContainerId },
    // The tie-break picks the row of a duplicated frame index: see
    // `fetchPolygonsByFrame` in kymographService.ts for the reason.
    orderBy: [{ frameIndex: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      frameIndex: true,
      updatedAt: true,
      segmentation: { select: { updatedAt: true } },
    },
  });
  if (rows.length === 0) {
    throw new Error(NO_FRAMES_ERROR);
  }
  return rows.map(row => ({
    id: row.id,
    frameIndex: row.frameIndex,
    updatedAt: row.updatedAt,
    segmentationUpdatedAt: row.segmentation?.updatedAt ?? null,
  }));
}

/**
 * Load the per-container rows `buildKymograph` needs, once, for a caller that
 * is about to build many kymographs of the same container.
 *
 * This one DOES pull every frame's polygons, unlike the metadata-only load
 * above, because the alternative is re-reading them per kymograph. It is the
 * right trade only for the bulk caller: with 180 builds over one container
 * the polygons are read once instead of 180 times, whereas the editor modal
 * builds a single kymograph and would rather not read them at all.
 *
 * The channel whitelist is NOT applied here: a context is channel-agnostic —
 * one load serves every channel of the container — so `buildKymograph`
 * applies it per call instead.
 */
export async function loadKymographContainerContext(
  videoContainerId: string
): Promise<KymographContainerContext> {
  const container = await loadKymographContainerRow(videoContainerId);

  const rows = await prisma.image.findMany({
    where: { parentVideoId: videoContainerId },
    // Same tie-break as `loadFrameMetadata`, for the same reason.
    orderBy: [{ frameIndex: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      frameIndex: true,
      updatedAt: true,
      segmentation: { select: { polygons: true, updatedAt: true } },
    },
  });
  if (rows.length === 0) {
    throw new Error(NO_FRAMES_ERROR);
  }

  return {
    container,
    frames: rows.map(row => ({
      id: row.id,
      frameIndex: row.frameIndex,
      updatedAt: row.updatedAt,
      segmentationUpdatedAt: row.segmentation?.updatedAt ?? null,
      polygonsJson: row.segmentation?.polygons ?? null,
    })),
  };
}
