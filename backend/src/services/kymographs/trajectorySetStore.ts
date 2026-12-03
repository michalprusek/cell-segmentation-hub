/**
 * Saved kymograph trajectory sets: one per (video container, tracked
 * microtubule, channel), in the `kymograph_trajectory_sets` table.
 *
 * A set stores its points in frame space ([Image.frameIndex, column]) together
 * with a FINGERPRINT of the geometry it was saved on: the hash of every
 * kymograph row's polyline at that time (fallback rows included) and the
 * kymograph's width. When the video is re-segmented or re-tracked, a read
 * compares the fingerprint with the current track index and decides, without
 * I/O, what to do with each set (`planReconcile`):
 *
 *  - its track still exists: list the frames whose geometry changed and ask
 *    for a review, rescaling the columns when the width changed;
 *  - its trackId is gone (the tracker re-mints ids on every pass): re-attach it
 *    to the track whose rows match the baseline best, if at least
 *    KYMO_REATTACH_MIN_MATCH of them do;
 *  - nothing matches well enough: orphan it. An orphaned set stays as it is
 *    until a user attaches or deletes it.
 *
 * The baseline (`fingerprint.frames`, `seedFrameIndex`) is only ever rewritten
 * by a save or an accept, never by a read. That is what lets a set anchored to
 * a stale remnant of its old trackId, while the tracker is still converging,
 * find its way back to the re-minted track afterwards.
 */
import { Prisma, type KymographTrajectorySet } from '@prisma/client';
import { prisma } from '../../db/prismaClient';
import {
  KYMO_ERROR_CODES,
  type KymoDetectionProvenance,
  type KymoSetCounts,
  type KymoSetDto,
  type KymoSetStatus,
  type KymoTrajectory,
} from '../../types/kymograph';
import { logger } from '../../utils/logger';
import {
  getTrackIndex,
  rowHashesFor,
  trackGeometryHash,
  type TrackEntry,
  type TrackIndex,
} from './trackIndex';
import {
  KymoTrajectoryInvalidError,
  validateTrajectories,
} from './trajectoryValidation';

// ---------------------------------------------------------------------------
// Types and errors
// ---------------------------------------------------------------------------

export interface KymoFingerprint {
  /** First present frame of the microtubule at baseline. */
  seedFrameIndex: number;
  /** Column space of the STORED points (changed together with them by a
   *  rescale). */
  nColumns: number;
  /** Decimal frameIndex -> row hash at baseline, for every row of the
   *  kymograph, the rows that sample a neighbouring frame's polyline
   *  included. */
  frames: Record<string, string>;
}

