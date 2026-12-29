import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import {
  Profile,
  UpdateProfile,
  isProjectType,
  type ProjectType,
  type ProjectImage,
  type SegmentationStatus,
  type AdminUserListResult,
  type User,
} from '@/types';
import { logger } from '@/lib/logger';
import config from '@/lib/config';
import {
  isVideoTrackingState,
  type VideoTrackingEntry,
} from '@/types/videoTracking';
import {
  parseFilopodiaTrackOverview,
  type FilopodiaTrackOverview,
} from '@/types/filopodiaTracks';
import { TIMEOUTS, FILE_LIMITS, videoUploadTimeoutMs } from '@/lib/constants';
import { retryWithBackoff, RETRY_CONFIGS } from '@/lib/retryUtils';
import {
  chunkFiles,
  processChunksWithConcurrency,
  DEFAULT_CHUNKING_CONFIG,
  ChunkProgress,
  ChunkedUploadResult,
  validateFiles,
} from '@/lib/uploadUtils';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  username?: string;
  /**
   * UI language the client resolved for this visitor (explicit pick, else
   * browser preference). The server persists it as the new profile's
   * `preferredLang`; without it every new account would fall back to the
   * column default regardless of what the user is actually reading.
   */
  preferredLang?: string;
  consentToMLTraining?: boolean;
  consentToAlgorithmImprovement?: boolean;
  consentToFeatureDevelopment?: boolean;
}

export interface AuthResponse {
  // Tokens live in httpOnly cookies set by the server — never in the body.
  // The client only ever sees the user payload.
  user: {
    id: string;
    email: string;
    username?: string;
  };
  /**
   * True when the server requires a verified e-mail before sign-in: the
   * account was created but NO session was opened.
   */
  requiresEmailVerification?: boolean;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  created_at: string;
  updated_at: string;
  user_id: string;
  image_count?: number;
  // "All annotations in the project have been reviewed and passed."
  verified?: boolean;
  // µm per pixel for the whole project; null = not calibrated. Kept distinct
  // from undefined and from 0 — every consumer refuses to compute rather than
  // guess a scale.
  //
  // NOTE this interface is a SECOND `Project`, alongside the one in
  // `@/types`; `mapProjectFields` returns this one while most components use
  // that one, so a field has to be declared in BOTH or it type-errors at
  // whichever call site reads the other. Same shape as the `Polygon` type
  // proliferation recorded in CLAUDE.md; not unified here because that touches
  // every consumer.
  pixelSizeUm?: number | null;
  // The segmentation model this project runs, or null for "never chosen"
  // (resolve with `resolveProjectModel`, which answers with the most accurate
  // model compatible with the project's type). Declared in BOTH `Project`
  // interfaces for the reason above.
  segmentationModel?: string | null;
  /** Whether the CALLER owns this project, as opposed to having it shared with
   *  them. Owner-only writes are title, description, type and model; a shared
   *  annotator may still segment, annotate and set `verified`. Absent on
   *  response surfaces that do not carry it — treat absent as "unknown", not
   *  as "not owned", or a slow first render would flash a read-only header at
   *  the owner. */
  isOwned?: boolean;
  // Per-user folder placement: a folder id, or null for the caller's root.
  // Declared here as well as in `@/types` for exactly the reason above —
  // `mapProjectFields` fills it, and `useProjectData` reads it off THIS
  // interface.
  folderId?: string | null;
  /** The card picture: the versioned preview of the first image the project
   *  grid shows, or null for an empty project. Declared in both `Project`
   *  interfaces, and listed in `mapProjectFields`, for the reasons above. */
  previewUrl?: string | null;
}

/**
 * Wire-format DTO returned by `mapImageFields()` — snake_case fields,
 * narrower status union, all timestamps as ISO strings. Used internally by
 * `apiClient` for REST normalization. Components should prefer the
 * camelCase domain `ProjectImage` from `@/types`, which is a superset and
 * the de-facto canonical type (18+ consumers).
 */
export interface ProjectImageDTO {
  id: string;
  name: string;
  project_id: string;
  user_id: string;
  url?: string;
  image_url: string;
  thumbnail_url?: string;
  displayUrl?: string;
  width?: number | null;
  height?: number | null;
  /** Versioned grid preview (image + segmentation). */
  previewUrl?: string;
  segmentation_status:
    'pending' | 'processing' | 'completed' | 'failed' | 'no_segmentation';
  created_at: string;
  updated_at: string;
}

// Using unified retry system from retryUtils
// Legacy exponentialBackoff replaced with retryWithBackoff for consistency

export interface SegmentationRequest {
  imageId: string;
  model?: string;
  threshold?: number;
}

import type { PolygonPartClass } from '@/lib/segmentation';
import type {
  ChannelAnswer,
  ChannelInspection,
  EssayJob,
  EssayJobOptions,
} from '@/types/essays';
import type { FlatFieldUploadOutcome } from '@/lib/flatField';

/** One microtubule type-label in a project's palette (SSOT for name + colour).
 *  A polyline references it by `id` via its `mtType` field. */
export interface MTTypeLabel {
  id: string;
  name: string;
  color: string;
}

export interface SegmentationPolygon {
  id: string;
  points: Array<{ x: number; y: number }>;
  type: 'external' | 'internal';
  class?: string;
  parentIds?: string[]; // For tracking hierarchy
  confidence?: number;
  area?: number;
  geometry?: 'polygon' | 'polyline'; // absent = 'polygon' (backward compat)
  /** Semantic class of the shape: a sperm polyline part, the spheroid
   *  disintegration 'core', or a neurite/soma class. Shared with the editor's
   *  `PolygonPartClass` so the wire type cannot narrow below what the backend
   *  actually sends — it was `SpermPartClass` while 'core' was already on the
   *  wire, and a neuron class would have been the second such mismatch. */
  partClass?: PolygonPartClass;
  instanceId?: string; // Groups polylines into instances, e.g. 'sperm_1'
  /** Cross-frame microtubule track ID populated by backend tracker after a
   *  video container's batch finishes segmentation. Sibling polylines for
   *  the same MT share the same value across frames. Used by the editor
   *  for stable colour-coding. */
  trackId?: string;
  /** Human-friendly label set in the editor. Mirrored across sibling
   *  frames by the BE on save when the polyline carries a trackId. */
  name?: string;
  /** Microcapsule completeness flag: `false` when the capsule is cut off by
   *  the image border. Drives grey rendering in the editor and exclusion from
   *  metrics. Absent for other project types. */
  complete?: boolean;
  /** User-assigned microtubule type-label id (references the project's
   *  `mtTypeLabels` palette). Set/cleared via the tracks/type endpoint. */
  mtType?: string;
  /** Which soma this neurite belongs to, as the `id` of that soma's polygon.
   *  Neurite projects only; registered in OPTIONAL_POLYGON_FIELDS. */
  somaId?: string;
  /** A microtubule copied here from another image: the `instanceId` of what it is
   *  a copy of. The server writes it; a save only has to carry it back. */
  copyOf?: string;
  /** MEDUSA (filopodia): index of the growth cone this filopodium was found
   *  in, within its frame. Registered in OPTIONAL_POLYGON_FIELDS. */
  coneIndex?: number;
  /** MEDUSA (filopodia): a tiling seam cut this outline during inference. */
  seamCut?: boolean;
}

/** What a propagate to other images can do to one of them (see the server's
 *  `PropagateTargetResult`). */
const PROPAGATE_OUTCOMES = [
  'changed',
  'unchanged',
  'original',
  'segmented',
  'size_differs',
  'missing',
  'busy',
  'unreadable',
  'conflict',
  'failed',
] as const;

export interface PropagateTargetResult {
  targetId: string;
  outcome: (typeof PROPAGATE_OUTCOMES)[number];
  /** The rows that hold the microtubules now, written or already: the picture
   *  itself, or the frames of a video. */
  imageIds: string[];
  /** Frames of a video left alone (another size, or unreadable). */
  skippedFrames: number;
  /** Microtubules left alone, because this is where they come from. */
  skippedOriginals: number;
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** What a track op did to the frame the editor shows: the server version it
 *  read and the one it wrote (ISO strings). The editor adopts `after` as its
 *  save precondition only when `before` is the version it holds. */
export interface WatchedFrameVersion {
  imageId: string;
  before: string;
  after: string;
}

/** A well-formed `watchedFrame` from a response, or undefined. */
function readWatchedFrame(raw: unknown): WatchedFrameVersion | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const w = raw as Record<string, unknown>;
  return typeof w.imageId === 'string' &&
    typeof w.before === 'string' &&
    typeof w.after === 'string'
    ? { imageId: w.imageId, before: w.before, after: w.after }
    : undefined;
}

export interface SegmentationResultData {
  polygons: SegmentationPolygon[];
  imageWidth?: number;
  imageHeight?: number;
  modelUsed?: string;
  thresholdUsed?: number;
  confidence?: number;
  processingTime?: number;
  createdAt?: string;
  updatedAt?: string;
  /** Set by a SAVE onto a frame whose segmentation channel is one picture
   *  stamped onto the whole container (`ChannelMeta.staticSource`): the server
   *  copied this frame's annotation onto these sibling frames, so their cached
   *  segmentations are stale. Ids rather than a count because the server writes
   *  only the frames the channel covers and whose alignment shift it knows —
   *  "every frame of the container" would be a claim about rows it never
   *  touched. Absent on every other response. */
  staticShare?: { frameIds: string[] };
  /** The sibling frames a propagated rename / reclassify / track delete
   *  rewrote; their cached copies are stale (see the editor's onSave). */
  propagated?: { frameIds: string[] };
}

export interface SegmentationResult {
  id: string;
  imageId: string;
  polygons: SegmentationPolygon[];
  model: string;
  threshold: number;
  confidence?: number;
  processingTime?: number;
  imageWidth: number;
  imageHeight: number;
  status: SegmentationStatus;
  createdAt: string;
  updatedAt: string;
}

/** Actual shape returned by POST /api/segmentation/batch — the
 *  controller wraps each image's outcome in this envelope and returns
 *  HTTP 200 even when EVERY image failed. The previous typing claimed
 *  `SegmentationResult` (a single result) which let the FE silently
 *  treat all-failed batches as successes (false-green toast). */
export interface BatchSegmentationResult {
  successful: number;
  failed: number;
  results: Array<{
    imageId: string;
    success: boolean;
    error?: string;
    result?: SegmentationResult;
  }>;
}

export interface QueueItem {
  id: string;
  imageId: string;
  projectId: string;
  model: string;
  threshold: number;
  priority: number;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  error?: string;
}

/** `GET /users/dashboard-stats`: the dashboard's four totals. */
export interface DashboardStats {
  /** Owned projects plus accepted shares: the dashboard's project list. */
  projectCount: number;
  /** Gallery rows (images and video frames, never a video container). */
  imageCount: number;
  /** Of those, segmentation status `completed` or `segmented`. */
  processedImageCount: number;
  /** Of those, created at or after the `since` the caller sent. */
  uploadedSinceCount: number;
}

export interface QueueStats {
  total: number;
  queued: number;
  processing: number;
  completed: number;
  failed: number;
}

export interface AddToQueueResponse {
  queueItem: QueueItem;
  message: string;
}

export interface BatchQueueResponse {
  queuedCount: number;
  queueItems: QueueItem[];
  message: string;
}

/**
 * What "Add channel" alignment achieved, per frame handed to the aligner.
 * Mirrors `ChannelAlignmentSummary` in the backend's `addChannelService.ts`.
 *
 * A frame is never dropped: an estimate the phase correlation cannot trust
 * becomes a no-op and the frame is stored unshifted. So `frames` says how many
 * were processed and only `shifted` says how many were actually registered.
 */
export type AlignReason =
  | 'ok'
  | 'low_confidence'
  | 'implausible_shift'
  | 'shape_mismatch'
  | 'unreported';

export interface ChannelAlignmentSummary {
  /** Frames handed to the aligner (target frames × source channels). */
  frames: number;
  /** Frames that received a non-zero translation. */
  shifted: number;
  /** Frames with a zero shift whose confidence was too low to trust. Legacy
   *  bucket — see `reasons`. */
  rejected: number;
  /** Frames with a trusted zero shift: already aligned, or a peak rejected as
   *  implausibly large. Legacy bucket — `reasons` separates the two. */
  zeroShift: number;
  /** `rejected / frames`, 0..1. Legacy; prefer `failedFraction`. */
  rejectedFraction: number;
  /**
   * How many frames ended on each outcome. OPTIONAL: a backend that predates
   * the reason field omits this and every field below it, so a newer frontend
   * talking to an older backend must fall back to the legacy counts.
   */
  reasons?: Record<AlignReason, number>;
  /** Frames NOT registered (low confidence + implausible peak + shape
   *  mismatch). */
  failed?: number;
  /** `failed / frames`, 0..1. Fall back to `rejectedFraction` when absent. */
  failedFraction?: number;
  /** Which failure dominated — drives the cause-specific warning. */
  dominantFailure?: AlignReason | null;
  /** Peak-to-background confidence spread across the frames. */
  confidence: { min: number; median: number; max: number } | null;
  /** Largest translation applied, per axis (absolute pixels). */
  maxAbsShift: { dy: number; dx: number };
}

