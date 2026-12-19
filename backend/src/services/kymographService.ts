/**
 * Backend orchestrator for kymographs.
 *
 * Given a video container and either a tracked microtubule (``trackId``) or a
 * polyline ID and a frame index, this service:
 *
 * 1. Decides what is sampled. A ``trackId``, or a polyline that carries a
 *    usable one (``isTrackablePolyline``), means TRACK MODE: one row per frame
 *    of the video, each sampled along that track's polyline in the frame, or
 *    along its nearest present one (``kymographs/trackFramePlan.ts``). The
 *    frame the request came from no longer matters, so a microtubule has one
 *    kymograph wherever it is opened. Any other polyline is a static reference
 *    line reused on every frame — the ImageJ Multi Kymograph behaviour.
 * 2. Resolves the per-frame PNG path for the requested channel.
 * 3. POSTs the bundle to the ML service's ``/kymograph`` endpoint, which
 *    samples raw image intensity along each polyline and renders a
 *    viridis heatmap.
 *
 * Returns the ML response verbatim — frontend handles PNG/CSV download
 * UX.
 *
 * Callers that ask again for the same render (the editor modal, every time it
 * is reopened) can opt in to a Redis response cache with ``useCache``; see
 * the "Response cache" section below for the key and its bounds.
 *
 * Callers that build MANY kymographs of ONE container (the MT export: every
 * microtubule x every channel) load its rows once with
 * ``loadKymographContainerContext`` and hand the result to every call as
 * ``containerContext``, instead of repeating the same queries — and the same
 * multi-MB polygon decode — per kymograph. They should also send them through
 * ``buildKymographBatch`` rather than one ``buildKymograph`` at a time: same
 * bodies, one HTTP call, and the ML service then decodes each frame ONCE for
 * every polyline instead of once per polyline.
 */

import * as path from 'path';
import { createHash } from 'crypto';
import axios, { type AxiosResponse } from 'axios';
import { prisma } from '../db/prismaClient';
import { config } from '../utils/config';
import { logger } from '../utils/logger';
import { cacheService, CacheService } from './cacheService';
import { isSafeChannelName } from './video/types';
import { channelFrameShifts } from './video/frameShifts';
import {
  channelShifts,
  readFlatFieldEntries,
  readRegistrationOffsetsIn,
  type FlatFieldProfileJson,
} from './video/containerSidecars';
import {
  contextFramePolylines,
  loadFrameMetadata,
  loadKymographContainerRow,
  parsePolygons,
  type KymographContainerContext,
  type KymographFrameMeta,
  type PolylineRecord,
} from './kymographs/kymographContext';
import {
  isTrackablePolyline,
  seedColumnsFromRc,
} from './kymographs/trackIndex';
import {
  buildTrackFramePlan,
  getTrackFramePlan,
  type TrackFramePlan,
} from './kymographs/trackFramePlan';
import {
  runOnKymographMl,
  type KymographMlPriority,
} from './kymographs/kymographMlGate';
import {
  frameClock,
  frameClockKey,
  type FrameTimeBasis,
} from './video/frameClock';
import { noteKymographAnswerVersion } from './kymographs/kymographMlVersion';
import {
  KYMO_LIMITS,
  type KymoPoint,
  type KymoTrajectory,
  type KymoTrajectorySource,
} from '../types/kymograph';

export {
  loadKymographContainerContext,
  type KymographContainerContext,
  type KymographContextFrame,
} from './kymographs/kymographContext';
export type { KymoPoint } from '../types/kymograph';

/** Net-velocity cut-off (µm/s): trajectories slower than this are dropped as
 *  non-processive (oscillatory / static blobs are not directed transport).
 *  Applied in the ML service, which needs the container calibration to turn
 *  this µm/s threshold into px/frame. */
export const MIN_NET_VELOCITY_UM_S = 0.01;

/** Clamp the absolute intensity floor to what the ML model accepts (`ge=0`).
 *
 *  Anything non-finite or negative means "off" rather than an error: this
 *  arrives from a number input the user can empty, and a blank field must
 *  restore the unfiltered view, not fail the request. */
