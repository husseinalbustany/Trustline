-- Investigations, step 4: the report (docs/specs/investigations.md,
-- decision 14). Its draft on the investigation; each submission kept with
-- its content fixed and hashed, taken through the approval route
-- `investigation`, each decision signed. Written by hand from a generated
-- probe; unnumbered. Widens the same checks as
-- committee_minutes_signatures.sql, keeping its `committee_meeting`.
ALTER TYPE "public"."signature_meaning" ADD VALUE IF NOT EXISTS 'investigation_report_approved';--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE IF NOT EXISTS 'investigation_report_returned';--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."investigation_report_status" AS ENUM('in_review', 'approved', 'returned');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "summary" jsonb;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "findings" jsonb;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "conclusions" jsonb;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approval_routes" DROP CONSTRAINT IF EXISTS "approval_routes_subject";--> statement-breakpoint
ALTER TABLE "approval_routes" ADD CONSTRAINT "approval_routes_subject" CHECK ("approval_routes"."subject" in ('document', 'risk_acceptance', 'risk_closure', 'investigation'));--> statement-breakpoint
ALTER TABLE "approval_runs" DROP CONSTRAINT IF EXISTS "approval_runs_subject_type";--> statement-breakpoint
ALTER TABLE "approval_runs" ADD CONSTRAINT "approval_runs_subject_type" CHECK ("approval_runs"."subject_type" in ('document_version', 'risk_acceptance', 'risk', 'investigation_report'));--> statement-breakpoint
ALTER TABLE "signatures" DROP CONSTRAINT IF EXISTS "signatures_subject_type";--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version', 'training_record', 'training_attendance', 'training_session', 'training_online_part', 'committee_meeting', 'investigation_report'));--> statement-breakpoint
CREATE TABLE "investigation_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"content" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"submitted_by" uuid NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" uuid NOT NULL,
	"status" "investigation_report_status" DEFAULT 'in_review' NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "investigation_reports_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_reports_number_key" UNIQUE("tenant_id","investigation_id","number"),
	CONSTRAINT "investigation_reports_hash_shape" CHECK ("investigation_reports"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "investigation_reports_decided" CHECK (("investigation_reports"."status" = 'in_review') = ("investigation_reports"."decided_at" is null))
);--> statement-breakpoint
ALTER TABLE "investigation_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_reports" ADD CONSTRAINT "investigation_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_reports" ADD CONSTRAINT "investigation_reports_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_reports" ADD CONSTRAINT "investigation_reports_submitted_by_fk" FOREIGN KEY ("tenant_id","submitted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_reports" ADD CONSTRAINT "investigation_reports_run_fk" FOREIGN KEY ("tenant_id","run_id") REFERENCES "public"."approval_runs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_reports_one_in_review" ON "investigation_reports" USING btree ("tenant_id","investigation_id") WHERE "investigation_reports"."status" = 'in_review';--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_reports" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_reports TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("status", "decided_at") ON investigation_reports TO trustline_app;--> statement-breakpoint
-- The starting route (decision 14) for the clients that existed: one
-- approval step by the Quality officer role, where the client has that
-- built-in role and no investigation route yet. New clients get it from
-- ProvisioningService.ensureInvestigationRoute.
INSERT INTO approval_routes (tenant_id, name, subject)
SELECT r.tenant_id,
  '{"en": "Approval of an investigation report", "ar": "اعتماد تقرير تحقيق", "fr": "Approbation d’un rapport d’enquête"}'::jsonb,
  'investigation'
FROM roles r
WHERE r.code = 'quality_officer' AND r.is_system
  AND NOT EXISTS (SELECT FROM approval_routes a WHERE a.tenant_id = r.tenant_id AND a.subject = 'investigation');--> statement-breakpoint
INSERT INTO approval_route_steps (tenant_id, route_id, position, kind, assignee_role_id, due_in_days)
SELECT a.tenant_id, a.id, 1, 'approve', r.id, 7
FROM approval_routes a
JOIN roles r ON r.tenant_id = a.tenant_id AND r.code = 'quality_officer' AND r.is_system
WHERE a.subject = 'investigation'
  AND NOT EXISTS (SELECT FROM approval_route_steps s WHERE s.route_id = a.id);
