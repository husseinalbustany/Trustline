-- Quality review 6 (investigations): I1 sentinel events tracked from the
-- day they were reported, with a deadline that is never moved; I2 the
-- stated reasons signed with the report. Written by hand from a generated
-- probe; unnumbered. Every statement is safe to repeat (security review
-- 29).
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'sentinel_without_investigation';--> statement-breakpoint
ALTER TABLE "investigation_settings" ADD COLUMN IF NOT EXISTS "untracked_alert_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "investigation_settings" DROP CONSTRAINT IF EXISTS "investigation_settings_untracked_days";--> statement-breakpoint
ALTER TABLE "investigation_settings" ADD CONSTRAINT "investigation_settings_untracked_days" CHECK ("investigation_settings"."untracked_alert_days" between 1 and 90);--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "sentinel_due_on" date;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "no_recommendation_reason" jsonb;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN IF NOT EXISTS "no_strong_action_reason" jsonb;--> statement-breakpoint
-- The deadline of the open and in-review investigations covering a
-- sentinel event: the day the earliest was reported, on the client's
-- calendar, plus its sentinel days (45 without settings). Approved and
-- cancelled ones change no more.
UPDATE "investigations" v SET "sentinel_due_on" = d."due"
FROM (
  SELECT l."investigation_id", min(((n."reported_at" AT TIME ZONE t."time_zone")::date + coalesce(s."sentinel_days", 45))) AS "due"
  FROM "investigation_incidents" l
  JOIN "incidents" n ON n."id" = l."incident_id" AND n."sentinel_flagged"
  JOIN "tenants" t ON t."id" = n."tenant_id"
  LEFT JOIN "investigation_settings" s ON s."tenant_id" = n."tenant_id"
  WHERE l."unlinked_at" IS NULL
  GROUP BY l."investigation_id"
) d
WHERE v."id" = d."investigation_id" AND v."status" IN ('open', 'in_review') AND v."sentinel_due_on" IS NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "investigation_sentinel_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investigation_sentinel_alerts_once_key" UNIQUE("tenant_id","incident_id")
);--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" DROP CONSTRAINT IF EXISTS "investigation_sentinel_alerts_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" ADD CONSTRAINT "investigation_sentinel_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" DROP CONSTRAINT IF EXISTS "investigation_sentinel_alerts_incident_fk";--> statement-breakpoint
ALTER TABLE "investigation_sentinel_alerts" ADD CONSTRAINT "investigation_sentinel_alerts_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "investigation_sentinel_alerts";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_sentinel_alerts" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_sentinel_alerts TO trustline_app;
