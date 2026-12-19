/**
 * Cross-frame microtubule tracker.
 *
 * Listens for "batch completed" events on the segmentation queue: when
 * every frame of a video container with the ``microtubule`` model
 * reaches status ``segmented``, this service:
 *
 *   0. Runs the microtubule temporal vote on the frames the queue has just
 *      segmented (temporalVote.ts), which may replace their geometry.
 *   1. Reads every per-frame Segmentation row's polyline geometry.
 *   2. POSTs the bundle to the ML service's /track endpoint.
 *   3. Receives an assignments map (polylineId → trackId).
 *   4. Patches each Segmentation's polygon JSON to inject ``trackId``.
 *
 * What a container still owes is kept in the database (trackingDebt.ts): the
 * queue and the editor's re-segment record it before they trigger a pass, a
 * pass marks it running and deletes it once it converged, and every minute
 * the backend starts a pass for each container that still owes one and has
 * none here (`resumeOwedTracking`): after a restart, or when no trigger came.
 * An export waits on it (export/trackingWait.ts).
 *
 * A failed pass is logged and recorded as 'failed' in the debt, which the
 * project page shows and an export reports (its video is exported without
 * track ids); the kymograph then falls back to the static-line path.
 *
 * MEDUSA (`filopodia` projects) shares the trigger, the in-flight slot, the
 * re-run logic and the compare-and-set write-back, and differs only in the ML
 * call: its closed filopodium polygons (filopodiaPolygons.ts) go to
 * `/api/v1/filopodia/track`, which answers per frame. The branch is on the
 * container's project type, read with the frames.
 */

import { previewService } from '../previews/previewService';
import { kymographStoreService } from '../kymographs/kymographStoreService';
import axios from 'axios';
import { prisma } from '../../db/prismaClient';
import { config } from '../../utils/config';
import { logger } from '../../utils/logger';
import { runTemporalVote } from './temporalVote';
import {
  beginTrackingPass,
  dropTrackingDebt,
  readUnsettledTracking,
  setTrackingState,
  settleTracking,
} from './trackingDebt';
import { isWriteConflict, nextVersion } from '../segmentationVersion';
import {
  FILOPODIA_PROJECT_TYPE,
  selectFilopodia,
  type StoredFilopodiaPolygon,
} from './filopodiaPolygons';

interface PolygonRecord {
  id: string;
  points?: Array<{ x: number; y: number }>;
  geometry?: string;
  instanceId?: string;
  trackId?: string;
  /** Legacy: written by the microtubule v7 model, never by v5H. Declared so
   *  the type still describes rows already in the database; nothing reads it. */
  _embedding?: string;
  [k: string]: unknown;
}

interface SegmentationRecord {
  id: string;
  imageId: string;
  polygons: string;
  /** What the write-back compares against: the pass only writes a frame that
   *  is still exactly as it read it. */
  updatedAt?: Date;
}

/** Convert one frame's polygons JSON into the shape the ML tracker expects.
 *  Parse failures are logged at error level — the read path already
 *  validated this JSON when storing, so a failure here indicates real
 *  corruption (truncated row, encoding flip). Returns empty polylines so
 *  the tracker still processes other frames. */
function asTrackerPolylines(
  frameIndex: number,
  segmentation: SegmentationRecord
) {
  let polygons: PolygonRecord[];
  try {
    polygons = JSON.parse(segmentation.polygons) as PolygonRecord[];
  } catch (err) {
    logger.error(
      `Polygons JSON malformed for segmentation ${segmentation.id}; tracker will skip this frame`,
      err as Error,
      'TrackerService',
      {
        segmentationId: segmentation.id,
        frameIndex,
        polygonsLength: segmentation.polygons?.length,
      }
    );
    return { frame: frameIndex, polylines: [] };
  }
  const polylines = polygons
    .filter(p => p.geometry === 'polyline' && Array.isArray(p.points))
    .map(p => ({
      // Segmentation polygon ids ("polyline_1", "polyline_2", …) restart per
      // frame, so they COLLIDE across frames. The tracker keys its
      // assignments by this id and the write-back looks trackIds up by it —
      // a raw id would make every frame's "polyline_1" share one trackId
      // (ordinal tracking, the geometric match discarded). Scope it by
      // frameIndex so each frame's polyline is globally unique; the
      // write-back rebuilds the same `${frameIndex}::${id}` key.
      id: `${frameIndex}::${p.id}`,
      // points are stored as {x: col, y: row}; tracker uses (row, col).
      points_rc: (p.points as Array<{ x: number; y: number }>).map(
        pt => [pt.y, pt.x] as [number, number]
      ),
      // No `embedding`: the microtubule v5H model emits no embedding field,
      // and the tracker matches on geometry. Rows written by v7 still carry a
      // several-KB `_embedding` each; deliberately NOT forwarding it keeps
      // tens of MB per video off the wire for a payload nothing reads.
    }));
  return { frame: frameIndex, polylines };
}