export interface ApiKeySummary {
  id: string;
  name: string;
  /** `sseg_` plus the first four characters; enough to tell keys apart. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

/**
 * How a channel choice travels: one name as `channel` (read this channel
 * instead of the default), a list as `channels` (merge these into the image
 * that is segmented). An empty list is no choice at all.
 */
function channelFields(channel: string | string[] | undefined): {
  channel?: string;
  channels?: string[];
} {
  if (Array.isArray(channel)) {
    return channel.length > 0 ? { channels: channel } : {};
  }
  return channel ? { channel } : {};
}

class ApiClient {
  private instance: AxiosInstance;
  private baseURL: string;

  constructor(baseURL: string = config.apiBaseUrl) {
    this.baseURL = baseURL;
    this.instance = axios.create({
      baseURL,
      timeout: TIMEOUTS.API_DEFAULT,
      headers: {
        'Content-Type': 'application/json',
      },
      // Send the httpOnly auth cookies on every request. This is the only
      // transport for the access/refresh tokens since the cookie cutover —
      // there is no Authorization header any more.
      withCredentials: true,
    });

    // Response interceptor to handle token refresh
    this.instance.interceptors.response.use(
      response => response,
      async error => {
        const originalRequest = error.config;

        // Don't try to refresh tokens for auth endpoints (login, register, refresh)
        const isAuthEndpoint =
          originalRequest?.url?.includes('/auth/login') ||
          originalRequest?.url?.includes('/auth/register') ||
          originalRequest?.url?.includes('/auth/refresh');

        if (
          error.response?.status === 401 &&
          !originalRequest._retry &&
          !isAuthEndpoint
        ) {
          originalRequest._retry = true;

          // The init profile probe sets `X-Suppress-Auth-Events` so a
          // stale-hint/expired session on cold load is handled silently — no
          // "session expired" toast, no redirect, and the failed-refresh is a
          // debug log, not an error (it's an expected outcome there, not a bug).
          const suppressAuthEvents =
            originalRequest?.headers?.['X-Suppress-Auth-Events'] === '1';

          try {
            // The httpOnly refresh_token cookie is sent automatically; this
            // re-mints the access_token cookie. No token handling here.
            logger.debug('🔄 Attempting token refresh...');
            await this.refreshAccessToken();
            // Retry the original request — the new access_token cookie rides
            // along automatically.
            return this.instance(originalRequest);
          } catch (refreshError) {
            if (suppressAuthEvents) {
              logger.debug(
                'Token refresh failed during init probe',
                refreshError
              );
            } else {
              logger.error(
                'Token refresh failed, forcing logout:',
                refreshError
              );
            }
            // Fall through to signed-out handling below.
          }

          // Refresh failed → the session is unrecoverable.
          //
          // Note: this is reached for the POST /export/.../download-token
          // endpoint too. A previous version of this file tried to
          // special-case that endpoint to avoid logging the user out on
          // export failures, but that caused an infinite-loop bug: the
          // useSharedAdvancedExport hook would retry forever because its
          // useEffect re-fires whenever the download state changes, and
          // there was no auth-driven unmount to break the loop.
          if (!suppressAuthEvents) {
            logger.debug('🔒 Authentication failed - signing out');
            this.handleSignedOut();
          }

          return Promise.reject(error);
        }

        // Handle retryable errors (429, 502, 503, 504) with unified retry system.
        //
        // `_retryingStatus` is load-bearing, not defensive. The retry below
        // re-issues through `this.instance`, so the re-issued request's own
        // failure comes back through THIS interceptor. Without a marker each
        // retried 429 opened its own retryWithBackoff, and because a nested
        // loop fires its first attempt with no delay, the recursion descended
        // as fast as the network allowed before any backoff applied. One click
        // on Start Export against an already-running export produced ~1250
        // requests in about thirteen seconds (production, 2026-08-20) — an
        // amplifier that fires precisely when the server has said "too many
        // requests" or "unavailable".
        //
        // The marker rides on the request config, which axios carries across a
        // re-issue; that is the same mechanism the 401 branch above uses for
        // `_retry`. A marked request rejects straight through, so the ONE
        // outer loop owns the schedule and the attempt count means what
        // RETRY_ATTEMPTS.API says it means.
        const retryableStatuses = [429, 502, 503, 504];
        if (
          error.response?.status &&
          retryableStatuses.includes(error.response.status) &&
          originalRequest &&
          !originalRequest._retryingStatus
        ) {
          originalRequest._retryingStatus = true;
          const status = error.response.status;
          const result = await retryWithBackoff(
            () => this.instance(originalRequest),
            {
              ...RETRY_CONFIGS.api,
              shouldRetry: (err, attempt) => {
                const errorWithResponse = err as {
                  response?: { status: number };
                };
                return (
                  retryableStatuses.includes(
                    errorWithResponse.response?.status || 0
                  ) && attempt < 3
                );
              },
              onRetry: (err, attempt, nextDelay) => {
                const statusText =
                  {
                    429: 'Rate limited',
                    502: 'Bad gateway',
                    503: 'Service unavailable',
                    504: 'Gateway timeout',
                  }[status] || 'Server error';

                logger.warn(
                  `🔄 ${statusText} (${status}), retrying in ${Math.round(nextDelay)}ms (attempt ${attempt}/3)`
                );
              },
            }
          );

          if (result.success) {
            return result.data;
          }
          throw result.error;
        }

        return Promise.reject(error);
      }
    );
  }

  /**
   * Surface a signed-out state when the session is unrecoverable (a 401 that
   * even a token refresh couldn't fix). The server already cleared/expired
   * the auth cookies; here we just notify the app and route to sign-in.
   * Cookies are httpOnly, so there is nothing for the client to clear.
   */
  private handleSignedOut(): void {
    if (typeof window === 'undefined') {
      return;
    }

    import('./authEvents')
      .then(({ authEventEmitter }) => {
        authEventEmitter.emit({
          type: 'token_expired',
          data: {
            message: 'Session expired',
            description: 'Your session has expired. Please sign in again.',
          },
        });
      })
      .catch(err => {
        logger.error('Failed to emit auth event', err);
      });

    if (
      window.location.pathname !== '/sign-in' &&
      window.location.pathname !== '/sign-up' &&
      !window.location.pathname.startsWith('/public') &&
      !window.location.pathname.startsWith('/share')
    ) {
      setTimeout(() => {
        window.location.replace('/sign-in');
      }, 50);
    }
  }

  // Auth methods
  /**
   * Authenticates a user with email and password
   * @param {string} email - User's email address
   * @param {string} password - User's password
   * @param {boolean} rememberMe - Whether to persist the session (controls
   *   the refresh-cookie Max-Age server-side)
   * @returns {Promise<AuthResponse>} The authenticated user (tokens are set
   *   as httpOnly cookies by the server, not returned in the body)
   * @throws {Error} If authentication fails or network error occurs
   * @example
   * const response = await apiClient.login('user@example.com', 'securePass123', true);
   */
  async login(
    email: string,
    password: string,
    rememberMe: boolean = true
  ): Promise<AuthResponse> {
    const response = await this.instance.post('/auth/login', {
      email,
      password,
      rememberMe,
    });

    // The server set the access/refresh tokens as httpOnly cookies. The body
    // carries only the user — there are no tokens to extract or store.
    const backendData = response.data.data || response.data;
    const { user } = backendData;

    return { user };
  }

  /**
   * Registers a new user account
   * @param {RegisterRequest} request - Registration details
   * @param {string} request.email - User's email address
   * @param {string} request.password - User's password
   * @param {string} [request.username] - Optional username
   * @param {boolean} [request.consentToMLTraining] - Consent for ML training
   * @param {string} [preferredLang] - Client-resolved UI language, stored as
   *   the new profile's `preferredLang`
   * @returns {Promise<AuthResponse>} The newly registered user (tokens are
   *   set as httpOnly cookies by the server, not returned in the body)
   * @throws {Error} If registration fails or email already exists
   * @example
   * const response = await apiClient.register({
   *   email: 'newuser@example.com',
   *   password: 'securePass123',
   *   username: 'newuser'
   * });
   */
  async register(
    email: string,
    password: string,
    username?: string,
    consentOptions?: {
      consentToMLTraining?: boolean;
      consentToAlgorithmImprovement?: boolean;
      consentToFeatureDevelopment?: boolean;
    },
    preferredLang?: string
  ): Promise<AuthResponse> {
    const response = await this.instance.post('/auth/register', {
      email,
      password,
      username,
      ...consentOptions,
      ...(preferredLang ? { preferredLang } : {}),
    });

    // Registration logs the user in via httpOnly cookies set by the server -
    // unless the server requires e-mail verification first. The body carries
    // the user and that flag, never a token.
    const backendData = response.data.data || response.data;
    const { user, requiresEmailVerification } = backendData;

    return {
      user,
      requiresEmailVerification: requiresEmailVerification === true,
    };
  }

  async logout(): Promise<void> {
    try {
      // The refresh_token cookie is sent automatically; the server revokes
      // the session and clears both auth cookies via Set-Cookie.
      await this.instance.post('/auth/logout');
    } catch (error) {
      logger.error('Logout error:', error);
    }
  }

  private refreshPromise: Promise<void> | null = null;

  async refreshAccessToken(): Promise<void> {
    // Deduplicate concurrent refresh attempts — all callers share one in-flight request
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this._doRefresh();
    try {
      await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async _doRefresh(): Promise<void> {
    // The backend route is /auth/refresh-token (see authRoutes.ts). A
    // stale /auth/refresh URL used to fall through to the `router.use(
    // authenticate)` catch-all below the POST routes, which returned 401
    // because the request carried an already-expired access token —
    // meaning the refresh flow was permanently broken and every
    // mid-session token expiry forced a full logout. Use the canonical
    // path. The backend also keeps a /refresh alias for safety.
    //
    // The refresh_token cookie (Path=/api/auth) is sent automatically; the
    // server rotates it and re-mints the access_token cookie via Set-Cookie.
    // There is nothing to read from the response body. A 401 here (missing or
    // expired refresh cookie) rejects, which the response interceptor treats
    // as an unrecoverable session.
    await this.instance.post('/auth/refresh-token');
  }

  async uploadAvatar(
    imageFile: File,
    cropData?: { x: number; y: number; width: number; height: number }
  ): Promise<{ avatarUrl: string; message: string }> {
    // Validate cropData dimensions if provided
    if (cropData) {
      if (cropData.width <= 0 || cropData.height <= 0) {
        throw new Error(
          'Invalid crop dimensions: width and height must be positive'
        );
      }
      if (cropData.x < 0 || cropData.y < 0) {
        throw new Error('Invalid crop position: x and y must be non-negative');
      }
    }

    const formData = new FormData();
    formData.append('image', imageFile);
    if (cropData) {
      formData.append('cropData', JSON.stringify(cropData));
    }

    const response = await this.instance.post('/auth/avatar', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });

    return this.extractData(response);
  }

  /**
   * Submit an in-app bug report or feature request. The optional
   * `attachment` is sent as multipart/form-data; backend caps it at
   * 5 MB and image/png|jpeg.
   */
  async submitFeedback(
    data: { type: 'bug' | 'feature'; title: string; body: string },
    attachment?: File,
    onUploadProgress?: (progressPercent: number) => void
  ): Promise<{
    id: string;
    emailQueued: boolean;
    attachmentStored?: boolean;
  }> {
    const formData = new FormData();
    formData.append('type', data.type);
    formData.append('title', data.title);
    formData.append('body', data.body);
    if (attachment) {
      // Normalize the filename (NFC) so accented characters survive the
      // multipart boundary — same guard as uploadVideo.
      const normalizedName = attachment.name.normalize('NFC');
      const payload =
        normalizedName !== attachment.name
          ? new File([attachment], normalizedName, {
              type: attachment.type,
              lastModified: attachment.lastModified,
            })
          : attachment;
      formData.append('attachment', payload);
    }

    const response = await this.instance.post('/feedback', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      // The attachment can be a multi-GB video/ND2 that takes a long time
      // to push over the wire — disable the client timeout (0 = no timeout)
      // so a slow but healthy upload isn't aborted mid-stream.
      timeout: 0,
      onUploadProgress: progressEvent => {
        if (onUploadProgress && progressEvent.total) {
          onUploadProgress(
            Math.round((progressEvent.loaded * 100) / progressEvent.total)
          );
        }
      },
    });

    return this.extractData(response);
  }

