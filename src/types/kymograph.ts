// Mirror of backend/src/types/kymograph.ts. The `export const` blocks are compared by scripts/verify-shared-types.cjs.
export const KYMO_TRAJECTORY_SOURCES = ['auto', 'edited', 'manual'] as const;
export const KYMO_SET_STATUSES = ['ok', 'needs_review', 'orphaned'] as const;
export const KYMO_RENDER_MODES = ['image', 'auto', 'saved', 'measure'] as const;
export const KYMO_LIMITS = {
  maxTrajectoriesPerSet: 500,
  maxPointsPerTrajectory: 10000,
  idPattern: '^[A-Za-z0-9_-]{1,64}$',
} as const;
export const KYMO_ERROR_CODES = {
  setVersionConflict: 'KYMOGRAPH_SET_VERSION_CONFLICT',
  setExists: 'KYMOGRAPH_SET_EXISTS',
  setNotOrphaned: 'KYMOGRAPH_SET_NOT_ORPHANED',
  setOrphaned: 'KYMOGRAPH_SET_ORPHANED',
  trackNotFound: 'KYMOGRAPH_TRACK_NOT_FOUND',
  trajectoryInvalid: 'KYMOGRAPH_TRAJECTORY_INVALID',
  channelCoverage: 'KYMOGRAPH_CHANNEL_COVERAGE',
} as const;
/** Socket event names used by backend/src/types/websocket.ts and src/services/webSocketManager.ts. */
export const KYMO_SOCKET_EVENTS = {
  previewsUpdated: 'kymographPreviewsUpdated',
} as const;

export type KymoTrajectorySource = (typeof KYMO_TRAJECTORY_SOURCES)[number];
export type KymoSetStatus = (typeof KYMO_SET_STATUSES)[number];
export type KymoRenderMode = (typeof KYMO_RENDER_MODES)[number];
export type KymoErrorCode =
  (typeof KYMO_ERROR_CODES)[keyof typeof KYMO_ERROR_CODES];

/** [absolute Image.frameIndex (NEVER a row index), sub-pixel kymograph column in [0, nColumns-1]]. */
export type KymoPoint = [frameIndex: number, column: number];

export interface KymoTrajectory {
  /** Matches KYMO_LIMITS.idPattern; unique within a set. Node assigns `a<n>` (1-based) to detected
   *  trajectories; the FE mints `m_<8 hex>` (drawn) and `s_<8 hex>` (split-off piece); an edit and
   *  the first part of a split keep the id; a merge keeps the first trajectory's id.
   *  An `a<n>` id is PER RESPONSE: it names the n-th detection (ML |net| order) of THAT render and is
   *  not stable across renders with other settings. Never join metrics by an `a<n>` id across
   *  responses rendered with a different lineWidth/lineReduce (the editor's rule: `isAsLoaded` in
   *  src/pages/kymograph/hooks/useKymographRender.ts). */
  id: string;
  source: KymoTrajectorySource;
  /** >= 2 points, frameIndex strictly increasing. On WRITE (PUT, render 'measure') every frameIndex is
   *  a row of the kymograph. A STORED set may still hold points on frames deleted since it was saved:
   *  render 'saved' returns them verbatim, the ML body drops them (`suppliedTracksFor` in
   *  backend/src/services/kymographService.ts), and the editor drops them on load
   *  (src/pages/kymograph/KymographEditor.tsx). */
  points: KymoPoint[];
}

/** Provenance of the auto part of a set: the `detection` column of the storage table (7.3) in
 *  docs/superpowers/specs/2026-11-30-kymograph-editor-design.md. */
export interface KymoDetectionProvenance {
  kymobutlerWeights: string | null;
  intensityWidth: number;
  minIntensityMinusBg: number;
}

/** Which end(s) of the kymograph's POSITION axis (its first or last column) a trajectory reaches. */
export type KymoEdgeFlag = 'left' | 'right' | 'both' | 'none';