/** Returns true once every frame of the container has reached a FINAL
 *  segmentation status: `'segmented'` (succeeded), `'no_segmentation'`
 *  (model returned empty), or `'failed'`. Frames in pending states
 *  (`'queued'`, `'processing'`) still need to resolve before tracking
 *  can produce a stable cross-frame identity.
 *
 *  Previously the gate required strict `'segmented'`, which meant a
 *  single failed/empty frame indefinitely blocked the tracker on the
 *  other 600 frames — and the cross-frame color went random because
 *  `instanceId` (the only fallback) re-randomises per inference. The
 *  tracker itself already skips empty frames via the
 *  `polylines.length === 0` early-return downstream, so admitting
 *  no_segmentation / failed states here is safe. */
const FINAL_SEGMENTATION_STATUSES = new Set([
  'segmented',
  'no_segmentation',
  'failed',
]);
type BatchState = 'complete' | 'pending' | 'no-frames';

async function batchState(containerId: string): Promise<BatchState> {
  const frames = await prisma.image.findMany({
    where: { parentVideoId: containerId },
    select: { segmentationStatus: true },
  });
  if (frames.length === 0) {
    return 'no-frames';
  }
  return frames.every(
    f =>
      f.segmentationStatus != null &&
      FINAL_SEGMENTATION_STATUSES.has(f.segmentationStatus)
  )
    ? 'complete'
    : 'pending';
}

/**
 * In-flight guard against the race that round 2 found: each `'segmented'`
 * webhook for a frame in the same container fires
 * scheduleTrackingForContainer; with a 200-frame video, the last few
 * `'segmented'` events all observe batchState()=='complete' concurrently
 * and overlap. Two concurrent runTrackingForContainer passes write
 * different trackIds to the same Segmentation rows ("last writer wins"
 * looks like flapping trackIds to the editor). A module-scope Set keeps
 * each containerId to a single in-flight pass; later triggers are
 * dropped silently because the work is already underway.
 */
const _inFlightTrackers = new Set<string>();

/** Containers whose pass skipped a frame that changed under it (a user save
 *  during the ~95 s ML call). They are tracked once more after the slot is
 *  released, so the skipped frame gets trackIds consistent with the rest. */
const _rerunRequested = new Set<string>();

/** Consecutive re-runs per container. Bounded because a re-run converges only
 *  if the frames hold still for one pass; something that kept rewriting a frame
 *  during every pass would otherwise keep the ML busy for ever. Reset by any
 *  pass that skips nothing. */
const _consecutiveReruns = new Map<string, number>();
export const MAX_CONSECUTIVE_TRACKER_RERUNS = 3;

/** Back-off before retrying a recovery pass whose ML call FAILED. A skip is
 *  retried at once (the frames simply moved); a failure usually means the ML
 *  service is restarting or saturated, and an immediate retry would burn the
 *  whole cap in under a second. */
export const TRACKER_RECOVERY_RETRY_DELAY_MS = 30_000;

/** Re-runs that wait for the back-off (see above). */
const _rerunDelayed = new Set<string>();

/** Containers whose trigger the in-flight guard turned away. A pass that
 *  stopped at the batch gate may have read the frames before that trigger's
 *  frame was final, and the frame may have been the last one: such a pass
 *  looks again once it has released the slot, or nothing would ever track the
 *  video. A pass that ran does not need to: the dropped frame moved its
 *  tracking debt, so the debt's compare-and-set asks for the next pass. */
const _droppedWhileInFlight = new Set<string>();

/** A tracking-debt write that fails must not fail the pass or the segmenting
 *  that triggered it: logged, and `fallback` stands in for its answer. */
async function safeDebt<T>(
  containerId: string,
  op: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await op();
  } catch (err) {
    logger.error(
      `Tracker: tracking debt of ${containerId} not updated`,
      err as Error,
      'TrackerService',
      { containerId }
    );
    return fallback;
  }
}

/** How often a re-run the batch gate turned away looks again (every
 *  `TRACKER_RECOVERY_RETRY_DELAY_MS`) before it gives up: an hour. */
export const MAX_TRACKER_BATCH_WAITS = 120;
const _batchWaits = new Map<string, number>();

/** The pending retry timer per container: a re-run that waits for the back-off
 *  or for the batch. It is already counted in `_consecutiveReruns`. Any pass
 *  that runs to the end settles it: a converging one needs no retry (it would
 *  only re-mint every trackId of a settled video), an unconverged one takes
 *  over its place. */
