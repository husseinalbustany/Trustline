-- Investigations, step 5 (docs/specs/investigations.md, decisions 6 and 7):
-- notifications about an investigation (`investigation_id`) and their
-- kinds, the deadline reminders sent and the weekly count claimed; and the
-- reasons for moving a due day kept (security review 27, L1). Written by
-- hand from a generated probe; unnumbered. The kinds are compared as text
-- in the check, so they need not be committed before it is made.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'investigation_team_added';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'investigation_due_soon';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'investigation_overdue';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'investigation_step_assigned';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'investigation_decided';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'investigations_overdue_digest';--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "investigation_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_investigation_fk";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest')));--> statement-breakpoint
CREATE TABLE "investigation_due_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"from_on" date NOT NULL,
	"to_on" date NOT NULL,
	"reason" text NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investigation_due_changes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_due_changes_reason" CHECK (length("investigation_due_changes"."reason") between 1 and 2000)
);--> statement-breakpoint
ALTER TABLE "investigation_due_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"due_on" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investigation_reminders_once_key" UNIQUE("tenant_id","kind","investigation_id","due_on"),
	CONSTRAINT "investigation_reminders_kind" CHECK ("investigation_reminders"."kind" in ('due_soon', 'overdue'))
);--> statement-breakpoint
ALTER TABLE "investigation_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_weekly_digests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"week" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investigation_weekly_digests_once_key" UNIQUE("tenant_id","week"),
	CONSTRAINT "investigation_weekly_digests_week" CHECK ("investigation_weekly_digests"."week" ~ '^[0-9]{4}-W[0-9]{2}$')
);--> statement-breakpoint
ALTER TABLE "investigation_weekly_digests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_due_changes" ADD CONSTRAINT "investigation_due_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_due_changes" ADD CONSTRAINT "investigation_due_changes_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_due_changes" ADD CONSTRAINT "investigation_due_changes_changed_by_fk" FOREIGN KEY ("tenant_id","changed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_reminders" ADD CONSTRAINT "investigation_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_reminders" ADD CONSTRAINT "investigation_reminders_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_weekly_digests" ADD CONSTRAINT "investigation_weekly_digests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "investigation_due_changes_investigation_idx" ON "investigation_due_changes" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_due_changes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_weekly_digests" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_due_changes TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_reminders TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_weekly_digests TO trustline_app;
