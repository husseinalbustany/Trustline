-- Quality review 10, items 5 and 7: the compliance calendar's reminders
-- and the inventory's key and certificate expiry reminders by email; a
-- performed control check left unsigned past REVIEW_OVERDUE_DAYS (7) is
-- escalated to its reviewer and those who manage compliance
-- (control_check_review_overdue, once per occurrence). Written by hand,
-- unnumbered; to be numbered and registered. Safe to repeat.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'control_check_review_overdue';
--> statement-breakpoint
ALTER TABLE "control_check_reminders" DROP CONSTRAINT IF EXISTS "control_check_reminders_kind";
--> statement-breakpoint
ALTER TABLE "control_check_reminders" ADD CONSTRAINT "control_check_reminders_kind" CHECK ("control_check_reminders"."kind" in ('due', 'overdue', 'review_due', 'review_overdue'));
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_about_one_thing";
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_about_one_thing" CHECK (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") <= 1 and (num_nonnulls("notifications"."incident_id", "notifications"."document_id", "notifications"."risk_id", "notifications"."action_id", "notifications"."training_assignment_id", "notifications"."training_session_id", "notifications"."investigation_id") = 1 or "notifications"."kind"::text in ('public_form_paused', 'acknowledgements_overdue_digest', 'email_turned_off', 'signing_pin_changed', 'signing_pin_locked', 'review_approval_turned_off', 'audit_chain_broken', 'policies_import_granted', 'external_access_changed', 'audit_chain_head', 'data_export_changed', 'ai_provider_changed', 'ai_allowance_warning', 'ai_allowance_reached', 'contract_ending', 'data_export_granted', 'risks_overdue_digest', 'report_pack_to_sign', 'report_pack_drafted', 'report_pack_unsent', 'training_overdue_digest', 'committee_meeting_scheduled', 'committee_meeting_tomorrow', 'committee_minutes_to_sign', 'committee_minutes_signed', 'investigations_overdue_digest', 'actions_overdue_digest', 'committee_minutes_not_sent', 'committee_minutes_signature_due', 'committee_minutes_returned', 'committee_not_met', 'provider_aoc_expiring', 'provider_aoc_expired', 'provider_review_due', 'provider_review_overdue', 'control_check_due', 'control_check_overdue', 'control_check_review_due', 'inventory_crypto_expiring', 'inventory_crypto_expired', 'control_check_review_overdue')));
