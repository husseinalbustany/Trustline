-- The key the composite foreign keys below point at comes first.
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
CREATE TYPE "public"."ai_insight_runs" AS ENUM('on_request', 'on_arrival', 'daily');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_kind" AS ENUM('triage', 'duplicates', 'closure_summary', 'cause_hypotheses');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_status" AS ENUM('pending', 'open', 'empty', 'withheld', 'failed', 'used', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_trigger" AS ENUM('request', 'arrival', 'daily');--> statement-breakpoint
CREATE TYPE "public"."assistant_action_kind" AS ENUM('comment_incident', 'start_draft', 'other');--> statement-breakpoint
CREATE TYPE "public"."assistant_action_status" AS ENUM('proposed', 'done', 'refused', 'cancelled', 'expired', 'confirming');--> statement-breakpoint
CREATE TYPE "public"."assistant_role" AS ENUM('user', 'assistant');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'ai_specialist_named';--> statement-breakpoint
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
CREATE TABLE "assistant_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "assistant_action_kind" NOT NULL,
	"params" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"status" "assistant_action_status" NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "assistant_actions_decided" CHECK (("assistant_actions"."status"::text in ('proposed', 'confirming')) = ("assistant_actions"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "assistant_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"locale" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_conversations_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "assistant_conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"role" "assistant_role" NOT NULL,
	"text" text NOT NULL,
	"sources" jsonb,
	"options" jsonb,
	"looked_up" jsonb,
	"ai_request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_messages_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "assistant_messages_seq_key" UNIQUE("tenant_id","conversation_id","seq"),
	CONSTRAINT "assistant_messages_text" CHECK (length("assistant_messages"."text") between 1 and 8000)
);
--> statement-breakpoint
ALTER TABLE "assistant_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"answers" boolean DEFAULT false NOT NULL,
	"actions" boolean DEFAULT false NOT NULL,
	"retention_days" integer DEFAULT 90 NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_settings_retention" CHECK ("assistant_settings"."retention_days" between 7 and 365)
);
--> statement-breakpoint
ALTER TABLE "assistant_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_usage" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"messages" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "assistant_usage_tenant_id_user_id_hour_pk" PRIMARY KEY("tenant_id","user_id","hour"),
	CONSTRAINT "assistant_usage_messages" CHECK ("assistant_usage"."messages" >= 0)
);
--> statement-breakpoint
ALTER TABLE "assistant_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_conversation_fk" FOREIGN KEY ("tenant_id","conversation_id") REFERENCES "public"."assistant_conversations"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_message_fk" FOREIGN KEY ("tenant_id","message_id") REFERENCES "public"."assistant_messages"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_conversation_fk" FOREIGN KEY ("tenant_id","conversation_id") REFERENCES "public"."assistant_conversations"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_messages" ADD CONSTRAINT "assistant_messages_ai_request_fk" FOREIGN KEY ("tenant_id","ai_request_id") REFERENCES "public"."ai_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_agreements_tenant_idx" ON "ai_agreements" USING btree ("tenant_id","kind","signed_at");--> statement-breakpoint
CREATE INDEX "ai_suggestions_incident_idx" ON "ai_suggestions" USING btree ("tenant_id","incident_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_suggestions_outcome_idx" ON "ai_suggestions" USING btree ("tenant_id","created_at","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_suggestions_automatic_once" ON "ai_suggestions" USING btree ("tenant_id","incident_id","kind") WHERE "ai_suggestions"."trigger" <> 'request';--> statement-breakpoint
CREATE INDEX "assistant_actions_conversation_idx" ON "assistant_actions" USING btree ("tenant_id","conversation_id");--> statement-breakpoint
CREATE INDEX "assistant_conversations_user_idx" ON "assistant_conversations" USING btree ("tenant_id","user_id","last_activity_at");--> statement-breakpoint
CREATE INDEX "assistant_messages_created_idx" ON "assistant_messages" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD CONSTRAINT "ai_platform_settings_insights_cleared_by_platform_admins_id_fk" FOREIGN KEY ("insights_cleared_by") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafting_messages" ADD CONSTRAINT "drafting_messages_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafting_messages" ADD CONSTRAINT "drafting_messages_ai_request_fk" FOREIGN KEY ("tenant_id","ai_request_id") REFERENCES "public"."ai_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafting_versions" ADD CONSTRAINT "drafting_versions_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafting_versions" ADD CONSTRAINT "drafting_versions_ai_request_fk" FOREIGN KEY ("tenant_id","ai_request_id") REFERENCES "public"."ai_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD CONSTRAINT "ai_platform_settings_insights_cleared" CHECK (not "ai_platform_settings"."insights_cleared" or ("ai_platform_settings"."insights_cleared_basis" in ('legal_review', 'entity_recognition') and length("ai_platform_settings"."insights_clearance_reference") between 1 and 500 and "ai_platform_settings"."insights_cleared_by" is not null and "ai_platform_settings"."insights_cleared_at" is not null));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_agreements" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ai_agreements_platform" ON "ai_agreements" AS PERMISSIVE FOR ALL TO "trustline_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_insight_settings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_suggestions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assistant_actions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assistant_actions_own" ON "assistant_actions" AS RESTRICTIVE FOR ALL TO "trustline_app" USING ("assistant_actions"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("assistant_actions"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assistant_conversations" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assistant_conversations_own" ON "assistant_conversations" AS RESTRICTIVE FOR ALL TO "trustline_app" USING ("assistant_conversations"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("assistant_conversations"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assistant_messages" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assistant_messages_own" ON "assistant_messages" AS RESTRICTIVE FOR ALL TO "trustline_app" USING (exists (select 1 from assistant_conversations c where c.tenant_id = "assistant_messages"."tenant_id" and c.id = "assistant_messages"."conversation_id" and c.user_id = nullif(current_setting('app.user_id', true), '')::uuid)) WITH CHECK (exists (select 1 from assistant_conversations c where c.tenant_id = "assistant_messages"."tenant_id" and c.id = "assistant_messages"."conversation_id" and c.user_id = nullif(current_setting('app.user_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assistant_settings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assistant_usage" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assistant_usage_own" ON "assistant_usage" AS RESTRICTIVE FOR ALL TO "trustline_app" USING ("assistant_usage"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("assistant_usage"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);