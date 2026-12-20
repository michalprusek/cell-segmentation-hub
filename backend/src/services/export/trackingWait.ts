/**
 * An export of a video whose cross-frame tracking is still to come waits for
 * it, so that it never comes out without track ids and growth rates while the
 * job reports success (tracking/trackingDebt.ts says why that happened).
 *
 * The wait is in the export job, on the server, not only in the dialog: a
 * dialog's gate misses a tab opened before this change, a tracking pass that
 * starts after the dialog was opened, and an export started by another
 * collaborator. Every look reads the database, so it holds across a restart
 * of anything but this job. The first look, and then one a minute, also kicks
 * a container that nobody in this process is moving (`resumeTrackingIfIdle`):
 * a pass lost with an earlier process, or a batch whose last frame was taken
 * off the queue. The wait therefore ends when each container is tracked or
 * failed; the ceiling is a backstop, not the expected way out.
 *
 * What a look costs: one indexed read of the debt table, and, on a kick of a
 * container nothing moves, the tracker's batch gate (every frame row of the
 * video). Looks back off from `EXPORT_TRACKING_POLL_MS` to
 * `EXPORT_TRACKING_MAX_POLL_MS`, and a change of a covered video's tracking
 * in this process (trackingEvents.ts) ends the sleep at once, so a sparse poll
 * does not delay the export when the tracking ends. The wait listens from
 * before its first read to its end, so a change between a read and the sleep
 * after it is not missed; a cancelled export's `signal` ends the sleep too.
 *
 * A container whose tracking failed does not hold the export: it is exported
 * as it is, and named in the job's result (`trackingFailed`), which the page
 * shows. Containers that owe nothing (every video before the debt table,
 * every project type the tracker does not run on) cost one query and no wait.
 */

import { prisma } from '../../db/prismaClient';
import { logger } from '../../utils/logger';
import { onTrackingStateChange } from '../tracking/trackingEvents';
import {
  readTrackingDebts,
  type TrackingDebt,
  type TrackingState,
} from '../tracking/trackingDebt';

/** Imported when a wait needs it, not with the export service: the tracker
 *  pulls the preview and kymograph services into every importer's graph. */
const resumeTrackingIfIdle = async (containerId: string): Promise<void> => {
  const tracker = await import('../tracking/trackerService');
  tracker.resumeTrackingIfIdle(containerId);
};

/** The first interval between two looks; each next one doubles, up to
 *  `EXPORT_TRACKING_MAX_POLL_MS`. */
export const EXPORT_TRACKING_POLL_MS = 5_000;

/** The longest interval between two looks. A change of tracking state in
 *  this process wakes the wait sooner; this bounds the delay only for a
 *  change nothing here announced. */
export const EXPORT_TRACKING_MAX_POLL_MS = 30_000;

/** How often the wait kicks a container nobody moves, as often as the
 *  backend's own sweep (server.ts): the batch gate it runs reads every frame
 *  row of the video, which is not worth doing on every look. */
export const EXPORT_TRACKING_RESUME_MS = 60_000;

/** The backstop. A 76-frame film took 6.8 min of vote and a minute of
 *  `/track` (2026-12-18); the vote grows with the frame count, the tracker's
 *  own timeout stops at 15 min, and a container whose frames are still being
 *  segmented waits for the queue too. Two hours is far past all of it. */
export const EXPORT_TRACKING_MAX_WAIT_MS = 2 * 60 * 60_000;

export interface TrackingWaitVideo {
  containerId: string;
  name: string;
  state: TrackingState;
}

/** At the root of an archive in which a covered video has no or incomplete
 *  track ids (`videoTrackingStatus`). */
export const VIDEO_TRACKING_STATUS_FILE = 'video_tracking_status.json';

type NamedVideo = { containerId: string; name: string };

/** The content of `VIDEO_TRACKING_STATUS_FILE`. */
export function videoTrackingStatus(
  failed: readonly NamedVideo[],
  stillOwed: readonly TrackingWaitVideo[]
): {
  trackingFailed: NamedVideo[];
  trackingStillOwed: NamedVideo[];
  note: string;
  generatedAt: string;
} {
  const pick = ({ containerId, name }: NamedVideo): NamedVideo => ({
    containerId,
    name,
  });
  return {
    trackingFailed: failed.map(pick),
    trackingStillOwed: stillOwed.map(pick),
    note:
      'trackingFailed: these videos are exported without track IDs (and, for ' +
      'microtubules, growth rates); segmenting any of their frames again ' +
      'tracks them again. trackingStillOwed: tracking of these videos started ' +
      'again while the export read its data; their track IDs may be ' +
      'incomplete. Export again once tracking has finished.',
    generatedAt: new Date().toISOString(),
  };
}

