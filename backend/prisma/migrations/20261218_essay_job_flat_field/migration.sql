-- Whether an Automated Assays run divided its background-subtracted readouts
-- by the illumination (flat-field) profile built from its own solution
-- channel. Stored so Rerun replays the run's own choice. See
-- backend/essays/module/mt_pipeline/flat.py and essaysService.rerunJob.

-- AlterTable
ALTER TABLE "essay_jobs" ADD COLUMN "flatField" BOOLEAN;

-- Every run before this column existed ran WITHOUT the correction (the worker
-- did not have it), so a rerun of one must not switch it on. The new backend
-- writes the resolved value on every new row; a NULL can then only come from
-- the old backend in the minutes of a deploy after this migration, when the
-- new worker (deployed first) already runs with its default, which is on, and
-- NULL replays as "not sent", i.e. that same default.
UPDATE "essay_jobs" SET "flatField" = false WHERE "flatField" IS NULL;