/** Which end(s) of the kymograph's TIME axis a trajectory reaches: its first row and/or its last row,
 *  i.e. the first or last frame of the MT's frame plan (`trackFramePlan.ts`), which is not frame 0 of
 *  the video once a frame is deleted. Its start or end is then cut by the recording window
 *  (censored), not observed. `time_edge` of the ML (`time_edge_touch` in kymograph_velocity.py). */
export type KymoTimeEdgeFlag = 'first' | 'last' | 'both' | 'none';

export interface KymoPhase {
  kind: 'run' | 'pause';
  direction: number;
  /** Real Image.frameIndex values (mapped by Node from ML rows). */
  startFrame: number;
  endFrame: number;
  /** From row t0's frame to row t1's: the difference of their recorded times when the video has a
   *  per-frame clock, else (t1row - t0row) * frameInterval (`KymoRenderResponse.timeBasis`). */
  durationS: number | null;
  velocityPxPerFrame: number;
  velocityUmPerSec: number | null;
  displacementUm: number | null;
  intensitySignal: number | null;
  intensityBackground: number | null;
  intensityMinusBackground: number | null;
}

export interface KymoTrajectoryMetrics {
  netVelocityPxPerFrame: number;
  netVelocityUmPerSec: number | null;
  snr: number;
  totalRunLengthUm: number | null;
  totalRunTimeS: number | null;
  intensitySignal: number | null;
  intensityBackground: number | null;
  intensityMinusBackground: number | null;
  edge: KymoEdgeFlag;
  /** Absent from a backend from before the time axis (2026-12-18): not
   *  known, which is not 'none'. */
  timeEdge?: KymoTimeEdgeFlag;
  bright: boolean;
  phases: KymoPhase[];
}

export interface KymoMeasuredTrajectory extends KymoTrajectory {
  /** null when the trajectory could not be measured (fewer than 2 of its points map to a current row). */
  metrics: KymoTrajectoryMetrics | null;
}

export interface KymoSetDto {
  id: string;
  containerId: string;
  trackId: string;
  channel: string;
  status: KymoSetStatus;
  /** Sorted ascending, unique; null when status is 'ok'. May be [] for a contested re-attachment. */
  changedFrames: number[] | null;
  version: number;
  trajectories: KymoTrajectory[];
  detection: KymoDetectionProvenance | null;
  /** fingerprint.nColumns: the column space the stored points are in. */
  nColumns: number;
  /** fingerprint.seedFrameIndex: first present frame of the MT at baseline (orphan display). */
  seedFrameIndex: number;
  updatedAt: string; // ISO 8601
  updatedById: string;
}

export interface KymoChannelDto {
  name: string;
  displayName?: string;
  type: 'irm' | 'fluorescent';
  displayColor?: string;
  isSegmentationSource: boolean;
}

export interface KymoSetCounts {
  /** non-orphan sets (status ok or needs_review) */
  saved: number;
  needsReview: number;
  orphaned: number;
}

export interface KymoVideoSummary {
  containerId: string;
  name: string;
  /** number of frame rows (children with a frameIndex) */
  frameCount: number;
  channels: KymoChannelDto[];
  /** true iff some frame stores a polygon with a non-empty trackId (cheap over-approximation; see
   *  `listProjectVideos` in backend/src/services/kymographs/kymographCatalog.ts). */
  hasTracks: boolean;
  /** exact count from the cached track index; null until GET .../tracks has built it; 0 = indexed,
   *  no trackable MT (the export dialog treats such a video as untracked:
   *  src/pages/export/utils/kymographGating.ts). */
  trackCount: number | null;
  /** keyed by channel name; channels without any set are absent. Reflects the last reconcile. */
  sets: Record<string, KymoSetCounts>;
}

export interface KymoFrameRef {
  frameIndex: number;
  imageId: string;
}

export interface KymoPreviewRef {
  url: string;
  ready: boolean;
}

