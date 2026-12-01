-- Committees: meetings, minutes signed by the chair, actions arising
-- (docs/specs/committees.md). Written by hand from schema.ts, to be
-- generated at the merge. No foreign key to `actions`: the engine's
-- `committee_meeting_id` and `committee_item_id` are Karim's migration.
ALTER TYPE "public"."signature_meaning" ADD VALUE IF NOT EXISTS 'committee_minutes_signed';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_meeting_scheduled';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_meeting_tomorrow';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_minutes_to_sign';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'committee_minutes_signed';--> statement-breakpoint
CREATE TABLE "committee_meetings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"committee_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"meeting_on" date NOT NULL,
	"place" jsonb,
	"pack_id" uuid,
	"status" text DEFAULT 'planned' NOT NULL,
	"chair_id" uuid,
	"content_hash" text,
	"content_salt" text,
	"matters_arising" jsonb,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"signature_id" uuid,
	"signed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_reason" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "committee_meetings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "committee_meetings_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "committee_meetings_status" CHECK ("committee_meetings"."status" in ('planned', 'draft', 'awaiting_signature', 'signed', 'cancelled')),
	CONSTRAINT "committee_meetings_hash_shape" CHECK ("committee_meetings"."content_hash" is null or "committee_meetings"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "committee_meetings_sent" CHECK (("committee_meetings"."status" in ('awaiting_signature', 'signed')) = ("committee_meetings"."content_hash" is not null and "committee_meetings"."chair_id" is not null and "committee_meetings"."sent_at" is not null)),
	CONSTRAINT "committee_meetings_signed" CHECK (("committee_meetings"."status" = 'signed') = ("committee_meetings"."signature_id" is not null and "committee_meetings"."signed_at" is not null)),
	CONSTRAINT "committee_meetings_cancelled" CHECK (("committee_meetings"."status" = 'cancelled') = ("committee_meetings"."cancelled_at" is not null and "committee_meetings"."cancelled_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "committee_meeting_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "committee_meeting_reminders_once_key" UNIQUE("tenant_id","meeting_id","day")
);
--> statement-breakpoint
CREATE TABLE "committee_meeting_attendees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "committee_meeting_attendees_once_key" UNIQUE("tenant_id","meeting_id","user_id"),
	CONSTRAINT "committee_meeting_attendees_status" CHECK ("committee_meeting_attendees"."status" in ('present', 'apologies'))
);
--> statement-breakpoint
CREATE TABLE "committee_minute_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" jsonb NOT NULL,
	"discussion" jsonb,
	"decision" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "committee_minute_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "committee_minute_items_meeting_id_key" UNIQUE("tenant_id","meeting_id","id")
);
--> statement-breakpoint
CREATE TABLE "committee_proposed_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" jsonb NOT NULL,
	"description" jsonb,
	"owner_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"org_unit_id" uuid,
	"strength" text DEFAULT 'intermediate' NOT NULL,
	"action_id" uuid,
	CONSTRAINT "committee_proposed_actions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "committee_proposed_actions_strength" CHECK ("committee_proposed_actions"."strength" in ('stronger', 'intermediate', 'weaker'))
);
--> statement-breakpoint
ALTER TABLE "committee_meetings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_meetings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meeting_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_meeting_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_meeting_reminders" ADD CONSTRAINT "committee_meeting_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meeting_attendees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_meeting_attendees" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_meeting_attendees" ADD CONSTRAINT "committee_meeting_attendees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_minute_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_minute_items" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_minute_items" ADD CONSTRAINT "committee_minute_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_proposed_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_proposed_actions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_proposed_actions" ADD CONSTRAINT "committee_proposed_actions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_committee_fk" FOREIGN KEY ("tenant_id","committee_id") REFERENCES "public"."committees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_pack_fk" FOREIGN KEY ("tenant_id","pack_id") REFERENCES "public"."report_packs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_chair_fk" FOREIGN KEY ("tenant_id","chair_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_sent_by_fk" FOREIGN KEY ("tenant_id","sent_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_cancelled_by_fk" FOREIGN KEY ("tenant_id","cancelled_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meetings" ADD CONSTRAINT "committee_meetings_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meeting_reminders" ADD CONSTRAINT "committee_meeting_reminders_meeting_fk" FOREIGN KEY ("tenant_id","meeting_id") REFERENCES "public"."committee_meetings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meeting_attendees" ADD CONSTRAINT "committee_meeting_attendees_meeting_fk" FOREIGN KEY ("tenant_id","meeting_id") REFERENCES "public"."committee_meetings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_meeting_attendees" ADD CONSTRAINT "committee_meeting_attendees_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_minute_items" ADD CONSTRAINT "committee_minute_items_meeting_fk" FOREIGN KEY ("tenant_id","meeting_id") REFERENCES "public"."committee_meetings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_proposed_actions" ADD CONSTRAINT "committee_proposed_actions_item_fk" FOREIGN KEY ("tenant_id","meeting_id","item_id") REFERENCES "public"."committee_minute_items"("tenant_id","meeting_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_proposed_actions" ADD CONSTRAINT "committee_proposed_actions_owner_fk" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_proposed_actions" ADD CONSTRAINT "committee_proposed_actions_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "committee_meetings_committee_idx" ON "committee_meetings" USING btree ("tenant_id","committee_id","meeting_on");--> statement-breakpoint
CREATE INDEX "committee_minute_items_meeting_idx" ON "committee_minute_items" USING btree ("tenant_id","meeting_id","position");--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_about_one_thing";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed')));--> statement-breakpoint

-- Grants. A meeting is never deleted by the application; its attendees,
-- items and proposed actions are, while its minutes are being written.
GRANT SELECT, INSERT, UPDATE ON committee_meetings TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON committee_meeting_reminders TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON committee_meeting_attendees TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON committee_minute_items TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON committee_proposed_actions TO trustline_app;--> statement-breakpoint

-- Signed or cancelled minutes do not change (decision 5), in the database
-- too: not the meeting, its attendees, items or proposed actions. Deleting
-- is refused to the application only: a client's data deleted at the end of
-- its contract takes them with it.
CREATE OR REPLACE FUNCTION "committee_minutes_open"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  meeting uuid := CASE TG_OP WHEN 'DELETE' THEN OLD."meeting_id" ELSE NEW."meeting_id" END;
BEGIN
  IF TG_OP = 'DELETE' AND current_user <> 'trustline_app' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT FROM "committee_meetings" m WHERE m."id" = meeting AND m."status" IN ('signed', 'cancelled'))
    OR (TG_OP = 'UPDATE' AND NEW."meeting_id" IS DISTINCT FROM OLD."meeting_id")
  THEN
    RAISE EXCEPTION 'signed or cancelled minutes do not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'committee_minutes_fixed', TABLE = TG_TABLE_NAME;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "committee_meeting_attendees_fixed"
  BEFORE INSERT OR UPDATE OR DELETE ON "committee_meeting_attendees"
  FOR EACH ROW EXECUTE FUNCTION "committee_minutes_open"();--> statement-breakpoint
CREATE OR REPLACE TRIGGER "committee_minute_items_fixed"
  BEFORE INSERT OR UPDATE OR DELETE ON "committee_minute_items"
  FOR EACH ROW EXECUTE FUNCTION "committee_minutes_open"();--> statement-breakpoint
CREATE OR REPLACE TRIGGER "committee_proposed_actions_fixed"
  BEFORE INSERT OR UPDATE OR DELETE ON "committee_proposed_actions"
  FOR EACH ROW EXECUTE FUNCTION "committee_minutes_open"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "committee_meeting_open"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user <> 'trustline_app' THEN
    RETURN OLD;
  END IF;
  IF OLD."status" IN ('signed', 'cancelled') THEN
    RAISE EXCEPTION 'signed or cancelled minutes do not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'committee_minutes_fixed', TABLE = TG_TABLE_NAME;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "committee_meetings_fixed"
  BEFORE UPDATE OR DELETE ON "committee_meetings"
  FOR EACH ROW EXECUTE FUNCTION "committee_meeting_open"();
--> statement-breakpoint

-- The new permissions for the built-in roles of the clients that exist
-- (docs/specs/committees.md, decision 2): both to the Administrator and the
-- Quality officer, reading to the External reviewer. Audited per client.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT g."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', g."tenant_id",
  jsonb_build_object(
    'migration', '0106_committee_meetings',
    'roles', jsonb_agg(g."code" ORDER BY g."code"),
    'permissionsAdded', jsonb_object_agg(g."code", g."added")
  )
FROM (
  SELECT r."tenant_id", r."code",
    to_jsonb(ARRAY(SELECT p FROM unnest(v.perms) AS p WHERE NOT (p = ANY (r."permissions")))) AS "added"
  FROM "roles" r
  JOIN (VALUES
    ('administrator', ARRAY['committees.view', 'committees.manage']::text[]),
    ('quality_officer', ARRAY['committees.view', 'committees.manage']::text[]),
    ('external_reviewer', ARRAY['committees.view']::text[])
  ) AS v(code, perms) ON v.code = r."code"
  WHERE r."is_system" AND NOT (r."permissions" @> v.perms)
) g
WHERE NOT EXISTS (
  SELECT FROM "audit_log" a
  WHERE a."tenant_id" = g."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
    AND a."changes" ->> 'migration' = '0106_committee_meetings'
)
GROUP BY g."tenant_id";--> statement-breakpoint
UPDATE "roles" r SET "permissions" = r."permissions" || ARRAY(
    SELECT p FROM unnest(ARRAY['committees.view', 'committees.manage']::text[]) AS p
    WHERE NOT (p = ANY (r."permissions")))
WHERE r."is_system" AND r."code" IN ('administrator', 'quality_officer')
  AND NOT (r."permissions" @> ARRAY['committees.view', 'committees.manage']::text[]);--> statement-breakpoint
UPDATE "roles" r SET "permissions" = array_append(r."permissions", 'committees.view')
WHERE r."is_system" AND r."code" = 'external_reviewer'
  AND NOT ('committees.view' = ANY (r."permissions"));
