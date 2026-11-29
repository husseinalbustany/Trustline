-- Security review 25 of training (docs/specs/training.md), L3 to L5: what
-- the database keeps of a training record, a job role's history and a
-- published course version. Written by hand, to be generated at the merge
-- (the schema part is in schema.ts). Every statement is safe to repeat.

-- 1. (L3) A record names a version of its own course.
ALTER TABLE "training_records" DROP CONSTRAINT IF EXISTS "training_records_version_fk";--> statement-breakpoint
ALTER TABLE "training_course_versions" DROP CONSTRAINT IF EXISTS "training_course_versions_course_key";--> statement-breakpoint
ALTER TABLE "training_course_versions" ADD CONSTRAINT "training_course_versions_course_key" UNIQUE("tenant_id","course_id","id");--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_version_fk" FOREIGN KEY ("tenant_id","course_id","version_id") REFERENCES "public"."training_course_versions"("tenant_id","course_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- 2. (L3) An assignment keeps its person, its course and its first due
-- day; it is completed only by a record of that person and that course; a
-- withdrawn one stays so; a completed one stays so, except that voiding
-- the record that completed it opens it again.
CREATE OR REPLACE FUNCTION "training_assignments_keep_shape"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
    OR NEW."course_id" IS DISTINCT FROM OLD."course_id"
    OR NEW."original_due_on" IS DISTINCT FROM OLD."original_due_on"
    OR NEW."assigned_at" IS DISTINCT FROM OLD."assigned_at"
    OR NEW."assigned_by" IS DISTINCT FROM OLD."assigned_by"
  THEN
    RAISE EXCEPTION 'an assignment keeps its person, course and first due day'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_assignments_fixed',
            TABLE = 'training_assignments';
  END IF;
  IF NEW."record_id" IS NOT NULL AND NEW."record_id" IS DISTINCT FROM OLD."record_id"
    AND NOT EXISTS (
      SELECT FROM "training_records" r
      WHERE r."id" = NEW."record_id" AND r."tenant_id" = NEW."tenant_id"
        AND r."user_id" = NEW."user_id" AND r."course_id" = NEW."course_id")
  THEN
    RAISE EXCEPTION 'an assignment is completed by a record of its person and course'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_assignments_own_record',
            TABLE = 'training_assignments';
  END IF;
  IF OLD."status" = 'completed' AND NEW."status" = 'open'
    AND NEW."record_id" IS NULL AND NEW."completed_at" IS NULL
    AND NEW."reasons" IS NOT DISTINCT FROM OLD."reasons"
    AND NEW."due_on" IS NOT DISTINCT FROM OLD."due_on"
    AND NEW."requirement_id" IS NOT DISTINCT FROM OLD."requirement_id"
    AND EXISTS (SELECT FROM "training_record_voids" v WHERE v."record_id" = OLD."record_id")
  THEN
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'open' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a completed or withdrawn assignment does not change'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_assignments_fixed',
            TABLE = 'training_assignments';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- 3. (L4) Who held a job role when: a row is ended once, and nothing else
-- of it changes.
CREATE OR REPLACE FUNCTION "user_job_roles_end_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
    OR NEW."job_role_id" IS DISTINCT FROM OLD."job_role_id"
    OR NEW."from_at" IS DISTINCT FROM OLD."from_at"
    OR NEW."set_by" IS DISTINCT FROM OLD."set_by"
    OR OLD."until_at" IS NOT NULL
    OR NEW."until_at" IS NULL
  THEN
    RAISE EXCEPTION 'a job role held is ended once, and nothing else of it changes'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'user_job_roles_fixed',
            TABLE = 'user_job_roles';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "user_job_roles_fixed"
  BEFORE UPDATE ON "user_job_roles"
  FOR EACH ROW EXECUTE FUNCTION "user_job_roles_end_once"();--> statement-breakpoint

-- 4. (L5) A course version keeps its course, number and author; what it
-- held when published is what it publishes (nothing of it changes in the
-- statement that publishes it), and never changes after; it is retired
-- once, with the day it was.
CREATE OR REPLACE FUNCTION "training_course_versions_keep_published"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."course_id" IS DISTINCT FROM OLD."course_id"
    OR NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  THEN
    RAISE EXCEPTION 'a course version keeps its course, number and author'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_fixed',
            TABLE = 'training_course_versions';
  END IF;
  IF (OLD."status" <> 'draft' OR NEW."status" <> 'draft') AND (
    NEW."name" IS DISTINCT FROM OLD."name"
    OR NEW."content" IS DISTINCT FROM OLD."content"
    OR NEW."links" IS DISTINCT FROM OLD."links"
    OR NEW."change_summary" IS DISTINCT FROM OLD."change_summary"
  ) THEN
    RAISE EXCEPTION 'a published course version does not change'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_fixed',
            TABLE = 'training_course_versions';
  END IF;
  IF OLD."status" <> 'draft' AND (
    NEW."retraining_needed" IS DISTINCT FROM OLD."retraining_needed"
    OR NEW."content_hash" IS DISTINCT FROM OLD."content_hash"
    OR NEW."signature_id" IS DISTINCT FROM OLD."signature_id"
    OR NEW."published_at" IS DISTINCT FROM OLD."published_at"
    OR NEW."published_by" IS DISTINCT FROM OLD."published_by"
  ) THEN
    RAISE EXCEPTION 'a published course version does not change'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_fixed',
            TABLE = 'training_course_versions';
  END IF;
  IF NEW."retired_at" IS DISTINCT FROM OLD."retired_at"
    AND NOT (OLD."status" = 'published' AND NEW."status" = 'retired' AND OLD."retired_at" IS NULL AND NEW."retired_at" IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a course version is retired once, when its status goes to retired'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_fixed',
            TABLE = 'training_course_versions';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'draft' AND NEW."status" = 'published')
    OR (OLD."status" = 'published' AND NEW."status" = 'retired')
  ) THEN
    RAISE EXCEPTION 'a course version''s status does not go that way'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_status_order',
            TABLE = 'training_course_versions';
  END IF;
  RETURN NEW;
END
$$;
