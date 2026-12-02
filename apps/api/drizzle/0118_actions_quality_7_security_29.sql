-- A check that finds an action not effective, with nothing more to be done
-- (quality review 7, decision 1): its source's managers are told, by email
-- at once. Written by hand, unnumbered; to be numbered and registered. Safe
-- to repeat. The kind is about an action (`action_id`), so
-- `notifications_about_one_thing` needs no change.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'action_not_effective' BEFORE 'risk_step_assigned';
--> statement-breakpoint
-- The text of a reopened action's earlier cycles can be corrected
-- (security review 29, M1): a correction inserts a `reopened` row that
-- replaces the old one, and only rows nothing replaces are shown; the old
-- text stays, restricted, and the table stays insert-only (no grant
-- changes: SELECT and INSERT only). Written by hand, unnumbered; to be
-- numbered and registered. Safe to repeat.
ALTER TABLE "action_text_versions" ADD COLUMN IF NOT EXISTS "replaces" uuid;--> statement-breakpoint
ALTER TABLE "action_text_versions" DROP CONSTRAINT IF EXISTS "action_text_versions_replaces_fk";--> statement-breakpoint
ALTER TABLE "action_text_versions" DROP CONSTRAINT IF EXISTS "action_text_versions_tenant_id_id_key";--> statement-breakpoint
ALTER TABLE "action_text_versions" ADD CONSTRAINT "action_text_versions_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "action_text_versions" ADD CONSTRAINT "action_text_versions_replaces_fk" FOREIGN KEY ("tenant_id","replaces") REFERENCES "public"."action_text_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- One replacement per row: a row is replaced once, then its replacement is.
CREATE UNIQUE INDEX IF NOT EXISTS "action_text_versions_replaces_key" ON "action_text_versions" ("tenant_id", "replaces") WHERE "replaces" IS NOT NULL;