const _rerunTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Returns whether a retry was pending. */
function cancelPendingRerun(containerId: string): boolean {
  const timer = _rerunTimers.get(containerId);
  if (timer === undefined) {
    return false;
  }
  clearTimeout(timer);
  _rerunTimers.delete(containerId);
  return true;
}

function armPendingRerun(containerId: string): void {
  cancelPendingRerun(containerId);
  const timer = setTimeout(() => {
    // A pass is running (they take longer than the back-off): the in-flight
    // guard would turn this one away. Stay pending; that pass settles it.
    if (_inFlightTrackers.has(containerId)) {
      armPendingRerun(containerId);
      return;
    }
    _rerunTimers.delete(containerId);
    scheduleTrackingForContainer(containerId, true);
  }, TRACKER_RECOVERY_RETRY_DELAY_MS);
  timer.unref?.();
  _rerunTimers.set(containerId, timer);
}

/** The batch gate turned a pass away. For an ordinary trigger that is the end:
 *  the frames still pending trigger again when they are segmented. A RE-RUN has
 *  no such promise — a frame that ends with no polygons, fails, or is taken off
 *  the queue triggers nothing, and the video would keep the mixed trackIds the
 *  re-run was to repair — so it waits for the batch itself. */
function waitForBatch(
  containerId: string,
  state: BatchState,
  isCheck: boolean
): void {
  if (!_consecutiveReruns.has(containerId)) {
    return;
  }
  // Every frame the queue segments triggers tracking and is turned away while
  // others are queued. Only the check itself counts towards the hour, and none
  // of those may push the next one back.
  if (!isCheck && state === 'pending' && _rerunTimers.has(containerId)) {
    return;
  }
  const waits = (_batchWaits.get(containerId) ?? 0) + (isCheck ? 1 : 0);
  if (state === 'no-frames' || waits > MAX_TRACKER_BATCH_WAITS) {
    if (state !== 'no-frames') {
      logger.warn(
        `Tracker: ${containerId} still had frames queued after ${MAX_TRACKER_BATCH_WAITS} checks; its frames keep mixed trackIds until the next tracking trigger`,
        'TrackerService'
      );
      // An export waiting for it must not wait for a trigger that may never
      // come.
      void safeDebt(
        containerId,
        () => setTrackingState(containerId, 'failed'),
        undefined
      );
    }
    cancelPendingRerun(containerId);
    _batchWaits.delete(containerId);
    _consecutiveReruns.delete(containerId);
    return;
  }
  _batchWaits.set(containerId, waits);
  armPendingRerun(containerId);
}

