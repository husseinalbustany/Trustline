-- Security review 39 of the redaction register (0138). Safe to run again.

-- M2: the unkeyed hash of the masked value could be brute-forced back to a
-- card number. Dropped, with the check that named it.
ALTER TABLE "audit_redactions" DROP CONSTRAINT IF EXISTS "audit_redactions_hashes";--> statement-breakpoint
ALTER TABLE "audit_redactions" DROP COLUMN IF EXISTS "original_value_hash";--> statement-breakpoint
ALTER TABLE "audit_redactions" ADD CONSTRAINT "audit_redactions_hashes" CHECK ("audit_redactions"."original_body_hash" ~ '^[0-9a-f]{64}$' and "audit_redactions"."redacted_body_hash" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
-- And out of Trustline's own log, where the job copied it.
UPDATE "platform_audit_log" SET "details" = "details" - 'originalValueHash'
WHERE "action" = 'audit_redaction' AND "details" ? 'originalValueHash';--> statement-breakpoint

-- M1, C2, S3: the marker, who at Trustline ran the job, and the job's
-- signature. Rows written before have none, and the check treats them as
-- not recorded.
ALTER TABLE "audit_redactions" ADD COLUMN IF NOT EXISTS "marker" text;--> statement-breakpoint
ALTER TABLE "audit_redactions" ADD COLUMN IF NOT EXISTS "operator" text;--> statement-breakpoint
ALTER TABLE "audit_redactions" ADD COLUMN IF NOT EXISTS "key_id" text;--> statement-breakpoint
ALTER TABLE "audit_redactions" ADD COLUMN IF NOT EXISTS "signature" text;--> statement-breakpoint
ALTER TABLE "audit_redactions" DROP CONSTRAINT IF EXISTS "audit_redactions_signed_whole";--> statement-breakpoint
ALTER TABLE "audit_redactions" ADD CONSTRAINT "audit_redactions_signed_whole" CHECK (("audit_redactions"."key_id" is null) = ("audit_redactions"."signature" is null));


-- M1: the organization told the first time a check reads a redaction.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'audit_entry_redacted';--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'audit_entry_redacted', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'report_pack_unsent', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest', 'committee_minutes_not_sent', 'committee_minutes_signature_due', 'committee_minutes_returned', 'committee_not_met', 'provider_aoc_expiring', 'provider_aoc_expired', 'provider_review_due', 'provider_review_overdue', 'control_check_due', 'control_check_overdue', 'control_check_review_due', 'inventory_crypto_expiring', 'inventory_crypto_expired', 'control_check_review_overdue')));--> statement-breakpoint

-- C1: the insert-only triggers of 0138 refuse the application and platform
-- roles; for the owner they are a guard against accidents only (replica
-- mode or DISABLE TRIGGER get round them). Integrity comes from the
-- signature, which the chain check verifies.