export interface KymoTrackSummary {
  trackId: string;
  /** polyline `name` (first non-empty in ascending frame order) else `T<ordinal>` */
  label: string;
  /** 1-based position in index order */
  ordinal: number;
  firstFrameIndex: number;
  lastFrameIndex: number;
  /** number of frames where the MT has its own polyline */
  framesPresent: number;
  nColumns: number;
  /** keyed by channel; only channels that have a non-orphan set */
  sets: Record<string, KymoSetDto>;
  /** keyed by channel; every channel of the container */
  previews: Record<string, KymoPreviewRef>;
}

export interface KymoTracksResponse {
  containerId: string;
  projectId: string;
  videoName: string;
  /** every frame row, ascending frameIndex; kymograph row i <-> frames[i] */
  frames: KymoFrameRef[];
  channels: KymoChannelDto[];
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  tracks: KymoTrackSummary[];
  /** orphaned sets of this container (all channels), plus any non-orphan set whose trackId is not
   *  current (the video is still being segmented or tracked; see `getContainerTracks` in
   *  backend/src/services/kymographs/kymographCatalog.ts). Attaching one of the latter answers
   *  422 KYMOGRAPH_SET_NOT_ORPHANED until a later read really orphans it. */
  orphans: KymoSetDto[];
}

export interface KymoRenderRequest {
  channel: string;
  mode: KymoRenderMode;
  channelColor?: string; // '#RRGGBB'; omitted -> viridis
  lineWidth?: number; // int 1..51, default 1
  lineReduce?: 'mean' | 'max'; // default 'mean'
  intensityWidth?: number; // int 1..50, default 5
  /** >= 0, default 0 = off. Applies ONLY to detection (mode 'auto', or 'saved' without a set). */
  minIntensityMinusBg?: number;
  /** Required iff mode === 'measure'; rejected (400) otherwise. */
  trajectories?: KymoTrajectory[];
  /** default true; false -> pngBase64 null (the ML still renders; only the payload is dropped) */
  includeImage?: boolean;
  /** default false; true -> csvBase64 (intensity matrix) */
  includeCsv?: boolean;
}

export interface KymoRenderResponse {
  containerId: string;
  /** null only when the polyline is untracked. A transient render of a polyline that has become
   *  tracked meanwhile carries its trackId, and the page redirects to `?track=`
   *  (src/pages/kymograph/KymographEditor.tsx). */
  trackId: string | null;
  channel: string;
  mode: KymoRenderMode;
  pngBase64: string | null;
  csvBase64: string | null;
  /** The sampled matrix as a base64 16-bit single-channel grayscale PNG: row r = frames[r], column c =
   *  sample c along the MT (a mean across lineWidth, or a max). Its levels span rawRange:
   *  q = rint((sample - min) / (max - min) * 65535), so a level is min + q * (max - min) / 65535 in
   *  the native units of the source frames, and every level is 0 when max - min <= 1e-9. Filled iff
   *  mode === 'image' and includeImage !== false; the editor draws the kymograph from it with its own
   *  window and colour, after turning the levels back into counts (levelsToCounts). `pngBase64` stays the server-coloured image, which exports and thumbnails
   *  use. */
  rawPngBase64: string | null;
  /** [min, max] of the matrix: the range pngBase64 was normalised with and the raw levels span;
   *  null iff rawPngBase64 is null. */
  rawRange: [number, number] | null;
  nColumns: number;
  /** frames[row] = Image.frameIndex of kymograph row `row` */
  frames: number[];
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** The clock every second and µm/s of this answer is on: 'recorded' = the per-frame times the
   *  microscope stored, 'nominal' = frame steps x frameIntervalMs, null = neither is known
   *  (backend/src/services/video/frameClock.ts). Absent from a backend from before the field. */
  timeBasis?: 'recorded' | 'nominal' | null;
  trajectoriesOrigin: 'none' | 'auto' | 'saved' | 'supplied';
  /** the reconciled set for (trackId, channel); populated in mode 'saved' only, else null */
  set: KymoSetDto | null;
  /** []: mode image. Detected points for 'auto'; the STORED / SUPPLIED anchors for 'saved'/'measure'. */
  trajectories: KymoMeasuredTrajectory[];
  filteredTrackCount: number;
  filteredDimTrackCount: number;
  unmeasuredTrackCount: number;
  velocityError: string | null;
  /** non-null iff trajectoriesOrigin === 'auto' */
  detection: KymoDetectionProvenance | null;
  /** trackGeometryHash(index, trackId) (backend/src/services/kymographs/trackIndex.ts, 40 hex) of the
   *  track index read BEFORE the kymograph was built; null only for a transient render. The editor
   *  sends it back as KymoSaveSetRequest.expectedGeometryHash. */
  geometryHash: string | null;
  /** What the frames the trajectories' intensities were read from had been corrected for uneven
   *  illumination with, at upload (`<reference file>:<reference channel>:<id>` of the
   *  fluorescent-solution reference), or null when they were not. */
  flatFieldProfile: string | null;
}

