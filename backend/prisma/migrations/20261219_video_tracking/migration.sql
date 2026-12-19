-- Cross-frame tracking a video container still owes (microtubule and
-- filopodia videos): a row from the first frame the queue (or the editor's
-- re-segment) segments until the tracker converges, 'failed' when a pass
-- failed. An export waits for the
-- containers it covers while their row is 'pending' or 'running', so it never
-- comes out without track ids (backend/src/services/tracking/trackingDebt.ts).
--
-- A new table, so the migration can be deployed under a running backend: the
-- old code never reads it, and no row means nothing owed, which is how every
-- existing video is treated. Not a column of "images": the container row's
-- updatedAt keys the kymograph cache and preview paths. Idempotent.

-- CreateTable
CREATE TABLE IF NOT EXISTS "video_tracking" (
    "containerId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "video_tracking_pkey" PRIMARY KEY ("containerId")
);

-- AddForeignKey
DO $$
BEGIN
    ALTER TABLE "video_tracking" ADD CONSTRAINT "video_tracking_containerId_fkey" FOREIGN KEY ("containerId") REFERENCES "images"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
