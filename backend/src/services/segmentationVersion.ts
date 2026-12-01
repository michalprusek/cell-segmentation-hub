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

