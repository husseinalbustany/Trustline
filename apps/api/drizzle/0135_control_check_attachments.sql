-- Evidence files on a control check occurrence (quality review 10, gap 2).
-- Safe to run again. The enum value is added first; the trigger function
-- compares the record type as text, so it may name the new value in the
-- same transaction.
ALTER TYPE "public"."attachment_record_type" ADD VALUE IF NOT EXISTS 'control_check_occurrence';--> statement-breakpoint

-- An attachment belongs to a record of its own client: now also an occurrence.
CREATE OR REPLACE FUNCTION "attachments_record_exists"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE found boolean;
BEGIN
  found := CASE NEW."record_type"::text
    WHEN 'incident' THEN EXISTS (SELECT FROM "incidents" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'action' THEN EXISTS (SELECT FROM "actions" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'investigation' THEN EXISTS (SELECT FROM "investigations" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'document' THEN EXISTS (SELECT FROM "documents" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'risk_review' THEN EXISTS (SELECT FROM "risk_reviews" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'provider_review' THEN EXISTS (SELECT FROM "provider_reviews" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'control_check_occurrence' THEN EXISTS (SELECT FROM "control_check_occurrences" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    ELSE false
  END;
  IF NOT found THEN
    RAISE EXCEPTION 'an attachment belongs to a record of its client'
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'attachments_record_exists', TABLE = 'attachments';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "attachments_record_exists"
BEFORE INSERT ON "attachments"
FOR EACH ROW EXECUTE FUNCTION "attachments_record_exists"();
