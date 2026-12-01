-- The keys of the action sources whose tables come later (0105 made the
-- columns): to be numbered and registered at the merge, after the
-- migrations that make `investigations`, `committee_meetings` and
-- `committee_minute_items`. Each needs a unique (tenant_id, id) on its
-- table. Every statement is safe to repeat.
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_investigation_fk";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_committee_meeting_fk";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_committee_meeting_fk" FOREIGN KEY ("tenant_id","committee_meeting_id") REFERENCES "public"."committee_meetings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_committee_item_fk";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_committee_item_fk" FOREIGN KEY ("tenant_id","committee_item_id") REFERENCES "public"."committee_minute_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;
