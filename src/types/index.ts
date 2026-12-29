// Model identity and project-type compatibility used to be re-exported from
// here. Import them from the registry SSOT directly — `@/lib/models/
// modelRegistry` — which is what the one remaining consumer (`useProjectModel`)
// does. The aliases went when the model moved onto the project: the only thing
// that had needed them was an `isModelCompatibleWithType` pre-flight, and a
// model resolved FROM the project's type cannot disagree with it.

// Auth types
export interface User {
  id: string;
  email: string;
  username?: string;
}

export interface Profile {
  id: string;
  email: string;
  username?: string;
  organization?: string;
  bio?: string;
  avatarUrl?: string;
  location?: string;
  title?: string;
  publicProfile?: boolean;
  preferredLang?: string;
  preferredTheme?: string;
  emailNotifications?: boolean;
  consentToMLTraining?: boolean;
  consentToAlgorithmImprovement?: boolean;
  consentToFeatureDevelopment?: boolean;
  consentUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
  user?: User;
  /**
   * Platform administrator. Comes from `GET /auth/profile`, which is the one
   * call the SPA makes on every cold load — so the admin entry point can be
   * rendered without a second round-trip.
   *
   * This is a RENDERING hint and nothing more. Every admin endpoint re-checks
   * the flag server-side (`requireAdmin`), so flipping it in devtools changes
   * what the menu shows and nothing else.
   */
  isAdmin?: boolean;
  /**
   * Restricted modules the account holds (e.g. `['medusa']`), from
   * `GET /auth/profile`. Decides whether a restricted project type is offered
   * in the pickers; the server re-checks the grant on create, type switch,
   * share and segmentation (not on polygon edits or export).
   */
  modules?: string[];
  /**
   * Present only while an admin is acting AS this user. The rest of the app
   * sees the impersonated user everywhere — that is the point — so this is
   * the only signal that the session is not what it looks like, and it is
   * what drives the banner.
   */
  impersonatedBy?: { id: string; email: string } | null;
}

/** One row of `GET /api/admin/users`. */
export interface AdminUserSummary {
  id: string;
  email: string;
  username: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
  createdAt: string;
  projectCount: number;
  /** Restricted modules the account holds, e.g. `['medusa']`. */
  modules?: string[];
}

