import type { Prisma } from '@prisma/client';
import type { ChannelMeta } from './video/types';

/**
 * A video's channel list as it is NOW, its row locked until `tx` ends.
 *
 * The list is one JSON value that adding, removing and renaming a channel and
 * the playback range all rewrite whole. Written from a list read earlier, it
 * undoes whatever another of them wrote in between: adding a channel aligns for
 * minutes first.
 */
export async function lockChannels(
  tx: Prisma.TransactionClient,
  videoId: string
): Promise<ChannelMeta[]> {
  await tx.$queryRaw`SELECT id FROM images WHERE id = ${videoId} FOR UPDATE`;
  const video = await tx.image.findUnique({
    where: { id: videoId },
    select: { channels: true },
  });
  return Array.isArray(video?.channels)
    ? (video.channels as unknown as ChannelMeta[])
    : [];
}

/** Writes the list back, in the transaction that locked it. */
export async function writeChannels(
  tx: Prisma.TransactionClient,
  videoId: string,
  channels: readonly ChannelMeta[]
): Promise<void> {
  await tx.image.update({
    where: { id: videoId },
    data: { channels: channels as unknown as Prisma.InputJsonValue },
  });
}
