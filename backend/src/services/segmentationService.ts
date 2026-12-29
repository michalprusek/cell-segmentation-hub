import { PrismaClient, Prisma } from '@prisma/client';
import { segmentationTimeoutMs } from '../constants/imageLimits';
import axios, { AxiosInstance, AxiosError } from 'axios';
import FormData from 'form-data';
import { v4 as uuidv4 } from 'uuid';
import { isDeepStrictEqual } from 'util';
import { Agent as HttpAgent } from 'http';
import { Agent as HttpsAgent } from 'https';
import { ApiError } from '../middleware/error';
import { logger } from '../utils/logger';
import { computeNeuriteFrame } from './export/neuriteMetricsExporter';

/**
 * The scale the neurite ASSIGNMENT falls back to when a project has none.
 *
 * Any positive number in this range gives the same answer — measured
 * 2026-09-09 across 0.10 - 2.00 um/px on two real production frames, the
 * complete neurite -> soma mapping was byte-identical at every one. 0.65 is
 * simply the value production frames actually carry, so a log line quoting it
 * reads plausibly next to a calibrated run.
 *
 * It exists ONLY so the pipeline has a number to multiply by; nothing this
 * path returns is in micrometres. The export does not use it and still refuses
 * an uncalibrated frame, because its staging thresholds are physical.
 */
const NOMINAL_SCALE_FOR_ASSIGNMENT_UM = 0.65;
import { config } from '../utils/config';
import type { JobStatus } from '../types';
import {
  type KnownModelId,
  modelMergesChannels,
} from '../constants/modelRegistry';
import {
  PolygonValidator,
  type PolygonPartClass,
} from '../utils/polygonValidation';
import { ImageService } from './imageService';
import { previewService } from './previews/previewService';
import { isWriteConflict, nextVersion } from './segmentationVersion';
import { getStorageProvider } from '../storage/index';
import { safeMlFilename } from '../utils/mlFilename';
import { multipartBody } from '../utils/multipartBody';
import { mapWithConcurrency, type SemaphorePermit } from '../utils/concurrency';
import {
  ML_PROBE_HTTP_AGENT,
  ML_PROBE_HTTPS_AGENT,
  ML_PROBE_TIMEOUT_MS,
  PermitRevokedError,
  assertSlotHeld,
  runMlInference,
} from './mlInferenceSlots';
import { inContainerOrder } from './containerOrder';
import {
  findStaticChannel,
  withMintedTrackIds,
  type ProjectablePolygon,
  type StaticChannelLike,
} from './staticChannelProjection';
import { projectStaticChannelResult } from './staticChannelProjectionService';
import { framePictures } from './framePictures';
import { resolveSegmentationSource } from './video/types';
import { serialiseImageMetricsForStorage } from './metrics/rasterImageMetrics';
import {
  modelReadsPixelSize,
  modelRequiresPixelSize,
  PIXEL_SIZE_REQUIRED_MESSAGE,
  pixelSizeFormValue,
  resolveSegmentationPixelSizeUm,
} from './segmentationPixelSize';
import {
  canUseModel,
  canUseProjectType,
  moduleForModel,
} from './moduleAccess';
import { toDbPolygon, toStoredPolygon } from '../utils/storedPolygon';
import { confirmShiftsApplied, frameShiftsFor } from './video/frameShifts';
import type { FrameShift } from './video/frameShifts';

export interface SegmentationPoint {
  x: number;
  y: number;
}

/**
 * Wire/API shape of a polygon (`parentIds` is the API array form of the DB's
 * scalar `parent_id`). This is the typed contract for the backend.
 *
 * To add a NEW optional metadata field to the polygon data path:
 *   1. Register it in `OPTIONAL_POLYGON_FIELDS` (the SSOT) in
 *      `backend/src/utils/polygonValidation.ts` so it survives the untrusted
 *      ML → DB validate path.
 *   2. Add the explicit field here AND to the frontend twin
 *      `SegmentationPolygon` in `src/lib/api.ts`.
 * The mappers below (save / update / serve) spread already-validated data, so
 * they need NO per-field edits — the field passes through automatically.
 */
export interface SegmentationPolygon {
  id: string;
  points: SegmentationPoint[];
  area: number;
  confidence: number;
  type: 'external' | 'internal';
  parentIds?: string[]; // For internal polygons, match frontend API interface
  geometry?: 'polygon' | 'polyline'; // absent = 'polygon' (backward compat)
  partClass?: PolygonPartClass;
  instanceId?: string;
  /** Optional human-friendly label set in the editor. Persisted so that
   *  cross-frame propagation can mirror renames onto sibling polylines. */
  name?: string;
  /** Stable cross-frame microtubule identifier written by the tracker.
   *  Editor state (hide/select) keys on this; cross-frame mutation
   *  propagation finds sibling polylines by matching trackId. */
  trackId?: string;
  /** User-assigned microtubule type-label id (see Project.mtTypeLabels).
   *  Set/cleared via the tracks/type endpoint; resolved to a class
   *  name/colour for the editor and exports. */
  mtType?: string;
  /** Which soma this neurite belongs to, as the `id` of that soma's polygon.
   *  Neurite projects only; see OPTIONAL_POLYGON_FIELDS. */
  somaId?: string;
  somaIds?: string[];
  /** A microtubule copied here from another image: what it is a copy of (see
   *  `CopiedPolyline.key`). Its own ids are its own. */
  copyOf?: string;
  /** The model's own semantic class (`microcapsule`, `membrane`, `sperm`, ...).
   *  `metricsCalculator` splits membranes from capsules on it. */
  class?: string;
  /** MEDUSA (filopodia): index of the growth cone this filopodium was found
   *  in, within its frame. Registered in OPTIONAL_POLYGON_FIELDS. */
  coneIndex?: number;
  /** MEDUSA (filopodia): a tiling seam cut this outline during inference. */
  seamCut?: boolean;
}

/**
 * Editor-omitted polygon fields: stripped at the serve boundary
 * (`getSegmentationResults` / `getBatchSegmentationResults`) before sending to
 * the frontend. `_embedding` is a several-KB-per-polyline blob written by the
 * microtubule **v7** model; omitting it saves ~30-40 MB on a 100-frame video.
 *
 * v5H writes no such field and the tracker no longer reads one, so this is now
 * purely about rows already in the database. It stays because those rows are
 * still served: dropping the strip would start shipping a dead payload to the
 * editor for every pre-existing microtubule video.
 */
export const EDITOR_OMITTED_POLYGON_FIELDS = ['_embedding'] as const;

/**
 * Build the API/wire response shape from a stored/validated polygon: spread
 * every field through (so future fields pass automatically), then perform the
 * two genuine transforms — promote the DB's scalar `parent_id` to the API's
 * `parentIds[]`, and strip the editor-omitted fields (`_embedding`).
 */
function toApiPolygon(
  polygon: Record<string, unknown>,
  fallbackId: () => string
): SegmentationPolygon {
  const { parent_id, ...rest } = polygon;
  const api = rest as Record<string, unknown>;
  for (const omitted of EDITOR_OMITTED_POLYGON_FIELDS) {
    delete api[omitted];
  }
  return {
    ...api,
    id: (api.id as string) || fallbackId(),
    points: ((api.points as SegmentationPoint[]) || []).map(p => ({
      x: p.x,
      y: p.y,
    })),
    area: (api.area as number) || 0,
    confidence: (api.confidence as number) || 0.8,
    type: (api.type as 'external' | 'internal') || 'external',
    parentIds:
      typeof parent_id === 'string' && parent_id ? [parent_id] : undefined,
  } as SegmentationPolygon;
}

// ─────────────────────────────────────────────────────────────────────
// Cross-frame propagation pure helpers (exported for unit tests)
// ─────────────────────────────────────────────────────────────────────

export interface TrackedPolyMeta {
  trackId: string;
  name?: string;
  partClass?: string;
}

export interface TrackDiff {
  renames: Map<string, { type: 'rename' } & TrackedPolyMeta>;
  deletes: Set<string>;
}

export function extractTrackedPolys(
  polys: unknown[]
): Map<string, TrackedPolyMeta> {
  const m = new Map<string, TrackedPolyMeta>();
  for (const p of polys) {
    const tid = (p as Record<string, unknown>).trackId;
    if (typeof tid !== 'string' || tid === '') {
      continue;
    }
    m.set(tid, {
      trackId: tid,
      name: (p as Record<string, unknown>).name as string | undefined,
      partClass: (p as Record<string, unknown>).partClass as
        | string
        | undefined,
    });
  }
  return m;
}

/** Prefix of the track ids the MEDUSA tracker mints (`filopodia.py`). */
const FILOPODIA_TRACK_ID_PREFIX = 'filo_';

export function diffTrackOps(
  previousPolys: unknown[],
  newPolys: unknown[]
): TrackDiff {
  const previousByTrack = extractTrackedPolys(previousPolys);
  const newByTrack = extractTrackedPolys(newPolys);
  const renames: TrackDiff['renames'] = new Map();
  const deletes: TrackDiff['deletes'] = new Set();
  for (const [tid, prev] of previousByTrack.entries()) {
    const next = newByTrack.get(tid);
    if (!next) {
      deletes.add(tid);
      continue;
    }
    if (prev.name !== next.name || prev.partClass !== next.partClass) {
      renames.set(tid, { type: 'rename', ...next });
    }
  }
  // Fresh tracks (in new but not previous) intentionally don't propagate
  // — they're user-painted on this frame only.
  return { renames, deletes };
}

export function parsePolygonsJsonForDiff(
  json: string,
  ctx: { currentImageId: string; parentVideoId: string | null }
): unknown[] {
  try {
    const raw = JSON.parse(json);
    if (Array.isArray(raw)) {
      return raw;
    }
    logger.warn(
      'Existing segmentation polygons not an array; cross-frame diff falls back to empty previous state',
      'SegmentationService',
      ctx
    );
    return [];
  } catch (err) {
    logger.error(
      'Existing segmentation polygons JSON malformed; cross-frame diff falls back to empty previous state',
      err as Error,
      'SegmentationService',
      ctx
    );
    return [];
  }
}

/** Geometry the editor sends when propagating a microtubule forward. */
export interface PropagatedPolyline {
  trackId?: string | null;
  /** Carried onto the propagated copy so the export visualization + metrics can
   *  draw/label it — buildInstanceLabelMap keys on instanceId, so a copy without
   *  one gets no "MT{n}" badge on the propagated frames. */
  instanceId?: string | null;
  name?: string | null;
  geometry?: 'polygon' | 'polyline';
  points: Array<{ x: number; y: number }>;
  /** What the microtubule is a copy of (see `CopiedPolyline.key`). The server
   *  reads it off the source frame; a client's is not looked at. */
  copyOf?: string;
}

/** What a propagate did with ONE microtubule — see
 *  `propagateTrackGeometryForward` for the meaning of each count. In a batch
 *  `framesSkipped` is the same on every entry: an unreadable frame is skipped
 *  for all of them. */
export interface PropagateTrackResult {
  trackId: string;
  framesUpdated: number;
  framesChanged: number;
  framesUnchanged: number;
  framesSkipped: number;
}

/**
 * Thrown when a track operation targets a video the user does not own / that
 * does not exist. The controller maps this to a 404 by `instanceof` rather than
 * matching a free-text message (which drift-breaks silently).
 */
export class VideoAccessError extends Error {
  constructor(message = 'Video not found or no access') {
    super(message);
    this.name = 'VideoAccessError';
  }
}

/** A microtubule to copy into other images of the project. */
export interface CopiedPolyline {
  /**
   * The one microtubule all its copies are copies of: its `instanceId` or, when
   * it is itself a copy, its `copyOf`. The model names every instance at random,
   * and nothing renames one afterwards. Not its `trackId`: the tracker replaces
   * those, and joins two microtubules in one when it takes them for the same; a
   * propagate that went by them would overwrite or drop somebody else's copy.
   */
  key: string;
  name?: string | null;
  /** The type label; null or absent clears it on an earlier copy. */
  mtType?: string | null;
  points: Array<{ x: number; y: number }>;
}

/** What happened to ONE image (or video) microtubules were copied into. */
export interface PropagateTargetResult {
  targetId: string;
  /**
   * - `changed`: at least one image was written
   * - `unchanged`: it already held exactly these microtubules
   * - `original`: the microtubules come from there; an original is never
   *   replaced by its own copy, nor doubled
   * - `segmented`: the caller took it for empty, and it is not any more
   * - `size_differs`: not the source's width and height, so the coordinates
   *   mean another place there (also when either size is unknown)
   * - `missing`: not (or no longer) an image of the source's project
   * - `busy`: a segmentation is waiting or running; its result would replace
   *   what was written
   * - `unreadable`: its stored polygons cannot be parsed
   * - `conflict`: somebody else kept writing it
   * - `failed`: the write failed; nothing is known about the reason here
   *
   * Only `changed` wrote anything.
   */
  outcome:
    | 'changed'
    | 'unchanged'
    | 'original'
    | 'segmented'
    | 'size_differs'
    | 'missing'
    | 'busy'
    | 'unreadable'
    | 'conflict'
    | 'failed';
  /** The rows that hold the microtubules now, written or already: the image
   *  itself, or the frames of a video. */
  imageIds: string[];
  /** Frames of a video left alone: another size, or unreadable. */
  skippedFrames: number;
  /** Microtubules left alone, because this is where they come from. */
  skippedOriginals: number;
}

/** A propagate to other images that makes no sense as asked: a target that is a
 *  single frame or the source itself, or two microtubules known by one id. */
export class PropagateTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PropagateTargetError';
  }
}

/**
 * A save was built on a read the database has since moved past.
 *
 * Why it exists: every save diffs the stored trackIds against the payload and
 * mirrors a "deleted" track onto every other frame of the video. Reproduced on
 * a real backend (2026-11-30): an editor that loaded a frame before a tracker
 * pass re-minted the trackIds saved it afterwards, the re-minted ids were
 * absent from its payload, and the save removed every polyline from every
 * sibling frame — 2 → 0 per frame, HTTP 200, no warning. Refusing the save is
 * the only safe answer: the client reloads and redoes its edit on the current
 * state. The controller answers it with 409 and this `code`.
 */
export class SegmentationConflictError extends Error {
  readonly code = 'SEGMENTATION_STALE' as const;
  constructor(
    message = 'Segmentation changed on the server since it was loaded'
  ) {
    super(message);
    this.name = 'SegmentationConflictError';
  }
}

/** Another writer holds rows that a propagate is about to write. */
class RowsInUseError extends SegmentationConflictError {}

/**
 * HTTP statuses with which the ML service judges the REQUEST itself — the
 * file, the model or a parameter — rather than its own state: the same image
 * gets the same answer on every attempt. 400 is a file that will not decode
 * (`input_depth.decode_or_400`), an unknown model or a refused field; 413 a
 * frame over a model's pixel ceiling; 415 a media type it does not take; 422
 * FastAPI's request validation. Timeouts, 5xx and connection errors are not
 * here: those can pass.
 */
const DETERMINISTIC_ML_STATUSES: ReadonlySet<number> = new Set([
  400, 413, 415, 422,
]);

/**
 * The ML service refused the request (a status in `DETERMINISTIC_ML_STATUSES`).
 * The message is the ML service's own `detail`, so it is what the user sees as
 * the reason; the queue fails such an item at once instead of retrying it. On
 * 2026-12-04 seven JPEGs that PIL refuses ("The file could not be decoded as
 * an image: OSError") were each sent four times.
 */
export class MlRequestRejectedError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'MlRequestRejectedError';
  }
}

/**
 * The ML service's `detail` as one readable line, or null for none. It comes
 * in three shapes: a string (`HTTPException(detail="…")`), an object (the 413
 * ceiling, the 500/504 envelopes with `error` and `message`) and FastAPI's
 * validation list of `{ loc, msg }`.
 */
export function mlDetailText(detail: unknown): string | null {
  if (typeof detail === 'string') {
    return detail.trim() || null;
  }
  if (Array.isArray(detail)) {
    const parts = detail.map(entry => {
      const { loc, msg } = (entry ?? {}) as { loc?: unknown; msg?: unknown };
      if (typeof msg !== 'string') {
        return JSON.stringify(entry);
      }
      return Array.isArray(loc) ? `${loc.join('.')}: ${msg}` : msg;
    });
    return parts.join('; ') || null;
  }
  if (detail && typeof detail === 'object') {
    const d = detail as Record<string, unknown>;
    if (
      typeof d.width === 'number' &&
      typeof d.height === 'number' &&
      typeof d.max_pixels === 'number'
    ) {
      return `The image is ${d.width} x ${d.height} px, more than the ${d.max_pixels} px this model accepts`;
    }
    if (typeof d.message === 'string') {
      return typeof d.error === 'string'
        ? `${d.error}: ${d.message}`
        : d.message;
    }
    return JSON.stringify(detail);
  }
  return null;
}

/** One sibling write of a cross-frame propagation: the new polygons, plus the
 *  `updatedAt` the propagation READ them at, so the write can be
 *  compare-and-set — a sibling the tracker rewrote in between must not be
 *  overwritten with polygons derived from its older state. */
export interface SiblingWrite {
  /** The sibling frame's image id — reported back so the editor can evict
   *  its cached copy, whose version this write moves. */
  imageId: string;
  /** Orders the save's writes the way the tracker orders its own. */
  frameIndex: number | null;
  segmentationId: string;
  readUpdatedAt: Date;
  polygonsJson: string;
  /** This write removes a track the sibling held (a delete-by-track), as
   *  opposed to only renaming / reclassifying one. */
  removesTracks: boolean;
}

/** What a track op did to the frame the editor is showing: the version it
 *  read and the version it wrote. The editor adopts `after` as its save
 *  precondition only when `before` is the version it holds — otherwise the
 *  frame had already moved under it, and its next save must still be refused.
 *  Absent when the op did not write that frame. */
export interface WatchedFrameVersion {
  imageId: string;
  before: Date;
  after: Date;
}

/** Interactive-transaction options for a save. The same values the tracker
 *  write-back uses: a delete-by-track rewrites every frame of a video (up to
 *  ~56 MB of polygon JSON on a 300-frame container), which the 5 s Prisma
 *  default does not reliably cover. */
const SAVE_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;

/**
 * Parse a frame's polygons for a WRITE path. Unlike `parsePolygonsJsonForDiff`
 * (lenient — returns `[]` on corrupt/non-array, which is safe only for a
 * read-only diff), this reports `corrupt` so a writer can SKIP a frame it cannot
 * read instead of overwriting the frame's real polygons with new geometry
 * (silent data loss).
 */
export function parsePolygonsForWrite(json: string): {
  polygons: unknown[];
  corrupt: boolean;
} {
  try {
    const parsed = JSON.parse(json);
    // An entry that is no polygon is as unreadable as broken JSON: the writers
    // look into every entry, and dropping it would be a guess.
    return Array.isArray(parsed) &&
      parsed.every(p => typeof p === 'object' && p !== null)
      ? { polygons: parsed, corrupt: false }
      : { polygons: [], corrupt: true };
  } catch {
    return { polygons: [], corrupt: true };
  }
}

/**
 * Remove every polygon carrying `trackId`. Returns the survivors plus the count
 * removed. Used by `deleteTrackAcrossVideo` and `upsertTrackPolyline`. The
 * save-time delete propagation (`computeCrossFrameTrackPropagation`) defines a
 * track by the same `trackId`-equality rule but via its own inline filter, so
 * the three agree conceptually on what "a track" is without sharing this code.
 */
export function removePolygonsWithTrackId(
  polys: unknown[],
  trackId: string
): { polygons: unknown[]; removed: number } {
  let removed = 0;
  const polygons = polys.filter(p => {
    if ((p as Record<string, unknown>).trackId === trackId) {
      removed++;
      return false;
    }
    return true;
  });
  return { polygons, removed };
}

