-- Investigations, step 2: the analysis (docs/specs/investigations.md,
-- decisions 8 to 12): the timeline, notes, chains of 5 Whys, the fishbone's
-- categories and the causes. Entries are taken off, never deleted.
CREATE TYPE "public"."investigation_cause_class" AS ENUM('none', 'contributing', 'root');--> statement-breakpoint
CREATE TYPE "public"."investigation_note_kind" AS ENUM('interview', 'evidence', 'observation', 'meeting');--> statement-breakpoint
CREATE TYPE "public"."investigation_timeline_source" AS ENUM('statement', 'record', 'observation');--> statement-breakpoint
CREATE TABLE "investigation_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"code" text,
	"name" jsonb,
	"position" integer NOT NULL,
	CONSTRAINT "investigation_categories_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_categories_named" CHECK (("investigation_categories"."code" is null) <> ("investigation_categories"."name" is null)),
	CONSTRAINT "investigation_categories_code" CHECK ("investigation_categories"."code" is null or "investigation_categories"."code" in ('people', 'tasks', 'equipment', 'environment', 'organization', 'communication', 'person_served')),
	CONSTRAINT "investigation_categories_removed" CHECK (("investigation_categories"."removed_at" is null) = ("investigation_categories"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_causes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"category_id" uuid,
	"chain_id" uuid,
	"text" jsonb NOT NULL,
	"classification" "investigation_cause_class" DEFAULT 'none' NOT NULL,
	CONSTRAINT "investigation_causes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_causes_removed" CHECK (("investigation_causes"."removed_at" is null) = ("investigation_causes"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_causes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"kind" "investigation_note_kind" NOT NULL,
	"text" jsonb NOT NULL,
	"evidence_reference" text,
	"corrected_at" timestamp with time zone,
	"corrected_by" uuid,
	"correction_reason" text,
	CONSTRAINT "investigation_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_notes_corrected" CHECK (("investigation_notes"."corrected_at" is null) = ("investigation_notes"."corrected_by" is null) and ("investigation_notes"."corrected_at" is null) = ("investigation_notes"."correction_reason" is null)),
	CONSTRAINT "investigation_notes_one_language" CHECK (("investigation_notes"."text" ? 'en')::int + ("investigation_notes"."text" ? 'ar')::int + ("investigation_notes"."text" ? 'fr')::int = 1 and "investigation_notes"."text" - 'en' - 'ar' - 'fr' = '{}'::jsonb),
	CONSTRAINT "investigation_notes_reference" CHECK ("investigation_notes"."evidence_reference" is null or length("investigation_notes"."evidence_reference") between 1 and 500),
	CONSTRAINT "investigation_notes_removed" CHECK (("investigation_notes"."removed_at" is null) = ("investigation_notes"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_timeline" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"precision" text NOT NULL,
	"text" jsonb NOT NULL,
	"source" "investigation_timeline_source" NOT NULL,
	CONSTRAINT "investigation_timeline_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_timeline_precision" CHECK ("investigation_timeline"."precision" in ('day', 'minute')),
	CONSTRAINT "investigation_timeline_removed" CHECK (("investigation_timeline"."removed_at" is null) = ("investigation_timeline"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_timeline" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_why_chains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"problem" jsonb NOT NULL,
	"whys" jsonb NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "investigation_why_chains_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_why_chains_count" CHECK (jsonb_array_length("investigation_why_chains"."whys") between 1 and 7),
	CONSTRAINT "investigation_why_chains_removed" CHECK (("investigation_why_chains"."removed_at" is null) = ("investigation_why_chains"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."investigation_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_chain_fk" FOREIGN KEY ("tenant_id","chain_id") REFERENCES "public"."investigation_why_chains"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_corrected_by_fk" FOREIGN KEY ("tenant_id","corrected_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_categories_code_key" ON "investigation_categories" USING btree ("tenant_id","investigation_id","code") WHERE "investigation_categories"."code" is not null and "investigation_categories"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "investigation_causes_investigation_idx" ON "investigation_causes" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE INDEX "investigation_notes_investigation_idx" ON "investigation_notes" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE INDEX "investigation_timeline_investigation_idx" ON "investigation_timeline" USING btree ("tenant_id","investigation_id","at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_categories" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_causes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_notes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_timeline" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_why_chains" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_timeline TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("at", "precision", "text", "source", "updated_at", "removed_at", "removed_by", "revision") ON investigation_timeline TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_notes TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("text", "evidence_reference", "corrected_at", "corrected_by", "correction_reason", "updated_at", "removed_at", "removed_by", "revision") ON investigation_notes TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_why_chains TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("problem", "whys", "position", "updated_at", "removed_at", "removed_by", "revision") ON investigation_why_chains TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_categories TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("name", "position", "updated_at", "removed_at", "removed_by", "revision") ON investigation_categories TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_causes TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("category_id", "chain_id", "text", "classification", "updated_at", "removed_at", "removed_by", "revision") ON investigation_causes TO trustline_app;--> statement-breakpoint
-- The starting categories of the fishbone (decision 11) for the
-- investigations opened before this step; new ones get them when opened.
INSERT INTO investigation_categories (tenant_id, investigation_id, written_by, code, position)
SELECT i.tenant_id, i.id, i.opened_by, c.code, c.position
FROM investigations i
CROSS JOIN (VALUES ('people', 1), ('tasks', 2), ('equipment', 3), ('environment', 4), ('organization', 5), ('communication', 6), ('person_served', 7)) AS c(code, position)
WHERE NOT EXISTS (SELECT FROM investigation_categories x WHERE x.investigation_id = i.id);--> statement-breakpoint
-- Investigations, step 3: recommendations (docs/specs/investigations.md,
-- decision 13), the causes each answers, and the action made of it through
-- the shared engine (`actions.investigation_id`, from 0106). Written by
-- hand from a generated probe; unnumbered.
CREATE TABLE "investigation_recommendation_causes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"recommendation_id" uuid NOT NULL,
	"cause_id" uuid NOT NULL,
	CONSTRAINT "investigation_recommendation_causes_key" UNIQUE("tenant_id","recommendation_id","cause_id")
);--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_recommendations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"text" jsonb NOT NULL,
	"strength" "action_strength" NOT NULL,
	"hierarchy" "action_hierarchy",
	"proposed_owner_id" uuid,
	"proposed_due_on" date,
	"action_id" uuid,
	"position" integer NOT NULL,
	CONSTRAINT "investigation_recommendations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_recommendations_removed" CHECK (("investigation_recommendations"."removed_at" is null) = ("investigation_recommendations"."removed_by" is null)),
	CONSTRAINT "investigation_recommendations_kept" CHECK ("investigation_recommendations"."action_id" is null or "investigation_recommendations"."removed_at" is null)
);--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ADD CONSTRAINT "investigation_recommendation_causes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ADD CONSTRAINT "investigation_recommendation_causes_recommendation_fk" FOREIGN KEY ("tenant_id","recommendation_id") REFERENCES "public"."investigation_recommendations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ADD CONSTRAINT "investigation_recommendation_causes_cause_fk" FOREIGN KEY ("tenant_id","cause_id") REFERENCES "public"."investigation_causes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_owner_fk" FOREIGN KEY ("tenant_id","proposed_owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_action_fk" FOREIGN KEY ("tenant_id","action_id") REFERENCES "public"."actions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "investigation_recommendation_causes_cause_idx" ON "investigation_recommendation_causes" USING btree ("tenant_id","cause_id");--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_recommendations_action_key" ON "investigation_recommendations" USING btree ("tenant_id","action_id");--> statement-breakpoint
CREATE INDEX "investigation_recommendations_investigation_idx" ON "investigation_recommendations" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_recommendation_causes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_recommendations" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_recommendations TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("text", "strength", "hierarchy", "proposed_owner_id", "proposed_due_on", "action_id", "position", "updated_at", "removed_at", "removed_by", "revision") ON investigation_recommendations TO trustline_app;--> statement-breakpoint
-- The causes a recommendation answers are replaced as a whole; the audit
-- keeps what they were.
GRANT SELECT, INSERT, DELETE ON investigation_recommendation_causes TO trustline_app;--> statement-breakpoint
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
  AND NOT EXISTS (SELECT FROM approval_route_steps s WHERE s.route_id = a.id);--> statement-breakpoint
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
