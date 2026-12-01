-- Investigations and root cause analysis, step 1 (docs/specs/investigations.md):
-- settings, investigations, their team and the incidents they cover.
CREATE TYPE "public"."investigation_member_role" AS ENUM('lead', 'member');--> statement-breakpoint
CREATE TYPE "public"."investigation_status" AS ENUM('open', 'in_review', 'approved', 'cancelled');--> statement-breakpoint
CREATE TABLE "investigation_incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"linked_by" uuid NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unlinked_at" timestamp with time zone,
	"unlinked_by" uuid,
	CONSTRAINT "investigation_incidents_unlinked" CHECK (("investigation_incidents"."unlinked_at" is null) = ("investigation_incidents"."unlinked_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_incidents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "investigation_member_role" NOT NULL,
	"added_by" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "investigation_members_removed" CHECK (("investigation_members"."removed_at" is null) = ("investigation_members"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"sentinel_days" integer DEFAULT 45 NOT NULL,
	"other_days" integer DEFAULT 60 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investigation_settings_days" CHECK ("investigation_settings"."sentinel_days" between 1 and 365 and "investigation_settings"."other_days" between 1 and 365)
);
--> statement-breakpoint
ALTER TABLE "investigation_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"title" jsonb NOT NULL,
	"org_unit_id" uuid,
	"lead_id" uuid NOT NULL,
	"status" "investigation_status" DEFAULT 'open' NOT NULL,
	"sentinel" boolean DEFAULT false NOT NULL,
	"due_on" date NOT NULL,
	"original_due_on" date NOT NULL,
	"opened_by" uuid NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investigations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigations_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "investigations_reference_shape" CHECK ("investigations"."reference" ~ '^INV-[0-9]{4}-[0-9]{5,}$'),
	CONSTRAINT "investigations_cancelled" CHECK (("investigations"."status" = 'cancelled') = ("investigations"."cancelled_at" is not null and "investigations"."cancelled_by" is not null and "investigations"."cancel_reason" is not null)),
	CONSTRAINT "investigations_cancel_reason" CHECK ("investigations"."cancel_reason" is null or length("investigations"."cancel_reason") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "investigations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_incidents" ADD CONSTRAINT "investigation_incidents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_incidents" ADD CONSTRAINT "investigation_incidents_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_incidents" ADD CONSTRAINT "investigation_incidents_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_incidents" ADD CONSTRAINT "investigation_incidents_linked_by_fk" FOREIGN KEY ("tenant_id","linked_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_incidents" ADD CONSTRAINT "investigation_incidents_unlinked_by_fk" FOREIGN KEY ("tenant_id","unlinked_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_added_by_fk" FOREIGN KEY ("tenant_id","added_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_members" ADD CONSTRAINT "investigation_members_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_settings" ADD CONSTRAINT "investigation_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_settings" ADD CONSTRAINT "investigation_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_lead_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_opened_by_fk" FOREIGN KEY ("tenant_id","opened_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_cancelled_by_fk" FOREIGN KEY ("tenant_id","cancelled_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_incidents_current_key" ON "investigation_incidents" USING btree ("tenant_id","investigation_id","incident_id") WHERE "investigation_incidents"."unlinked_at" is null;--> statement-breakpoint
CREATE INDEX "investigation_incidents_incident_idx" ON "investigation_incidents" USING btree ("tenant_id","incident_id") WHERE "investigation_incidents"."unlinked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_members_current_key" ON "investigation_members" USING btree ("tenant_id","investigation_id","user_id") WHERE "investigation_members"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_members_one_lead" ON "investigation_members" USING btree ("tenant_id","investigation_id") WHERE "investigation_members"."removed_at" is null and "investigation_members"."role" = 'lead';--> statement-breakpoint
CREATE INDEX "investigation_members_user_idx" ON "investigation_members" USING btree ("tenant_id","user_id") WHERE "investigation_members"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "investigations_unit_idx" ON "investigations" USING btree ("tenant_id","org_unit_id","status");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_incidents" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_members" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_settings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigations" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Investigations, step 1 (docs/specs/investigations.md): what the schema
-- above could not say. Written by hand, to be generated at the merge.
-- Every statement is safe to repeat. trustline_platform gets nothing.

-- 1. What the application role may do. An investigation changes in place
-- and is cancelled, never deleted; a member or an incident taken off is
-- kept, with when and by whom.
GRANT SELECT, INSERT, UPDATE ON investigation_settings TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON investigations TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_members TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("removed_at", "removed_by") ON investigation_members TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_incidents TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("unlinked_at", "unlinked_by") ON investigation_incidents TO trustline_app;--> statement-breakpoint

-- 2. An investigation keeps its reference, its unit, its first due day and
-- who opened it; a cancelled or approved one does not change.
CREATE OR REPLACE FUNCTION "investigations_keep_shape"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."reference" IS DISTINCT FROM OLD."reference"
    OR NEW."org_unit_id" IS DISTINCT FROM OLD."org_unit_id"
    OR NEW."original_due_on" IS DISTINCT FROM OLD."original_due_on"
    OR NEW."opened_by" IS DISTINCT FROM OLD."opened_by"
    OR NEW."opened_at" IS DISTINCT FROM OLD."opened_at"
  THEN
    RAISE EXCEPTION 'an investigation keeps its reference, unit, first due day and opener'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'investigations_fixed', TABLE = 'investigations';
  END IF;
  IF OLD."status" IN ('approved', 'cancelled') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'an approved or cancelled investigation does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'investigations_fixed', TABLE = 'investigations';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "investigations_fixed"
  BEFORE UPDATE ON "investigations"
  FOR EACH ROW EXECUTE FUNCTION "investigations_keep_shape"();--> statement-breakpoint

-- 3. The module's permissions on the built-in roles of the clients that
-- existed before it (decision 3): the Administrator, the Quality officer
-- and the Department manager read and run investigations; the External
-- reviewer reads them. The entry first, while it can still be seen what
-- each role lacks: one per client that gets something. No actor.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT g."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', g."tenant_id",
  jsonb_build_object(
    'migration', 'investigations_step1',
    'roles', jsonb_agg(g."code" ORDER BY g."code"),
    'permissionsAdded', jsonb_object_agg(g."code", g."added")
  )
FROM (
  SELECT r."tenant_id", r."code",
    to_jsonb(ARRAY(SELECT p FROM unnest(v.perms) AS p WHERE NOT (p = ANY (r."permissions")))) AS "added"
  FROM "roles" r
  JOIN (VALUES
    ('administrator', ARRAY['investigations.view', 'investigations.manage']::text[]),
    ('quality_officer', ARRAY['investigations.view', 'investigations.manage']::text[]),
    ('department_manager', ARRAY['investigations.view', 'investigations.manage']::text[]),
    ('external_reviewer', ARRAY['investigations.view']::text[])
  ) AS v(code, perms) ON v.code = r."code"
  WHERE r."is_system" AND NOT (r."permissions" @> v.perms)
) g
WHERE NOT EXISTS (
  SELECT FROM "audit_log" a
  WHERE a."tenant_id" = g."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
    AND a."changes" ->> 'migration' = 'investigations_step1'
)
GROUP BY g."tenant_id";--> statement-breakpoint
UPDATE "roles" r SET "permissions" = r."permissions" || ARRAY(
    SELECT p FROM unnest(ARRAY['investigations.view', 'investigations.manage']::text[]) AS p
    WHERE NOT (p = ANY (r."permissions")))
WHERE r."is_system" AND r."code" IN ('administrator', 'quality_officer', 'department_manager')
  AND NOT (r."permissions" @> ARRAY['investigations.view', 'investigations.manage']::text[]);--> statement-breakpoint
UPDATE "roles" r SET "permissions" = array_append(r."permissions", 'investigations.view')
WHERE r."is_system" AND r."code" = 'external_reviewer'
  AND NOT ('investigations.view' = ANY (r."permissions"));
