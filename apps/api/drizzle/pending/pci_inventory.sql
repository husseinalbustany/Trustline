-- The PCI inventory (docs/specs/pci-inventory.md; PCI DSS 12.5.1, 12.3.3,
-- 4.2.1.1, 3.6, 3.7): the system components in scope, the keys and
-- certificates (what identifies them, never their material) and their
-- reminders; two notification kinds; the module `inventory` on the plan
-- `everything`; the permissions of the built-in roles. Written by hand from
-- a generated probe, unnumbered; to be numbered and registered (rename the
-- 'migration' named in the audit entry to the file's own name). Safe to
-- repeat.
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'inventory_crypto_expiring';
--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'inventory_crypto_expired';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"name" jsonb NOT NULL,
	"purpose" jsonb,
	"kind" text NOT NULL,
	"scope" text NOT NULL,
	"location" text,
	"owner_id" uuid NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_reason" jsonb,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_components_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inventory_components_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "inventory_components_reference_shape" CHECK ("inventory_components"."reference" ~ '^SYS-[0-9]{4}-[0-9]{5,}$'),
	CONSTRAINT "inventory_components_kind" CHECK ("inventory_components"."kind" in ('server', 'database', 'network_device', 'application', 'cloud_service', 'workstation', 'payment_terminal', 'other')),
	CONSTRAINT "inventory_components_scope" CHECK ("inventory_components"."scope" in ('cde', 'connected', 'security_impacting', 'out_of_scope')),
	CONSTRAINT "inventory_components_location" CHECK ("inventory_components"."location" is null or length("inventory_components"."location") between 1 and 300),
	CONSTRAINT "inventory_components_retired" CHECK ("inventory_components"."active" = ("inventory_components"."retired_at" is null))
);
--> statement-breakpoint
ALTER TABLE "inventory_components" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_crypto" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"name" jsonb NOT NULL,
	"purpose" jsonb,
	"kind" text NOT NULL,
	"algorithm" text NOT NULL,
	"issuer" text,
	"component_id" uuid,
	"owner_id" uuid NOT NULL,
	"ends_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_reason" jsonb,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_crypto_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inventory_crypto_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "inventory_crypto_reference_shape" CHECK ("inventory_crypto"."reference" ~ '^KEY-[0-9]{4}-[0-9]{5,}$'),
	CONSTRAINT "inventory_crypto_kind" CHECK ("inventory_crypto"."kind" in ('certificate', 'key')),
	CONSTRAINT "inventory_crypto_algorithm" CHECK (length("inventory_crypto"."algorithm") between 1 and 200),
	CONSTRAINT "inventory_crypto_issuer" CHECK ("inventory_crypto"."issuer" is null or length("inventory_crypto"."issuer") between 1 and 300),
	CONSTRAINT "inventory_crypto_retired" CHECK ("inventory_crypto"."active" = ("inventory_crypto"."retired_at" is null))
);
--> statement-breakpoint
ALTER TABLE "inventory_crypto" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_crypto_reminders" (
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"crypto_id" uuid NOT NULL,
	"about" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_crypto_reminders_pkey" PRIMARY KEY("tenant_id","kind","crypto_id","about"),
	CONSTRAINT "inventory_crypto_reminders_kind" CHECK ("inventory_crypto_reminders"."kind" in ('expiring', 'expired'))
);
--> statement-breakpoint
ALTER TABLE "inventory_crypto_reminders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_components" DROP CONSTRAINT IF EXISTS "inventory_components_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "inventory_components" ADD CONSTRAINT "inventory_components_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_components" DROP CONSTRAINT IF EXISTS "inventory_components_owner_fk";
--> statement-breakpoint
ALTER TABLE "inventory_components" ADD CONSTRAINT "inventory_components_owner_fk" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_components" DROP CONSTRAINT IF EXISTS "inventory_components_created_by_fk";
--> statement-breakpoint
ALTER TABLE "inventory_components" ADD CONSTRAINT "inventory_components_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_crypto" DROP CONSTRAINT IF EXISTS "inventory_crypto_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "inventory_crypto" ADD CONSTRAINT "inventory_crypto_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_crypto" DROP CONSTRAINT IF EXISTS "inventory_crypto_owner_fk";
--> statement-breakpoint
ALTER TABLE "inventory_crypto" ADD CONSTRAINT "inventory_crypto_owner_fk" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_crypto" DROP CONSTRAINT IF EXISTS "inventory_crypto_created_by_fk";
--> statement-breakpoint
ALTER TABLE "inventory_crypto" ADD CONSTRAINT "inventory_crypto_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_crypto" DROP CONSTRAINT IF EXISTS "inventory_crypto_component_fk";
--> statement-breakpoint
ALTER TABLE "inventory_crypto" ADD CONSTRAINT "inventory_crypto_component_fk" FOREIGN KEY ("tenant_id","component_id") REFERENCES "public"."inventory_components"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_crypto_reminders" DROP CONSTRAINT IF EXISTS "inventory_crypto_reminders_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "inventory_crypto_reminders" ADD CONSTRAINT "inventory_crypto_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory_crypto_reminders" DROP CONSTRAINT IF EXISTS "inventory_crypto_reminders_crypto_fk";
--> statement-breakpoint
ALTER TABLE "inventory_crypto_reminders" ADD CONSTRAINT "inventory_crypto_reminders_crypto_fk" FOREIGN KEY ("tenant_id","crypto_id") REFERENCES "public"."inventory_crypto"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_crypto_ends_idx" ON "inventory_crypto" USING btree ("tenant_id","ends_on");
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'report_pack_unsent', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest', 'committee_minutes_not_sent', 'committee_minutes_signature_due', 'committee_minutes_returned', 'committee_not_met', 'provider_aoc_expiring', 'provider_aoc_expired', 'provider_review_due', 'provider_review_overdue', 'control_check_due', 'control_check_overdue', 'control_check_review_due', 'inventory_crypto_expiring', 'inventory_crypto_expired')));
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_components";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inventory_components" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_crypto";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inventory_crypto" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "inventory_crypto_reminders";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inventory_crypto_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The plan every client that existed before plans is on, `everything`,
-- holds every module: this one too.
UPDATE "plans" SET "modules" = array_append("modules", 'inventory')
WHERE "code" = 'everything' AND NOT ('inventory' = ANY ("modules"));
--> statement-breakpoint
-- What the application may do: items are changed and retired, never
-- deleted (decision 2); reminders are only added.
GRANT SELECT, INSERT, UPDATE ON inventory_components TO trustline_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON inventory_crypto TO trustline_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON inventory_crypto_reminders TO trustline_app;
--> statement-breakpoint
-- The built-in roles (decision 4): inventory.view and inventory.manage to
-- the Administrator and the Quality officer; inventory.view to the External
-- reviewer of an information-security client only (security review 35,
-- decision 3). Audited per client, once.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT g."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', g."tenant_id",
  jsonb_build_object(
    'migration', 'pci_inventory',
    'roles', jsonb_agg(g."code" ORDER BY g."code"),
    'permissionsAdded', jsonb_object_agg(g."code", g."added")
  )
