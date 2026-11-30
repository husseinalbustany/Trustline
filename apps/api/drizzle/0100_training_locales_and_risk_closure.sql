-- Quality review 4 (R1, R2) and security review 25 of training (M4).
-- Written by hand from the generated statements (the schema part is in
-- schema.ts). Every statement is safe to repeat.

-- 1. (R1) Why a risk leaves the register: no longer exists, merged into
-- another risk, or treated to within tolerance. Null for closures made
-- before it was asked; "merged" exactly when a risk is named.
DO $$ BEGIN
  CREATE TYPE "public"."risk_close_basis" AS ENUM('no_longer_exists', 'merged', 'treated');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
ALTER TABLE "risks" ADD COLUMN IF NOT EXISTS "close_basis" "risk_close_basis";--> statement-breakpoint
ALTER TABLE "risks" DROP CONSTRAINT IF EXISTS "risks_close_basis_merged";--> statement-breakpoint
ALTER TABLE "risks" ADD CONSTRAINT "risks_close_basis_merged" CHECK ("risks"."close_basis" is null or ("risks"."close_basis" = 'merged') = ("risks"."merged_into_id" is not null));--> statement-breakpoint

-- 2. (R2) A proposal waiting 14 days: its unit's managers are reminded,
-- once.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'risk_proposal_waiting';--> statement-breakpoint
ALTER TABLE "risk_reminders" DROP CONSTRAINT IF EXISTS "risk_reminders_kind";--> statement-breakpoint
ALTER TABLE "risk_reminders" ADD CONSTRAINT "risk_reminders_kind" CHECK ("risk_reminders"."kind" in ('review_due', 'review_overdue', 'weekly_digest', 'step_overdue', 'acceptance_ending', 'proposal_waiting'));--> statement-breakpoint

-- 3. (M4) A course's languages are set per version: the draft holds them,
-- publishing checks it is complete in each and makes them the course's.
-- Each version takes those of its course until now.
ALTER TABLE "training_course_versions" ADD COLUMN IF NOT EXISTS "locales" text[];--> statement-breakpoint
UPDATE "training_course_versions" v SET "locales" = c."locales"
  FROM "training_courses" c
  WHERE c."id" = v."course_id" AND c."tenant_id" = v."tenant_id" AND v."locales" IS NULL;--> statement-breakpoint
ALTER TABLE "training_course_versions" ALTER COLUMN "locales" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "training_course_versions" DROP CONSTRAINT IF EXISTS "training_course_versions_locales";--> statement-breakpoint
ALTER TABLE "training_course_versions" ADD CONSTRAINT "training_course_versions_locales" CHECK (cardinality("training_course_versions"."locales") >= 1);--> statement-breakpoint

-- 4. (M4) A published version keeps its languages, as it keeps its texts (0094,
-- section 4, with "locales" added to what it holds).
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
    OR NEW."locales" IS DISTINCT FROM OLD."locales"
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