function resolveMinIntensity(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

/** Mirrors the pattern accepted by the ML KymographRequest. Defence in
 *  depth — the controller layer also validates. */
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

/** Signal-band width used when the caller passes no `intensityWidth`.
 *
 *  NOT the kymograph's line width: it is the thickness, in kymograph columns,
 *  of the ImageJ `Roi.convertLineToArea` band `tracks_intensity` rasterises
 *  PERPENDICULAR to a detected trajectory on the FINISHED kymograph — the same
 *  band a microtubule gets from `models/mt_measure.py`. It also scales the
 *  background ring around it (the ML request's `intensity_bg_margin`, a
 *  multiple of this width, default 2.0).
 *
 *  Raised 3 -> 5 on 2026-09-01 at the user's request. Band and ring widen
 *  together, so every `intensitySignal` / `intensityBackground` /
 *  `intensityMinusBackground` in `velocity_metrics.xlsx` changes: sheets from
 *  before that date are not comparable with later ones. 5 is also
 *  `mt_measure`'s own `thickness_px` default, so at these settings a
 *  trajectory and a microtubule are measured by the identical geometry. */
export const DEFAULT_INTENSITY_WIDTH = 5;

/** How the samples across `lineWidth` collapse to one column value. Mirrors the
 *  ML `KymographRequest.line_reduce`. */
export type KymographLineReduce = 'mean' | 'max';

/** Line width (px) of the sampled line, PERPENDICULAR to the polyline.
 *
 *  1 = a single-pixel line profile, which is what this service has always
 *  asked for, so an omitted `lineWidth` renders the identical kymograph and
 *  nothing that exists today changes.
 *
 *  NOT `DEFAULT_INTENSITY_WIDTH`: that one is a band in kymograph COLUMN space
 *  around an already-detected trajectory on the finished image. This one
 *  decides what the image contains in the first place. */
const DEFAULT_LINE_WIDTH = 1;
const DEFAULT_LINE_REDUCE: KymographLineReduce = 'mean';

/** Matches the ML `line_width` bound (`_LINE_WIDTH_MAX`). Defence in depth —
 *  the route validates too, and the ML model would 422. */
const MAX_LINE_WIDTH = 51;

/** The line width actually posted to the ML service. Used by BOTH the cache key
 *  and the ML request body, on purpose: two inputs that clamp to the same width
 *  render the same pixels and so must share a cache entry, and one that clamps
 *  must never key on the unclamped value it did not get. */
function resolveLineWidth(raw: number | undefined): number {
  if (raw == null || !Number.isFinite(raw)) {
    return DEFAULT_LINE_WIDTH;
  }
  return Math.min(Math.max(Math.round(raw), 1), MAX_LINE_WIDTH);
}

/** As `resolveLineWidth`, for the reduction. At width 1 there is one sample, so
 *  the choice cannot change a pixel — it is normalised to the default there so
 *  a caller that flips it never invalidates a cache entry for nothing. */
function resolveLineReduce(
  raw: KymographLineReduce | undefined,
  width: number
): KymographLineReduce {
  if (width <= 1 || raw !== 'max') {
    return DEFAULT_LINE_REDUCE;
  }
  return 'max';
}

/** Whether a request samples the default line (width 1, where the reduction
 *  cannot change a pixel): the one the kymograph store
 *  (`kymographs/kymographRenderStore.ts`) keeps. */
export function isDefaultLineSampling(
  lineWidth: number | undefined,
  lineReduce: KymographLineReduce | undefined
): boolean {
  const width = resolveLineWidth(lineWidth);
  return (
    width === DEFAULT_LINE_WIDTH &&
    resolveLineReduce(lineReduce, width) === DEFAULT_LINE_REDUCE
  );
}

/** Whether a detection request runs without an intensity floor. */
export function isDefaultDetectionFloor(value: number | undefined): boolean {
  return resolveMinIntensity(value) === 0;
}

// ---------------------------------------------------------------------------
// Response cache
// ---------------------------------------------------------------------------

const CACHE_NAMESPACE = 'kymograph';

/** Bump when a cached `KymographServiceResult` stops being what this build
 *  would produce — in SHAPE (fields the new code expects are missing) or in
 *  CONTENT (the same request now renders different pixels or different
 *  numbers). Entries written by an older build then hash to a different key
 *  instead of being served.
 *
 *  2 (2026-09-01): the column cap was removed, so every kymograph of a
 *  microtubule longer than 200 px is now a different image; the
 *  intensity-band default went 3 -> 5; and the intensity metric itself moved
 *  onto the shared per-microtubule geometry (a perpendicular band plus a
 *  background ring that excludes every OTHER trajectory's band, replacing two
 *  1-D background blocks), so every velocity row's intensity columns moved.
 *  The first two are visible in the descriptor below anyway — the
 *  `targetWidth` field left it and `intensityWidth` changed value — but the
 *  third is not, and a reader should not have to derive any of it from a hash
 *  to know old entries are unreachable.
 *
 *  3 (2026-11-18): the ML side gained BiNet weight variants, chosen by the ml
 *  environment (`KYMOBUTLER_DEFAULT_WEIGHTS`), which this key cannot see, and
 *  zero-filled (out-of-image) samples no longer invert a kymograph's polarity —
 *  so detected tracks of an unchanged request can differ. ANY later change of
 *  that default (switching to a variant, or rolling back) needs the
 *  `kymograph` namespace flushed, or entries made under the previous variant
 *  are served for up to the TTL; this bump covers only the first deploy.
 *
 *  4 (2026-12-02): trajectory points and phases are reported in frame indices
 *  instead of kymograph rows, every trajectory carries an id and a source, and
 *  the result names the track it was served for (`trackId`). A tracked
 *  polyline is rendered from its track's frame plan, whichever frame it was
 *  opened from. The key also gained `trackId`, because a track-mode request
 *  (new in this schema) carries no polylineId or frameIndex, so two tracks of
 *  one container would otherwise share a key; and `includeCsv`, so a result
 *  cached without its CSV cannot answer a caller that wants it. Schema 3 keys
 *  never mixed up two microtubules: every schema 3 request named its polyline
 *  and frame, and no schema 3 caller asked for the cache without the CSV.
 *
 *  5 (2026-12-17): the result gained the raw matrix (`rawPngBase64`,
 *  `rawRange`, asked for with `includeRaw`, which joined the key so a result
 *  without it cannot answer a caller that wants it) and every track a
 *  `timeEdge` flag. A schema 4 entry has neither.
 *
 *  6 (2026-12-18): the raw matrix holds levels over its range, not whole
 *  counts (`rawPngBase64`), and the result names the ML's answer version
 *  (`answerVersion`). A schema 5 entry would be decoded wrong.
 *
 *  7 (2026-12-18, PR #717): a detecting request of a container uploaded with
 *  a flat-field reference sends the channel's illumination profile, so its
 *  trajectories' `intensityMinusBackground` is corrected, and every result
 *  names the profile in `flatFieldProfile` (null when uncorrected). A schema
 *  6 entry has no such field; the profile itself cannot change under a key,
 *  as the sidecar is written once at upload.
 *
 *  8 (2026-12-18): every frame of a registered or drift-corrected container
 *  sends its `frame_shifts`, and the ML no longer samples their zero border.
 *  A schema 7 entry of such a container read it as dark pixels. */
const CACHE_SCHEMA_VERSION = 8;

/** 30 minutes.
 *
 *  The key is content-addressed — it carries every render parameter plus a
 *  per-frame ``updatedAt`` staleness token — so the TTL is NOT what keeps the
 *  cache honest: an edit invalidates by changing the key, not by expiring.
 *  The TTL is purely a footprint bound, and there has to be one, because the
 *  production Redis runs with ``maxmemory 0`` and ``noeviction`` (measured
 *  2026-08-31) and so reclaims nothing on its own. 30 minutes covers the
 *  reported pain — close the modal, reopen it, scrub back to the same
 *  polyline — while capping a pathological session (a new polyline every
 *  20 s for half an hour) at roughly 90 entries x 0.6 MB = 55 MB. */
const CACHE_TTL_SECONDS = CacheService.TTL_PRESETS.MEDIUM;

/** Skip caching a response larger than this once serialized.
 *
 *  Measured on the 300-frame container 1990f89e (56 MB of polygons JSON,
 *  30 790 polylines): the editor modal's response is 611 KB — a 128 KB PNG
 *  plus a 483 KB CSV — so 4 MB leaves ~6.5x headroom for the velocity overlay
 *  and a long track table. A backstop, not the main defence: the caller that
 *  produces genuinely huge results (``renderProfiles``, one matplotlib PNG
 *  per frame) does not opt in to the cache at all. */
const CACHE_MAX_BYTES = 4 * 1024 * 1024;

/** Which kymograph end(s) a trajectory reaches (motor continues onto MT outside
 *  the imaged segment). Closed set — kept in sync with the ML `edge_touch`
 *  return and the FE `KymographTrack.edge`. */
export type EdgeFlag = 'left' | 'right' | 'both' | 'none';

/** Whether a trajectory reaches the first / last ROW of its kymograph (the
 *  frame plan's first and last frame, by row, never by frame number), so its run is
 *  censored by the recording window. Closed set, kept in sync with the ML
 *  `time_edge_touch` return and `KymoTimeEdgeFlag` in `types/kymograph.ts`. */
export type TimeEdgeFlag = 'first' | 'last' | 'both' | 'none';

/** Raw track shape returned by the ML ``/kymograph`` endpoint: velocity +
 *  displacement in kymograph columns/frame, intensity in raw pixel units, time
 *  in frames. Converted to the calibrated (µm/s velocity, µm length, s time)
 *  camelCase shape below. */
interface MlPhase {
  direction: number;
  t0: number;
  t1: number;
  v_pxframe: number;
  displacement_px: number;
  intensity_signal: number | null;
  intensity_background: number | null;
  intensity_minus_bg: number | null;
}

interface MlTrack {
  /** The supplied trajectory's id and source, echoed. A DETECTED track carries
   *  both keys as null (the ML does not drop None fields), so read them with
   *  `??`, never `!== undefined`. */
  id?: string | null;
  source?: KymoTrajectorySource | null;
  /** `[row, column]`: a ROW of this kymograph, not a frame index. */
  points: Array<[number, number]>;
  net_pxframe: number;
  snr: number;
  total_run_time_frames: number;
  total_run_displacement_px: number;
  edge: EdgeFlag;
  /** Absent from an ml container older than this field: mapped to null,
   *  never to 'none' (see `KymographTrack.timeEdge`). */
  time_edge?: TimeEdgeFlag;
  intensity_signal: number | null;
  intensity_background: number | null;
  intensity_minus_bg: number | null;
  bright: boolean;
  phases?: MlPhase[];
}

export interface KymographServiceInput {
  videoContainerId: string;
  /** TRACK MODE: the kymograph of MT `trackId`; rows = every frame, geometry
   *  from its frame plan (`kymographs/trackFramePlan.ts`). When set,
   *  polylineId/frameIndex are not read. `frameFilter` is allowed ONLY for
   *  profiles (`trajectories` absent AND `detectVelocity !== true`): the plan's
   *  rows are filtered to the selection and the ML seed is the lowest kept
   *  row's polyline, as for a static line. Any other track-mode request with a
   *  frameFilter throws 'frameFilter is not supported in track mode'. */
  trackId?: string;
  /** Static/seed mode only (required when trackId is absent). A seed polyline
   *  that is trackable is served in track mode for its trackId. */
  polylineId?: string;
  frameIndex?: number;
  /** MEASURE: these trajectories (frameIndex space) are measured instead of
   *  running KymoButler. Requires trackId and detectVelocity === true. [] = an
   *  empty saved set (measure nothing; NOT auto). */
  trajectories?: KymoTrajectory[];
  sourceChannel: string;
  /** Optional hex `#RRGGBB`. When supplied, the ML service renders the
   *  kymograph as a black-to-color linear gradient instead of viridis,
   *  matching the channel tint the user picked in the editor. */
  channelColor?: string;
  /** When true, the ML service also runs blob-motion detection and the
   *  result carries one ``KymographTrack`` per moving particle. */
  detectVelocity?: boolean;
  /** When true (with detectVelocity), the result carries ``overlayPngBase64``
   *  — the kymograph with detected tracks composited on top. Used by export. */
  renderOverlay?: boolean;
  /** Width (kymograph position columns) of the signal band sampled around each
   *  trajectory for the background-subtracted intensity metric. Defaults to
   *  `DEFAULT_INTENSITY_WIDTH` (5 since 2026-09-01). */
  intensityWidth?: number;
  /** Absolute intensity floor, in RAW SAMPLE UNITS: trajectories whose
   *  `intensityMinusBackground` (band mean minus the ring's median background)
   *  falls below it are dropped by the ML service before it renders the
   *  overlay, so overlay, table and exported CSV keep showing one set.
   *
   *  0 / undefined disables it, and the field is then omitted from the ML body
   *  entirely — the request stays byte-identical to what this service posted
   *  before the field existed.
   *
   *  Absolute is meaningful because the kymograph is sampled at the frame's
   *  native bit depth and the intensity is measured on that raw matrix; the
   *  PNG's normalisation happens afterwards and touches nothing measured. It is
   *  NOT comparable ACROSS channels: on one production container 488 nm
   *  trajectories measured 9-51 counts above background and 640 nm 93-228. */
  minIntensityMinusBg?: number;
  /** Width (image px) of the line sampled along the polyline, measured
   *  perpendicular to it, with the samples reduced by `lineReduce`. Defaults to
   *  `DEFAULT_LINE_WIDTH` (1 = a single-pixel line profile, i.e. exactly what
   *  every caller got before this field existed). Clamped to 1…51 here as well
   *  as at the route, because the ML model 422s outside that. */
  lineWidth?: number;
  /** How the `lineWidth` samples of one column collapse to one value. `mean`
   *  (default) is ImageJ's convention and the one the user asked for; `max` is
   *  KymoResliceWide's. Ignored at `lineWidth` 1, where there is one sample. */
  lineReduce?: KymographLineReduce;
  /** When true, the ML service also renders one matplotlib line plot per frame
   *  (intensity vs. position along the microtubule) and the result carries
   *  ``profiles``. Used by the "intensity profiles" export mode. */
  renderProfiles?: boolean;
  /** Restrict the kymograph/profiles to these frame indices (the export image
   *  selection). When omitted, every frame of the container is used (the editor
   *  modal's full-kymograph behaviour). Frames not in the set are excluded from
   *  the sampled matrix, so both the ML render cost and the output scope shrink
   *  to the selection. */
  frameFilter?: number[];
  /** Build the intensity-matrix CSV. Defaults TRUE, so every existing caller
   *  gets exactly today's result.
   *
   *  Worth turning off when the caller does not read `csvBase64`: it is by far
   *  the largest part of the response — 483 KB of the editor modal's 611 KB on
   *  a 300-frame container — and the kymograph-mode export never touches it
   *  (it writes the overlay PNG and the velocity workbook). Batched, that is
   *  the difference between a 35.9 MB and a 14.4 MB response for 60
   *  microtubules; measured 2026-09-01 on container 4972cad8.
   *
   *  Setting it false makes `KymographServiceResult.csvBase64` null, so only
   *  set it from a caller that has checked. */
  includeCsv?: boolean;
  /** Also return the sampled matrix as a 16-bit grayscale PNG
   *  (`rawPngBase64`) and its unrounded range (`rawRange`): the ML request's
   *  `include_raw`. The kymograph editor draws the kymograph from it with its
   *  own window and colour. Omitted from the ML body unless true, so every
   *  other caller posts the body it always did; the ML must be deployed first
   *  (`extra="forbid"`). */
  includeRaw?: boolean;
  /** Opt in to the Redis response cache. Opt-IN, not opt-out, on purpose.
   *
   *  Only the interactive modal sets it: it asks for the same (container,
   *  polyline, channel) again every time the user reopens the dialog, so a hit
   *  is likely and the entry earns its space. The export fan-out deliberately
   *  does not — it renders every polyline of every container exactly once, in
   *  one pass, and would push thousands of 0.6 MB entries that nothing will
   *  ever read into a Redis running `maxmemory 0` / `noeviction`. A 20-video,
   *  2-channel project at MAX_MT_PER_CONTAINER would be ~1.4 GB of write-only
   *  cache, on the instance that also holds sessions.
   *
   *  Ignored with `trajectories`: a measure request is never cached. */
  useCache?: boolean;
  /** Pre-loaded per-container rows (see `loadKymographContainerContext`).
   *  Every kymograph of one container reads the identical container + frame
   *  rows and differs only in the polyline geometry sampled from them, so a
   *  caller building many of them loads them once and passes them here.
   *  Omitted by the editor modal, which builds exactly one — and which
   *  deliberately reads the polygons LATE and narrowly instead (see
   *  `fetchPolygonsByFrame`). */
  containerContext?: KymographContainerContext;
}

/** One per-frame intensity profile rendered as a matplotlib PNG. Mirrors the ML
 *  ``ProfilePng`` (frame index + base64 PNG). */
export interface KymographProfile {
  frame: number;
  pngBase64: string;
}

/** One moving particle detected on the kymograph. `netVelocityUmPerSec`,
 *  `totalRunLengthUm` and `totalRunTimeS` are null when the container lacks the
 *  relevant calibration (pixel size and/or frame interval). */
export interface KymographTrack {
  /** The supplied trajectory's id, or `a<n>` (1-based, ML order) for a
   *  detected one. */
  id: string;
  /** The supplied trajectory's source; 'auto' for a detected one. */
  source: KymoTrajectorySource;
  /** `[frameIndex, column]`, time-ordered. */
  points: KymoPoint[];
  netVelocityPxPerFrame: number;
  netVelocityUmPerSec: number | null;
  snr: number;
  /** Total processive distance (µm) and time in directed motion (s). */
  totalRunLengthUm: number | null;
  totalRunTimeS: number | null;
  /** Background-subtracted intensity along the trajectory (raw pixel units). */
  intensitySignal: number | null;
  intensityBackground: number | null;
  intensityMinusBackground: number | null;
  /** Which kymograph end(s) the trajectory reaches. */
  edge: EdgeFlag;
  /** Whether it reaches the kymograph's first / last row (recording window).
   *  null when the ML did not say (one older than the field), which is not
   *  'none': such an answer is served but never kept, in Redis or in the
   *  kymograph store (`everyTrackHasTimeEdge`), so it cannot outlive the ml
   *  deploy. Every exit to a client or a file writes it out (`?? 'none'` on
   *  the wire, an empty cell in an export). */
  timeEdge: TimeEdgeFlag | null;
  /** True when this trajectory's signal is an intensity outlier (median + k·MAD)
   *  relative to the other tracks on the same kymograph — likely a multi-motor
   *  aggregate rather than a single motor. */
  bright: boolean;
  /** The trajectory cut at every motion↔pause transition. The phases tile it
   *  end to end, so a pause is as much a phase as a run, and the processive
   *  totals above are the directed subset of exactly this list. */
  phases: KymographPhase[];
}

/** One motion or pause phase of a trajectory, calibrated the same way the
 *  track totals are. `kind` is 'pause' for a phase the particle spent
 *  stationary and 'run' for processive motion; `direction` is +1/-1 for a run
 *  and 0 for a pause. A reversal ends a phase. */
export interface KymographPhase {
  kind: 'run' | 'pause';
  direction: number;
  startFrame: number;
  endFrame: number;
  durationS: number | null;
  velocityPxPerFrame: number;
  velocityUmPerSec: number | null;
  displacementUm: number | null;
  intensitySignal: number | null;
  intensityBackground: number | null;
  intensityMinusBackground: number | null;
}

export interface KymographServiceResult {
  pngBase64: string;
  /** The sampled intensity matrix as base64 CSV. `null` ONLY when the caller
   *  passed `includeCsv: false`; never as a degraded fallback, so a caller that
   *  asked for it and got null has hit a bug. The editor modal never opts out,
   *  so the route that serves it always answers with a string. */
  csvBase64: string | null;
  frameCount: number;
  lengthPx: number;
  tracked: boolean;
  sourceChannel: string;
  /** Container calibration (null when the source upload had no metadata). */
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** Which clock every second and µm/s of this result is on: 'recorded' (the
   *  file's per-frame times), 'nominal' (rows x `frameIntervalMs`), or null
   *  when neither is known. See video/frameClock.ts. */
  timeBasis: FrameTimeBasis | null;
  /** Detected moving particles; present only when ``detectVelocity`` was set. */
  tracks?: KymographTrack[];
  /** How many tracks the net-velocity cut-off hid as non-processive. Lets the UI
   *  distinguish "hidden below 0.01 µm/s" from "nothing detected". 0 otherwise. */
  filteredTrackCount: number;
  /** Tracks hidden by `minIntensityMinusBg`. Counted separately from the
   *  velocity cut-off so the UI can name the reason a trajectory vanished. */
  filteredDimTrackCount: number;
  /** Trajectories whose intensity could not be measured, so the floor could
   *  not judge them and kept them. Non-zero means the filter silently did
   *  less than the user asked for. */
  unmeasuredTrackCount: number;
  /** Set when ML velocity detection crashed (vs. legitimately finding no
   *  particles). Lets callers surface a failure instead of a silent empty table. */
  velocityError?: string;
  /** Base64 PNG of the kymograph + tracks; present only with ``renderOverlay``. */
  overlayPngBase64?: string;
  /** Per-frame intensity-profile plots; present only with ``renderProfiles``. */
  profiles?: KymographProfile[];
  /** The track the request was SERVED for: `input.trackId` in track mode, the
   *  seed polyline's trackId when a polyline request was served in track
   *  mode, null for a static line. A cached result cannot outlive the save
   *  that tracks or untracks its polyline: the seed frame's segmentation
   *  `updatedAt` is part of the cache key. */
  trackId: string | null;
  /** The frame index of each kymograph row, ascending: row r is frame
   *  `rowFrames[r]`. Points and phases above are already mapped through it. */
  rowFrames: number[];
  /** The KymoButler weight variant the ML detected with; null when it did not
   *  detect (or is older than the field). */
  kymobutlerWeights: string | null;
  /** The illumination profile the trajectories' `intensityMinusBackground`
   *  was divided by (`<reference file>:<reference channel>:<id>`), or null when
   *  it was not: no reference at upload, a channel it did not cover, an added
   *  channel, or nothing measured. Signal and background stay raw counts. */
  flatFieldProfile: string | null;
  /** The sampled matrix as a base64 16-bit single-channel grayscale PNG
   *  (rows = `rowFrames`, columns = samples along the MT) whose levels span
   *  `rawRange`: `q = rint((kymo - min) / (max - min) * 65535)`, so a
   *  level is `min + q * (max - min) / 65535` in the frames' native units,
   *  and every level is 0 when `max - min <= 1e-9`. null unless the caller
   *  set `includeRaw`. */
  rawPngBase64: string | null;
  /** `[min, max]` of the matrix, the range `pngBase64` was normalised with
   *  and the raw levels span; null with `rawPngBase64`. */
  rawRange: [number, number] | null;
  /** The ML's answer version (`kymographMlVersion.ts`) of the ML that
   *  computed this answer; null from one older than the field. The
   *  kymograph store keeps an answer only under the version it names. */
  answerVersion: string | null;
}

/** The result as a client reads it: a track's unknown `timeEdge` (an ML
 *  older than the field) as 'none', what a client read before the flag
 *  existed. Only for an answer that leaves the server; never kept. */
export function withWireTimeEdges(
  result: KymographServiceResult
): KymographServiceResult {
  if (everyTrackHasTimeEdge(result)) {
    return result;
  }
  return {
    ...result,
    tracks: result.tracks?.map(t => ({ ...t, timeEdge: t.timeEdge ?? 'none' })),
  };
}

/** Whether every track of the answer says whether it reaches the first or
 *  last row; false for an answer of an ML older than `time_edge`, which must
 *  not be kept (Redis, the kymograph store). */
export function everyTrackHasTimeEdge(result: KymographServiceResult): boolean {
  return (result.tracks ?? []).every(
    t => t.timeEdge !== null && t.timeEdge !== undefined
  );
}

/** No trackable polyline of the track is left in any frame of the container. */
export class KymographTrackNotFoundError extends Error {
  constructor(trackId: string, containerId: string) {
    super(`Track ${trackId} not found in container ${containerId}`);
    this.name = 'KymographTrackNotFoundError';
  }
}

const TRACK_MODE_FRAME_FILTER_ERROR =
  'frameFilter is not supported in track mode';

const TRACK_ID_RE = new RegExp(KYMO_LIMITS.idPattern);

/** The container's directory: its original, sidecars and `frames/`. */
function containerDirPath(projectId: string, videoContainerId: string): string {
  return path.join(
    config.UPLOAD_DIR,
    'projects',
    projectId,
    'images',
    videoContainerId
  );
}

/** Resolves the on-disk PNG path for a given frame + channel. */
export function framePngPath(
  projectId: string,
  videoContainerId: string,
  frameIndex: number,
  channelName: string
): string {
  return path.join(
    containerDirPath(projectId, videoContainerId),
    'frames',
    String(frameIndex).padStart(4, '0'),
    `${channelName}.png`
  );
}

/**
 * The ML `flat_field` of a measuring request: the channel's illumination
 * profile from the container's `flat_field.json`, and the shift every stored
 * frame carries (`registration.json`, registration composed with drift
 * correction) so F is read at the sensor pixel. Undefined when the channel has
 * no profile, which is every container uploaded without a reference, and for
 * an added (PNG-backed) channel, which was not acquired with the reference.
 *
 * The C-axis index of a volume channel is its index in `channels`: PNG-backed
 * channels are always appended after them (the MT metrics export relies on the
 * same rule in `resolveChannelIndices`).
 */
async function kymographFlatField(
  container: { id: string; projectId: string; channels: unknown },
  sourceChannel: string
): Promise<MlKymographBody['flat_field']> {
  return (await kymographFlatFieldEntry(container, sourceChannel))?.body;
}

/** `kymographFlatField` and the id of the profile it sends, from one read of
 *  the sidecar. */
interface KymographFlatFieldEntry {
  body: NonNullable<MlKymographBody['flat_field']>;
  id: string | null;
}

async function kymographFlatFieldEntry(
  container: { id: string; projectId: string; channels: unknown },
  sourceChannel: string
): Promise<KymographFlatFieldEntry | undefined> {
  const channels = Array.isArray(container.channels)
    ? (container.channels as Array<{ name?: unknown; pngBacked?: unknown }>)
    : [];
  const cIndex = channels.findIndex(c => c?.name === sourceChannel);
  if (cIndex < 0 || channels[cIndex]?.pngBacked === true) {
    return undefined;
  }
  const dir = containerDirPath(container.projectId, container.id);
  const entry = (await readFlatFieldEntries(dir))[sourceChannel];
  if (!entry) {
    return undefined;
  }
  return {
    body: {
      profile: entry.profile,
      shifts: channelShifts(await readRegistrationOffsetsIn(dir), cIndex),
    },
    id: entry.id,
  };
}

/** What a measuring request of a channel sends as `flat_field`. */
export interface KymographFlatFieldStamp {
  /** A hash of the exact payload, or 'none' when nothing is sent. */
  stamp: string;
  /** The id of the profile sent (`FlatFieldProfile.id`), which the ML's
   *  answer names; null when none is sent or the sidecar names no id. */
  profileId: string | null;
}

/**
 * A stamp of what a measuring request of the channel sends as `flat_field`
 * (`kymographFlatField`). The kymograph store names its auto part by the
 * hash (`kymographRenderStore.ts`), since the trajectories' intensities
 * depend on it and the image does not, and keeps an answer only when it
 * names the profile with this id.
 */
export async function kymographFlatFieldStamp(
  container: { id: string; projectId: string; channels: unknown },
  sourceChannel: string
): Promise<KymographFlatFieldStamp> {
  const entry = await kymographFlatFieldEntry(container, sourceChannel);
  if (!entry) {
    return { stamp: 'none', profileId: null };
  }
  const sent = JSON.stringify(entry.body);
  return {
    stamp: createHash('sha1').update(sent).digest('hex'),
    profileId: entry.id,
  };
}

/** Raw ``Segmentation.polygons`` JSON for the named frames, keyed by frame
 *  index. Fetched separately from the frame metadata (and only for the frames
 *  whose geometry is actually read) because the polygons column dominates the
 *  cost of this service: 56 MB for one real 300-frame container.
 *
 *  Doing the ``trackId`` lookup inside Postgres instead was measured on that
 *  container and is SLOWER, so it is deliberately not done here:
 *  ``jsonb_array_elements(polygons::jsonb)`` took 1097 ms and the ``::json``
 *  variant 724 ms, against 459 ms to ship the text plus 285 ms to
 *  ``JSON.parse`` it in Node — the cast has to re-parse all 56 MB on every
 *  call, and it burns shared database CPU to do it. */
async function fetchPolygonsByFrame(
  videoContainerId: string,
  frameIndices: number[]
): Promise<Map<number, string | null>> {
  const byFrame = new Map<number, string | null>();
  if (frameIndices.length === 0) {
    return byFrame;
  }
  const rows = await prisma.image.findMany({
    where: {
      parentVideoId: videoContainerId,
      frameIndex: { in: frameIndices },
    },
    // `(parentVideoId, frameIndex)` is indexed but NOT unique, so a duplicated
    // frame row (an orphan or re-extraction artefact) would otherwise resolve
    // to whichever row Postgres happened to return first — and back two
    // different renders under one cache key. Order it explicitly.
    orderBy: [{ frameIndex: 'asc' }, { id: 'asc' }],
    select: {
      frameIndex: true,
      segmentation: { select: { polygons: true } },
    },
  });
  const wanted = new Set(frameIndices);
  for (const row of rows) {
    // First row wins on a duplicated frame index.
    if (
      row.frameIndex != null &&
      wanted.has(row.frameIndex) &&
      !byFrame.has(row.frameIndex)
    ) {
      byFrame.set(row.frameIndex, row.segmentation?.polygons ?? null);
    }
  }
  return byFrame;
}

/** Per-frame staleness token. ``seg`` is the load-bearing half: a resegment or
 *  a polyline edit bumps ``Segmentation.updatedAt`` and so changes the cache
 *  key. ``img`` costs nothing extra (same row) and additionally catches a
 *  frame whose image record was rewritten — a re-extracted channel PNG changes
 *  the pixels the kymograph samples without touching the segmentation. */
interface FrameStamp {
  f: number;
  img: number;
  seg: number | null;
}

/** Everything the ML render depends on, hashed into one key.
 *
 *  Note the frame stamps carry the frame SET as well as its contents, so a
 *  ``frameFilter`` and a frame being added or deleted both change the key.
 *  The container id stays in the clear as a prefix: it keeps the key
 *  greppable in ``redis-cli --scan`` and leaves a per-container
 *  ``invalidatePattern`` open should one ever be needed.
 *
 *  The kymograph's COLUMN COUNT is not listed because it is no longer an input:
 *  since 2026-09-01 it is one column per pixel of the seed polyline's arc
 *  length, and editing that polyline bumps its frame's
 *  ``Segmentation.updatedAt`` — i.e. ``frames[].seg`` already covers it.
 *  ``lineWidth`` IS listed and is a different quantity entirely: it is how many
 *  pixels wide the sampled line is across the polyline, and it changes every
 *  pixel of the render. */
function kymographCacheKey(
  input: KymographServiceInput,
  container: {
    updatedAt: Date;
    pixelSizeUm: number | null;
    frameIntervalMs: number | null;
    frameTimesMs?: unknown;
    frameCount?: number | null;
  },
  frames: FrameStamp[]
): string {
  const clockKey = frameClockKey(container);
  const descriptor = JSON.stringify({
    v: CACHE_SCHEMA_VERSION,
    trackId: input.trackId ?? null,
    polylineId: input.polylineId ?? null,
    frameIndex: input.frameIndex ?? null,
    sourceChannel: input.sourceChannel,
    channelColor: input.channelColor ?? null,
    detectVelocity: input.detectVelocity === true,
    renderOverlay:
      input.detectVelocity === true && input.renderOverlay === true,
    renderProfiles: input.renderProfiles === true,
    // A result without its CSV must not answer a caller that wants it.
    includeCsv: input.includeCsv !== false,
    // Nor one without the raw matrix.
    includeRaw: input.includeRaw === true,
    intensityWidth: input.intensityWidth ?? DEFAULT_INTENSITY_WIDTH,
    // The RESOLVED values, not the raw input — see `resolveLineWidth`. At the
    // default (width 1) these two add a constant to every descriptor, so
    // entries written before this field existed hash differently and are
    // simply unreachable. That is a one-off cold cache, not a correctness
    // problem: the render at width 1 is unchanged, so nothing stale can be
    // served, and the entries expire on their own 30-minute TTL.
    lineWidth: resolveLineWidth(input.lineWidth),
    lineReduce: resolveLineReduce(
      input.lineReduce,
      resolveLineWidth(input.lineWidth)
    ),
    minNetVelocityUmS: MIN_NET_VELOCITY_UM_S,
    // In the key because it changes WHICH tracks come back. Without it,
    // nudging the threshold in the modal would be served the previous
    // threshold's result from cache and look like the control does nothing.
    minIntensityMinusBg: resolveMinIntensity(input.minIntensityMinusBg),
    // Container calibration scales every velocity/length in the result. Held
    // explicitly as well as via `containerUpdatedAt` so the key stays correct
    // even for a backfill written with raw SQL, which does not bump the row's
    // updatedAt. `containerUpdatedAt` covers the rest of the container row —
    // notably the `channels` JSON.
    pixelSizeUm: container.pixelSizeUm ?? null,
    frameIntervalMs: container.frameIntervalMs ?? null,
    // The recorded clock, only when the video has one: the key of every other
    // video is what it was before the clock existed.
    ...(clockKey ? { frameTimesMs: clockKey } : {}),
    containerUpdatedAt: container.updatedAt.getTime(),
    frames,
  });
  return `${input.videoContainerId}:${createHash('sha256')
    .update(descriptor)
    .digest('hex')}`;
}

/** Store a freshly rendered kymograph, unless it is transient or oversized. */
async function cacheKymographResult(
  key: string,
  result: KymographServiceResult,
  context: { videoContainerId: string; polylineId?: string },
  wantedRaw: boolean
): Promise<void> {
  // A crashed velocity run and a render that came back without a PNG are both
  // transient ML failures. Caching either would pin the failure in front of
  // the user for the whole TTL, and a retry would never reach the ML service.
  // So is a raw matrix asked for and not answered, and an answer of an ML
  // older than `time_edge` (it lasts only until the ml deploy).
  if (
    result.velocityError ||
    !result.pngBase64 ||
    (wantedRaw && !result.rawPngBase64) ||
    !everyTrackHasTimeEdge(result)
  ) {
    return;
  }
  const bytes = Buffer.byteLength(JSON.stringify(result));
  if (bytes > CACHE_MAX_BYTES) {
    logger.info('Kymograph too large to cache', 'KymographService', {
      ...context,
      bytes,
      limit: CACHE_MAX_BYTES,
    });
    return;
  }
  await cacheService.set(key, result, {
    namespace: CACHE_NAMESPACE,
    ttl: CACHE_TTL_SECONDS,
  });
}

// ---------------------------------------------------------------------------
// Per-container rows
// ---------------------------------------------------------------------------

/**
 * Stored polylines for the named frames, keyed by frame index.
 *
 * With a prefetched context the rows are already in memory and each frame's
 * JSON is parsed at most ONCE, however many kymographs are built from that
 * context. Without one, exactly these frames' `polygons` are read from the
 * database — the column that dominates this service's cost, so it is read as
 * late and as narrowly as possible.
 */
async function polylinesForFrames(
  context: KymographContainerContext | undefined,
  videoContainerId: string,
  frameIndices: number[]
): Promise<Map<number, PolylineRecord[]>> {
  const byFrame = new Map<number, PolylineRecord[]>();
  if (context) {
    const wanted = new Set(frameIndices);
    for (const frame of context.frames) {
      // First row wins on a duplicated frame index, as in fetchPolygonsByFrame.
      if (
        frame.frameIndex == null ||
        !wanted.has(frame.frameIndex) ||
        byFrame.has(frame.frameIndex)
      ) {
        continue;
      }
      byFrame.set(frame.frameIndex, contextFramePolylines(frame));
    }
    return byFrame;
  }
  for (const [index, json] of await fetchPolygonsByFrame(
    videoContainerId,
    frameIndices
  )) {
    byFrame.set(index, parsePolygons(json));
  }
  return byFrame;
}

/** Everything one kymograph needs from the database, resolved BEFORE any
 *  polygon JSON is read. Split out of `buildKymograph` so the batch entry
 *  point can do this per input, and so the Redis cache lookup still happens
 *  between this step and the expensive one (see `buildKymograph`). */
interface KymographPlan {
  container: KymographContainerContext['container'];
  /** The frame of the request's seed polyline; null in track mode, where no
   *  frame is an input. */
  seedMeta: KymographFrameMeta | null;
  /** Frames that will actually be sampled, in frameIndex order. */
  selectedFrames: Array<KymographFrameMeta & { frameIndex: number }>;
  /** null = "all frames" (editor modal / unfiltered export). */
  frameFilterSet: Set<number> | null;
}

async function planKymograph(
  input: KymographServiceInput
): Promise<KymographPlan> {
  const {
    videoContainerId,
    trackId,
    polylineId,
    frameIndex,
    sourceChannel,
    channelColor,
    frameFilter,
    containerContext,
  } = input;

  // Selected-frame scope (export image selection). A Set for O(1) membership;
  // null means "all frames" (editor modal / unfiltered export).
  const frameFilterSet =
    frameFilter && frameFilter.length > 0 ? new Set(frameFilter) : null;

  // Defence in depth: reject any sourceChannel containing path separators
  // or other unsafe characters. The route layer also validates, but this
  // service is a public entry point for any future caller.
  if (!isSafeChannelName(sourceChannel)) {
    throw new Error('Invalid sourceChannel');
  }
  if (channelColor !== undefined && !HEX_COLOR_RE.test(channelColor)) {
    throw new Error('Invalid channelColor (expected #RRGGBB)');
  }

  // Which kind of request this is, checked before any database read.
  // Supplied trajectories are measured along a track's kymograph, so they
  // need a track and the detection pass that measures them.
  if (
    input.trajectories !== undefined &&
    (trackId === undefined || input.detectVelocity !== true)
  ) {
    throw new Error('trajectories require trackId and detectVelocity');
  }
  if (trackId !== undefined) {
    if (typeof trackId !== 'string' || !TRACK_ID_RE.test(trackId)) {
      throw new Error('Invalid trackId');
    }
    // A selection keeps only some rows of the track's kymograph. That is
    // what a profiles export asks for; detected or measured trajectories
    // would span rows the selection dropped.
    if (
      frameFilterSet &&
      (input.trajectories !== undefined || input.detectVelocity === true)
    ) {
      throw new Error(TRACK_MODE_FRAME_FILTER_ERROR);
    }
  } else if (polylineId == null || frameIndex == null) {
    throw new Error('polylineId and frameIndex are required without trackId');
  }

  // A mismatched context is loud, because it would otherwise be silent and
  // plausible: the frame paths below are built from the CONTEXT's projectId
  // and the INPUT's container id, so it would yield a kymograph of some other
  // container's frames (or of nothing) under this container's calibration.
  if (containerContext && containerContext.container.id !== videoContainerId) {
    throw new Error(
      `containerContext is for ${containerContext.container.id}, ` +
        `not ${videoContainerId}`
    );
  }
  const container =
    containerContext?.container ??
    (await loadKymographContainerRow(videoContainerId));

  // Whitelist sourceChannel against the container's declared channels. Runs on
  // BOTH paths: a prefetched context is channel-agnostic — one load serves
  // every channel of the container — so it cannot have been validated against
  // this call's channel.
  const declared = Array.isArray(container.channels)
    ? (container.channels as Array<{ name: string }>).map(c => c.name)
    : [];
  if (declared.length > 0 && !declared.includes(sourceChannel)) {
    throw new Error(`Unknown source channel: ${sourceChannel}`);
  }

  // Metadata for every frame: enough to build the cache key, and to decide
  // which frames are rendered, without touching a single polygon.
  const allFrames: KymographFrameMeta[] =
    containerContext?.frames ?? (await loadFrameMetadata(videoContainerId));
  let seedMeta: KymographFrameMeta | null = null;
  if (trackId === undefined) {
    seedMeta = allFrames.find(f => f.frameIndex === frameIndex) ?? null;
    if (!seedMeta) {
      throw new Error(`Frame ${frameIndex} not found in container`);
    }
  }

  // Frames that will actually be sampled, in frameIndex order. `frameIndex` is
  // nullable on the column, never null on a video frame row.
  const selectedFrames = allFrames.filter(
    (f): f is typeof f & { frameIndex: number } =>
      f.frameIndex != null &&
      (!frameFilterSet || frameFilterSet.has(f.frameIndex))
  );

  return { container, seedMeta, selectedFrames, frameFilterSet };
}

/** The ML `/kymograph` request body — one item of a `/kymograph/batch` too.
 *
 *  No `target_width`: the ML service sizes the column axis from the seed
 *  polyline's arc length and has ignored the field since 2026-09-01. It still
 *  ACCEPTS it (its models are `extra="forbid"`, so removing it there would 422
 *  an un-recreated Node), which is what makes the deploy order free here. */
interface MlKymographBody {
  frames: Array<{
    frame: number;
    polyline_rc: number[][];
    image_path: string;
    /** The registration and drift steps the stored PNG went through
     *  (`video/frameShifts.ts`); the ML never samples the zero border they
     *  left. Omitted for an unshifted frame, so a container without shifts
     *  posts the body it posted before. The ML item is `extra="forbid"`:
     *  **deploy ml before this service.** */
    frame_shifts?: number[][];
  }>;
  tracked: boolean;
  intensity_width: number;
  min_net_velocity_um_s: number;
  /** Both omitted at the defaults (width 1, mean), so a caller that does not
   *  touch the line width posts byte-for-byte the body it posted before these
   *  existed. That covers old-Node-against-new-ml. The other direction is not
   *  covered and cannot be — the ML model is `extra="forbid"`, so a Node that
   *  sends `line_width` to an un-recreated ml container 422s every kymograph.
   *  **Deploy ml before this service.** */
  line_width?: number;
  line_reduce?: KymographLineReduce;
  /** Omitted at the default (0 = off) for the same reason `line_width` is:
   *  the body then matches, byte for byte, what an older Node posted. */
  min_intensity_minus_bg?: number;
  pixel_size_um?: number;
  frame_interval_ms?: number;
  /** The RECORDED time (ms) of each row, i.e. of each of `frames` sorted by
   *  `frame`. Present only for a video on the recorded clock
   *  (video/frameClock.ts); the ML then applies its µm/s cut-off over real
   *  elapsed time. Absent otherwise, so every other body is unchanged — and,
   *  `extra="forbid"`, **deploy ml before this service**. */
  row_times_ms?: number[];
  channel_color?: string;
  detect_velocity?: true;
  render_overlay?: true;
  render_profiles?: true;
  include_csv?: false;
  /** Present only when the caller set `includeRaw`. */
  include_raw?: true;
  /** MEASURE these trajectories instead of detecting: `[row, column]`, row =
   *  index into this body's frames sorted by `frame`. Present only when the
   *  caller supplied trajectories (`[]` = measure nothing). */
  tracks?: Array<{
    id: string;
    source: KymoTrajectorySource;
    points: Array<[number, number]>;
  }>;
  /** The channel's illumination profile and the frames' stored shifts
   *  (`[dy, dx]` by absolute frameIndex); see `kymographFlatField`. Sent only
   *  with `detect_velocity` and only when the channel has a profile, so every
   *  other body is unchanged and an un-recreated ml (`extra="forbid"`) never
   *  sees it unless a reference was uploaded. */
  flat_field?: {
    profile: FlatFieldProfileJson;
    shifts: Record<string, [number, number]>;
  };
}

/** Supplied trajectories (frameIndex space) as the ML measures them.
 *
 *  `rowFrames` are the frames actually sent, ascending, which is the order the
 *  ML numbers its rows in. A point on a frame that is not a row is dropped; a
 *  column is clamped into the kymograph, whose width the ML checks; and a
 *  trajectory left with fewer than 2 points, the ML's minimum, is not sent. */
function suppliedTracksFor(
  trajectories: KymoTrajectory[],
  rowFrames: number[],
  nColumns: number
): MlKymographBody['tracks'] {
  const rowOf = new Map(rowFrames.map((frame, row) => [frame, row]));
  return trajectories
    .map(t => ({
      id: t.id,
      source: t.source,
      points: t.points
        .filter(([frame]) => rowOf.has(frame))
        .map(([frame, column]): [number, number] => [
          rowOf.get(frame),
          Math.min(Math.max(column, 0), nColumns - 1),
        ]),
    }))
    .filter(t => t.points.length >= 2);
}

/** What `buildMlBody` built, and which geometry it was built from. */
interface BuiltMlBody {
  body: MlKymographBody;
  trackedMode: boolean;
  /** The track the body samples; null for a static line. */
  trackId: string | null;
  /** The frame plan of `trackId`; null for a static line. */
  trackPlan: TrackFramePlan | null;
}

/** The stamp of a frame plan built from a caller's prefetched context. Such a
 *  plan is used once and never enters the plan cache, so no stamp is ever
 *  compared with it. */
const CONTEXT_PLAN_STAMP = 'context';

/** Read the geometry this kymograph samples and build the ML request body.
 *  This is the expensive half (it is what parses the container's polygon
 *  JSON), which is why `buildKymograph` checks the response cache first. */
async function buildMlBody(
  input: KymographServiceInput,
  plan: KymographPlan
): Promise<BuiltMlBody> {
  const {
    videoContainerId,
    polylineId,
    frameIndex,
    sourceChannel,
    channelColor,
    detectVelocity,
    renderOverlay,
    intensityWidth,
    renderProfiles,
    containerContext,
  } = input;
  const { container, selectedFrames, frameFilterSet } = plan;
  const lineWidth = resolveLineWidth(input.lineWidth);
  const lineReduce = resolveLineReduce(input.lineReduce, lineWidth);
  const minIntensityMinusBg = resolveMinIntensity(input.minIntensityMinusBg);

  const shiftsOf = await channelFrameShifts(
    containerDirPath(container.projectId, videoContainerId),
    container.channels,
    sourceChannel
  );
  const framePayload = (
    frame: number,
    points: Array<{ x: number; y: number }>
  ): MlKymographBody['frames'][number] => {
    const shifts = shiftsOf(frame);
    return {
      frame,
      polyline_rc: points.map(pt => [pt.y, pt.x]),
      image_path: framePngPath(
        container.projectId,
        videoContainerId,
        frame,
        sourceChannel
      ),
      ...(shifts ? { frame_shifts: shifts } : {}),
    };
  };

  // A request names a track, or a polyline in one frame. Only the seed frame
  // is read to tell which: an untracked polyline is a static line and never
  // needs another frame's polygons, which are the whole 56 MB.
  let trackId: string | null = input.trackId ?? null;
  let staticPoints: Array<{ x: number; y: number }> | null = null;
  if (trackId === null) {
    const seedPolygons =
      (
        await polylinesForFrames(containerContext, videoContainerId, [
          frameIndex,
        ])
      ).get(frameIndex) ?? [];
    const seedPolyline = seedPolygons.find(p => p.id === polylineId);
    if (!seedPolyline || !Array.isArray(seedPolyline.points)) {
      throw new Error(`Polyline ${polylineId} not found in frame ${frameIndex}`);
    }
    if (isTrackablePolyline(seedPolyline)) {
      // The kymograph of a tracked polyline is its track's, whichever frame it
      // was opened from; so is the rule on selections.
      if (frameFilterSet && detectVelocity === true) {
        throw new Error(TRACK_MODE_FRAME_FILTER_ERROR);
      }
      trackId = seedPolyline.trackId;
    } else {
      staticPoints = seedPolyline.points;
    }
  }

  let trackPlan: TrackFramePlan | null = null;
  let framesPayload: MlKymographBody['frames'];
  let suppliedTracks: MlKymographBody['tracks'] | undefined;
  if (trackId !== null) {
    trackPlan = containerContext
      ? buildTrackFramePlan(containerContext, trackId, CONTEXT_PLAN_STAMP)
      : await getTrackFramePlan(videoContainerId, trackId);
    if (!trackPlan) {
      throw new KymographTrackNotFoundError(trackId, videoContainerId);
    }
    // Rows ascend by frame, so the first kept row, the one the ML sizes the
    // kymograph from, is the lowest selected frame, as for a static line.
    const rows = frameFilterSet
      ? trackPlan.rows.filter(r => frameFilterSet.has(r.frameIndex))
      : trackPlan.rows;
    framesPayload = rows.map(r => framePayload(r.frameIndex, r.points));
    // Only a track has trajectories to measure (`planKymograph` refuses them
    // otherwise).
    if (input.trajectories !== undefined) {
      suppliedTracks = suppliedTracksFor(
        input.trajectories,
        rows.map(r => r.frameIndex),
        trackPlan.nColumns
      );
    }
  } else {
    framesPayload = selectedFrames.map(f =>
      framePayload(f.frameIndex, staticPoints)
    );
  }
  const trackedMode = trackId !== null;

  // Only a measuring request reads intensities; the ML ignores the field
  // otherwise, so it is not even looked up.
  const flatField = detectVelocity
    ? await kymographFlatField(container, sourceChannel)
    : undefined;

  // Calibration: null when the upload carried no pixel size / frame interval
  // (older videos, non-microscopy formats). Resolved BEFORE the ML call so the
  // calibration + velocity cut-off can be forwarded (the ML service applies the
  // µm/s filter, since only it renders the overlay that must match the table).
  const pixelSizeUm = container.pixelSizeUm ?? null;
  const frameIntervalMs = container.frameIntervalMs ?? null;

  const body: MlKymographBody = {
    frames: framesPayload,
    tracked: trackedMode,
    intensity_width: intensityWidth ?? DEFAULT_INTENSITY_WIDTH,
    min_net_velocity_um_s: MIN_NET_VELOCITY_UM_S,
    // Forward calibration only when usable (> 0). The ML field is gt=0, and
    // 0 means "uncalibrated" here — sending it would 422 the whole request.
    ...(pixelSizeUm != null && pixelSizeUm > 0
      ? { pixel_size_um: pixelSizeUm }
      : {}),
    // The interval feeds only the ML's µm/s cut-off. A video on the RECORDED
    // clock sends its row times instead (below) and never the interval, so
    // the cut-off is never computed on the nominal clock for such a video;
    // when its row times cannot be sent, no cut-off is applied at all.
    ...(frameIntervalMs != null &&
    frameIntervalMs > 0 &&
    frameClock(container).basis !== 'recorded'
      ? { frame_interval_ms: frameIntervalMs }
      : {}),
    ...(channelColor ? { channel_color: channelColor } : {}),
    ...(detectVelocity ? { detect_velocity: true as const } : {}),
    ...(detectVelocity && renderOverlay ? { render_overlay: true as const } : {}),
    ...(renderProfiles ? { render_profiles: true as const } : {}),
    // Omitted (not `true`) when the CSV is wanted, so a caller that does not
    // touch `includeCsv` posts byte-for-byte the body it posted before this
    // field existed.
    ...(input.includeCsv === false ? { include_csv: false as const } : {}),
    // Same discipline, the other way round: present only when asked for.
    ...(input.includeRaw === true ? { include_raw: true as const } : {}),
    // Same discipline: omitted at the defaults, so the body is unchanged for
    // every caller that does not ask for a wide line.
    ...(lineWidth > DEFAULT_LINE_WIDTH ? { line_width: lineWidth } : {}),
    ...(lineReduce !== DEFAULT_LINE_REDUCE
      ? { line_reduce: lineReduce }
      : {}),
    // Same discipline again: omitted when the floor is off, so a caller that
    // never touches it posts the body it always did — which is also what keeps
    // an un-recreated ml container (whose model is `extra="forbid"`) from
    // 422-ing every kymograph while a deploy is half done. Never sent with
    // supplied trajectories: a saved set is what a human kept, and the floor
    // would drop some of it.
    ...(minIntensityMinusBg > 0 && suppliedTracks === undefined
      ? { min_intensity_minus_bg: minIntensityMinusBg }
      : {}),
    // Absent unless the caller supplied trajectories, so every other body is
    // unchanged. An empty list is sent as one: measure nothing, do not detect.
    ...(suppliedTracks !== undefined ? { tracks: suppliedTracks } : {}),
    ...(flatField ? { flat_field: flatField } : {}),
    ...rowTimesField(container, framesPayload),
  };
  return { body, trackedMode, trackId, trackPlan };
}

/** `row_times_ms` for a video on the recorded clock, else nothing. */
function rowTimesField(
  container: KymographContainerContext['container'],
  frames: ReadonlyArray<{ frame: number }>
): { row_times_ms?: number[] } {
  const clock = frameClock(container);
  if (clock.basis !== 'recorded') {
    return {};
  }
  const times: number[] = [];
  for (const frame of frames.map(f => f.frame).sort((a, b) => a - b)) {
    const t = clock.frameTimeMs(frame);
    // A frame without a time, or one sent twice: the ML would refuse the
    // list (strictly increasing), so nothing is sent and the ML applies no
    // cut-off (the interval is withheld too, see the body). Only the cut-off:
    // Node's own conversion reads the clock directly.
    if (t === null || (times.length > 0 && t <= times[times.length - 1])) {
      logger.warn(
        'Kymograph: row times not sent (a frame without a recorded time, or ' +
          'one sent twice); this answer has no 0.01 µm/s cut-off',
        'KymographService',
        { videoContainerId: container.id, frame }
      );
      return {};
    }
    times.push(t);
  }
  return { row_times_ms: times };
}

/** How long to wait for an ML kymograph call.
 *
 *  120 s was right when trajectory detection was 0.03-0.2 s of numpy. It is
 *  not right for KymoButler: measured 2.6-131.7 s per kymograph on CPU on
 *  2026-08-31 (the spread is box load and torch thread count; the GPU path
 *  could not be measured, the host driver was mismatched). At 120 s a single
 *  slow kymograph aborts here while the ML service keeps working on it, so
 *  the editor modal shows a timeout and a batch export — one job per
 *  polyline x channel — dies partway through. Detection is also serialised
 *  one-at-a-time on the ML side, so a queued request waits for the one ahead
 *  of it as well. 10 minutes covers the measured worst case with room for
 *  both, and still fails rather than hanging forever.
 *
 *  It applies UNCHANGED to a batch, which is deliberate: batching does not
 *  make one kymograph slower, and the whole 60-microtubule batch measured
 *  13.2 s against 186.2 s for the same work one request at a time. */
const ML_KYMOGRAPH_TIMEOUT_MS = 600_000;

/** The ML `/kymograph` response, as this service reads it. Every optional
 *  field is still re-checked at runtime below: the mapping has to degrade on a
 *  malformed response rather than throw halfway through it. */
interface MlKymographPayload {
  png_base64: string;
  /** null only when the request set `include_csv: false`. */
  csv_base64: string | null;
  frame_count: number;
  length_px: number;
  px_per_column?: number;
  filtered_track_count?: number;
  filtered_dim_track_count?: number;
  unmeasured_track_count?: number;
  tracks?: MlTrack[];
  overlay_png_base64?: string;
  velocity_error?: string;
  profiles?: Array<{ frame: number; png_base64: string }>;
  kymobutler_weights?: string | null;
  flat_field_profile?: string | null;
  /** Why the profile sent was NOT applied (fitted for another frame size). */
  flat_field_skipped?: string | null;
  /** Present (non-null) only when the request set `include_raw`. */
  raw_png_b64?: string | null;
  raw_min?: number | null;
  raw_max?: number | null;
  /** Absent from an ml container older than the field. */
  answer_version?: string | null;
}

/** The raw matrix and its range, both or neither: a matrix without its range
 *  could not be windowed, and a range without the matrix draws nothing. */
function rawOf(
  payload: MlKymographPayload
): Pick<KymographServiceResult, 'rawPngBase64' | 'rawRange'> {
  const { raw_png_b64: png, raw_min: min, raw_max: max } = payload;
  if (
    typeof png === 'string' &&
    typeof min === 'number' &&
    typeof max === 'number' &&
    Number.isFinite(min) &&
    Number.isFinite(max)
  ) {
    return { rawPngBase64: png, rawRange: [min, max] };
  }
  return { rawPngBase64: null, rawRange: null };
}

/** Turn one ML response into the service's calibrated, camelCase result. */
function mapMlPayload(
  input: KymographServiceInput,
  plan: KymographPlan,
  built: BuiltMlBody,
  payload: MlKymographPayload
): KymographServiceResult {
  const { videoContainerId, polylineId, sourceChannel, detectVelocity } = input;
  const { trackedMode, trackId } = built;
  if (typeof payload.flat_field_skipped === 'string') {
    logger.warn(
      'Kymograph: flat-field profile not applied; intensities are uncorrected',
      'KymographService',
      { videoContainerId, sourceChannel, reason: payload.flat_field_skipped }
    );
  }
  const pixelSizeUm = plan.container.pixelSizeUm ?? null;
  const frameIntervalMs = plan.container.frameIntervalMs ?? null;

  // ML velocities + run displacements are in kymograph COLUMNS; one column spans
  // `pxPerColumn` image pixels. Since the column cap was removed (2026-09-01)
  // that is 1.0 to within the rounding of the column count and can no longer
  // exceed it — the multiplication below is kept because it is still the right
  // conversion, not because it currently rescales anything. Scale columns -> µm
  // via `umPerColumn`, and frames -> s via `secPerFrame`. All null when the
  // relevant calibration is absent (treat 0 as uncalibrated, consistently with
  // the >0 forwarding guard above).
  const pxPerColumn =
    typeof payload.px_per_column === 'number' && payload.px_per_column > 0
      ? payload.px_per_column
      : 1;
  const umPerColumn =
    pixelSizeUm != null && pixelSizeUm > 0 ? pixelSizeUm * pxPerColumn : null;
  const secPerFrame =
    frameIntervalMs != null && frameIntervalMs > 0
      ? frameIntervalMs / 1000
      : null;
  const toUms = (colPerFrame: number): number | null =>
    umPerColumn != null && secPerFrame != null
      ? (colPerFrame * umPerColumn) / secPerFrame
      : null;
  const toUmLength = (cols: number): number | null =>
    umPerColumn != null ? cols * umPerColumn : null;
  const toSeconds = (frames: number): number | null =>
    secPerFrame != null ? frames * secPerFrame : null;

  // Distinguish "velocity detection crashed in ML" (velocity_error set) from
  // "no particles found" (tracks: []). The ML field was previously dropped here,
  // making the two indistinguishable downstream.
  const velocityError =
    typeof payload.velocity_error === 'string' && payload.velocity_error
      ? payload.velocity_error
      : undefined;
  if (velocityError) {
    logger.error(
      `ML kymograph velocity detection failed: ${velocityError}`,
      undefined,
      'KymographService',
      { videoContainerId, trackId, polylineId }
    );
  }

  // Surface a contract violation: detection was requested but the ML service
  // returned no tracks[] array (vs. legitimately empty). Don't let it look
  // identical to "no particles found".
  if (detectVelocity && !Array.isArray(payload.tracks)) {
    logger.warn(
      'ML kymograph response missing tracks[] despite detectVelocity',
      'KymographService',
      { videoContainerId, trackId, polylineId }
    );
  }
  // The ML numbers kymograph ROWS, one per frame it was sent, in frame order.
  // The rows are the body's frames sorted, as the ML sorts them, rather than
  // `plan.selectedFrames`: on a duplicated frame row in track mode the
  // selection holds that frame twice but the body, built from the frame plan,
  // holds it once, and every later row would be shifted by one.
  const rowFrames = built.body.frames.map(f => f.frame).sort((a, b) => a - b);
  const isRow = (row: number): boolean =>
    Number.isInteger(row) && row >= 0 && row < rowFrames.length;
  let droppedPoints = 0;
  let droppedPhases = 0;

  // TIME. On the RECORDED clock (video/frameClock.ts: the file stored a time
  // per frame) a span of rows lasts the difference of its first and last
  // frame's recorded times, and a velocity the ML gives in columns per ROW is
  // turned into µm/s over that real span. On the nominal clock it is rows x
  // `frameIntervalMs`, exactly as before. Never a mixture within one video.
  // The phase SEGMENTATION stays in rows (its constants are row-based); only
  // the conversion to seconds changes.
  const clock = frameClock(plan.container);
  const recorded = clock.basis === 'recorded';
  const spanSeconds = (r0: number, r1: number): number | null => {
    if (!recorded) {
      return toSeconds(r1 - r0);
    }
    if (!isRow(r0) || !isRow(r1)) {
      return null;
    }
    const ms = clock.elapsedMs(rowFrames[r0], rowFrames[r1]);
    return ms === null ? null : ms / 1000;
  };
  /** µm/s of a velocity in columns per row held over rows r0..r1. */
  const spanUms = (
    colPerRow: number,
    r0: number,
    r1: number
  ): number | null => {
    if (!recorded) {
      return toUms(colPerRow);
    }
    const seconds = spanSeconds(r0, r1);
    return umPerColumn != null && seconds !== null && seconds > 0
      ? (colPerRow * (r1 - r0) * umPerColumn) / seconds
      : null;
  };
  /** Net µm/s of a track from its own first and last ML rows. */
  const trackUms = (
    net: number,
    points: ReadonlyArray<[number, number]> | undefined
  ): number | null => {
    if (!recorded) {
      return toUms(net);
    }
    if (!points || points.length < 2) {
      return null;
    }
    return spanUms(net, points[0][0], points[points.length - 1][0]);
  };
  /** Sum of the run phases' durations; the ML's `total_run_time_frames` is
   *  the same sum in rows. */
  const runSeconds = (
    totalRows: number,
    phases: readonly MlPhase[] | undefined
  ): number | null => {
    if (!recorded) {
      return toSeconds(totalRows);
    }
    if (!phases) {
      return null;
    }
    let total = 0;
    for (const ph of phases) {
      if (ph.direction === 0) {
        continue;
      }
      const seconds = spanSeconds(ph.t0, ph.t1);
      if (seconds === null) {
        return null;
      }
      total += seconds;
    }
    return total;
  };

  const mapPhase = (ph: MlPhase): KymographPhase => ({
    kind: ph.direction === 0 ? 'pause' : 'run',
    direction: ph.direction,
    startFrame: rowFrames[ph.t0],
    endFrame: rowFrames[ph.t1],
    // A phase spanning rows t0..t1 lasts from row t0's frame to row t1's: on
    // the recorded clock the difference of their recorded times (a skipped
    // frame or an acquisition pause inside the phase is counted at its real
    // length), on the nominal clock (t1 - t0) intervals, the convention
    // `total_run_time_frames` sums.
    durationS: spanSeconds(ph.t0, ph.t1),
    velocityPxPerFrame: ph.v_pxframe,
    velocityUmPerSec: spanUms(ph.v_pxframe, ph.t0, ph.t1),
    displacementUm: toUmLength(ph.displacement_px),
    intensitySignal: ph.intensity_signal ?? null,
    intensityBackground: ph.intensity_background ?? null,
    intensityMinusBackground: ph.intensity_minus_bg ?? null,
  });

  const tracks: KymographTrack[] | undefined = Array.isArray(payload.tracks)
    ? payload.tracks.map((tr, i) => ({
        // `??`, not `!== undefined`: a detected track arrives with both keys
        // null, and a null id would make every save of it a 422.
        id: tr.id ?? `a${i + 1}`,
        source: tr.source ?? 'auto',
        points: (tr.points ?? []).flatMap(([row, column]): KymoPoint[] => {
          if (!isRow(row)) {
            droppedPoints++;
            return [];
          }
          return [[rowFrames[row], column]];
        }),
        netVelocityPxPerFrame: tr.net_pxframe,
        netVelocityUmPerSec: trackUms(tr.net_pxframe, tr.points),
        snr: tr.snr,
        totalRunLengthUm: toUmLength(tr.total_run_displacement_px),
        totalRunTimeS: runSeconds(tr.total_run_time_frames, tr.phases),
        intensitySignal: tr.intensity_signal ?? null,
        intensityBackground: tr.intensity_background ?? null,
        intensityMinusBackground: tr.intensity_minus_bg ?? null,
        edge: tr.edge ?? 'none',
        // An ml container older than the field sends none: null, which
        // keeps the answer out of every cache (see `KymographTrack`).
        timeEdge: tr.time_edge ?? null,
        bright: tr.bright ?? false,
        // An older ml container has no `phases`; an empty list keeps the
        // exporter's segment sheet empty rather than throwing.
        phases: (tr.phases ?? []).flatMap((ph): KymographPhase[] => {
          if (!isRow(ph.t0) || !isRow(ph.t1)) {
            droppedPhases++;
            return [];
          }
          return [mapPhase(ph)];
        }),
      }))
    : undefined;
  if (droppedPoints > 0 || droppedPhases > 0) {
    logger.warn('Kymograph rows out of range', 'KymographService', {
      videoContainerId,
      trackId,
      droppedPoints,
      droppedPhases,
    });
  }

  // Map per-frame intensity profiles (present only when renderProfiles was set).
  // ML shape: [{ frame, png_base64 }]. Anything malformed degrades to undefined
  // rather than throwing — profiles are an optional add-on.
  const profiles: KymographProfile[] | undefined = Array.isArray(
    payload.profiles
  )
    ? payload.profiles
        .filter(p => typeof p?.png_base64 === 'string')
        .map(p => ({ frame: Number(p.frame), pngBase64: p.png_base64 }))
    : undefined;

  // `trackId` says which microtubule reached the ML, so a check can read it
  // from the logs. `velocityTracks` stays undefined (and so absent from the
  // record) for a render without detection: do not default it to 0, the
  // production ledger counts renders by `"velocityTracks": [1-9]`.
  logger.info('Kymograph generated', 'KymographService', {
    videoContainerId,
    trackId,
    polylineId: polylineId ?? null,
    tracked: trackedMode,
    frames: built.body.frames.length,
    velocityTracks: tracks?.length,
    profiles: profiles?.length,
  });

  return {
    pngBase64: payload.png_base64,
    // `?? null` rather than a bare read: `include_csv: false` makes the ML
    // service answer `csv_base64: null`, and that is the ONE case where a null
    // is legitimate here (see `KymographServiceInput.includeCsv`).
    csvBase64: payload.csv_base64 ?? null,
    frameCount: payload.frame_count,
    lengthPx: payload.length_px,
    tracked: trackedMode,
    sourceChannel,
    pixelSizeUm,
    frameIntervalMs,
    timeBasis: clock.basis,
    filteredDimTrackCount:
      typeof payload.filtered_dim_track_count === 'number'
        ? payload.filtered_dim_track_count
        : 0,
    unmeasuredTrackCount:
      typeof payload.unmeasured_track_count === 'number'
        ? payload.unmeasured_track_count
        : 0,
    filteredTrackCount:
      typeof payload.filtered_track_count === 'number'
        ? payload.filtered_track_count
        : 0,
    ...(tracks ? { tracks } : {}),
    ...(velocityError ? { velocityError } : {}),
    ...(typeof payload.overlay_png_base64 === 'string'
      ? { overlayPngBase64: payload.overlay_png_base64 }
      : {}),
    ...(profiles ? { profiles } : {}),
    trackId,
    rowFrames,
    kymobutlerWeights:
      typeof payload.kymobutler_weights === 'string'
        ? payload.kymobutler_weights
        : null,
    flatFieldProfile:
      typeof payload.flat_field_profile === 'string'
        ? payload.flat_field_profile
        : null,
    ...rawOf(payload),
    answerVersion: answerVersion(payload),
  };
}

/** The answer's version, noted as the ML's current one. */
function answerVersion(payload: MlKymographPayload): string | null {
  noteKymographAnswerVersion(payload.answer_version);
  return typeof payload.answer_version === 'string' && payload.answer_version
    ? payload.answer_version
    : null;
}

/** How a caller's ML kymograph call waits for the one ML permit
 *  (`kymographs/kymographMlGate.ts`). `signal` drops the call while it is
 *  still waiting, and only then: an aborted waiter rejects with
 *  `KymographRequestAbortedError` without reaching the ML. Interactive
 *  waiters go before preview ones (thumbnails), those before background
 *  ones, which the gate also holds while a section's shown thumbnails are
 *  pending. */
export interface KymographCallOptions {
  signal?: AbortSignal;
  priority?: KymographMlPriority;
}

export async function buildKymograph(
  input: KymographServiceInput,
  options?: KymographCallOptions
): Promise<KymographServiceResult> {
  const { videoContainerId, polylineId, frameIndex } = input;
  const plan = await planKymograph(input);

  // The response-cache lookup sits BETWEEN the plan and the body build,
  // because the plan needs only frame metadata (~8 ms) while building the body
  // parses the container's polygon JSON (~745 ms on a real 300-frame
  // container). Moving the lookup after it would give the modal's warm path
  // back the cost the cache exists to remove.
  //
  // A measure request is never cached: its trajectories are not in the key,
  // and the saved set it measures has its own version.
  let cacheKey: string | null = null;
  if (input.useCache && !input.trajectories) {
    const stamp = (f: KymographFrameMeta, index: number): FrameStamp => ({
      f: index,
      img: f.updatedAt.getTime(),
      seg: f.segmentationUpdatedAt?.getTime() ?? null,
    });
    const frameStamps = plan.selectedFrames.map(f => stamp(f, f.frameIndex));
    // The seed polyline decides tracked-vs-static and is the static line's
    // geometry, so its staleness token belongs in the key even when a
    // frameFilter leaves its own frame out of the render. A track-mode
    // request has no seed frame. These stamps are read in `planKymograph`,
    // BEFORE the geometry: a write in between can only make the cached
    // content newer than its key, never older.
    if (
      plan.seedMeta &&
      plan.frameFilterSet &&
      !plan.frameFilterSet.has(frameIndex)
    ) {
      frameStamps.unshift(stamp(plan.seedMeta, frameIndex));
    }
    cacheKey = kymographCacheKey(input, plan.container, frameStamps);

    const cached = await cacheService.get<KymographServiceResult>(cacheKey, {
      namespace: CACHE_NAMESPACE,
    });
    if (cached) {
      logger.info('Kymograph served from cache', 'KymographService', {
        videoContainerId,
        polylineId,
        frames: plan.selectedFrames.length,
      });
      return cached;
    }
  }

  const built = await buildMlBody(input, plan);
  // A track render with a selection may sample a polyline from a frame the
  // selection left out (a row falls back to the nearest frame that has the
  // track), and the key stamps only the selected frames, so it is never
  // written. A static line with a selection still is: its seed frame is
  // stamped, so that entry stops matching once the polyline becomes tracked.
  if (cacheKey && built.trackedMode && plan.frameFilterSet) {
    cacheKey = null;
  }
  // Only the HTTP call waits for the permit; the database work above does
  // not. The signal is not handed to axios: see the gate's docstring for why
  // an in-flight call keeps the permit until the ML answers.
  const post = (body: MlKymographBody): Promise<AxiosResponse> =>
    axios.post(`${config.SEGMENTATION_SERVICE_URL}/api/v1/kymograph`, body, {
      timeout: ML_KYMOGRAPH_TIMEOUT_MS,
    });
  let uncacheable = false;
  const res = await runOnKymographMl(
    options?.priority ?? 'interactive',
    options?.signal,
    async () => {
      try {
        return await post(built.body);
      } catch (error) {
        // An ML older than one of these fields refuses the whole request
        // (`extra='forbid'`): ask once more without them, in the same permit.
        // Without `include_raw` the answer has no raw samples, so it is
        // neither cached nor stored, and the editor shows the server's
        // picture.
        const retry = withoutRefusedFields(built.body, error);
        if (!retry) {
          throw error;
        }
        logRefusedFields(retry.dropped, { videoContainerId, trackId: built.trackId });
        uncacheable =
          retry.dropped.includes('row_times_ms') ||
          retry.dropped.includes('frame_shifts');
        return post(retry.body);
      }
    }
  );
  // Answered without the recorded clock's cut-off, or with the zero border
  // of shifted frames sampled: not what a current ML answers to the same
  // key, so it is not kept for one.
  if (uncacheable) {
    cacheKey = null;
  }
  const result = mapMlPayload(
    input,
    plan,
    built,
    res.data?.data ?? res.data ?? {}
  );

  if (cacheKey) {
    await cacheKymographResult(
      cacheKey,
      result,
      { videoContainerId, polylineId },
      input.includeRaw === true
    );
  }

  return result;
}

/** Request fields newer than some ML containers still running during a
 *  deploy; a body that carries one is asked again without it on a 422 that
 *  names it. */
const RETRIABLE_ML_FIELDS = ['include_raw', 'row_times_ms'] as const;

/** The per-frame field of the same kind: an ML older than it 422s
 *  `['body', 'frames', i, 'frame_shifts']`, and every frame loses it. */
const RETRIABLE_FRAME_FIELD = 'frame_shifts';

/** `body` without the optional fields the ML's 422 names, or null when it
 *  names none the body carries. */
function withoutRefusedFields(
  body: MlKymographBody,
  error: unknown
): { body: MlKymographBody; dropped: string[] } | null {
  const dropped: string[] = RETRIABLE_ML_FIELDS.filter(
    f => body[f] !== undefined && refusesField(error, f)
  );
  const dropShifts =
    Array.isArray(body.frames) &&
    body.frames.some(f => f[RETRIABLE_FRAME_FIELD] !== undefined) &&
    refusesField(error, RETRIABLE_FRAME_FIELD);
  if (dropShifts) {
    dropped.push(RETRIABLE_FRAME_FIELD);
  }
  if (dropped.length === 0) {
    return null;
  }
  const refused = new Set<string>(dropped);
  const out = Object.fromEntries(
    Object.entries(body).filter(([key]) => !refused.has(key))
  ) as MlKymographBody;
  if (dropShifts) {
    out.frames = body.frames.map(
      f =>
        Object.fromEntries(
          Object.entries(f).filter(([key]) => key !== RETRIABLE_FRAME_FIELD)
        ) as MlKymographBody['frames'][number]
    );
  }
  return { body: out, dropped };
}

function logRefusedFields(
  dropped: readonly string[],
  context: Record<string, unknown>
): void {
  logger.warn(
    `ML refused ${dropped.join(' and ')}: kymograph asked again without it`,
    'KymographService',
    {
      ...context,
      // The recorded clock withholds frame_interval_ms too, so this answer
      // has no 0.01 µm/s cut-off of detected trajectories.
      ...(dropped.includes('row_times_ms') ? { cutOff: 'off' } : {}),
      // An ML older than the border masking samples the zero border of
      // shifted frames as it always did; deploy the current ml.
      ...(dropped.includes('frame_shifts') ? { zeroBorder: 'sampled' } : {}),
    }
  );
}

/** Whether an ML error is the 422 that names this request field: FastAPI's
 *  validation detail, `[{ loc: ['body', ..., field], ... }]`
 *  (`validation_exception_handler` in `api/main.py`). */
function refusesField(error: unknown, field: string): boolean {
  if (!axios.isAxiosError(error) || error.response?.status !== 422) {
    return false;
  }
  const detail = (error.response.data as { detail?: unknown } | undefined)
    ?.detail;
  return (
    Array.isArray(detail) &&
    detail.some(
      d =>
        Array.isArray((d as { loc?: unknown })?.loc) &&
        (d as { loc: unknown[] }).loc.includes(field)
    )
  );
}

/** One item's outcome from `buildKymographBatch`: EXACTLY one of `result` and
 *  `error` is set.
 *
 *  Per item, because that is what the un-batched export had: one HTTP request
 *  per microtubule, each with its own try/catch, so a polyline the seed frame
 *  no longer carries cost that microtubule its kymograph and nothing else.
 *
 *  A discriminated union would state the invariant better, but this package
 *  compiles with `strict: false` (see backend/tsconfig.json) and TypeScript
 *  does not narrow one without `strictNullChecks` — `if (!outcome.ok)` leaves
 *  `outcome.error` a type error. Two optional fields is the shape that
 *  survives that; check `result` first. */
export interface KymographBatchOutcome {
  result?: KymographServiceResult;
  error?: Error;
}

/** Items per ML batch request. Mirrors `_BATCH_MAX_ITEMS` in
 *  `tracker_kymograph.py`; exceeding it is a 422. */
const ML_BATCH_MAX_ITEMS = 64;

/** Summed kymograph pixels (frames x columns) per ML batch request. Mirrors
 *  `_BATCH_MAX_OUTPUT_PIXELS` in `tracker_kymograph.py`, where the arithmetic
 *  behind the number lives; exceeding it is a 413.
 *
 *  It has to be honoured HERE and not by the exporter, because only this layer
 *  knows an item's column count: it is the seed polyline's arc length, and
 *  `buildMlBody` is what resolves the polyline. */
export const ML_BATCH_MAX_OUTPUT_PIXELS = 3_840_000;

/** Kymograph pixels one body renders: frames x columns.
 *
 *  Columns are `seedColumnsFromRc` of the SEED (lowest-numbered) frame's
 *  polyline, which is the ML service's own rule. This only SIZES a batch: the
 *  ML bound is what refuses one. */
export function mlBodyOutputPixels(body: MlKymographBody): number {
  if (body.frames.length === 0) {
    return 0;
  }
  let seed = body.frames[0];
  for (const f of body.frames) {
    if (f.frame < seed.frame) {
      seed = f;
    }
  }
  const cols = seedColumnsFromRc(seed.polyline_rc);
  return cols == null ? 0 : body.frames.length * cols;
}

/**
 * Build MANY kymographs in ONE ML call, so each frame is decoded once for all
 * of them instead of once per (microtubule x channel).
 *
 * The bodies are the SAME bodies `buildKymograph` posts — this only changes
 * how many travel per request, and therefore the ML service's loop order
 * (frame-major instead of polyline-major). Measured 2026-09-01 on container
 * 4972cad8, 60 microtubules x 300 frames of one channel: 60 requests /
 * 18 000 frame decodes / 186.2 s became 1 request / 300 decodes / 13.2 s.
 *
 * "ONE ML call" is the intent, not a guarantee. A batch whose combined output
 * would exceed `ML_BATCH_MAX_OUTPUT_PIXELS` is split into as few requests as
 * fit, because the ML service refuses an oversized one (413) and because the
 * response is what that budget protects. Splitting costs the channel's frames
 * one extra decode pass per extra request — nothing else changes, and the
 * per-item results are identical either way. On real data only 2 of the 60
 * microtubule containers in production split at all (into 3 and 2 requests);
 * the largest batch the export builds today, 3 596 700 px, still travels whole.
 *
 * Requires the ML service to have been deployed FIRST: `/api/v1/kymograph/batch`
 * does not exist on an older ml container, and a 404 here would cost the export
 * its whole kymograph stage.
 *
 * Deliberately NOT wired to the Redis response cache. Same reason
 * `KymographServiceInput.useCache` is opt-in: the export renders every polyline
 * exactly once and would fill a `noeviction` Redis with entries nothing reads.
 * A caller that wants caching should use `buildKymograph` per item.
 */
export async function buildKymographBatch(
  inputs: KymographServiceInput[],
  options?: KymographCallOptions
): Promise<KymographBatchOutcome[]> {
  const outcomes: KymographBatchOutcome[] = new Array(inputs.length);
  // Index into `inputs` for each item we actually send, so a body that failed
  // to build does not shift the mapping of the response back onto its input.
  const sent: Array<{
    index: number;
    plan: KymographPlan;
    built: BuiltMlBody;
    body: MlKymographBody;
  }> = [];

  for (let i = 0; i < inputs.length; i++) {
    try {
      const plan = await planKymograph(inputs[i]);
      const built = await buildMlBody(inputs[i], plan);
      sent.push({ index: i, plan, built, body: built.body });
    } catch (err) {
      outcomes[i] = { error: err as Error };
    }
  }

  if (sent.length === 0) {
    return outcomes;
  }

  // Greedy pack into requests that fit both ML bounds. An item bigger than the
  // whole budget travels alone rather than being refused: the un-batched
  // `/kymograph` renders any single kymograph regardless of size, and the ML
  // service exempts a one-item batch for exactly that reason.
  const chunks: Array<typeof sent> = [];
  let chunk: typeof sent = [];
  let chunkPixels = 0;
  for (const item of sent) {
    const pixels = mlBodyOutputPixels(item.body);
    if (
      chunk.length > 0 &&
      (chunk.length >= ML_BATCH_MAX_ITEMS ||
        chunkPixels + pixels > ML_BATCH_MAX_OUTPUT_PIXELS)
    ) {
      chunks.push(chunk);
      chunk = [];
      chunkPixels = 0;
    }
    chunk.push(item);
    chunkPixels += pixels;
  }
  if (chunk.length > 0) {
    chunks.push(chunk);
  }
  if (chunks.length > 1) {
    logger.debug(
      `Kymograph batch of ${sent.length} item(s) split into ${chunks.length} ` +
        `ML request(s) by the output-size budget`,
      'KymographService'
    );
  }

  for (const group of chunks) {
    try {
      // Each request waits for the permit on its own, as background work by
      // default, so an editor request waits for at most one of them. Once
      // the signal has aborted, every request still to come is dropped
      // without reaching the ML; one already answered keeps its results.
      const postBatch = (
        items: MlKymographBody[]
      ): Promise<AxiosResponse> =>
        axios.post(
          `${config.SEGMENTATION_SERVICE_URL}/api/v1/kymograph/batch`,
          { items },
          { timeout: ML_KYMOGRAPH_TIMEOUT_MS }
        );
      const res = await runOnKymographMl(
        options?.priority ?? 'background',
        options?.signal,
        async () => {
          const items = group.map(s => s.body);
          try {
            return await postBatch(items);
          } catch (error) {
            // As in `buildKymograph`: an older ML refuses a newer field of
            // any item; every item is asked again without what it names.
            const retried = items.map(b => withoutRefusedFields(b, error));
            if (retried.every(r => r === null)) {
              throw error;
            }
            const dropped = [
              ...new Set(retried.flatMap(r => r?.dropped ?? [])),
            ];
            logRefusedFields(dropped, { items: items.length });
            return postBatch(retried.map((r, k) => r?.body ?? items[k]));
          }
        }
      );
      const payload = res.data?.data ?? res.data ?? {};
      const results = Array.isArray(payload.results) ? payload.results : [];
      if (results.length !== group.length) {
        // The contract is one result per item, in order. Anything else and we
        // cannot say which kymograph is which — fail every item of this request
        // rather than write one microtubule's velocities under another's name.
        throw new Error(
          `ML kymograph batch returned ${results.length} result(s) for ` +
            `${group.length} item(s)`
        );
      }

      for (let k = 0; k < group.length; k++) {
        const { index, plan, built } = group[k];
        const entry = results[k] as {
          kymograph?: MlKymographPayload;
          error?: string;
        };
        if (!entry?.kymograph) {
          outcomes[index] = {
            error: new Error(
              entry?.error ?? 'ML kymograph batch returned no item'
            ),
          };
          continue;
        }
        outcomes[index] = {
          result: mapMlPayload(inputs[index], plan, built, entry.kymograph),
        };
      }
    } catch (err) {
      // One failed request costs its own items and no others. Before the split
      // existed a failure here threw and the caller failed the whole batch;
      // discarding requests that already succeeded would be strictly worse, and
      // the caller reports a missing `result` per microtubule either way.
      for (const { index } of group) {
        outcomes[index] = { error: err as Error };
      }
    }
  }

  return outcomes;
}
