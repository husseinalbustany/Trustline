-- Compliance calendar, decision 12 (docs/specs/compliance-calendar.md):
-- a check performed before the client used the calendar, recorded later
-- with its true day. Additive: the day it was performed (null for every
-- occurrence there is: performed when recorded), whether it was recorded
-- later (false for all), why, and the reviewer's own signature meaning for
-- one. `performed_at` stays when the result was recorded. The application
-- role's table-wide grants (0129) cover the new columns; the trigger that
-- keeps a signed occurrence final covers them too. Safe to repeat.
ALTER TYPE "public"."signature_meaning" ADD VALUE IF NOT EXISTS 'control_check_reviewed_recorded_later' BEFORE 'reviewed';--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD COLUMN IF NOT EXISTS "performed_on" date;--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD COLUMN IF NOT EXISTS "recorded_late" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD COLUMN IF NOT EXISTS "recorded_late_reason" jsonb;--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DROP CONSTRAINT IF EXISTS "control_check_occurrences_recorded_late";--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD CONSTRAINT "control_check_occurrences_recorded_late" CHECK ("control_check_occurrences"."recorded_late" = ("control_check_occurrences"."performed_on" is not null) and "control_check_occurrences"."recorded_late" = ("control_check_occurrences"."recorded_late_reason" is not null) and (not "control_check_occurrences"."recorded_late" or ("control_check_occurrences"."evidence_reference" is not null and "control_check_occurrences"."performed_at" is not null)));
