CREATE TYPE "public"."ai_insight_runs" AS ENUM('on_request', 'on_arrival', 'daily');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_kind" AS ENUM('triage', 'duplicates', 'closure_summary', 'cause_hypotheses');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_status" AS ENUM('pending', 'open', 'empty', 'withheld', 'failed', 'used', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_trigger" AS ENUM('request', 'arrival', 'daily');--> statement-breakpoint
CREATE TABLE "ai_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text DEFAULT 'medical_option' NOT NULL,
	"version" text NOT NULL,
	"locale" text NOT NULL,
	"text" text NOT NULL,
	"text_sha256" text NOT NULL,
	"signed_by" uuid NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"method" text NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"confirmation_reference" text,
	CONSTRAINT "ai_agreements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_agreements_kind" CHECK ("ai_agreements"."kind" = 'medical_option'),
	CONSTRAINT "ai_agreements_method" CHECK ("ai_agreements"."method" in ('password', 'pin')),
	CONSTRAINT "ai_agreements_text" CHECK (length("ai_agreements"."text") between 1 and 20000 and "ai_agreements"."text_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ai_agreements_confirmed" CHECK (("ai_agreements"."confirmed_at" is null) = ("ai_agreements"."confirmed_by" is null) and ("ai_agreements"."confirmed_at" is null) = ("ai_agreements"."confirmation_reference" is null) and ("ai_agreements"."confirmation_reference" is null or length("ai_agreements"."confirmation_reference") between 1 and 300))
);
--> statement-breakpoint
ALTER TABLE "ai_agreements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_insight_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"triage" boolean DEFAULT false NOT NULL,
	"duplicates" boolean DEFAULT false NOT NULL,
	"closure_summary" boolean DEFAULT false NOT NULL,
	"cause_hypotheses" boolean DEFAULT false NOT NULL,
	"runs" "ai_insight_runs" DEFAULT 'on_request' NOT NULL,
	"runs_since" timestamp with time zone,
	"daily_run_on" date,
	"medical_option" boolean DEFAULT false NOT NULL,
	"medical_option_by" uuid,
	"medical_option_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_insight_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"kind" "ai_suggestion_kind" NOT NULL,
	"trigger" "ai_suggestion_trigger" NOT NULL,
	"status" "ai_suggestion_status" NOT NULL,
	"locale" text NOT NULL,
	"medical" boolean DEFAULT false NOT NULL,
	"own_view" text,
	"content" jsonb,
	"evidence" jsonb,
	"confidence" text,
	"ai_request_id" uuid,
	"model" text,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"dismiss_reason" text,
	"specialist_id" uuid,
	CONSTRAINT "ai_suggestions_own_view" CHECK ("ai_suggestions"."own_view" is null or length("ai_suggestions"."own_view") between 1 and 4000),
	CONSTRAINT "ai_suggestions_dismiss_reason" CHECK ("ai_suggestions"."dismiss_reason" is null or length("ai_suggestions"."dismiss_reason") between 1 and 500),
	CONSTRAINT "ai_suggestions_decided" CHECK (("ai_suggestions"."status" in ('used', 'dismissed')) = ("ai_suggestions"."decided_by" is not null and "ai_suggestions"."decided_at" is not null)),
	CONSTRAINT "ai_suggestions_requested" CHECK (("ai_suggestions"."trigger" = 'request') = ("ai_suggestions"."requested_by" is not null))
);
--> statement-breakpoint
ALTER TABLE "ai_suggestions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD COLUMN "insights_cleared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD COLUMN "insights_cleared_basis" text;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD COLUMN "insights_clearance_reference" text;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD COLUMN "insights_cleared_by" uuid;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD COLUMN "insights_cleared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "incident_categories" ADD COLUMN "clinical" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "needs_medical_decision" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_agreements" ADD CONSTRAINT "ai_agreements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_agreements" ADD CONSTRAINT "ai_agreements_confirmed_by_platform_admins_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_agreements" ADD CONSTRAINT "ai_agreements_signed_by_fk" FOREIGN KEY ("tenant_id","signed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_insight_settings" ADD CONSTRAINT "ai_insight_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_insight_settings" ADD CONSTRAINT "ai_insight_settings_medical_option_by_fk" FOREIGN KEY ("tenant_id","medical_option_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_insight_settings" ADD CONSTRAINT "ai_insight_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_ai_request_fk" FOREIGN KEY ("tenant_id","ai_request_id") REFERENCES "public"."ai_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_specialist_fk" FOREIGN KEY ("tenant_id","specialist_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_agreements_tenant_idx" ON "ai_agreements" USING btree ("tenant_id","kind","signed_at");--> statement-breakpoint
CREATE INDEX "ai_suggestions_incident_idx" ON "ai_suggestions" USING btree ("tenant_id","incident_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_suggestions_outcome_idx" ON "ai_suggestions" USING btree ("tenant_id","created_at","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_suggestions_automatic_once" ON "ai_suggestions" USING btree ("tenant_id","incident_id","kind") WHERE "ai_suggestions"."trigger" <> 'request';--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD CONSTRAINT "ai_platform_settings_insights_cleared_by_platform_admins_id_fk" FOREIGN KEY ("insights_cleared_by") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD CONSTRAINT "ai_platform_settings_insights_cleared" CHECK (not "ai_platform_settings"."insights_cleared" or ("ai_platform_settings"."insights_cleared_basis" in ('legal_review', 'entity_recognition') and length("ai_platform_settings"."insights_clearance_reference") between 1 and 500 and "ai_platform_settings"."insights_cleared_by" is not null and "ai_platform_settings"."insights_cleared_at" is not null));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_agreements" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ai_agreements_platform" ON "ai_agreements" AS PERMISSIVE FOR ALL TO "trustline_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_insight_settings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_suggestions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);