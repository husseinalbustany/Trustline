-- Committee packs (docs/specs/reports-and-measures.md, step 8): the
-- application's grants, and what the database keeps of a pack once it has
-- gone to the committee's chair. Safe to repeat.

-- 1. The application makes and changes packs, and never deletes one.
GRANT SELECT, INSERT, UPDATE ON "report_packs" TO trustline_app;--> statement-breakpoint

-- 2. Sent for signature, a pack's content, commentary and hash are fixed:
-- it goes back to draft (sent back, which clears the hash and the chair),
-- or is issued by the chair's signature. Issued, nothing of it changes.
--   draft              -> awaiting_signature
--   awaiting_signature -> draft, issued
--   issued: final.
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
    OR NEW."as_at" IS DISTINCT FROM OLD."as_at"
    OR NEW."chair_id" IS DISTINCT FROM OLD."chair_id"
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
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "report_packs_sent_content_fixed"
BEFORE UPDATE OR DELETE ON "report_packs"
FOR EACH ROW EXECUTE FUNCTION "report_packs_keep_sent_content"();
