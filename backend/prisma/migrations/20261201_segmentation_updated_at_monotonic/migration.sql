-- Every UPDATE of a segmentation row strictly advances "updatedAt".
--
-- "updatedAt" is the row's VERSION: the editor's save precondition
-- (expectedUpdatedAt) and every compare-and-set writer (the save and its
-- sibling propagation, the tracker write-back, delete-track / frame delete /
-- set-type) write `... WHERE "updatedAt" = <the value read>`. The column has
-- millisecond precision, so two writes in one millisecond, or a clock stepped
-- back, would leave the version unchanged and let a stale compare-and-set
-- still pass. The application stamps strictly advancing values on its own
-- conditional writes (segmentationVersion.ts); this trigger makes the same
-- hold for EVERY writer, including the unconditional ones (the ML result
-- upsert, propagation, static projection).
--
-- Hand-written and idempotent (CREATE OR REPLACE / DROP IF EXISTS), applied
-- with `prisma migrate deploy` before the backend is recreated.

CREATE OR REPLACE FUNCTION segmentations_advance_updated_at()
RETURNS trigger AS $$
BEGIN
  IF NEW."updatedAt" <= OLD."updatedAt" THEN
    NEW."updatedAt" := OLD."updatedAt" + interval '1 millisecond';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS segmentations_updated_at_monotonic ON "segmentations";

CREATE TRIGGER segmentations_updated_at_monotonic
  BEFORE UPDATE ON "segmentations"
  FOR EACH ROW
  EXECUTE FUNCTION segmentations_advance_updated_at();
