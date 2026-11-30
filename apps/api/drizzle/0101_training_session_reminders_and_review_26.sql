-- Reminders about training sessions (docs/specs/training.md, "Expiry,
-- renewal and reminders"): the day before, and not signed off two days
-- after. Written by hand from schema.ts, to be generated at the merge.
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_session_tomorrow';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_session_not_signed_off';--> statement-breakpoint
CREATE TABLE "training_session_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_session_reminders_once_key" UNIQUE("tenant_id","kind","session_id","day"),
	CONSTRAINT "training_session_reminders_kind" CHECK ("training_session_reminders"."kind" in ('tomorrow', 'not_signed_off'))
);
--> statement-breakpoint
ALTER TABLE "training_session_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "training_session_reminders" ADD CONSTRAINT "training_session_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_reminders" ADD CONSTRAINT "training_session_reminders_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."training_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_session_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Each reminder is claimed once: written, never changed.
GRANT SELECT, INSERT ON training_session_reminders TO trustline_app;
--> statement-breakpoint

-- Security review 26 (training sessions), items 1, 2 and 6.
-- 1 and 2: a failure on a shared device names whose password was tried,
-- and is written before the check, then taken away when it was right.
ALTER TABLE "training_signing_failures" ADD COLUMN IF NOT EXISTS "attendee_id" uuid;--> statement-breakpoint
ALTER TABLE "training_signing_failures" DROP CONSTRAINT IF EXISTS "training_signing_failures_attendee_fk";--> statement-breakpoint
ALTER TABLE "training_signing_failures" ADD CONSTRAINT "training_signing_failures_attendee_fk" FOREIGN KEY ("tenant_id","attendee_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT DELETE ON training_signing_failures TO trustline_app;--> statement-breakpoint

-- 6: once a session is held or cancelled, its list and its attendance are
-- fixed in the database too. Deleting is refused to the application only:
-- a client's data deleted at the end of its contract takes them with it.
CREATE OR REPLACE FUNCTION "training_session_list_open"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  session uuid := CASE TG_OP WHEN 'DELETE' THEN OLD."session_id" ELSE NEW."session_id" END;
BEGIN
  IF TG_OP = 'DELETE' AND current_user <> 'trustline_app' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT FROM "training_sessions" s WHERE s."id" = session AND s."status" IN ('held', 'cancelled'))
    OR (TG_OP = 'UPDATE' AND NEW."session_id" IS DISTINCT FROM OLD."session_id")
  THEN
    RAISE EXCEPTION 'a held or cancelled session''s list and attendance do not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'training_session_list_fixed', TABLE = TG_TABLE_NAME;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "training_session_people_fixed"
  BEFORE INSERT OR UPDATE OR DELETE ON "training_session_people"
  FOR EACH ROW EXECUTE FUNCTION "training_session_list_open"();--> statement-breakpoint
CREATE OR REPLACE TRIGGER "training_attendance_fixed"
  BEFORE INSERT ON "training_attendance"
  FOR EACH ROW EXECUTE FUNCTION "training_session_list_open"();