/** The export gave up waiting: the job fails with this message rather than
 *  export the videos without their tracks. */
export class ExportTrackingTimeoutError extends Error {
  constructor(readonly videos: readonly string[]) {
    super(
      `Tracking of ${videos.join(', ')} had not finished after ` +
        `${EXPORT_TRACKING_MAX_WAIT_MS / 60_000} min; export again once it has.`
    );
    this.name = 'ExportTrackingTimeoutError';
  }
}

const asVideo = (d: TrackingDebt): TrackingWaitVideo => ({
  containerId: d.containerId,
  name: d.name,
  state: d.state,
});

/**
 * The video containers an export covers: undefined for the whole project.
 * A selection names frames (and may name a container itself); a container is
 * covered when any of its frames is.
 */
export async function exportedContainerIds(
  projectId: string,
  selectedImageIds: readonly string[] | undefined
): Promise<string[] | undefined> {
  if (!selectedImageIds) {
    return undefined;
  }
  if (selectedImageIds.length === 0) {
    return [];
  }
  const rows = await prisma.image.findMany({
    where: { projectId, id: { in: [...selectedImageIds] } },
    select: { id: true, isVideoContainer: true, parentVideoId: true },
  });
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.parentVideoId) {
      ids.add(r.parentVideoId);
    } else if (r.isVideoContainer) {
      ids.add(r.id);
    }
  }
  return [...ids];
}

export interface TrackingWaitOptions {
  projectId: string;
  selectedImageIds: readonly string[] | undefined;
  /** Throws to end the wait (the job's cancellation check). Called before
   *  every look. */
  checkCancellation: () => void;
  /** The videos still owing tracking, on every look that finds some. */
  onWaiting: (videos: TrackingWaitVideo[]) => void;
  /** Aborted when the job is cancelled: ends a sleep at once, and the
   *  cancellation check then ends the wait. */
  signal?: AbortSignal;
  /** Seams for tests. `sleep` replaces the default one (which wakes on a
   *  tracking change or `signal`) and gets the containers being waited for. */
  sleep?: (ms: number, containerIds: readonly string[]) => Promise<void>;
  now?: () => number;
  resume?: (containerId: string) => unknown;
  pollMs?: number;
  maxPollMs?: number;
  resumeMs?: number;
  maxWaitMs?: number;
  /** The absolute time (ms, on `now`'s clock) past which the wait gives up.
   *  An export that waits more than once passes one deadline to every wait,
   *  so the job never holds its user's single export slot for more than
   *  `EXPORT_TRACKING_MAX_WAIT_MS` in all. Default: `maxWaitMs` from now. */
  deadline?: number;
}

export interface TrackingWaitResult {
  /** Whether any look found tracking still to come. */
  waited: boolean;
  /** Covered videos whose tracking failed: exported without track ids. */
  failed: TrackingWaitVideo[];
}

export interface TrackingChangeWatch {
  /** Call right before reading the debts: forgets the changes seen so far. */
  beginRead(): void;
  /** Sleeps `ms`, or less: returns at once when a watched container changed
   *  since `beginRead`, and ends early on such a change or on `signal`. */
  sleep(ms: number, containerIds: readonly string[]): Promise<void>;
  /** Stops listening. */
  close(): void;
}

/**
 * Listens for tracking changes from now until `close`. Until the first
 * `sleep` names the containers it waits for, a change of any container
 * counts (at worst one extra read of the debt table).
 */
export function watchTrackingChanges(
  signal?: AbortSignal
): TrackingChangeWatch {
  let watched: Set<string> | null = null;
  let changed = false;
  let wake: (() => void) | null = null;
  const unsubscribe = onTrackingStateChange(containerId => {
    if (watched === null || watched.has(containerId)) {
      changed = true;
      wake?.();
    }
  });
  return {
    beginRead(): void {
      changed = false;
    },
    sleep(ms: number, containerIds: readonly string[]): Promise<void> {
      watched = new Set(containerIds);
      if (changed || signal?.aborted) {
        return Promise.resolve();
      }
      return new Promise(resolve => {
        const done = (): void => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', done);
          wake = null;
          resolve();
        };
        const timer = setTimeout(done, ms);
        timer.unref?.();
        signal?.addEventListener('abort', done);
        wake = done;
      });
    },
    close(): void {
      unsubscribe();
      wake?.();
    },
  };
}

/** Waits until no video the export covers owes tracking ('pending' or
 *  'running'). Throws `ExportTrackingTimeoutError` past the ceiling, and
 *  whatever `checkCancellation` throws. */
