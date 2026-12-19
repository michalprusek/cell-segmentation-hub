/**
 * Who may read and write a project's kymographs: its owner and every user it
 * is shared with by an accepted share, the predicate of `hasProjectAccess`.
 * There is no project-type gate here: the frontend offers kymographs on
 * microtubule projects only.
 *
 * Every check answers a status for the route to send: 401 without a user,
 * 404 when the thing is missing, 403 when the user has no access to its
 * project. The row comes back only with a 200. A database failure is thrown
 * (the routes answer 500), which is why the predicate is asked through
 * `getProjectAccess`: `hasProjectAccess` answers a failure as no access, and
 * the owner would be told 403.
 */
import { prisma } from '../../db/prismaClient';
import * as SharingService from '../sharingService';
import { plausibleVideoScale } from '../export/mtScale';
import { getSetById, type KymoSetRecord } from './trajectorySetStore';

/** What the kymograph routes need of a video container. */
export interface KymoContainerRow {
  id: string;
  projectId: string;
  name: string;
  channels: unknown;
  pixelSizeUm: number | null;
  frameIntervalMs: number | null;
  /** `Image.frameTimesMs` (recorded clock, see video/frameClock.ts). */
  frameTimesMs: unknown;
  frameCount: number | null;
  updatedAt: Date;
}

export async function checkContainerAccess(
  userId: string | undefined,
  containerId: string
): Promise<{ status: 200 | 401 | 403 | 404; container: KymoContainerRow | null }> {
  if (!userId) {
    return { status: 401, container: null };
  }
  const row = await prisma.image.findUnique({
    where: { id: containerId },
    select: {
      id: true,
      projectId: true,
      name: true,
      isVideoContainer: true,
      channels: true,
      pixelSizeUm: true,
      frameIntervalMs: true,
      frameTimesMs: true,
      frameCount: true,
      updatedAt: true,
    },
  });
  // A frame or a still image is not a kymograph source: as missing as a row
  // that does not exist.
  if (!row || !row.isVideoContainer) {
    return { status: 404, container: null };
  }
  const { hasAccess } = await SharingService.getProjectAccess(
    row.projectId,
    userId
  );
  if (!hasAccess) {
    return { status: 403, container: null };
  }
  return {
    status: 200,
    container: {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      channels: row.channels,
      // The kymograph rule for a video's scale, as `loadKymographContainerRow`.
      pixelSizeUm: plausibleVideoScale(row.pixelSizeUm),
      frameIntervalMs: row.frameIntervalMs,
      frameTimesMs: row.frameTimesMs ?? null,
      frameCount: row.frameCount ?? null,
      updatedAt: row.updatedAt,
    },
  };
}

export async function checkProjectAccess(
  userId: string | undefined,
  projectId: string
): Promise<200 | 401 | 403 | 404> {
  if (!userId) {
    return 401;
  }
  // The predicate answers "no" for a project that does not exist as well,
  // so existence is asked first: a missing project is 404, not 403.
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) {
    return 404;
  }
  const { hasAccess } = await SharingService.getProjectAccess(
    projectId,
    userId
  );
  return hasAccess ? 200 : 403;
}

/** Access to a saved set is access to the project the SET belongs to. */
export async function checkSetAccess(
  userId: string | undefined,
  setId: string
): Promise<{ status: 200 | 401 | 403 | 404; set: KymoSetRecord | null }> {
  if (!userId) {
    return { status: 401, set: null };
  }
  const set = await getSetById(setId);
  if (!set) {
    return { status: 404, set: null };
  }
  const status = await checkProjectAccess(userId, set.projectId);
  return { status, set: status === 200 ? set : null };
}
