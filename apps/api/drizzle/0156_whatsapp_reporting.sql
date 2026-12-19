CREATE TYPE "public"."whatsapp_report_status" AS ENUM('collecting', 'pending_review', 'confirmed', 'rejected');--> statement-breakpoint
ALTER TYPE "public"."incident_channel" ADD VALUE 'whatsapp';--> statement-breakpoint
CREATE TABLE "whatsapp_channels" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"phone_number_id" text NOT NULL,
	"display_number" text NOT NULL,
	"token_env" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"anonymous_allowed" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_channels_phoneNumberId_unique" UNIQUE("phone_number_id"),
	CONSTRAINT "whatsapp_channels_phone_number_id" CHECK ("whatsapp_channels"."phone_number_id" ~ '^[0-9]{5,30}$'),
	CONSTRAINT "whatsapp_channels_display_number" CHECK ("whatsapp_channels"."display_number" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "whatsapp_channels_token_env" CHECK ("whatsapp_channels"."token_env" ~ '^WHATSAPP_TOKEN_[A-Z0-9_]{1,50}$')
);
--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatsapp_link_codes" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_link_codes_tenant_id_user_id_pk" PRIMARY KEY("tenant_id","user_id"),
	CONSTRAINT "whatsapp_link_codes_code_key" UNIQUE("tenant_id","code_hash"),
	CONSTRAINT "whatsapp_link_codes_hash" CHECK ("whatsapp_link_codes"."code_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "whatsapp_link_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatsapp_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"wa_message_id" text NOT NULL,
	"sender_hash" text NOT NULL,
	"reply_to" text,
	"kind" text NOT NULL,
	"body" text,
	"media_id" text,
	"media_type" text,
	"storage_key" text,
	"transcript" text,
	"state" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"sent_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"report_id" uuid,
	CONSTRAINT "whatsapp_messages_wa_id_key" UNIQUE("tenant_id","wa_message_id"),
	CONSTRAINT "whatsapp_messages_wa_id" CHECK (length("whatsapp_messages"."wa_message_id") between 1 and 200),
	CONSTRAINT "whatsapp_messages_sender_hash" CHECK ("whatsapp_messages"."sender_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "whatsapp_messages_kind" CHECK ("whatsapp_messages"."kind" in ('text', 'audio', 'other')),
	CONSTRAINT "whatsapp_messages_state" CHECK ("whatsapp_messages"."state" in ('queued', 'done', 'held', 'failed')),
	CONSTRAINT "whatsapp_messages_body" CHECK ("whatsapp_messages"."body" is null or length("whatsapp_messages"."body") <= 4096),
	CONSTRAINT "whatsapp_messages_transcript" CHECK ("whatsapp_messages"."transcript" is null or length("whatsapp_messages"."transcript") <= 20000)
);
--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatsapp_numbers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"number_hash" text NOT NULL,
	"last4" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_numbers_number_key" UNIQUE("tenant_id","number_hash"),
	CONSTRAINT "whatsapp_numbers_user_key" UNIQUE("tenant_id","user_id"),
	CONSTRAINT "whatsapp_numbers_hash" CHECK ("whatsapp_numbers"."number_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "whatsapp_numbers_last4" CHECK ("whatsapp_numbers"."last4" ~ '^[0-9]{4}$')
);
--> statement-breakpoint
ALTER TABLE "whatsapp_numbers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatsapp_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"report_id" uuid,
	"to_sealed" text,
	"body" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"wa_message_id" text,
	"delivery" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "whatsapp_outbox_body" CHECK (length("whatsapp_outbox"."body") between 1 and 4096),
	CONSTRAINT "whatsapp_outbox_state" CHECK ("whatsapp_outbox"."state" in ('queued', 'sent', 'failed')),
	CONSTRAINT "whatsapp_outbox_delivery" CHECK ("whatsapp_outbox"."delivery" is null or "whatsapp_outbox"."delivery" in ('sent', 'delivered', 'read', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatsapp_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"status" "whatsapp_report_status" DEFAULT 'collecting' NOT NULL,
	"sender_hash" text NOT NULL,
	"reporter_id" uuid,
	"anonymous" boolean NOT NULL,
	"reply_to" text,
	"extraction" jsonb,
	"extraction_failed" boolean DEFAULT false NOT NULL,
	"incident_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"reject_reason" text,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purge_after" timestamp with time zone,
	"purged_at" timestamp with time zone,
	CONSTRAINT "whatsapp_reports_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "whatsapp_reports_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "whatsapp_reports_code" CHECK ("whatsapp_reports"."code" ~ '^WA-[A-Z2-9]{6}$'),
	CONSTRAINT "whatsapp_reports_sender_hash" CHECK ("whatsapp_reports"."sender_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "whatsapp_reports_anonymous" CHECK ("whatsapp_reports"."anonymous" = ("whatsapp_reports"."reporter_id" is null)),
	CONSTRAINT "whatsapp_reports_confirmed" CHECK (("whatsapp_reports"."status" = 'confirmed') = ("whatsapp_reports"."incident_id" is not null)),
	CONSTRAINT "whatsapp_reports_reject_reason" CHECK ("whatsapp_reports"."reject_reason" is null or length("whatsapp_reports"."reject_reason") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "whatsapp_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "whatsapp_channels" ADD CONSTRAINT "whatsapp_channels_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_link_codes" ADD CONSTRAINT "whatsapp_link_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_link_codes" ADD CONSTRAINT "whatsapp_link_codes_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_report_fk" FOREIGN KEY ("tenant_id","report_id") REFERENCES "public"."whatsapp_reports"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_numbers" ADD CONSTRAINT "whatsapp_numbers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_numbers" ADD CONSTRAINT "whatsapp_numbers_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_report_fk" FOREIGN KEY ("tenant_id","report_id") REFERENCES "public"."whatsapp_reports"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_reports" ADD CONSTRAINT "whatsapp_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_reports" ADD CONSTRAINT "whatsapp_reports_reporter_fk" FOREIGN KEY ("tenant_id","reporter_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_reports" ADD CONSTRAINT "whatsapp_reports_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_reports" ADD CONSTRAINT "whatsapp_reports_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."incidents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_messages_state_idx" ON "whatsapp_messages" USING btree ("tenant_id","state","next_attempt_at");--> statement-breakpoint
CREATE INDEX "whatsapp_messages_report_idx" ON "whatsapp_messages" USING btree ("tenant_id","report_id");--> statement-breakpoint
CREATE INDEX "whatsapp_outbox_state_idx" ON "whatsapp_outbox" USING btree ("tenant_id","state","next_attempt_at");--> statement-breakpoint
CREATE INDEX "whatsapp_outbox_wa_id_idx" ON "whatsapp_outbox" USING btree ("tenant_id","wa_message_id");--> statement-breakpoint
CREATE INDEX "whatsapp_reports_status_idx" ON "whatsapp_reports" USING btree ("tenant_id","status","last_message_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "whatsapp_channels" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatsapp_channels_app_read" ON "whatsapp_channels" AS PERMISSIVE FOR SELECT TO "trustline_app" USING (true);--> statement-breakpoint
CREATE POLICY "whatsapp_channels_platform" ON "whatsapp_channels" AS PERMISSIVE FOR ALL TO "trustline_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "whatsapp_link_codes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "whatsapp_messages" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "whatsapp_numbers" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "whatsapp_outbox" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "whatsapp_reports" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);