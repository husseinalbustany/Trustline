-- Investigations after security review 29 (M2) and quality review 7
-- (finding 2, decision 2). Written by hand from a generated probe;
-- unnumbered, to be numbered and registered. Every statement is safe to
-- repeat.

-- 1. A second alert for a sentinel event still without an investigation
-- once its deadline has passed: the alerts are kept per stage.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'sentinel_untracked_past_deadline';--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" ADD COLUMN IF NOT EXISTS "stage" text DEFAULT 'untracked' NOT NULL;--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" DROP CONSTRAINT IF EXISTS "investigation_sentinel_alerts_once_key";--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" DROP CONSTRAINT IF EXISTS "investigation_sentinel_alerts_stage_key";--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" ADD CONSTRAINT "investigation_sentinel_alerts_stage_key" UNIQUE("tenant_id","incident_id","stage");--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" DROP CONSTRAINT IF EXISTS "investigation_sentinel_alerts_stage";--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" ADD CONSTRAINT "investigation_sentinel_alerts_stage" CHECK ("investigation_sentinel_alerts"."stage" in ('untracked', 'past_deadline'));--> statement-breakpoint

-- 2. The sentinel days in force when an investigation first covered a
-- sentinel event, kept with it: a later change of the setting moves no
-- open investigation's deadline (security review 29, M2). Investigations
-- with a sentinel deadline before this keep the client's setting as it
-- stands now (45 without settings), read before the limit below; approved
-- and cancelled ones change no more.
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "sentinel_days" integer;--> statement-breakpoint
ALTER TABLE "investigations" DROP CONSTRAINT IF EXISTS "investigations_sentinel_days";--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_sentinel_days" CHECK ("investigations"."sentinel_days" is null or "investigations"."sentinel_days" between 1 and 365);--> statement-breakpoint
UPDATE "investigations" v SET "sentinel_days" = coalesce(s."sentinel_days", 45)
FROM "tenants" t LEFT JOIN "investigation_settings" s ON s."tenant_id" = t."id"
WHERE t."id" = v."tenant_id" AND v."sentinel_due_on" IS NOT NULL AND v."sentinel_days" IS NULL
  AND v."status" IN ('open', 'in_review');--> statement-breakpoint

-- 3. The sentinel days setting limited to 1 to 45 (quality review 7,
-- decision 2). A client set above 45 is brought to 45; its open
-- investigations keep the days stored with them above.
UPDATE "investigation_settings" SET "sentinel_days" = 45 WHERE "sentinel_days" > 45;--> statement-breakpoint
ALTER TABLE "investigation_settings" DROP CONSTRAINT IF EXISTS "investigation_settings_days";--> statement-breakpoint
ALTER TABLE "investigation_settings" ADD CONSTRAINT "investigation_settings_days" CHECK ("investigation_settings"."sentinel_days" between 1 and 45 and "investigation_settings"."other_days" between 1 and 365);--> statement-breakpoint

-- 4. The sentinel deadline never moves later while the investigation
-- covers a sentinel event: it may only come earlier, or be cleared when
-- none is left (security review 29, M2). The stored days, once set, do
-- not change.
CREATE OR REPLACE FUNCTION "public"."investigations_sentinel_deadline_kept"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD."sentinel_days" IS NOT NULL AND NEW."sentinel_days" IS DISTINCT FROM OLD."sentinel_days" THEN
    RAISE EXCEPTION 'investigation % keeps its sentinel days', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sentinel" AND OLD."sentinel_due_on" IS NOT NULL
     AND (NEW."sentinel_due_on" IS NULL OR NEW."sentinel_due_on" > OLD."sentinel_due_on") THEN
    RAISE EXCEPTION 'investigation % sentinel deadline cannot move later', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "investigations_sentinel_deadline_kept" ON "investigations";--> statement-breakpoint
CREATE TRIGGER "investigations_sentinel_deadline_kept" BEFORE UPDATE OF "sentinel", "sentinel_due_on", "sentinel_days" ON "investigations"
FOR EACH ROW EXECUTE FUNCTION "public"."investigations_sentinel_deadline_kept"();