  // Helper method to extract data from backend response structure
  private extractData<T>(
    response: AxiosResponse<{ success: boolean; data: T; message?: string } | T>
  ): T {
    // Handle backend response structure: { success: true, data: actualData }
    const responseData = response.data as unknown;
    if (
      responseData &&
      typeof responseData === 'object' &&
      'success' in responseData &&
      'data' in responseData
    ) {
      return (responseData as { success: boolean; data: T; message?: string })
        .data;
    }
    // Fallback for direct data responses
    return response.data as T;
  }

  // Helper method to map backend project fields to frontend expectations
  private mapProjectFields(project: Record<string, unknown>): Project {
    // Defensive: validate type against the known enum, default to 'spheroid'
    // for legacy records or corrupt rows.
    const typeValue: ProjectType = isProjectType(project.type)
      ? project.type
      : 'spheroid';

    const result: Project = {
      id: project.id as string,
      name: (project.title as string) || (project.name as string), // Map title -> name
      description: project.description as string | undefined,
      type: typeValue,
      created_at:
        (project.createdAt as string) || (project.created_at as string),
      updated_at:
        (project.updatedAt as string) || (project.updated_at as string),
      user_id: (project.userId as string) || (project.user_id as string),
      // Listed HERE or it never reaches a component: this mapper is
      // enumerative, which is the "FE mapper strips field" pattern in
      // CLAUDE.md. `null` is preserved as null — it means "not calibrated" and
      // must not collapse to undefined, which reads as "not sent".
      pixelSizeUm:
        typeof project.pixelSizeUm === 'number' ? project.pixelSizeUm : null,
      // Same enumerative-mapper hazard as `pixelSizeUm` above: unlisted here,
      // the column exists, the API sends it, and the picker still shows the
      // default forever. `null` is preserved rather than collapsed to
      // undefined — it means "never chosen, follow the type's default", which
      // the resolver acts on.
      segmentationModel:
        typeof project.segmentationModel === 'string'
          ? project.segmentationModel
          : null,
    };

    // Tri-state, like `folderId` and `verified` above: copied when present
    // (including an explicit `false`), left absent otherwise so a caller can
    // tell "not owned" from "this response surface does not say".
    if (project.isOwned !== undefined) {
      result.isOwned = project.isOwned as boolean;
    }

    // Add optional fields only if they exist
    const imageCount =
      (project.imageCount as number) ||
      (project._count as { images?: number })?.images;
    if (imageCount !== undefined) {
      result.image_count = imageCount;
    }

    // Per-user folder placement. Backend returns `folderId: string | null`
    // on each project; the FE always reads the canonical camelCase name. We
    // explicitly copy `null` (not just truthy values) so callers can
    // distinguish "at root" (folderId === null) from "not loaded yet"
    // (folderId === undefined).
    if (project.folderId !== undefined) {
      result.folderId = (project.folderId as string | null) ?? null;
    }

    // Annotation-review flag, set by the owner OR by any annotator the
    // project is shared with. Same tri-state contract as `folderId` above:
    // an explicit `false` is copied (a project deliberately un-verified),
    // while an absent field stays absent, so a caller can tell "not
    // verified" from "this response surface doesn't carry the field yet".
    if (project.verified !== undefined) {
      result.verified = project.verified as boolean;
    }

    // Dashboard card picture. Unlisted, this mapper drops it like every other
    // field it does not name — which is why the card used to fetch its own.
    if (project.previewUrl !== undefined) {
      result.previewUrl = (project.previewUrl as string | null) ?? null;
    }

    return result;
  }

  // Helper method to map multiple projects
  private mapProjectsFields(projects: Record<string, unknown>[]): Project[] {
    return projects.map(project => this.mapProjectFields(project));
  }

  // Helper method to map segmentation status values
  private mapSegmentationStatus(status: unknown): SegmentationStatus {
    // Safely coerce to string
    const statusStr =
      typeof status === 'string' ? status : String(status || '');

    // Map known backend statuses to frontend expectations
    switch (statusStr) {
      case 'no_segmentation':
      case 'queued':
        return 'pending';
      case 'segmented':
        return 'completed';
      case 'pending':
      case 'processing':
      case 'completed':
      case 'failed':
        return statusStr;
      case 'no_polygons':
        return 'completed';
      default:
        // Log unexpected values and return safe default
        if (process.env.NODE_ENV === 'development') {
          logger.warn('Unexpected segmentation status from backend:', status);
        }
        return 'failed';
    }
  }