export async function runTrackingForContainer(
  containerId: string,
  /** The pending re-run looking again, as opposed to a trigger. */
  isCheck = false
): Promise<void> {
  // Claim the in-flight slot **synchronously** before any await.
  // Round-3 review caught: doing `has()` then `await ...` then `add()`
  // creates a check-then-act race in Node's single-threaded async model
  // — two near-simultaneous triggers both see `has() === false`, both
  // await batchState (which yields the microtask), both reach add,
  // and both proceed. Set.add is idempotent for membership but the two
  // coroutines have already passed the gate. Claiming the slot before
  // the first await closes the window: the second caller observes the
  // slot already taken and bails immediately.
  if (_inFlightTrackers.has(containerId)) {
    _droppedWhileInFlight.add(containerId);
    logger.debug(
      `Tracker: container ${containerId} already in flight, skipping duplicate trigger`,
      'TrackerService'
    );
    return;
  }
  _inFlightTrackers.add(containerId);
  // The pass stopped at the batch gate (see `_droppedWhileInFlight`).
  let atGate = false;
  try {
    let batch: BatchState;
    try {
      batch = await batchState(containerId);
    } catch (err) {
      // A re-run that is waiting keeps waiting: one failed read in an hour of
      // them (a database restart) must not end it.
      waitForBatch(containerId, 'pending', isCheck);
      throw err;
    }
    if (batch !== 'complete') {
      atGate = true;
      logger.debug(
        `Tracker: batch ${containerId} not yet complete, skipping`,
        'TrackerService'
      );
      waitForBatch(containerId, batch, isCheck);
      if (batch === 'no-frames') {
        // Every frame was deleted: nothing left to track.
        await safeDebt(
          containerId,
          () => dropTrackingDebt(containerId),
          undefined
        );
      }
      return;
    }
    _batchWaits.delete(containerId);
    // What the container owes as this pass begins (null: nothing recorded, a
    // video from before the debt table). Read before the vote: a frame
    // segmented from here on moves it, and the pass's settle then fails.
    const coveredAt = await safeDebt(
      containerId,
      () => beginTrackingPass(containerId),
      null
    );
    // The vote first, inside the same in-flight slot: it replaces geometry, and
    // the write-back below rewrites the polygons it read, so a vote running
    // beside a tracker pass could have its curves overwritten. It only acts on
    // frames the queue noted in this pass. It catches its own failures; the
    // guard here is for a bug in it, which must not cost the tracks too.
    try {
      await runTemporalVote(containerId);
    } catch (err) {
      logger.error(
        `Temporal vote threw; tracking ${containerId} on the stored curves`,
        err as Error,
        'TrackerService'
      );
    }
    let outcome: { skippedFrames: number; failed?: boolean };
    try {
      outcome = await _runTrackingForContainerInner(containerId);
    } catch (err) {
      // A first pass fails as it always did. A RECOVERY pass that threw (a read,
      // a write-back chunk) has repaired nothing: the video still has the mixed
      // trackIds it was to settle, so it counts as a failed one below.
      if ((_consecutiveReruns.get(containerId) ?? 0) === 0) {
        await safeDebt(
          containerId,
          () => setTrackingState(containerId, 'failed'),
          undefined
        );
        throw err;
      }
      logger.error(
        `Tracker: a recovery pass for ${containerId} threw`,
        err as Error,
        'TrackerService'
      );
      outcome = { skippedFrames: 0, failed: true };
    }
    const { skippedFrames, failed } = outcome;
    // A RECOVERY pass (one a previous pass's skip requested) that failed has
    // not converged anything: the video still has mixed trackIds, so the
    // request stands, retried within the same cap. A failed FIRST pass keeps
    // today's behaviour — logged, and the next trigger tracks again.
    const inRecovery = (_consecutiveReruns.get(containerId) ?? 0) > 0;
    if (skippedFrames === 0 && !(failed && inRecovery)) {
      _consecutiveReruns.delete(containerId);
      if (!failed) {
        cancelPendingRerun(containerId);
        // Converged. The debt goes, unless a frame was segmented after the
        // pass read it: that frame's trigger met the in-flight guard, so this
        // is the only place left that can track it.
        if (
          coveredAt &&
          !(await safeDebt(
            containerId,
            () => settleTracking(containerId, coveredAt),
            true
          ))
        ) {
          _rerunRequested.add(containerId);
        }
      } else {
        // A first pass that failed at the ML: logged, and the next trigger
        // tracks again. An export must not wait for that trigger.
        await safeDebt(
          containerId,
          () => setTrackingState(containerId, 'failed'),
          undefined
        );
      }
    } else {
      // This outcome decides what comes next, so a retry armed earlier (this
      // pass came from another trigger) is settled here. Left pending it would
      // fire after a give-up and start a fresh chain with a full budget, so
      // the cap would never hold. But it WAS counted and never ran: this pass
      // is not charged for it, or the chain gives up one re-run early.
      const pendingNeverRan = cancelPendingRerun(containerId);
      const requested = _consecutiveReruns.get(containerId) ?? 0;
      const done = pendingNeverRan ? Math.max(0, requested - 1) : requested;
      if (done < MAX_CONSECUTIVE_TRACKER_RERUNS) {
        _consecutiveReruns.set(containerId, done + 1);
        _rerunRequested.add(containerId);
        if (failed) {
          _rerunDelayed.add(containerId);
        }
        await safeDebt(
          containerId,
          () => setTrackingState(containerId, 'pending'),
          undefined
        );
      } else {
        _consecutiveReruns.delete(containerId);
        await safeDebt(
          containerId,
          () => setTrackingState(containerId, 'failed'),
          undefined
        );
        logger.warn(
          failed
            ? `Tracker: ${containerId} recovery still failing at the ML after ${MAX_CONSECUTIVE_TRACKER_RERUNS} re-runs; its frames keep mixed trackIds until the next tracking trigger`
            : `Tracker: ${containerId} still had ${skippedFrames} frame(s) changing under it after ${MAX_CONSECUTIVE_TRACKER_RERUNS} re-runs; leaving them with their previous trackIds until the next tracking trigger`,
          'TrackerService'
        );
      }
    }
  } finally {
    _inFlightTrackers.delete(containerId);
    // Here, not below: the gate's `return` never reaches the code after this
    // block. The slot is free, so the in-flight guard lets the look through.
    if (_droppedWhileInFlight.delete(containerId) && atGate) {
      scheduleTrackingForContainer(containerId);
    }
  }
  // Outside the slot, or the in-flight guard would drop the re-run. A pass
  // re-mints every trackId anyway, so re-running costs time, not identity; it
  // converges because a pass that skips nothing requests nothing.
  if (_rerunRequested.delete(containerId)) {
    if (_rerunDelayed.delete(containerId)) {
      logger.info(
        `Tracker: recovery pass for ${containerId} failed; retrying in ${TRACKER_RECOVERY_RETRY_DELAY_MS / 1000} s`,
        'TrackerService'
      );
      armPendingRerun(containerId);
    } else {
      logger.info(
        `Tracker: re-running ${containerId} — a frame changed during the pass`,
        'TrackerService'
      );
      scheduleTrackingForContainer(containerId);
    }
  }
}

