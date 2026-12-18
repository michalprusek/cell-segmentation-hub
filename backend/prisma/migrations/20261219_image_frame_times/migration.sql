-- The recorded acquisition time of every frame of a video container, in ms
-- from the start of the acquisition: a JSON array with one number per frame,
-- strictly increasing. A microscope does not acquire at its nominal interval:
-- on two real dynamic-microtubule ND2 files (2026-12-18) one step was 25.4 s
-- against a 5.0 s median and another 44.7 s against 4.0 s, so every rate
-- computed from `frameIntervalMs` x frame count was up to 11x too high there.
-- See backend/src/services/video/frameClock.ts, the one reader.
--
-- Nullable and NOT backfilled here: NULL means no per-frame clock, and every
-- consumer then uses `frameIntervalMs` exactly as before. Existing containers
-- can be filled from their original file with src/db/backfillFrameTimes.ts.
-- Idempotent, like 20261217.

-- AlterTable
ALTER TABLE "images" ADD COLUMN IF NOT EXISTS "frameTimesMs" JSONB;
