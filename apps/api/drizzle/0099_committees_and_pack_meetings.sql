-- Quality review 4, P1 (decided): one list of committees, and a committee
-- pack presented to one of them at a meeting. Written by hand, to be put in
-- the journal at the merge. Safe to repeat.

-- 1. The risk module's committees become the organization's committees:
-- the table and its constraints and indexes renamed, nothing else changed
-- (grants, the tenant policy and every reference follow the table).
DO $$
DECLARE c record;
BEGIN
  IF to_regclass('public.risk_committees') IS NOT NULL AND to_regclass('public.committees') IS NULL THEN
    ALTER TABLE "risk_committees" RENAME TO "committees";
  END IF;
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.committees'::regclass AND conname LIKE 'risk\_committees\_%'
  LOOP
    EXECUTE format('ALTER TABLE "committees" RENAME CONSTRAINT %I TO %I', c.conname, substr(c.conname, 6));
  END LOOP;
  FOR c IN
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'committees' AND indexname LIKE 'risk\_committees\_%'
  LOOP
    EXECUTE format('ALTER INDEX %I RENAME TO %I', c.indexname, substr(c.indexname, 6));
  END LOOP;
END
$$;--> statement-breakpoint

-- 2. The chair's signature that the pack was presented to and reviewed by
-- its committee at its meeting.
ALTER TYPE "public"."signature_meaning" ADD VALUE IF NOT EXISTS 'pack_reviewed_by_committee';--> statement-breakpoint

-- 3. The pack's committee and meeting day, named when it is sent for
-- signature (required then by the application; packs sent before this
-- have neither).
ALTER TABLE "report_packs" ADD COLUMN IF NOT EXISTS "committee_id" uuid;--> statement-breakpoint
ALTER TABLE "report_packs" ADD COLUMN IF NOT EXISTS "meeting_on" date;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'report_packs_committee_fk') THEN
    ALTER TABLE "report_packs" ADD CONSTRAINT "report_packs_committee_fk"
      FOREIGN KEY ("tenant_id", "committee_id") REFERENCES "public"."committees"("tenant_id", "id");
  END IF;
END
$$;--> statement-breakpoint

-- 4. Sent for signature, a pack keeps its committee and meeting day too
-- (the trigger of 0087, on updates only since 0088).
CREATE OR REPLACE FUNCTION "report_packs_keep_sent_content"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a committee pack is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_packs_kept', TABLE = 'report_packs';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."number" IS DISTINCT FROM OLD."number"
     OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."month" IS DISTINCT FROM OLD."month"
     OR NEW."org_unit_id" IS DISTINCT FROM OLD."org_unit_id"
     OR NEW."prepared_by" IS DISTINCT FROM OLD."prepared_by" THEN
    RAISE EXCEPTION 'a committee pack keeps its number, month and scope'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_packs_kept', TABLE = 'report_packs';
  END IF;
  IF OLD."status" = 'issued' THEN
    RAISE EXCEPTION 'an issued committee pack does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_packs_issued_fixed', TABLE = 'report_packs';
  END IF;
  IF OLD."status" = 'awaiting_signature' AND NEW."status" <> 'draft' AND (
    NEW."content" IS DISTINCT FROM OLD."content"
    OR NEW."commentary" IS DISTINCT FROM OLD."commentary"
    OR NEW."content_hash" IS DISTINCT FROM OLD."content_hash"
    OR NEW."content_salt" IS DISTINCT FROM OLD."content_salt"
    OR NEW."as_at" IS DISTINCT FROM OLD."as_at"
    OR NEW."chair_id" IS DISTINCT FROM OLD."chair_id"
    OR NEW."committee_id" IS DISTINCT FROM OLD."committee_id"
    OR NEW."meeting_on" IS DISTINCT FROM OLD."meeting_on"
    OR NEW."submitted_by" IS DISTINCT FROM OLD."submitted_by"
    OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at"
  ) THEN
    RAISE EXCEPTION 'a committee pack sent for signature keeps what was sent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_packs_sent_fixed', TABLE = 'report_packs';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'draft' AND NEW."status" = 'awaiting_signature')
    OR (OLD."status" = 'awaiting_signature' AND NEW."status" IN ('draft', 'issued'))
  ) THEN
    RAISE EXCEPTION 'a committee pack''s status does not go that way'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_packs_status_order', TABLE = 'report_packs';
  END IF;
  RETURN NEW;
END
$$;
