-- Saved kymograph trajectory sets: one row per (video container, tracked
-- microtubule, channel), holding the trajectories a user kept or drew.
--
-- Hand-written and idempotent, like its predecessors and for the same reason:
-- the production schema has drifted from the migration history, so a
-- generated diff also proposes changes nobody intends (dropping real tables).
--
-- Ids are TEXT and timestamps TIMESTAMP(3), the repo's convention rather than
-- the design's uuid / timestamptz: the foreign-key targets projects.id and
-- images.id are TEXT. "updatedById" has no foreign key, like
-- projects."verifiedBy": deleting a user must not delete what they saved in
-- someone else's project.
--
-- JSON shapes: "trajectories" = KymoTrajectory[]; "fingerprint" =
-- { seedFrameIndex, nColumns, frames } (the geometry the set was saved on);
-- "changedFrames" = number[] or NULL; "detection" = KymoDetectionProvenance
-- or NULL.
--
-- Deploy: `prisma migrate deploy` from the NEW image BEFORE the backend is
-- recreated. Nothing on the start-up path reads this table. This folder sorts
-- before 20261201_segmentation_updated_at_monotonic, which production applies
-- before this one is deployed; the two touch disjoint objects.

CREATE TABLE IF NOT EXISTS "kymograph_trajectory_sets" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "containerId" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "trajectories" JSONB NOT NULL,
    "fingerprint" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "changedFrames" JSONB,
    "detection" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kymograph_trajectory_sets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "kymograph_trajectory_sets_container_track_channel_key"
  ON "kymograph_trajectory_sets"("containerId", "trackId", "channel");
CREATE INDEX IF NOT EXISTS "idx_kymo_set_project" ON "kymograph_trajectory_sets"("projectId");

DO $$
BEGIN
  ALTER TABLE "kymograph_trajectory_sets" ADD CONSTRAINT "kymograph_trajectory_sets_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "kymograph_trajectory_sets" ADD CONSTRAINT "kymograph_trajectory_sets_containerId_fkey"
    FOREIGN KEY ("containerId") REFERENCES "images"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE "kymograph_trajectory_sets" ADD CONSTRAINT "kymograph_trajectory_sets_status_check"
    CHECK ("status" IN ('ok', 'needs_review', 'orphaned'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
