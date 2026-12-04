-- The compliance calendar (docs/specs/compliance-calendar.md; PCI DSS
-- 12.4.2, 12.4.2.1, 12.5.2.1, 12.10.2, 12.3.1): recurring control checks,
-- their occurrences (performed, then reviewed and signed by someone else,
-- final once signed) and their reminders; three notification kinds, a
-- signature meaning and subject; the module `compliance` on the plan
-- `everything`; the permissions of the built-in roles. Written by hand from
-- a generated probe, unnumbered; to be numbered and registered (rename the
-- 'migration' named in the audit entry to the file's own name). Safe to
-- repeat.
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'control_check_due';
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'control_check_overdue';
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'control_check_review_due';
--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE IF NOT EXISTS 'control_check_reviewed' BEFORE 'reviewed';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "control_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"title" jsonb NOT NULL,
	"description" jsonb,
	"requirements" text[] DEFAULT '{}'::text[] NOT NULL,
	"starter_code" text,
	"frequency_months" integer NOT NULL,
	"performer_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"next_due_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_reason" jsonb,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "control_checks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "control_checks_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "control_checks_reference_shape" CHECK ("control_checks"."reference" ~ '^CHK-[0-9]{4}-[0-9]{5,}$'),
	CONSTRAINT "control_checks_frequency" CHECK ("control_checks"."frequency_months" between 1 and 60),
	CONSTRAINT "control_checks_independent" CHECK ("control_checks"."reviewer_id" <> "control_checks"."performer_id"),
	CONSTRAINT "control_checks_ended" CHECK ("control_checks"."active" = ("control_checks"."ended_at" is null)),
	CONSTRAINT "control_checks_requirements" CHECK (array_length("control_checks"."requirements", 1) is null or array_length("control_checks"."requirements", 1) <= 20)
);
--> statement-breakpoint
ALTER TABLE "control_checks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "control_check_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"result" text,
	"note" jsonb,
	"evidence_reference" text,
	"performed_by" uuid,
	"performed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" jsonb,
	"signature_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "control_check_occurrences_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "control_check_occurrences_once_key" UNIQUE("tenant_id","check_id","due_on"),
	CONSTRAINT "control_check_occurrences_status" CHECK ("control_check_occurrences"."status" in ('open', 'performed', 'signed')),
	CONSTRAINT "control_check_occurrences_result" CHECK ("control_check_occurrences"."result" is null or "control_check_occurrences"."result" in ('done', 'done_with_issues', 'not_done')),
	CONSTRAINT "control_check_occurrences_performed" CHECK (("control_check_occurrences"."status" = 'open') = ("control_check_occurrences"."performed_by" is null) and ("control_check_occurrences"."performed_by" is null) = ("control_check_occurrences"."result" is null) and ("control_check_occurrences"."performed_by" is null) = ("control_check_occurrences"."performed_at" is null)),
	CONSTRAINT "control_check_occurrences_signed" CHECK (("control_check_occurrences"."status" = 'signed') = ("control_check_occurrences"."reviewed_by" is not null and "control_check_occurrences"."reviewed_at" is not null and "control_check_occurrences"."signature_id" is not null)),
	CONSTRAINT "control_check_occurrences_independent" CHECK ("control_check_occurrences"."reviewed_by" is null or "control_check_occurrences"."reviewed_by" <> "control_check_occurrences"."performed_by"),
	CONSTRAINT "control_check_occurrences_evidence" CHECK ("control_check_occurrences"."evidence_reference" is null or length("control_check_occurrences"."evidence_reference") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "control_check_reminders" (
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "control_check_reminders_pkey" PRIMARY KEY("tenant_id","kind","occurrence_id"),
	CONSTRAINT "control_check_reminders_kind" CHECK ("control_check_reminders"."kind" in ('due', 'overdue', 'review_due'))
);
--> statement-breakpoint
ALTER TABLE "control_check_reminders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "control_checks" DROP CONSTRAINT IF EXISTS "control_checks_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "control_checks" ADD CONSTRAINT "control_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_checks" DROP CONSTRAINT IF EXISTS "control_checks_performer_fk";
--> statement-breakpoint
ALTER TABLE "control_checks" ADD CONSTRAINT "control_checks_performer_fk" FOREIGN KEY ("tenant_id","performer_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_checks" DROP CONSTRAINT IF EXISTS "control_checks_reviewer_fk";
--> statement-breakpoint
ALTER TABLE "control_checks" ADD CONSTRAINT "control_checks_reviewer_fk" FOREIGN KEY ("tenant_id","reviewer_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_checks" DROP CONSTRAINT IF EXISTS "control_checks_created_by_fk";
--> statement-breakpoint
ALTER TABLE "control_checks" ADD CONSTRAINT "control_checks_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DROP CONSTRAINT IF EXISTS "control_check_occurrences_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD CONSTRAINT "control_check_occurrences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DROP CONSTRAINT IF EXISTS "control_check_occurrences_check_fk";
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD CONSTRAINT "control_check_occurrences_check_fk" FOREIGN KEY ("tenant_id","check_id") REFERENCES "public"."control_checks"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DROP CONSTRAINT IF EXISTS "control_check_occurrences_performed_by_fk";
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD CONSTRAINT "control_check_occurrences_performed_by_fk" FOREIGN KEY ("tenant_id","performed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DROP CONSTRAINT IF EXISTS "control_check_occurrences_reviewed_by_fk";
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD CONSTRAINT "control_check_occurrences_reviewed_by_fk" FOREIGN KEY ("tenant_id","reviewed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_check_reminders" DROP CONSTRAINT IF EXISTS "control_check_reminders_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "control_check_reminders" ADD CONSTRAINT "control_check_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "control_check_reminders" DROP CONSTRAINT IF EXISTS "control_check_reminders_occurrence_fk";
--> statement-breakpoint
ALTER TABLE "control_check_reminders" ADD CONSTRAINT "control_check_reminders_occurrence_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "public"."control_check_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "control_check_occurrences_check_idx" ON "control_check_occurrences" USING btree ("tenant_id","check_id","due_on");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "control_checks_due_idx" ON "control_checks" USING btree ("tenant_id","next_due_on");
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'report_pack_unsent', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest', 'committee_minutes_not_sent', 'committee_minutes_signature_due', 'committee_minutes_returned', 'committee_not_met', 'provider_aoc_expiring', 'provider_aoc_expired', 'provider_review_due', 'provider_review_overdue', 'control_check_due', 'control_check_overdue', 'control_check_review_due')));
--> statement-breakpoint
ALTER TABLE "signatures" DROP CONSTRAINT IF EXISTS "signatures_subject_type";
--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version', 'training_record', 'training_attendance', 'training_session', 'training_online_part', 'committee_meeting', 'investigation_report', 'control_check_occurrence'));
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "control_checks";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "control_checks" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "control_check_occurrences";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "control_check_occurrences" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "control_check_reminders";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "control_check_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- A signed occurrence is final (decision 4): never changed. Never deleted
-- either: the application is not granted DELETE on the table.
CREATE OR REPLACE FUNCTION "public"."control_check_occurrence_signed_is_final"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD."status" = 'signed' THEN
    RAISE EXCEPTION 'control check occurrence % is signed and final', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "control_check_occurrence_signed_is_final" ON "control_check_occurrences";
--> statement-breakpoint
CREATE TRIGGER "control_check_occurrence_signed_is_final" BEFORE UPDATE ON "control_check_occurrences" FOR EACH ROW EXECUTE FUNCTION "public"."control_check_occurrence_signed_is_final"();
--> statement-breakpoint
-- The plan every client that existed before plans is on, `everything`,
-- holds every module: this one too.
UPDATE "plans" SET "modules" = array_append("modules", 'compliance')
WHERE "code" = 'everything' AND NOT ('compliance' = ANY ("modules"));
--> statement-breakpoint
-- What the application may do: checks are changed, never deleted (they
-- end); occurrences are recorded and signed, then final (the trigger);
-- reminders are only added.
GRANT SELECT, INSERT, UPDATE ON control_checks TO trustline_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON control_check_occurrences TO trustline_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON control_check_reminders TO trustline_app;
--> statement-breakpoint
-- The built-in roles (decision 8): compliance.view and compliance.manage
-- to the Administrator and the Quality officer, compliance.view to the
-- External reviewer. Audited per client, once.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT g."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', g."tenant_id",
  jsonb_build_object(
    'migration', '0129_compliance_calendar',
    'roles', jsonb_agg(g."code" ORDER BY g."code"),
    'permissionsAdded', jsonb_object_agg(g."code", g."added")
  )
FROM (
  SELECT r."tenant_id", r."code",
    to_jsonb(ARRAY(SELECT p FROM unnest(v.perms) AS p WHERE NOT (p = ANY (r."permissions")))) AS "added"
  FROM "roles" r
  JOIN (VALUES
    ('administrator', ARRAY['compliance.view', 'compliance.manage']::text[]),
    ('quality_officer', ARRAY['compliance.view', 'compliance.manage']::text[]),
    ('external_reviewer', ARRAY['compliance.view']::text[])
  ) AS v(code, perms) ON v.code = r."code"
  WHERE r."is_system" AND NOT (r."permissions" @> v.perms)
    -- External reviewers only for information-security clients (security
    -- review 35, decision 3: hospitals' surveyors gain nothing silently).
    AND (r."code" <> 'external_reviewer' OR EXISTS (
      SELECT FROM "tenants" t WHERE t."id" = r."tenant_id" AND t."industry_profile" = 'infosec'))
) g
WHERE NOT EXISTS (
  SELECT FROM "audit_log" a
  WHERE a."tenant_id" = g."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
    AND a."changes" ->> 'migration' = '0129_compliance_calendar'
)
GROUP BY g."tenant_id";
--> statement-breakpoint
UPDATE "roles" r SET "permissions" = r."permissions" || ARRAY(
    SELECT p FROM unnest(ARRAY['compliance.view', 'compliance.manage']::text[]) AS p
    WHERE NOT (p = ANY (r."permissions")))
WHERE r."is_system" AND r."code" IN ('administrator', 'quality_officer')
  AND NOT (r."permissions" @> ARRAY['compliance.view', 'compliance.manage']::text[]);
--> statement-breakpoint
UPDATE "roles" r SET "permissions" = array_append(r."permissions", 'compliance.view')
WHERE r."is_system" AND r."code" = 'external_reviewer'
  AND NOT ('compliance.view' = ANY (r."permissions"))
  AND EXISTS (SELECT FROM "tenants" t WHERE t."id" = r."tenant_id" AND t."industry_profile" = 'infosec');
