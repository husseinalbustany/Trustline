ALTER TYPE "public"."notification_kind" ADD VALUE 'report_pack_to_sign' BEFORE 'action_assigned';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'report_pack_drafted' BEFORE 'action_assigned';--> statement-breakpoint
ALTER TABLE "report_packs" ALTER COLUMN "prepared_by" DROP NOT NULL;