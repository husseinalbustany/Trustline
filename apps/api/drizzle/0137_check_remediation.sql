-- Remediation of a control check result not done or done with issues
-- (quality review 10, gap 3; PCI DSS 12.4.2.1). Safe to run again.
ALTER TYPE "public"."action_source" ADD VALUE IF NOT EXISTS 'control_check';--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD COLUMN IF NOT EXISTS "remediation_note" jsonb;--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN IF NOT EXISTS "control_check_occurrence_id" uuid;--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_control_check_occurrence_fk";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_control_check_occurrence_fk" FOREIGN KEY ("tenant_id","control_check_occurrence_id") REFERENCES "public"."control_check_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_source_column";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_source_column" CHECK (("actions"."source_type"::text = 'risk') = ("actions"."risk_id" is not null)
        and ("actions"."source_type"::text = 'assessment') = ("actions"."assessment_id" is not null)
        and ("actions"."assessment_row_id" is null or "actions"."assessment_id" is not null)
        and ("actions"."source_type"::text = 'incident') = ("actions"."incident_id" is not null)
        and ("actions"."source_type"::text = 'investigation') = ("actions"."investigation_id" is not null)
        and ("actions"."source_type"::text = 'committee') = ("actions"."committee_meeting_id" is not null)
        and ("actions"."committee_item_id" is null or "actions"."committee_meeting_id" is not null)
        and ("actions"."source_type"::text = 'control_check') = ("actions"."control_check_occurrence_id" is not null));
