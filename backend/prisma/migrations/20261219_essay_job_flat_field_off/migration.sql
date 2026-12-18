-- Automated Assays divides a run's background-subtracted readouts by the
-- illumination (flat-field) profile built from its own solution channel: on
-- by default, off with options.flatField = false (backend/essays/module/
-- mt_pipeline/flat.py; the option is kept in runOptions, migration 20261218,
-- and read through essaysOptions.ts pickJobOptions).
--
-- Every job before this ran WITHOUT the correction (the worker did not have
-- it), so a rerun of one must not switch it on: its stored options get
-- flatField false. A job that already holds flatField keeps it. New jobs store
-- the resolved value. Data only, no column; idempotent (a second run finds
-- every row holding the key). A row whose runOptions is not an object (never
-- written by the backend) is left alone; pickJobOptions reads it as none.
--
-- Deploy window: a job the OLD backend submits after the new essays worker is
-- up but before this migration runs is corrected by that worker and still
-- marked false here; deploy the worker, migrate and recreate the backend
-- together.

UPDATE "essay_jobs"
SET "runOptions" = COALESCE("runOptions", '{}'::jsonb) || '{"flatField": false}'::jsonb
WHERE ("runOptions" IS NULL OR jsonb_typeof("runOptions") = 'object')
  AND ("runOptions" -> 'flatField') IS NULL;
