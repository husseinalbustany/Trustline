-- Security review of the compliance calendar's checks recorded later
-- (docs/specs/compliance-calendar.md, decisions 12 and 13): H1, M1, L1, L2.
--
-- 1. Each occurrence keeps the day it was scheduled and the check's
--    frequency then, never changed: moving its due day (PATCH nextDueOn)
--    no longer opens recording later, nor hides lateness in the on-time
--    figures. Existing occurrences: their due day now (no move was ever
--    recorded) and their check's frequency now. The backfill writes only
--    these two new columns; the trigger that keeps a signed occurrence
--    final is paused for that statement alone, in this transaction.
-- 2. A trigger holds what the application already checks: the schedule is
--    never changed, a check recorded later is never open, and its day is
--    before the day it was recorded, on the client's calendar.
-- Additive. The application role's table-wide grants (0129) cover the new
-- columns. Safe to repeat.
ALTER TABLE "control_check_occurrences" ADD COLUMN IF NOT EXISTS "scheduled_on" date;--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD COLUMN IF NOT EXISTS "scheduled_frequency_months" integer;--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DISABLE TRIGGER "control_check_occurrence_signed_is_final";--> statement-breakpoint
UPDATE "control_check_occurrences" o
SET "scheduled_on" = coalesce(o."scheduled_on", o."due_on"),
    "scheduled_frequency_months" = coalesce(o."scheduled_frequency_months", c."frequency_months")
FROM "control_checks" c
WHERE c."id" = o."check_id" AND c."tenant_id" = o."tenant_id"
  AND (o."scheduled_on" IS NULL OR o."scheduled_frequency_months" IS NULL);--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ENABLE TRIGGER "control_check_occurrence_signed_is_final";--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ALTER COLUMN "scheduled_on" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ALTER COLUMN "scheduled_frequency_months" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DROP CONSTRAINT IF EXISTS "control_check_occurrences_scheduled_frequency";--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD CONSTRAINT "control_check_occurrences_scheduled_frequency" CHECK ("control_check_occurrences"."scheduled_frequency_months" between 1 and 60);--> statement-breakpoint
-- The day recorded is read on the client's calendar (its time zone), as
-- the application reads it: exact, where UTC would refuse a check recorded
-- just after midnight east of Greenwich. SECURITY DEFINER to read the
-- client's time zone whatever the role; search_path fixed.
CREATE OR REPLACE FUNCTION "public"."control_check_occurrence_schedule"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  zone text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."scheduled_on" IS DISTINCT FROM OLD."scheduled_on"
      OR NEW."scheduled_frequency_months" IS DISTINCT FROM OLD."scheduled_frequency_months") THEN
    RAISE EXCEPTION 'control check occurrence % keeps the day it was scheduled', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."recorded_late" AND NEW."status" = 'open' THEN
    RAISE EXCEPTION 'control check occurrence % is recorded later but open', NEW."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."performed_on" IS NOT NULL THEN
    SELECT t."time_zone" INTO zone FROM "tenants" t WHERE t."id" = NEW."tenant_id";
    IF NEW."performed_at" IS NULL
       OR NEW."performed_on" >= (NEW."performed_at" AT TIME ZONE coalesce(zone, 'UTC'))::date THEN
      RAISE EXCEPTION 'control check occurrence % is recorded later on or before the day it was performed', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."control_check_occurrence_schedule"() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS "control_check_occurrence_schedule" ON "control_check_occurrences";--> statement-breakpoint
CREATE TRIGGER "control_check_occurrence_schedule" BEFORE INSERT OR UPDATE ON "control_check_occurrences" FOR EACH ROW EXECUTE FUNCTION "public"."control_check_occurrence_schedule"();