/**
 * Starts a pass for a container that owes tracking when nothing in this
 * process will: no pass in flight and no re-run armed. The batch gate still
 * decides whether the pass runs, so a container whose frames are still queued
 * keeps waiting for the queue. Returns what moves the container on next. The
 * export's wait and a backend start call it; a trigger lost in between (a
 * restart in the middle of a pass, a frame taken off the queue) costs nothing
 * more than the time until one of them looks.
 */
export function resumeTrackingIfIdle(
  containerId: string
): 'in-flight' | 'armed' | 'started' {
  if (_inFlightTrackers.has(containerId)) {
    return 'in-flight';
  }
  if (_rerunTimers.has(containerId)) {
    return 'armed';
  }
  scheduleTrackingForContainer(containerId);
  return 'started';
}

/**
 * Moves on every container that still owes a pass and has none in flight or
 * armed here; the backend calls it every minute (server.ts). After a start
 * that is the pass that was running, or the re-run that was armed, when the
 * old process died. The temporal vote is not resumed: its notes of which
 * frames the queue segmented were in memory (temporalVote.ts), so those
 * frames are tracked on their per-frame curves. Returns how many passes it
 * started.
 */
export async function resumeOwedTracking(): Promise<number> {
  const containerIds = await readUnsettledTracking();
  let started = 0;
  for (const containerId of containerIds) {
    if (resumeTrackingIfIdle(containerId) === 'started') {
      started += 1;
    }
  }
  return started;
}

/**
 * How long to wait for the tracker, scaled to the work being asked of it.
 *
 * A flat 60 s threw away completed results. Observed in production
 * (2026-08-20): a 299-frame container with 30498 polylines finished on the ML
 * side at 05:56:16 and returned 200 — but the caller had already given up at
 * 05:55:41, so a correct answer that cost 95 s of GPU-box CPU was discarded and
 * the container silently went untracked. From the user's side that is
 * indistinguishable from "tracking is broken", which is exactly how it was
 * reported.
 *
 * The cost is driven by the polyline count, not the frame count: the tracker
 * solves a linear assignment between consecutive frames, so it grows roughly
 * with polylines per frame squared times frames. Rather than model that, budget
 * generously per polyline and clamp. 4 ms per polyline puts the observed 30498
 * at ~122 s, comfortably past the 95 s it actually took, and a container an
 * order of magnitude larger still lands inside the ceiling.
 *
 * The ceiling exists so a genuinely stuck call cannot pin a connection for ever;
 * it is not a performance target. If it is ever hit, the fix is to stop asking
 * the tracker to re-derive identity that is already known — see the static
 * channel path, where the same 102 objects were being rediscovered 299 times.
 */
const TRACKER_MS_PER_POLYLINE = 4;
const TRACKER_MIN_TIMEOUT_MS = 60_000;
const TRACKER_MAX_TIMEOUT_MS = 15 * 60_000;

export function trackerTimeoutMs(
  frames: ReadonlyArray<{ polylines: ReadonlyArray<unknown> }>
): number {
  const polylines = frames.reduce((n, f) => n + f.polylines.length, 0);
  return Math.min(
    TRACKER_MAX_TIMEOUT_MS,
    Math.max(TRACKER_MIN_TIMEOUT_MS, polylines * TRACKER_MS_PER_POLYLINE)
  );
}


interface FilopodiaTrackFrameRow {
  frameIndex: number | null;
  width?: number | null;
  height?: number | null;
  segmentation: {
    id: string;
    polygons: string;
    imageWidth?: number | null;
    imageHeight?: number | null;
  } | null;
}

type FilopodiaAssignments =
  | { kind: 'ok'; assignments: Record<string, string> }
  | { kind: 'empty' }
  | { kind: 'failed' };

/** The MEDUSA half of a pass: the ML call only. Returns the assignments keyed
 *  `${frameIndex}::${polygonId}` — the key the shared write-back rebuilds — so
 *  everything after the call is the microtubule code path unchanged. Polygon
 *  ids restart per frame (`polygon_1..n`), which is why the ML answers per
 *  frame and why the key is frame-scoped. Points travel as [x, y]: unlike
 *  `/track`, this route takes image coordinates as stored. */