  // Helper method to map backend image fields to frontend expectations
  private mapImageFields(image: Record<string, unknown>): ProjectImageDTO {
    let imageUrl =
      (image.originalUrl as string) || (image.image_url as string) || '';
    let thumbnailUrl =
      (image.thumbnailUrl as string) || (image.thumbnail_url as string);
    // Generate display URL using the image ID for browser-compatible endpoint
    const imageId = image.id as string;
    let displayUrl = imageId ? `/api/images/${imageId}/display` : imageUrl;

    // Ensure URLs are absolute for Docker environment
    const ensureAbsoluteUrl = (url: string): string => {
      if (!url) return url;
      if (url.startsWith('http://') || url.startsWith('https://')) {
        return url;
      }
      // Ensure the URL starts with /uploads/ prefix for image URLs
      if (!url.startsWith('/uploads/') && !url.startsWith('/api/')) {
        url = `/uploads/${url}`;
      }
      // If it's a relative URL, prepend the base URL
      const baseUrl = this.baseURL.replace('/api', '');
      return `${baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
    };

    imageUrl = ensureAbsoluteUrl(imageUrl);
    thumbnailUrl = thumbnailUrl ? ensureAbsoluteUrl(thumbnailUrl) : imageUrl;
    displayUrl = ensureAbsoluteUrl(displayUrl);

    const previewUrl =
      typeof image.previewUrl === 'string'
        ? ensureAbsoluteUrl(image.previewUrl)
        : undefined;

    return {
      id: image.id as string,
      name: image.name as string,
      project_id: (image.projectId as string) || (image.project_id as string),
      user_id: (image.userId as string) || (image.user_id as string),
      url: displayUrl, // Use displayUrl for browser compatibility
      image_url: imageUrl,
      thumbnail_url: thumbnailUrl,
      displayUrl: displayUrl, // Explicit display URL field
      width: typeof image.width === 'number' ? image.width : null,
      height: typeof image.height === 'number' ? image.height : null,
      segmentation_status: this.mapSegmentationStatus(
        image.segmentationStatus || image.segmentation_status
      ),
      previewUrl,
      created_at: (image.createdAt as string) || (image.created_at as string),
      updated_at: (image.updatedAt as string) || (image.updated_at as string),
    };
  }

  // Helper method to map multiple images
  private mapImagesFields(
    images: Record<string, unknown>[]
  ): ProjectImageDTO[] {
    return images.map(image => this.mapImageFields(image));
  }

  // Project methods
  async getProjects(params?: {
    page?: number;
    limit?: number;
    search?: string;
    // "root" filters to projects without any folder placement; a uuid filters
    // to a specific folder owned by the caller; undefined means no filter.
    folderId?: string | 'root';
    _t?: number; // Cache-busting timestamp
  }): Promise<{
    projects: Project[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const response = await this.instance.get('/projects', { params });
    const fullResponse = response.data;

    // Backend returns: { success: true, data: [...], pagination: {...} }
    // Frontend expects: { projects: [...], total: x, page: x, totalPages: x }
    if (
      fullResponse &&
      fullResponse.success &&
      fullResponse.data &&
      fullResponse.pagination
    ) {
      return {
        projects: this.mapProjectsFields(fullResponse.data),
        total: fullResponse.pagination.total,
        page: fullResponse.pagination.page,
        totalPages: fullResponse.pagination.totalPages,
      };
    }

    // Fallback for other response formats
    const data = this.extractData(response);

    // Handle null/undefined data safely
    if (!data) {
      return {
        projects: [],
        total: 0,
        page: 1,
        totalPages: 1,
      };
    }

    // Handle array data directly
    if (Array.isArray(data)) {
      return {
        projects: this.mapProjectsFields(data),
        total: data.length,
        page: 1,
        totalPages: 1,
      };
    }

    // Handle object data
    const dataProjects = data.projects || [];
    return {
      projects: this.mapProjectsFields(
        Array.isArray(dataProjects) ? dataProjects : []
      ),
      total:
        data.total || (Array.isArray(dataProjects) ? dataProjects.length : 0),
      page: data.page || 1,
      totalPages: data.totalPages || 1,
    };
  }

  /**
   * Creates a new project
   * @param {string} data.name - Project name
   * @param {string} [data.description] - Optional project description
   * @param {ProjectType} data.type - Required: the server answers 400 without
   *   it rather than defaulting to `spheroid` (see `createProjectSchema`)
   * @returns {Promise<Project>} The created project object
   * @throws {Error} If project creation fails or user is not authenticated
   * @example
   * const project = await apiClient.createProject({ name: 'Cell Analysis', type: 'spheroid' });
   */
  async createProject(data: {
    name: string;
    description?: string;
    type: import('@/types').ProjectType;
  }): Promise<Project> {
    // Convert 'name' to 'title' to match backend validation schema
    const requestData = {
      title: data.name,
      description: data.description,
      type: data.type,
    };
    const response = await this.instance.post('/projects', requestData);
    const project = this.extractData(response);
    return this.mapProjectFields(project);
  }

  async getProject(id: string): Promise<Project> {
    const response = await this.instance.get(`/projects/${id}`);
    const project = this.extractData(response);
    return this.mapProjectFields(project);
  }

  async updateProject(
    id: string,
    data: {
      name?: string;
      description?: string;
      type?: import('@/types').ProjectType;
      /** µm per pixel for the whole project; `null` clears the calibration. */
      pixelSizeUm?: number | null;
      /** Segmentation model id; `null` clears the choice back to "follow the
       *  project type's default". Rejected with 400 by the backend when it is
       *  not compatible with the type the project will have after this call. */
      segmentationModel?: string | null;
    }
  ): Promise<Project> {
    // Convert 'name' to 'title' if provided
    const requestData = {
      ...data,
      title: data.name || undefined,
      name: undefined, // Remove name to avoid backend confusion
    };
    const response = await this.instance.put(`/projects/${id}`, requestData);
    const project = this.extractData(response);
    return this.mapProjectFields(project);
  }

  async deleteProject(id: string): Promise<void> {
    await this.instance.delete(`/projects/${id}`);
  }

  /**
   * Toggle "all annotations reviewed and passed". Dedicated endpoint (not
   * `updateProject`) — the owner AND an accepted-share annotator may both
   * call this, unlike title/description/type which stay owner-only.
   */
  async setProjectVerified(id: string, verified: boolean): Promise<Project> {
    const response = await this.instance.patch(`/projects/${id}/verified`, {
      verified,
    });
    const project = this.extractData(response);
    return this.mapProjectFields(project);
  }

  // ---- API keys ---------------------------------------------------------
  //
  // Managing keys uses the session cookie like every other call here. The
  // keys themselves authenticate the PUBLIC API (/api/v1), which this client
  // never calls.

  async getApiKeys(): Promise<ApiKeySummary[]> {
    const response = await this.instance.get('/api-keys');
    const keys = this.extractData<unknown>(response);
    return Array.isArray(keys) ? (keys as ApiKeySummary[]) : [];
  }

  /** The returned `key` is shown to the user once and exists nowhere else. */
  async createApiKey(data: {
    name: string;
    expiresInDays?: number | null;
  }): Promise<ApiKeySummary & { key: string }> {
    const response = await this.instance.post('/api-keys', data);
    return this.extractData<ApiKeySummary & { key: string }>(response);
  }

  async deleteApiKey(id: string): Promise<void> {
    await this.instance.delete(`/api-keys/${id}`);
  }

  // ---- Project folders --------------------------------------------------
  //
  // Folder tree is per-user (a placement of A's project in B's folder is B's
  // organisation only and never visible to A). All endpoints require auth.

  async getFolders(): Promise<import('@/types').ProjectFolder[]> {
    const response = await this.instance.get('/folders');
    const folders = this.extractData<unknown>(response);
    return Array.isArray(folders)
      ? (folders as import('@/types').ProjectFolder[])
      : [];
  }

  async createFolder(data: {
    name: string;
    parentId?: string | null;
  }): Promise<import('@/types').ProjectFolder> {
    const response = await this.instance.post('/folders', data);
    return this.extractData<import('@/types').ProjectFolder>(response);
  }

  async updateFolder(
    id: string,
    patch: { name?: string; parentId?: string | null }
  ): Promise<import('@/types').ProjectFolder> {
    const response = await this.instance.patch(`/folders/${id}`, patch);
    return this.extractData<import('@/types').ProjectFolder>(response);
  }

  async deleteFolder(id: string): Promise<{
    folderDeleted: boolean;
    deletedProjectIds: string[];
    unlinkedSharedProjectIds: string[];
    failedProjectIds: { id: string; error: string }[];
  }> {
    // Server returns 200 on full success and 207 on partial (some projects
    // failed to delete; folder kept in place). axios accepts both as
    // success by default. Either way the wire payload carries the
    // structured DeleteFolderResult; we extract from `data` (200) or read
    // directly from response.data (207 wraps it differently).
    const response = await this.instance.delete(`/folders/${id}`, {
      validateStatus: s => (s >= 200 && s < 300) || s === 207,
    });
    if (response.status === 207) {
      // 207 envelope: { success: false, message, data: DeleteFolderResult }
      return response.data?.data ?? response.data;
    }
    return this.extractData(response);
  }

  async previewFolder(id: string): Promise<{
    folderId: string;
    ownedProjectCount: number;
    sharedProjectCount: number;
    subfolderCount: number;
  }> {
    const response = await this.instance.get(`/folders/${id}/preview`);
    return this.extractData(response);
  }

  /** Move a set of projects into `folderId` (or `null` to send back to root). */
  async moveProjectsToFolder(
    folderId: string | null,
    projectIds: string[]
  ): Promise<{ movedProjectIds: string[]; skippedProjectIds: string[] }> {
    const path =
      folderId === null ? '/folders/root/items' : `/folders/${folderId}/items`;
    const response = await this.instance.post(path, { projectIds });
    return this.extractData(response);
  }
  // ----------------------------------------------------------------------

  // Sharing methods
  async shareProjectByEmail(
    projectId: string,
    data: { email: string }
  ): Promise<{
    id: string;
    email: string;
    status: string;
    createdAt: string;
  }> {
    const response = await this.instance.post(
      `/projects/${projectId}/share/email`,
      data
    );
    return this.extractData(response);
  }

  async shareProjectByLink(
    projectId: string,
    data: { expiryHours?: number } = {}
  ): Promise<{
    id: string;
    shareToken: string;
    shareUrl: string;
    tokenExpiry: string | null;
    createdAt: string;
  }> {
    const response = await this.instance.post(
      `/projects/${projectId}/share/link`,
      data
    );
    return this.extractData(response);
  }

  async getProjectShares(projectId: string): Promise<
    Array<{
      id: string;
      email: string | null;
      sharedWith: { id: string; email: string } | null;
      status: string;
      shareToken: string;
      shareUrl: string;
      tokenExpiry: string | null;
      createdAt: string;
    }>
  > {
    const response = await this.instance.get(`/projects/${projectId}/shares`);
    return this.extractData(response);
  }

  async revokeProjectShare(projectId: string, shareId: string): Promise<void> {
    await this.instance.delete(`/projects/${projectId}/shares/${shareId}`);
  }

  async getSharedProjects(params?: {
    _t?: number; // Cache-busting timestamp
  }): Promise<
    Array<{
      id: string;
      title: string;
      description: string | null;
      createdAt: string;
      updatedAt: string;
      owner: { id: string; email: string };
      share: { id: string; status: string; sharedAt: string };
      isShared: true;
    }>
  > {
    const response = await this.instance.get('/shared/projects', { params });
    return this.extractData(response);
  }

  async validateShareToken(token: string): Promise<{
    project: { id: string; title: string; description: string | null };
    sharedBy: { email: string };
    status: string;
    email: string | null;
    needsLogin: boolean;
  }> {
    const response = await this.instance.get(`/share/validate/${token}`);
    return this.extractData(response);
  }

  async acceptShareInvitation(token: string): Promise<{
    project: { id: string; title: string; description: string | null };
    sharedBy?: { email: string };
    needsLogin: boolean;
    accepted?: boolean;
  }> {
    const response = await this.instance.post(`/share/accept/${token}`);
    return this.extractData(response);
  }

  // Image methods
  /**
   * Get project images with optimized thumbnail data
   */
  async getProjectImagesWithThumbnails(
    projectId: string,
    params?: {
      page?: number;
      limit?: number;
      lod?: 'low' | 'medium' | 'high';
    }
  ): Promise<{
    images: ProjectImageDTO[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      pages: number;
    };
    metadata: {
      levelOfDetail: 'low' | 'medium' | 'high';
      totalImages: number;
      imagesWithThumbnails: number;
      // Distinct channels across all video containers in this project.
      // Empty for non-video projects. Drives the Segment-All channel picker.
      projectChannels?: string[];
      /** Of those, the ones some container segments from. */
      projectSegmentationSources?: string[];
    };
  }> {
    const response = await this.instance.get(
      `/projects/${projectId}/images-with-thumbnails`,
      {
        params: {
          lod: 'low',
          ...params,
        },
      }
    );
    return response.data.data;
  }

  /**
   * Reorder images within a project (used for wound-healing time-series view).
   * The order of ``imageIds`` in the array sets ``displayOrder``: index 0 →
   * displayOrder 0, index 1 → 1, etc. The backend applies the change in a
   * single transaction.
   */
  async reorderProjectImages(
    projectId: string,
    imageIds: string[]
  ): Promise<void> {
    await this.instance.patch(`/projects/${projectId}/images/reorder`, {
      imageIds,
    });
  }

  async getProjectImages(
    projectId: string,
    params?: { page?: number; limit?: number }
  ): Promise<{
    images: ProjectImageDTO[];
    total: number;
    page: number;
    totalPages: number;
  }> {
    const response = await this.instance.get(`/projects/${projectId}/images`, {
      params,
    });
    const data = this.extractData(response);

    // Ensure consistent response structure with defaults
    if (
      data &&
      typeof data === 'object' &&
      'images' in data &&
      'pagination' in data
    ) {
      const typedData = data as {
        images: Record<string, unknown>[];
        pagination: { total: number; page: number; totalPages: number };
      };
      return {
        images: this.mapImagesFields(typedData.images || []),
        total: typedData.pagination?.total || 0,
        page: typedData.pagination?.page || 1,
        totalPages: typedData.pagination?.totalPages || 1,
      };
    }

    // Fallback for unexpected response structure
    return {
      images: [],
      total: 0,
      page: 1,
      totalPages: 1,
    };
  }

  /**
   * Uploads multiple images to a project
   * @param {string} projectId - The project ID to upload images to
   * @param {FileList | File[]} files - Array or FileList of image files to upload
   * @param {Function} [onProgress] - Optional callback for upload progress
   * @returns {Promise<ProjectImageDTO[]>} Array of uploaded image objects
   * @throws {Error} If upload fails or files are invalid
   * @example
   * const images = await apiClient.uploadImages(
   *   'project-123',
   *   fileInput.files,
   *   (progress) => logger.info(`Upload progress: ${progress}%`)
   * );
   */
  async uploadImages(
    projectId: string,
    files: File[],
    onProgress?: (progressPercent: number) => void,
    signal?: AbortSignal
  ): Promise<ProjectImageDTO[]> {
    const formData = new FormData();
    files.forEach(file => {
      // Normalize filename to NFC to ensure diacritics are properly composed
      // This prevents issues with decomposed Unicode (NFD) filenames
      const normalizedName = file.name.normalize('NFC');

      // If the filename needs normalization, create a new File with the normalized name
      // Otherwise, use the original file
      if (normalizedName !== file.name) {
        const normalizedFile = new File([file], normalizedName, {
          type: file.type,
          lastModified: file.lastModified,
        });
        formData.append('images', normalizedFile);
      } else {
        formData.append('images', file);
      }
    });

    const response = await this.instance.post(
      `/projects/${projectId}/images`,
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
        timeout: TIMEOUTS.FILE_UPLOAD_LARGE,
        // Wire the abort signal so Cancel aborts the in-flight image batch too
        // (the chunked path already does this; the plain path didn't).
        signal,
        onUploadProgress: progressEvent => {
          if (onProgress && progressEvent.total) {
            const percentCompleted = Math.round(
              (progressEvent.loaded * 100) / progressEvent.total
            );
            onProgress(percentCompleted);
          }
        },
      }
    );

    const data = this.extractData(response);

    // Backend returns { images: [...], count: number }, extract the images array
    if (data && typeof data === 'object' && 'images' in data) {
      const typedData = data as {
        images: Record<string, unknown>[];
        count: number;
      };
      return this.mapImagesFields(typedData.images || []);
    }

    // Fallback if response structure is unexpected
    return Array.isArray(data) ? this.mapImagesFields(data) : [];
  }

  /**
   * Uploads a single video / multi-page TIFF / ND2 stack to a project.
   *
   * Routes to POST /projects/:id/videos (separate multer with 100 GB cap +
   * server-side ffmpeg / nd2 / tifffile extraction). One file per call;
   * callers wanting to upload multiple videos should loop.
   *
   * Returns the backend's container-creation response so callers can
   * surface the frame count and channel list in the UI — or, for the one
   * file the server stores differently, `{ storedAs: 'image', imageId }`: a
   * single-page COLOUR TIFF over the still-image cap is a photograph, not a
   * stack, and becomes an ordinary image.
   */
  async uploadVideo(
    projectId: string,
    file: File,
    onProgress?: (progressPercent: number) => void,
    registerChannels?: boolean,
    signal?: AbortSignal,
    /** Fluorescent-solution reference files: correct the stored frames for
     *  uneven illumination (the upload dialog asks, MT projects only). Sent
     *  with every video of the batch; the server keeps only the profile it
     *  fits from them. */
    flatFieldReferences?: File[]
  ): Promise<
    | {
        storedAs?: undefined;
        videoContainerId: string;
        frameCount: number;
        channels: Array<{
          name: string;
          type: 'irm' | 'fluorescent';
          wavelengthNm?: number;
          displayColor?: string;
          isSegmentationSource: boolean;
        }>;
        /** Per correctable channel: corrected (with the profile's label) or
         *  why not. Present only when references were sent. */
        flatField?: FlatFieldUploadOutcome;
      }
    | { storedAs: 'image'; imageId: string }
  > {
    const formData = new FormData();
    const normalizedName = file.name.normalize('NFC');
    const payload =
      normalizedName !== file.name
        ? new File([file], normalizedName, {
            type: file.type,
            lastModified: file.lastModified,
          })
        : file;
    formData.append('video', payload);
    // Opt-in multimodal channel registration (translation-only). The backend
    // re-gates this to MT projects; sending the field is harmless otherwise.
    if (registerChannels) {
      formData.append('registerChannels', 'true');
    }
    // Flat-field references ride in the same request (multer field
    // `flatFieldReference`). The flag is what asks for the correction; the
    // server corrects nothing on references alone.
    if (flatFieldReferences?.length) {
      formData.append('correctIllumination', 'true');
      for (const ref of flatFieldReferences) {
        formData.append('flatFieldReference', ref);
      }
    }

    const response = await this.instance.post(
      `/projects/${projectId}/videos`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        // Transfer + server-side extraction must both fit in this one request.
        // Scale the timeout to the file size (a fixed 20-min cap was timing out
        // multi-GB ND2 uploads mid-transfer); small clips still get a 20-min
        // floor, huge files up to a 4-hour ceiling. The references travel in
        // the same request, so their bytes count too.
        timeout: videoUploadTimeoutMs(
          payload.size +
            (flatFieldReferences ?? []).reduce((n, f) => n + f.size, 0)
        ),
        // Lets the "Cancel" button actually abort the in-flight upload. Without
        // this the video POST is a single blocking request the loop can't
        // interrupt (it only guards BETWEEN files), so Cancel was a no-op.
        signal,
        onUploadProgress: progressEvent => {
          if (onProgress && progressEvent.total) {
            const percentCompleted = Math.round(
              (progressEvent.loaded * 100) / progressEvent.total
            );
            onProgress(percentCompleted);
          }
        },
      }
    );
    return this.extractData(response) as never;
  }

  /**
   * Adds an extra (PNG-backed) channel to the SELECTED video frames of a
   * microtubule project.
   *
   * The source (`file`) may be a video / stack / ND2 whose frame count equals
   * the number of selected frames (which must all belong to a single video), or
   * a single image that is stamped onto every selected frame. When `align` is
   * set, each added frame is phase-correlation aligned to that frame's
   * segmentation-source channel. Routes to POST
   * /projects/:id/images/add-channel.
   *
   * Writing the frames always succeeds; alignment may not. When `align` was
   * requested the response carries an `alignment` summary saying what the
   * phase correlation actually achieved — a channel pair with no shared
   * structure yields `shifted: 0` with every estimate `rejected`, and the
   * frames are stored unshifted.
   */
  async addChannel(
    projectId: string,
    params: {
      file: File;
      channelName: string;
      align: boolean;
      imageIds: string[];
    },
    onProgress?: (progressPercent: number) => void,
    signal?: AbortSignal
  ): Promise<{
    addedChannels: string[];
    affectedContainerIds: string[];
    framesWritten: number;
    /** Present only when `align` was requested and frames were aligned. */
    alignment?: ChannelAlignmentSummary;
  }> {
    const { file, channelName, align, imageIds } = params;
    const formData = new FormData();
    const normalizedName = file.name.normalize('NFC');
    const payload =
      normalizedName !== file.name
        ? new File([file], normalizedName, {
            type: file.type,
            lastModified: file.lastModified,
          })
        : file;
    formData.append('file', payload);
    formData.append('channelName', channelName);
    formData.append('align', align ? 'true' : 'false');
    formData.append('imageIds', JSON.stringify(imageIds));

    const response = await this.instance.post(
      `/projects/${projectId}/images/add-channel`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        // Transfer + synchronous server-side extraction/alignment share one
        // request, so scale the timeout to the source size like uploadVideo.
        timeout: videoUploadTimeoutMs(payload.size),
        signal,
        onUploadProgress: progressEvent => {
          if (onProgress && progressEvent.total) {
            onProgress(
              Math.round((progressEvent.loaded * 100) / progressEvent.total)
            );
          }
        },
      }
    );
    return this.extractData(response) as never;
  }

  /**
   * Remove a channel from the selected video frames.
   *
   * The inverse of {@link addChannel}, and scoped the same way: coverage is
   * exactly the frames passed in, so removing from a selection narrows the
   * channel rather than deleting it from the whole video. Frames the channel
   * never covered are ignored, not rejected — the gallery makes it easy to
   * select more than the channel spans.
   */
  async removeChannel(
    projectId: string,
    params: { channelName: string; imageIds: string[] }
  ): Promise<{
    framesAffected: number;
    containersAffected: number;
    containersFullyCleared: number;
    filesDeleted: number;
    sparseDependentsDropped: number;
    /** The container has no segmentation source left. */
    segmentationSourceCleared: boolean;
  }> {
    const response = await this.instance.post(
      `/projects/${projectId}/images/remove-channel`,
      params
    );
    return this.extractData(response) as never;
  }

  /**
   * Uploads multiple images to a project using chunking for large batches
   * @param {string} projectId - The project ID to upload images to
   * @param {File[]} files - Array of image files to upload
   * @param {Function} [onProgress] - Optional callback for upload progress
   * @param {Function} [onChunkProgress] - Optional callback for chunk-level progress
   * @returns {Promise<ChunkedUploadResult<ProjectImageDTO[]>>} Chunked upload results
   * @throws {Error} If upload fails or files are invalid
   * @example
   * const result = await apiClient.uploadImagesChunked(
   *   'project-123',
   *   fileArray,
   *   (progress) => logger.info(`Overall progress: ${progress}%`),
   *   (chunkProgress) => logger.info(`Chunk ${chunkProgress.chunkIndex + 1}: ${chunkProgress.chunkProgress}%`)
   * );
   */
  async uploadImagesChunked(
    projectId: string,
    files: File[],
    onProgress?: (progressPercent: number) => void,
    onChunkProgress?: (progress: ChunkProgress) => void,
    signal?: AbortSignal
  ): Promise<ChunkedUploadResult<ProjectImageDTO[]>> {
    logger.info(
      `Starting chunked upload of ${files.length} files to project ${projectId}`
    );

    // Validate files first
    const validation = validateFiles(files);
    if (validation.invalid.length > 0) {
      logger.warn(
        `${validation.invalid.length} files failed validation:`,
        validation.invalid.map(v => `${v.file.name}: ${v.reason}`)
      );
    }

    const validFiles = validation.valid;
    if (validFiles.length === 0) {
      throw new Error('No valid files to upload');
    }

    // If we have a small number of files, use regular upload
    if (validFiles.length <= DEFAULT_CHUNKING_CONFIG.chunkSize) {
      logger.info(
        `Using regular upload for ${validFiles.length} files (under chunk limit)`
      );
      try {
        const result = await this.uploadImages(
          projectId,
          validFiles,
          onProgress,
          signal
        );
        return {
          success: [result],
          failed: [],
          totalProcessed: validFiles.length,
        };
      } catch (error) {
        return {
          success: [],
          failed: [
            {
              files: validFiles,
              error: error as Error,
              chunkIndex: 0,
            },
          ],
          totalProcessed: 0,
        };
      }
    }

    // Split files into chunks
    const chunks = chunkFiles(validFiles, DEFAULT_CHUNKING_CONFIG.chunkSize);
    logger.info(
      `Split ${validFiles.length} files into ${chunks.length} chunks`
    );

    // Track overall progress
    let overallProgress = 0;
    const updateOverallProgress = (chunkProgress: ChunkProgress) => {
      overallProgress = chunkProgress.overallProgress;
      if (onProgress) {
        onProgress(overallProgress);
      }
      if (onChunkProgress) {
        onChunkProgress(chunkProgress);
      }
    };

    // Process chunks
    const result = await processChunksWithConcurrency(
      chunks,
      async (chunk: File[], chunkIndex: number) => {
        // Check if upload was cancelled
        if (signal?.aborted) {
          throw new Error('Upload cancelled by user');
        }

        logger.debug(
          `Processing chunk ${chunkIndex + 1}/${chunks.length} with ${chunk.length} files`
        );

        // Create FormData for this chunk
        const formData = new FormData();
        chunk.forEach(file => {
          // Normalize filename to NFC to ensure diacritics are properly composed
          // This prevents issues with decomposed Unicode (NFD) filenames
          const normalizedName = file.name.normalize('NFC');

          // If the filename needs normalization, create a new File with the normalized name
          // Otherwise, use the original file
          if (normalizedName !== file.name) {
            const normalizedFile = new File([file], normalizedName, {
              type: file.type,
              lastModified: file.lastModified,
            });
            formData.append('images', normalizedFile);
          } else {
            formData.append('images', file);
          }
        });

        const response = await this.instance.post(
          `/projects/${projectId}/images`,
          formData,
          {
            headers: {
              'Content-Type': 'multipart/form-data',
            },
            signal: signal, // Add abort signal support
            timeout: TIMEOUTS.FILE_UPLOAD_LARGE,
            onUploadProgress: progressEvent => {
              if (progressEvent.total) {
                const chunkProgressPercent = Math.round(
                  (progressEvent.loaded * 100) / progressEvent.total
                );

                // Calculate overall progress including current chunk progress
                const overallProgressValue = Math.round(
                  ((chunkIndex + chunkProgressPercent / 100) / chunks.length) *
                    100
                );

                // Create chunk progress data
                const chunkProgressData: ChunkProgress = {
                  chunkIndex,
                  totalChunks: chunks.length,
                  filesInChunk: chunk.length,
                  totalFiles: validFiles.length,
                  chunkProgress: chunkProgressPercent,
                  overallProgress: overallProgressValue,
                  currentOperation: [
                    {
                      key: 'images.upload.op.uploadingChunk',
                      params: {
                        index: chunkIndex + 1,
                        total: chunks.length,
                      },
                    },
                  ],
                };

                // Update both overall and chunk progress
                updateOverallProgress(chunkProgressData);
              }
            },
          }
        );

        const data = this.extractData(response);

        // Extract images from backend response
        if (data && typeof data === 'object' && 'images' in data) {
          const typedData = data as {
            images: Record<string, unknown>[];
            count: number;
          };
          return this.mapImagesFields(typedData.images || []);
        }

        return Array.isArray(data) ? this.mapImagesFields(data) : [];
      },
      DEFAULT_CHUNKING_CONFIG,
      updateOverallProgress
    );

    // Log results
    const successfulUploads = result.success.reduce(
      (sum, chunk) => sum + chunk.length,
      0
    );
    const failedUploads = result.failed.reduce(
      (sum, failure) => sum + failure.files.length,
      0
    );

    logger.info(
      `Chunked upload completed: ${successfulUploads} successful, ${failedUploads} failed`
    );

    if (result.failed.length > 0) {
      logger.warn(
        'Failed chunks:',
        result.failed.map(f => ({
          chunkIndex: f.chunkIndex,
          fileCount: f.files.length,
          error: f.error.message,
        }))
      );
    }

    return result;
  }

  async getImage(projectId: string, imageId: string): Promise<ProjectImageDTO> {
    const response = await this.instance.get(
      `/projects/${projectId}/images/${imageId}`
    );
    const data = this.extractData(response);

    // Handle backend response structure { image: {...} }
    if (data && typeof data === 'object' && 'image' in data) {
      const typedData = data as { image: Record<string, unknown> };
      return this.mapImageFields(typedData.image);
    }

    return this.mapImageFields(data);
  }

  async deleteImage(projectId: string, imageId: string): Promise<void> {
    await this.instance.delete(`/projects/${projectId}/images/${imageId}`);
  }

  // Segmentation methods
  async requestBatchSegmentation(
    imageIds: string[],
    model?: string,
    threshold?: number,
    detectHoles?: boolean,
    // Channel override for multi-channel video frames. Forwarded to
    // backend's `resolveChannelPath` so a TIRF_640 / TIRF_488 ND2
    // frame gets segmented on the user-picked channel instead of the
    // project's default `isSegmentationSource`.
    //
    // An ARRAY is a different request: the channels to MERGE into the one
    // image that is segmented, for a model whose registry entry says
    // `mergesChannels`. It travels as `channels`; the backend refuses it for
    // any other model.
    channel?: string | string[]
  ): Promise<BatchSegmentationResult> {
    const response = await this.instance.post(`/segmentation/batch`, {
      imageIds,
      model: model || 'hrnet',
      threshold: threshold || 0.5,
      detectHoles: detectHoles,
      ...channelFields(channel),
    });
    return this.extractData(response);
  }

  /**
   * Retrieves segmentation results for an image
   * @param {string} projectId - The project ID
   * @param {string} imageId - The image ID
   * @returns {Promise<SegmentationResult>} Segmentation polygons and metadata
   * @throws {Error} If segmentation results not found or request fails
   * @example
   * const results = await apiClient.getSegmentationResults('project-123', 'image-456');
   * logger.info(`Found ${results.polygons.length} segmented cells`);
   */
  async getSegmentationResults(
    imageId: string,
    options?: { signal?: AbortSignal }
  ): Promise<SegmentationResultData | null> {
    try {
      const response = await this.instance.get(
        `/segmentation/images/${imageId}/results`,
        { signal: options?.signal }
      );
      const data = this.extractData(response);

      // If it's just an array of polygons (backward compatibility — check before object test
      // since arrays also satisfy typeof data === 'object')
      if (Array.isArray(data)) {
        return {
          polygons: data,
        };
      }

      // Return the full segmentation result data as received from backend
      if (data && typeof data === 'object') {
        // Ensure we have the required structure
        const result: SegmentationResultData = {
          polygons: Array.isArray(data.polygons) ? data.polygons : [],
          imageWidth: data.imageWidth,
          imageHeight: data.imageHeight,
          modelUsed: data.modelUsed,
          thresholdUsed: data.thresholdUsed,
          confidence: data.confidence,
          processingTime: data.processingTime,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        };
        return result;
      }

      return null;
    } catch (error) {
      if (
        (error as { response?: { status?: number } })?.response?.status === 404
      ) {
        return null; // No segmentation exists yet
      }
      throw error;
    }
  }

  /**
   * Batch fetch segmentation results for multiple images
   * Performance optimization: Fetches all results in a single API call
   * @param imageIds Array of image IDs to fetch segmentation for
   * @returns Map of imageId to segmentation results
   */
  async getBatchSegmentationResults(
    imageIds: string[]
  ): Promise<Record<string, SegmentationResultData | null>> {
    try {
      // Validate input
      if (!Array.isArray(imageIds) || imageIds.length === 0) {
        logger.warn(
          'getBatchSegmentationResults called with invalid imageIds:',
          imageIds
        );
        return {};
      }
      // Batch requests in chunks of 500 to avoid overwhelming the server
      const BATCH_SIZE = 500;
      const results: Record<string, SegmentationResultData | null> = {};

      for (let i = 0; i < imageIds.length; i += BATCH_SIZE) {
        const chunk = imageIds.slice(i, i + BATCH_SIZE);

        const response = await this.instance.post(
          '/segmentation/batch/results',
          { imageIds: chunk }
        );

        const batchData = this.extractData<Record<string, any>>(response);

        // Process each result in the batch
        for (const [imageId, data] of Object.entries(batchData)) {
          if (!data) {
            results[imageId] = null;
            continue;
          }

          results[imageId] = {
            polygons: data.polygons || [],
            imageWidth: data.imageWidth,
            imageHeight: data.imageHeight,
            modelUsed: data.modelUsed,
            confidence: data.confidence,
            processingTime: data.processingTime,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
        }
      }

      return results;
    } catch (error) {
      logger.error('Failed to batch fetch segmentation results', error);
      throw error;
    }
  }

  async updateSegmentationResults(
    imageId: string,
    polygons: SegmentationPolygon[],
    imageWidth?: number,
    imageHeight?: number,
    options: {
      signal?: AbortSignal;
      /** The save precondition: the server `updatedAt` this edit is based on,
       *  or `null` for "I loaded no segmentation". Omitted = no precondition.
       *  A mismatch is refused with 409 `SEGMENTATION_STALE`. */
      expectedUpdatedAt?: string | null;
    } = {}
  ): Promise<SegmentationResultData> {
    const payload: any = { polygons };

    // Include image dimensions if provided and valid
    if (
      imageWidth &&
      imageHeight &&
      typeof imageWidth === 'number' &&
      typeof imageHeight === 'number' &&
      imageWidth > 0 &&
      imageHeight > 0
    ) {
      payload.imageWidth = imageWidth;
      payload.imageHeight = imageHeight;
    }

    if (options.expectedUpdatedAt !== undefined) {
      payload.expectedUpdatedAt = options.expectedUpdatedAt;
    }

    const response = options.signal
      ? await this.instance.put(
          `/segmentation/images/${imageId}/results`,
          payload,
          { signal: options.signal }
        )
      : await this.instance.put(
          `/segmentation/images/${imageId}/results`,
          payload
        );
    const data = this.extractData(response);

    // Return the full segmentation result data
    if (data && typeof data === 'object') {
      const result: SegmentationResultData = {
        polygons: Array.isArray(data.polygons) ? data.polygons : polygons,
        imageWidth: data.imageWidth,
        imageHeight: data.imageHeight,
        modelUsed: data.modelUsed,
        thresholdUsed: data.thresholdUsed,
        confidence: data.confidence,
        processingTime: data.processingTime,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        // Only present when the server shared this save across a static
        // channel's frames; leaving it undefined otherwise is what lets the
        // caller test it as a plain truthiness check.
        ...(data.staticShare ? { staticShare: data.staticShare } : {}),
        ...(data.propagated ? { propagated: data.propagated } : {}),
      };
      return result;
    }

    // If it's just an array of polygons (backward compatibility)
    if (Array.isArray(data)) {
      return {
        polygons: data,
      };
    }

    // Return what was sent if response is unexpected
    return {
      polygons,
    };
  }

  async deleteSegmentationResults(imageId: string): Promise<void> {
    await this.instance.delete(`/segmentation/images/${imageId}/results`);
  }

  /**
   * Delete segmentation annotations for many images at once (project-page bulk
   * action). The images are kept; their status resets to no-segmentation.
   */
  async deleteSegmentationBatch(
    imageIds: string[]
  ): Promise<{ deletedCount: number; failedIds: string[] }> {
    const response = await this.instance.post('/segmentation/batch/delete', {
      imageIds,
    });
    const data = this.extractData(response);
    return {
      deletedCount: Number(data?.deletedCount ?? 0),
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
    };
  }

  /**
   * Propagate a microtubule polyline into every frame of the video after
   * `fromFrameIndex`, overwriting the same track where present and adding it
   * where missing. The backend returns the (possibly newly-generated) trackId
   * so the editor can patch it onto the source polyline for stable colour.
   *
   * A frame that already holds exactly this polyline is not rewritten, and the
   * result says so: `framesChanged` (rows rewritten or created),
   * `framesUnchanged` (already identical) and `framesSkipped` (unreadable, left
   * alone). `framesUpdated` is `framesChanged + framesUnchanged`. "Nothing to
   * change" is `framesChanged === 0 && framesSkipped === 0`.
   */
  async propagateTrackForward(
    videoId: string,
    fromFrameIndex: number,
    polyline: {
      // Nullable to match the backend `PropagatedPolyline` contract (the wire
      // can carry null); an untracked source sends no trackId and the backend
      // generates one.
      trackId?: string | null;
      // Carried so the propagated copies keep their "MT{n}" badge in the export
      // visualization + metrics (which key on instanceId).
      instanceId?: string | null;
      name?: string | null;
      geometry?: 'polygon' | 'polyline';
      points: Array<{ x: number; y: number }>;
    }
  ): Promise<{
    trackId: string;
    framesUpdated: number;
    framesChanged: number;
    framesUnchanged: number;
    framesSkipped: number;
  }> {
    const response = await this.instance.post(
      `/segmentation/videos/${videoId}/tracks/propagate`,
      { fromFrameIndex, polyline }
    );
    const data = this.extractData(response);
    const framesUpdated = Number(data?.framesUpdated ?? 0);
    return {
      trackId: String(data?.trackId ?? polyline.trackId ?? ''),
      framesUpdated,
      // A backend from before 2026-10-08 sends `framesUpdated` only, and it
      // rewrote every frame it counted — so for that server "updated" IS
      // "changed". Reading the missing field as 0 instead would turn every
      // propagate into a false "nothing to change" for as long as the frontend
      // is deployed ahead of the backend; this way it degrades to the old
      // success toast.
      framesChanged: Number(data?.framesChanged ?? framesUpdated),
      framesUnchanged: Number(data?.framesUnchanged ?? 0),
      framesSkipped: Number(data?.framesSkipped ?? 0),
    };
  }

  /**
   * `propagateTrackForward` for several microtubules in ONE request: the
   * server reads each following frame once and writes it at most once,
   * where one call per microtubule re-read every frame each time and rewrote
   * a frame once for every microtubule that changed on it. One result per
   * polyline, in the order sent.
   *
   * A reply that does not carry one well-formed result per polyline is an
   * error, not a partial success: the caller pairs results with its sources
   * by position, and a count read as 0 from a malformed entry would be
   * reported to the user as "nothing to change".
   */
  async propagateTracksForward(
    videoId: string,
    fromFrameIndex: number,
    polylines: Array<{
      trackId?: string | null;
      instanceId?: string | null;
      name?: string | null;
      geometry?: 'polygon' | 'polyline';
      points: Array<{ x: number; y: number }>;
    }>
  ): Promise<
    Array<{
      trackId: string;
      framesChanged: number;
      framesUnchanged: number;
      framesSkipped: number;
    }>
  > {
    const response = await this.instance.post(
      `/segmentation/videos/${videoId}/tracks/propagate-batch`,
      { fromFrameIndex, polylines }
    );
    const results = this.extractData(response)?.results;
    if (!Array.isArray(results) || results.length !== polylines.length) {
      throw new Error('Propagate reply does not match the request');
    }
    return results.map(r => {
      const counts = [r?.framesChanged, r?.framesUnchanged, r?.framesSkipped];
      if (
        typeof r?.trackId !== 'string' ||
        r.trackId.length === 0 ||
        !counts.every(n => typeof n === 'number' && Number.isFinite(n))
      ) {
        throw new Error('Propagate reply does not match the request');
      }
      return {
        trackId: r.trackId as string,
        framesChanged: r.framesChanged as number,
        framesUnchanged: r.framesUnchanged as number,
        framesSkipped: r.framesSkipped as number,
      };
    });
  }

  /**
   * Copy microtubules into OTHER images of the project (pictures, or videos:
   * every frame), for files that are not frames of one video. Each says what its
   * copies are copies of, so the same request sent twice changes its own copies
   * instead of adding a second set. `emptyTargetIds` are the targets the caller believes
   * hold no segmentation: one that does by now is left alone.
   *
   * Exactly one well-formed result per target, or an error: the caller tells the
   * user which images took them, and a missing entry would read as "all of them".
   */
  async propagateTracksToImages(
    imageId: string,
    targetIds: string[],
    polylines: Array<{
      /** What its copies are copies of. */
      key: string;
      name?: string | null;
      mtType?: string | null;
      points: Array<{ x: number; y: number }>;
    }>,
    emptyTargetIds: string[] = []
  ): Promise<PropagateTargetResult[]> {
    const response = await this.instance.post(
      `/segmentation/images/${imageId}/tracks/propagate-to-images`,
      { targetIds, polylines, emptyTargetIds }
    );
    const mismatch = () =>
      new Error('Propagate reply does not match the request');
    const targets = this.extractData(response)?.targets;
    // As the server sees them: each once, whatever the letter case.
    const expected = new Set(targetIds.map(id => id.toLowerCase()));
    if (!Array.isArray(targets) || targets.length !== expected.size) {
      throw mismatch();
    }
    return targets.map(target => {
      // (`delete`: an id answered twice leaves another one without an answer.)
      if (
        !expected.delete(target?.targetId) ||
        !PROPAGATE_OUTCOMES.includes(target.outcome) ||
        !Array.isArray(target.imageIds) ||
        !target.imageIds.every((id: unknown) => typeof id === 'string') ||
        !isCount(target.skippedFrames) ||
        !isCount(target.skippedOriginals) ||
        // Without a row there is nothing it could be true of.
        (['changed', 'unchanged'].includes(target.outcome) &&
          target.imageIds.length === 0)
      ) {
        throw mismatch();
      }
      return {
        targetId: target.targetId,
        outcome: target.outcome,
        imageIds: target.imageIds,
        skippedFrames: target.skippedFrames,
        skippedOriginals: target.skippedOriginals,
      };
    });
  }

  /**
   * Delete a whole microtubule track: remove every polyline carrying `trackId`
   * from all frames of the video. Returns how many frames were affected.
   */
  async deleteTrack(
    videoId: string,
    trackId: string,
    /** The frame the editor shows; the response reports its version move. */
    watchImageId?: string
  ): Promise<{ framesAffected: number; watchedFrame?: WatchedFrameVersion }> {
    const watch = watchImageId
      ? `?watch=${encodeURIComponent(watchImageId)}`
      : '';
    const response = await this.instance.delete(
      `/segmentation/videos/${videoId}/tracks/${encodeURIComponent(trackId)}${watch}`
    );
    const data = this.extractData(response);
    const watchedFrame = readWatchedFrame(data?.watchedFrame);
    return {
      framesAffected: Number(data?.framesAffected ?? 0),
      ...(watchedFrame ? { watchedFrame } : {}),
    };
  }

  /**
   * Delete a microtubule from ONE frame only, keeping the rest of its track.
   * Returns how many polylines were removed from that frame (0 when the track
   * was not on it).
   *
   * This has to reach the server even though the editor could drop the polyline
   * locally: a tracked polyline that simply vanishes from a save is
   * indistinguishable from a whole-track delete, and the backend mirrors it onto
   * every sibling frame. Writing the frame here first also moves that diff's
   * baseline, so the following save propagates nothing.
   */
  async deleteTrackFromFrame(
    imageId: string,
    trackId: string
  ): Promise<{ removed: number; watchedFrame?: WatchedFrameVersion }> {
    const response = await this.instance.delete(
      `/segmentation/images/${imageId}/tracks/${encodeURIComponent(trackId)}`
    );
    const data = this.extractData(response);
    const watchedFrame = readWatchedFrame(data?.watchedFrame);
    return {
      removed: Number(data?.removed ?? 0),
      ...(watchedFrame ? { watchedFrame } : {}),
    };
  }

  /**
   * Compute which soma each neurite belongs to and store it on the polygons.
   *
   * Runs on the image's CURRENT polygons, so re-running after a correction
   * reassigns what the user actually drew. `classify` defaults to true on the
   * server; passing false over-reports connections between cells and should
   * only come from an explicit choice.
   */
  async assignNeuriteSomas(
    imageId: string,
    options: { classify?: boolean } = {}
  ): Promise<{ assigned: number; unassigned: number; changed: number }> {
    const response = await this.instance.post(
      `/segmentation/${imageId}/assign-neurites`,
      options.classify === undefined ? {} : { classify: options.classify }
    );
    return this.extractData(response) as {
      assigned: number;
      unassigned: number;
      changed: number;
    };
  }

  /**
   * Set (or clear, with `mtType: null`) the microtubule type-label id on one or
   * more whole tracks across a video. Returns how many frames were written.
   */
  async setTrackType(
    videoId: string,
    trackIds: string[],
    mtType: string | null,
    /** The frame the editor shows; the response reports its version move. */
    watchImageId?: string
  ): Promise<{
    framesAffected: number | null;
    watchedFrame?: WatchedFrameVersion;
  }> {
    const response = await this.instance.patch(
      `/segmentation/videos/${videoId}/tracks/type`,
      watchImageId ? { trackIds, mtType, watchImageId } : { trackIds, mtType }
    );
    const data = this.extractData(response);
    // NULL, not 0, when the response carries no usable count. The caller reads
    // 0 as "the backend wrote nothing", which is a real and diagnosable state;
    // coercing an absent field to 0 would report that for every write the
    // moment the response shape changed, and a non-numeric value coerced to NaN
    // would silently disable the check instead (NaN === 0 is false).
    const raw = (data as { framesAffected?: unknown } | null)?.framesAffected;
    const watchedFrame = readWatchedFrame(
      (data as { watchedFrame?: unknown } | null)?.watchedFrame
    );
    return {
      framesAffected:
        typeof raw === 'number' && Number.isFinite(raw) ? raw : null,
      ...(watchedFrame ? { watchedFrame } : {}),
    };
  }

  /** Every tracked filopodium of a MEDUSA video, one short row per frame
   *  (`GET /segmentation/videos/:id/filopodia-tracks`). */
  async getFilopodiaTracks(
    containerId: string
  ): Promise<FilopodiaTrackOverview> {
    const response = await this.instance.get(
      `/segmentation/videos/${containerId}/filopodia-tracks`
    );
    return parseFilopodiaTrackOverview(containerId, this.extractData(response));
  }

  /** The project's videos that still owe cross-frame tracking, or whose
   *  tracking failed (`GET /projects/:id/video-tracking`). Rows that are not
   *  well formed are left out. */
  async getVideoTracking(projectId: string): Promise<VideoTrackingEntry[]> {
    const response = await this.instance.get(
      `/projects/${projectId}/video-tracking`
    );
    const data = this.extractData(response);
    const videos: unknown[] = Array.isArray(data?.videos) ? data.videos : [];
    return videos.filter(
      (v): v is VideoTrackingEntry =>
        !!v &&
        typeof (v as VideoTrackingEntry).containerId === 'string' &&
        typeof (v as VideoTrackingEntry).name === 'string' &&
        isVideoTrackingState((v as VideoTrackingEntry).state)
    );
  }

  /** Read the project's microtubule type-label palette. */
  async getMtTypeLabels(projectId: string): Promise<MTTypeLabel[]> {
    const response = await this.instance.get(
      `/projects/${projectId}/mt-type-labels`
    );
    const data = this.extractData(response);
    return Array.isArray(data?.labels) ? (data.labels as MTTypeLabel[]) : [];
  }

  /** Replace the palette (create / rename / reorder). Returns the stored set. */
  async putMtTypeLabels(
    projectId: string,
    labels: MTTypeLabel[]
  ): Promise<MTTypeLabel[]> {
    const response = await this.instance.put(
      `/projects/${projectId}/mt-type-labels`,
      { labels }
    );
    const data = this.extractData(response);
    return Array.isArray(data?.labels) ? (data.labels as MTTypeLabel[]) : [];
  }

  /** Delete a label and null its references; returns the surviving palette. */
  async deleteMtTypeLabel(
    projectId: string,
    labelId: string
  ): Promise<MTTypeLabel[]> {
    const response = await this.instance.delete(
      `/projects/${projectId}/mt-type-labels/${encodeURIComponent(labelId)}`
    );
    const data = this.extractData(response);
    return Array.isArray(data?.labels) ? (data.labels as MTTypeLabel[]) : [];
  }

  async getImageWithSegmentation(
    imageId: string
  ): Promise<ProjectImageDTO & { segmentation?: SegmentationResult }> {
    const response = await this.instance.get(
      `/images/${imageId}?includeSegmentation=true`
    );
    const data = this.extractData(response);
    const image = this.mapImageFields(data);

    // Add segmentation data if available
    if (data.segmentation) {
      // Defensive validation and mapping of segmentation data
      const segData = data.segmentation as Record<string, unknown>;

      // Validate segmentation data structure
      if (!segData || typeof segData !== 'object') {
        logger.warn('Invalid segmentation data structure:', segData);
        return image;
      }

      const mappedSegmentation: SegmentationResult = {
        id: segData.id || `seg_${Date.now()}`,
        imageId: segData.imageId || image.id,
        polygons: Array.isArray(segData.polygons)
          ? segData.polygons
              .map((poly: Record<string, unknown>, index: number) => {
                if (!poly || typeof poly !== 'object') {
                  logger.warn(`Invalid polygon at index ${index}:`, poly);
                  return null;
                }

                // Validate and convert points
                let validPoints = [];
                if (Array.isArray(poly.points)) {
                  if (poly.points.length > 0 && Array.isArray(poly.points[0])) {
                    // Points are in [[x,y], [x,y]] format
                    validPoints = poly.points
                      .filter(
                        (point: unknown) =>
                          Array.isArray(point) && point.length >= 2
                      )
                      .map((point: number[]) => ({
                        x: Number(point[0]) || 0,
                        y: Number(point[1]) || 0,
                      }));
                  } else if (
                    poly.points.length > 0 &&
                    typeof poly.points[0] === 'object'
                  ) {
                    // Points are already in {x, y} format
                    validPoints = poly.points
                      .filter(
                        (point: unknown) =>
                          point &&
                          typeof point === 'object' &&
                          typeof (point as Record<string, unknown>).x ===
                            'number' &&
                          typeof (point as Record<string, unknown>).y ===
                            'number'
                      )
                      .map((point: Record<string, unknown>) => ({
                        x: Number(point.x),
                        y: Number(point.y),
                      }));
                  }
                }

                if (validPoints.length < 3) {
                  logger.warn(
                    `Polygon ${poly.id} has insufficient valid points (${validPoints.length})`
                  );
                  return null;
                }

                return {
                  id: poly.id || `poly_${index}`,
                  points: validPoints,
                  type: poly.type || 'external',
                  class: poly.class || 'spheroid',
                  parentIds: Array.isArray(poly.parentIds)
                    ? poly.parentIds
                    : [],
                  confidence:
                    typeof poly.confidence === 'number'
                      ? poly.confidence
                      : undefined,
                  area: typeof poly.area === 'number' ? poly.area : undefined,
                  complete:
                    typeof poly.complete === 'boolean'
                      ? poly.complete
                      : undefined,
                  // MEDUSA (filopodia) per-polygon fields; enumerative mapper,
                  // so each must be listed (failure pattern 2).
                  trackId:
                    typeof poly.trackId === 'string' && poly.trackId
                      ? poly.trackId
                      : undefined,
                  coneIndex:
                    typeof poly.coneIndex === 'number'
                      ? poly.coneIndex
                      : undefined,
                  seamCut:
                    typeof poly.seamCut === 'boolean'
                      ? poly.seamCut
                      : undefined,
                };
              })
              .filter(Boolean)
          : [], // Remove null entries
        model: segData.model || 'unknown',
        threshold:
          typeof segData.threshold === 'number' ? segData.threshold : 0.5,
        confidence:
          typeof segData.confidence === 'number'
            ? segData.confidence
            : undefined,
        processingTime:
          typeof segData.processingTime === 'number'
            ? segData.processingTime
            : undefined,
        imageWidth: Number(segData.imageWidth) || 0,
        imageHeight: Number(segData.imageHeight) || 0,
        status: 'completed', // Backend always returns completed segmentation
        createdAt: segData.createdAt || new Date().toISOString(),
        updatedAt: segData.updatedAt || new Date().toISOString(),
      };

      return {
        ...image,
        segmentation: mappedSegmentation,
      };
    }

    return image;
  }

  // User profile methods
  /**
   * Fetch the current user's profile. When `suppressAuthErrors` is set (used
   * by the AuthContext init probe), a 401 that even a token refresh can't fix
   * is surfaced as a plain rejection — no "session expired" toast or redirect.
   * This keeps a never-logged-in visitor's first page load silent.
   */
  async getUserProfile(options?: {
    suppressAuthErrors?: boolean;
  }): Promise<Profile> {
    // Add cache-busting to ensure fresh data after avatar upload
    const response = await this.instance.get('/auth/profile', {
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
        ...(options?.suppressAuthErrors
          ? { 'X-Suppress-Auth-Events': '1' }
          : {}),
      },
      params: {
        _t: Date.now(), // Cache buster parameter
      },
    });
    return this.extractData(response);
  }

  async updateUserProfile(data: UpdateProfile): Promise<Profile> {
    const response = await this.instance.put('/auth/profile', data);
    return this.extractData(response);
  }

  /** Update the `channels` JSON on a video-container Image. Used by the
   *  editor's per-channel rename UI. The BE validates exactly the same
   *  channel shape it returned, so callers should send the full array
   *  with any modifications applied. */
  async updateImageChannels(
    imageId: string,
    channels: Array<{
      name: string;
      displayName?: string;
      type: 'irm' | 'fluorescent';
      wavelengthNm?: number;
      displayColor?: string;
      isSegmentationSource: boolean;
      // Preserved verbatim through a rename so an added channel's PNG-backed
      // flag + partial-frame coverage survive (see addChannelService).
      pngBacked?: boolean;
      frameIds?: string[];
      // Likewise for a channel the microscope only refreshed every N-th frame:
      // dropping these would un-fill every gap in the video. The server also
      // carries them over from the stored row, so this type is the second line
      // of defence rather than the only one.
      sparseSource?: boolean;
      sparseFill?: Record<string, number>;
      sparseFillFrameIds?: Record<string, string>;
    }>
  ): Promise<void> {
    await this.instance.patch(`/images/${imageId}/channels`, { channels });
  }

  /** The signed-in user's Display panel record for an image (a frame's id
   *  addresses its video container's record). `settings` is returned as
   *  received: the caller sanitises it before restoring anything. */
  async getDisplaySettings(
    imageId: string,
    signal?: AbortSignal
  ): Promise<{ settings: unknown; updatedAt: string | null }> {
    const response = await this.instance.get(
      `/images/${imageId}/display-settings`,
      { signal }
    );
    return this.extractData(response);
  }

  /** Absolute URL of the record. Writes (PUT, and DELETE for Reset) are not
   *  made through axios: they are `keepalive` fetches, which axios cannot make,
   *  so a write in flight survives the page unloading
   *  (`DisplaySettingsPersistence`). */
  displaySettingsUrl(imageId: string): string {
    return `${this.baseURL}/images/${imageId}/display-settings`;
  }

  async changePassword(data: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ message: string }> {
    const response = await this.instance.post('/auth/change-password', data);
    return this.extractData(response);
  }

  async getUserStorageStats(config?: { signal?: AbortSignal }): Promise<{
    totalStorageBytes: number;
    totalStorageMB: number;
    totalStorageGB: number;
    totalImages: number;
    averageImageSizeMB: number;
  }> {
    const response = await this.instance.get('/auth/storage-stats', {
      signal: config?.signal,
    });
    return this.extractData(response);
  }

  /**
   * The dashboard's totals in ONE request (`GET /users/dashboard-stats`).
   * `since` is the start of "today" in the browser's time zone: the server
   * counts uploads from that instant because it cannot know the zone.
   *
   * It replaced a walk over every project's images that sent one request per
   * project at once; nginx's per-address limit answered most of them with
   * 503 for a user with many projects (361 projects: 1 715 rejections in one
   * minute, 2026-12-03).
   */
  async getDashboardStats(
    since: Date,
    config?: { signal?: AbortSignal }
  ): Promise<DashboardStats> {
    const response = await this.instance.get('/users/dashboard-stats', {
      params: { since: since.toISOString() },
      signal: config?.signal,
    });
    return this.extractData(response);
  }

  // ── Admin support surface ────────────────────────────────────────────────
  //
  // All three are server-gated: `requireAdmin` re-reads the `users` row on
  // every request, so nothing here depends on the client believing it is an
  // admin. The impersonation calls carry no token — the server swaps the
  // httpOnly cookies, exactly like /auth/login.

  /** One page of registered users. Admin-only. */
  async listAdminUsers(params?: {
    page?: number;
    limit?: number;
    search?: string;
  }): Promise<AdminUserListResult> {
    const response = await this.instance.get('/admin/users', { params });
    return this.extractData(response);
  }

  /** Grant (`enabled`) or revoke a restricted module for a user. Admin-only. */
  async setUserModule(
    userId: string,
    moduleName: string,
    enabled: boolean
  ): Promise<{ userId: string; modules: string[] }> {
    const url = `/admin/users/${encodeURIComponent(userId)}/modules/${encodeURIComponent(moduleName)}`;
    const response = enabled
      ? await this.instance.post(url)
      : await this.instance.delete(url);
    return this.extractData(response);
  }

  /**
   * Start acting as `userId`. On success the browser's auth cookies belong to
   * the TARGET, so every subsequent request is theirs — which is why callers
   * must reload the app rather than update React state: the React Query cache,
   * the WebSocket subscription and every context still hold the admin's data.
   */
  async impersonateUser(userId: string): Promise<{
    user: User;
    impersonatedBy: { id: string; email: string };
  }> {
    const response = await this.instance.post(
      `/admin/impersonate/${encodeURIComponent(userId)}`
    );
    return this.extractData(response);
  }

  /**
   * Return to the admin's own account. Not gated on `requireAdmin` server-side
   * — the live session is the target's — but it needs the signed impersonation
   * claim, so a user who was never impersonated gets a 400.
   */
  async stopImpersonation(): Promise<{ user: User }> {
    const response = await this.instance.post('/admin/impersonate/stop');
    return this.extractData(response);
  }

  async deleteAccount(confirmation: {
    email: string;
    password: string;
  }): Promise<void> {
    // The server re-checks both: the typed e-mail and the current password.
    // Deleting the account invalidates the session server-side (the user row
    // is gone, so the access/refresh tokens stop verifying). Auth lives in
    // httpOnly cookies now — there is nothing for the client to clear. The
    // backend clears the auth cookies on success; AuthContext resets the
    // user state and navigates away.
    //
    // axios sends a DELETE body only from `data`.
    await this.instance.delete('/auth/profile', { data: confirmation });
  }

  // Queue management methods
  async addImageToQueue(
    imageId: string,
    model?: string,
    threshold?: number,
    priority?: number,
    detectHoles?: boolean
  ): Promise<AddToQueueResponse> {
    const response = await this.instance.post(`/queue/images/${imageId}`, {
      model,
      threshold,
      priority,
      detectHoles,
    });
    return this.extractData<AddToQueueResponse>(response);
  }

  async addBatchToQueue(
    imageIds: string[],
    projectId: string,
    model?: string,
    threshold?: number,
    priority?: number,
    forceResegment?: boolean,
    detectHoles?: boolean,
    // A string picks ONE channel; an array is the channels to merge. See
    // `requestBatchSegmentation`.
    channel?: string | string[]
  ): Promise<BatchQueueResponse> {
    const response = await this.instance.post('/queue/batch', {
      imageIds,
      projectId,
      model,
      threshold,
      priority,
      forceResegment,
      detectHoles,
      ...channelFields(channel),
    });
    return this.extractData<BatchQueueResponse>(response);
  }

  async deleteBatch(
    imageIds: string[],
    projectId: string
  ): Promise<{
    deletedCount: number;
    failedIds: string[];
    errors: string[];
  }> {
    // Backend caps each request at FILE_LIMITS.CHUNK_SIZE_FILES via
    // imageBatchDeleteSchema. Chunk sequentially so callers can pass any
    // size — a 301-frame MT video would otherwise 400 with
    // "Maximálně 100 obrázků může být smazáno najednou". Sequential (not
    // parallel) because the service runs each chunk inside a Prisma
    // transaction with sync storage deletes; parallel chunks would stress
    // the DB pool + S3 throttling without real wall-clock win.
    const chunkSize = FILE_LIMITS.CHUNK_SIZE_FILES;
    let deletedCount = 0;
    const failedIds: string[] = [];
    const errors: string[] = [];

    for (let i = 0; i < imageIds.length; i += chunkSize) {
      const chunk = imageIds.slice(i, i + chunkSize);
      try {
        const response = await this.instance.delete('/images/batch', {
          data: { imageIds: chunk, projectId },
        });
        const data = this.extractData<{
          deletedCount: number;
          failedIds: string[];
          errors: string[];
        }>(response);
        deletedCount += data.deletedCount;
        failedIds.push(...data.failedIds);
        errors.push(...data.errors);
      } catch (err) {
        // Chunk-level failure (network blip, 5xx) — preserve partial
        // progress instead of throwing away the whole operation.
        const msg = err instanceof Error ? err.message : String(err);
        failedIds.push(...chunk);
        errors.push(`Chunk ${Math.floor(i / chunkSize) + 1}: ${msg}`);
      }
    }

    return { deletedCount, failedIds, errors };
  }

  async getQueueStats(projectId: string): Promise<QueueStats> {
    const response = await this.instance.get(
      `/queue/projects/${projectId}/stats`
    );
    return this.extractData<QueueStats>(response);
  }

  async getQueueItems(projectId: string): Promise<QueueItem[]> {
    const response = await this.instance.get(
      `/queue/projects/${projectId}/items`
    );
    return this.extractData<QueueItem[]>(response);
  }

  async removeFromQueue(queueId: string): Promise<void> {
    await this.instance.delete(`/queue/items/${queueId}`);
  }

  async cancelAllUserSegmentations(): Promise<{
    success: boolean;
    cancelledCount: number;
    affectedProjects: string[];
    affectedBatches: string[];
  }> {
    const response = await this.instance.post('/queue/cancel-all-user');
    return this.extractData<{
      success: boolean;
      cancelledCount: number;
      affectedProjects: string[];
      affectedBatches: string[];
    }>(response);
  }

  // Generic HTTP methods for custom endpoints
  async post<T = unknown>(
    url: string,
    data?: unknown,
    config?: AxiosRequestConfig
  ): Promise<AxiosResponse<T>> {
    return this.instance.post(url, data, config);
  }

  async get<T = unknown>(
    url: string,
    config?: AxiosRequestConfig
  ): Promise<AxiosResponse<T>> {
    return this.instance.get(url, config);
  }

  async put<T = unknown>(
    url: string,
    data?: unknown,
    config?: AxiosRequestConfig
  ): Promise<AxiosResponse<T>> {
    return this.instance.put(url, data, config);
  }

  async delete<T = unknown>(
    url: string,
    config?: AxiosRequestConfig
  ): Promise<AxiosResponse<T>> {
    return this.instance.delete(url, config);
  }

  /**
   * Request a short-lived signed download token for an export job.
   * The token is then attached to a native browser download URL so the
   * ZIP can stream straight to disk — bypassing the axios blob path that
   * fails for very large exports (memory + 5-min timeout).
   */
  // ---- Automated Essays (batch microtubule assay of .nd2 wells) ----

  /**
   * Upload a folder of .nd2 well recordings and start a batch job. The session
   * cookie rides along automatically (withCredentials). No client timeout — a
   * folder can be tens of GB; nginx owns the ceiling.
   *
   * `status` says what became of it: `queued`, `awaiting_channels` (the
   * folder's channel questions must be answered first) or `failed` (no answer
   * could make the folder measurable). Absent from a backend that predates
   * the questions, which always queues.
   */
  async uploadEssays(
    files: File[],
    opts?: {
      folderName?: string;
      options?: EssayJobOptions;
      onUploadProgress?: (percent: number) => void;
    }
  ): Promise<{
    jobId: string;
    /** queued | awaiting_channels | failed, or the job's status as another
     *  request left it; absent from an older server. */
    status?: string;
    /** Waits for the worker to read its channels: nothing to ask yet. */
    channelsPending?: boolean;
  }> {
    const formData = new FormData();
    for (const f of files) {
      // NFC-normalize the name so accented well ids survive the round-trip.
      formData.append('files', f, f.name.normalize('NFC'));
    }
    if (opts?.folderName) {
      formData.append('folderName', opts.folderName);
    }
    if (opts?.options) {
      formData.append('options', JSON.stringify(opts.options));
    }
    const response = await this.instance.post('/essays/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 0,
      onUploadProgress: e => {
        if (opts?.onUploadProgress && e.total) {
          opts.onUploadProgress(Math.round((e.loaded * 100) / e.total));
        }
      },
    });
    return response.data as {
      jobId: string;
      status?: string;
      channelsPending?: boolean;
    };
  }

  async listEssayJobs(): Promise<EssayJob[]> {
    const response = await this.instance.get('/essays/jobs');
    return (response.data?.jobs ?? []) as EssayJob[];
  }

  async getEssayJob(jobId: string): Promise<EssayJob> {
    const response = await this.instance.get(`/essays/jobs/${jobId}`);
    return response.data.job as EssayJob;
  }

  async deleteEssayJob(jobId: string): Promise<void> {
    await this.instance.delete(`/essays/jobs/${jobId}`);
  }

  /** Run a finished job again from the files already on the server. The
   *  folder is read first, with the answers the job has, which reads every
   *  file header: no client timeout, nginx and the worker own the ceiling.
   *  `awaiting_channels`: the folder asks questions now, nothing started.
   *  A worker that cannot read it now is a 503, the job unchanged. */
  async rerunEssayJob(jobId: string): Promise<{ status?: string }> {
    const response = await this.instance.post(
      `/essays/jobs/${jobId}/rerun`,
      undefined,
      { timeout: 0 }
    );
    return { status: response.data?.status };
  }

  /** The channel questions a job waits on, with the folder's channels. The
   *  first read of a stopped run reads every file header: no client timeout,
   *  nginx and the worker own the ceiling. `started`: the job waited for the
   *  worker to read its channels, they asked nothing, and its run started. */
  async getEssayChannels(
    jobId: string
  ): Promise<{ inspection: ChannelInspection; started: boolean }> {
    const response = await this.instance.get(`/essays/jobs/${jobId}/channels`, {
      timeout: 0,
    });
    return {
      inspection: response.data.inspection as ChannelInspection,
      started: response.data.started === true,
    };
  }

  /**
   * Answer them. `queued`: the run started. `awaiting_channels`: the answers
   * raised the next round, which `inspection` holds. A 400 with code
   * ESSAYS_ANSWERS_INVALID lists what does not fit in `details.problems`, and
   * carries `details.inspection` when the folder asks other questions now
   * than the ones answered (asked before a worker update).
   */
  async answerEssayChannels(
    jobId: string,
    answers: ChannelAnswer[]
  ): Promise<
    | { status: 'queued' }
    | { status: 'awaiting_channels'; inspection: ChannelInspection }
  > {
    const response = await this.instance.post(
      `/essays/jobs/${jobId}/channels`,
      { answers },
      { timeout: 0 }
    );
    return response.data as
      | { status: 'queued' }
      | { status: 'awaiting_channels'; inspection: ChannelInspection };
  }

  async getEssayDownloadToken(
    jobId: string
  ): Promise<{ token: string; expiresAt: number }> {
    const response = await this.instance.post<{
      token: string;
      expiresAt: number;
    }>(`/essays/jobs/${jobId}/download-token`);
    return response.data;
  }

  /** Absolute URL for a native browser download of the result zip. */
  buildEssayDownloadUrl(jobId: string, token: string): string {
    const params = new URLSearchParams({ token });
    const path = `${this.baseURL}/essays/jobs/${jobId}/download?${params.toString()}`;
    if (typeof window !== 'undefined') {
      try {
        return new URL(path, window.location.origin).toString();
      } catch {
        return path;
      }
    }
    return path;
  }

  async getExportDownloadToken(
    projectId: string,
    jobId: string
  ): Promise<{ token: string; expiresAt: number }> {
    const response = await this.instance.post<{
      token: string;
      expiresAt: number;
    }>(`/projects/${projectId}/export/${jobId}/download-token`);
    return response.data;
  }

  /**
   * Build the absolute URL the browser should navigate to in order to
   * download an export ZIP. Uses the apiClient's configured base URL so
   * it works in both dev and production.
   */
  buildExportDownloadUrl(
    projectId: string,
    jobId: string,
    token: string,
    filename?: string
  ): string {
    const params = new URLSearchParams({ token });
    if (filename) {
      params.set('filename', filename);
    }
    // Resolve against window.location so a relative baseURL (e.g. "/api")
    // becomes a fully-qualified URL the browser can navigate to.
    const path = `${this.baseURL}/projects/${projectId}/export/${jobId}/download?${params.toString()}`;
    if (typeof window !== 'undefined') {
      try {
        return new URL(path, window.location.origin).toString();
      } catch {
        return path;
      }
    }
    return path;
  }
}

// Create and export a singleton instance
export const apiClient = new ApiClient();
export default apiClient;

/**
 * Convert a wire `ProjectImageDTO` (snake_case, narrow status union) into
 * a domain `ProjectImage` (camelCase, superset status, Date instances).
 *
 * Use this at the seam between `apiClient.*` (which returns DTOs) and
 * UI/business code (which expects the domain shape from `@/types`).
 * Keeps snake_case field access from leaking into components — the
 * historical cause of subtle bugs when wire format changed without
 * consumer updates.
 *
 * Domain fields not present on the DTO (e.g. `segmentationResult`) are
 * left undefined; callers that need them should fetch via the dedicated
 * segmentation API.
 */
export function dtoToProjectImage(dto: ProjectImageDTO): ProjectImage {
  return {
    id: dto.id,
    name: dto.name,
    url: dto.url ?? dto.image_url,
    displayUrl: dto.displayUrl,
    width: dto.width,
    height: dto.height,
    createdAt: new Date(dto.created_at),
    updatedAt: new Date(dto.updated_at),
    segmentationStatus: dto.segmentation_status,
    project_id: dto.project_id,
    thumbnail_url: dto.thumbnail_url,
    previewUrl: dto.previewUrl,
    image_url: dto.image_url,
    created_at: dto.created_at,
    updated_at: dto.updated_at,
    user_id: dto.user_id,
  };
}
