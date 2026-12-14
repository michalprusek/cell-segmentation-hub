/**
 * Enqueue-time check for models that REFUSE to run without a pixel size
 * (`MODELS_REQUIRING_PIXEL_SIZE`, today only MEDUSA). Resolves each image's
 * pixel size exactly as `requestSegmentation` does (frame's container → image
 * row → project, `resolveSegmentationPixelSizeUm`), so a refusal here and the
 * worker's refusal agree. Kept apart from `segmentationPixelSize.ts`, which is
 * deliberately free of Prisma.
 */
import { prisma } from '../db';
import { resolveSegmentationPixelSizeUm } from './segmentationPixelSize';

/** How many of `imageIds` (all in `projectId`) have no usable pixel size. */
export async function countImagesWithoutPixelSize(
  imageIds: readonly string[],
  projectId: string
): Promise<number> {
  if (imageIds.length === 0) {
    return 0;
  }
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { pixelSizeUm: true },
  });
  const images = await prisma.image.findMany({
    where: { id: { in: [...imageIds] }, projectId },
    select: { id: true, pixelSizeUm: true, parentVideoId: true },
  });
  const containerIds = [
    ...new Set(
      images
        .map(i => i.parentVideoId)
        .filter((v): v is string => typeof v === 'string')
    ),
  ];
  const containers =
    containerIds.length > 0
      ? await prisma.image.findMany({
          where: { id: { in: containerIds } },
          select: { id: true, pixelSizeUm: true },
        })
      : [];
  const containerScale = new Map(containers.map(c => [c.id, c.pixelSizeUm]));

  let missing = 0;
  for (const img of images) {
    const scale = resolveSegmentationPixelSizeUm({
      container: img.parentVideoId
        ? containerScale.get(img.parentVideoId)
        : null,
      image: img.pixelSizeUm,
      project: project?.pixelSizeUm,
    });
    if (scale === null) {
      missing++;
    }
  }
  return missing;
}
