/**
 * Client of the kymograph editor's API (`/api/kymographs`), its React Query
 * keys, and the cache updates its pages share.
 *
 * Invalidation is the caller's job: call `invalidateKymographSet` after every
 * set mutation. A `KymographSetConflictError` is never retried here or by a
 * caller: the set changed under the user's edits, so what happens next (reload
 * or keep editing) is the user's decision.
 */
import type { QueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import {
  KYMO_ERROR_CODES,
  type KymoAcceptSetRequest,
  type KymoConflictDetails,
  type KymoMeasuredTrajectory,
  type KymoPreviewRequestResult,
  type KymoRenderRequest,
  type KymoRenderResponse,
  type KymoSaveSetRequest,
  type KymoSetDto,
  type KymoTracksResponse,
  type KymoTrajectory,
  type KymoTrajectoryMetrics,
  type KymoVideoSummary,
  type KymographPreviewsUpdatedData,
} from '@/types/kymograph';

export const kymographKeys = {
  all: ['kymographs'] as const,
  videos: (projectId: string) => ['kymographs', 'videos', projectId] as const,
  tracks: (containerId: string) =>
    ['kymographs', 'tracks', containerId] as const,
  renders: (containerId: string, trackId: string) =>
    ['kymographs', 'render', containerId, trackId] as const,
  render: (containerId: string, trackId: string, body: KymoRenderRequest) =>
    ['kymographs', 'render', containerId, trackId, body] as const,
  transient: (body: TransientKymographRequest) =>
    ['kymographs', 'transient', body] as const,
};

/** Request timeout of a kymograph render. Mirrors `ML_KYMOGRAPH_TIMEOUT_MS` in
 *  `backend/src/services/kymographService.ts` and nginx's 600 s on `/api`. The
 *  axios instance's own default is 120 s (`TIMEOUTS.API_DEFAULT`), and the time
 *  a render waits for its turn on the ML service counts too, so the default
 *  would give up on a render that is merely queued. */
export const KYMO_RENDER_TIMEOUT_MS = 600_000;

/** Default width of the intensity band, 1…50 kymograph columns. Not the
 *  kymograph's line width: it is the thickness of the band rasterised
 *  perpendicular to a trajectory on the finished kymograph, and it also scales
 *  the background ring drawn around that band.
 *
 *  Raised 3 → 5 on 2026-09-01 at the user's request; must stay in step with
 *  `DEFAULT_INTENSITY_WIDTH` in `backend/src/services/kymographService.ts` and
 *  `intensity_width` in the ML `KymographRequest`, or the editor's opening view
 *  disagrees with what an export of the same microtubule reports. */
export const DEFAULT_INTENSITY_WIDTH = 5;

type KymographConflictCode =
  'KYMOGRAPH_SET_VERSION_CONFLICT' | 'KYMOGRAPH_SET_EXISTS';

/** The set changed on the server since the caller read it (or, on attach, the
 *  target track already has one). */
export class KymographSetConflictError extends Error {
  readonly code: KymographConflictCode;
  readonly details: KymoConflictDetails;

  constructor(code: KymographConflictCode, details: KymoConflictDetails) {
    super(code);
    this.name = 'KymographSetConflictError';
    this.code = code;
    this.details = details;
  }
}

/** Body of `POST /api/segmentation/kymograph`: the kymograph of one polyline of
 *  one frame, used only for a polyline that is not tracked. */
export interface TransientKymographRequest {
  videoContainerId: string;
  polylineId: string;
  frameIndex: number;
  sourceChannel: string;
  channelColor?: string;
  detectVelocity: boolean;
  intensityWidth?: number;
  lineWidth?: number;
  lineReduce?: 'mean' | 'max';
  minIntensityMinusBg?: number;
}

/** What that endpoint answers: `KymographServiceResult` of the backend. */
interface TransientKymographPayload {
  pngBase64: string;
  csvBase64: string | null;
  /** The sampled matrix as a 16-bit grayscale PNG and its range: present on an
   *  image-only answer, null (or absent from an older backend) otherwise. */
  rawPngBase64?: string | null;
  rawRange?: [number, number] | null;
  lengthPx: number;
  sourceChannel: string;
  /** The track the request was served for; null for an untracked polyline. */
  trackId?: string | null;
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  rowFrames: number[];
  kymobutlerWeights: string | null;
  /** Absent from a backend that predates flat-field correction. */
  flatFieldProfile?: string | null;
  tracks?: Array<KymoTrajectory & KymoTrajectoryMetrics>;
  filteredTrackCount: number;
  filteredDimTrackCount: number;
  unmeasuredTrackCount: number;
  velocityError?: string;
}

/** Strips the `{ success, data }` envelope of the backend's `ResponseHelper`. */
function unwrap<T>(res: { data: unknown }): T {
  const body = res.data as { data?: unknown } | null | undefined;
  return (body?.data ?? body) as T;
}

function isConflictCode(code: unknown): code is KymographConflictCode {
  return (
    code === KYMO_ERROR_CODES.setVersionConflict ||
    code === KYMO_ERROR_CODES.setExists
  );
}

/** Matched by the machine code, never by the message, and never by the status
 *  alone: other refusals are 409 as well, and a reload would not answer them
 *  (KYMOGRAPH_SET_ORPHANED: an orphan of the same microtubule holds the key,
 *  and only attaching or deleting it does). */
function rethrowConflict(err: unknown): never {
  const response = (
    err as {
      response?: {
        status?: number;
        data?: { code?: unknown; details?: KymoConflictDetails } | null;
      };
    } | null
  )?.response;
  const code = response?.data?.code;
  if (response?.status === 409 && isConflictCode(code)) {
    throw new KymographSetConflictError(
      code,
      response.data?.details ?? {
        currentVersion: null,
        set: null,
        geometryChanged: false,
      }
    );
  }
  throw err;
}

const segment = encodeURIComponent;

const videoPath = (containerId: string) =>
  `/kymographs/videos/${segment(containerId)}`;

const trackPath = (containerId: string, trackId: string) =>
  `${videoPath(containerId)}/tracks/${segment(trackId)}`;

const setPath = (containerId: string, trackId: string, channel: string) =>
  `${trackPath(containerId, trackId)}/sets/${segment(channel)}`;

const orphanPath = (setId: string) => `/kymographs/sets/${segment(setId)}`;

/** Address of the kymograph editor page. `track` opens a tracked microtubule;
 *  `polyline` with `frame` opens an untracked polyline, read-only. */
export function kymographEditorUrl(
  projectId: string,
  containerId: string,
  params: {
    track?: string;
    channel?: string;
    polyline?: string;
    frame?: number;
  } = {}
): string {
  const query = new URLSearchParams();
  for (const key of ['track', 'channel', 'polyline', 'frame'] as const) {
    const value = params[key];
    if (value !== undefined) query.append(key, String(value));
  }
  const search = query.toString();
  const path = `/kymographs/${segment(projectId)}/${segment(containerId)}`;
  return search ? `${path}?${search}` : path;
}

export async function listKymographVideos(
  projectId: string,
  signal?: AbortSignal
): Promise<KymoVideoSummary[]> {
  return unwrap(
    await apiClient.get(`/kymographs/projects/${segment(projectId)}/videos`, {
      signal,
    })
  );
}

export async function getKymographTracks(
  containerId: string,
  signal?: AbortSignal
): Promise<KymoTracksResponse> {
  return unwrap(
    await apiClient.get(`${videoPath(containerId)}/tracks`, { signal })
  );
}

/** How a render waits for the server's one ML slot: 'background' after every
 *  editor request (`kymographMlGate.ts`), for an image asked for ahead of
 *  being opened. A render the kymograph store answers never waits. */
export interface KymoRenderOptions {
  priority?: 'background';
}

export async function renderKymographTrack(
  containerId: string,
  trackId: string,
  body: KymoRenderRequest,
  signal?: AbortSignal,
  options: KymoRenderOptions = {}
): Promise<KymoRenderResponse> {
  return unwrap(
    await apiClient.post(`${trackPath(containerId, trackId)}/render`, body, {
      signal,
      timeout: KYMO_RENDER_TIMEOUT_MS,
      ...(options.priority ? { params: { priority: options.priority } } : {}),
    })
  );
}

/** The kymograph of an untracked polyline, in the shape of a track render. Such
 *  a kymograph is never saved, hence no set and no geometry hash. */
export async function renderTransientKymograph(
  body: TransientKymographRequest,
  signal?: AbortSignal
): Promise<KymoRenderResponse> {
  const res = unwrap<TransientKymographPayload>(
    await apiClient.post('/segmentation/kymograph', body, {
      signal,
      timeout: KYMO_RENDER_TIMEOUT_MS,
    })
  );
  const detected = body.detectVelocity;
  return {
    containerId: body.videoContainerId,
    trackId: res.trackId ?? null,
    channel: res.sourceChannel,
    mode: detected ? 'auto' : 'image',
    pngBase64: res.pngBase64,
    csvBase64: res.csvBase64,
    rawPngBase64: res.rawPngBase64 ?? null,
    rawRange: res.rawRange ?? null,
    nColumns: res.lengthPx,
    frames: res.rowFrames,
    pixelSizeUm: res.pixelSizeUm,
    frameIntervalMs: res.frameIntervalMs,
    trajectoriesOrigin: detected ? 'auto' : 'none',
    set: null,
    trajectories: detected ? (res.tracks ?? []).map(toMeasured) : [],
    filteredTrackCount: res.filteredTrackCount,
    filteredDimTrackCount: res.filteredDimTrackCount,
    unmeasuredTrackCount: res.unmeasuredTrackCount,
    velocityError: res.velocityError ?? null,
    detection: detected
      ? {
          kymobutlerWeights: res.kymobutlerWeights,
          intensityWidth: body.intensityWidth ?? DEFAULT_INTENSITY_WIDTH,
          minIntensityMinusBg: body.minIntensityMinusBg ?? 0,
        }
      : null,
    geometryHash: null,
    flatFieldProfile: res.flatFieldProfile ?? null,
  };
}

function toMeasured({
  id,
  source,
  points,
  ...metrics
}: KymoTrajectory & KymoTrajectoryMetrics): KymoMeasuredTrajectory {
  return { id, source, points, metrics };
}

// The set mutations take no AbortSignal: leaving the page is no reason not to
// store what the user asked for.

export async function saveKymographSet(
  containerId: string,
  trackId: string,
  channel: string,
  body: KymoSaveSetRequest
): Promise<KymoSetDto> {
  return unwrap(
    await apiClient
      .put(setPath(containerId, trackId, channel), body)
      .catch(rethrowConflict)
  );
}

/** The set a mutation by (track, channel) was built on. Its id goes with the
 *  version: a set deleted and made again on the same key starts at version 1
 *  again, and the server tells the two apart by the id only. */
export type KymoSetSeen = Pick<KymoSetDto, 'id' | 'version'>;

/** Reverts a microtubule to its automatic trajectories. */
export async function deleteKymographSet(
  containerId: string,
  trackId: string,
  channel: string,
  seen: KymoSetSeen
): Promise<void> {
  await apiClient
    .delete(setPath(containerId, trackId, channel), {
      params: { expectedVersion: seen.version, expectedSetId: seen.id },
    })
    .catch(rethrowConflict);
}

/** Confirms a set whose microtubule changed under it, on the geometry of the
 *  render the user looked at (`expectedGeometryHash`, that render's
 *  `geometryHash`). */
export async function acceptKymographSet(
  containerId: string,
  trackId: string,
  channel: string,
  seen: KymoSetSeen,
  expectedGeometryHash: string | null
): Promise<KymoSetDto> {
  const body: KymoAcceptSetRequest = {
    expectedVersion: seen.version,
    expectedSetId: seen.id,
    expectedGeometryHash,
  };
  return unwrap(
    await apiClient
      .post(`${setPath(containerId, trackId, channel)}/accept`, body)
      .catch(rethrowConflict)
  );
}

/** Gives an orphaned set to a microtubule of the same video. */
export async function attachKymographSet(
  setId: string,
  trackId: string,
  expectedVersion: number
): Promise<KymoSetDto> {
  return unwrap(
    await apiClient
      .post(`${orphanPath(setId)}/attach`, { trackId, expectedVersion })
      .catch(rethrowConflict)
  );
}

export async function deleteKymographSetById(
  setId: string,
  expectedVersion: number
): Promise<void> {
  await apiClient
    .delete(orphanPath(setId), { params: { expectedVersion } })
    .catch(rethrowConflict);
}

/** Asks the server to render the previews this channel is missing. */
export async function requestKymographPreviews(
  containerId: string,
  channel: string
): Promise<KymoPreviewRequestResult> {
  return unwrap(
    await apiClient.post(`${videoPath(containerId)}/previews`, { channel })
  );
}

/** Puts freshly rendered previews into the cached track list of their video.
 *  Tracks the message does not name keep their reference, so their cards do not
 *  re-render. The list is read again only if it is being read right now: that
 *  answer may be older than the previews, and the server does not send these
 *  previews again. */
export function applyKymographPreviewUpdate(
  queryClient: QueryClient,
  data: KymographPreviewsUpdatedData
): void {
  const queryKey = kymographKeys.tracks(data.containerId);
  const urls = new Map(data.previews.map(p => [p.trackId, p.previewUrl]));
  queryClient.setQueryData<KymoTracksResponse>(
    queryKey,
    cached =>
      cached && {
        ...cached,
        tracks: cached.tracks.map(track => {
          const url = urls.get(track.trackId);
          if (url === undefined) return track;
          return {
            ...track,
            previews: {
              ...track.previews,
              [data.channel]: { url, ready: true },
            },
          };
        }),
      }
  );

  const query = queryClient.getQueryCache().find({ queryKey });
  if (query?.state.fetchStatus !== 'fetching') return;
  if (query.state.data !== undefined) {
    void queryClient.invalidateQueries({ queryKey }); // restarts the request
  } else {
    // React Query does not restart a first load, so this waits for it. One
    // more read answers every message that came meanwhile.
    query.promise?.then(
      () =>
        queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false }),
      () => undefined
    );
  }
}

/** Marks everything a set mutation changed as out of date. The renders are only
 *  marked: refetching them would reload the working set under the user, and the
 *  next visit of that microtubule fetches the invalidated query anyway. */
export function invalidateKymographSet(
  queryClient: QueryClient,
  keys: { projectId: string; containerId: string; trackId: string }
): void {
  void queryClient.invalidateQueries({
    queryKey: kymographKeys.tracks(keys.containerId),
  });
  void queryClient.invalidateQueries({
    queryKey: kymographKeys.videos(keys.projectId),
  });
  void queryClient.invalidateQueries({
    queryKey: kymographKeys.renders(keys.containerId, keys.trackId),
    refetchType: 'none',
  });
}
