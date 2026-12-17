-- Whether an Automated Assays run divided its background-subtracted readouts
-- by the illumination (flat-field) profile built from its own solution
-- channel. Stored so Rerun replays the run's own choice. NULL on every row
-- created before the switch existed, and on a job submitted without the
-- option: replayed as absent, which is the worker's default (on). See
-- backend/essays/module/mt_pipeline/flat.py and essaysService.rerunJob.

-- AlterTable
ALTER TABLE "essay_jobs" ADD COLUMN "flatField" BOOLEAN;
