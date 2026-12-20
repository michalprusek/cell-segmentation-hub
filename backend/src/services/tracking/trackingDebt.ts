/**
 * The cross-frame tracking a video container still owes, kept in the
 * database (`video_tracking`, one row per container) so that it survives a
 * backend restart, and told to every page open on the project.
 *
 * Why it exists: the temporal vote and the tracker run only after the last
 * frame of a video is segmented, and take minutes (76 frames: a 6.8 min vote
 * and the `/track` call, 2026-12-18). An export started in that window used to
 * complete without an error and without a single `trackId` or growth rate,
 * and nothing in the application said that tracking was still to come. The
 * tracker's own bookkeeping (`trackerService.ts`) is in memory: a restart in
 * the middle of a pass lost it, and with it the pass.
 *
 * The life of a row:
 *
 *   - `markTrackingOwed` when a frame's tracks go stale: the queue segmented
 *     it, or the editor re-segmented it. Created as 'pending'; on an existing
 *     row it moves `requestedAt` (and turns 'failed' back into 'pending').
 *   - `beginTrackingPass` when the tracker starts a pass on a complete batch:
 *     'running', and the `requestedAt` the pass covers.
 *   - `settleTracking` when the pass converged: the row is deleted, but only
 *     if `requestedAt` is still what the pass read (compare-and-set). A frame
 *     segmented during the pass keeps the debt, and the tracker runs again.
 *   - `setTrackingState(…, 'pending')` when the pass asks for a re-run,
 *     `'failed'` when it failed for good.
 *
 * No row means nothing is owed: every video segmented before this table, and
 * every project type the tracker does not give track ids
 * (`TRACKED_PROJECT_TYPES`), which therefore see no change at all.
 *
 * Every write here is best-effort for the caller that segments: a failure is
 * logged and the segmentation goes on (the export then behaves as before).
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prismaClient';
import { logger } from '../../utils/logger';
import { WebSocketService } from '../websocketService';
import {
  WebSocketEvent,
  type VideoTrackingStateData,
} from '../../types/websocket';
import { FILOPODIA_PROJECT_TYPE } from './filopodiaPolygons';
import { emitTrackingStateChange } from './trackingEvents';

export type TrackingState = 'pending' | 'running' | 'failed';

/** The project types whose videos the tracker gives track ids: microtubules
 *  (`/track`) and filopodia (MEDUSA, `/filopodia/track`). */
export const TRACKED_PROJECT_TYPES: ReadonlySet<string> = new Set([
  'microtubules',
  FILOPODIA_PROJECT_TYPE,
]);

export function tracksVideosOf(projectType: string | null | undefined): boolean {
  return projectType != null && TRACKED_PROJECT_TYPES.has(projectType);
}

export interface TrackingDebt {
  containerId: string;
  /** The container's name. */
  name: string;
  state: TrackingState;
  requestedAt: Date;
  updatedAt: Date;
}

const LOG = 'TrackingDebt';

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** Tell the pages open on the container's project. Never throws: the state is
 *  in the database, and a page that misses the event reads it from
 *  `GET /api/projects/:id/video-tracking`. */
