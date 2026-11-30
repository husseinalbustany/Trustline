-- Quality review 5 of training (docs/specs/training.md): expiry and
-- renewal (T3), the online part of a blended course (T8), signing closed
-- by the check (T13). Written by hand from schema.ts, to be generated at
-- the merge.
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_expiring';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_expired';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_overdue_digest';--> statement-breakpoint
CREATE TABLE "training_online_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"signature_id" uuid NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_online_parts_once_key" UNIQUE("tenant_id","user_id","version_id")
);
--> statement-breakpoint
ALTER TABLE "training_online_parts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_weekly_digests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"week" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_weekly_digests_once_key" UNIQUE("tenant_id","week"),
	CONSTRAINT "training_weekly_digests_week" CHECK ("training_weekly_digests"."week" ~ '^[0-9]{4}-W[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "training_weekly_digests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_about_one_thing";--> statement-breakpoint
ALTER TABLE "training_reminders" DROP CONSTRAINT "training_reminders_kind";--> statement-breakpoint
ALTER TABLE "training_sessions" ADD COLUMN "signing_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "training_online_parts" ADD CONSTRAINT "training_online_parts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_online_parts" ADD CONSTRAINT "training_online_parts_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_online_parts" ADD CONSTRAINT "training_online_parts_version_fk" FOREIGN KEY ("tenant_id","course_id","version_id") REFERENCES "public"."training_course_versions"("tenant_id","course_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_online_parts" ADD CONSTRAINT "training_online_parts_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_weekly_digests" ADD CONSTRAINT "training_weekly_digests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'training_overdue_digest')));--> statement-breakpoint
ALTER TABLE "training_reminders" ADD CONSTRAINT "training_reminders_kind" CHECK ("training_reminders"."kind" in ('due_soon', 'overdue', 'expiring_60', 'expiring_30', 'expiring_7', 'expired'));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_online_parts" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_weekly_digests" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Written once: an online part completed, a week escalated.
GRANT SELECT, INSERT ON training_online_parts TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_weekly_digests TO trustline_app;
--> statement-breakpoint
-- T8: the online part of a blended course is signed.
ALTER TABLE "signatures" DROP CONSTRAINT "signatures_subject_type";--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version', 'training_record', 'training_attendance', 'training_session', 'training_online_part'));
