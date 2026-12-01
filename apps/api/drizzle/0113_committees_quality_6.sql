-- Quality review 6, C1, C2, C3 and C5 (docs/specs/committees.md): minutes that
-- stall are reminded, a sending back says why, real attendance and a quorum,
-- names frozen into signed minutes, how often a committee meets. Written by
-- hand, unnumbered; to be numbered and registered. Safe to repeat.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_minutes_not_sent';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_minutes_signature_due';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_minutes_returned';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_not_met';--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest', 'committee_minutes_not_sent', 'committee_minutes_signature_due', 'committee_minutes_returned', 'committee_not_met')));--> statement-breakpoint

-- C5, C2, C1: a committee's frequency, quorum and reminder days.
ALTER TABLE "committees" ADD COLUMN IF NOT EXISTS "frequency" text;--> statement-breakpoint
ALTER TABLE "committees" ADD COLUMN IF NOT EXISTS "quorum" integer;--> statement-breakpoint
ALTER TABLE "committees" ADD COLUMN IF NOT EXISTS "minutes_due_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "committees" ADD COLUMN IF NOT EXISTS "signature_due_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "committees" DROP CONSTRAINT IF EXISTS "committees_frequency";--> statement-breakpoint
ALTER TABLE "committees" ADD CONSTRAINT "committees_frequency" CHECK ("committees"."frequency" is null or "committees"."frequency" in ('monthly', 'bimonthly', 'quarterly', 'half_yearly', 'yearly'));--> statement-breakpoint
ALTER TABLE "committees" DROP CONSTRAINT IF EXISTS "committees_quorum";--> statement-breakpoint
ALTER TABLE "committees" ADD CONSTRAINT "committees_quorum" CHECK ("committees"."quorum" is null or "committees"."quorum" between 1 and 200);--> statement-breakpoint
ALTER TABLE "committees" DROP CONSTRAINT IF EXISTS "committees_due_days";--> statement-breakpoint
ALTER TABLE "committees" ADD CONSTRAINT "committees_due_days" CHECK ("committees"."minutes_due_days" between 1 and 90 and "committees"."signature_due_days" between 1 and 90);--> statement-breakpoint

-- C2, C1, C3 on a meeting.
ALTER TABLE "committee_meetings" ADD COLUMN IF NOT EXISTS "quorum_required" integer;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD COLUMN IF NOT EXISTS "returned_comment" text;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD COLUMN IF NOT EXISTS "returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD COLUMN IF NOT EXISTS "returned_by" uuid;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD COLUMN IF NOT EXISTS "signed_content" jsonb;--> statement-breakpoint
ALTER TABLE "committee_meetings" DROP CONSTRAINT IF EXISTS "committee_meetings_returned_by_fk";--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_returned_by_fk" FOREIGN KEY ("tenant_id","returned_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- C2: absent, without apologies.
ALTER TABLE "committee_meeting_attendees" DROP CONSTRAINT IF EXISTS "committee_meeting_attendees_status";--> statement-breakpoint
ALTER TABLE "committee_meeting_attendees" ADD CONSTRAINT "committee_meeting_attendees_status" CHECK ("committee_meeting_attendees"."status" in ('present', 'apologies', 'absent'));--> statement-breakpoint

-- C1: the reminders of a meeting by kind.
ALTER TABLE "committee_meeting_reminders" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'tomorrow' NOT NULL;--> statement-breakpoint
ALTER TABLE "committee_meeting_reminders" DROP CONSTRAINT IF EXISTS "committee_meeting_reminders_once_key";--> statement-breakpoint
ALTER TABLE "committee_meeting_reminders" ADD CONSTRAINT "committee_meeting_reminders_once_key" UNIQUE("tenant_id","meeting_id","kind","day");--> statement-breakpoint
ALTER TABLE "committee_meeting_reminders" DROP CONSTRAINT IF EXISTS "committee_meeting_reminders_kind";--> statement-breakpoint
ALTER TABLE "committee_meeting_reminders" ADD CONSTRAINT "committee_meeting_reminders_kind" CHECK ("committee_meeting_reminders"."kind" in ('tomorrow', 'minutes_not_sent', 'signature_due'));--> statement-breakpoint

-- C5: a committee not met, told once per day it fell due.
CREATE TABLE IF NOT EXISTS "committee_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"committee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "committee_reminders_once_key" UNIQUE("tenant_id","committee_id","kind","day"),
	CONSTRAINT "committee_reminders_kind" CHECK ("committee_reminders"."kind" in ('not_met'))
);
--> statement-breakpoint
ALTER TABLE "committee_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "committee_reminders";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_reminders" DROP CONSTRAINT IF EXISTS "committee_reminders_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "committee_reminders" ADD CONSTRAINT "committee_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_reminders" DROP CONSTRAINT IF EXISTS "committee_reminders_committee_fk";--> statement-breakpoint
ALTER TABLE "committee_reminders" ADD CONSTRAINT "committee_reminders_committee_fk" FOREIGN KEY ("tenant_id","committee_id") REFERENCES "public"."committees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT ON committee_reminders TO trustline_app;--> statement-breakpoint

-- C2: in attendance, without being a member.
CREATE TABLE IF NOT EXISTS "committee_meeting_guests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"user_id" uuid,
	"name" text,
	CONSTRAINT "committee_meeting_guests_who" CHECK (("committee_meeting_guests"."user_id" is null) <> ("committee_meeting_guests"."name" is null)),
	CONSTRAINT "committee_meeting_guests_name" CHECK ("committee_meeting_guests"."name" is null or length("committee_meeting_guests"."name") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "committee_meeting_guests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "committee_meeting_guests";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_meeting_guests" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_meeting_guests" DROP CONSTRAINT IF EXISTS "committee_meeting_guests_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "committee_meeting_guests" ADD CONSTRAINT "committee_meeting_guests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meeting_guests" DROP CONSTRAINT IF EXISTS "committee_meeting_guests_meeting_fk";--> statement-breakpoint
ALTER TABLE "committee_meeting_guests" ADD CONSTRAINT "committee_meeting_guests_meeting_fk" FOREIGN KEY ("tenant_id","meeting_id") REFERENCES "public"."committee_meetings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meeting_guests" DROP CONSTRAINT IF EXISTS "committee_meeting_guests_user_fk";--> statement-breakpoint
ALTER TABLE "committee_meeting_guests" ADD CONSTRAINT "committee_meeting_guests_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON committee_meeting_guests TO trustline_app;--> statement-breakpoint
-- Frozen with the minutes, as the attendees are.
CREATE OR REPLACE TRIGGER "committee_meeting_guests_fixed"
  BEFORE INSERT OR UPDATE OR DELETE ON "committee_meeting_guests"
  FOR EACH ROW EXECUTE FUNCTION "committee_minutes_open"();
