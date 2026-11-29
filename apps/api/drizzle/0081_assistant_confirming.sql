ALTER TYPE "public"."assistant_action_status" ADD VALUE 'confirming';--> statement-breakpoint
ALTER TABLE "assistant_actions" DROP CONSTRAINT "assistant_actions_decided";--> statement-breakpoint
ALTER TABLE "assistant_actions" ADD CONSTRAINT "assistant_actions_decided" CHECK (("assistant_actions"."status"::text in ('proposed', 'confirming')) = ("assistant_actions"."decided_at" is null));