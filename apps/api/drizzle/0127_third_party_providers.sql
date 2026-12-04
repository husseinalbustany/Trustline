-- Third-party service providers (docs/specs/third-party-providers.md, PCI
-- DSS 12.8): the register, its responsibility matrices, reviews and
-- reminders; four notification kinds; the permissions of the built-in
-- roles. Written by hand; the audit entry names this file. Safe to repeat.
-- (Its External reviewer grant is taken back for hospitals by the
-- migration that follows it: security review 35, decision 3.)
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'provider_aoc_expiring';
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'provider_aoc_expired';
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'provider_review_due';
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'provider_review_overdue';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_reminders" (
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"provider_id" uuid NOT NULL,
	"about" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_reminders_pkey" PRIMARY KEY("tenant_id","kind","provider_id","about"),
	CONSTRAINT "provider_reminders_kind" CHECK ("provider_reminders"."kind" in ('aoc_expiring', 'aoc_expired', 'review_due', 'review_overdue'))
);
--> statement-breakpoint
ALTER TABLE "provider_reminders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_responsibilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"requirement" text NOT NULL,
	"responsibility" text NOT NULL,
	"note" jsonb,
	CONSTRAINT "provider_responsibilities_once_key" UNIQUE("tenant_id","provider_id","requirement"),
	CONSTRAINT "provider_responsibilities_requirement" CHECK ("provider_responsibilities"."requirement" in ('1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12')),
	CONSTRAINT "provider_responsibilities_responsibility" CHECK ("provider_responsibilities"."responsibility" in ('provider', 'client', 'shared', 'not_applicable'))
);
--> statement-breakpoint
ALTER TABLE "provider_responsibilities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"reviewed_on" date NOT NULL,
	"outcome" text NOT NULL,
	"aoc_date" date,
	"aoc_expires_on" date,
	"note" jsonb,
	"reviewed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_reviews_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "provider_reviews_outcome" CHECK ("provider_reviews"."outcome" in ('compliant', 'not_compliant', 'no_evidence'))
);
--> statement-breakpoint
ALTER TABLE "provider_reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"name" jsonb NOT NULL,
	"services" jsonb NOT NULL,
	"account_data" text NOT NULL,
	"status" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"due_diligence_on" date,
	"due_diligence_note" jsonb,
	"written_acknowledgement" boolean DEFAULT false NOT NULL,
	"agreement_signed_on" date,
	"agreement_reference" text,
	"compliance" text DEFAULT 'not_assessed' NOT NULL,
	"aoc_date" date,
	"aoc_expires_on" date,
	"next_review_on" date,
	"ended_on" date,
	"ended_reason" jsonb,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "providers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "providers_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "providers_account_data" CHECK ("providers"."account_data" in ('handles', 'could_affect')),
	CONSTRAINT "providers_status" CHECK ("providers"."status" in ('onboarding', 'active', 'ended')),
	CONSTRAINT "providers_compliance" CHECK ("providers"."compliance" in ('aoc', 'in_client_assessment', 'not_assessed')),
	CONSTRAINT "providers_ended" CHECK (("providers"."status" = 'ended') = ("providers"."ended_on" is not null)),
	CONSTRAINT "providers_aoc" CHECK ("providers"."compliance" = 'aoc' or ("providers"."aoc_date" is null and "providers"."aoc_expires_on" is null)),
	CONSTRAINT "providers_aoc_dates" CHECK ("providers"."aoc_expires_on" is null or "providers"."aoc_date" is null or "providers"."aoc_expires_on" > "providers"."aoc_date")
);
--> statement-breakpoint
ALTER TABLE "providers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";
--> statement-breakpoint
ALTER TABLE "provider_reminders" DROP CONSTRAINT IF EXISTS "provider_reminders_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "provider_reminders" ADD CONSTRAINT "provider_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_reminders" DROP CONSTRAINT IF EXISTS "provider_reminders_provider_fk";
--> statement-breakpoint
ALTER TABLE "provider_reminders" ADD CONSTRAINT "provider_reminders_provider_fk" FOREIGN KEY ("tenant_id","provider_id") REFERENCES "public"."providers"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_responsibilities" DROP CONSTRAINT IF EXISTS "provider_responsibilities_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "provider_responsibilities" ADD CONSTRAINT "provider_responsibilities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_responsibilities" DROP CONSTRAINT IF EXISTS "provider_responsibilities_provider_fk";
--> statement-breakpoint
ALTER TABLE "provider_responsibilities" ADD CONSTRAINT "provider_responsibilities_provider_fk" FOREIGN KEY ("tenant_id","provider_id") REFERENCES "public"."providers"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_reviews" DROP CONSTRAINT IF EXISTS "provider_reviews_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_reviews" DROP CONSTRAINT IF EXISTS "provider_reviews_provider_fk";
--> statement-breakpoint
ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_provider_fk" FOREIGN KEY ("tenant_id","provider_id") REFERENCES "public"."providers"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "provider_reviews" DROP CONSTRAINT IF EXISTS "provider_reviews_reviewed_by_fk";
--> statement-breakpoint
ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_reviewed_by_fk" FOREIGN KEY ("tenant_id","reviewed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "providers" DROP CONSTRAINT IF EXISTS "providers_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "providers" ADD CONSTRAINT "providers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "providers" DROP CONSTRAINT IF EXISTS "providers_owner_fk";
--> statement-breakpoint
ALTER TABLE "providers" ADD CONSTRAINT "providers_owner_fk" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "providers" DROP CONSTRAINT IF EXISTS "providers_created_by_fk";
--> statement-breakpoint
ALTER TABLE "providers" ADD CONSTRAINT "providers_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_reviews_provider_idx" ON "provider_reviews" USING btree ("tenant_id","provider_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "providers_aoc_expires_idx" ON "providers" USING btree ("tenant_id","aoc_expires_on");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "providers_next_review_idx" ON "providers" USING btree ("tenant_id","next_review_on");
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'report_pack_unsent', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest', 'committee_minutes_not_sent', 'committee_minutes_signature_due', 'committee_minutes_returned', 'committee_not_met', 'provider_aoc_expiring', 'provider_aoc_expired', 'provider_review_due', 'provider_review_overdue')));
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "provider_reminders";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "provider_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "provider_responsibilities";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "provider_responsibilities" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "provider_reviews";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "provider_reviews" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "providers";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "providers" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The plan every client that existed before plans is on, `everything`,
-- holds every module (modules-and-subscriptions.e2e-spec.ts): this one too.
UPDATE "plans" SET "modules" = array_append("modules", 'providers')
WHERE "code" = 'everything' AND NOT ('providers' = ANY ("modules"));--> statement-breakpoint
-- What the application may do: providers are changed, never deleted
-- (they end); a matrix is replaced; reviews and reminders are only added.
GRANT SELECT, INSERT, UPDATE ON providers TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON provider_responsibilities TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON provider_reviews TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON provider_reminders TO trustline_app;--> statement-breakpoint
-- The built-in roles (decision 2): providers.view and providers.manage to
-- the Administrator and the Quality officer, providers.view to the External
-- reviewer. Audited per client, once.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT g."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', g."tenant_id",
  jsonb_build_object(
    'migration', '0127_third_party_providers',
    'roles', jsonb_agg(g."code" ORDER BY g."code"),
    'permissionsAdded', jsonb_object_agg(g."code", g."added")
  )
FROM (
  SELECT r."tenant_id", r."code",
    to_jsonb(ARRAY(SELECT p FROM unnest(v.perms) AS p WHERE NOT (p = ANY (r."permissions")))) AS "added"
  FROM "roles" r
  JOIN (VALUES
    ('administrator', ARRAY['providers.view', 'providers.manage']::text[]),
    ('quality_officer', ARRAY['providers.view', 'providers.manage']::text[]),
    ('external_reviewer', ARRAY['providers.view']::text[])
  ) AS v(code, perms) ON v.code = r."code"
  WHERE r."is_system" AND NOT (r."permissions" @> v.perms)
) g
WHERE NOT EXISTS (
  SELECT FROM "audit_log" a
  WHERE a."tenant_id" = g."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
    AND a."changes" ->> 'migration' = '0127_third_party_providers'
)
GROUP BY g."tenant_id";--> statement-breakpoint
UPDATE "roles" r SET "permissions" = r."permissions" || ARRAY(
    SELECT p FROM unnest(ARRAY['providers.view', 'providers.manage']::text[]) AS p
    WHERE NOT (p = ANY (r."permissions")))
WHERE r."is_system" AND r."code" IN ('administrator', 'quality_officer')
  AND NOT (r."permissions" @> ARRAY['providers.view', 'providers.manage']::text[]);--> statement-breakpoint
UPDATE "roles" r SET "permissions" = array_append(r."permissions", 'providers.view')
WHERE r."is_system" AND r."code" = 'external_reviewer'
  AND NOT ('providers.view' = ANY (r."permissions"));