export interface KymoSaveSetRequest {
  trajectories: KymoTrajectory[];
  /** null = create (409 if a set exists) */
  expectedVersion: number | null;
  /** REQUIRED key: the `id` of the set read together with `expectedVersion` (null iff that is null).
   *  The version alone does not tell sets apart: one deleted and made again on the same (video,
   *  microtubule, channel) starts at version 1 again, and a stale write at that version would land
   *  on the new set. A set that is not this one answers 409 KYMOGRAPH_SET_VERSION_CONFLICT with it. */
  expectedSetId: string | null;
  detection: KymoDetectionProvenance | null;
  /** REQUIRED key: the `geometryHash` of the render the edits were made on (null or 40 lowercase hex).
   *  A mismatch with the current trackGeometryHash, null included, answers 409
   *  KYMOGRAPH_SET_VERSION_CONFLICT with `geometryChanged: true` and writes nothing, on a create and on
   *  an update alike: the version alone misses a second change on frames a review already lists
   *  (`requireRenderedGeometry` in backend/src/services/kymographs/trajectorySetStore.ts). */
  expectedGeometryHash: string | null;
}

/** Body of POST .../sets/:channel/accept. */
export interface KymoAcceptSetRequest {
  expectedVersion: number;
  /** REQUIRED, as KymoSaveSetRequest.expectedSetId: the set the user reviewed. The DELETE of a set by
   *  (track, channel) takes it as `?expectedSetId=`. */
  expectedSetId: string;
  /** REQUIRED key, as KymoSaveSetRequest.expectedGeometryHash: Accept confirms only the geometry the
   *  user looked at. */
  expectedGeometryHash: string | null;
}

export interface KymoConflictDetails {
  /** null with `set` null: there is no set, or the refusal is the geometry check. */
  currentVersion: number | null;
  /** The set as it is now; for KYMOGRAPH_SET_ORPHANED, the orphan that holds the key. */
  set: KymoSetDto | null;
  /** true: the microtubule's geometry is no longer the one of the caller's render (`currentVersion`
   *  and `set` are null then); reload it. */
  geometryChanged: boolean;
}

export type KymoTrajectoryInvalidReason =
  | 'not_an_array'
  | 'too_many_trajectories'
  | 'bad_id'
  | 'duplicate_id'
  | 'bad_source'
  | 'too_few_points'
  | 'too_many_points'
  | 'bad_point'
  | 'frame_not_in_video'
  | 'frames_not_increasing'
  | 'column_out_of_range';

export interface KymoTrajectoryInvalidDetails {
  trajectoryId: string | null;
  reason: KymoTrajectoryInvalidReason;
}

export interface KymoPreviewRequestResult {
  queued: boolean;
  /** tracks whose current preview file is missing for that channel */
  missing: number;
}

/** Payload of the `KYMO_SOCKET_EVENTS.previewsUpdated` ('kymographPreviewsUpdated') socket event. */
export interface KymographPreviewsUpdatedData {
  projectId: string;
  containerId: string;
  channel: string;
  previews: Array<{ trackId: string; previewUrl: string }>;
}