export interface AdminUserListResult {
  users: AdminUserSummary[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiError {
  message: string;
  status?: number;
  response?: {
    data?: {
      /** Where `ResponseHelper.error` actually puts the message — see
       *  `backend/src/utils/response.ts`: the failure envelope is
       *  `{ success: false, error, code }`. This field was MISSING from this
       *  type, so `getErrorMessage` read `message` (only ever set on a
       *  SUCCESS response), found nothing, and every 4xx fell through to a
       *  generic string. The type was enforcing the bug: reading `.error`
       *  would not have compiled. */
      error?: string;
      message?: string;
    };
    status?: number;
  };
}

// Helper function for safe error message extraction with HTTP status code mapping
export function getErrorMessage(
  error: unknown,
  t?: (key: string) => string,
  _context?: string
): string {
  // Extract status code if available
  let statusCode: number | undefined;
  let message: string | undefined;
  let url: string | undefined;

  if (error instanceof Error) {
    message = error.message;
  }

  if (typeof error === 'object' && error !== null) {
    const apiError = error as ApiError & { config?: { url?: string } };
    statusCode = apiError.response?.status || apiError.status;
    // `|| message` matters: an Error is also `typeof 'object'`, so this branch
    // runs for one too and used to overwrite the `error.message` captured above
    // -- with undefined, whenever the response carried no message of its own.
    const serverMessage =
      apiError.response?.data?.error || apiError.response?.data?.message;
    message = serverMessage || apiError.message || message;
    url = apiError.config?.url;

    // Special handling for authentication endpoints
    if (
      statusCode === 401 &&
      url &&
      (url.includes('/auth/login') || url.includes('/auth/signin'))
    ) {
      // For login endpoints, 401 means invalid credentials, not expired session
      if (t) {
        return t('errors.invalidCredentials');
      }
      return 'Invalid email or password. Please check your credentials and try again.';
    }

    // Special handling for registration endpoint conflicts
    if (
      statusCode === 409 &&
      url &&
      (url.includes('/auth/register') || url.includes('/auth/signup'))
    ) {
      // For registration endpoints, 409 means email already exists
      if (t) {
        return t('errors.emailAlreadyExists');
      }
      return 'This email is already registered. Try signing in or use a different email.';
    }

    // An input-error message is written FOR the user and is the only thing
    // that says WHICH input was wrong — the controllers classify "known
    // user-input failures" explicitly before choosing 400 (see the regex in
    // `videoController.addChannel`), so these bodies are curated, not raw
    // internals. Returning `t('errors.validation')` over the top of one threw
    // away the entire diagnosis: "Dimension mismatch: the source is 2048×2048
    // but the target video is 1924×1476" became "Invalid request".
    //
    // Deliberately NOT applied to 401 / 403 / 429, where the status itself is
    // the whole story and the generic sentence is the better one, nor to 5xx,
    // where the message is an internal detail.
    //
    // The message is English while the UI may not be. That is a real cost and
    // the lesser one: a precise sentence the user can act on beats a
    // translated sentence that tells them nothing about a blocking failure.
    // Stated as the rule rather than an enumeration: the first draft listed
    // 400/409/422 plus `> 422`, which silently dropped 405 and 410 — every
    // 4xx BELOW 422 that was not one of the three named. The exclusions are
    // the interesting part, so they are the only thing spelled out.
    const SUPPRESS_SERVER_MESSAGE = new Set([401, 403, 429]);
    const isInputError =
      statusCode !== undefined &&
      statusCode >= 400 &&
      statusCode < 500 &&
      !SUPPRESS_SERVER_MESSAGE.has(statusCode);
    if (isInputError && serverMessage) {
      return serverMessage;
    }

    // Map common HTTP status codes to user-friendly messages
    if (statusCode && t) {
      switch (statusCode) {
        case 400:
          return t('errors.validation');
        case 401:
          return t('errors.sessionExpired');
        case 403:
          return t('errors.forbidden');
        case 404:
          return t('errors.notFound');
        case 409:
          return t('errors.conflict');
        case 422:
          return t('errors.validation');
        case 429:
          return t('errors.tooManyRequests');
        case 500:
          return t('errors.server');
        case 502:
        case 503:
        case 504:
          return t('errors.serverUnavailable');
        default:
          if (statusCode >= 400 && statusCode < 500) {
            return t('errors.clientError');
          } else if (statusCode >= 500) {
            return t('errors.server');
          }
      }
    }

    // If no translation function provided, return basic messages
    if (statusCode && !t) {
      switch (statusCode) {
        case 400:
          return 'Invalid request. Please check your input.';
        case 401:
          return 'Your session has expired. Please sign in again.';
        case 403:
          return 'You do not have permission to perform this action.';
        case 404:
          return 'The requested resource was not found.';
        case 409:
          return 'A conflict occurred. Please refresh and try again.';
        case 422:
          return 'Validation error. Please check your input.';
        case 429:
          return 'Too many requests. Please wait a moment and try again.';
        case 500:
          return 'Server error. Please try again later.';
        case 502:
        case 503:
        case 504:
          return 'Service temporarily unavailable. Please try again later.';
        default:
          if (statusCode >= 400 && statusCode < 500) {
            return message || 'Request error. Please try again.';
          } else if (statusCode >= 500) {
            return 'Server error. Please try again later.';
          }
      }
    }

    if (message) {
      // Clean up technical messages
      if (message.includes('resource code')) {
        // Extract status code from messages like "resource code 401"
        const codeMatch = message.match(/resource code (\d+)/);
        if (codeMatch) {
          const code = parseInt(codeMatch[1]);
          // Map the extracted code directly to the appropriate message without recursion
          if (t) {
            switch (code) {
              case 400:
                return t('errors.validation');
              case 401:
                return t('errors.sessionExpired');
              case 403:
                return t('errors.forbidden');
              case 404:
                return t('errors.notFound');
              case 409:
                return t('errors.conflict');
              case 422:
                return t('errors.validation');
              case 429:
                return t('errors.tooManyRequests');
              case 500:
                return t('errors.server');
              case 502:
              case 503:
              case 504:
                return t('errors.serverUnavailable');
              default:
                if (code >= 400 && code < 500) {
                  return t('errors.clientError');
                } else if (code >= 500) {
                  return t('errors.server');
                }
            }
          } else {
            // Fallback messages when no translation function is available
            switch (code) {
              case 400:
                return 'Invalid request. Please check your input.';
              case 401:
                return 'Your session has expired. Please sign in again.';
              case 403:
                return 'You do not have permission to perform this action.';
              case 404:
                return 'The requested resource was not found.';
              case 409:
                return 'A conflict occurred. Please refresh and try again.';
              case 422:
                return 'Validation error. Please check your input.';
              case 429:
                return 'Too many requests. Please wait a moment and try again.';
              case 500:
                return 'Server error. Please try again later.';
              case 502:
              case 503:
              case 504:
                return 'Service temporarily unavailable. Please try again later.';
              default:
                if (code >= 400 && code < 500) {
                  return 'Request error. Please try again.';
                } else if (code >= 500) {
                  return 'Server error. Please try again later.';
                }
            }
          }
          // If no specific message found, return a generic one
          return 'An error occurred. Please try again.';
        }
      }

      // Convert camelCase to readable text
      if (/^[a-z]+([A-Z][a-z]+)+$/.test(message)) {
        return message
          .replace(/([A-Z])/g, ' $1')
          .toLowerCase()
          .replace(/^./, str => str.toUpperCase());
      }

      return message;
    }
  }

  if (typeof error === 'string') {
    // Clean up string errors
    if (error.includes('resource code')) {
      const codeMatch = error.match(/resource code (\d+)/);
      if (codeMatch) {
        const code = parseInt(codeMatch[1]);
        // Map the extracted code directly to the appropriate message without recursion
        if (t) {
          switch (code) {
            case 400:
              return t('errors.validation');
            case 401:
              return t('errors.sessionExpired');
            case 403:
              return t('errors.forbidden');
            case 404:
              return t('errors.notFound');
            case 409:
              return t('errors.conflict');
            case 422:
              return t('errors.validation');
            case 429:
              return t('errors.tooManyRequests');
            case 500:
              return t('errors.server');
            case 502:
            case 503:
            case 504:
              return t('errors.serverUnavailable');
            default:
              if (code >= 400 && code < 500) {
                return t('errors.clientError');
              } else if (code >= 500) {
                return t('errors.server');
              }
          }
        } else {
          // Fallback messages when no translation function is available
          switch (code) {
            case 400:
              return 'Invalid request. Please check your input.';
            case 401:
              return 'Your session has expired. Please sign in again.';
            case 403:
              return 'You do not have permission to perform this action.';
            case 404:
              return 'The requested resource was not found.';
            case 409:
              return 'A conflict occurred. Please refresh and try again.';
            case 422:
              return 'Validation error. Please check your input.';
            case 429:
              return 'Too many requests. Please wait a moment and try again.';
            case 500:
              return 'Server error. Please try again later.';
            case 502:
            case 503:
            case 504:
              return 'Service temporarily unavailable. Please try again later.';
            default:
              if (code >= 400 && code < 500) {
                return 'Request error. Please try again.';
              } else if (code >= 500) {
                return 'Server error. Please try again later.';
              }
          }
        }
        // If no specific message found, return a generic one
        return 'An error occurred. Please try again.';
      }
    }

    // Convert camelCase to readable text
    if (/^[a-z]+([A-Z][a-z]+)+$/.test(error)) {
      return error
        .replace(/([A-Z])/g, ' $1')
        .toLowerCase()
        .replace(/^./, str => str.toUpperCase());
    }

    return error;
  }

  return t ? t('errors.unknown') : 'An unknown error occurred';
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
}

// Project types
export const PROJECT_TYPES = [
  'spheroid',
  'spheroid_invasive',
  'wound',
  'sperm',
  'microtubules',
  'microcapsule',
  'neurite',
  'filopodia',
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

/** Project types that exist only for accounts holding a module grant
 *  (`User.modules`). The pickers hide them from everyone else. */
export const RESTRICTED_PROJECT_TYPE_MODULE: Partial<
  Record<ProjectType, string>
> = {
  filopodia: 'medusa',
};

/** Whether a user holding `modules` may pick `type` in a project-type picker. */
export const canPickProjectType = (
  type: ProjectType,
  modules: readonly string[] | undefined | null
): boolean => {
  const required = RESTRICTED_PROJECT_TYPE_MODULE[type];
  return !required || (modules ?? []).includes(required);
};

/** Coerce arbitrary input to a known ProjectType, defaulting to 'spheroid'.
 * Use at API boundary so consumers never have to defensively `?? 'spheroid'`.
 */
export const isProjectType = (v: unknown): v is ProjectType =>
  typeof v === 'string' && (PROJECT_TYPES as readonly string[]).includes(v);

/** True for microtubule projects. Prefer this shared predicate over a bare
 *  `t === 'microtubules'` literal: the project type is the PLURAL `microtubules`
 *  while the model id is the SINGULAR `microtubule`, and mixing them up has
 *  already shipped a bug (silently hiding the MT export section). */
export const isMicrotubuleProject = (t: string | undefined | null): boolean =>
  t === 'microtubules';

export interface Project {
  id: string;
  name: string;
  description?: string;
  // Required: DB column is NOT NULL DEFAULT 'spheroid'. API always returns it.
  type: ProjectType;
  created_at: string;
  updated_at: string;
  user_id: string;
  imageCount?: number;
  thumbnail?: string;
  // Per-user folder placement. `null` (or absent) means the project sits at
  // the caller's root level. Two users can see different folderId values for
  // the same shared project — see backend ProjectFolderItem model.
  folderId?: string | null;
  // "All annotations in the project have been reviewed and passed." Settable
  // by the owner OR an accepted-share annotator via PATCH /projects/:id/verified
  // — unlike title/description/type, which stay owner-only.
  verified?: boolean;
  // Image scale for the whole project, in micrometres per pixel; null/absent
  // means "not calibrated". Every consumer must keep that distinct from a
  // value — they refuse to compute rather than guess a scale, because the
  // thresholds downstream are in micrometres and a guess yields confidently
  // wrong numbers rather than approximate ones.
  pixelSizeUm?: number | null;
  // The segmentation model this project runs, as a registry model id.
  // null/absent = "never chosen": resolve with `resolveProjectModel`, which
  // answers with the most accurate model compatible with `type`. Never read
  // this raw when you need a model to run — a stored value can be stranded by
  // a later type change.
  segmentationModel?: string | null;
  /** Dashboard card picture: the versioned preview of the first image the
   *  project grid shows. Also declared on `Project` in `@/lib/api`. */
  previewUrl?: string | null;
  // Whether the CALLER owns this project rather than having it shared with
  // them. Owner-only writes: title, description, type, model. A shared
  // annotator may still segment, annotate and set `verified`. `undefined`
  // means the response surface did not say — distinct from `false`.
  isOwned?: boolean;
}

export interface ProjectFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewProject {
  name: string;
  description?: string;
  type?: ProjectType;
}

// Image types
export interface Image {
  id: string;
  name: string;
  project_id: string;
  user_id: string;
  image_url: string;
  thumbnail_url?: string;
  segmentation_status: SegmentationStatus;
  created_at: string;
  updated_at: string;
}

export interface UpdateProfile {
  username?: string;
  organization?: string;
  bio?: string;
  avatarUrl?: string;
  location?: string;
  title?: string;
  publicProfile?: boolean;
  preferredLang?: string;
  preferredTheme?: string;
  emailNotifications?: boolean;
  consentToMLTraining?: boolean;
  consentToAlgorithmImprovement?: boolean;
  consentToFeatureDevelopment?: boolean;
}

/**
 * Canonical segmentation/job status union for the frontend. The four base
 * states match what the backend returns over REST + WebSocket
 * (`segmentationService.ts`, `mapSegmentationStatus()` in `api.ts`).
 *
 * For export jobs that can additionally be cancelled, use `ExportJobStatus`
 * which is `SegmentationStatus | 'cancelled'`.
 *
 * Use these instead of writing the 4-variant union inline — auto-import
 * stays consistent and a future status addition is one edit, not seven.
 */
export type SegmentationStatus =
  'pending' | 'processing' | 'completed' | 'failed';

/**
 * Status union for cancellable jobs (e.g. exports). Superset of
 * `SegmentationStatus` plus `'cancelled'`.
 */
export type ExportJobStatus = SegmentationStatus | 'cancelled';

// Segmentation types (can be extended as needed)
export interface PolygonData {
  id: string;
  points: Array<{ x: number; y: number }>;
  type: 'external' | 'internal';
  class: string;
  geometry?: 'polygon' | 'polyline'; // absent = 'polygon' (backward compat)
  partClass?: 'head' | 'midpiece' | 'tail'; // For sperm polyline parts
  instanceId?: string; // Groups polylines into instances, e.g. 'sperm_1'
  /** Microcapsule completeness flag: `false` when cut off by the image border.
   *  Excluded from metrics; absent for other project types. */
  complete?: boolean;
  /** Cross-frame track id written by the tracker (microtubules, MEDUSA). */
  trackId?: string;
  /** MEDUSA (filopodia): index of the growth cone this filopodium was found
   *  in, within its frame. Registered in OPTIONAL_POLYGON_FIELDS. */
  coneIndex?: number;
  /** MEDUSA (filopodia): a tiling seam cut this outline during inference. */
  seamCut?: boolean;
}

export interface SegmentationData {
  id?: string;
  imageSrc?: string;
  polygons: PolygonData[];
  status?: SegmentationStatus;
  timestamp?: Date;
  imageWidth?: number;
  imageHeight?: number;
}

export interface SegmentationResult {
  id: string;
  image_id: string;
  polygons: PolygonData[];
  status: SegmentationStatus;
  created_at: string;
  updated_at: string;
}

/**
 * Domain `ProjectImage` — the de-facto canonical shape used across all UI
 * components, hooks, and exports (18+ import sites). Permissive: accepts
 * both camelCase and snake_case alt fields so it can wrap either the API
 * wire DTO from `@/lib/api` or freshly constructed objects. New code
 * should consume this type, not the wire DTO.
 */
export interface ProjectImage {
  id: string;
  name: string;
  url: string;
  displayUrl?: string; // Browser-compatible URL for display
  width?: number | null; // Image width in pixels
  height?: number | null; // Image height in pixels
  createdAt: Date;
  updatedAt: Date;
  segmentationStatus:
    | 'pending'
    | 'processing'
    | 'completed'
    | 'failed'
    | 'segmented'
    | 'queued'
    | 'no_segmentation'
    | 'no_polygons'
    // Video containers only: frames still being read, and an upload that failed.
    | 'pending_extraction'
    | 'extraction_failed';
  segmentationResult?: SegmentationData;
  project_id?: string;
  thumbnail_url?: string;
  /** The grid preview: the image with its segmentation drawn on it. The URL
   *  is versioned by the server and changes whenever either does, so it can
   *  be swapped in place and cached forever. */
  previewUrl?: string;
  image_url?: string; // Alternative field for backward compatibility
  status?: string;
  created_at?: string; // Alternative date format
  updated_at?: string; // Alternative date format
  user_id?: string;
  // Video container fields (set on rows where isVideoContainer == true).
  // Frame children are filtered from the gallery on the backend; UI only
  // ever sees container rows here.
  isVideoContainer?: boolean;
  // Frame-row identifiers — set when the row IS a child frame; null on
  // containers and standalone images. Editor uses these to load polygons
  // for a specific frame inside a video.
  parentVideoId?: string | null;
  frameIndex?: number | null;
  frameCount?: number | null;
  videoDurationMs?: number | null;
  // Calibration metadata extracted from the upload (ND2 voxel size,
  // OME-TIFF Pixels, ImageJ finterval). Container rows only — frame
  // rows inherit by parent lookup. ``null`` when the source had no
  // calibration metadata.
  pixelSizeUm?: number | null;
  frameIntervalMs?: number | null;
  channels?: VideoChannel[] | null;
  // Storage key of the underlying file (e.g. frames/NNNN/<channel>.png).
  // Surfaced so the Segment-All channel picker can derive distinct channels
  // by regex over the path; not used by the canvas.
  originalPath?: string | null;
}

/** Shape of one entry in the ``channels`` JSON column on an Image row.
 *  Set only on rows where ``isVideoContainer == true``. */
export interface VideoChannel {
  /** Path-safe identifier used as both the per-frame PNG filename
   *  (`frames/NNNN/<name>.png`) and the API-level channel reference.
   *  Validated against `/^[A-Za-z0-9_-]{1,64}$/` everywhere it crosses
   *  a service boundary. */
  name: string;
  /** Human-friendly label sourced from the upload's metadata (TIFF
   *  ImageJ labels / ND2 channel names). Falls back to `"Channel N"`
   *  (1-based) when the format carries no metadata. UI components
   *  should render `displayName ?? name`. Older uploads (pre-2026-05-13)
   *  have this undefined; consumers must tolerate that. */
  displayName?: string;
  type: 'irm' | 'fluorescent';
  wavelengthNm?: number;
  displayColor?: string;
  isSegmentationSource: boolean;
  /** True for channels ADDED after upload ("Add channel"): pixels live only
   *  in the per-frame PNGs, and the channel may cover only some frames. */
  pngBacked?: boolean;
  /** Frame Image ids this channel actually covers, when it covers only SOME
   *  frames. Omitted => full coverage. The editor uses this to skip requesting
   *  the channel for frames it doesn't cover (avoids 404 noise). */
  frameIds?: string[];
  /** True when the channel is ONE source image stamped onto every frame it
   *  covers — a fixed IRM snapshot over a time-lapse. Recorded by
   *  `addChannelService` and passed through verbatim by the images endpoint;
   *  the editor reads it to fetch and decode the picture once instead of once
   *  per frame. See `staticFrameChannels`. */
  staticSource?: boolean;
  /** Per-frame (dy, dx) applied when a `staticSource` channel was added WITH
   *  alignment. Present ⇒ the copies are translations of one another, NOT
   *  duplicates, and must not be shared between frames. */
  staticShifts?: Record<string, [number, number]>;
  /** True when the microscope only refreshed this channel every N-th frame —
   *  an IRM reference over a continuously imaged fluorescence series. The
   *  frames in between hold no acquisition; the backend serves each of them
   *  from the last real frame before it, so the channel is requestable on EVERY
   *  frame and must NOT be added to the coverage map (which means "skip"). */
  sparseSource?: boolean;
  /** Gap frame Image id -> the frame Image id its pixels actually come from.
   *  Lets the editor collapse a run of gaps onto one URL and one decode-cache
   *  entry instead of downloading the same picture N times. See
   *  `staticFrameChannels`. */
  sparseFillFrameIds?: Record<string, string>;
  /** Upper bound on the container's sample values, identical on every channel.
   *  NOT the value that maps to 255 — that is per frame and arrives in
   *  `X-Proxy-Range`. Feeds the client's banding guard only. */
  proxyRangeMax?: number;
}

// Metric types for XLSX export
export interface SpheroidMetric {
  imageId: string;
  imageName: string;
  contourNumber: number;
  area: number;
  perimeter: number;
  circularity: number;
  extent: number; // Renamed from compactness - ratio of area to bounding box area
  convexity: number;
  equivalentDiameter: number;
  aspectRatio: number;
  feretDiameterMax: number;
  feretDiameterOrthogonal: number; // Renamed - perpendicular to max Feret
  feretDiameterMin: number;
  boundingBoxWidth: number; // Renamed from lengthMajorDiameter for clarity
  boundingBoxHeight: number; // Renamed from lengthMinorDiameter for clarity
  solidity: number;
  // sphericity removed - it's a 3D metric, not applicable to 2D
}