async function filopodiaAssignments(
  containerId: string,
  frames: ReadonlyArray<FilopodiaTrackFrameRow>
): Promise<FilopodiaAssignments> {
  const requestFrames: Array<{
    frame_index: number;
    polygons: Array<{ id: string; points: Array<[number, number]> }>;
  }> = [];
  let width = 0;
  let height = 0;
  for (const f of frames) {
    if (f.frameIndex == null || !f.segmentation) {
      continue;
    }
    if (!width && f.width && f.height) {
      width = f.width;
      height = f.height;
    } else if (
      !width &&
      f.segmentation.imageWidth &&
      f.segmentation.imageHeight
    ) {
      width = f.segmentation.imageWidth;
      height = f.segmentation.imageHeight;
    }
    let polygons: StoredFilopodiaPolygon[];
    try {
      const parsed: unknown = JSON.parse(f.segmentation.polygons);
      polygons = Array.isArray(parsed)
        ? (parsed as StoredFilopodiaPolygon[])
        : [];
    } catch (err) {
      // Same stance as asTrackerPolylines: corruption, logged loudly; the
      // frame is left out of the request and so gets no trackIds written.
      logger.error(
        `Polygons JSON malformed for segmentation ${f.segmentation.id}; filopodia tracker will skip this frame`,
        err as Error,
        'TrackerService',
        { containerId, frameIndex: f.frameIndex }
      );
      continue;
    }
    requestFrames.push({
      frame_index: f.frameIndex,
      polygons: selectFilopodia(polygons).map(s => ({
        id: s.id,
        points: s.points,
      })),
    });
  }

  if (requestFrames.every(fr => fr.polygons.length === 0)) {
    logger.info(
      `Tracker: no filopodia to track in container ${containerId}`,
      'TrackerService'
    );
    return { kind: 'empty' };
  }
  if (!width || !height) {
    logger.error(
      `Tracker: frame dimensions unknown for filopodia container ${containerId}; not tracking`,
      undefined,
      'TrackerService',
      { containerId }
    );
    return { kind: 'failed' };
  }

  // Cheap CPU work on the ML side: no inference slot, plain axios, the same
  // polygon-scaled timeout as `/track`.
  const mlUrl = `${config.SEGMENTATION_SERVICE_URL}/api/v1/filopodia/track`;
  const timeoutMs = trackerTimeoutMs(
    requestFrames.map(fr => ({ polylines: fr.polygons }))
  );
  try {
    const res = await axios.post(
      mlUrl,
      { width, height, frames: requestFrames },
      { timeout: timeoutMs }
    );
    const payload = res.data?.data ?? res.data ?? {};
    const answered: unknown = payload.frames;
    if (!Array.isArray(answered)) {
      throw new Error('filopodia/track: response.frames was not an array');
    }
    const assignments: Record<string, string> = {};
    for (const fr of answered) {
      const frameIndex = (fr as { frame_index?: unknown } | null)
        ?.frame_index;
      const trackIds = (fr as { track_ids?: unknown } | null)?.track_ids;
      if (
        typeof frameIndex !== 'number' ||
        trackIds == null ||
        typeof trackIds !== 'object'
      ) {
        continue;
      }
      for (const [polygonId, tid] of Object.entries(
        trackIds as Record<string, unknown>
      )) {
        if (typeof tid === 'string' && tid.length > 0) {
          assignments[`${frameIndex}::${polygonId}`] = tid;
        } else if (typeof tid === 'number' && Number.isFinite(tid)) {
          assignments[`${frameIndex}::${polygonId}`] = String(tid);
        }
      }
    }
    return { kind: 'ok', assignments };
  } catch (err) {
    logger.error(
      `Filopodia tracker ML call failed: ${(err as Error).message}`,
      err as Error,
      'TrackerService',
      {
        containerId,
        frames: requestFrames.length,
        polygons: requestFrames.reduce((n, fr) => n + fr.polygons.length, 0),
        timeoutMs,
      }
    );
    return { kind: 'failed' };
  }
}

