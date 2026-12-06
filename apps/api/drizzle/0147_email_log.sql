CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"queue_id" uuid,
	"user_id" uuid,
	"category" text NOT NULL,
	"kind" text NOT NULL,
	"to_address" text,
	"subject" text,
	"locale" text,
	"status" text NOT NULL,
	"reason" text,
	"last_error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"route" text,
	"connection_kind" text,
	"queued_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_log_queue_key" UNIQUE("tenant_id","queue_id"),
	CONSTRAINT "email_log_category" CHECK ("email_log"."category" in ('immediate', 'daily_digest', 'weekly_digest', 'request')),
	CONSTRAINT "email_log_kind" CHECK ("email_log"."kind" ~ '^[a-z_]{1,60}$'),
	CONSTRAINT "email_log_status" CHECK ("email_log"."status" in ('sent', 'kept', 'skipped', 'expired', 'failed', 'retrying')),
	CONSTRAINT "email_log_reason" CHECK ("email_log"."reason" is null or "email_log"."reason" ~ '^[a-z_]{1,40}$'),
	CONSTRAINT "email_log_error" CHECK ("email_log"."last_error" is null or "email_log"."last_error" ~ '^[A-Za-z0-9_]{1,40}$'),
	CONSTRAINT "email_log_to_address" CHECK ("email_log"."to_address" is null or length("email_log"."to_address") between 1 and 320),
	CONSTRAINT "email_log_subject" CHECK ("email_log"."subject" is null or length("email_log"."subject") between 1 and 300),
	CONSTRAINT "email_log_locale" CHECK ("email_log"."locale" is null or "email_log"."locale" in ('en', 'ar', 'fr')),
	CONSTRAINT "email_log_attempts" CHECK ("email_log"."attempts" >= 0),
	CONSTRAINT "email_log_route" CHECK ("email_log"."route" is null or "email_log"."route" in ('connection', 'deployment', 'outbox')),
	CONSTRAINT "email_log_connection_kind" CHECK (("email_log"."connection_kind" is not null) = ("email_log"."route" is not distinct from 'connection') and ("email_log"."connection_kind" is null or "email_log"."connection_kind" in ('smtp', 'sendgrid'))),
	CONSTRAINT "email_log_recipient" CHECK (("email_log"."user_id" is null) = ("email_log"."kind" = 'connection_test'))
);
--> statement-breakpoint
ALTER TABLE "email_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_log_queued_idx" ON "email_log" USING btree ("tenant_id","queued_at","id");--> statement-breakpoint
CREATE INDEX "email_log_user_idx" ON "email_log" USING btree ("tenant_id","user_id","queued_at");--> statement-breakpoint
CREATE INDEX "email_log_updated_idx" ON "email_log" USING btree ("tenant_id","updated_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "email_log" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);