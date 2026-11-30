-- Reminders about training sessions (docs/specs/training.md, "Expiry,
-- renewal and reminders"): the day before, and not signed off two days
-- after. Written by hand from schema.ts, to be generated at the merge.
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_session_tomorrow';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'training_session_not_signed_off';--> statement-breakpoint
CREATE TABLE "training_session_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_session_reminders_once_key" UNIQUE("tenant_id","kind","session_id","day"),
	CONSTRAINT "training_session_reminders_kind" CHECK ("training_session_reminders"."kind" in ('tomorrow', 'not_signed_off'))
);
--> statement-breakpoint
ALTER TABLE "training_session_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "training_session_reminders" ADD CONSTRAINT "training_session_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_reminders" ADD CONSTRAINT "training_session_reminders_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."training_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_session_reminders" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Each reminder is claimed once: written, never changed.
GRANT SELECT, INSERT ON training_session_reminders TO trustline_app;
