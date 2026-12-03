-- The records a committee minute item discussed (quality review 8,
-- should-fix 2): incidents, investigations and risks, by tenant-safe
-- composite keys, frozen with the minutes once signed or cancelled (the
-- same trigger as the minutes' other tables). Written by hand; numbered
-- 0122 and registered in meta/_journal.json. Safe to repeat.
CREATE TABLE IF NOT EXISTS "committee_item_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"record_type" text NOT NULL,
	"incident_id" uuid,
	"investigation_id" uuid,
	"risk_id" uuid,
	"reference" text NOT NULL,
	"added_by" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "committee_item_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "committee_item_records_once_key" UNIQUE("tenant_id","item_id","reference"),
	CONSTRAINT "committee_item_records_one_record" CHECK (("committee_item_records"."record_type" = 'incident' and "committee_item_records"."incident_id" is not null and "committee_item_records"."investigation_id" is null and "committee_item_records"."risk_id" is null)
        or ("committee_item_records"."record_type" = 'investigation' and "committee_item_records"."investigation_id" is not null and "committee_item_records"."incident_id" is null and "committee_item_records"."risk_id" is null)
        or ("committee_item_records"."record_type" = 'risk' and "committee_item_records"."risk_id" is not null and "committee_item_records"."incident_id" is null and "committee_item_records"."investigation_id" is null))
);--> statement-breakpoint
ALTER TABLE "committee_item_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "committee_item_records";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "committee_item_records" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "committee_item_records" DROP CONSTRAINT IF EXISTS "committee_item_records_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "committee_item_records" ADD CONSTRAINT "committee_item_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_item_records" DROP CONSTRAINT IF EXISTS "committee_item_records_item_fk";--> statement-breakpoint
ALTER TABLE "committee_item_records" ADD CONSTRAINT "committee_item_records_item_fk" FOREIGN KEY ("tenant_id","meeting_id","item_id") REFERENCES "public"."committee_minute_items"("tenant_id","meeting_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_item_records" DROP CONSTRAINT IF EXISTS "committee_item_records_incident_fk";--> statement-breakpoint
ALTER TABLE "committee_item_records" ADD CONSTRAINT "committee_item_records_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_item_records" DROP CONSTRAINT IF EXISTS "committee_item_records_investigation_fk";--> statement-breakpoint
ALTER TABLE "committee_item_records" ADD CONSTRAINT "committee_item_records_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_item_records" DROP CONSTRAINT IF EXISTS "committee_item_records_risk_fk";--> statement-breakpoint
ALTER TABLE "committee_item_records" ADD CONSTRAINT "committee_item_records_risk_fk" FOREIGN KEY ("tenant_id","risk_id") REFERENCES "public"."risks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "committee_item_records" DROP CONSTRAINT IF EXISTS "committee_item_records_added_by_fk";--> statement-breakpoint
ALTER TABLE "committee_item_records" ADD CONSTRAINT "committee_item_records_added_by_fk" FOREIGN KEY ("tenant_id","added_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "committee_item_records_incident_idx" ON "committee_item_records" USING btree ("tenant_id","incident_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "committee_item_records_investigation_idx" ON "committee_item_records" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "committee_item_records_risk_idx" ON "committee_item_records" USING btree ("tenant_id","risk_id");--> statement-breakpoint
-- Frozen with the minutes: no change once signed or cancelled.
CREATE OR REPLACE TRIGGER "committee_item_records_fixed"
  BEFORE INSERT OR UPDATE OR DELETE ON "committee_item_records"
  FOR EACH ROW EXECUTE FUNCTION "committee_minutes_open"();--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON committee_item_records TO trustline_app;
