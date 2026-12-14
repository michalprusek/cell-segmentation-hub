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

/**
 * MEDUSA's own limits, mirrored from the ML service (`routes.py`:
 * `MEDUSA_PX_RANGE_UM`, `MEDUSA_MAX_CANON_PIXELS`; `encode.py`: `CANON_PX` and
 * its rounding). Checked here as well because a forced resegment deletes the
 * frame's segmentation when it is QUEUED: a frame the ML service would refuse
 * must be refused before that, or the refusal costs the user their edits.
 */
export const MEDUSA_PX_RANGE_UM: readonly [number, number] = [0.03, 0.3];
export const MEDUSA_MAX_CANON_PIXELS = 9_000_000;
export const MEDUSA_CANON_PX_UM = 0.09678;

/** Pixels of the frame after MEDUSA resamples it, rounded as `encode.py` does. */
export function medusaCanonicalPixels(
  width: number,
  height: number,
  pixelSizeUm: number
): number {
  const s = pixelSizeUm / MEDUSA_CANON_PX_UM;
  return Math.round(width * s) * Math.round(height * s);
}

export interface PixelSizeRefusals {
  /** No usable pixel size at all. */
  missing: number;
  /** MEDUSA only: pixel size outside `MEDUSA_PX_RANGE_UM`. */
  outOfRange: number;
  /** MEDUSA only: more than `MEDUSA_MAX_CANON_PIXELS` after resampling. */
  tooLarge: number;
}

/**
 * Every reason the ML service would refuse these images for want of a usable
 * pixel size; with `medusaLimits` also MEDUSA's range and canvas limits. A
 * frame whose width or height is not recorded is judged on the pixel size
 * alone (the ML service still checks the decoded frame).
 */
export async function countPixelSizeRefusals(
  imageIds: readonly string[],
  projectId: string,
  medusaLimits = true
): Promise<PixelSizeRefusals> {
  const out: PixelSizeRefusals = { missing: 0, outOfRange: 0, tooLarge: 0 };
  if (imageIds.length === 0) {
    return out;
  }
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { pixelSizeUm: true },
  });
  const images = await prisma.image.findMany({
    where: { id: { in: [...imageIds] }, projectId },
    select: {
      id: true,
      pixelSizeUm: true,
      parentVideoId: true,
      width: true,
      height: true,
    },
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

  for (const img of images) {
    const scale = resolveSegmentationPixelSizeUm({
      container: img.parentVideoId
        ? containerScale.get(img.parentVideoId)
        : null,
      image: img.pixelSizeUm,
      project: project?.pixelSizeUm,
    });
    if (scale === null) {
      out.missing++;
      continue;
    }
    if (!medusaLimits) {
      continue;
    }
    const [lo, hi] = MEDUSA_PX_RANGE_UM;
    if (scale < lo || scale > hi) {
      out.outOfRange++;
    } else if (
      img.width &&
      img.height &&
      medusaCanonicalPixels(img.width, img.height, scale) >
        MEDUSA_MAX_CANON_PIXELS
    ) {
      out.tooLarge++;
    }
  }
  return out;
}

/** The validation message for `refusals`, or null when nothing is refused. */
export function pixelSizeRefusalMessage(
  refusals: PixelSizeRefusals,
  requiredMessage: string
): string | null {
  const parts: string[] = [];
  if (refusals.missing > 0) {
    parts.push(`${requiredMessage} (${refusals.missing} image(s) without one)`);
  }
  if (refusals.outOfRange > 0) {
    const [lo, hi] = MEDUSA_PX_RANGE_UM;
    parts.push(
      `MEDUSA needs a pixel size between ${lo} and ${hi} µm/px (${refusals.outOfRange} image(s) outside it); check the pixel size`
    );
  }
  if (refusals.tooLarge > 0) {
    parts.push(
      `MEDUSA segments at most ${MEDUSA_MAX_CANON_PIXELS} pixels after resampling to ${MEDUSA_CANON_PX_UM} µm/px (${refusals.tooLarge} image(s) larger); crop the frames or check the pixel size`
    );
  }
  return parts.length > 0 ? parts.join('. ') : null;
}
