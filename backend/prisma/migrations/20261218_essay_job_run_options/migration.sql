-- Automated Essays keeps the options an upload sent (EssayJobOptions: the page
-- sends none, an API caller may) with the job, so the run that answering its
-- channel questions starts, and every rerun, gets them too. Before, a folder
-- that asked questions ran on defaults once answered. See schema.prisma
-- `EssayJob` and backend/src/services/essaysService.ts (pickJobOptions).
--
-- Nullable and never backfilled: a job from before had its options sent once,
-- at the upload, and its reruns were sent none. Idempotent, like 20261217.

-- AlterTable
ALTER TABLE "essay_jobs" ADD COLUMN IF NOT EXISTS "runOptions" JSONB;