async function _runTrackingForContainerInner(
  containerId: string
): Promise<{ skippedFrames: number; failed?: boolean }> {

  const frames = await prisma.image.findMany({
    where: { parentVideoId: containerId },
    orderBy: { frameIndex: 'asc' },
    select: {
      id: true,
      frameIndex: true,
      // Read by the MEDUSA branch only (the route needs the frame size, and
      // the project type picks the branch); the microtubule path ignores them.
      width: true,
      height: true,
      project: { select: { type: true } },
      segmentation: {
        select: {
          id: true,
          imageId: true,
          polygons: true,
          updatedAt: true,
          // MEDUSA fallback when the frame row has no size.
          imageWidth: true,
          imageHeight: true,
        },
      },
    },
  });

  let assignments: Record<string, string> = {};
  if (frames[0]?.project?.type === FILOPODIA_PROJECT_TYPE) {
    const got = await filopodiaAssignments(containerId, frames);
    if (got.kind === 'empty') {
      return { skippedFrames: 0 };
    }
    if (got.kind === 'failed') {
      return { skippedFrames: 0, failed: true };
    }
    assignments = got.assignments;
  } else {
    const trackPayload = {
      frames: frames
        .filter(f => f.segmentation != null && f.frameIndex != null)
        .map(f =>
          asTrackerPolylines(
            f.frameIndex as number,
            f.segmentation as SegmentationRecord
          )
        ),
      // Max accepted filament-match cost for the two-step LAP tracker. The ML
      // side's filament-aware cost is a weighted sum of four [0,1] terms
      // (curve distance + endpoint + orientation + length), so 0.6 accepts
      // moderately-confident links. The remaining tracker params (motion_model,
      // max_gap=3, gap_penalty, term weights, image_hw fallback) use the ML
      // defaults.
      cost_threshold: 0.6,
    };

    if (trackPayload.frames.every(f => f.polylines.length === 0)) {
      logger.info(
        `Tracker: no polylines to track in container ${containerId}`,
        'TrackerService'
      );
      return { skippedFrames: 0 };
    }

    const mlUrl = `${config.SEGMENTATION_SERVICE_URL}/api/v1/track`;
    const timeoutMs = trackerTimeoutMs(trackPayload.frames);
    try {
      const res = await axios.post(mlUrl, trackPayload, { timeout: timeoutMs });
      const payload = res.data?.data ?? res.data ?? {};
      assignments = payload.assignments ?? {};
    } catch (err) {
      const polylines = trackPayload.frames.reduce(
        (n, f) => n + f.polylines.length,
        0
      );
      logger.error(
        `Tracker ML call failed: ${(err as Error).message}`,
        err as Error,
        'TrackerService',
        {
          containerId,
          frames: trackPayload.frames.length,
          polylines,
          timeoutMs,
        }
      );
      // Not "nothing skipped": nothing was written. The caller must not take
      // this for convergence when it was a recovery pass.
      return { skippedFrames: 0, failed: true };
    }
  }

  // Write back trackIds in chunked transactions. A single $transaction
  // over hundreds of frame updates routinely exceeds the default 5 s
  // Prisma transactionTimeout (especially with large polygon JSON
  // payloads). Chunking + an explicit per-chunk timeout keeps the
  // 200-frame case reliable while still being atomic per chunk.
  const TX_CHUNK_SIZE = 25;
  const TX_TIMEOUT_MS = 60_000;

  const updates: Array<{
    segmentationId: string;
    // Required: Prisma DROPS an `undefined` filter, which would silently turn
    // the compare-and-set below into an unconditional write.
    readUpdatedAt: Date;
    polygonsJson: string;
  }> = [];
  for (const f of frames) {
    if (!f.segmentation || f.frameIndex == null) {
      continue;
    }
    const seg = f.segmentation as SegmentationRecord;
    let polygons: PolygonRecord[];
    try {
      polygons = JSON.parse(seg.polygons) as PolygonRecord[];
    } catch (err) {
      // Parse failure here is corruption (we read this exact row a few
      // hundred ms ago in the read pass). Log loudly and skip — do NOT
      // silently substitute [] which would erase any existing trackIds.
      logger.error(
        `Refusing to overwrite malformed polygons JSON during tracker write-back`,
        err as Error,
        'TrackerService',
        { segmentationId: seg.id, polygonsLength: seg.polygons?.length }
      );
      continue;
    }
    let mutated = false;
    for (const poly of polygons) {
      // Rebuild the same frame-scoped key asTrackerPolylines sent, so each
      // frame's polyline gets ITS geometric trackId (not a collision-collapsed
      // ordinal one).
      const tid = assignments[`${f.frameIndex}::${poly.id}`];
      if (tid && poly.trackId !== tid) {
        poly.trackId = tid;
        mutated = true;
      }
    }
    if (mutated) {
      if (!seg.updatedAt) {
        logger.error(
          'Tracker: frame read without updatedAt; refusing an unconditional write',
          undefined,
          'TrackerService',
          { containerId, segmentationId: seg.id }
        );
        continue;
      }
      updates.push({
        segmentationId: seg.id,
        readUpdatedAt: seg.updatedAt,
        polygonsJson: JSON.stringify(polygons),
      });
    }
  }

  // Use the interactive transaction overload so we can set the timeout.
  // The array-form overload from Prisma 5.x does not accept timeout
  // options; the function-form does.
  //
  // Round-2 caveat: chunking trades batch atomicity for predictable
  // timeout behaviour. If chunk #N fails after chunks 0..N-1 committed,
  // the container is left half-tracked. We can't recover that mid-pass
  // (Prisma doesn't expose nested savepoints across separate
  // transactions in this overload), so the contract is: log the partial
  // commit count loudly and re-throw so the caller's error path runs.
  // Ops can then re-trigger tracking; the next pass produces the same
  // PARTITION (the same centerlines give the same geometric cost matrix and
  // the same Hungarian output), though under freshly minted trackId strings.
  //
  // Each write is compare-and-set against the `updatedAt` this pass READ the
  // frame at. The ML call in between takes ~95 s on a 300-frame container, and
  // a user save landing in that window used to be overwritten with polygons
  // derived from the older state. A frame that moved is skipped, logged, and
  // counted; the caller tracks the container once more.
  let chunksCommitted = 0;
  let skippedFrames = 0;
  const totalChunks = Math.ceil(updates.length / TX_CHUNK_SIZE);
  try {
    for (let i = 0; i < updates.length; i += TX_CHUNK_SIZE) {
      const chunk = updates.slice(i, i + TX_CHUNK_SIZE);
      await prisma.$transaction(
        async tx => {
          for (const u of chunk) {
            const written = await tx.segmentation.updateMany({
              where: { id: u.segmentationId, updatedAt: u.readUpdatedAt },
              // Explicit, like every other compare-and-set writer: the save's
              // precondition depends on this bump.
              data: {
                polygons: u.polygonsJson,
                updatedAt: nextVersion(u.readUpdatedAt),
              },
            });
            if (written.count === 0) {
              skippedFrames++;
              logger.info(
                'Tracker: frame changed during the pass; leaving it alone',
                'TrackerService',
                { containerId, segmentationId: u.segmentationId }
              );
            }
          }
        },
        { timeout: TX_TIMEOUT_MS, maxWait: 10_000 }
      );
      chunksCommitted++;
    }
  } catch (err) {
    // What committed is changed: tell open pages, then fail as before.
    if (chunksCommitted > 0) {previewService.notifyContainerChanged(containerId);}
    const rowsCommitted = chunksCommitted * TX_CHUNK_SIZE;
    const rowsTotal = updates.length;
    // A chunk that lost a write conflict / deadlock against a concurrent save
    // is the same situation as a frame that moved: hand the rest back
    // as skipped so the container is tracked again, rather than leaving it
    // half-tracked with nothing scheduled to converge it.
    if (isWriteConflict(err)) {
      logger.warn(
        `Tracker write-back chunk ${chunksCommitted + 1}/${totalChunks} lost a write conflict; re-running ${containerId}`,
        'TrackerService',
        { containerId, rowsCommitted, rowsTotal }
      );
      return { skippedFrames: Math.max(1, rowsTotal - rowsCommitted) };
    }
    logger.error(
      `Tracker write-back aborted after chunk ${chunksCommitted}/${totalChunks}; ` +
        `${rowsCommitted}/${rowsTotal} rows committed, remainder skipped — ` +
        `container is now half-tracked, re-run tracker to converge`,
      err as Error,
      'TrackerService',
      {
        containerId,
        chunksCommitted,
        totalChunks,
        rowsCommitted,
        rowsTotal,
      }
    );
    throw err;
  }

  if (updates.length > 0) {previewService.notifyContainerChanged(containerId);}
  // A pass that skipped nothing has settled every trackId: compute the
  // kymographs the editor opens next. One that skipped runs again, and that
  // run queues them.
  if (skippedFrames === 0) {
    requestKymographStore(containerId);
  }

  const uniqueTracks = new Set(Object.values(assignments)).size;
  logger.info(
    `Tracker: container ${containerId} → ${uniqueTracks} unique tracks across ${frames.length} frames (${updates.length - skippedFrames} rows updated, ${skippedFrames} skipped, in ${Math.ceil(updates.length / TX_CHUNK_SIZE)} chunks)`,
    'TrackerService'
  );
  return { skippedFrames };
}

/**
 * Queue the kymograph store of every channel of a tracked video
 * (`kymographs/kymographStoreService.ts`). Never throws; a failure costs only
 * the head start, and the first page that lists the video's thumbnails
 * queues it again.
 */
function requestKymographStore(containerId: string): void {
  void kymographStoreService
    .requestContainer(containerId)
    .catch(err => {
      logger.warn(
        `Tracker: could not queue the kymograph store of ${containerId}`,
        'TrackerService',
        { error: err instanceof Error ? err.message : String(err) }
      );
    });
}

/** Fire-and-forget version used by post-segmentation hooks. */
export function scheduleTrackingForContainer(
  containerId: string,
  isCheck = false
): void {
  runTrackingForContainer(containerId, isCheck).catch(err => {
    logger.error(
      `Background tracking failed: ${err.message}`,
      err,
      'TrackerService',
      { containerId }
    );
  });
}
