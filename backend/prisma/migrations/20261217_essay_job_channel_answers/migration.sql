-- Automated Essays asks a folder's channel questions after the upload and
-- before the run (status 'awaiting_channels'). The answers stay with the job
-- so every rerun repeats them; the open questions stay while the job waits.
-- See schema.prisma `EssayJob` and backend/src/services/essaysService.ts.
--
-- Both columns are nullable and never backfilled: a job from before the
-- questions asked nothing. "status" is TEXT without a CHECK constraint, so the
-- new state needs no change to it. Idempotent, like 20261006's essay_jobs.

-- AlterTable
ALTER TABLE "essay_jobs" ADD COLUMN IF NOT EXISTS "channelAnswers" JSONB;
ALTER TABLE "essay_jobs" ADD COLUMN IF NOT EXISTS "channelQuestions" JSONB;