/**
 * Set (or clear, when `mtType` is null) the microtubule type-label id on every
 * polyline whose `trackId` is in `trackIds`. Returns the new array plus how many
 * polygons actually changed — a no-op assignment (already that value) is not
 * counted, so callers can skip a DB write for an unchanged frame. Pure: never
 * mutates its input (changed polygons are shallow-copied).
 */
export function setPolygonsTrackType(
  polys: unknown[],
  trackIds: Set<string>,
  mtType: string | null
): { polygons: unknown[]; changed: number } {
  let changed = 0;
  const polygons = polys.map(p => {
    const rec = p as Record<string, unknown>;
    const tid = rec.trackId;
    if (typeof tid !== 'string' || !trackIds.has(tid)) {
      return p;
    }
    const current = typeof rec.mtType === 'string' ? rec.mtType : undefined;
    const next = mtType ?? undefined;
    if (current === next) {
      return p; // no-op
    }
    changed++;
    const copy = { ...rec };
    if (next === undefined) {
      delete copy.mtType;
    } else {
      copy.mtType = next;
    }
    return copy;
  });
  return { polygons, changed };
}

/**
 * Write the neurite -> soma assignment onto one frame's polygons.
 *
 * `assignments` maps a NEURITE polygon's id to the id of the soma polygon that
 * owns it; a polygon absent from the map has its `somaId` CLEARED (unless
 * `keepAssigned`, the automatic run: it only fills in). That is the
 * right default rather than "leave it alone": the map is a whole-frame answer
 * from one pipeline run, so a polygon the run did not attribute is one the
 * pipeline could not attribute, and keeping a stale value from an earlier run
 * would show the user an assignment nothing currently supports.
 *
 * Returns the new array plus how many polygons actually changed, so a caller
 * can skip the DB write for a frame whose assignment is unchanged. Pure: never
 * mutates its input.
 */
export function setPolygonsSomaId(
  polys: unknown[],
  assignments: ReadonlyMap<string, string>,
  options: { keepAssigned?: boolean } = {}
): { polygons: unknown[]; changed: number } {
  let changed = 0;
  const polygons = polys.map(p => {
    const rec = p as Record<string, unknown>;
    // Somas are never assigned to anything — they are what others are assigned
    // TO — and other project types' polygons must not be touched at all.
    if (rec.partClass !== 'neurite') {
      return p;
    }
    const id = typeof rec.id === 'string' ? rec.id : undefined;
    // Read through both fields: rows written before 2026-09-08 carry the
    // single `somaId`, newer ones the list. Mirrors the frontend's
    // `neuriteSomaIds()`.
    const current = Array.isArray(rec.somaIds)
      ? (rec.somaIds as unknown[]).filter(
          (v): v is string => typeof v === 'string' && v.length > 0
        )
      : typeof rec.somaId === 'string' && rec.somaId.length > 0
        ? [rec.somaId]
        : [];
    if (options.keepAssigned && current.length > 0) {
      return p;
    }
    const owner = id ? assignments.get(id) : undefined;
    const next = owner === undefined ? [] : [owner];

    const same =
      current.length === next.length &&
      current.every((v, i) => v === next[i]);
    if (same) {
      return p; // no-op
    }
    changed++;
    const copy = { ...rec };
    // The pipeline reports ONE owner per neurite (the majority owner), so a
    // run replaces the list rather than merging into it. That is the same
    // whole-frame-answer reasoning as clearing an unattributed polygon above:
    // a manual multi-assignment is a correction of the previous run, and
    // silently keeping it beside a fresh one would show an assignment the
    // current run does not support.
    delete copy.somaId; // legacy field is never written back
    if (next.length === 0) {
      delete copy.somaIds;
    } else {
      copy.somaIds = next;
    }
    return copy;
  });
  return { polygons, changed };
}

/**
 * Overwrite-or-insert a propagated polyline into one frame's polygon list: drop
 * any existing polyline already carrying `trackId` (overwrite) and put a fresh
 * copy that shares the trackId in its place (or at the end, where missing). `makeId` supplies a
 * unique per-polygon id so the frame's ids stay distinct.
 */
export function upsertTrackPolyline(
  polys: unknown[],
  trackId: string,
  polyline: PropagatedPolyline,
  makeId: () => string
): unknown[] {
  // Enforce the "valid polyline" invariant here so it travels with the value —
  // the helper is exported and a direct caller must not be able to persist a
  // degenerate (< 2 points) or NaN-coordinate polyline.
  const pts = polyline.points;
  if (
    !Array.isArray(pts) ||
    pts.length < 2 ||
    !pts.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))
  ) {
    throw new Error('Propagated polyline needs at least 2 finite points');
  }
  const { polygons } = removePolygonsWithTrackId(polys, trackId);
  // A copy that replaces one takes its PLACE in the list: the exports number the
  // microtubules of a picture in list order, so moving it to the end would make
  // "MT1" here another microtubule than on the frame it was propagated from.
  const place = polys.findIndex(
    p => (p as Record<string, unknown>).trackId === trackId
  );
  // The type label is the one per-polygon field the track owns that the source
  // frame does not send. The editor and the exports resolve it from EACH
  // frame's own polygon, so dropping it here un-typed the microtubule on every
  // later frame whenever its shape was propagated.
  const priorMtType = (
    polys.find(p => (p as Record<string, unknown>).trackId === trackId) as
      | Record<string, unknown>
      | undefined
  )?.mtType;
  const copy: Record<string, unknown> = {
    id: makeId(),
    trackId,
    type: 'external',
    geometry: polyline.geometry === 'polygon' ? 'polygon' : 'polyline',
    points: polyline.points.map(pt => ({ x: pt.x, y: pt.y })),
    area: 0,
    confidence: 1,
  };
  if (polyline.name) {
    copy.name = polyline.name;
  }
  // Carry the source instanceId so the export viz/metrics label the copy
  // (buildInstanceLabelMap keys on instanceId — a copy without one has no badge).
  if (polyline.instanceId) {
    copy.instanceId = polyline.instanceId;
  }
  if (typeof priorMtType === 'string' && priorMtType) {
    copy.mtType = priorMtType;
  }
  // It follows the microtubule that is propagated, not the one it replaces: a
  // native would become a "copy" and be overwritten by the next propagate from
  // the other image, a copy would no longer be found by it.
  if (polyline.copyOf) {
    copy.copyOf = polyline.copyOf;
  }
  // (Nothing before the first of them was removed, so its index still holds.)
  polygons.splice(place === -1 ? polygons.length : place, 0, copy);
  return polygons;
}

/** Every propagated polyline is at least two finite points. Checked before any
 *  frame is read, so a bad one cannot cost the read and then fail half way, and
 *  the answer does not depend on whether there is a frame to write. */
function assertPropagatable(
  polylines: ReadonlyArray<{ points: Array<{ x: number; y: number }> }>
): void {
  for (const { points } of polylines) {
    if (!Array.isArray(points) || points.length < 2) {
      throw new Error('Propagated polyline needs at least 2 points');
    }
    if (!points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))) {
      throw new Error('Propagated polyline needs at least 2 finite points');
    }
  }
}

/** A microtubule on its way to other frames, and how many took it. */
interface StampedTrack {
  polyline: PropagatedPolyline;
  trackId: string;
  framesChanged: number;
  framesUnchanged: number;
}

/**
 * One frame's polygons with the microtubules written in, in order, or null when
 * it already holds every one of them exactly. Counts per microtubule.
 */
function stampTracks(
  stored: unknown[],
  tracks: readonly StampedTrack[]
): unknown[] | null {
  let polygons = stored;
  let changed = false;
  for (const track of tracks) {
    if (trackPolylineMatches(polygons, track.trackId, track.polyline)) {
      track.framesUnchanged++;
      continue;
    }
    polygons = upsertTrackPolyline(
      polygons,
      track.trackId,
      track.polyline,
      uuidv4
    );
    track.framesChanged++;
    changed = true;
  }
  return changed ? polygons : null;
}

/** A long video is megabytes of JSON a frame at a time: let others in between. */
const breathe = async (n: number): Promise<void> => {
  if (n % 20 === 19) {
    await new Promise(resolve => setImmediate(resolve));
  }
};

const nothingCopied = (
  targetId: string,
  outcome: PropagateTargetResult['outcome']
): PropagateTargetResult => ({
  targetId,
  outcome,
  imageIds: [],
  skippedFrames: 0,
  skippedOriginals: 0,
});

/** The ids a copy gets in one target, the same on every frame of a video. */
interface CopyIdentity {
  instanceId: string;
  /** Only in a video of several frames, where it joins the copies to a track. */
  trackId?: string;
}

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

/** What this polygon is a copy of, if it is one. */
const copyOf = (polygon: unknown): string | undefined => {
  const key = (polygon as Record<string, unknown>).copyOf;
  return nonEmpty(key) ? key : undefined;
};

/** The microtubule this polygon IS: what its copies would be copies of. */
const originalKey = (polygon: unknown): string | undefined => {
  const { instanceId } = polygon as Record<string, unknown>;
  return copyOf(polygon) === undefined && nonEmpty(instanceId)
    ? instanceId
    : undefined;
};

/**
 * The ids that the copies of a microtubule have in a target and that are theirs
 * ALONE there, for one that a frame lacks to take: it belongs to the others. Not an
 * id that any other polygon of the target goes by: the tracker joins a copy with
 * the same filament where the model found it, or with another copy, and two
 * polylines of a frame in one track are deleted together. Judged over the whole
 * target, so that all its frames get the same ids.
 */
function copyIdentities(
  held: readonly unknown[]
): (key: string) => Partial<CopyIdentity> {
  const FIELDS = ['instanceId', 'trackId'] as const;
  const holders = new Map<unknown, Set<string | undefined>>();
  for (const polygon of held) {
    for (const field of FIELDS) {
      const id = (polygon as Record<string, unknown>)[field];
      const who = holders.get(id) ?? new Set();
      holders.set(id, who.add(copyOf(polygon)));
    }
  }
  const identities = new Map<string, Partial<CopyIdentity>>();
  for (const polygon of held) {
    const key = copyOf(polygon);
    if (key !== undefined) {
      const identity = identities.get(key) ?? {};
      for (const field of FIELDS) {
        const id = (polygon as Record<string, unknown>)[field];
        if (nonEmpty(id) && holders.get(id)?.size === 1) {
          identity[field] ??= id;
        }
      }
      identities.set(key, identity);
    }
  }
  return key => identities.get(key) ?? {};
}

/**
 * One frame's polygons with a copy of each microtubule in them, or the same array
 * when it already holds exactly that. Pure.
 *
 * An earlier copy is changed where it stands: it keeps its ids (the editor's
 * hidden state, the track) and its place in the list, because the exports number
 * the microtubules of a picture in list order. Other copies of the same one are
 * dropped. The ids of one that is new here come with it (`copyIdentities`).
 *
 * One pass over the frame: 146 microtubules into 300 frames is ordinary.
 */
export function placeCopies(
  stored: unknown[],
  copies: ReadonlyMap<
    string,
    { polyline: CopiedPolyline; identity: CopyIdentity }
  >,
  makeId: () => string
): unknown[] {
  let changed = false;
  const placed = new Set<string>();
  const contents = (polyline: CopiedPolyline): Record<string, unknown> => ({
    geometry: 'polyline',
    points: polyline.points.map(pt => ({ x: pt.x, y: pt.y })),
    ...(polyline.name ? { name: polyline.name } : {}),
    ...(polyline.mtType ? { mtType: polyline.mtType } : {}),
    copyOf: polyline.key,
  });

  const polygons = stored.flatMap(polygon => {
    const key = copyOf(polygon);
    const found = key === undefined ? undefined : copies.get(key);
    if (key === undefined || !found) {
      return [polygon];
    }
    if (placed.has(key)) {
      changed = true;
      return [];
    }
    placed.add(key);
    const prior = polygon as Record<string, unknown>;
    // (Taken out first, so a name or label the source no longer has goes too.)
    const { name: _name, mtType: _mtType, ...kept } = prior;
    const copy = { ...kept, ...contents(found.polyline) };
    if (isDeepStrictEqual(prior, copy)) {
      return [polygon];
    }
    changed = true;
    return [copy];
  });

  if (placed.size === copies.size) {
    return changed ? polygons : stored;
  }
  for (const [key, { polyline, identity }] of copies) {
    if (!placed.has(key)) {
      polygons.push({
        id: makeId(),
        type: 'external',
        class: 'microtubule',
        area: 0,
        confidence: 1,
        ...identity,
        ...contents(polyline),
      });
    }
  }
  return polygons;
}

/**
 * True when a frame ALREADY holds exactly what `upsertTrackPolyline` would
 * write for this track, so the caller can skip the DB write — the same
 * "report whether anything changed" contract as `setPolygonsTrackType` and
 * `setPolygonsSomaId` above. Pure.
 *
 * "Already holds" is deliberately narrow:
 *  - EXACTLY ONE polygon carries the track. Two means the frame has a
 *    duplicate the upsert would collapse, which is a change.
 *  - the same geometry kind, and the same points element-wise under strict
 *    equality. No tolerance: both sides are JSON round-trips of the same
 *    doubles, and a false "different" only costs one redundant write whereas
 *    a false "same" would silently refuse the user's edit.
 *  - the same name, instanceId and `copyOf`, compared the way the upsert writes
 *    them (an empty or missing value is "none"). A propagate after a rename with
 *    untouched geometry must still land.
 *
 * Fields the upsert does not write from the request (`id`, `mtType`, ...) are
 * not compared: skipping the write keeps them, which is what a no-op means.
 */
export function trackPolylineMatches(
  polys: unknown[],
  trackId: string,
  polyline: PropagatedPolyline
): boolean {
  const held = polys.filter(
    p => (p as Record<string, unknown> | null)?.trackId === trackId
  );
  if (held.length !== 1) {
    return false;
  }
  const rec = held[0] as Record<string, unknown>;
  const text = (v: unknown): string | undefined =>
    typeof v === 'string' && v.length > 0 ? v : undefined;
  // Absent geometry is 'polygon' on the stored side (backward compat) and
  // 'polyline' on the request side — each side's own default, as written.
  const storedGeometry = rec.geometry === 'polyline' ? 'polyline' : 'polygon';
  const nextGeometry = polyline.geometry === 'polygon' ? 'polygon' : 'polyline';
  if (
    storedGeometry !== nextGeometry ||
    text(rec.name) !== text(polyline.name) ||
    text(rec.instanceId) !== text(polyline.instanceId) ||
    text(rec.copyOf) !== text(polyline.copyOf)
  ) {
    return false;
  }
  const stored = rec.points;
  const next = polyline.points;
  if (
    !Array.isArray(stored) ||
    !Array.isArray(next) ||
    stored.length !== next.length
  ) {
    return false;
  }
  return stored.every((pt, i) => {
    const a = pt as { x?: unknown; y?: unknown } | null;
    return a?.x === next[i]?.x && a?.y === next[i]?.y;
  });
}

export interface SegmentationRequest {
  imageId: string;
  model?: KnownModelId;
  threshold?: number;
  userId: string;
  detectHoles?: boolean;
  // Per-request channel override for multi-channel video frames. When set,
  // the worker swaps the trailing "<channel>.<ext>" segment of the image's
  // originalPath so it reads the user-selected channel's PNG instead of the
  // default segmentation source.
  channel?: string;
  // Channels to MERGE into the one image that is segmented, for a model whose
  // registry entry says `mergesChannels`. Each is read from its own per-frame
  // file and sent to the ML service, which does the merging at native depth.
  // Ignored for an image that is not a frame of a multi-channel container.
  channels?: string[];
}

// The path rules live in utils/channelPath.ts so tests can import them
// without dragging in the heavy service module.
import { frameChannelPath, framePicturePath } from '../utils/channelPath';

export interface SegmentationResponse {
  success: boolean;
  polygons: SegmentationPolygon[];
  polylines?: SegmentationPolygon[]; // Sperm model returns separate polylines
  model_used: string;
  threshold_used: number;
  processing_time: number | null;
  confidence?: number | null;
  image_size: {
    width: number;
    height: number;
  };
  imageWidth?: number;
  imageHeight?: number;
  // ISO timestamp of the segmentation row. Lets the editor's resegment
  // completion poll detect when the ML has written a NEW result (the
  // polygons themselves are deterministic, so this is the only signal that
  // reliably changes on a resegment).
  updatedAt?: string;
  error?: string;
  // spheroid_disintegration only: the paper's per-image read-out computed by
  // the ML service from the RASTER mask (see metrics/rasterImageMetrics.ts),
  // persisted in `segmentations.imageMetrics`.
  image_metrics?: Record<string, unknown> | null;
  // Input-regime warnings (e.g. a frame size the model was never validated on).
  warnings?: string[];
}

export interface SegmentationTaskStatus {
  taskId: string;
  status: JobStatus;
  progress?: number;
  result?: SegmentationResponse;
  error?: string;
  createdAt: Date;
  completedAt?: Date;
}

export interface ModelInfo {
  name: string;
  description: string;
  parameters: number;
  input_size: number[];
  available: boolean;
}

export interface ModelsResponse {
  models: ModelInfo[];
}

export interface ImageForSegmentation {
  id: string;
  name: string;
  originalPath: string;
  parentVideoId?: string | null;
  mimeType?: string | null;
  width?: number | null;
  height?: number | null;
}

/** What a save answers. */
export interface StoredSegmentation {
  id: string;
  imageId: string;
  polygons: SegmentationPolygon[];
  model: string;
  threshold: number;
  confidence: number | null;
  imageWidth: number | null;
  imageHeight: number | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  /** Present ONLY when this save was shared onto a static channel's other
   *  frames — see `resolveStaticShareChannel`. Omitted otherwise, so the
   *  response shape is unchanged for every image that is not a frame of a
   *  static-source container.
   *
   *  The frame ids, not just a count: the client has to invalidate exactly
   *  the frames that changed. A channel with partial coverage, or a frame
   *  whose alignment shift was never recorded, is deliberately left alone,
   *  and telling the editor those rows are now `segmented` would send its
   *  loader after segmentation that does not exist. */
  staticShare?: { frameIds: string[] };
  /** Present ONLY when a rename / reclassify / delete-by-track propagated
   *  onto sibling frames: the frames it rewrote. Their cached copies hold
   *  the version from before this save, and the editor's next save on one
   *  of them would otherwise be refused as stale. */
  propagated?: { frameIds: string[] };
}

/** Statuses of an image whose segmentation is waiting or running. */
const BUSY_STATUSES = ['queued', 'processing'];

/** How long a cancelled segmentation can still be at the ML service. */
const CANCELLED_RUN_MAX_MS = 15 * 60_000;

/** A propagate is read and tried again when the frames moved under it, or when
 *  somebody else was writing them; that one is given time to finish. */
const MAX_PROPAGATE_ATTEMPTS = 3;
const ROWS_IN_USE_WAIT_MS = 300;

async function withPropagateAttempts<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write();
    } catch (err) {
      if (
        !(err instanceof SegmentationConflictError) ||
        attempt === MAX_PROPAGATE_ATTEMPTS
      ) {
        throw err;
      }
      logger.info('A propagate starts over', 'SegmentationService', {
        attempt,
        reason: err.constructor.name,
      });
      if (err instanceof RowsInUseError) {
        await new Promise(resolve =>
          setTimeout(resolve, attempt * ROWS_IN_USE_WAIT_MS)
        );
      }
    }
  }
}

/**
 * Takes every row a propagate writes (the images, and their segmentations) before
 * it writes the first, and without waiting. Writing them one after another, it
 * would wait for rows of somebody who waits for those it holds: deleting images
 * takes an image before its segmentation, a forced re-segmentation the other way
 * round, so no order suits both. The deadlock ended whichever Postgres picked, the
 * deletion and the enqueueing included.
 */
