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
import {
  KYMO_ERROR_CODES,
  type KymoDetectionProvenance,
  type KymoSetDto,
  type KymoSetStatus,
  type KymoTrajectory,
} from '../../types/kymograph';
import { rowHashesFor, type TrackEntry, type TrackIndex } from './trackIndex';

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
      | typeof KYMO_ERROR_CODES.setExists,
    /** The set as it is now, or null when none exists. */
    readonly current: KymoSetRecord | null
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
