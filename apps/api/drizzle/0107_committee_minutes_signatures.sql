-- Committees (docs/specs/committees.md, decision 5): a signature may be of
-- a committee meeting's minutes. Written by hand, unnumbered; to be numbered
-- and registered after 0104. Safe to repeat.
ALTER TABLE "signatures" DROP CONSTRAINT IF EXISTS "signatures_subject_type";--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version', 'training_record', 'training_attendance', 'training_session', 'training_online_part', 'committee_meeting'));