async function lockRows(
  tx: Prisma.TransactionClient,
  imageIds: string[]
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "images" WHERE "id" IN (${Prisma.join(imageIds)}) FOR NO KEY UPDATE NOWAIT`;
  await tx.$queryRaw`SELECT 1 FROM "segmentations" WHERE "imageId" IN (${Prisma.join(imageIds)}) FOR NO KEY UPDATE NOWAIT`;
}

/** Postgres 55P03, what NOWAIT answers; a raw query's error is P2010 to Prisma. */
const isLockNotAvailable = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  err.code === 'P2010' &&
  err.meta?.code === '55P03';

const shortId = (): string => uuidv4().replace(/-/g, '').slice(0, 8);

/** Options of one ML call that are not part of what is asked. */
export interface MlCallOptions {
  /** A slot of `mlInferenceSlots` the caller already holds: the queue takes
   *  it before it claims a row. The call runs under it, and releases it once
   *  the ML service has answered, or after a client timeout once the ML is
   *  free again (`runMlInference`). Without it the call waits for a slot.
   *  A slot released before it is used was revoked by the queue's watchdog:
   *  the call then writes nothing and throws `PermitRevokedError`. */
  slot?: SemaphorePermit;
}

/**
 * ONE keep-alive pool to the ML service for the whole process, shared by every
 * `SegmentationService` (the queue worker, both controllers and server.ts each
 * build one). No socket cap: `mlInferenceSlots` bounds the inference requests
 * in flight, and a cap here would only be a second, unlogged queue — until
 * 2026-12 every instance had 4 sockets of its own.
 */
const mlAgentOptions = {
  keepAlive: true,
  maxFreeSockets: 2,
  timeout: 60000,
  keepAliveMsecs: 1000,
};
const ML_HTTP_AGENT = new HttpAgent(mlAgentOptions);
const ML_HTTPS_AGENT = new HttpsAgent(mlAgentOptions);

export class SegmentationService {
  private httpClient: AxiosInstance;
  private probeClient: AxiosInstance;
  private pythonServiceUrl: string;

  constructor(
    private prisma: PrismaClient,
    private imageService: ImageService
  ) {
    // Python microservice URL - can be configured via environment
    this.pythonServiceUrl = config.SEGMENTATION_SERVICE_URL;

    // Inference and other work. Every inference request passes
    // `mlInferenceSlots` first; each sets its own timeout.
    this.httpClient = axios.create({
      baseURL: this.pythonServiceUrl,
      timeout: 300000, // 5 minutes, for a call that sets none
      headers: {
        Accept: 'application/json',
      },
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      maxRedirects: 5,
      decompress: true,
      httpAgent: ML_HTTP_AGENT,
      httpsAgent: ML_HTTPS_AGENT,
    });

    // The liveness probe: connections of its own, a short timeout
    // (mlInferenceSlots.ts ML_PROBE_*).
    this.probeClient = axios.create({
      baseURL: this.pythonServiceUrl,
      timeout: ML_PROBE_TIMEOUT_MS,
      headers: { Accept: 'application/json' },
      httpAgent: ML_PROBE_HTTP_AGENT,
      httpsAgent: ML_PROBE_HTTPS_AGENT,
    });

    // Add request/response interceptors for logging (only if httpClient is properly initialized)
    if (this.httpClient && this.httpClient.interceptors) {
      this.httpClient.interceptors.request.use(
        config => {
          logger.info(
            'Sending request to Python service',
            'SegmentationService',
            {
              url: config.url,
              method: config.method,
              baseURL: config.baseURL,
            }
          );
          return config;
        },
        error => {
          logger.error(
            'Request interceptor error',
            error instanceof Error ? error : undefined,
            'SegmentationService'
          );
          return Promise.reject(error);
        }
      );

      this.httpClient.interceptors.response.use(
        response => {
          logger.info(
            'Received response from Python service',
            'SegmentationService',
            {
              status: response.status,
              url: response.config.url,
            }
          );
          return response;
        },
        error => {
          logger.error(
            'Response interceptor error',
            error instanceof Error ? error : undefined,
            'SegmentationService',
            {
              status: error.response?.status,
              url: error.config?.url,
            }
          );
          return Promise.reject(error);
        }
      );

      // Retry interceptor for transient ML service connection errors
      this.httpClient.interceptors.response.use(
        response => response,
        async error => {
          const retryConfig = error.config;
          if (!retryConfig) {
            throw error;
          }

          retryConfig.__retryCount = retryConfig.__retryCount || 0;

          const isTransient =
            error.code === 'ECONNREFUSED' ||
            error.code === 'ETIMEDOUT' ||
            error.code === 'ENOTFOUND';

          if (!isTransient || retryConfig.__retryCount >= 3) {
            throw error;
          }

          retryConfig.__retryCount += 1;
          const delay = Math.pow(2, retryConfig.__retryCount) * 1000;

          logger.warn(
            `ML service connection failed (${error.code}), retry ${retryConfig.__retryCount}/3 in ${delay}ms`,
            'SegmentationService'
          );

          await new Promise(resolve => setTimeout(resolve, delay));
          return this.httpClient(retryConfig);
        }
      );
    }
  }

  /**
   * Check if Python segmentation service is healthy
   */
  async checkServiceHealth(): Promise<boolean> {
    try {
      const response = await this.probeClient.get('/api/v1/health');
      return response.data.status === 'healthy';
    } catch (error) {
      logger.error(
        'Python segmentation service health check failed',
        error instanceof Error ? error : undefined,
        'SegmentationService'
      );
      return false;
    }
  }

  /**
   * Get available models from Python service
   */
  async getAvailableModels(): Promise<ModelsResponse> {
    try {
      const response = await this.httpClient.get('/api/v1/models');
      return response.data;
    } catch (error) {
      logger.error(
        'Failed to get available models',
        error instanceof Error ? error : undefined,
        'SegmentationService'
      );
      throw new Error(
        `Error loading available models: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  /**
   * Storage keys of the channels to merge for one image, in the order asked.
   *
   * Returns `null` for an image that is not a frame of a multi-channel
   * container (a still has one channel, and the caller reads its own file).
   * Throws for a channel the container does not have: segmenting what is left
   * would hand back a result that looks like the requested merge and is not.
   */
  private resolveMergeChannelPaths(
    image: { originalPath: string; parentVideoId?: string | null },
    channels: string[],
    containerChannels: unknown
  ): string[] | null {
    if (!image.parentVideoId) {
      return null;
    }
    const declared = Array.isArray(containerChannels)
      ? (containerChannels as Array<{
          name: string;
          sparseFill?: Record<string, number> | null;
        }>)
      : [];
    const paths: string[] = [];
    for (const name of channels) {
      const meta = declared.find(c => c?.name === name);
      if (!meta) {
        throw new Error(
          `Channel '${name}' does not exist on this image. Available: ${declared.map(c => c.name).join(', ') || 'none'}`
        );
      }
      const resolved = frameChannelPath(image.originalPath, meta);
      if (!resolved) {
        return null;
      }
      paths.push(resolved);
    }
    return paths;
  }

  /**
   * Segment one image through `POST /api/v1/segment` and store the result.
   *
   * The request waits for a slot of `mlInferenceSlots` (or runs under
   * `options.slot`), and only then is it built and sent, so its timeout
   * covers its own upload and inference and never another caller's.
   */
  async requestSegmentation(
    request: SegmentationRequest,
    options: MlCallOptions = {}
  ): Promise<SegmentationResponse> {
    const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

    // Log request for debugging in development
    logger.debug('Segmentation request (dev mode)', 'SegmentationService', {
      'segmentation.image_id': request.imageId,
      'segmentation.model': request.model || 'hrnet',
      'segmentation.threshold': request.threshold || 0.5,
      'segmentation.detect_holes': request.detectHoles || false,
      'segmentation.user_id': request.userId,
      'request.id': requestId,
      'operation.name': 'segmentation_request',
    });

    const {
      imageId,
      model = 'hrnet',
      threshold = 0.5,
      userId,
      detectHoles,
      channel,
      channels,
    } = request;
    const startTime = Date.now();
    // Whether this attempt got as far as its ML request. A failure before that
    // with a slot that is no longer held means the watchdog took the attempt
    // over while it was stuck (`PermitRevokedError`'s case): its 'failed'
    // would land on an image a newer attempt has claimed.
    let mlPhaseStarted = false;

    try {
      logger.info('Starting segmentation request', 'SegmentationService', {
        imageId,
        model,
        threshold,
        detectHoles,
        userId,
        requestId,
      });

      // Get image details and verify ownership
      const image = await this.imageService.getImageById(imageId, userId);
      if (!image) {
        throw new Error('Image not found or no access');
      }

      // Project type / model compatibility check. Defense in depth — frontend
      // already filters the model dropdown, but a curl bypass would otherwise
      // allow e.g. running the sperm model on a wound project.
      const projectRecord = await this.prisma.project.findUnique({
        where: { id: image.projectId },
        select: { type: true, pixelSizeUm: true },
      });
      const projectType = (projectRecord?.type ||
        'spheroid') as import('../types/validation').ProjectType;
      const { isModelCompatibleWithType, MODEL_TYPE_COMPATIBILITY } =
        await import('../types/validation');
      if (!isModelCompatibleWithType(model, projectType)) {
        const allowed = MODEL_TYPE_COMPATIBILITY[projectType].join(', ');
        throw new Error(
          `Model '${model}' is not compatible with project type '${projectType}'. Allowed models: ${allowed}.`
        );
      }

      // Restricted module (MEDUSA): the requester must hold it for both the
      // model and the project type. Every single-frame path ends here (queue
      // worker, editor resegment); `requestBatchSegmentation` refuses
      // restricted models instead. Answered like a missing image.
      if (
        !(await canUseModel(userId, model)) ||
        !(await canUseProjectType(userId, projectType))
      ) {
        throw new Error('Image not found or no access');
      }

      // Nothing is written for an attempt whose slot was taken from it: the
      // image is the newer attempt's now (`PermitRevokedError`).
      assertSlotHeld(options.slot);

      // Update image status to processing
      await this.imageService.updateSegmentationStatus(
        imageId,
        'processing',
        userId
      );

      // Get image buffer from storage. If the caller passed a channel
      // override for a multi-channel video frame, rewrite the path to point
      // at that channel's PNG; for non-frame rows (or no channel set) the
      // helper is a no-op and we read the default originalPath. On a gap of a
      // channel recorded every N-th frame it is the picture the editor shows
      // there, never the constant fill stored under the gap's own number.
      const storage = getStorageProvider();
      const container = image.parentVideoId
        ? await this.prisma.image.findUnique({
            where: { id: image.parentVideoId },
            select: { channels: true, pixelSizeUm: true },
          })
        : null;
      const resolvedPath = framePicturePath(
        image.originalPath,
        channel,
        container?.channels
      );
      if (channel && resolvedPath !== image.originalPath) {
        logger.info(
          'Channel override applied for video-frame segmentation',
          'SegmentationService',
          { imageId, channel, originalPath: image.originalPath, resolvedPath }
        );
      }
      // A model that merges channels gets every picked channel's own file;
      // the first goes in `file`, the rest in `extra_channels`.
      const mergePaths =
        channels?.length && modelMergesChannels(model)
          ? this.resolveMergeChannelPaths(
              image,
              channels,
              container?.channels
            )
          : null;
      const imageBuffer = await storage.getBuffer(
        mergePaths?.[0] ?? resolvedPath
      );

      if (!imageBuffer) {
        throw new Error('Failed to load image from storage');
      }
      const extraChannelBuffers: Buffer[] = [];
      for (const extraPath of mergePaths?.slice(1) ?? []) {
        const buffer = await storage.getBuffer(extraPath);
        if (!buffer) {
          // Never segment a subset silently: the result would look like the
          // merge the user asked for and be something else.
          throw new Error(
            `Failed to load channel file from storage: ${extraPath}`
          );
        }
        extraChannelBuffers.push(buffer);
      }

      // Prepare form data for Python service. The filename has to
      // satisfy the ML service's split('.')-based extension check;
      // video-frame Image rows carry names like "video.nd2 (frame 98)"
      // which fail that check. safeMlFilename normalises both shapes.
      const formData = new FormData();
      formData.append('file', imageBuffer, {
        filename: safeMlFilename(image),
        contentType: image.mimeType || 'image/jpeg',
      });

      // Add model, threshold and detect_holes parameters to form data
      formData.append('model', model);
      formData.append('threshold', threshold.toString());
      formData.append('detect_holes', (detectHoles ?? true).toString());
      // The image's pixel size, for the models that read it: spheroid
      // disintegration resamples the frame to the 1.28 µm/px it was validated
      // at, MEDUSA to 0.09678 µm/px and requires it. Every other model's
      // /segment answers 400 to the field, so it is appended only here, and
      // only with a usable value.
      let pixelSizeUm: number | null = null;
      if (modelReadsPixelSize(model)) {
        pixelSizeUm = resolveSegmentationPixelSizeUm({
          container: container?.pixelSizeUm,
          image: image.pixelSizeUm,
          project: projectRecord?.pixelSizeUm,
        });
      }
      // MEDUSA cannot run without a scale; never send it a frame without one.
      if (modelRequiresPixelSize(model) && pixelSizeUm === null) {
        throw new Error(PIXEL_SIZE_REQUIRED_MESSAGE);
      }
      const pixelSizeField = pixelSizeFormValue(model, pixelSizeUm);
      if (pixelSizeField !== null) {
        formData.append('pixel_size_um', pixelSizeField);
      }
      // A drift-corrected or registered frame carries a zero-filled border
      // the microtubule model would trace as microtubules: send the shifts it
      // went through, and the ML hides that border and cuts the centerlines
      // to it. Only this model accepts the field (400 otherwise), and only a
      // frame that was shifted sends it, so every other body is unchanged.
      let frameShifts: FrameShift[] | null = null;
      if (model === 'microtubule' && image.parentVideoId) {
        frameShifts = await frameShiftsFor(resolvedPath, container?.channels);
        if (frameShifts) {
          formData.append('frame_shifts', JSON.stringify(frameShifts));
        }
      }
      extraChannelBuffers.forEach((buffer, i) => {
        formData.append('extra_channels', buffer, {
          filename: `channel_${i + 1}.png`,
          contentType: 'image/png',
        });
      });

      logger.info(
        'Sending segmentation request to ML service',
        'SegmentationService',
        {
          imageId,
          imageName: image.name,
          imageSize: imageBuffer.length,
          model,
          threshold,
          detectHoles,
          pixelSizeUm: pixelSizeField,
          mlServiceUrl: this.pythonServiceUrl,
          requestId,
        }
      );

      // `post()` is CALLED inside the slot: axios arms the timeout only then
      // (see mlInferenceSlots.ts), so waiting for the slot costs no budget.
      // The body is BYTES, not the form-data stream, built inside the slot so
      // only the request being sent holds it (utils/multipartBody.ts).
      const timeoutMs = segmentationTimeoutMs(image.width, image.height);
      mlPhaseStarted = true;
      const response = await runMlInference(
        () =>
          this.httpClient.post('/api/v1/segment', multipartBody(formData), {
            headers: {
              ...formData.getHeaders(),
              'x-request-id': requestId,
              'x-user-id': userId,
              'x-operation': 'segmentation_request',
            },
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
            timeout: timeoutMs,
          }),
        { slot: options.slot, timeoutMs }
      );

      // Validate response data exists before assignment
      if (!response || !response.data) {
        const error = new Error(
          'Invalid response from ML service: missing data'
        );
        logger.error(
          'ML service response validation failed',
          error,
          'SegmentationService',
          { response, requestId }
        );
        throw error;
      }

      const segmentationResult: SegmentationResponse = response.data;
      // An ML older than `frame_shifts` drops the field without an error and
      // traces the border again: say so (the answer is saved as before).
      confirmShiftsApplied(frameShifts, response.data, '/segment', {
        imageId,
        requestId,
      });

      // Validate segmentation results. A polyline model (microtubule, sperm)
      // answers under `polylines` with `polygons: []`, and both are saved
      // (saveSegmentationResultsInternal merges them): empty means neither.
      // Counting `polygons` alone warned on every microtubule frame (76 times
      // for one film, 2026-12-18) and flagged each healthy result as empty.
      const polygonCount = segmentationResult.polygons?.length || 0;
      const polylineCount = segmentationResult.polylines?.length || 0;
      const totalDuration = Date.now() - startTime;

      if (polygonCount === 0 && polylineCount === 0) {
        logger.warn(
          'Segmentation returned 0 polygons and 0 polylines - this may indicate an issue',
          'SegmentationService',
          {
            imageId,
            model: segmentationResult.model_used,
            threshold: segmentationResult.threshold_used,
            imageName: image.name,
            imageSize: segmentationResult.image_size,
            requestId,
          }
        );

        // Still save the results but with a warning flag
        segmentationResult.error =
          'No polygons detected - image may not contain detectable cells or threshold may need adjustment';
      }

      // Save segmentation results to database
      await this.saveSegmentationResultsInternal(imageId, segmentationResult);

      // Update image status - use 'segmented' even with 0 polygons to allow user review
      await this.imageService.updateSegmentationStatus(
        imageId,
        'segmented',
        userId
      );

      // Calculate vertices statistics for logging
      const verticesStats = segmentationResult.polygons.map(
        p => p.points?.length || 0
      );
      const totalVertices = verticesStats.reduce(
        (sum, count) => sum + count,
        0
      );
      const avgVertices =
        verticesStats.length > 0 ? totalVertices / verticesStats.length : 0;
      const maxVertices = Math.max(...verticesStats, 0);
      const minVertices = Math.min(...verticesStats, 0);

      logger.info(
        'Segmentation completed successfully',
        'SegmentationService',
        {
          imageId,
          model: segmentationResult.model_used,
          polygonCount: segmentationResult.polygons.length,
          processingTime: segmentationResult.processing_time,
          totalDuration,
          requestId,
          verticesStats: {
            total: totalVertices,
            average: Math.round(avgVertices),
            max: maxVertices,
            min: minVertices,
            perPolygon: verticesStats,
          },
        }
      );

      return segmentationResult;
    } catch (caught) {
      let error = caught;
      if (
        !(error instanceof PermitRevokedError) &&
        !mlPhaseStarted &&
        options.slot?.released
      ) {
        // Failed BEFORE its ML request (an image or project read that
        // rejected late) after the watchdog had already revoked the slot:
        // superseded as well. After the ML phase the slot is released by
        // the request itself (an ordinary timeout among them), which stays
        // this attempt's own failure to settle and retry.
        logger.warn(
          'Segmentation attempt failed after its slot was revoked; superseded',
          'SegmentationService',
          {
            imageId,
            userId,
            requestId,
            cause: caught instanceof Error ? caught.message : String(caught),
          }
        );
        error = new PermitRevokedError();
      }
      if (error instanceof PermitRevokedError) {
        // Superseded, not failed: the queue's watchdog took this attempt's
        // slot and put its row back, and a newer attempt may be segmenting
        // the image right now. Writing 'failed' here would overwrite that
        // attempt's 'processing'. Rethrown as it is, so the queue knows too.
        logger.warn(
          'Segmentation attempt superseded; its image is left to the newer attempt',
          'SegmentationService',
          { imageId, userId, requestId }
        );
        throw error;
      }
      const totalDuration = Date.now() - startTime;
      const axiosError = error as AxiosError;

      // Update image status to failed
      try {
        await this.imageService.updateSegmentationStatus(
          imageId,
          'failed',
          userId
        );
      } catch (statusError) {
        logger.error(
          'Failed to update image status to failed',
          statusError instanceof Error ? statusError : undefined,
          'SegmentationService'
        );
      }

      logger.error(
        'Segmentation failed',
        error instanceof Error ? error : new Error(String(error)),
        'SegmentationService',
        {
          imageId,
          userId,
          model,
          threshold,
          requestId,
          totalDuration,
          httpStatus: axiosError.response?.status,
          httpStatusText: axiosError.response?.statusText,
          responseData: axiosError.response?.data,
          requestUrl: axiosError.config?.url,
          requestMethod: axiosError.config?.method,
          mlServiceUrl: this.pythonServiceUrl,
        }
      );

      const status = axiosError.response?.status;
      const detail = mlDetailText(
        (axiosError.response?.data as { detail?: unknown } | undefined)?.detail
      );
      if (status !== undefined && DETERMINISTIC_ML_STATUSES.has(status)) {
        // The ML's own words are the reason the user is shown.
        throw new MlRequestRejectedError(
          status,
          detail ?? `The ML service refused the image (HTTP ${status})`
        );
      } else if (status === 500) {
        throw new Error(
          `Segmentation service error: ${detail ?? 'Internal ML service error'}`
        );
      } else if (axiosError.code === 'ECONNREFUSED') {
        throw new Error('ML service unavailable - connection refused');
      } else if (axiosError.code === 'ETIMEDOUT') {
        throw new Error('ML service not responding - request timed out');
      } else {
        throw new Error(
          `Segmentation error: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    }
  }

  /**
   * Save segmentation results to database
   */
  public async saveSegmentationResults(
    imageId: string,
    polygons: SegmentationPolygon[],
    model: string,
    threshold: number,
    _confidence: number | null = null,
    processingTime: number | null = null,
    imageWidth: number | null = null,
    imageHeight: number | null = null,
    _userId: string,
    // The ML service's raster read-out (spheroid_disintegration). Must be
    // passed through: the queue worker saves AFTER requestSegmentation already
    // saved, and dropping it here would overwrite the stored read-out with null.
    imageMetrics: Record<string, unknown> | null = null
  ): Promise<void> {
    // Create compatible segmentation result object
    const segmentationResult: SegmentationResponse = {
      success: true,
      polygons: polygons,
      model_used: model,
      threshold_used: threshold,
      processing_time: processingTime ? processingTime / 1000 : null,
      image_size: {
        width: imageWidth || 0,
        height: imageHeight || 0,
      },
      image_metrics: imageMetrics,
    };

    return this.saveSegmentationResultsInternal(imageId, segmentationResult);
  }

  /**
   * Internal method to save segmentation results to database
   */
  private async saveSegmentationResultsInternal(
    imageId: string,
    segmentationResult: SegmentationResponse
  ): Promise<void> {
    try {
      // Log the full segmentation result for debugging
      logger.info(
        'Received segmentation result for saving',
        'SegmentationService',
        {
          imageId,
          hasImageSize: !!segmentationResult.image_size,
          imageSize: segmentationResult.image_size,
          polygonCount: segmentationResult.polygons?.length || 0,
          modelUsed: segmentationResult.model_used,
          thresholdUsed: segmentationResult.threshold_used,
        }
      );

      // Validate required fields
      if (!segmentationResult.image_size) {
        throw new Error('Missing image_size in segmentation result');
      }

      if (
        typeof segmentationResult.image_size.width !== 'number' ||
        typeof segmentationResult.image_size.height !== 'number'
      ) {
        throw new Error(
          `Invalid image size format: width=${segmentationResult.image_size.width}, height=${segmentationResult.image_size.height}`
        );
      }

      // Merge polylines into polygons array (sperm model returns both)
      const allPolygons = [
        ...(segmentationResult.polygons || []),
        ...(segmentationResult.polylines || []),
      ];

      // Validate and clean polygons/polylines before storage
      const validPolygons = allPolygons.filter(polygon => {
        // Validate polygon structure
        if (!polygon || typeof polygon !== 'object') {
          logger.warn(
            'Invalid polygon structure detected',
            'SegmentationService',
            { polygon }
          );
          return false;
        }

        // Polylines need at least 2 points, polygons need at least 3
        const minPoints = polygon.geometry === 'polyline' ? 2 : 3;
        if (
          !Array.isArray(polygon.points) ||
          polygon.points.length < minPoints
        ) {
          logger.warn(
            'Polygon/polyline has insufficient points',
            'SegmentationService',
            {
              pointsLength: polygon.points?.length,
              geometry: polygon.geometry,
              minRequired: minPoints,
            }
          );
          return false;
        }

        // Validate each point
        const validPoints = polygon.points.every(point => {
          return (
            point !== null &&
            point !== undefined &&
            typeof point.x === 'number' &&
            typeof point.y === 'number' &&
            !isNaN(point.x) &&
            !isNaN(point.y) &&
            isFinite(point.x) &&
            isFinite(point.y)
          );
        });

        if (!validPoints) {
          logger.warn('Polygon has invalid points', 'SegmentationService', {
            points: polygon.points,
          });
          return false;
        }

        // Validate polygon type
        if (!polygon.type || !['external', 'internal'].includes(polygon.type)) {
          logger.warn(
            'Polygon has invalid or missing type',
            'SegmentationService',
            {
              type: polygon.type,
            }
          );
          return false;
        }

        // Validate parentIds for internal polygons
        if (
          polygon.type === 'internal' &&
          polygon.parentIds &&
          (!Array.isArray(polygon.parentIds) ||
            polygon.parentIds.some(id => typeof id !== 'string'))
        ) {
          logger.warn(
            'Internal polygon has invalid parentIds',
            'SegmentationService',
            {
              parentIds: polygon.parentIds,
            }
          );
          return false;
        }

        return true;
      });

      // Count polygon types for logging
      const externalCount = validPolygons.filter(
        p => p.type === 'external'
      ).length;
      const internalCount = validPolygons.filter(
        p => p.type === 'internal'
      ).length;

      logger.info('Polygon validation results', 'SegmentationService', {
        originalCount: segmentationResult.polygons?.length || 0,
        validCount: validPolygons.length,
        externalCount,
        internalCount,
        filteredOut:
          (segmentationResult.polygons?.length || 0) - validPolygons.length,
      });

      // Assign IDs to polygons and convert to DB storage shape. toDbPolygon
      // spreads every (already-validated) field through and collapses
      // parentIds[] -> parent_id, so new optional fields need no edits here.
      const polygonsWithIds = validPolygons.map((polygon, index) => {
        // Generate ID if missing
        if (!polygon.id) {
          polygon.id = `polygon_${index + 1}`;
        }

        // toStoredPolygon also preserves the historical defaults of the two
        // numeric fields; the temporal vote stores through the same helper.
        return toStoredPolygon(
          polygon as SegmentationPolygon & Record<string, unknown>
        );
      });

      // Validate parent_id references
      polygonsWithIds.forEach(polygon => {
        if (polygon.parent_id) {
          const parentExists = polygonsWithIds.some(
            p => p.id === polygon.parent_id
          );
          if (!parentExists) {
            logger.warn(
              'Polygon has invalid parent_id reference',
              'SegmentationService',
              {
                polygonId: polygon.id,
                parentId: polygon.parent_id,
                availableIds: polygonsWithIds.map(p => p.id),
              }
            );
            // Clear invalid parent_id
            delete polygon.parent_id;
          }
        }
      });

      // Convert polygons to JSON format for storage
      const segmentationData = {
        polygons: polygonsWithIds,
        modelUsed: segmentationResult.model_used,
        thresholdUsed: segmentationResult.threshold_used,
        processingTime: segmentationResult.processing_time,
        imageSize: segmentationResult.image_size,
        createdAt: new Date(),
        polygonCount: polygonsWithIds.length,
        averageConfidence:
          polygonsWithIds.length > 0
            ? polygonsWithIds.reduce(
                (sum, p) => sum + ((p.confidence as number) || 0),
                0
              ) / polygonsWithIds.length
            : 0,
      };

      // The exact string stored, so the raster read-out below can be tied to
      // it by hash (a later rewrite of the polygons invalidates it).
      const polygonsJson = JSON.stringify(polygonsWithIds);
      const imageMetricsJson = serialiseImageMetricsForStorage(
        segmentationResult.image_metrics,
        polygonsJson
      );
      if (segmentationResult.warnings && segmentationResult.warnings.length) {
        logger.warn(
          'Segmentation input outside the validated regime',
          'SegmentationService',
          { imageId, warnings: segmentationResult.warnings }
        );
      }

      // Log upsert data
      const upsertData = {
        where: { imageId },
        update: {
          polygons: polygonsJson,
          imageMetrics: imageMetricsJson,
          model: segmentationResult.model_used,
          threshold: segmentationResult.threshold_used,
          confidence: segmentationData.averageConfidence,
          processingTime: segmentationResult.processing_time
            ? Math.round(segmentationResult.processing_time * 1000)
            : null,
          imageWidth: segmentationResult.image_size.width,
          imageHeight: segmentationResult.image_size.height,
          updatedAt: new Date(),
        },
        create: {
          id: uuidv4(),
          imageId,
          polygons: polygonsJson,
          imageMetrics: imageMetricsJson,
          model: segmentationResult.model_used,
          threshold: segmentationResult.threshold_used,
          confidence: segmentationData.averageConfidence,
          processingTime: segmentationResult.processing_time
            ? Math.round(segmentationResult.processing_time * 1000)
            : null,
          imageWidth: segmentationResult.image_size.width,
          imageHeight: segmentationResult.image_size.height,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      };

      logger.info(
        'About to execute segmentation upsert',
        'SegmentationService',
        {
          imageId,
          updateImageWidth: upsertData.update.imageWidth,
          updateImageHeight: upsertData.update.imageHeight,
          createImageWidth: upsertData.create.imageWidth,
          createImageHeight: upsertData.create.imageHeight,
        }
      );

      // Save to database - create or update segmentation data
      const result = await this.prisma.segmentation.upsert(upsertData);

      previewService.notifyChanged([imageId]);

      logger.info(
        'Segmentation results saved to database',
        'SegmentationService',
        {
          imageId,
          polygonCount: polygonsWithIds.length,
          segmentationId: result.id,
        }
      );
    } catch (error) {
      logger.error(
        'Failed to save segmentation results',
        error instanceof Error ? error : undefined,
        'SegmentationService',
        {
          imageId,
        }
      );
      throw error;
    }
  }

  /**
   * Request batch segmentation for multiple images using ML service batch endpoint
   */
  async requestBatchSegmentation(
    images: ImageForSegmentation[],
    model = 'hrnet',
    threshold = 0.5,
    detectHoles = true,
    options: MlCallOptions = {}
  ): Promise<SegmentationResponse[]> {
    logger.info('Starting batch segmentation request', 'SegmentationService', {
      batchSize: images.length,
      model,
      threshold,
      imageIds: images.map(img => img.id),
    });

    // The batch endpoint checks no grant and sends no pixel size: a model that
    // needs either must go through `requestSegmentation`, one frame at a time.
    if (moduleForModel(model) !== null || modelRequiresPixelSize(model)) {
      throw new Error(
        `Model '${model}' is segmented one frame at a time, not in a batch`
      );
    }

    try {
      // Create FormData for batch request
      const formData = new FormData();
      const storage = getStorageProvider();
      const pictureOf = await framePictures(images);

      // Track valid images and their original indices
      const validImageIndices: number[] = [];

      // Add each valid image file to the form data
      for (let i = 0; i < images.length; i++) {
        const image = images[i];
        if (!image || !image.originalPath) {
          logger.warn(
            'Skipping invalid image at index',
            'SegmentationService',
            { index: i }
          );
          continue;
        }
        const imageBuffer = await storage.getBuffer(pictureOf(image));
        formData.append('files', imageBuffer, {
          filename: safeMlFilename(image),
          contentType: image.mimeType || 'image/jpeg',
        });

        // Track this valid image's original index
        validImageIndices.push(i);
      }

      // Add model, threshold and detectHoles parameters
      formData.append('model', model);
      formData.append('threshold', threshold.toString());
      formData.append('detect_holes', detectHoles.toString());

      logger.info(
        'Sending batch segmentation request to ML service',
        'SegmentationService',
        {
          batchSize: images.length,
          validImageCount: validImageIndices.length,
          model,
          threshold,
          detectHoles,
          mlServiceUrl: this.pythonServiceUrl,
        }
      );

      // Send request to ML service batch endpoint, inside the inference slot
      // like every request that occupies it (mlInferenceSlots.ts).
      const timeoutMs = 300000; // 5 minute timeout for batch processing
      const response = await runMlInference(
        () =>
          this.httpClient.post(
            '/api/v1/batch-segment',
            multipartBody(formData),
            {
              headers: {
                ...formData.getHeaders(),
              },
              timeout: timeoutMs,
              maxBodyLength: 100 * 1024 * 1024, // 100MB
              maxContentLength: 100 * 1024 * 1024,
            }
          ),
        { slot: options.slot, timeoutMs }
      );

      if (!response.data || !response.data.results) {
        logger.error(
          'Invalid response from ML service',
          new Error(
            `Invalid ML service response: status ${response.status}, data: ${JSON.stringify(response.data)}`
          )
        );
        throw new Error('Invalid response from ML service');
      }

      const batchResult = response.data;

      // Pre-allocate results array with failed responses for all images
      const results: SegmentationResponse[] = images.map(image => ({
        success: false,
        polygons: [],
        model_used: model,
        threshold_used: threshold,
        confidence: null,
        processing_time: null,
        image_size: { width: image.width || 0, height: image.height || 0 },
        error: 'Image skipped or invalid',
      }));

      // Process each ML result and map it back to the correct original index
      for (
        let resultIndex = 0;
        resultIndex < batchResult.results.length;
        resultIndex++
      ) {
        // Get the original image index for this result
        if (resultIndex >= validImageIndices.length) {
          logger.warn('More results than valid images', 'SegmentationService', {
            resultIndex,
            validImageCount: validImageIndices.length,
            resultsCount: batchResult.results.length,
          });
          break;
        }

        const originalIndex = validImageIndices[resultIndex];
        const result = batchResult.results[resultIndex];
        const image = images[originalIndex];

        if (!image) {
          logger.warn('Missing image for batch result', 'SegmentationService', {
            originalIndex,
            resultIndex,
          });
          continue;
        }

        // Success is decided by the ML service's own `success` flag alone.
        // Gating on `result.polygons` as well conflated two different things:
        // a *missing* key (a broken response) and an *empty array* (the model
        // ran fine and found nothing). The empty case is a legitimate answer —
        // an image with nothing on it — and must not be reported as a failure,
        // or the queue records `error: 'No polygons found'` for a healthy run.
        if (result.success) {
          const resultPolygons: SegmentationPolygon[] = result.polygons ?? [];
          // Polyline models (microtubule, sperm) return their detections under
          // `polylines` with `polygons: []`. Dropping the key here discards
          // every detection and makes the caller see an empty result, marking a
          // successfully segmented frame as `no_segmentation`. Latent today —
          // queueService's BATCH_LIMITS caps every model at 1, so this function
          // is unreachable from the queue — but it must not be a trap for
          // whoever re-enables batching.
          const resultPolylines: SegmentationPolygon[] = result.polylines ?? [];
          const allShapes = [...resultPolygons, ...resultPolylines];

          // Calculate vertices statistics for logging
          const verticesStats = allShapes.map(
            (p: SegmentationPolygon) => p.points?.length || 0
          );
          const totalVertices = verticesStats.reduce(
            (sum: number, count: number) => sum + count,
            0
          );
          const avgVertices =
            verticesStats.length > 0 ? totalVertices / verticesStats.length : 0;
          const maxVertices = Math.max(...verticesStats, 0);

          logger.info(
            'Batch segmentation completed successfully',
            'SegmentationService',
            {
              imageId: image.id,
              originalIndex,
              resultIndex,
              model: result.model_used,
              polygonCount: resultPolygons.length,
              polylineCount: resultPolylines.length,
              processingTime: result.processing_time,
              verticesStats: {
                total: totalVertices,
                average: Math.round(avgVertices),
                max: maxVertices,
                perPolygon: verticesStats,
              },
            }
          );

          // Update the pre-allocated result at the correct original index
          results[originalIndex] = {
            success: true,
            polygons: resultPolygons,
            polylines: resultPolylines,
            model_used: result.model_used,
            threshold_used: result.threshold_used,
            confidence: result.confidence,
            processing_time: result.processing_time,
            image_size: result.image_size,
          };
        } else {
          const failureReason =
            result.error || 'ML service returned no result for this image';

          logger.warn('Batch segmentation item failed', 'SegmentationService', {
            imageId: image.id,
            originalIndex,
            resultIndex,
            error: failureReason,
          });

          // Update with specific failure information
          results[originalIndex] = {
            success: false,
            polygons: [],
            model_used: model,
            threshold_used: threshold,
            confidence: null,
            processing_time: null,
            image_size: { width: image.width || 0, height: image.height || 0 },
            error: failureReason,
          };
        }
      }

      logger.info('Batch segmentation completed', 'SegmentationService', {
        batchSize: images.length,
        validImageCount: validImageIndices.length,
        successCount: results.filter(r => r.success).length,
        totalProcessingTime: batchResult.processing_time,
      });

      return results;
    } catch (error) {
      if (error instanceof PermitRevokedError) {
        // Not a failure of these images: the attempt was superseded, and
        // the queue must see that to leave their rows alone.
        throw error;
      }
      // Enhanced error logging for debugging ML service issues
      const axiosError = error as AxiosError;
      if (axiosError.isAxiosError) {
        logger.error('ML service HTTP error', error, 'SegmentationService', {
          batchSize: images.length,
          model,
          threshold,
          imageIds: images.map(img => img.id),
          mlServiceUrl: this.pythonServiceUrl,
          status: axiosError.response?.status,
          statusText: axiosError.response?.statusText,
          responseData: axiosError.response?.data,
          requestConfig: {
            url: axiosError.config?.url,
            method: axiosError.config?.method,
            contentType: axiosError.config?.headers?.['Content-Type'],
          },
        });
      } else {
        logger.error(
          'Batch segmentation failed',
          error instanceof Error ? error : undefined,
          'SegmentationService',
          {
            batchSize: images.length,
            model,
            threshold,
            imageIds: images.map(img => img.id),
          }
        );
      }

      // Return failed results for all images
      return images.map(image => ({
        success: false,
        polygons: [],
        model_used: model,
        threshold_used: threshold,
        confidence: null,
        processing_time: null,
        image_size: { width: image.width || 0, height: image.height || 0 },
        error: error instanceof Error ? error.message : 'Unknown error',
      }));
    }
  }

  /**
   * Get segmentation results for an image: `null` when it has none. An image
   * that does not exist, or that the user may not see, is a 404 `ApiError`.
   */
  async getSegmentationResults(
    imageId: string,
    userId: string
  ): Promise<SegmentationResponse | null> {
    logger.debug('Getting segmentation results', 'SegmentationService', {
      imageId,
      userId,
    });

    // Verify image ownership
    const image = await this.imageService.getImageById(imageId, userId);
    if (!image) {
      logger.debug('Image not found or no access', 'SegmentationService', {
        imageId,
        userId,
      });
      throw ApiError.notFound('Image not found');
    }

    // Get segmentation data
    const segmentationData = await this.prisma.segmentation.findUnique({
      where: { imageId },
    });

    if (!segmentationData) {
      logger.debug(
        'No segmentation data found for image',
        'SegmentationService',
        { imageId }
      );
      return null;
    }

    // Use centralized polygon validator for consistent parsing
    const polygonResult = PolygonValidator.parsePolygonData(
      segmentationData.polygons,
      'single-fetch',
      imageId
    );

    const polygons = polygonResult.isValid ? polygonResult.polygons : [];

    // Convert Polygon[] to SegmentationPolygon[] by adding required properties
    // toApiPolygon spreads every stored field through (so future metadata
    // passes automatically), promotes parent_id -> parentIds[], and strips
    // EDITOR_OMITTED_POLYGON_FIELDS (_embedding, legacy v7 rows) — the
    // ~30-40 MB saving on a 100-frame microtubule video.
    const segmentationPolygons: SegmentationPolygon[] = polygons.map(polygon =>
      toApiPolygon(polygon as unknown as Record<string, unknown>, uuidv4)
    );

    const result: SegmentationResponse = {
      success: true,
      polygons: segmentationPolygons,
      model_used: segmentationData.model,
      threshold_used: segmentationData.threshold,
      confidence: segmentationData.confidence,
      processing_time: segmentationData.processingTime
        ? segmentationData.processingTime / 1000
        : null,
      image_size: {
        width: segmentationData.imageWidth || 0,
        height: segmentationData.imageHeight || 0,
      },
      // Add image dimensions for frontend rendering
      imageWidth: segmentationData.imageWidth || 0,
      imageHeight: segmentationData.imageHeight || 0,
      // Surfaced so the editor's resegment poll can detect a fresh write.
      updatedAt: segmentationData.updatedAt?.toISOString(),
    };

    logger.debug(
      'Successfully retrieved segmentation results',
      'SegmentationService',
      {
        imageId,
        polygonCount: polygons.length,
        model: segmentationData.model,
        imageSize: `${segmentationData.imageWidth}x${segmentationData.imageHeight}`,
      }
    );

    return result;
  }

  /**
   * Update segmentation results for an image
   */
  async updateSegmentationResults(
    imageId: string,
    polygons: SegmentationPolygon[],
    userId: string,
    imageWidth?: number,
    imageHeight?: number,
    /** The `updatedAt` of the segmentation the client's edit is based on.
     *  `undefined` = no precondition (old clients); `null` = "I loaded no
     *  segmentation"; an ISO string = "I loaded this version". A mismatch
     *  throws `SegmentationConflictError` before anything is read or written
     *  beyond the frame itself. */
    expectedUpdatedAt?: string | null
  ): Promise<StoredSegmentation> {
    // The saves of one video run one at a time, in the order they came. A save
    // can rewrite every other frame: a propagated rename or delete, and on a
    // static channel the whole annotation. A save of another frame that is
    // checked meanwhile passes (its row is not rewritten yet) and commits first;
    // then the long one finds that row moved and is refused, although it was the
    // earlier one and its canvas is already gone (executed 2026-12-01: for 0.5 s
    // on 300 frames, 2.5 s on 1000). Two static shares do not even notice, and
    // each frame ends up with the other's annotation. In turn, it is the later
    // save that finds its row rewritten, and it is still on screen.
    const videoId = await this.readParentVideoId(imageId);
    const store = (): Promise<StoredSegmentation> =>
      this.storeSegmentationResults(
        imageId,
        polygons,
        userId,
        imageWidth,
        imageHeight,
        expectedUpdatedAt
      );
    return videoId ? inContainerOrder(videoId, store) : store();
  }

  /** Which video a frame belongs to, for ordering its saves and nothing else:
   *  failing to read it must not fail the save. */
  private async readParentVideoId(imageId: string): Promise<string | null> {
    try {
      const frame = await this.prisma.image.findUnique({
        where: { id: imageId },
        select: { parentVideoId: true },
      });
      return frame?.parentVideoId ?? null;
    } catch (err) {
      logger.warn(
        `Could not read which video a frame belongs to: ${(err as Error).message}`,
        'SegmentationService',
        { imageId }
      );
      return null;
    }
  }

  private async storeSegmentationResults(
    imageId: string,
    polygons: SegmentationPolygon[],
    userId: string,
    imageWidth: number | undefined,
    imageHeight: number | undefined,
    expectedUpdatedAt: string | null | undefined
  ): Promise<StoredSegmentation> {
    // Verify image ownership (here, not before the wait: it can end meanwhile)
    const image = await this.imageService.getImageById(imageId, userId);
    if (!image) {
      throw new Error('Image not found or no access');
    }

    // Is this frame's annotation SHARED with the rest of its container?
    // Resolved before the write because it decides what gets written: an
    // untracked polyline has to be given its cross-frame identity BEFORE the
    // copies are made from it (see the minting below).
    const shareChannel = await this.resolveStaticShareChannel(
      imageId,
      image.parentVideoId
    );

    // Check if segmentation exists
    const existingSegmentation = await this.prisma.segmentation.findUnique({
      where: { imageId },
    });

    // The client's precondition, checked before the sibling read so a stale
    // save costs one query. The writes below are compare-and-set against the
    // `updatedAt` read HERE, which also closes the read → write window for a
    // caller that sends no precondition at all.
    if (expectedUpdatedAt !== undefined) {
      // `null` = "I hold no polygons": stale only if the stored row HAS some
      // (a row the queue wrote as `[]` hides nothing from the client).
      const stale =
        expectedUpdatedAt === null
          ? existingSegmentation !== null &&
            parsePolygonsJsonForDiff(existingSegmentation.polygons, {
              currentImageId: imageId,
              parentVideoId: image.parentVideoId,
            }).length > 0
          : existingSegmentation === null ||
            existingSegmentation.updatedAt.getTime() !==
              new Date(expectedUpdatedAt).getTime();
      if (stale) {
        logger.info(
          'Refusing a segmentation save built on a stale read',
          'SegmentationService',
          {
            imageId,
            userId,
            expectedUpdatedAt,
            storedUpdatedAt:
              existingSegmentation?.updatedAt.toISOString() ?? null,
          }
        );
        throw new SegmentationConflictError();
      }
    }

    // On a shared (static-source) frame, give every untracked polyline a
    // `trackId` before it is stored.
    //
    // `projectStaticChannelResult` would mint them itself — but it does so on
    // the row it reads back, so the ids would exist in the database and NOT in
    // this response. The editor paints what the response returns, so its next
    // save would send the same polylines untracked again: `diffTrackOps` would
    // read the ids' absence as "the user deleted these tracks" and mirror the
    // deletion, and the polylines would be re-minted under NEW ids on every
    // single save. Anything keyed on `trackId` (the editor's hide/select state,
    // an mtType label, a kymograph selection) would be orphaned each time.
    // Minting here keeps the ids the copies carry identical to the ids the
    // client is handed back.
    const savedPolygons = shareChannel
      ? withMintedTrackIds(
          polygons as (SegmentationPolygon & ProjectablePolygon)[],
          () => `mt_${uuidv4().replace(/-/g, '').slice(0, 8)}`
        ).polygons
      : polygons;

    // Transform SegmentationPolygon[] to database format. toDbPolygon spreads
    // every field through (so trackId, name, partClass and any future field
    // round-trip — they're the basis of cross-frame identity and the user-set
    // label) and collapses parentIds[] -> parent_id. No per-field edits needed
    // when a new optional field is added.
    const dbPolygons = savedPolygons.map(polygon =>
      toDbPolygon(polygon as SegmentationPolygon & Record<string, unknown>)
    );
    const polygonsJson = JSON.stringify(dbPolygons);

    // Calculate statistics from polygons
    const externalPolygons = polygons.filter(
      (p: SegmentationPolygon) => p.type === 'external'
    );
    const internalPolygons = polygons.filter(
      (p: SegmentationPolygon) => p.type === 'internal'
    );
    const avgConfidence =
      polygons.reduce(
        (sum: number, p: SegmentationPolygon) => sum + (p.confidence || 0.8),
        0
      ) / polygons.length;

    if (existingSegmentation) {
      // Update existing segmentation
      const updateData: Prisma.SegmentationUpdateInput = {
        polygons: polygonsJson,
        confidence: avgConfidence,
        updatedAt: nextVersion(existingSegmentation.updatedAt),
      };

      // Update image dimensions if provided
      if (imageWidth && imageHeight) {
        updateData.imageWidth = imageWidth;
        updateData.imageHeight = imageHeight;
        logger.debug(
          'Updating segmentation with new image dimensions',
          'SegmentationService',
          {
            imageId,
            oldDimensions: `${existingSegmentation.imageWidth}x${existingSegmentation.imageHeight}`,
            newDimensions: `${imageWidth}x${imageHeight}`,
          }
        );
      }

      // Cross-frame propagation for microtubule tracks: if this frame is
      // a child of a video container and any polyline with a trackId was
      // renamed, reclassified, or deleted, mirror the same change onto
      // every sibling frame holding a polyline with that trackId. Runs
      // in a single Prisma transaction so the video stays consistent —
      // either all frames see the new state, or none of them do.
      const siblingUpdateOps =
        await this.computeCrossFrameTrackPropagation(
          image.parentVideoId,
          imageId,
          existingSegmentation.polygons,
          dbPolygons
        );

      // A save without a precondition may still write — but it may not take
      // tracked microtubules away from OTHER frames, because nothing shows it
      // ever saw them. The editor sends no token for a frame it did not fetch,
      // and an old bundle sends none at all. Reproduced on a real backend
      // after the token check alone was in place: a token-less stale save still
      // took the siblings 2 → 0. Judged on the sibling write PLAN, not on the
      // frame's own diff: a track no sibling holds costs nothing elsewhere.
      // The deliberate whole-track delete has its own route.
      if (
        expectedUpdatedAt === undefined &&
        siblingUpdateOps.some(op => op.removesTracks)
      ) {
        logger.info(
          'Refusing a save without a precondition that would delete tracks across the video',
          'SegmentationService',
          {
            imageId,
            userId,
            siblings: siblingUpdateOps.filter(op => op.removesTracks).length,
          }
        );
        throw new SegmentationConflictError(
          'A save that removes tracked microtubules from the whole video must say which version it was built on'
        );
      }

      // Every write is compare-and-set against the `updatedAt` it was derived
      // from: the frame against the row read above, each sibling against the
      // row the propagation read. A zero count means someone (the tracker, a
      // second tab) wrote in between; throwing INSIDE the callback rolls back
      // whatever this transaction already wrote, so a half-propagated delete
      // can never be committed.
      //
      // All rows are written in ASCENDING frameIndex — the order the tracker's
      // write-back takes its locks in. Writing this frame first and then the
      // siblings in query order could take two rows' locks in the opposite
      // order to a concurrent tracker chunk and deadlock against it.
      const unordered = Number.MAX_SAFE_INTEGER;
      const writes = [
        {
          segmentationId: existingSegmentation.id,
          readUpdatedAt: existingSegmentation.updatedAt,
          data: updateData as Prisma.SegmentationUpdateManyMutationInput,
          frameIndex: image.frameIndex ?? unordered,
          isFrame: true,
        },
        ...siblingUpdateOps.map(op => ({
          segmentationId: op.segmentationId,
          readUpdatedAt: op.readUpdatedAt,
          data: {
            polygons: op.polygonsJson,
            updatedAt: nextVersion(op.readUpdatedAt),
          } as Prisma.SegmentationUpdateManyMutationInput,
          frameIndex: op.frameIndex ?? unordered,
          isFrame: false,
        })),
      ].sort((a, b) => a.frameIndex - b.frameIndex);

      let updated: Awaited<
        ReturnType<typeof this.prisma.segmentation.findUniqueOrThrow>
      >;
      try {
        updated = await this.prisma.$transaction(async tx => {
          for (const w of writes) {
            const written = await tx.segmentation.updateMany({
              where: { id: w.segmentationId, updatedAt: w.readUpdatedAt },
              data: w.data,
            });
            if (written.count !== 1) {
              throw new SegmentationConflictError(
                w.isFrame
                  ? undefined
                  : 'A sibling frame changed on the server during the save'
              );
            }
          }
          return tx.segmentation.findUniqueOrThrow({
            where: { id: existingSegmentation.id },
          });
        }, SAVE_TX_OPTIONS);
      } catch (err) {
        // Postgres aborted the transaction on a write conflict or deadlock
        // with another writer: the same situation as a moved row.
        if (isWriteConflict(err)) {
          throw new SegmentationConflictError();
        }
        throw err;
      }

      if (siblingUpdateOps.length > 0) {
        logger.info(
          `Cross-frame propagation: ${siblingUpdateOps.length} sibling frames updated for video ${image.parentVideoId}`,
          'SegmentationService',
          { imageId, parentVideoId: image.parentVideoId }
        );
      }

      // A frame whose segmentation found nothing (or failed) has an empty row,
      // and the editor loads `segmented` frames only: without this what was
      // just drawn is gone from the canvas on the next visit. A frame that is
      // queued or processing keeps its status — that run settles it. The
      // polygons are committed, so a failure here must not fail the save.
      // Decided by the status as it is NOW, not as this save read it: a run can
      // have failed since, and one that was queued since keeps its own.
      if (savedPolygons.length > 0) {
        try {
          await this.imageService.updateSegmentationStatus(
            imageId,
            'segmented',
            userId,
            {
              from: ['no_segmentation', 'failed'],
              // Not if the annotations were deleted, or a run found nothing,
              // between this save's commit and here.
              segmentationAt: updated.updatedAt,
            }
          );
        } catch (err) {
          logger.warn(
            `Could not mark a hand-annotated frame as segmented: ${(err as Error).message}`,
            'SegmentationService',
            { imageId }
          );
        }
      }

      previewService.notifyChanged([imageId]);
      if (siblingUpdateOps.length > 0) {
        // A delete-by-track removes polylines from the siblings, which is a
        // change in what their previews draw.
        previewService.notifyContainerChanged(image.parentVideoId);
      }

      logger.info('Segmentation results updated', 'SegmentationService', {
        imageId,
        userId,
        polygonCount: polygons.length,
        externalCount: externalPolygons.length,
        internalCount: internalPolygons.length,
      });

      // Runs AFTER the row above is committed: the projection reads this
      // frame's stored polygons and copies them out, so it must see the edit.
      //
      // The sibling ops the transaction just applied are NOT skipped when this
      // is going to run, even though it overwrites the same rows. They are not
      // redundant: `skipped` frames (unrecorded alignment shift) and frames
      // outside the channel's coverage are deliberately left unprojected, and
      // a rename or delete still has to reach them. The double write costs
      // something only on a save that carries a track op, which is rare.
      const staticShare = await this.shareStaticAnnotation(
        imageId,
        image.parentVideoId,
        shareChannel
      );

      return {
        id: updated.id,
        imageId: updated.imageId,
        polygons: savedPolygons,
        model: updated.model,
        threshold: updated.threshold,
        confidence: updated.confidence,
        imageWidth: updated.imageWidth,
        imageHeight: updated.imageHeight,
        status: 'completed',
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        ...(staticShare ? { staticShare } : {}),
        ...(siblingUpdateOps.length > 0
          ? { propagated: { frameIds: siblingUpdateOps.map(op => op.imageId) } }
          : {}),
      };
    } else {
      // Create new segmentation record.
      //
      // On a static container `model: 'manual'` then travels to every sibling,
      // because `projectStaticChannelResult` copies the anchor's model along
      // with its polygons and overwrites what was there. That is accurate
      // rather than lossy — after the share every frame's polygons ARE this
      // hand-drawn set — but it does mean a container whose row was deleted and
      // redrawn no longer records which model first segmented it.
      const createData: Prisma.SegmentationCreateInput = {
        image: {
          connect: { id: imageId },
        },
        polygons: polygonsJson,
        model: 'manual', // Manual editing
        threshold: 0.5,
        confidence: avgConfidence,
      };

      // Include image dimensions if provided
      if (imageWidth && imageHeight) {
        createData.imageWidth = imageWidth;
        createData.imageHeight = imageHeight;
        logger.debug(
          'Creating segmentation with image dimensions',
          'SegmentationService',
          {
            imageId,
            dimensions: `${imageWidth}x${imageHeight}`,
          }
        );
      }

      // `imageId` is unique: a second first-save racing this one (two tabs, or
      // the queue finishing a segmentation meanwhile) loses here. That is the
      // same stale-read situation as above, not a server error.
      let created: Awaited<ReturnType<typeof this.prisma.segmentation.create>>;
      try {
        created = await this.prisma.segmentation.create({
          data: createData,
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          throw new SegmentationConflictError();
        }
        throw err;
      }

      // The row is committed: a status that cannot be written must not fail the
      // save, whose repetition ("I hold no polygons") would now be refused.
      try {
        await this.imageService.updateSegmentationStatus(
          imageId,
          'segmented',
          userId
        );
      } catch (err) {
        logger.warn(
          `Could not mark a hand-annotated frame as segmented: ${(err as Error).message}`,
          'SegmentationService',
          { imageId }
        );
      }

      previewService.notifyChanged([imageId]);

      logger.info('Segmentation results created', 'SegmentationService', {
        imageId,
        userId,
        polygonCount: polygons.length,
        externalCount: externalPolygons.length,
        internalCount: internalPolygons.length,
      });

      const staticShare = await this.shareStaticAnnotation(
        imageId,
        image.parentVideoId,
        shareChannel
      );

      return {
        id: created.id,
        imageId: created.imageId,
        polygons: savedPolygons,
        model: created.model,
        threshold: created.threshold,
        confidence: created.confidence,
        imageWidth: created.imageWidth,
        imageHeight: created.imageHeight,
        status: 'completed',
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
        ...(staticShare ? { staticShare } : {}),
      };
    }
  }

  /**
   * The container channel this frame's annotation is SHARED through, or null.
   *
   * A `staticSource` channel is one picture stamped onto every frame it covers
   * (see `ChannelMeta.staticSource`) — an IRM snapshot glued over a 300-frame
   * fluorescence time-lapse being the case this exists for. When such a channel
   * is what the segmenter reads, every frame's annotation is an annotation of
   * the SAME image, so there is one annotation, not N. `queueService` already
   * treats it that way for machine segmentation (`projectStaticChannelResult`
   * right after a queue item completes); nothing did for a manual edit, so a
   * user's correction stayed on the frame they made it on. The production
   * signature of that: container 5ac61392 with 67 polylines on frame 0 and 68
   * on frames 1-299, and container aafdf846 with 21 hand-drawn microtubules
   * that exist on frame 0 alone. The user's workaround was 21 consecutive
   * `tracks/propagate` calls at ~4 s each, and it could still only ADD.
   *
   * Deliberately NOT extended to `sparseSource`: there the frames in between
   * share a picture but the real frames are genuinely different timepoints, so
   * one shared annotation would be wrong.
   *
   * Which channel the segmenter reads is `resolveSegmentationSource` — the same
   * SSOT the extractor and the frame-data route use. A per-batch channel
   * OVERRIDE (Segment All with an explicit channel) is not recorded on the
   * `Segmentation` row, so it cannot be honoured here; a container flagged
   * static is one whose next machine segmentation would collapse to a single
   * frame anyway, so treating its default source as authoritative matches what
   * the rest of the system already does with it.
   *
   * The frame being saved must itself be one the channel COVERS. "Add channel"
   * can stamp its picture onto a user-chosen subset (`ChannelMeta.frameIds`),
   * and a frame outside that subset was segmented from something else entirely
   * — its geometry was drawn against a different picture. Without this check
   * the projection would still apply it, because with alignment off
   * `projectionDelta` returns [0, 0] for every pair and nothing downstream
   * looks at where the SOURCE came from.
   */
  private async resolveStaticShareChannel(
    imageId: string,
    parentVideoId: string | null | undefined
  ): Promise<StaticChannelLike | null> {
    if (!parentVideoId) {
      return null;
    }
    try {
      const container = await this.prisma.image.findUnique({
        where: { id: parentVideoId },
        select: { channels: true },
      });
      const declared = container?.channels as unknown as
        | (StaticChannelLike & { isSegmentationSource?: boolean })[]
        | null;
      if (!Array.isArray(declared)) {
        return null;
      }
      const meta = findStaticChannel(
        declared,
        resolveSegmentationSource(declared)
      );
      // `frameIds` is OMITTED when the channel covers the whole container, so
      // its absence means full coverage, not none.
      if (meta?.frameIds && !meta.frameIds.includes(imageId)) {
        return null;
      }
      return meta;
    } catch (err) {
      // A container lookup that fails must not fail the SAVE. The frame's own
      // polygons are what the user asked to store; sharing them is an extra.
      logger.error(
        `Static-share channel lookup failed: ${(err as Error).message}`,
        err as Error,
        'SegmentationService',
        { parentVideoId }
      );
      return null;
    }
  }

  /**
   * Copy the just-saved frame onto every other frame the static channel covers.
   *
   * Reuses the exact path machine segmentation takes, so an edited container
   * and a freshly segmented one end up in the same state. Returns undefined
   * when nothing was written, which is what keeps `staticShare` off the wire
   * for every ordinary save.
   *
   * NEVER throws: `projectStaticChannelResult` already degrades every internal
   * failure to "leave those frames alone", and the try/catch here covers the
   * call itself. A save that stored the user's polygons must report success
   * even if the sharing half of it did not happen.
   */
  private async shareStaticAnnotation(
    imageId: string,
    parentVideoId: string | null | undefined,
    channel: StaticChannelLike | null
  ): Promise<{ frameIds: string[] } | undefined> {
    if (!channel || !parentVideoId) {
      return undefined;
    }
    try {
      const outcome = await projectStaticChannelResult({
        containerId: parentVideoId,
        sourceImageId: imageId,
        channel: channel.name,
      });
      if (outcome.projectedIds.length === 0) {
        return undefined;
      }
      logger.info(
        `Manual edit shared across ${outcome.projected} frame(s) of static channel '${channel.name}'` +
          (outcome.skipped
            ? `, ${outcome.skipped} left alone (no recorded shift)`
            : ''),
        'SegmentationService',
        {
          imageId,
          parentVideoId,
          projected: outcome.projected,
          skipped: outcome.skipped,
          applied: outcome.applied,
        }
      );
      return { frameIds: outcome.projectedIds };
    } catch (err) {
      logger.error(
        `Sharing a manual edit across a static channel failed: ${(err as Error).message}`,
        err as Error,
        'SegmentationService',
        { imageId, parentVideoId, channel: channel.name }
      );
      return undefined;
    }
  }

  /**
   * Delete segmentation results for an image
   */
  async deleteSegmentationResults(
    imageId: string,
    userId: string
  ): Promise<void> {
    // Verify image ownership
    const image = await this.imageService.getImageById(imageId, userId);
    if (!image) {
      throw new Error('Image not found or no access');
    }

    // Delete segmentation data
    await this.prisma.segmentation.deleteMany({
      where: { imageId },
    });
    previewService.notifyChanged([imageId]);

    // Reset image segmentation status
    await this.imageService.updateSegmentationStatus(
      imageId,
      'no_segmentation',
      userId
    );

    logger.info('Segmentation results deleted', 'SegmentationService', {
      imageId,
      userId,
    });
  }

  /**
   * Delete segmentation annotations for many images at once (the images
   * themselves are kept). Reuses the single-image path per image (ownership
   * check + deleteMany + status reset back to 'no_segmentation') with bounded
   * concurrency. Failures are collected, not thrown, so one inaccessible /
   * absent image doesn't sink the whole batch.
   */
  async deleteSegmentationBatch(
    imageIds: string[],
    userId: string
  ): Promise<{ deletedCount: number; failedIds: string[] }> {
    const failedIds: string[] = [];
    let deletedCount = 0;
    // Increments run synchronously with no interleaving await, so they're safe
    // under mapWithConcurrency (single-threaded JS).
    await mapWithConcurrency(imageIds, 8, async imageId => {
      try {
        await this.deleteSegmentationResults(imageId, userId);
        deletedCount++;
      } catch (error) {
        failedIds.push(imageId);
        logger.warn(
          'Batch annotation delete: skipped an image',
          'SegmentationService',
          {
            imageId,
            error: error instanceof Error ? error.message : String(error),
          }
        );
      }
    });

    logger.info('Batch annotation delete complete', 'SegmentationService', {
      userId,
      requested: imageIds.length,
      deletedCount,
      failed: failedIds.length,
    });
    return { deletedCount, failedIds };
  }

  /**
   * Get segmentation statistics for a project
   */
  async getProjectSegmentationStats(
    projectId: string,
    userId: string
  ): Promise<{
    totalImages: number;
    processedImages: number;
    totalPolygons: number;
    averageConfidence: number;
    models: Record<string, number>;
  }> {
    // Verify project ownership
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, userId },
    });

    if (!project) {
      throw new Error('Project not found or no access');
    }

    // Run all aggregation queries in parallel — avoid loading polygon blobs into Node.
    // polygons column is TEXT (serialised JSON), so we cast to json for server-side counting.
    const [
      totalImages,
      aggResult,
      modelGroups,
      polygonCountRows,
    ] = await Promise.all([
      this.prisma.image.count({ where: { projectId } }),
      this.prisma.segmentation.aggregate({
        where: { image: { projectId } },
        _avg: { confidence: true },
        _count: { _all: true },
      }),
      this.prisma.segmentation.groupBy({
        by: ['model'],
        where: { image: { projectId } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<Array<{ total: bigint }>>`
        SELECT COALESCE(SUM(json_array_length(s.polygons::json)), 0) AS total
        FROM segmentations s
        JOIN images i ON i.id = s."imageId"
        WHERE i."projectId" = ${projectId}
      `,
    ]);

    const totalSegmented = aggResult._count._all;
    const averageConfidence = aggResult._avg.confidence ?? 0;
    const totalPolygons = Number((polygonCountRows[0]?.total) ?? 0n);

    const modelUsage: Record<string, number> = {};
    for (const row of modelGroups) {
      if (row.model) {
        modelUsage[row.model] = row._count._all;
      }
    }

    return {
      totalImages,
      processedImages: totalSegmented,
      totalPolygons,
      averageConfidence,
      models: modelUsage,
    };
  }

  /**
   * Batch process multiple images
   */
  async batchProcess(
    imageIds: string[],
    model: KnownModelId = 'hrnet',
    threshold = 0.5,
    userId: string,
    detectHoles?: boolean,
    // Per-batch channel override for multi-channel video frames.
    // When set, every per-image call inside this loop receives it so
    // a multi-channel ND2 frame is segmented from the user-picked
    // channel rather than the project's default `isSegmentationSource`.
    channel?: string,
    // Channels to merge, for a model that merges; see SegmentationRequest.
    channels?: string[]
  ): Promise<{
    successful: number;
    failed: number;
    results: Array<{
      imageId: string;
      success: boolean;
      error?: string;
      result?: SegmentationResponse;
    }>;
  }> {
    const results = [];
    let successful = 0;
    let failed = 0;

    logger.info('Starting batch segmentation', 'SegmentationService', {
      imageCount: imageIds.length,
      model,
      threshold,
      detectHoles,
      userId,
    });

    for (const imageId of imageIds) {
      try {
        const result = await this.requestSegmentation({
          imageId,
          model,
          threshold,
          userId,
          detectHoles,
          channel,
          channels,
        });

        results.push({
          imageId,
          success: true,
          result,
        });
        successful++;
      } catch (error) {
        results.push({
          imageId,
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
        failed++;

        logger.error(
          'Batch processing failed for image',
          error instanceof Error ? error : undefined,
          'SegmentationService',
          {
            imageId,
          }
        );
      }
    }

    logger.info('Batch segmentation completed', 'SegmentationService', {
      successful,
      failed,
      userId,
    });

    await this.scheduleTrackingForBatch(
      results.filter(r => r.success).map(r => r.imageId)
    );

    return {
      successful,
      failed,
      results,
    };
  }

  /**
   * Re-derive cross-frame identity for every video container this batch just
   * re-segmented.
   *
   * Why it is here at all: the model emits no `trackId`, so a freshly
   * segmented frame has none until the tracker writes one. The QUEUE path
   * schedules the tracker as each item completes (`queueService`), but this
   * synchronous path — `POST /api/segmentation/batch`, i.e. the editor's
   * Resegment button — called it from nowhere, so every editor resegment
   * silently dropped cross-frame identity for the whole container. "Delete
   * whole track", "Propagate to following frames" and per-track colouring
   * then degrade to single-frame behaviour, because the editor gates them on
   * `trackId`. Measured on production 2026-09-01: the same 3-frame container
   * came back with 4 polylines per frame and 0 trackIds through this endpoint,
   * and with 4 stable trackIds through `POST /api/queue/batch`.
   *
   * Coalescing. `imageIds` can hold up to 50 rows spanning several containers,
   * and the tracker's own in-flight guard only collapses passes that OVERLAP
   * IN TIME — fifty sequential calls would each start a full pass. So dedupe
   * by container id here: one call per container per batch, never one per
   * frame. (The editor sends a single frame, but the endpoint accepts 50.)
   *
   * What is gated, and what deliberately is not:
   *   - Standalone images have no `parentVideoId` and no cross-frame identity
   *     to derive; the SQL filter drops them, and video CONTAINER rows too
   *     (their own `parentVideoId` is null).
   *   - Readiness of the REST of the container is not decided here.
   *     `runTrackingForContainer` already refuses until every frame has
   *     reached a final status, and that is the same gate the queue path
   *     leans on. Duplicating it would only add a second, drift-prone copy.
   *   - A container whose frames PARTLY failed is still scheduled. 'failed'
   *     is a final status by design (see FINAL_SEGMENTATION_STATUSES): making
   *     one bad frame block the tracker is precisely the bug that left
   *     600-frame videos with random per-frame colours. The frames that did
   *     succeed have new geometry and need new ids.
   *   - A container whose frames ALL failed is skipped, because no
   *     Segmentation row changed: the previous pass's trackIds are still the
   *     right answer, and a re-run would re-derive them at the cost of an ML
   *     call that takes minutes on a long video.
   *
   * A container that holds no polylines at all (a closed-polygon video, if one
   * is ever made) costs one database read: `runTrackingForContainer` returns
   * before it POSTs anything to the ML service.
   *
   * Unlike the queue path there is no static-channel suppression, and that is
   * correct rather than an omission: this endpoint does not perform the
   * static-channel collapse at all (each frame is segmented on its own stamped
   * PNG, and the other frames keep their previous polylines), so no frame here
   * inherits an identity from an anchor and the tracker is the only thing that
   * can supply one.
   *
   * The HTTP response never waits on tracking: `scheduleTrackingForContainer`
   * returns immediately and the pass runs detached. The one awaited step is a
   * single lookup over `images.id`, which is the primary key.
   */
  private async scheduleTrackingForBatch(
    segmentedImageIds: string[]
  ): Promise<void> {
    if (segmentedImageIds.length === 0) {
      return;
    }
    try {
      const frames = await this.prisma.image.findMany({
        where: { id: { in: segmentedImageIds }, parentVideoId: { not: null } },
        select: { parentVideoId: true, project: { select: { type: true } } },
      });
      // The SQL predicate above already excludes null parents; this narrows
      // Prisma's `string | null` for the compiler and is the gate that a
      // dropped predicate would fall back on, so both stay.
      const containerIds = new Set(
        frames
          .map(f => f.parentVideoId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      );
      if (containerIds.size === 0) {
        return;
      }
      // Imported lazily, the way `../types/validation` is above. A static import
      // would pull `tracking/trackerService` — and through it the
      // `db/prismaClient` singleton, which builds a PrismaClient at module
      // load — into the module graph of everything that imports this service,
      // including the controller suites that only auto-mock it. Nothing needs
      // that client until a video frame is actually re-segmented.
      const { scheduleTrackingForContainer } = await import(
        './tracking/trackerService'
      );
      const { markTrackingOwed, tracksVideosOf } = await import(
        './tracking/trackingDebt'
      );
      // Containers whose project type the tracker gives track ids: what an
      // export must wait for (tracking/trackingDebt.ts).
      const owing = new Set(
        frames
          .filter(f => tracksVideosOf(f.project?.type))
          .map(f => f.parentVideoId)
      );
      for (const containerId of containerIds) {
        if (owing.has(containerId)) {
          await markTrackingOwed(containerId);
        }
        scheduleTrackingForContainer(containerId);
      }
      logger.info(
        'Scheduled cross-frame tracking after synchronous batch',
        'SegmentationService',
        { containers: containerIds.size, frames: frames.length }
      );
    } catch (error) {
      // The segmentations are already committed; a failure to look up the
      // parent container must not turn a successful batch into an HTTP 500.
      // Log loudly — the visible symptom would be "resegment lost the track
      // colours", which is hard to attribute without this line.
      logger.error(
        'Failed to dispatch cross-frame tracking after synchronous batch',
        error instanceof Error ? error : undefined,
        'SegmentationService',
        { imageCount: segmentedImageIds.length }
      );
    }
  }

  /**
   * Batch fetch segmentation results for multiple images
   * Performance optimization: Fetches all results in a single database query
   * instead of N individual queries
   */
  async getBatchSegmentationResults(
    imageIds: string[],
    userId: string
  ): Promise<Record<string, unknown>> {
    try {
      // First, verify user has access to all requested images
      const accessibleImages = await this.prisma.image.findMany({
        where: {
          id: { in: imageIds },
          project: { userId },
        },
        select: { id: true },
      });

      const accessibleImageIds = new Set(accessibleImages.map(img => img.id));

      // Fetch all segmentation results in a single query - NO INCLUDES, use JSON parsing
      const segmentations = await this.prisma.segmentation.findMany({
        where: {
          imageId: { in: Array.from(accessibleImageIds) },
        },
        // JSON parsing is used instead of Prisma includes for polygon data
      });

      // Transform results into a map for easy lookup
      const results: Record<string, unknown> = {};

      for (const segmentation of segmentations) {
        // Use centralized polygon validator for consistent parsing
        const polygonResult = PolygonValidator.parsePolygonData(
          segmentation.polygons,
          'batch-fetch',
          segmentation.imageId
        );

        const parsedPolygons = polygonResult.isValid
          ? polygonResult.polygons
          : [];

        // Same serve-boundary transform as getSegmentationResults: spread +
        // parent_id->parentIds[] + strip EDITOR_OMITTED_POLYGON_FIELDS.
        const polygons: SegmentationPolygon[] = parsedPolygons.map(polygon =>
          toApiPolygon(polygon as unknown as Record<string, unknown>, uuidv4)
        );

        // Use same response format as single getSegmentationResults method
        results[segmentation.imageId] = {
          success: true,
          polygons: polygons,
          model_used: segmentation.model,
          threshold_used: segmentation.threshold,
          confidence: segmentation.confidence,
          processing_time: segmentation.processingTime
            ? segmentation.processingTime / 1000
            : null,
          image_size: {
            width: segmentation.imageWidth || 0,
            height: segmentation.imageHeight || 0,
          },
          // Add image dimensions for frontend rendering
          imageWidth: segmentation.imageWidth || 0,
          imageHeight: segmentation.imageHeight || 0,
        };
      }

      // Add null entries for images without segmentation
      for (const imageId of imageIds) {
        if (accessibleImageIds.has(imageId) && !results[imageId]) {
          results[imageId] = null;
        }
      }

      logger.debug(
        'Batch segmentation results fetched successfully',
        'SegmentationService',
        {
          requestedImages: imageIds.length,
          accessibleImages: accessibleImageIds.size,
          resultsFound: Object.keys(results).filter(id => results[id] !== null)
            .length,
        }
      );

      return results;
    } catch (error) {
      logger.error(
        'Failed to batch fetch segmentation results',
        error as Error,
        'SegmentationService',
        {
          imageCount: imageIds.length,
          userId,
        }
      );
      throw error;
    }
  }

  /**
   * Mirrors metadata-only mutations (rename, partClass, delete-by-trackId)
   * from this frame onto sibling frames of the same video. Geometry,
   * confidence, and type stay per-frame. Returns the sibling writes for the
   * caller to apply compare-and-set inside its transaction.
   */
  private async computeCrossFrameTrackPropagation(
    parentVideoId: string | null,
    currentImageId: string,
    previousPolygonsJson: string,
    newDbPolygons: Array<Record<string, unknown>>
  ): Promise<SiblingWrite[]> {
    if (!parentVideoId) {
      return []; // Standalone image — nothing to propagate.
    }

    const previousParsed = parsePolygonsJsonForDiff(previousPolygonsJson, {
      currentImageId,
      parentVideoId,
    });
    const { renames, deletes } = diffTrackOps(
      previousParsed,
      newDbPolygons as unknown[]
    );
    // MEDUSA track ids (`filo_...`, `_TRACK_ID_PREFIX` in
    // segmentation/api/filopodia.py) never propagate, judged by the stored id
    // so it holds after the project's type was switched away from filopodia.
    for (const tid of Array.from(deletes)) {
      if (tid.startsWith(FILOPODIA_TRACK_ID_PREFIX)) {
        deletes.delete(tid);
      }
    }
    for (const tid of Array.from(renames.keys())) {
      if (tid.startsWith(FILOPODIA_TRACK_ID_PREFIX)) {
        renames.delete(tid);
      }
    }
    // Fresh trackIds (in new but not previous) intentionally don't
    // propagate — they're user-painted on this frame only.
    if (renames.size === 0 && deletes.size === 0) {
      return [];
    }

    // MEDUSA (`filopodia`) frames carry a `trackId` on closed polygons, but a
    // filopodium deleted or relabelled on ONE frame is an edit of that frame's
    // detection, not of the whole track. Identities are re-derived the next
    // time the film is tracked (queue completion or resegment). Mirroring the
    // delete would wipe the filopodium from every frame of the film.
    const container = await this.prisma.image.findUnique({
      where: { id: parentVideoId },
      select: { project: { select: { type: true } } },
    });
    if (container?.project?.type === 'filopodia') {
      return [];
    }

    // Pull every sibling frame's segmentation row in one query.
    const siblings = await this.prisma.image.findMany({
      where: {
        parentVideoId,
        id: { not: currentImageId },
      },
      select: {
        id: true,
        frameIndex: true,
        segmentation: {
          select: { id: true, polygons: true, updatedAt: true },
        },
      },
      orderBy: { frameIndex: 'asc' },
    });

    const ops: SiblingWrite[] = [];
    for (const sib of siblings) {
      if (!sib.segmentation) {
        continue;
      }
      let parsed: unknown[];
      try {
        parsed = JSON.parse(sib.segmentation.polygons);
        if (!Array.isArray(parsed)) {
          logger.warn(
            'Sibling segmentation polygons not an array; skipping propagation',
            'SegmentationService',
            {
              siblingImageId: sib.id,
              segmentationId: sib.segmentation.id,
              parentVideoId,
            }
          );
          continue;
        }
      } catch (err) {
        logger.error(
          'Sibling segmentation polygons JSON malformed; skipping propagation',
          err as Error,
          'SegmentationService',
          {
            siblingImageId: sib.id,
            segmentationId: sib.segmentation.id,
            parentVideoId,
          }
        );
        continue;
      }

      let mutated = false;
      let removesTracks = false;
      const updatedPolys = parsed
        .filter(p => {
          const tid = (p as Record<string, unknown>).trackId;
          if (typeof tid === 'string' && deletes.has(tid)) {
            mutated = true;
            removesTracks = true;
            return false;
          }
          return true;
        })
        .map(p => {
          const tid = (p as Record<string, unknown>).trackId;
          if (typeof tid !== 'string') {
            return p;
          }
          const op = renames.get(tid);
          if (!op) {
            return p;
          }
          mutated = true;
          const out: Record<string, unknown> = { ...(p as object) };
          if (op.name !== undefined) {
            out.name = op.name;
          } else {
            delete out.name;
          }
          if (op.partClass !== undefined) {
            out.partClass = op.partClass;
          } else {
            delete out.partClass;
          }
          return out;
        });

      if (mutated) {
        ops.push({
          imageId: sib.id,
          frameIndex: sib.frameIndex,
          segmentationId: sib.segmentation.id,
          readUpdatedAt: sib.segmentation.updatedAt,
          polygonsJson: JSON.stringify(updatedPolys),
          removesTracks,
        });
      }
    }
    return ops;
  }

  /**
   * Write frames a track op computed from an earlier read, compare-and-set:
   * every row only if it still carries the `updatedAt` the op read it at, in
   * ascending frameIndex (the save's and the tracker's lock order), in one
   * interactive transaction. A row that moved — a save or a tracker chunk in
   * between — rolls the whole op back as a `SegmentationConflictError`, instead
   * of overwriting that write with the op's older copy (failure pattern 24).
   * Returns the `updatedAt` every written row now carries.
   */
  private async writeFramesCompareAndSet(
    writes: Array<{
      segmentationId: string;
      readUpdatedAt: Date;
      polygonsJson: string;
      frameIndex: number | null;
    }>
  ): Promise<Date> {
    // One stamp for every row, strictly after every version read.
    const writtenAt = nextVersion(...writes.map(w => w.readUpdatedAt));
    if (writes.length === 0) {
      return writtenAt;
    }
    const ordered = [...writes].sort(
      (a, b) =>
        (a.frameIndex ?? Number.MAX_SAFE_INTEGER) -
        (b.frameIndex ?? Number.MAX_SAFE_INTEGER)
    );
    try {
      await this.prisma.$transaction(async tx => {
        for (const w of ordered) {
          const written = await tx.segmentation.updateMany({
            where: { id: w.segmentationId, updatedAt: w.readUpdatedAt },
            data: { polygons: w.polygonsJson, updatedAt: writtenAt },
          });
          if (written.count !== 1) {
            throw new SegmentationConflictError(
              'A frame changed on the server during the track operation'
            );
          }
        }
      }, SAVE_TX_OPTIONS);
    } catch (err) {
      if (isWriteConflict(err)) {
        throw new SegmentationConflictError();
      }
      throw err;
    }
    return writtenAt;
  }

  /**
   * Delete a whole microtubule track: remove every polyline carrying `trackId`
   * from ALL frames of the video in a single transaction. This is the explicit,
   * immediate counterpart to the save-time delete propagation
   * (`computeCrossFrameTrackPropagation`); both define a track by the same
   * `trackId`-equality rule (this one via `removePolygonsWithTrackId`, the other
   * via its own inline filter), so they stay consistent conceptually.
   *
   * @throws {VideoAccessError} if the video is not found / not owned by the user.
   */
  async deleteTrackAcrossVideo(
    videoId: string,
    trackId: string,
    userId: string,
    /** The frame the editor shows; see {@link WatchedFrameVersion}. */
    watchImageId?: string
  ): Promise<{ framesAffected: number; watchedFrame?: WatchedFrameVersion }> {
    // Ownership: the video container is an Image row the user must be able to access.
    const container = await this.imageService.getImageById(videoId, userId);
    if (!container) {
      throw new VideoAccessError();
    }

    const frames = await this.prisma.image.findMany({
      where: { parentVideoId: videoId },
      select: {
        id: true,
        frameIndex: true,
        segmentation: {
          select: { id: true, polygons: true, updatedAt: true },
        },
      },
    });

    const writes: Array<{
      segmentationId: string;
      readUpdatedAt: Date;
      polygonsJson: string;
      frameIndex: number | null;
    }> = [];
    let framesAffected = 0;
    let watchedBefore: Date | undefined;
    let watchedId: string | undefined;
    for (const frame of frames) {
      if (!frame.segmentation) {
        continue;
      }
      const parsed = parsePolygonsJsonForDiff(frame.segmentation.polygons, {
        currentImageId: frame.id,
        parentVideoId: videoId,
      });
      const { polygons, removed } = removePolygonsWithTrackId(parsed, trackId);
      if (removed > 0) {
        framesAffected++;
        // UUIDs compare by value: the caller's letter case is not the stored one.
        if (frame.id.toLowerCase() === watchImageId?.toLowerCase()) {
          watchedBefore = frame.segmentation.updatedAt;
          watchedId = frame.id;
        }
        writes.push({
          segmentationId: frame.segmentation.id,
          readUpdatedAt: frame.segmentation.updatedAt,
          polygonsJson: JSON.stringify(polygons),
          frameIndex: frame.frameIndex,
        });
      }
    }

    const writtenAt = await this.writeFramesCompareAndSet(writes);
    if (writes.length > 0) {
      previewService.notifyContainerChanged(videoId);
    }
    // Reported only after the commit, and `before` is exact: the write was
    // conditional on it.
    const watchedFrame: WatchedFrameVersion | undefined =
      watchedId && watchedBefore
        ? { imageId: watchedId, before: watchedBefore, after: writtenAt }
        : undefined;

    logger.info('Deleted microtubule track across video', 'SegmentationService', {
      videoId,
      trackId,
      framesAffected,
    });
    return { framesAffected, ...(watchedFrame ? { watchedFrame } : {}) };
  }

  /**
   * Delete a microtubule from ONE frame only, leaving the rest of its track
   * intact. The frame-scoped counterpart to {@link deleteTrackAcrossVideo}.
   *
   * Why this is a server round-trip rather than a purely local editor edit:
   * dropping a tracked polyline from the editor's state and saving looks
   * identical on the wire to a whole-track delete, so
   * `computeCrossFrameTrackPropagation` mirrors the removal onto every sibling
   * frame — correctly, given all it can see is "this trackId vanished".
   * Writing the frame here FIRST also moves that diff's baseline: the next save
   * compares against a stored frame which already lacks the track, so it emits
   * no delete op at all. That is what keeps the two scopes apart;
   * `segmentationService.trackOps.test.ts` proves the wiring both ways.
   *
   * Refuses to write a frame whose stored polygons are unreadable — overwriting
   * them with the survivors of an empty parse would silently destroy every
   * other microtubule on that frame.
   *
   * @throws {VideoAccessError} if the frame is not found / not owned by the user.
   */
  async deleteTrackFromFrame(
    imageId: string,
    trackId: string,
    userId: string
  ): Promise<{ removed: number; watchedFrame?: WatchedFrameVersion }> {
    // Ownership: the frame is an Image row the user must be able to access.
    const image = await this.imageService.getImageById(imageId, userId);
    if (!image) {
      throw new VideoAccessError('Frame not found or no access');
    }

    const segmentation = await this.prisma.segmentation.findUnique({
      where: { imageId },
      select: { id: true, polygons: true, updatedAt: true },
    });
    if (!segmentation) {
      return { removed: 0 };
    }

    const { polygons: parsed, corrupt } = parsePolygonsForWrite(
      segmentation.polygons
    );
    if (corrupt) {
      logger.error(
        'Frame polygons unreadable; refusing to delete a track from it',
        undefined,
        'SegmentationService',
        { imageId, trackId, segmentationId: segmentation.id }
      );
      throw new Error(
        `Segmentation polygons for image ${imageId} are unreadable`
      );
    }

    const { polygons, removed } = removePolygonsWithTrackId(parsed, trackId);
    if (removed === 0) {
      return { removed: 0 };
    }

    // Compare-and-set: a tracker chunk or a save that rewrote this frame since
    // the read above must not be overwritten with this older copy.
    const writtenAt = nextVersion(segmentation.updatedAt);
    const written = await this.prisma.segmentation.updateMany({
      where: { id: segmentation.id, updatedAt: segmentation.updatedAt },
      data: { polygons: JSON.stringify(polygons), updatedAt: writtenAt },
    });
    if (written.count !== 1) {
      throw new SegmentationConflictError(
        'The frame changed on the server before the delete'
      );
    }
    previewService.notifyChanged([imageId]);

    logger.info(
      'Deleted microtubule track from a single frame',
      'SegmentationService',
      { imageId, trackId, removed }
    );
    return {
      removed,
      watchedFrame: {
        imageId,
        before: segmentation.updatedAt,
        after: writtenAt,
      },
    };
  }

  /**
   * Set (or clear) the microtubule type-label id on every polyline carrying one
   * of `trackIds`, across ALL frames of the video. Mirrors
   * {@link deleteTrackAcrossVideo}: frame-scan + a single `$transaction` of only
   * the frames that actually changed. Passing `mtType: null` clears the label.
   * Returns the number of frames written.
   *
   * @throws {VideoAccessError} if the video is not owned by the user.
   */
  async setTrackTypeAcrossVideo(
    videoId: string,
    trackIds: string[],
    mtType: string | null,
    userId: string,
    /** The frame the editor shows; see {@link WatchedFrameVersion}. */
    watchImageId?: string
  ): Promise<{ framesAffected: number; watchedFrame?: WatchedFrameVersion }> {
    // Ownership: the video container is an Image row the user must be able to access.
    const container = await this.imageService.getImageById(videoId, userId);
    if (!container) {
      throw new VideoAccessError();
    }
    const trackSet = new Set(
      trackIds.filter(t => typeof t === 'string' && t.length > 0)
    );
    if (trackSet.size === 0) {
      return { framesAffected: 0 };
    }

    const frames = await this.prisma.image.findMany({
      where: { parentVideoId: videoId },
      select: {
        id: true,
        frameIndex: true,
        segmentation: {
          select: { id: true, polygons: true, updatedAt: true },
        },
      },
    });

    const writes: Array<{
      segmentationId: string;
      readUpdatedAt: Date;
      polygonsJson: string;
      frameIndex: number | null;
    }> = [];
    let framesAffected = 0;
    let watchedBefore: Date | undefined;
    let watchedId: string | undefined;
    for (const frame of frames) {
      if (!frame.segmentation) {
        continue;
      }
      const parsed = parsePolygonsJsonForDiff(frame.segmentation.polygons, {
        currentImageId: frame.id,
        parentVideoId: videoId,
      });
      const { polygons, changed } = setPolygonsTrackType(
        parsed,
        trackSet,
        mtType
      );
      if (changed > 0) {
        framesAffected++;
        // UUIDs compare by value: the caller's letter case is not the stored one.
        if (frame.id.toLowerCase() === watchImageId?.toLowerCase()) {
          watchedBefore = frame.segmentation.updatedAt;
          watchedId = frame.id;
        }
        writes.push({
          segmentationId: frame.segmentation.id,
          readUpdatedAt: frame.segmentation.updatedAt,
          polygonsJson: JSON.stringify(polygons),
          frameIndex: frame.frameIndex,
        });
      }
    }

    const writtenAt = await this.writeFramesCompareAndSet(writes);
    if (writes.length > 0) {
      previewService.notifyContainerChanged(videoId);
    }
    const watchedFrame: WatchedFrameVersion | undefined =
      watchedId && watchedBefore
        ? { imageId: watchedId, before: watchedBefore, after: writtenAt }
        : undefined;

    logger.info(
      'Set microtubule track type across video',
      'SegmentationService',
      { videoId, trackCount: trackSet.size, mtType, framesAffected }
    );
    return { framesAffected, ...(watchedFrame ? { watchedFrame } : {}) };
  }

  /**
   * The single-polyline form of `propagateTracksGeometryForward` (a batch of
   * one), which is where everything described here is implemented.
   *
   * Propagate a microtubule polyline forward: stamp `polyline`'s geometry into
   * every frame of the video with `frameIndex > fromFrameIndex`, overwriting any
   * existing polyline that already carries the track's id and adding it where
   * missing. Runs in a single transaction so the video stays consistent.
   *
   * A trackId is generated (`mt_<hex>`) when the source polyline has none, so
   * the propagated set forms one coherent, stably-coloured track; the generated
   * id is returned for the editor to patch onto the source polyline. Frames that
   * have no segmentation row yet (never segmented, or annotations deleted) get a
   * fresh row carrying just the propagated polyline, so the microtubule appears
   * in every following frame. Only a frame whose polygons JSON is unreadable is
   * skipped (it must never be overwritten with just the propagated line).
   *
   * A frame that already holds exactly this polyline (`trackPolylineMatches`)
   * is left alone: no write, no `updatedAt` bump, no new polygon id. Until
   * 2026-10-08 every frame was rewritten regardless, so pressing propagate
   * twice reported the full frame count both times and the editor could not
   * tell the user that nothing had changed.
   *
   * The result separates the three outcomes a frame can have:
   *  - `framesChanged`   rows rewritten + rows created
   *  - `framesUnchanged` frames that already held this exact polyline
   *  - `framesSkipped`   frames whose polygons JSON could not be read
   * `framesUpdated` keeps its meaning — frames the microtubule is now on —
   * and is therefore `framesChanged + framesUnchanged`. An empty
   * `framesChanged` is "nothing to change" only when `framesSkipped` is 0 too.
   *
   * @throws {VideoAccessError} if the video is not owned.
   * @throws if the polyline has fewer than 2 points.
   */
  async propagateTrackGeometryForward(
    videoId: string,
    fromFrameIndex: number,
    polyline: PropagatedPolyline,
    userId: string
  ): Promise<PropagateTrackResult> {
    const [result] = await this.propagateTracksGeometryForward(
      videoId,
      fromFrameIndex,
      [polyline],
      userId
    );
    return result as PropagateTrackResult;
  }

  /**
   * `propagateTrackGeometryForward` for SEVERAL microtubules in one pass: every
   * following frame is read once, receives all the polylines in memory and is
   * written at most once, in one transaction for the whole batch.
   *
   * It exists because a frame's polygons are ONE JSON column, so the unit of
   * a write is the whole frame whatever part of it changed. "Propagate
   * selected" used to call the single endpoint once per microtubule. On a
   * production video (propagating from frame 1 of 165, so 163 following
   * frames of ~142 kB of JSON each, 84 microtubules on the frame) the backend
   * logged 83 such requests in two minutes, the late ones 1.7-1.9 s each,
   * every one re-reading all 163 frames. Meanwhile the later frames held only
   * the microtubules the loop had reached, which the user read as "only the
   * top half was propagated". Measured read-only on that video, the batch's
   * read is 195 ms and its in-memory work 158 ms for all 84.
   *
   * The polylines are applied to each frame IN ORDER, so the stored result is
   * what that loop produced, and each polyline gets the same four counts the
   * single call returns. Results are in request order.
   *
   * @throws {VideoAccessError} if the video is not owned.
   * @throws if any polyline has fewer than 2 points or a non-finite
   *   coordinate — before any frame is read, so a bad polyline cannot cost
   *   the read of the whole video and then fail on the first frame.
   */
  async propagateTracksGeometryForward(
    videoId: string,
    fromFrameIndex: number,
    polylines: PropagatedPolyline[],
    userId: string
  ): Promise<PropagateTrackResult[]> {
    const container = await this.imageService.getImageById(videoId, userId);
    if (!container) {
      throw new VideoAccessError();
    }
    assertPropagatable(polylines);
    // Chosen once: a second attempt must not name the microtubules anew.
    const trackIds = polylines.map(polyline =>
      nonEmpty(polyline.trackId) ? polyline.trackId : `mt_${shortId()}`
    );
    // In turn with the saves of the video, and against the versions read, like
    // them: a save, a tracker chunk or a copy from another image that commits in
    // between would otherwise be overwritten with the frames as they were before.
    return inContainerOrder(videoId, async () => {
      // Once more, like the saves: the share can end while this one waits.
      if (!(await this.imageService.getImageById(videoId, userId))) {
        throw new VideoAccessError();
      }
      return withPropagateAttempts(async () =>
        this.writeForward(
          videoId,
          fromFrameIndex,
          await this.withCopyOf(videoId, fromFrameIndex, polylines),
          trackIds
        )
      );
    });
  }

  /** The polylines with what they are copies of, as the source frame has it. */
  private async withCopyOf(
    videoId: string,
    frameIndex: number,
    polylines: PropagatedPolyline[]
  ): Promise<PropagatedPolyline[]> {
    const source = await this.prisma.image.findFirst({
      where: { parentVideoId: videoId, frameIndex },
      select: { segmentation: { select: { polygons: true } } },
      orderBy: { id: 'asc' },
    });
    const { polygons } = source?.segmentation
      ? parsePolygonsForWrite(source.segmentation.polygons)
      : { polygons: [] };
    const byTrack = new Map<unknown, string | undefined>();
    for (const p of polygons) {
      byTrack.set((p as Record<string, unknown>).trackId, copyOf(p));
    }
    return polylines.map(polyline => ({
      ...polyline,
      copyOf: nonEmpty(polyline.trackId)
        ? byTrack.get(polyline.trackId)
        : undefined,
    }));
  }

  private async writeForward(
    videoId: string,
    fromFrameIndex: number,
    polylines: PropagatedPolyline[],
    trackIds: string[]
  ): Promise<PropagateTrackResult[]> {
    const tracks: StampedTrack[] = polylines.map((polyline, i) => ({
      polyline,
      trackId: trackIds[i] as string,
      framesChanged: 0,
      framesUnchanged: 0,
    }));

    const frames = await this.prisma.image.findMany({
      where: { parentVideoId: videoId, frameIndex: { gt: fromFrameIndex } },
      select: {
        id: true,
        width: true,
        height: true,
        segmentation: { select: { id: true, polygons: true, updatedAt: true } },
      },
      // One order for every bulk writer, so that two cannot deadlock.
      orderBy: { frameIndex: 'asc' },
    });

    const writes: Array<{
      frame: (typeof frames)[number];
      polygonsJson: string;
    }> = [];
    let corruptFrames = 0;
    for (const frame of frames) {
      let stored: unknown[] = [];
      if (frame.segmentation) {
        // Existing row: start from its polygons, so other MTs are preserved.
        // Use the corrupt-aware parse — overwriting an unreadable frame with
        // only the propagated polylines would silently destroy the rest.
        const { polygons: parsed, corrupt } = parsePolygonsForWrite(
          frame.segmentation.polygons
        );
        if (corrupt) {
          corruptFrames++;
          logger.warn(
            'Skipping frame with unreadable polygons during propagate',
            'SegmentationService',
            { imageId: frame.id, parentVideoId: videoId }
          );
          continue;
        }
        stored = parsed;
      }

      // A frame with no row (never segmented, or its annotations were deleted)
      // starts from an empty list and gets one carrying just the propagated
      // polylines, so the microtubules appear in EVERY following frame (the
      // whole point of "propagate to following frames"). A second polyline
      // carrying the same track and shape is counted as unchanged — as it was
      // when each polyline was its own request and the row existed by then.
      const polygons = stampTracks(stored, tracks);
      if (polygons) {
        writes.push({ frame, polygonsJson: JSON.stringify(polygons) });
      }
    }

    if (writes.length > 0) {
      await this.commitPropagated(writes, { refuseBusy: false });
      previewService.notifyContainerChanged(videoId);
    }

    const framesRewritten = writes.filter(w => w.frame.segmentation).length;
    logger.info('Propagated microtubule track forward', 'SegmentationService', {
      videoId,
      trackId: tracks.length === 1 ? tracks[0]?.trackId : undefined,
      trackCount: tracks.length,
      fromFrameIndex,
      framesRewritten,
      framesCreated: writes.length - framesRewritten,
      // Summed over the microtubules: (frame, microtubule) pairs left alone.
      framesUnchanged: tracks.reduce((n, t) => n + t.framesUnchanged, 0),
      corruptFramesSkipped: corruptFrames,
    });
    return tracks.map(track => ({
      trackId: track.trackId,
      framesUpdated: track.framesChanged + track.framesUnchanged,
      framesChanged: track.framesChanged,
      framesUnchanged: track.framesUnchanged,
      framesSkipped: corruptFrames,
    }));
  }

  /**
   * Copy microtubules into OTHER images of the project: the counterpart of
   * `propagateTracksGeometryForward` for a field that was uploaded as separate
   * files. Such a file has no following frame (a one-timepoint stack is a video
   * of one frame, a plain picture no video at all), so "propagate to following
   * frames" had nothing to write to and each file had to be segmented again.
   *
   * A target is an image, or a video, which gets the copies on every frame.
   * Coordinates are copied as they are, so only a picture of the source's exact
   * size is written; that the pictures show the same field, registered, is the
   * user's statement.
   *
   * A copy has ids of its OWN and says what it is a copy of (`copyOf`, see
   * {@link CopiedPolyline.key}). Sharing the source's ids instead would let a
   * copy propagated back replace the original on every frame of its video, be
   * lost on the next tracker pass (which re-mints `trackId`s), and put two files'
   * microtubules under one name in the exports.
   *
   * It ADDS to what a target holds and replaces only its own earlier copies. Each
   * target is written on its own, compare-and-set, so one that cannot be written
   * never takes the others down with it; the result says what happened to each.
   *
   * @param emptyTargetIds targets the caller believes hold no segmentation. One
   *   that does by now is left alone (`segmented`).
   * @throws {VideoAccessError} if the source image is not found / not owned.
   * @throws {PropagateTargetError} if a target is a single frame or the source,
   *   or if two polylines share a key (the second would replace the first) —
   *   before anything is written.
   */
  async propagateTracksToImages(
    sourceImageId: string,
    targetIds: string[],
    polylines: CopiedPolyline[],
    userId: string,
    emptyTargetIds: string[] = []
  ): Promise<PropagateTargetResult[]> {
    const source = await this.imageService.getImageById(sourceImageId, userId);
    if (!source) {
      throw new VideoAccessError('Image not found or no access');
    }
    assertPropagatable(polylines);
    if (new Set(polylines.map(({ key }) => key)).size !== polylines.length) {
      throw new PropagateTargetError('Two polylines have the same key');
    }

    // By value: the caller's letter case is not the stored one.
    const ids = [...new Set(targetIds.map(id => id.toLowerCase()))];
    const empty = new Set(emptyTargetIds.map(id => id.toLowerCase()));
    const rows = await this.prisma.image.findMany({
      where: { id: { in: ids }, projectId: source.projectId },
      select: { id: true, isVideoContainer: true, parentVideoId: true },
    });
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const row of rows) {
      if (row.parentVideoId) {
        throw new PropagateTargetError(
          `Image ${row.id} is a frame; name its video instead`
        );
      }
      if (row.id === source.id || row.id === source.parentVideoId) {
        throw new PropagateTargetError('The source cannot be its own target');
      }
    }

    const results: PropagateTargetResult[] = [];
    for (const id of ids) {
      const target = byId.get(id);
      if (!target) {
        // Deleted since it was listed, most likely: no reason to fail the others.
        results.push(nothingCopied(id, 'missing'));
        continue;
      }
      // Asked for each: the share can end while this one waits for its turn, or
      // while the ones before it are written.
      const write = async (): Promise<PropagateTargetResult> =>
        (await this.imageService.getImageById(source.id, userId))
          ? this.copyToTarget(source, target, polylines, empty.has(target.id))
          : nothingCopied(id, 'missing');
      // In turn with the saves of that video, see `updateSegmentationResults`.
      results.push(
        target.isVideoContainer
          ? await inContainerOrder(target.id, write)
          : await write()
      );
    }

    logger.info('Copied microtubules to other images', 'SegmentationService', {
      sourceImageId,
      trackCount: polylines.length,
      targets: results.length,
      changed: results.filter(r => r.outcome === 'changed').length,
      notWritten: results
        .filter(r => !['changed', 'unchanged'].includes(r.outcome))
        .map(r => `${r.targetId}: ${r.outcome}`),
    });
    return results;
  }

  /** One target of `propagateTracksToImages`; never throws. A lost race is tried
   *  again: the operation adds to what is stored, so starting over from a fresh
   *  read is always right. */
  private async copyToTarget(
    source: { width: number | null; height: number | null },
    target: { id: string; isVideoContainer: boolean },
    polylines: CopiedPolyline[],
    mustBeEmpty: boolean
  ): Promise<PropagateTargetResult> {
    try {
      return await withPropagateAttempts(() =>
        this.writeCopies(source, target, polylines, mustBeEmpty)
      );
    } catch (err) {
      if (err instanceof SegmentationConflictError) {
        return nothingCopied(target.id, 'conflict');
      }
      logger.error(
        'Could not copy microtubules into an image',
        err instanceof Error ? err : undefined,
        'SegmentationService',
        { targetId: target.id }
      );
      return nothingCopied(target.id, 'failed');
    }
  }

  private async writeCopies(
    source: { width: number | null; height: number | null },
    target: { id: string; isVideoContainer: boolean },
    polylines: CopiedPolyline[],
    mustBeEmpty: boolean
  ): Promise<PropagateTargetResult> {
    const frames = await this.prisma.image.findMany({
      where: target.isVideoContainer
        ? { parentVideoId: target.id }
        : { id: target.id },
      select: {
        id: true,
        width: true,
        height: true,
        segmentationStatus: true,
        segmentation: { select: { id: true, polygons: true, updatedAt: true } },
      },
      orderBy: [{ frameIndex: 'asc' }, { id: 'asc' }],
    });
    const result = (
      outcome: PropagateTargetResult['outcome'],
      over: Partial<PropagateTargetResult> = {}
    ): PropagateTargetResult => ({
      ...nothingCopied(target.id, outcome),
      ...over,
    });

    if (frames.length === 0) {
      // Deleted since the request came.
      return result('missing');
    }
    if (await this.isBeingSegmented(frames)) {
      return result('busy');
    }
    const isSameSize = (f: (typeof frames)[number]): boolean =>
      !!source.width &&
      !!source.height &&
      f.width === source.width &&
      f.height === source.height;
    if (!frames.some(isSameSize)) {
      return result('size_differs', { skippedFrames: frames.length });
    }

    const readable: Array<{
      frame: (typeof frames)[number];
      stored: unknown[];
    }> = [];
    // What the target holds, also where nothing can be written.
    const held: unknown[] = [];
    for (const [n, frame] of frames.entries()) {
      await breathe(n);
      const { polygons, corrupt } = frame.segmentation
        ? parsePolygonsForWrite(frame.segmentation.polygons)
        : { polygons: [], corrupt: false };
      held.push(...polygons);
      if (!isSameSize(frame)) {
        continue;
      }
      if (corrupt) {
        // Never overwritten with the copies alone.
        logger.warn(
          'Skipping image with unreadable polygons during propagate',
          'SegmentationService',
          { imageId: frame.id, targetId: target.id }
        );
      } else {
        readable.push({ frame, stored: polygons });
      }
    }
    const skippedFrames = frames.length - readable.length;
    if (readable.length === 0) {
      return result('unreadable', { skippedFrames });
    }
    const sent = new Set(polylines.map(({ key }) => key));
    if (mustBeEmpty && held.some(p => !sent.has(copyOf(p) ?? ''))) {
      return result('segmented');
    }

    // Judged over the whole target: on the other frames of a video the same
    // microtubule is another instance.
    const originals = new Set(held.map(originalKey));
    const toCopy = polylines.filter(({ key }) => !originals.has(key));
    const skippedOriginals = polylines.length - toCopy.length;
    if (toCopy.length === 0) {
      return result('original', { skippedOriginals });
    }
    const idsOf = copyIdentities(held);
    const copies = new Map(
      toCopy.map(polyline => {
        const identity: CopyIdentity = {
          instanceId: idsOf(polyline.key).instanceId ?? `mt_${shortId()}`,
        };
        if (frames.length > 1) {
          identity.trackId =
            idsOf(polyline.key).trackId ?? `mt_${shortId()}`;
        }
        return [polyline.key, { polyline, identity }] as const;
      })
    );

    const writes: Array<{
      frame: (typeof frames)[number];
      polygonsJson: string | null;
    }> = [];
    for (const [n, { frame, stored }] of readable.entries()) {
      await breathe(n);
      const polygons = placeCopies(stored, copies, uuidv4);
      if (polygons !== stored) {
        writes.push({ frame, polygonsJson: JSON.stringify(polygons) });
      } else if (frame.segmentationStatus !== 'segmented') {
        // It holds them, but says it holds nothing (a re-segmentation that failed
        // leaves the row and that status), and then the editor does not show them.
        writes.push({ frame, polygonsJson: null });
      }
    }
    const imageIds = readable.map(({ frame }) => frame.id);
    if (writes.length === 0) {
      return result('unchanged', { imageIds, skippedFrames, skippedOriginals });
    }

    await this.commitPropagated(writes, { refuseBusy: true });
    if (target.isVideoContainer) {
      previewService.notifyContainerChanged(target.id);
    } else {
      previewService.notifyChanged([target.id]);
    }
    return result('changed', { imageIds, skippedFrames, skippedOriginals });
  }

  /** A segmentation of one of these is waiting or running. A cancelled one that
   *  was already at the ML service runs on and stores its result, although the
   *  image no longer says so. */
  private async isBeingSegmented(
    frames: ReadonlyArray<{ id: string; segmentationStatus: string }>
  ): Promise<boolean> {
    if (frames.some(f => BUSY_STATUSES.includes(f.segmentationStatus))) {
      return true;
    }
    const running = await this.prisma.segmentationQueue.findFirst({
      where: {
        imageId: { in: frames.map(f => f.id) },
        OR: [
          { status: { in: BUSY_STATUSES } },
          // Bounded: the row of a run the backend did not live to finish stays.
          {
            status: 'cancelled',
            startedAt: { gt: new Date(Date.now() - CANCELLED_RUN_MAX_MS) },
          },
        ],
      },
      select: { id: true },
    });
    return running !== null;
  }

  /**
   * Store frames a propagate has changed, all or none, each against the version
   * it was read at (`null` polygons: only the status is wrong).
   *
   * `refuseBusy`: a frame a segmentation was started on since the read is a
   * conflict too, because its result would replace this write.
   *
   * @throws {SegmentationConflictError} when a frame moved since the read.
   */
  private async commitPropagated(
    writes: ReadonlyArray<{
      frame: {
        id: string;
        width: number | null;
        height: number | null;
        segmentation: { id: string; updatedAt: Date } | null;
      };
      polygonsJson: string | null;
    }>,
    { refuseBusy }: { refuseBusy: boolean }
  ): Promise<void> {
    const writtenAt = nextVersion(
      ...writes.map(w => w.frame.segmentation?.updatedAt)
    );
    try {
      await this.prisma.$transaction(async tx => {
        await lockRows(
          tx,
          writes.map(({ frame }) => frame.id)
        );
        for (const { frame, polygonsJson } of writes) {
          if (frame.segmentation) {
            // Without polygons only the status is put right. The row it is put
            // right for is stamped all the same: it has to be there, unchanged,
            // and nobody may delete it before the status is written.
            const written = await tx.segmentation.updateMany({
              where: {
                id: frame.segmentation.id,
                updatedAt: frame.segmentation.updatedAt,
              },
              data: {
                ...(polygonsJson !== null ? { polygons: polygonsJson } : {}),
                updatedAt: writtenAt,
              },
            });
            if (written.count !== 1) {
              throw new SegmentationConflictError();
            }
          } else if (polygonsJson !== null) {
            // By the scalar id: through the relation Prisma looks for a row
            // first and reports one that is there as P2014, not P2002.
            await tx.segmentation.create({
              data: {
                imageId: frame.id,
                polygons: polygonsJson,
                model: 'manual',
                threshold: 0.5,
                ...(frame.width && frame.height
                  ? { imageWidth: frame.width, imageHeight: frame.height }
                  : {}),
              },
            });
          }
        }
        // The editor loads a segmentation only for an image whose status says
        // there is one. An image that waits for its segmentation keeps saying so.
        const marked = writes
          .filter(({ frame }) => refuseBusy || !frame.segmentation)
          .map(({ frame }) => frame.id);
        if (marked.length > 0) {
          const { count } = await tx.image.updateMany({
            where: {
              id: { in: marked },
              segmentationStatus: { notIn: BUSY_STATUSES },
            },
            data: { segmentationStatus: 'segmented' },
          });
          if (refuseBusy && count !== marked.length) {
            throw new SegmentationConflictError();
          }
        }
      }, SAVE_TX_OPTIONS);
    } catch (err) {
      if (isLockNotAvailable(err)) {
        throw new RowsInUseError();
      }
      // P2002: somebody segmented the image since the read. P2003: the image is
      // gone.
      if (
        isWriteConflict(err) ||
        (err instanceof Prisma.PrismaClientKnownRequestError &&
          (err.code === 'P2002' || err.code === 'P2003'))
      ) {
        throw new SegmentationConflictError();
      }
      throw err;
    }
  }

  /**
   * Compute the neurite -> soma assignment for one image and store it.
   *
   * The pipeline runs on the CURRENT polygons, so a user who has corrected a
   * segmentation and re-runs this gets an assignment of what they corrected,
   * not of what the model originally produced. That is the point of doing it
   * on demand rather than once at segmentation time.
   *
   * Reuses `computeNeuriteFrame`, the same function the export calls. A second
   * implementation would drift: this repo already paid for that when the
   * essays module and the project export kept separate copies of the
   * microtubule band metric and disagreed on net signal by a median of 9.9 %.
   */
  async assignNeuriteSomas(
    imageId: string,
    userId: string,
    options: {
      classify?: boolean;
      /** For the run nobody asked for, after a segmentation. The model assigns
       *  nothing, so what a neurite already has there the user gave it while
       *  this was computing. */
      keepAssigned?: boolean;
    } = {}
  ): Promise<{ assigned: number; unassigned: number; changed: number }> {
    try {
      return await this.assignNeuriteSomasOnce(imageId, userId, options);
    } catch (error) {
      if (!(error instanceof SegmentationConflictError)) {
        throw error;
      }
      // The frame changed while it was being computed: once more, on what it is
      // now. Not again after that — each time costs half a minute, and the
      // refusal says what happened.
      logger.info(
        'Neurite assignment: the frame changed while it was computing; computing again',
        'SegmentationService',
        { imageId }
      );
      return await this.assignNeuriteSomasOnce(imageId, userId, options);
    }
  }

  private async assignNeuriteSomasOnce(
    imageId: string,
    userId: string,
    options: { classify?: boolean; keepAssigned?: boolean }
  ): Promise<{ assigned: number; unassigned: number; changed: number }> {
    const image = await this.imageService.getImageById(imageId, userId);
    if (!image) {
      throw new Error('Image not found');
    }

    // The scale, image first then project. Little fills the image column —
    // measured 2026-09-07, all 10 857 production rows had it null; since
    // 2026-10-14 an Olympus cellSens JPEG or TIFF fills it at upload — so the project's
    // value is what usually arrives, and the image's wins when it has one.
    const projectScale = await this.prisma.project.findUnique({
      where: { id: image.projectId },
      select: { pixelSizeUm: true },
    });

    const configuredScale =
      image.pixelSizeUm ?? projectScale?.pixelSizeUm ?? null;

    const segmentation = await this.prisma.segmentation.findUnique({
      where: { imageId },
      select: { id: true, polygons: true, updatedAt: true },
    });
    if (!segmentation) {
      throw new Error('Image has no segmentation to assign');
    }

    const skipped: Array<{ image: string; reason: string }> = [];
    const result = await computeNeuriteFrame(
      {
        id: image.id,
        name: image.name,
        width: image.width,
        height: image.height,
        // ASSIGNMENT RUNS WITHOUT A CALIBRATION, and that is a measurement, not
        // a shortcut. Which soma owns which neurite is decided by the skeleton
        // graph: the attachment reach is dominated by the filament's own
        // half-width in PIXELS, and `polygon_ownership` picks the majority
        // owner by cable length, an argmax that a uniform rescale cannot move.
        // Measured 2026-09-09 over a 20x range of scale (0.10 - 2.00 um/px) on
        // two real frames: the complete neurite -> soma mapping came back
        // BYTE-IDENTICAL at every scale, 3/3 and 20/20 owners throughout.
        //
        // It was not always so. Before the `attach_somas` fix of the same day
        // the same sweep swung 3 -> 0 and 21 -> 11 attachments, because
        // `attach_radius` was an integer pixel radius derived from the scale
        // and the skeleton endpoint sat one half-width behind the filament's
        // edge. That is what made a scale load-bearing here, and it is fixed.
        //
        // The EXPORT still refuses an uncalibrated frame, and must: its staging
        // rules are physical ("at least 2 um", "2x the soma diameter") and a
        // guessed scale there gives confidently wrong stages, not approximate
        // ones. This path reads `neurite_owners` and nothing else.
        //
        // `> 0`, not `??`: a stored 0 would satisfy the nullish coalesce and
        // then fail `computeNeuriteFrame`'s own positivity guard, putting back
        // the failure this removes. No production row holds one today (checked
        // 2026-09-09: 259 projects null, 1 positive, none zero or negative) and
        // this keeps it that way by construction.
        pixelSizeUm:
          configuredScale && configuredScale > 0
            ? configuredScale
            : NOMINAL_SCALE_FOR_ASSIGNMENT_UM,
        originalPath: image.originalPath,
        segmentation: { polygons: segmentation.polygons },
      },
      // THE SOMA CLASSIFIER DOES NOT GET A VETO HERE, and that is the point
      // of this line. It exists for somas the pipeline DERIVED from a mask,
      // where about half the instances turn out to be growth cones or
      // fragments and must not act as a source for a neurite. The polygons on
      // this path are not derived: they are the ones the user drew and
      // labelled `soma` in the editor, and a model overruling that label is
      // wrong — silently so, because the editor keeps painting the polygon as
      // a soma while it can no longer own anything.
      //
      // Measured 2026-09-09 on production frame `neurite_practice_3.png`: the
      // classifier rejected 2 of the user's 3 somas at p_not_soma 0.992 and
      // 0.999, dropping the assignment from 3 neurites to 2 with nothing on
      // screen to explain the missing one. Its verdict still ships in the
      // export, as the `soma_neuronal` and `p_not_soma` COLUMNS, where it is
      // visible and can be argued with.
      //
      // `?? false` rather than a hard false: the API still honours an explicit
      // `classify: true` from a caller that wants it.
      { formats: [], classify: options.classify ?? false },
      skipped
    );
    if (!result) {
      // The reason is the only thing that tells the user WHICH input was
      // wrong — a missing pixel size reads very differently from a frame with
      // no soma polygons.
      const reason = skipped[0]?.reason;
      // The missing-pixel-size code that used to be attached here is gone with
      // the guard that produced it: this path now always supplies a scale, so
      // `computeNeuriteFrame` cannot skip for that reason and a message about
      // it could never be shown. The remaining reasons — no soma polygons,
      // unreadable JSON, unknown dimensions — have no single remedy to name,
      // so the server's own sentence is all there is to say.
      throw new Error(reason ?? 'Could not compute the neurite assignment');
    }

    const assignments = new Map<string, string>();
    for (const [polygonId, info] of Object.entries(result.neurite_owners)) {
      assignments.set(polygonId, info.soma_polygon_id);
    }

    const parsed = parsePolygonsJsonForDiff(segmentation.polygons, {
      currentImageId: imageId,
      parentVideoId: image.parentVideoId ?? null,
    });
    const { polygons, changed } = setPolygonsSomaId(parsed, assignments, {
      keepAssigned: options.keepAssigned,
    });

    if (changed > 0) {
      // Onto the version that was read, 22-38 s ago on a real frame. Plainly
      // written, this put those polygons over whatever the user had saved (or
      // another run had found) in the meantime.
      const written = await this.prisma.segmentation.updateMany({
        where: { id: segmentation.id, updatedAt: segmentation.updatedAt },
        data: {
          polygons: JSON.stringify(polygons),
          updatedAt: nextVersion(segmentation.updatedAt),
        },
      });
      if (written.count !== 1) {
        throw new SegmentationConflictError();
      }
      previewService.notifyChanged([imageId]);
    }

    const neuriteCount = parsed.filter(
      p => (p as Record<string, unknown>).partClass === 'neurite'
    ).length;
    return {
      assigned: assignments.size,
      unassigned: Math.max(0, neuriteCount - assignments.size),
      changed,
    };
  }
}


// Note: segmentationService should be instantiated with proper dependencies
// export const segmentationService = new SegmentationService(prisma, imageService);
