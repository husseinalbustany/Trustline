CREATE TYPE "public"."training_assignment_event_kind" AS ENUM('assigned', 'reason_added', 'due_changed', 'completed', 'withdrawn', 'reopened');--> statement-breakpoint
CREATE TYPE "public"."training_assignment_status" AS ENUM('open', 'completed', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."training_delivery" AS ENUM('classroom', 'on_the_job', 'online', 'blended');--> statement-breakpoint
CREATE TYPE "public"."training_note_kind" AS ENUM('assigned', 'due_changed', 'withdrawn', 'requirement_ended');--> statement-breakpoint
CREATE TYPE "public"."training_requirement_kind" AS ENUM('mandatory', 'recommended');--> statement-breakpoint
CREATE TYPE "public"."training_version_status" AS ENUM('draft', 'published', 'retired');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_assigned';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_due_soon';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_overdue';--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE 'training_version_published';--> statement-breakpoint
CREATE TABLE "job_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_roles_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "job_roles_tenant_id_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "job_roles_code_shape" CHECK ("job_roles"."code" ~ '^[a-z][a-z0-9_]{1,39}$')
);
--> statement-breakpoint
ALTER TABLE "job_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_assignment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"kind" "training_assignment_event_kind" NOT NULL,
	"from_value" text,
	"to_value" text,
	"note_id" uuid,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "training_assignment_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"status" "training_assignment_status" DEFAULT 'open' NOT NULL,
	"reasons" text[] NOT NULL,
	"requirement_id" uuid,
	"due_on" date NOT NULL,
	"original_due_on" date NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"assigned_by" uuid,
	"completed_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_why" text,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "training_assignments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_assignments_reasons" CHECK (cardinality("training_assignments"."reasons") >= 1 and "training_assignments"."reasons" <@ array['requirement', 'renewal', 'retraining', 'action', 'document_revised', 'manager']::text[]),
	CONSTRAINT "training_assignments_completed" CHECK (("training_assignments"."status" = 'completed') = ("training_assignments"."completed_at" is not null)),
	CONSTRAINT "training_assignments_withdrawn" CHECK (("training_assignments"."status" = 'withdrawn') = ("training_assignments"."withdrawn_at" is not null) and ("training_assignments"."withdrawn_at" is null) = ("training_assignments"."withdrawn_why" is null) and ("training_assignments"."withdrawn_why" is null or "training_assignments"."withdrawn_why" in ('left_requirement', 'left_organization', 'manager')))
);
--> statement-breakpoint
ALTER TABLE "training_assignments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_course_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	CONSTRAINT "training_course_documents_once_key" UNIQUE("tenant_id","course_id","document_id")
);
--> statement-breakpoint
ALTER TABLE "training_course_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_course_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" "training_version_status" DEFAULT 'draft' NOT NULL,
	"name" jsonb NOT NULL,
	"content" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"change_summary" jsonb,
	"retraining_needed" boolean DEFAULT false NOT NULL,
	"content_hash" text,
	"signature_id" uuid,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"retired_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_course_versions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_course_versions_number_key" UNIQUE("tenant_id","course_id","version"),
	CONSTRAINT "training_course_versions_version" CHECK ("training_course_versions"."version" >= 1),
	CONSTRAINT "training_course_versions_published" CHECK (("training_course_versions"."status" = 'draft') = ("training_course_versions"."published_at" is null) and ("training_course_versions"."published_at" is null) = ("training_course_versions"."content_hash" is null) and ("training_course_versions"."published_at" is null) = ("training_course_versions"."signature_id" is null) and ("training_course_versions"."published_at" is null) = ("training_course_versions"."published_by" is null)),
	CONSTRAINT "training_course_versions_hash_shape" CHECK ("training_course_versions"."content_hash" is null or "training_course_versions"."content_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "training_course_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_courses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" jsonb NOT NULL,
	"description" jsonb,
	"delivery" "training_delivery" NOT NULL,
	"owner_id" uuid NOT NULL,
	"owner_unit_id" uuid,
	"duration_minutes" integer NOT NULL,
	"renewal_months" integer,
	"renew_before_days" integer DEFAULT 60 NOT NULL,
	"retrain_within_days" integer DEFAULT 30 NOT NULL,
	"locales" text[] NOT NULL,
	"references" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_courses_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_courses_tenant_id_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "training_courses_code_shape" CHECK ("training_courses"."code" ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
	CONSTRAINT "training_courses_duration" CHECK ("training_courses"."duration_minutes" between 1 and 10000),
	CONSTRAINT "training_courses_renewal" CHECK ("training_courses"."renewal_months" is null or "training_courses"."renewal_months" between 1 and 120),
	CONSTRAINT "training_courses_renew_before" CHECK ("training_courses"."renew_before_days" between 1 and 365),
	CONSTRAINT "training_courses_retrain_within" CHECK ("training_courses"."retrain_within_days" between 1 and 365),
	CONSTRAINT "training_courses_locales" CHECK (cardinality("training_courses"."locales") >= 1)
);
--> statement-breakpoint
ALTER TABLE "training_courses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" "training_note_kind" NOT NULL,
	"text" text NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_notes_text" CHECK (length("training_notes"."text") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "training_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"assignment_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_reminders_once_key" UNIQUE("tenant_id","kind","assignment_id","due_on"),
	CONSTRAINT "training_reminders_kind" CHECK ("training_reminders"."kind" in ('due_soon', 'overdue'))
);
--> statement-breakpoint
ALTER TABLE "training_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"org_unit_id" uuid,
	"job_role_id" uuid,
	"kind" "training_requirement_kind" NOT NULL,
	"due_days" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"ended_note_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_requirements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_requirements_due_days" CHECK ("training_requirements"."due_days" between 1 and 365),
	CONSTRAINT "training_requirements_ended" CHECK ("training_requirements"."active" = ("training_requirements"."ended_at" is null))
);
--> statement-breakpoint
ALTER TABLE "training_requirements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"default_due_days" integer DEFAULT 30 NOT NULL,
	"renew_before_days" integer DEFAULT 60 NOT NULL,
	"escalate_after_days" integer DEFAULT 14 NOT NULL,
	"compliance_target" integer DEFAULT 90 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_settings_due_days" CHECK ("training_settings"."default_due_days" between 1 and 365),
	CONSTRAINT "training_settings_renew_days" CHECK ("training_settings"."renew_before_days" between 1 and 365),
	CONSTRAINT "training_settings_escalate_days" CHECK ("training_settings"."escalate_after_days" between 1 and 365),
	CONSTRAINT "training_settings_target" CHECK ("training_settings"."compliance_target" between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "training_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "user_job_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"job_role_id" uuid NOT NULL,
	"from_at" timestamp with time zone DEFAULT now() NOT NULL,
	"until_at" timestamp with time zone,
	"set_by" uuid,
	"ended_by" uuid,
	CONSTRAINT "user_job_roles_period" CHECK ("user_job_roles"."until_at" is null or "user_job_roles"."until_at" >= "user_job_roles"."from_at")
);
--> statement-breakpoint
ALTER TABLE "user_job_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_about_one_thing";--> statement-breakpoint
ALTER TABLE "signatures" DROP CONSTRAINT "signatures_subject_type";--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "training_assignment_id" uuid;--> statement-breakpoint
ALTER TABLE "job_roles" ADD CONSTRAINT "job_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignment_events" ADD CONSTRAINT "training_assignment_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignment_events" ADD CONSTRAINT "training_assignment_events_assignment_fk" FOREIGN KEY ("tenant_id","assignment_id") REFERENCES "public"."training_assignments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignment_events" ADD CONSTRAINT "training_assignment_events_note_fk" FOREIGN KEY ("tenant_id","note_id") REFERENCES "public"."training_notes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignment_events" ADD CONSTRAINT "training_assignment_events_actor_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignments" ADD CONSTRAINT "training_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignments" ADD CONSTRAINT "training_assignments_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignments" ADD CONSTRAINT "training_assignments_course_fk" FOREIGN KEY ("tenant_id","course_id") REFERENCES "public"."training_courses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignments" ADD CONSTRAINT "training_assignments_requirement_fk" FOREIGN KEY ("tenant_id","requirement_id") REFERENCES "public"."training_requirements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_assignments" ADD CONSTRAINT "training_assignments_assigned_by_fk" FOREIGN KEY ("tenant_id","assigned_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_documents" ADD CONSTRAINT "training_course_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_documents" ADD CONSTRAINT "training_course_documents_course_fk" FOREIGN KEY ("tenant_id","course_id") REFERENCES "public"."training_courses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_documents" ADD CONSTRAINT "training_course_documents_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "public"."documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_versions" ADD CONSTRAINT "training_course_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_versions" ADD CONSTRAINT "training_course_versions_course_fk" FOREIGN KEY ("tenant_id","course_id") REFERENCES "public"."training_courses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_versions" ADD CONSTRAINT "training_course_versions_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_versions" ADD CONSTRAINT "training_course_versions_published_by_fk" FOREIGN KEY ("tenant_id","published_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_course_versions" ADD CONSTRAINT "training_course_versions_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_owner_fk" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_owner_unit_fk" FOREIGN KEY ("tenant_id","owner_unit_id") REFERENCES "public"."org_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_notes" ADD CONSTRAINT "training_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_notes" ADD CONSTRAINT "training_notes_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_reminders" ADD CONSTRAINT "training_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_reminders" ADD CONSTRAINT "training_reminders_assignment_fk" FOREIGN KEY ("tenant_id","assignment_id") REFERENCES "public"."training_assignments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_requirements" ADD CONSTRAINT "training_requirements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_requirements" ADD CONSTRAINT "training_requirements_course_fk" FOREIGN KEY ("tenant_id","course_id") REFERENCES "public"."training_courses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_requirements" ADD CONSTRAINT "training_requirements_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_requirements" ADD CONSTRAINT "training_requirements_job_role_fk" FOREIGN KEY ("tenant_id","job_role_id") REFERENCES "public"."job_roles"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_requirements" ADD CONSTRAINT "training_requirements_ended_by_fk" FOREIGN KEY ("tenant_id","ended_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_requirements" ADD CONSTRAINT "training_requirements_ended_note_fk" FOREIGN KEY ("tenant_id","ended_note_id") REFERENCES "public"."training_notes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_requirements" ADD CONSTRAINT "training_requirements_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_settings" ADD CONSTRAINT "training_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_settings" ADD CONSTRAINT "training_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_job_roles" ADD CONSTRAINT "user_job_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_job_roles" ADD CONSTRAINT "user_job_roles_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_job_roles" ADD CONSTRAINT "user_job_roles_job_role_fk" FOREIGN KEY ("tenant_id","job_role_id") REFERENCES "public"."job_roles"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_job_roles" ADD CONSTRAINT "user_job_roles_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_job_roles" ADD CONSTRAINT "user_job_roles_ended_by_fk" FOREIGN KEY ("tenant_id","ended_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "training_assignment_events_assignment_idx" ON "training_assignment_events" USING btree ("tenant_id","assignment_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "training_assignments_one_open" ON "training_assignments" USING btree ("tenant_id","user_id","course_id") WHERE "training_assignments"."status" = 'open';--> statement-breakpoint
CREATE INDEX "training_assignments_course_idx" ON "training_assignments" USING btree ("tenant_id","course_id","status");--> statement-breakpoint
CREATE INDEX "training_assignments_due_idx" ON "training_assignments" USING btree ("tenant_id","due_on") WHERE "training_assignments"."status" = 'open';--> statement-breakpoint
CREATE INDEX "training_course_documents_document_idx" ON "training_course_documents" USING btree ("tenant_id","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "training_course_versions_one_draft" ON "training_course_versions" USING btree ("tenant_id","course_id") WHERE "training_course_versions"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "training_course_versions_one_published" ON "training_course_versions" USING btree ("tenant_id","course_id") WHERE "training_course_versions"."status" = 'published';--> statement-breakpoint
CREATE UNIQUE INDEX "training_requirements_once_key" ON "training_requirements" USING btree ("tenant_id","course_id",coalesce("org_unit_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("job_role_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "training_requirements"."active";--> statement-breakpoint
CREATE INDEX "training_requirements_course_idx" ON "training_requirements" USING btree ("tenant_id","course_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_job_roles_held_key" ON "user_job_roles" USING btree ("tenant_id","user_id","job_role_id") WHERE "user_job_roles"."until_at" is null;--> statement-breakpoint
CREATE INDEX "user_job_roles_job_role_idx" ON "user_job_roles" USING btree ("tenant_id","job_role_id") WHERE "user_job_roles"."until_at" is null;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_training_assignment_fk" FOREIGN KEY ("tenant_id","training_assignment_id") REFERENCES "public"."training_assignments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest')));--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version'));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "job_roles" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_assignment_events" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_assignments" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_course_documents" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_course_versions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_courses" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_notes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_requirements" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_settings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_job_roles" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);