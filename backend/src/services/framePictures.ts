import { prisma } from '../db';
import { framePicturePath } from '../utils/channelPath';

/** The columns of an image that say which picture it shows. */
interface PictureRow {
  originalPath: string;
  parentVideoId?: string | null;
}

/**
 * What answers the storage key of the picture an image of `images` shows: its
 * own file, and on a gap of a sparse channel the frame that stands in for it.
 *
 * `originalPath` alone is the gap's own file, the constant fill the acquisition
 * software wrote there. It stays the path to use for WHERE a frame is: its
 * directory is the frame's index (`frameChannelPath`).
 */
export async function framePictures(
  images: readonly PictureRow[]
): Promise<(image: PictureRow) => string> {
  const videos = [
    ...new Set(images.flatMap(image => image?.parentVideoId || [])),
  ];
  const rows = videos.length
    ? await prisma.image.findMany({
        where: { id: { in: videos } },
        select: { id: true, channels: true },
      })
    : [];
  const channels = new Map(rows.map(row => [row.id, row.channels]));
  return image =>
    image.originalPath &&
    framePicturePath(
      image.originalPath,
      null,
      channels.get(image.parentVideoId ?? '')
    );
}
