-- Security review 46, M1: wrong two-factor codes typed inside a session (new
-- recovery codes) are counted on the person's two-factor row, apart from the
-- account's wrong passwords, and the fifth locks that use for 15 minutes.
-- Idempotent. No grant changes: trustline_app already holds SELECT, INSERT
-- and UPDATE on the whole table (0143), which covers new columns.
ALTER TABLE "user_two_factor" ADD COLUMN IF NOT EXISTS "failed_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_two_factor" ADD COLUMN IF NOT EXISTS "locked_until" timestamp with time zone;
