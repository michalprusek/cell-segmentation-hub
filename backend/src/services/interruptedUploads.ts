/**
 * Video uploads that died with the previous process.
 *
 * `uploadVideoFromFile` creates the container row first ('pending_extraction')
 * and cleans up after its own failures, but nothing did when the process went
 * away under it (a deploy, an out-of-memory kill): the row stayed pending for
 * good and its half-written frames stayed on disk. Such an upload cannot be
 * resumed, as the answers of the upload dialog and the reference files are not
 * kept, so it ends as any failed one does: 'extraction_failed', no frames, no
 * files, and the user uploads the video again. Nobody sees the row (the gallery
 * lists frames, not containers); the browser that was uploading says it failed.
 *
 * Every pending container gets that, also each unfinished position of a
 * multi-position ND2: the positions already finished are complete videos and
 * stay.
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
  let ended = 0;
  for (const { id, projectId, name } of pending) {
    // Taken and emptied in one step, and only while it is still pending:
    // should another backend be finishing the upload after all, its finished
    // video keeps its frames and, below, its files.
    const taken = await prisma.$transaction(async tx => {
      const { count } = await tx.image.updateMany({
        where: { id, segmentationStatus: 'pending_extraction' },
        data: { segmentationStatus: 'extraction_failed' },
      });
      if (count === 0) {
        return false;
      }
      await tx.image.deleteMany({ where: { parentVideoId: id } });
      return true;
    });
    if (taken) {
      ended++;
      logger.warn('Video upload was interrupted by a restart', LOG_CONTEXT, {
        containerId: id,
        projectId,
        name,
      });
    }
  }
  // Of every failed upload, not only of those just ended: one whose files could
  // not be removed, or whose removal a restart cut off, gets another go. A
  // failed container has no files of value and nothing writes under it.
  const failed = await prisma.image.findMany({
    where: { isVideoContainer: true, segmentationStatus: 'extraction_failed' },
    select: { id: true, projectId: true },
  });
  // Not awaited: gigabytes of frames must not hold up the start.
  void Promise.all(
    failed.map(({ id, projectId }) =>
      fs
        .rm(videoContainerDir(projectId, id), { recursive: true, force: true })
        .catch(error =>
          logger.error(
            'Files of a failed upload were not removed',
            error as Error,
            LOG_CONTEXT,
            { containerId: id }
          )
        )
    )
  );
  return ended;
}