export interface KymoSetRecord {
  id: string;
  projectId: string;
  containerId: string;
  trackId: string;
  channel: string;
  trajectories: KymoTrajectory[];
  fingerprint: KymoFingerprint;
  status: KymoSetStatus;
  changedFrames: number[] | null;
  detection: KymoDetectionProvenance | null;
  version: number;
  updatedById: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Share of a set's baseline rows a track must reproduce exactly for the set to
 *  be re-attached to it. */
export const KYMO_REATTACH_MIN_MATCH = 0.9;

export class KymoSetConflictError extends Error {
  constructor(
    readonly code:
      | typeof KYMO_ERROR_CODES.setVersionConflict
      | typeof KYMO_ERROR_CODES.setExists
      | typeof KYMO_ERROR_CODES.setOrphaned,
    /** The set as it is now, or null when none exists. For
     *  KYMOGRAPH_SET_ORPHANED, the orphan that holds the key. */
    readonly current: KymoSetRecord | null,
    /** The refusal is the geometry check: the microtubule is no longer the
     *  one the caller's render showed (`current` is null then). */
    readonly geometryChanged = false
  ) {
    super(`Kymograph set conflict: ${code}`);
    this.name = 'KymoSetConflictError';
  }
}

export class KymoSetStateError extends Error {
  constructor(
    readonly code:
      | typeof KYMO_ERROR_CODES.setNotOrphaned
      | typeof KYMO_ERROR_CODES.setOrphaned
      | typeof KYMO_ERROR_CODES.trackNotFound
  ) {
    super(`Kymograph set state: ${code}`);
    this.name = 'KymoSetStateError';
  }
}

export class KymoSetNotFoundError extends Error {
  constructor(message = 'Kymograph set not found') {
    super(message);
    this.name = 'KymoSetNotFoundError';
  }
}

export interface ReconcileChange {
  setId: string;
  /** The version the plan was made from: the write is a compare-and-set. */
  expectedVersion: number;
  kind: 'reattach' | 'review' | 'orphan';
  fromTrackId: string;
  /** The set's own trackId for 'review', the new track for 'reattach', null
   *  for 'orphan'. */
  toTrackId: string | null;
  status: KymoSetStatus;
  changedFrames: number[] | null;
  /** Column space of `trajectories`; becomes `fingerprint.nColumns`. */
  nColumns: number;
  trajectories: KymoTrajectory[];
  /** Share of baseline rows the chosen track reproduces ('reattach'), the best
   *  share any track reached ('orphan', null when there was none to compare
   *  with), null for 'review'. */
  matchRatio: number | null;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function findTrack(index: TrackIndex, trackId: string): TrackEntry | null {
  return index.tracks.find(t => t.trackId === trackId) ?? null;
}

/** The fingerprint of track `trackId` in `index`: what a save stores. */
export function fingerprintFor(
  index: TrackIndex,
  trackId: string
): KymoFingerprint {
  const entry = findTrack(index, trackId);
  if (!entry) {
    throw new Error(
      `Track ${trackId} is not in the index of container ${index.containerId}`
    );
  }
  return {
    seedFrameIndex: entry.firstFrameIndex,
    nColumns: entry.nColumns,
    frames: Object.fromEntries(
      [...rowHashesFor(index, trackId)].map(([f, h]) => [String(f), h])
    ),
  };
}

/**
 * Moves the points into another column space: column 0 stays 0, the last
 * column stays the last, everything between scales linearly; the result is
 * clamped to [0, to - 1]. Returns new arrays and leaves the input alone.
 */
export function rescaleTrajectories(
  trajectories: KymoTrajectory[],
  fromColumns: number,
  toColumns: number
): KymoTrajectory[] {
  const last = toColumns - 1;
  return trajectories.map(t => ({
    ...t,
    points: t.points.map(([frameIndex, column]) => {
      if (fromColumns === toColumns) {
        return [frameIndex, column];
      }
      const scaled = (column * (toColumns - 1)) / (fromColumns - 1);
      return [frameIndex, Math.min(last, Math.max(0, scaled))];
    }),
  }));
}

/** Frames whose row hash differs between the baseline and now, or that exist
 *  on one side only; ascending. */
export function changedFramesBetween(
  baseline: Record<string, string>,
  current: Map<number, string>
): number[] {
  const frames = new Set<number>([
    ...Object.keys(baseline).map(Number),
    ...current.keys(),
  ]);
  return [...frames]
    .filter(f => baseline[String(f)] !== current.get(f))
    .sort((a, b) => a - b);
}

function sortedUnion(a: readonly number[], b: readonly number[]): number[] {
  return [...new Set([...a, ...b])].sort((x, y) => x - y);
}

function sameFrames(a: number[] | null, b: number[] | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.length === b.length && a.every((f, i) => f === b[i]);
}

interface Claim {
  set: KymoSetRecord;
  track: TrackEntry;
  matches: number;
  ratio: number;
}

/**
 * What a read has to write so that every set agrees with the current track
 * index. Pure: no I/O, the input is not modified. Changes come out in the
 * order of `sets`; a set that needs nothing has no change.
 *
 *  1. An orphaned set is left alone.
 *  2. ANCHORED (its trackId is in the index): when a row's hash or the width
 *     changed, 'review' with the changed frames added to those already listed
 *     and the columns rescaled to the new width. Nothing when that is what is
 *     stored already. A read only escalates; 'ok' comes back through a save or
 *     an accept.
 *  3. UNANCHORED (its trackId is not in the index): every track is scored by
 *     the share of baseline rows it reproduces exactly; one reaching
 *     KYMO_REATTACH_MIN_MATCH is a candidate, the best share wins, a tie goes
 *     to the smaller ordinal. No candidate: 'orphan'.
 *  4. Unanchored sets whose best is the same track on the same channel are
 *     claimants. If an anchored set already holds that track on that channel,
 *     every claimant is orphaned; otherwise the one with the most matching rows
 *     wins (then the newer save, then the smaller id) and the others are
 *     orphaned. The winner is re-attached, for review when it was contested,
 *     when a row changed or when the width changed.
 *  5. The baseline is never touched; `nColumns` changes only together with
 *     the rescaled points.
 *
 * An orphan is planned on an index without any track too: deciding that such
 * a container is between a re-segmentation and the tracker's write-back, and
 * holding the write back, is the store's job (`loadReconciledSets`).
 */
export function planReconcile(
  index: TrackIndex,
  sets: KymoSetRecord[]
): ReconcileChange[] {
  const rowCache = new Map<string, Map<number, string>>();
  const rowsOf = (trackId: string): Map<number, string> => {
    let rows = rowCache.get(trackId);
    if (!rows) {
      rows = rowHashesFor(index, trackId);
      rowCache.set(trackId, rows);
    }
    return rows;
  };

  const changes = new Map<string, ReconcileChange>();
  const held = new Set<string>();
  const claims = new Map<string, Claim[]>();
  const claimKey = (channel: string, trackId: string): string =>
    JSON.stringify([channel, trackId]);

  for (const set of sets) {
    if (set.status === 'orphaned') {
      continue;
    }
    const fp = set.fingerprint;
    const entry = findTrack(index, set.trackId);

    if (entry) {
      held.add(claimKey(set.channel, set.trackId));
      const changed = changedFramesBetween(fp.frames, rowsOf(set.trackId));
      if (changed.length === 0 && entry.nColumns === fp.nColumns) {
        continue;
      }
      const changedFrames = sortedUnion(set.changedFrames ?? [], changed);
      if (
        set.status === 'needs_review' &&
        sameFrames(changedFrames, set.changedFrames) &&
        entry.nColumns === fp.nColumns
      ) {
        continue;
      }
      changes.set(set.id, {
        setId: set.id,
        expectedVersion: set.version,
        kind: 'review',
        fromTrackId: set.trackId,
        toTrackId: set.trackId,
        status: 'needs_review',
        changedFrames,
        nColumns: entry.nColumns,
        trajectories: rescaleTrajectories(
          set.trajectories,
          fp.nColumns,
          entry.nColumns
        ),
        matchRatio: null,
      });
      continue;
    }

    const baselineFrames = Object.keys(fp.frames);
    let best: Claim | null = null;
    let bestRatio: number | null = null;
    for (const track of index.tracks) {
      const rows = rowsOf(track.trackId);
      const matches = baselineFrames.filter(
        f => rows.get(Number(f)) === fp.frames[f]
      ).length;
      const ratio =
        baselineFrames.length === 0 ? 0 : matches / baselineFrames.length;
      bestRatio = bestRatio === null ? ratio : Math.max(bestRatio, ratio);
      const candidate = ratio >= KYMO_REATTACH_MIN_MATCH;
      if (
        candidate &&
        (!best ||
          ratio > best.ratio ||
          (ratio === best.ratio && track.ordinal < best.track.ordinal))
      ) {
        best = { set, track, matches, ratio };
      }
    }

    if (!best) {
      changes.set(set.id, orphanChange(set, bestRatio));
      continue;
    }
    const key = claimKey(set.channel, best.track.trackId);
    claims.set(key, [...(claims.get(key) ?? []), best]);
  }

  for (const [key, claimants] of claims) {
    if (held.has(key)) {
      for (const c of claimants) {
        changes.set(c.set.id, orphanChange(c.set, c.ratio));
      }
      continue;
    }
    const [winner, ...losers] = [...claimants].sort(
      (a, b) =>
        b.matches - a.matches ||
        b.set.updatedAt.getTime() - a.set.updatedAt.getTime() ||
        (a.set.id < b.set.id ? -1 : a.set.id > b.set.id ? 1 : 0)
    );
    for (const c of losers) {
      changes.set(c.set.id, orphanChange(c.set, c.ratio));
    }
    changes.set(
      winner.set.id,
      reattachChange(winner, rowsOf(winner.track.trackId), claimants.length)
    );
  }

  return sets.flatMap(s => {
    const change = changes.get(s.id);
    return change ? [change] : [];
  });
}

function reattachChange(
  claim: Claim,
  trackRows: Map<number, string>,
  claimantCount: number
): ReconcileChange {
  const { set, track } = claim;
  const fp = set.fingerprint;
  const changed = changedFramesBetween(fp.frames, trackRows);
  const review =
    claimantCount > 1 || changed.length > 0 || track.nColumns !== fp.nColumns;
  const status: KymoSetStatus = review ? 'needs_review' : set.status;
  return {
    setId: set.id,
    expectedVersion: set.version,
    kind: 'reattach',
    fromTrackId: set.trackId,
    toTrackId: track.trackId,
    status,
    changedFrames:
      status === 'needs_review'
        ? sortedUnion(set.changedFrames ?? [], changed)
        : null,
    nColumns: track.nColumns,
    trajectories: rescaleTrajectories(
      set.trajectories,
      fp.nColumns,
      track.nColumns
    ),
    matchRatio: claim.ratio,
  };
}

function orphanChange(
  set: KymoSetRecord,
  matchRatio: number | null
): ReconcileChange {
  return {
    setId: set.id,
    expectedVersion: set.version,
    kind: 'orphan',
    fromTrackId: set.trackId,
    toTrackId: null,
    status: 'orphaned',
    changedFrames: set.changedFrames,
    nColumns: set.fingerprint.nColumns,
    trajectories: set.trajectories,
    matchRatio,
  };
}

/** The wire form of a set. */
export function toSetDto(record: KymoSetRecord): KymoSetDto {
  return {
    id: record.id,
    containerId: record.containerId,
    trackId: record.trackId,
    channel: record.channel,
    status: record.status,
    changedFrames: record.status === 'ok' ? null : record.changedFrames,
    version: record.version,
    trajectories: record.trajectories,
    detection: record.detection,
    nColumns: record.fingerprint.nColumns,
    seedFrameIndex: record.fingerprint.seedFrameIndex,
    updatedAt: record.updatedAt.toISOString(),
    updatedById: record.updatedById,
  };
}

// ---------------------------------------------------------------------------
// Reads and the writes of a reconcile
// ---------------------------------------------------------------------------

const LOG_CONTEXT = 'KymographSets';

function toRecord(row: KymographTrajectorySet): KymoSetRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    containerId: row.containerId,
    trackId: row.trackId,
    channel: row.channel,
    trajectories: row.trajectories as unknown as KymoTrajectory[],
    fingerprint: row.fingerprint as unknown as KymoFingerprint,
    status: row.status as KymoSetStatus,
    changedFrames: (row.changedFrames as unknown as number[] | null) ?? null,
    detection:
      (row.detection as unknown as KymoDetectionProvenance | null) ?? null,
    version: row.version,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** A value for a JSON column. Only a cast: a null stays a bare null, which
 *  Prisma 5 refuses for a `Json?` column, so the caller writes a nullable one
 *  as `value ?? Prisma.DbNull` instead. */
function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** Every set of the container, by channel, then in the order they were made. */
export async function listContainerSets(
  containerId: string
): Promise<KymoSetRecord[]> {
  const rows = await prisma.kymographTrajectorySet.findMany({
    where: { containerId },
    orderBy: [{ channel: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toRecord);
}

export async function getSetById(
  setId: string
): Promise<KymoSetRecord | null> {
  const row = await prisma.kymographTrajectorySet.findUnique({
    where: { id: setId },
  });
  return row ? toRecord(row) : null;
}

/** Is the container between a (re-)segmentation and the tracker's write-back?
 *  A forced re-segment deletes every segmentation row in the enqueue
 *  transaction (queueService.ts:538), long before the tracker mints new ids
 *  (a ~95 s ML call on 300 frames, and up to an hour with the recovery waits
 *  of trackerService.ts). 'orphaned' is final for reconcile, so one GET in
 *  that window would orphan every set of the video although the new polylines
 *  may be bit-identical (spec goal G7). Not covered, accepted: a read between
 *  two of the tracker's write-back transactions (TX_CHUNK_SIZE rows each,
 *  every frame already final), and a re-segment of only SOME frames, between
 *  their last result and the write-back, when the track lived only there.
 *  A set orphaned in those windows is attached by hand. */
async function isUnsettled(
  containerId: string,
  index: TrackIndex
): Promise<boolean> {
  if (index.tracks.length === 0) {
    return true;
  }
  const pending = await prisma.image.count({
    where: {
      parentVideoId: containerId,
      segmentationStatus: { in: ['queued', 'processing'] },
    },
  });
  return pending > 0;
}

/**
 * The container's sets, after writing what `planReconcile` says they need
 * against the current track index (`index`, or the one read now). Each write
 * is a compare-and-set on the version the plan was made from: a set someone
 * wrote in between is left to the next read. When anything was written, the
 * sets are read again and that is what comes back. Nothing runs in the
 * background.
 *
 * No set is orphaned while the container is unsettled (`isUnsettled`): it
 * keeps its trackId, status and version, and a later, settled read decides.
 * Reviews and re-attachments are written all the same, because a save's
 * compare-and-set relies on the version they bump.
 *
 * A 'needs_review' can come from a MIXED state, and that is expected. While
 * the tracker converges (MAX_CONSECUTIVE_TRACKER_RERUNS and
 * MAX_TRACKER_BATCH_WAITS in trackerService.ts, up to about an hour), the old
 * id can remain on a few frames the tracker skipped. The set is then anchored
 * to that remnant: nearly every frame is listed as changed, and the columns
 * are rescaled to the remnant's width. Once the tracker has converged the set
 * re-attaches to the new id with its columns rescaled back, and stays
 * 'needs_review' until Accept or Save. That way back exists only because a
 * read never rebases the baseline (`fingerprint.frames`).
 */
export async function loadReconciledSets(
  containerId: string,
  index?: TrackIndex
): Promise<{ index: TrackIndex; sets: KymoSetRecord[] }> {
  index ??= await getTrackIndex(containerId);
  const sets = await listContainerSets(containerId);

  const planned = planReconcile(index, sets);
  const changes =
    planned.some(c => c.kind === 'orphan') &&
    (await isUnsettled(containerId, index))
      ? planned.filter(c => c.kind !== 'orphan')
      : planned;
  if (changes.length === 0) {
    return { index, sets };
  }

  const byId = new Map(sets.map(s => [s.id, s]));
  for (const change of changes) {
    const set = byId.get(change.setId);
    const subject = {
      setId: change.setId,
      channel: set.channel,
      from: change.fromTrackId,
      to: change.toTrackId,
    };
    let written: number;
    try {
      const result = await prisma.kymographTrajectorySet.updateMany({
        where: { id: change.setId, version: change.expectedVersion },
        data: {
          trackId: change.toTrackId ?? change.fromTrackId,
          status: change.status,
          changedFrames: change.changedFrames ?? Prisma.DbNull,
          trajectories: json(change.trajectories),
          // The baseline frames stay; the column space follows the points.
          fingerprint: json({ ...set.fingerprint, nColumns: change.nColumns }),
          version: { increment: 1 },
          // The compare-and-set token here is `version`, so a plain timestamp
          // is enough. The segmentation writers stamp nextVersion(read)
          // instead, because their updatedAt IS their version.
          updatedAt: new Date(),
        },
      });
      written = result.count;
    } catch (error) {
      // Another set took (container, track, channel) after the plan was made.
      if (change.kind === 'reattach' && isUniqueViolation(error)) {
        logger.warn(
          'Kymograph set re-attach skipped: the track already has a set on this channel',
          LOG_CONTEXT,
          subject
        );
        continue;
      }
      throw error;
    }

    if (written === 0) {
      logger.debug(
        'Kymograph set changed after it was read; the next read reconciles it',
        LOG_CONTEXT,
        { ...subject, kind: change.kind }
      );
    } else if (change.kind === 'reattach') {
      logger.info('Kymograph set re-attached', LOG_CONTEXT, {
        ...subject,
        matchRatio: change.matchRatio,
      });
    } else if (change.kind === 'orphan') {
      logger.warn('Kymograph set orphaned', LOG_CONTEXT, {
        setId: change.setId,
        channel: set.channel,
        trackId: change.fromTrackId,
        bestMatchRatio: change.matchRatio,
      });
    } else {
      logger.info('Kymograph set needs review', LOG_CONTEXT, {
        setId: change.setId,
        channel: set.channel,
        trackId: change.fromTrackId,
        changedFrames: change.changedFrames?.length ?? 0,
        nColumns: change.nColumns,
      });
    }
  }

  return { index, sets: await listContainerSets(containerId) };
}

// ---------------------------------------------------------------------------
// Writes of the editor
// ---------------------------------------------------------------------------

async function findByKey(
  containerId: string,
  trackId: string,
  channel: string
): Promise<KymoSetRecord | null> {
  const row = await prisma.kymographTrajectorySet.findUnique({
    where: { containerId_trackId_channel: { containerId, trackId, channel } },
  });
  return row ? toRecord(row) : null;
}

function requireTrack(index: TrackIndex, trackId: string): TrackEntry {
  const entry = findTrack(index, trackId);
  if (!entry) {
    throw new KymoSetStateError(KYMO_ERROR_CODES.trackNotFound);
  }
  return entry;
}

/**
 * Spec §5 anti-goal 1: a stored trajectory must never land on another place of
 * the kymograph than the one it was drawn on, and a review must never be
 * confirmed on geometry nobody looked at. So every save and every Accept
 * carries the `geometryHash` of the render it was made on, and it must be the
 * current one, null included.
 *
 * The version alone is not enough: a read bumps it only when the set's state
 * changes, and a set that is already `needs_review` does not change when one
 * of the frames it lists changes AGAIN, or goes back to its baseline
 * (`planReconcile`, rule 2). Found by the branch review (2026-12-03): a needs-
 * review set at version V, frame k edited again in the video editor, then a
 * Save or an Accept at V passed and re-baselined points drawn on the old
 * polyline onto the new one, marking the set 'ok' for good.
 */
function requireRenderedGeometry(
  index: TrackIndex,
  trackId: string,
  expectedGeometryHash: string | null
): void {
  if (expectedGeometryHash !== trackGeometryHash(index, trackId)) {
    throw new KymoSetConflictError(
      KYMO_ERROR_CODES.setVersionConflict,
      null,
      true
    );
  }
}

/**
 * A write by (container, track, channel) names the set it was built on by id
 * AND version. The version alone does not tell two sets apart: a set deleted
 * (Revert in another tab, by another user) and made again on the same key
 * starts at version 1 again, so a client still holding the first set at
 * version 1 passed every compare-and-set on the key and replaced, deleted or
 * accepted the second one (CodeRabbit on #671, reproduced on the in-memory
 * table of trajectorySetStore.lifecycle.test.ts, 2026-12-03). The answer is
 * the version conflict carrying the set that holds the key now, so the editor
 * offers its reload.
 */
function requireSameSet(set: KymoSetRecord, expectedSetId: string): void {
  if (set.id !== expectedSetId) {
    throw new KymoSetConflictError(KYMO_ERROR_CODES.setVersionConflict, set);
  }
}

/** A write whose data is derived from the row read just before it is only
 *  safe on that very row: the client's version must be the one read. */
function requireReadVersion(set: KymoSetRecord, expectedVersion: number): void {
  if (set.version !== expectedVersion) {
    throw new KymoSetConflictError(KYMO_ERROR_CODES.setVersionConflict, set);
  }
}

/** The set after a compare-and-set by id: the row as written, or a conflict
 *  carrying the row as it is now. */
async function afterWriteById(
  written: number,
  setId: string
): Promise<KymoSetRecord> {
  const current = await getSetById(setId);
  if (!current) {
    throw new KymoSetNotFoundError();
  }
  if (written === 0) {
    throw new KymoSetConflictError(
      KYMO_ERROR_CODES.setVersionConflict,
      current
    );
  }
  return current;
}

/**
 * Stores the user's trajectories of (container, track, channel), drawn on
 * the geometry of `index`. `expectedVersion` null creates the set; a number
 * replaces the set `expectedSetId` at that version (`requireSameSet`), unless
 * it is orphaned. Either way the set is re-baselined on the current geometry
 * and is 'ok' afterwards.
 *
 * Throws KymoSetStateError(KYMOGRAPH_TRACK_NOT_FOUND); KymoSetConflictError
 * with `geometryChanged` when `expectedGeometryHash` is not the current
 * geometry (checked before the trajectories: points drawn on a wider
 * kymograph would otherwise read as out of range); KymoTrajectoryInvalidError;
 * KymoSetConflictError(KYMOGRAPH_SET_ORPHANED) carrying the orphan when a
 * create meets the key an orphan of this very (track, channel) still holds;
 * or KymoSetConflictError(KYMOGRAPH_SET_VERSION_CONFLICT) carrying the set as
 * it is now (null when there is none). Nothing is written then.
 */
export async function saveSet(input: {
  projectId: string;
  containerId: string;
  trackId: string;
  channel: string;
  trajectories: KymoTrajectory[];
  detection: KymoDetectionProvenance | null;
  expectedVersion: number | null;
  /** The set `expectedVersion` belongs to; null with it (a create). */
  expectedSetId: string | null;
  expectedGeometryHash: string | null;
  userId: string;
  index: TrackIndex;
}): Promise<KymoSetRecord> {
  const { projectId, containerId, trackId, channel, index } = input;
  const entry = requireTrack(index, trackId);
  requireRenderedGeometry(index, trackId, input.expectedGeometryHash);
  const { value: trajectories, error } = validateTrajectories(
    input.trajectories,
    {
      frameIndices: new Set(index.frames.map(f => f.frameIndex)),
      nColumns: entry.nColumns,
    }
  );
  if (error) {
    throw new KymoTrajectoryInvalidError(error);
  }
  const fingerprint = fingerprintFor(index, trackId);

  if (input.expectedVersion === null) {
    try {
      const row = await prisma.kymographTrajectorySet.create({
        data: {
          projectId,
          containerId,
          trackId,
          channel,
          trajectories: json(trajectories),
          fingerprint: json(fingerprint),
          status: 'ok',
          changedFrames: Prisma.DbNull,
          detection: input.detection ? json(input.detection) : Prisma.DbNull,
          version: 1,
          updatedById: input.userId,
        },
      });
      return toRecord(row);
    } catch (createError) {
      if (isUniqueViolation(createError)) {
        const holder = await findByKey(containerId, trackId, channel);
        // An orphan keeps its trackId, and with it the key, also once that
        // track is current again (its polylines restored, e.g. by an undo in
        // the video editor). Neither the track list nor the render shows it
        // on the track, so the editor creates, and a version conflict would
        // be false: a reload shows the same state, and every later save
        // fails the same way. The orphan holds the user's earlier edits: it
        // is never replaced here; the user attaches or deletes it.
        if (holder?.status === 'orphaned') {
          throw new KymoSetConflictError(KYMO_ERROR_CODES.setOrphaned, holder);
        }
        throw new KymoSetConflictError(
          KYMO_ERROR_CODES.setVersionConflict,
          holder
        );
      }
      throw createError;
    }
  }

  // The route refuses an update without a set id. Without one the where
  // below would match any set on the key: the version alone is no guard.
  if (input.expectedSetId === null) {
    throw new Error('An update of a kymograph set needs expectedSetId');
  }
  const { count } = await prisma.kymographTrajectorySet.updateMany({
    where: {
      // The id too: see requireSameSet.
      id: input.expectedSetId,
      containerId,
      trackId,
      channel,
      version: input.expectedVersion,
      status: { not: 'orphaned' },
    },
    data: {
      trajectories: json(trajectories),
      fingerprint: json(fingerprint),
      status: 'ok',
      changedFrames: Prisma.DbNull,
      detection: input.detection ? json(input.detection) : Prisma.DbNull,
      version: { increment: 1 },
      updatedById: input.userId,
      updatedAt: new Date(),
    },
  });
  const current = await findByKey(containerId, trackId, channel);
  if (count === 0 || !current) {
    throw new KymoSetConflictError(
      KYMO_ERROR_CODES.setVersionConflict,
      current
    );
  }
  return current;
}

async function deleteWhere(
  where: Prisma.KymographTrajectorySetWhereInput,
  reread: () => Promise<KymoSetRecord | null>
): Promise<void> {
  const { count } = await prisma.kymographTrajectorySet.deleteMany({ where });
  if (count > 0) {
    return;
  }
  const current = await reread();
  if (current) {
    throw new KymoSetConflictError(
      KYMO_ERROR_CODES.setVersionConflict,
      current
    );
  }
  throw new KymoSetNotFoundError();
}

/** Deletes the set `expectedSetId` at that version, if it still holds the
 *  key (`requireSameSet`); the MT is automatic again. */
export async function deleteSetByTrack(input: {
  containerId: string;
  trackId: string;
  channel: string;
  expectedVersion: number;
  expectedSetId: string;
}): Promise<void> {
  const { containerId, trackId, channel, expectedVersion, expectedSetId } =
    input;
  await deleteWhere(
    {
      id: expectedSetId,
      containerId,
      trackId,
      channel,
      version: expectedVersion,
    },
    () => findByKey(containerId, trackId, channel)
  );
}

export async function deleteSetById(input: {
  setId: string;
  expectedVersion: number;
}): Promise<void> {
  await deleteWhere({ id: input.setId, version: input.expectedVersion }, () =>
    getSetById(input.setId)
  );
}

/**
 * Takes the current geometry as the set's new baseline: the user has looked
 * at the changed frames and the points still fit. Only the geometry the
 * user looked at: `expectedGeometryHash` (the render's) must be the current
 * one (`requireRenderedGeometry`), and only the set the user reviewed
 * (`requireSameSet`). The points are rescaled when the width changed after
 * the read that asked for the review.
 */
export async function acceptSet(input: {
  containerId: string;
  trackId: string;
  channel: string;
  expectedVersion: number;
  expectedSetId: string;
  expectedGeometryHash: string | null;
  userId: string;
  index: TrackIndex;
}): Promise<KymoSetRecord> {
  const { containerId, trackId, channel, index } = input;
  const set = await findByKey(containerId, trackId, channel);
  if (!set) {
    throw new KymoSetNotFoundError();
  }
  // Before the state checks: they would answer for a set the user never saw.
  requireSameSet(set, input.expectedSetId);
  if (set.status === 'orphaned') {
    throw new KymoSetStateError(KYMO_ERROR_CODES.setOrphaned);
  }
  // A set whose orphaning was held back while the video was unsettled.
  const entry = requireTrack(index, trackId);
  requireRenderedGeometry(index, trackId, input.expectedGeometryHash);
  requireReadVersion(set, input.expectedVersion);

  const fromColumns = set.fingerprint.nColumns;
  const { count } = await prisma.kymographTrajectorySet.updateMany({
    where: { id: set.id, version: input.expectedVersion },
    data: {
      fingerprint: json(fingerprintFor(index, trackId)),
      status: 'ok',
      changedFrames: Prisma.DbNull,
      ...(fromColumns !== entry.nColumns
        ? {
            trajectories: json(
              rescaleTrajectories(set.trajectories, fromColumns, entry.nColumns)
            ),
          }
        : {}),
      version: { increment: 1 },
      updatedById: input.userId,
      updatedAt: new Date(),
    },
  });
  return afterWriteById(count, set.id);
}

/**
 * Gives an orphaned set to track `trackId`, for review: the frames whose
 * geometry differs from the set's baseline are listed, the points are rescaled
 * to the track's width, and the baseline frames stay until Accept or Save.
 */
export async function attachOrphan(input: {
  setId: string;
  trackId: string;
  expectedVersion: number;
  userId: string;
  index: TrackIndex;
}): Promise<KymoSetRecord> {
  const { trackId, index } = input;
  const set = await getSetById(input.setId);
  if (!set) {
    throw new KymoSetNotFoundError();
  }
  // Also a set listed under orphans only because its orphaning was held back
  // while the video was unsettled: a settled read decides first.
  if (set.status !== 'orphaned') {
    throw new KymoSetStateError(KYMO_ERROR_CODES.setNotOrphaned);
  }
  const entry = requireTrack(index, trackId);
  // An orphan keeps its trackId, so it still holds its own (container, track,
  // channel) key. Going back to that track once it is current again (its
  // polylines restored) is no conflict with itself: only ANOTHER set takes
  // the key. Found on real data (throwaway stack, 2026-12-03): the set was the
  // "holder" and the attach answered 409 KYMOGRAPH_SET_EXISTS.
  const holder = await findByKey(set.containerId, trackId, set.channel);
  if (holder && holder.id !== set.id) {
    throw new KymoSetConflictError(KYMO_ERROR_CODES.setExists, holder);
  }
  requireReadVersion(set, input.expectedVersion);

  const fp = set.fingerprint;
  let written: number;
  try {
    const result = await prisma.kymographTrajectorySet.updateMany({
      where: { id: set.id, version: input.expectedVersion, status: 'orphaned' },
      data: {
        trackId,
        status: 'needs_review',
        changedFrames: changedFramesBetween(
          fp.frames,
          rowHashesFor(index, trackId)
        ),
        fingerprint: json({ ...fp, nColumns: entry.nColumns }),
        trajectories: json(
          rescaleTrajectories(set.trajectories, fp.nColumns, entry.nColumns)
        ),
        version: { increment: 1 },
        updatedById: input.userId,
        updatedAt: new Date(),
      },
    });
    written = result.count;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new KymoSetConflictError(
        KYMO_ERROR_CODES.setExists,
        await findByKey(set.containerId, trackId, set.channel)
      );
    }
    throw error;
  }
  return afterWriteById(written, set.id);
}

/** Per container and channel: the sets that hold edits (ok or needs_review),
 *  the ones of those waiting for review, and the orphaned ones. A set whose
 *  orphaning is held back while the video is unsettled still counts as saved. */
export async function countSetsByContainer(
  projectId: string
): Promise<Map<string, Record<string, KymoSetCounts>>> {
  const groups = await prisma.kymographTrajectorySet.groupBy({
    by: ['containerId', 'channel', 'status'],
    where: { projectId },
    _count: { _all: true },
  });
  const byContainer = new Map<string, Map<string, KymoSetCounts>>();
  for (const group of groups) {
    let channels = byContainer.get(group.containerId);
    if (!channels) {
      channels = new Map();
      byContainer.set(group.containerId, channels);
    }
    let counts = channels.get(group.channel);
    if (!counts) {
      counts = { saved: 0, needsReview: 0, orphaned: 0 };
      channels.set(group.channel, counts);
    }
    const n = group._count._all;
    if (group.status === 'orphaned') {
      counts.orphaned += n;
    } else {
      counts.saved += n;
      if (group.status === 'needs_review') {
        counts.needsReview += n;
      }
    }
  }
  // Built from Maps, so that no channel name can reach an object's prototype.
  return new Map(
    [...byContainer].map(([containerId, channels]) => [
      containerId,
      Object.fromEntries(channels),
    ])
  );
}