export async function waitForExportTracking(
  options: TrackingWaitOptions
): Promise<TrackingWaitResult> {
  const {
    projectId,
    selectedImageIds,
    checkCancellation,
    onWaiting,
    signal,
    now = Date.now,
    resume = resumeTrackingIfIdle,
    pollMs = EXPORT_TRACKING_POLL_MS,
    maxPollMs = EXPORT_TRACKING_MAX_POLL_MS,
    resumeMs = EXPORT_TRACKING_RESUME_MS,
    maxWaitMs = EXPORT_TRACKING_MAX_WAIT_MS,
  } = options;
  const deadline = options.deadline ?? now() + maxWaitMs;

  // The debt table is read best-effort, like it is written (trackingDebt.ts):
  // when it cannot be read (the backend runs before its migration, or the
  // database blinks), the export goes on as it did before the table existed,
  // rather than every export of every project failing.
  let containerIds: string[] | undefined;
  try {
    // One query decides for nearly every export: a project with no debts at
    // all (no video, or no tracked video) never looks at its selection.
    if ((await readTrackingDebts(projectId)).length === 0) {
      return { waited: false, failed: [] };
    }
    containerIds = await exportedContainerIds(projectId, selectedImageIds);
  } catch (err) {
    debtsUnreadable(projectId, err);
    return { waited: false, failed: [] };
  }

  const watch = watchTrackingChanges(signal);
  const sleep =
    options.sleep ??
    ((ms: number, ids: readonly string[]): Promise<void> =>
      watch.sleep(ms, ids));
  try {
    let waited = false;
    let interval = pollMs;
    // When the last kick was; null: none yet, so the first look kicks.
    let kickedAt: number | null = null;
    for (;;) {
      checkCancellation();
      let debts: TrackingDebt[];
      watch.beginRead();
      try {
        debts = await readTrackingDebts(projectId, containerIds);
      } catch (err) {
        debtsUnreadable(projectId, err);
        return { waited, failed: [] };
      }
      const owing = debts.filter(d => d.state !== 'failed');
      if (owing.length === 0) {
        return {
          waited,
          failed: debts.filter(d => d.state === 'failed').map(asVideo),
        };
      }
      if (now() >= deadline) {
        throw new ExportTrackingTimeoutError(owing.map(d => d.name));
      }
      // Who moves each one on: the pass in flight, the armed re-run, the queue
      // (the batch gate waits for it), or the pass this starts. Not on every
      // look: a kick of a container nothing moves runs the batch gate.
      const t = now();
      if (kickedAt === null || t - kickedAt >= resumeMs) {
        kickedAt = t;
        for (const d of owing) {
          await resume(d.containerId);
        }
      }
      waited = true;
      onWaiting(owing.map(asVideo));
      // Never past the deadline: the look there gives up on time.
      await sleep(
        Math.max(0, Math.min(interval, deadline - t)),
        owing.map(d => d.containerId)
      );
      interval = Math.min(interval * 2, maxPollMs);
    }
  } finally {
    watch.close();
  }
}

function debtsUnreadable(projectId: string, err: unknown): void {
  logger.warn(
    'Video tracking debts unreadable; exporting without waiting for tracking',
    'TrackingWait',
    { projectId, error: err instanceof Error ? err.message : String(err) }
  );
}

/** The covered videos that owe tracking now: checked after the export has
 *  read its data, for a frame segmented between the wait and the read.
 *  None when the debt table cannot be read (see `waitForExportTracking`). */
export async function videosOwingTracking(
  projectId: string,
  selectedImageIds: readonly string[] | undefined
): Promise<TrackingWaitVideo[]> {
  let owing: TrackingDebt[];
  let containerIds: string[] | undefined;
  try {
    owing = (await readTrackingDebts(projectId)).filter(
      d => d.state !== 'failed'
    );
    if (owing.length === 0) {
      return [];
    }
    containerIds = await exportedContainerIds(projectId, selectedImageIds);
  } catch (err) {
    debtsUnreadable(projectId, err);
    return [];
  }
  const covered = containerIds ? new Set(containerIds) : null;
  return owing
    .filter(d => covered === null || covered.has(d.containerId))
    .map(asVideo);
}

/** The job's warning when tracking was still owed after the last read. */
export function trackingStillOwedWarning(
  videos: readonly TrackingWaitVideo[]
): string {
  return (
    `Tracking of ${videos.map(v => v.name).join(', ')} started again while ` +
    'this export read its data; its track IDs and growth rates may be ' +
    'incomplete. Export again once tracking has finished.'
  );
}