FROM (
  SELECT r."tenant_id", r."code",
    to_jsonb(ARRAY(SELECT p FROM unnest(v.perms) AS p WHERE NOT (p = ANY (r."permissions")))) AS "added"
  FROM "roles" r
  JOIN (VALUES
    ('administrator', ARRAY['inventory.view', 'inventory.manage']::text[]),
    ('quality_officer', ARRAY['inventory.view', 'inventory.manage']::text[]),
    ('external_reviewer', ARRAY['inventory.view']::text[])
  ) AS v(code, perms) ON v.code = r."code"
  WHERE r."is_system" AND NOT (r."permissions" @> v.perms)
    AND (r."code" <> 'external_reviewer' OR EXISTS (
      SELECT FROM "tenants" t WHERE t."id" = r."tenant_id" AND t."industry_profile" = 'infosec'))
) g
WHERE NOT EXISTS (
  SELECT FROM "audit_log" a
  WHERE a."tenant_id" = g."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
    AND a."changes" ->> 'migration' = 'pci_inventory'
)
GROUP BY g."tenant_id";
--> statement-breakpoint
UPDATE "roles" r SET "permissions" = r."permissions" || ARRAY(
    SELECT p FROM unnest(ARRAY['inventory.view', 'inventory.manage']::text[]) AS p
    WHERE NOT (p = ANY (r."permissions")))
WHERE r."is_system" AND r."code" IN ('administrator', 'quality_officer')
  AND NOT (r."permissions" @> ARRAY['inventory.view', 'inventory.manage']::text[]);
--> statement-breakpoint
UPDATE "roles" r SET "permissions" = array_append(r."permissions", 'inventory.view')
WHERE r."is_system" AND r."code" = 'external_reviewer'
  AND NOT ('inventory.view' = ANY (r."permissions"))
  AND EXISTS (SELECT FROM "tenants" t WHERE t."id" = r."tenant_id" AND t."industry_profile" = 'infosec');
