import { Prisma } from '@prisma/client';

// A standalone module so both the save path (segmentationService) and the
// tracker can import it: segmentationService loads the tracker lazily to avoid
// an import cycle, so the tracker must not import segmentationService.

/**
 * The `updatedAt` a compare-and-set write stamps: now, but strictly after
 * every version it read. `updatedAt` is the row's VERSION — the save
 * precondition and every conditional write compare it — and at millisecond
 * precision two writes in one millisecond (or a clock stepped back) could
 * otherwise leave it unchanged, letting a later compare-and-set against the
 * OLD value still pass. The database enforces the same for every writer
 * (trigger `segmentations_updated_at_monotonic`); computing it here as well
 * keeps the version a writer REPORTS equal to the one it stored.
 */
export function nextVersion(...read: Array<Date | null | undefined>): Date {
  // A read without a version contributes nothing (the column is NOT NULL and
  // always selected in production; the conditional writes that depend on it
  // require it separately).
  const after = read
    .filter((d): d is Date => d instanceof Date)
    .map(d => d.getTime() + 1);
  return new Date(Math.max(Date.now(), ...after));
}

/**
 * Postgres aborted the transaction because it lost against another writer: a
 * write conflict or a deadlock. The same situation as a row that moved, so it
 * is answered the same way instead of as a server error.
 *
 * Prisma documents P2034 for both, but 5.22 maps only the write conflict to
 * it. A deadlock arrives as an UNKNOWN request error with no code, and the
 * Postgres one only in its text (measured 2026-12-01, two transactions taking
 * two rows in opposite orders on Postgres 15).
 */
export function isWriteConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return err.code === 'P2034';
  }
  return (
    err instanceof Prisma.PrismaClientUnknownRequestError &&
    /PostgresError \{ code: "(40P01|40001)"/.test(err.message)
  );
}
