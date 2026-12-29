/**
 * Video uploads that died with the previous process.
 *
 * `uploadVideoFromFile` creates the container row first ('pending_extraction')
 * and cleans up after its own failures, but nothing did when the process went
 * away under it (a deploy, an out-of-memory kill): the row stayed pending for
 * good, an empty card with its half-written frames on disk. Such an upload
 * cannot be resumed, as the answers of the upload dialog and the reference
 * files are not kept, so it ends as any failed one does: 'extraction_failed',
 * no frames, no files, and the user uploads the video again.
 *
 * Every pending container gets that, one card per unfinished position of a
 * multi-position ND2: the positions already finished are complete videos and
 * stay, and the cards say which ones are missing.
 */
import * as fs from 'fs/promises';
import { prisma } from '../db/prismaClient';
import { logger } from '../utils/logger';
import { videoContainerDir } from './videoUploadService';

const LOG_CONTEXT = 'InterruptedUploads';

/**
 * End every upload left pending. Answers how many.
 *
 * Call it BEFORE the server listens: from then on a pending row may be an
 * upload of this very process. That also needs one backend at a time (one
 * replica, strategy Recreate).
 */
export async function endInterruptedUploads(): Promise<number> {
  const pending = await prisma.image.findMany({
    where: {
      isVideoContainer: true,
      segmentationStatus: 'pending_extraction',
    },
    select: { id: true, projectId: true, name: true },
  });
  if (pending.length === 0) {
    return 0;
  }
  const ids = pending.map(c => c.id);
  // The status after the frames' rows: a crash in between is ended next time.
  await prisma.image.deleteMany({ where: { parentVideoId: { in: ids } } });
  await prisma.image.updateMany({
    where: { id: { in: ids }, segmentationStatus: 'pending_extraction' },
    data: { segmentationStatus: 'extraction_failed' },
  });
  for (const { id, projectId, name } of pending) {
    logger.warn('Video upload was interrupted by a restart', LOG_CONTEXT, {
      containerId: id,
      projectId,
      name,
    });
  }
  // Not awaited: gigabytes of frames must not hold up the start. Nothing else
  // writes under a failed container.
  void Promise.all(
    pending.map(({ id, projectId }) =>
      fs
        .rm(videoContainerDir(projectId, id), { recursive: true, force: true })
        .catch(error =>
          logger.error(
            'Files of an interrupted upload were not removed',
            error as Error,
            LOG_CONTEXT,
            { containerId: id }
          )
        )
    )
  );
  return pending.length;
}
