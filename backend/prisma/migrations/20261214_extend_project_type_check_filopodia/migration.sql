-- Extend the projects.type CHECK constraint to allow 'filopodia' (MEDUSA).
--
-- `projects.type` is a plain Prisma `String` column, but it ALSO carries a
-- raw-SQL CHECK constraint (`projects_type_check`, introduced in
-- 20260425130000_add_project_type and last widened for 'neurite' in
-- 20260828_extend_project_type_check_neurite), which is invisible in
-- schema.prisma. Without this migration, creating or updating a project to the
-- restricted 'filopodia' workflow fails with a 23514 check_violation and the
-- API returns a 500.
--
-- Idempotent: the DROP uses IF EXISTS and the ADD re-creates the constraint
-- from the full list, so it may be applied by `prisma migrate deploy` or
-- directly with psql:
--
--   docker exec -i spheroseg-postgres psql -U spheroseg -d spheroseg \
--     < backend/prisma/migrations/20261214_extend_project_type_check_filopodia/migration.sql
--
-- Verify with:
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conname = 'projects_type_check';

ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_type_check";

ALTER TABLE "projects" ADD CONSTRAINT "projects_type_check"
  CHECK ("type" IN ('spheroid', 'spheroid_invasive', 'wound', 'sperm', 'microtubules', 'microcapsule', 'neurite', 'filopodia'));
