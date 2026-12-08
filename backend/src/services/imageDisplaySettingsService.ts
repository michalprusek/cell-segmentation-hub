/**
 * The editor's Display panel as one user last left it on one image.
 *
 * Stored per user x DISPLAY SUBJECT: a still image is its own subject, a video
 * frame belongs to its container (`parentVideoId ?? id`), so all frames of a
 * video share one record and frame scrubbing never creates rows. Per user, as
 * OMERO keeps a RenderingDef per user per image: a sharee's adjustments never
 * replace what the owner sees.
 *
 * A view preference, not data: the last write wins and there is no version
 * column. The only race is one user in two tabs, and losing it reverts a view,
 * never an annotation, so failure pattern 24's compare-and-set does not apply.
 */
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../db/prismaClient';
import { logger } from '../utils/logger';
import * as SharingService from './sharingService';
import { isSafeChannelName } from './video/types';

/** The window of the image with no channel set (stills, single-channel
 *  videos). Mirrors the frontend's `FALLBACK_CHANNEL`. */
export const FALLBACK_WINDOW_KEY = '';

/** A bound on the row (256 windows of a 64-character name is ~30 KB, inside
 *  the 64 KiB a keepalive request may carry), not on how many channels a video
 *  may have: nothing caps that, so the editor never offers more than this
 *  (`persistableDisplay`) and a PUT cannot be refused for it. Mirrored by
 *  `MAX_STORED_WINDOWS` in src/lib/displaySettings.ts. */
export const MAX_STORED_WINDOWS = 256;

/** Sample values are 16-bit today; 32-bit is headroom, not a promise. */
export const MAX_SAMPLE_VALUE = 4_294_967_295;

const sample = z.number().int().min(0).max(MAX_SAMPLE_VALUE);

const windowSchema = z
  .object({ min: sample, max: sample })
  .strict()
  .refine(w => w.min <= w.max, { message: 'min must not exceed max' });

/** A channel name through the shared gate, or the fallback window's ''.
 *  The gate refuses `__proto__` and every other Object.prototype member: the
 *  frontend restores these keys into an object, where such a name would
 *  re-point its prototype instead of adding a key. */
const windowKey = z
  .string()
  .refine(k => k === FALLBACK_WINDOW_KEY || isSafeChannelName(k), {
    message: 'not a valid channel name',
  });

const percent = z.number().finite().min(0).max(200);

export const displaySettingsSchema = z
  .object({
    v: z.literal(1),
    brightness: percent,
    contrast: percent,
    activeWindowChannel: z
      .string()
      .refine(isSafeChannelName, { message: 'not a valid channel name' })
      .nullable(),
    windows: z
      .record(windowKey, windowSchema)
      .refine(w => Object.keys(w).length <= MAX_STORED_WINDOWS, {
        message: `at most ${MAX_STORED_WINDOWS} windows`,
      }),
  })
  .strict();

export type DisplaySettingsV1 = z.infer<typeof displaySettingsSchema>;

export interface DisplaySubject {
  status: 200 | 401 | 404;
  subjectId: string | null;
}

/**
 * Whose record a request for `imageId` addresses, and whether the user may
 * have one. A missing image and an image the user cannot see both answer 404,
 * so the endpoint does not reveal which ids exist. Access is asked through
 * `getProjectAccess`, which throws on a database failure (the route answers
 * 500): `hasProjectAccess` would answer that failure as "no access".
 */
export async function resolveDisplaySubject(
  userId: string | undefined,
  imageId: string
): Promise<DisplaySubject> {
  if (!userId) {
    return { status: 401, subjectId: null };
  }
  const image = await prisma.image.findUnique({
    where: { id: imageId },
    select: { id: true, projectId: true, parentVideoId: true },
  });
  if (!image) {
    return { status: 404, subjectId: null };
  }
  const { hasAccess } = await SharingService.getProjectAccess(
    image.projectId,
    userId
  );
  if (!hasAccess) {
    return { status: 404, subjectId: null };
  }
  return { status: 200, subjectId: image.parentVideoId ?? image.id };
}

/**
 * The stored settings, or nulls. A row that no longer passes the schema (an
 * older payload version, a hand edit) reads as nothing: the editor then opens
 * on the auto-fit, which is what the user would get without a row.
 */
export async function getDisplaySettings(
  userId: string,
  subjectId: string
): Promise<{ settings: DisplaySettingsV1 | null; updatedAt: Date | null }> {
  const row = await prisma.imageDisplaySettings.findUnique({
    where: { userId_imageId: { userId, imageId: subjectId } },
    select: { settings: true, updatedAt: true },
  });
  if (!row) {
    return { settings: null, updatedAt: null };
  }
  const parsed = displaySettingsSchema.safeParse(row.settings);
  if (!parsed.success) {
    logger.warn(
      'Stored display settings fail the schema; answering none',
      'ImageDisplaySettings',
      { userId, subjectId, issues: parsed.error.issues.length }
    );
    return { settings: null, updatedAt: null };
  }
  return { settings: parsed.data, updatedAt: row.updatedAt };
}

export async function saveDisplaySettings(
  userId: string,
  subjectId: string,
  settings: DisplaySettingsV1
): Promise<Date> {
  const json = settings as unknown as Prisma.InputJsonValue;
  const row = await prisma.imageDisplaySettings.upsert({
    where: { userId_imageId: { userId, imageId: subjectId } },
    create: { userId, imageId: subjectId, settings: json },
    update: { settings: json },
    select: { updatedAt: true },
  });
  return row.updatedAt;
}

/** Reset: forget the record, so the next visit is the auto-fit again.
 *  `deleteMany` makes a missing row a no-op rather than a P2025. */
export async function deleteDisplaySettings(
  userId: string,
  subjectId: string
): Promise<void> {
  await prisma.imageDisplaySettings.deleteMany({
    where: { userId, imageId: subjectId },
  });
}
