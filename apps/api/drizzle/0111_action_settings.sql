-- Action settings (docs/specs/actions.md, "Settings"): reminder days, the
-- escalation's days with a weekly count to the unit's managers, and the
-- effectiveness check required of a sentinel incident's and a High or
-- Extreme risk's actions. Written by hand, unnumbered; to be numbered and
-- registered. Every statement is safe to repeat.

-- 1. The weekly count's notification kind.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'actions_overdue_digest';--> statement-breakpoint

-- 2. The client's settings: one row, or none for the defaults.
CREATE TABLE IF NOT EXISTS "action_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"reminder_days" integer DEFAULT 7 NOT NULL,
	"escalate_after_days" integer DEFAULT 14 NOT NULL,
	"check_required_when_serious" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_settings_reminder_days" CHECK ("action_settings"."reminder_days" between 1 and 60),
	CONSTRAINT "action_settings_escalate_after_days" CHECK ("action_settings"."escalate_after_days" between 1 and 90)
);--> statement-breakpoint
ALTER TABLE "action_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "action_settings";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "action_settings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "action_settings" DROP CONSTRAINT IF EXISTS "action_settings_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "action_settings" ADD CONSTRAINT "action_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_settings" DROP CONSTRAINT IF EXISTS "action_settings_updated_by_fk";--> statement-breakpoint
ALTER TABLE "action_settings" ADD CONSTRAINT "action_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON action_settings TO trustline_app;--> statement-breakpoint

-- 3. The weekly count, claimed once per manager and week.
CREATE TABLE IF NOT EXISTS "action_digests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"week" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_digests_once_key" UNIQUE("tenant_id","user_id","week")
);--> statement-breakpoint
ALTER TABLE "action_digests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "action_digests";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "action_digests" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "action_digests" DROP CONSTRAINT IF EXISTS "action_digests_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "action_digests" ADD CONSTRAINT "action_digests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_digests" DROP CONSTRAINT IF EXISTS "action_digests_user_fk";--> statement-breakpoint
ALTER TABLE "action_digests" ADD CONSTRAINT "action_digests_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT ON action_digests TO trustline_app;--> statement-breakpoint

-- 4. Whether an action's effectiveness is to be checked, set when it is made.
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "check_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint

-- 5. The weekly count is about no one record, as the other digests.
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest')));
