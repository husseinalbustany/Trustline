-- The effectiveness check followed through, evidence and corrections kept
-- (quality review 6, A1, A4, A6; decisions Q3, Q4, Q8; docs/specs/actions.md).
-- Written by hand, unnumbered; to be numbered and registered. Every
-- statement is safe to repeat.

-- 1. The check's reminders: due soon and overdue to whoever checks it,
-- escalated to the source's managers.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'action_check_due_soon' BEFORE 'risk_step_assigned';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'action_check_overdue' BEFORE 'risk_step_assigned';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'action_check_escalated' BEFORE 'risk_step_assigned';--> statement-breakpoint
ALTER TABLE "action_reminders" DROP CONSTRAINT IF EXISTS "action_reminders_kind";--> statement-breakpoint
ALTER TABLE "action_reminders" ADD CONSTRAINT "action_reminders_kind" CHECK ("action_reminders"."kind" in ('due_soon', 'overdue', 'escalated', 'check_due_soon', 'check_overdue', 'check_escalated'));--> statement-breakpoint

-- 2. The days after completion the check is due (default 90), and its day
-- on each completed action; the evidence's reference on completion.
ALTER TABLE "action_settings" ADD COLUMN IF NOT EXISTS "check_due_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "action_settings" DROP CONSTRAINT IF EXISTS "action_settings_check_due_days";--> statement-breakpoint
ALTER TABLE "action_settings" ADD CONSTRAINT "action_settings_check_due_days" CHECK ("action_settings"."check_due_days" between 1 and 365);--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "check_due_on" date;--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "evidence_reference" text;--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_evidence_reference";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_evidence_reference" CHECK ("actions"."evidence_reference" is null or length("actions"."evidence_reference") between 1 and 300);--> statement-breakpoint
-- Actions completed before: their check due from their completion, 90 days on.
UPDATE "actions" SET "check_due_on" = ("completed_at" AT TIME ZONE COALESCE((SELECT t."time_zone" FROM "tenants" t WHERE t."id" = "actions"."tenant_id"), 'UTC'))::date + 90
WHERE "status" = 'completed' AND "check_due_on" IS NULL AND "completed_at" IS NOT NULL;--> statement-breakpoint

-- 3. Text an action no longer shows, never destroyed: insert-only.
CREATE TABLE IF NOT EXISTS "action_text_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"action_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"field" text NOT NULL,
	"note_id" uuid,
	"text" jsonb NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"superseded_by" uuid NOT NULL,
	"superseded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_text_versions_reason" CHECK ("action_text_versions"."reason" in ('corrected', 'reopened')),
	CONSTRAINT "action_text_versions_field" CHECK ("action_text_versions"."field" in ('title', 'description', 'completionNote', 'verificationNote', 'cancelReason', 'evidenceReference', 'note', 'cycle'))
);--> statement-breakpoint
ALTER TABLE "action_text_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "action_text_versions";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "action_text_versions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "action_text_versions" DROP CONSTRAINT IF EXISTS "action_text_versions_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "action_text_versions" ADD CONSTRAINT "action_text_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_text_versions" DROP CONSTRAINT IF EXISTS "action_text_versions_action_fk";--> statement-breakpoint
ALTER TABLE "action_text_versions" ADD CONSTRAINT "action_text_versions_action_fk" FOREIGN KEY ("tenant_id","action_id") REFERENCES "public"."actions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_text_versions" DROP CONSTRAINT IF EXISTS "action_text_versions_by_fk";--> statement-breakpoint
ALTER TABLE "action_text_versions" ADD CONSTRAINT "action_text_versions_by_fk" FOREIGN KEY ("tenant_id","superseded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "action_text_versions_action_idx" ON "action_text_versions" USING btree ("tenant_id","action_id");--> statement-breakpoint
GRANT SELECT, INSERT ON action_text_versions TO trustline_app;
