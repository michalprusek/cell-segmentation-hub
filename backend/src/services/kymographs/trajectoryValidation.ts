/**
 * Validation of kymograph trajectories a client sends: the body of a set save
 * and the trajectories of a 'measure' render. The set store runs it again
 * before it writes, so a stored set always passed it once.
 *
 * Points are [Image.frameIndex, kymograph column]. A frameIndex must be a row
 * of the kymograph (a frame of the video) at the time of the request. A set
 * stored earlier may still hold points on frames deleted since; the editor
 * drops those on load, because a save that kept them would fail here with
 * `frame_not_in_video`.
 *
 * The result is two nullable fields rather than a discriminated union: the
 * backend compiles with `strict: false`, which does not narrow unions.
 */
import {
  KYMO_LIMITS,
  KYMO_TRAJECTORY_SOURCES,
  type KymoPoint,
  type KymoTrajectory,
  type KymoTrajectoryInvalidDetails,
  type KymoTrajectoryInvalidReason,
  type KymoTrajectorySource,
} from '../../types/kymograph';

export class KymoTrajectoryInvalidError extends Error {
  readonly details: KymoTrajectoryInvalidDetails;

  constructor(details: KymoTrajectoryInvalidDetails) {
    super(
      `Invalid trajectory${details.trajectoryId ? ` ${details.trajectoryId}` : ''}: ${details.reason}`
    );
    this.name = 'KymoTrajectoryInvalidError';
    this.details = details;
  }
}

const ID_RE = new RegExp(KYMO_LIMITS.idPattern);
const SOURCES: ReadonlySet<string> = new Set(KYMO_TRAJECTORY_SOURCES);

function fail(
  trajectoryId: string | null,
  reason: KymoTrajectoryInvalidReason
): { value: null; error: KymoTrajectoryInvalidDetails } {
  return { value: null, error: { trajectoryId, reason } };
}

/**
 * Checks `value` against the rules below, in this order, trajectory by
 * trajectory; the first failure is the one reported.
 *
 * `trajectoryId` names the offending trajectory once its id has passed the id
 * check, and is null before that (not an array, too many, a bad id): an id
 * that failed the check names nothing and is not echoed back. A missing or
 * non-array `points` counts as no points.
 *
 * On success `value` is a copy holding only `id`, `source` and `points`, so a
 * key nobody validated is never stored.
 */
export function validateTrajectories(
  value: unknown,
  ctx: { frameIndices: ReadonlySet<number>; nColumns: number }
): {
  value: KymoTrajectory[] | null;
  error: KymoTrajectoryInvalidDetails | null;
} {
  if (!Array.isArray(value)) {
    return fail(null, 'not_an_array');
  }
  if (value.length > KYMO_LIMITS.maxTrajectoriesPerSet) {
    return fail(null, 'too_many_trajectories');
  }

  const maxColumn = ctx.nColumns - 1;
  const seen = new Set<string>();
  const out: KymoTrajectory[] = [];

  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return fail(null, 'bad_id');
    }
    const { id, source, points } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      return fail(null, 'bad_id');
    }
    if (seen.has(id)) {
      return fail(id, 'duplicate_id');
    }
    seen.add(id);

    if (typeof source !== 'string' || !SOURCES.has(source)) {
      return fail(id, 'bad_source');
    }

    // Both length checks come before any point is looked at, so an oversized
    // list is refused without walking it.
    if (!Array.isArray(points) || points.length < 2) {
      return fail(id, 'too_few_points');
    }
    if (points.length > KYMO_LIMITS.maxPointsPerTrajectory) {
      return fail(id, 'too_many_points');
    }

    const kept: KymoPoint[] = [];
    let previousFrame: number | null = null;
    for (const point of points) {
      if (
        !Array.isArray(point) ||
        point.length !== 2 ||
        !Number.isFinite(point[0]) ||
        !Number.isInteger(point[0]) ||
        !Number.isFinite(point[1])
      ) {
        return fail(id, 'bad_point');
      }
      const frameIndex = point[0] as number;
      const column = point[1] as number;
      if (!ctx.frameIndices.has(frameIndex)) {
        return fail(id, 'frame_not_in_video');
      }
      if (previousFrame !== null && frameIndex <= previousFrame) {
        return fail(id, 'frames_not_increasing');
      }
      if (column < 0 || column > maxColumn) {
        return fail(id, 'column_out_of_range');
      }
      previousFrame = frameIndex;
      kept.push([frameIndex, column]);
    }

    out.push({ id, source: source as KymoTrajectorySource, points: kept });
  }

  return { value: out, error: null };
}

const DETECTION_KEYS = [
  'intensityWidth',
  'kymobutlerWeights',
  'minIntensityMinusBg',
];
const MAX_WEIGHTS_NAME = 32;

/**
 * True for null, or for an object with exactly the keys of
 * KymoDetectionProvenance: `kymobutlerWeights` a string of at most 32
 * characters or null, `intensityWidth` an integer 1..50 (the range the render
 * accepts), `minIntensityMinusBg` a finite number >= 0.
 */
export function isValidDetection(value: unknown): boolean {
  if (value === null) {
    return true;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (
    keys.length !== DETECTION_KEYS.length ||
    keys.some((k, i) => k !== DETECTION_KEYS[i])
  ) {
    return false;
  }
  const { kymobutlerWeights, intensityWidth, minIntensityMinusBg } = record;
  if (
    kymobutlerWeights !== null &&
    (typeof kymobutlerWeights !== 'string' ||
      kymobutlerWeights.length > MAX_WEIGHTS_NAME)
  ) {
    return false;
  }
  if (
    typeof intensityWidth !== 'number' ||
    !Number.isInteger(intensityWidth) ||
    intensityWidth < 1 ||
    intensityWidth > 50
  ) {
    return false;
  }
  return (
    typeof minIntensityMinusBg === 'number' &&
    Number.isFinite(minIntensityMinusBg) &&
    minIntensityMinusBg >= 0
  );
}
