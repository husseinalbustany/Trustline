-- External notifications of an incident (docs/specs/incident-notifications.md,
-- PCI DSS 12.10.1): its clock, the notifications it requires, each client's
-- defaults; the notification kind `incident_notice_overdue`. Written by
-- hand, unnumbered; to be numbered and registered. Safe to repeat.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'incident_notice_overdue';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "incident_notice_clocks" (
	"tenant_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"suspected_at" timestamp with time zone NOT NULL,
	"set_by" uuid,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incident_notice_clocks_pkey" PRIMARY KEY("tenant_id","incident_id")
);--> statement-breakpoint
ALTER TABLE "incident_notice_clocks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "incident_notice_defaults" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"defaults" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "incident_notice_defaults" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "incident_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"recipient_type" text NOT NULL,
	"name" text NOT NULL,
	"due_hours" integer,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"method" text,
	"their_reference" text,
	"not_required_reason" text,
	"note" text,
	"suggested" boolean DEFAULT false NOT NULL,
	"reminded_due_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incident_notices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "incident_notices_recipient_type" CHECK ("incident_notices"."recipient_type" in ('card_brand', 'acquirer', 'customer_bank', 'regulator', 'data_protection_authority', 'other')),
	CONSTRAINT "incident_notices_status" CHECK ("incident_notices"."status" in ('pending', 'sent', 'not_required')),
	CONSTRAINT "incident_notices_method" CHECK ("incident_notices"."method" is null or "incident_notices"."method" in ('email', 'portal', 'phone', 'letter', 'other')),
	CONSTRAINT "incident_notices_sent" CHECK (("incident_notices"."status" = 'sent') = ("incident_notices"."sent_at" is not null and "incident_notices"."method" is not null)),
	CONSTRAINT "incident_notices_not_required" CHECK (("incident_notices"."status" = 'not_required') = ("incident_notices"."not_required_reason" is not null)),
	CONSTRAINT "incident_notices_due_hours" CHECK ("incident_notices"."due_hours" is null or "incident_notices"."due_hours" between 0 and 8760)
);--> statement-breakpoint
ALTER TABLE "incident_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "incident_notice_clocks" DROP CONSTRAINT IF EXISTS "incident_notice_clocks_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "incident_notice_clocks" ADD CONSTRAINT "incident_notice_clocks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notice_clocks" DROP CONSTRAINT IF EXISTS "incident_notice_clocks_incident_fk";--> statement-breakpoint
ALTER TABLE "incident_notice_clocks" ADD CONSTRAINT "incident_notice_clocks_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notice_clocks" DROP CONSTRAINT IF EXISTS "incident_notice_clocks_set_by_fk";--> statement-breakpoint
ALTER TABLE "incident_notice_clocks" ADD CONSTRAINT "incident_notice_clocks_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notice_defaults" DROP CONSTRAINT IF EXISTS "incident_notice_defaults_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "incident_notice_defaults" ADD CONSTRAINT "incident_notice_defaults_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notice_defaults" DROP CONSTRAINT IF EXISTS "incident_notice_defaults_updated_by_fk";--> statement-breakpoint
ALTER TABLE "incident_notice_defaults" ADD CONSTRAINT "incident_notice_defaults_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notices" DROP CONSTRAINT IF EXISTS "incident_notices_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "incident_notices" ADD CONSTRAINT "incident_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notices" DROP CONSTRAINT IF EXISTS "incident_notices_incident_fk";--> statement-breakpoint
ALTER TABLE "incident_notices" ADD CONSTRAINT "incident_notices_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notices" DROP CONSTRAINT IF EXISTS "incident_notices_sent_by_fk";--> statement-breakpoint
ALTER TABLE "incident_notices" ADD CONSTRAINT "incident_notices_sent_by_fk" FOREIGN KEY ("tenant_id","sent_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_notices" DROP CONSTRAINT IF EXISTS "incident_notices_created_by_fk";--> statement-breakpoint
ALTER TABLE "incident_notices" ADD CONSTRAINT "incident_notices_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incident_notices_incident_idx" ON "incident_notices" USING btree ("tenant_id","incident_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incident_notices_due_idx" ON "incident_notices" USING btree ("tenant_id","due_at") WHERE "incident_notices"."status" = 'pending';--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "incident_notice_clocks";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "incident_notice_clocks" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "incident_notice_defaults";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "incident_notice_defaults" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "incident_notices";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "incident_notices" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- What the application may do: entries are changed, never deleted (one
-- not needed is marked so, with a reason).
GRANT SELECT, INSERT, UPDATE ON incident_notice_clocks TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON incident_notices TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON incident_notice_defaults TO trustline_app;
