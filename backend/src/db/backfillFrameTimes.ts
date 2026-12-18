/**
 * Fill `Image.frameTimesMs` (the recorded time of every frame) for video
 * containers uploaded before the extractors stored it, from their original
 * ND2 / TIFF file. Dry run by default: it prints what it would write.
 *
 *   docker exec spheroseg-backend npx tsx src/db/backfillFrameTimes.ts
 *   docker exec -e APPLY=1 spheroseg-backend npx tsx src/db/backfillFrameTimes.ts
 *   docker exec -e CONTAINER_IDS=<id>,<id> -e APPLY=1 spheroseg-backend \
 *     npx tsx src/db/backfillFrameTimes.ts
 *   docker exec -e PROJECT_ID=<id> spheroseg-backend npx tsx src/db/backfillFrameTimes.ts
 *
 * Reads only metadata (`pythonHelpers/extract_metadata_only.py`), never the
 * pixels, and writes only `frameTimesMs`: `frameIntervalMs` stays as it is
 * (on the two films this was written for, the stored interval already equals
 * the median of the recorded steps). A container is written only when the file
 * gives exactly one valid time per frame of the container
 * (`validFrameTimesMs(times, frameCount)`), so a TIFF whose stack was read with
 * another frame count, or a multi-position ND2 (one clock per position; the
 * helper reports none), stays on the nominal clock. A position split from a
 * multi-position ND2 cannot be backfilled at all: the source ND2 is not kept
 * after the split, and the position's own `original.tif` is written without
 * OME `DeltaT` (`extract_nd2._save_position_tiff`). Only a re-upload gives it
 * the recorded clock; a multi-position upload made now stores one per
 * position. Containers that already
 * have times are not touched.
 *
 * After a write, every growth rate, kymograph velocity and duration of that
 * video is on the recorded clock (services/video/frameClock.ts). Stored
 * kymograph answers are keyed on the clock, so they are recomputed on the
 * next open; nothing else needs to be rerun.
 */

import { execFile } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import * as dotenv from 'dotenv';
import { Prisma, PrismaClient } from '@prisma/client';
import { logger } from '../utils/logger';
import { validFrameTimesMs } from '../services/video/frameClock';
import { pythonHelperEnv } from '../services/video/pythonHelperEnv';

dotenv.config();

const prisma = new PrismaClient();
const run = promisify(execFile);
const CTX = 'BackfillFrameTimes';

const HELPER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'services',
  'video',
  'pythonHelpers',
  'extract_metadata_only.py'
);

/** Metadata of a large ND2 is read in seconds; this only bounds a hang. */
const HELPER_TIMEOUT_MS = 10 * 60 * 1000;

function isTimedFile(originalPath: string): boolean {
  const lower = originalPath.toLowerCase();
  return (
    lower.endsWith('.nd2') || lower.endsWith('.tif') || lower.endsWith('.tiff')
  );
}

function listEnv(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

async function readTimes(absPath: string): Promise<unknown> {
  const interpreter = process.env.PYTHON_BIN || 'python3';
  const { stdout } = await run(interpreter, [HELPER, absPath], {
    env: pythonHelperEnv(),
    timeout: HELPER_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  const line = stdout.trim().split('\n').pop() ?? '';
  const parsed = JSON.parse(line) as { frameTimesMs?: unknown };
  return parsed.frameTimesMs;
}

async function main(): Promise<void> {
  const apply = process.env.APPLY === '1';
  const ids = listEnv('CONTAINER_IDS');
  const projectId = process.env.PROJECT_ID?.trim() || undefined;
  const uploadRoot = path.resolve(process.env.UPLOAD_DIR || './uploads');

  const containers = await prisma.image.findMany({
    where: {
      isVideoContainer: true,
      frameTimesMs: { equals: Prisma.AnyNull },
      ...(ids.length > 0 ? { id: { in: ids } } : {}),
      ...(projectId ? { projectId } : {}),
    },
    select: { id: true, name: true, originalPath: true, frameCount: true },
    orderBy: { createdAt: 'asc' },
  });

  const tally = { written: 0, wouldWrite: 0, skipped: 0, failed: 0 };
  for (const c of containers) {
    const tag = { containerId: c.id, name: c.name };
    if (!c.originalPath || !isTimedFile(c.originalPath)) {
      tally.skipped++;
      continue; // MP4 and friends record no acquisition times.
    }
    const absPath = path.resolve(uploadRoot, c.originalPath);
    if (!absPath.startsWith(uploadRoot + path.sep)) {
      logger.warn('Original path outside the upload root; skipped', CTX, tag);
      tally.skipped++;
      continue;
    }
    let raw: unknown;
    try {
      raw = await readTimes(absPath);
    } catch (error) {
      logger.warn('Metadata read failed; skipped', CTX, {
        ...tag,
        error: error instanceof Error ? error.message : String(error),
      });
      tally.failed++;
      continue;
    }
    const times = validFrameTimesMs(raw, c.frameCount ?? null);
    if (!times || c.frameCount == null || times.length !== c.frameCount) {
      logger.info('No usable per-frame times; stays nominal', CTX, {
        ...tag,
        frameCount: c.frameCount,
        timesRead: Array.isArray(raw) ? raw.length : null,
      });
      tally.skipped++;
      continue;
    }
    const steps = times.slice(1).map((t, i) => t - times[i]);
    const summary = {
      ...tag,
      frames: times.length,
      durationS: (times[times.length - 1] - times[0]) / 1000,
      maxStepS: Math.max(...steps) / 1000,
      minStepS: Math.min(...steps) / 1000,
    };
    if (!apply) {
      logger.info('Would write frame times (dry run)', CTX, summary);
      tally.wouldWrite++;
      continue;
    }
    await prisma.image.update({
      where: { id: c.id },
      data: { frameTimesMs: times },
    });
    logger.info('Wrote frame times', CTX, summary);
    tally.written++;
  }
  logger.info(
    apply
      ? 'Backfill done'
      : 'Dry run done; set APPLY=1 to write',
    CTX,
    { candidates: containers.length, ...tally }
  );
}

main()
  .catch(error => {
    logger.error(
      'Backfill failed',
      error instanceof Error ? error : new Error(String(error)),
      CTX
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