async function announce(
  containerId: string,
  state: VideoTrackingStateData['state']
): Promise<void> {
  // An export waiting in this process wakes on it (trackingEvents.ts).
  emitTrackingStateChange(containerId, state);
  try {
    const container = await prisma.image.findUnique({
      where: { id: containerId },
      select: { projectId: true, name: true },
    });
    if (!container) {
      return;
    }
    let ws: WebSocketService | null;
    try {
      ws = WebSocketService.getInstance();
    } catch {
      // No socket server (a script, or start-up).
      ws = null;
    }
    const payload: VideoTrackingStateData = {
      projectId: container.projectId,
      containerId,
      name: container.name,
      state,
      at: new Date().toISOString(),
    };
    ws?.emitToProject(
      container.projectId,
      WebSocketEvent.VIDEO_TRACKING_STATE,
      payload
    );
  } catch (err) {
    logger.warn('Video tracking state not announced', LOG, {
      containerId,
      state,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * A frame of the container has stale tracks (the queue segmented it, or the
 * editor re-segmented it): the container owes a tracker pass. Call it before
 * scheduling the pass, and only for a container of a tracked project type.
 * Never throws.
 */
export async function markTrackingOwed(containerId: string): Promise<void> {
  try {
    const now = new Date();
    // A row that is waiting or running: the pass to come, or the next one
    // (its compare-and-set fails), covers this frame. Nothing to announce.
    const touched = await prisma.videoTracking.updateMany({
      where: { containerId, state: { not: 'failed' } },
      data: { requestedAt: now },
    });
    if (touched.count > 0) {
      return;
    }
    const retried = await prisma.videoTracking.updateMany({
      where: { containerId, state: 'failed' },
      data: { requestedAt: now, state: 'pending' },
    });
    if (retried.count === 0) {
      try {
        await prisma.videoTracking.create({
          data: { containerId, state: 'pending', requestedAt: now },
        });
      } catch (err) {
        // Two frames of one video finished at once and the other created it.
        if (!isUniqueViolation(err)) {
          throw err;
        }
        await prisma.videoTracking.updateMany({
          where: { containerId },
          data: { requestedAt: now },
        });
        return;
      }
    }
    await announce(containerId, 'pending');
  } catch (err) {
    logger.error(
      `Tracking debt of ${containerId} not recorded; an export will not wait for its tracks`,
      err as Error,
      LOG,
      { containerId }
    );
  }
}

/**
 * A pass starts on a complete batch. Marks the row 'running' and returns the
 * `requestedAt` the pass covers, or null when the container owes nothing (a
 * video from before this table): such a pass runs exactly as before.
 */
export async function beginTrackingPass(
  containerId: string
): Promise<Date | null> {
  const row = await prisma.videoTracking.findUnique({
    where: { containerId },
    select: { state: true, requestedAt: true },
  });
  if (!row) {
    return null;
  }
  if (row.state !== 'running') {
    await setTrackingState(containerId, 'running');
  }
  return row.requestedAt;
}

/** Moves the row to `state` (when there is one and it is elsewhere) and tells
 *  the project. */
export async function setTrackingState(
  containerId: string,
  state: TrackingState
): Promise<void> {
  const moved = await prisma.videoTracking.updateMany({
    where: { containerId, state: { not: state } },
    data: { state },
  });
  if (moved.count > 0) {
    await announce(containerId, state);
  }
}

/**
 * The pass that read `requestedAt` converged. Deletes the row when nothing
 * made the tracks stale since; returns false when something did (the row is
 * back to 'pending'), and the caller must track the container again.
 */
export async function settleTracking(
  containerId: string,
  requestedAt: Date
): Promise<boolean> {
  const gone = await prisma.videoTracking.deleteMany({
    where: { containerId, requestedAt },
  });
  if (gone.count > 0) {
    await announce(containerId, 'done');
    return true;
  }
  const row = await prisma.videoTracking.findUnique({
    where: { containerId },
    select: { containerId: true },
  });
  if (!row) {
    // Deleted with its container, or by another pass: nothing owed.
    return true;
  }
  await setTrackingState(containerId, 'pending');
  return false;
}

/** The container owes nothing any more whatever was requested (its frames
 *  are gone). */
export async function dropTrackingDebt(containerId: string): Promise<void> {
  const gone = await prisma.videoTracking.deleteMany({ where: { containerId } });
  if (gone.count > 0) {
    await announce(containerId, 'done');
  }
}

/**
 * The debts of a project's containers: all of them, or those of
 * `containerIds`.
 */
export async function readTrackingDebts(
  projectId: string,
  containerIds?: readonly string[]
): Promise<TrackingDebt[]> {
  if (containerIds && containerIds.length === 0) {
    return [];
  }
  const rows = await prisma.videoTracking.findMany({
    where: {
      container: { projectId },
      ...(containerIds ? { containerId: { in: [...containerIds] } } : {}),
    },
    select: {
      containerId: true,
      state: true,
      requestedAt: true,
      updatedAt: true,
      container: { select: { name: true } },
    },
    orderBy: { requestedAt: 'asc' },
  });
  return rows.map(r => ({
    containerId: r.containerId,
    name: r.container.name,
    state: r.state as TrackingState,
    requestedAt: r.requestedAt,
    updatedAt: r.updatedAt,
  }));
}

/** Every container that owes a pass and is not failed, in any project: what
 *  a backend start resumes. */
export async function readUnsettledTracking(): Promise<string[]> {
  const rows = await prisma.videoTracking.findMany({
    where: { state: { in: ['pending', 'running'] } },
    select: { containerId: true },
  });
  return rows.map(r => r.containerId);
}
