-- The actions engine for every source (docs/specs/actions.md, "The actions
-- module" and "Incidents"): the new sources at once, so that no module
-- alters the enum again: `incident`, `investigation`, `committee` and
-- `standalone` (an improvement idea tied to no record). Written by hand;
-- registered at the merge. Every statement is safe to repeat.

-- 1. The sources.
ALTER TYPE "public"."action_source" ADD VALUE IF NOT EXISTS 'incident';--> statement-breakpoint
ALTER TYPE "public"."action_source" ADD VALUE IF NOT EXISTS 'investigation';--> statement-breakpoint
ALTER TYPE "public"."action_source" ADD VALUE IF NOT EXISTS 'committee';--> statement-breakpoint
ALTER TYPE "public"."action_source" ADD VALUE IF NOT EXISTS 'standalone';--> statement-breakpoint

-- 2. A column for each source that is a record. The keys of the
-- investigation's, the committee meeting's and its minute item's columns
-- are a separate migration, registered after the ones that make their
-- tables (`investigations`, `committee_meetings`, `committee_minute_items`).
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "incident_id" uuid;--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "investigation_id" uuid;--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "committee_meeting_id" uuid;--> statement-breakpoint
-- As an assessment's action names its row: the minute item it arose from.
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "committee_item_id" uuid;--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_incident_fk";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "actions_incident_idx" ON "actions" USING btree ("tenant_id","incident_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "actions_investigation_idx" ON "actions" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "actions_committee_meeting_idx" ON "actions" USING btree ("tenant_id","committee_meeting_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "actions_committee_item_idx" ON "actions" USING btree ("tenant_id","committee_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "actions_unit_idx" ON "actions" USING btree ("tenant_id","org_unit_id","status");--> statement-breakpoint

-- 3. Exactly the column of its source; a standalone action has none. As
-- text: the new values are added in this same migration.
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_source_column";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_source_column" CHECK (
  ("actions"."source_type"::text = 'risk') = ("actions"."risk_id" is not null)
  and ("actions"."source_type"::text = 'assessment') = ("actions"."assessment_id" is not null)
  and ("actions"."assessment_row_id" is null or "actions"."assessment_id" is not null)
  and ("actions"."source_type"::text = 'incident') = ("actions"."incident_id" is not null)
  and ("actions"."source_type"::text = 'investigation') = ("actions"."investigation_id" is not null)
  and ("actions"."source_type"::text = 'committee') = ("actions"."committee_meeting_id" is not null)
  and ("actions"."committee_item_id" is null or "actions"."committee_meeting_id" is not null));--> statement-breakpoint

-- 4. An action keeps its source, whichever column holds it (0080's rule,
-- with the new columns).
CREATE OR REPLACE FUNCTION "actions_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."reference" IS DISTINCT FROM OLD."reference"
    OR NEW."source_type" IS DISTINCT FROM OLD."source_type"
    OR NEW."risk_id" IS DISTINCT FROM OLD."risk_id"
    OR NEW."assessment_id" IS DISTINCT FROM OLD."assessment_id"
    OR NEW."assessment_row_id" IS DISTINCT FROM OLD."assessment_row_id"
    OR NEW."incident_id" IS DISTINCT FROM OLD."incident_id"
    OR NEW."investigation_id" IS DISTINCT FROM OLD."investigation_id"
    OR NEW."committee_meeting_id" IS DISTINCT FROM OLD."committee_meeting_id"
    OR NEW."committee_item_id" IS DISTINCT FROM OLD."committee_item_id"
    OR NEW."original_due_on" IS DISTINCT FROM OLD."original_due_on"
    OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  THEN
    RAISE EXCEPTION 'an action keeps its reference, source, author and first due day'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'actions_history_kept',
            TABLE = 'actions';
  END IF;
  RETURN NEW;
END
$$;
