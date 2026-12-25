ALTER TABLE "incidents" ADD COLUMN "submission_id" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_submission_key" UNIQUE("tenant_id","reported_by","submission_id");--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_submission_named" CHECK ("incidents"."submission_id" is null or "incidents"."reported_by" is not null);