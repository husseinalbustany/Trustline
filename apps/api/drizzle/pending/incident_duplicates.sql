-- Duplicate incident reports (docs/specs/incident-duplicates.md): a report
-- of an event already reported is closed with the status `duplicate`,
-- linked to the incident kept. Never folded, never deleted. Written by
-- hand, unnumbered; to be numbered and registered. Safe to repeat.
--
-- The new enum values are not used in this file (Postgres refuses a value
-- added in the same transaction): the checks compare `status::text`.
ALTER TYPE "public"."incident_status" ADD VALUE IF NOT EXISTS 'duplicate';--> statement-breakpoint
ALTER TYPE "public"."incident_event_kind" ADD VALUE IF NOT EXISTS 'marked_duplicate';--> statement-breakpoint
ALTER TYPE "public"."incident_event_kind" ADD VALUE IF NOT EXISTS 'duplicate_undone';--> statement-breakpoint

-- The incident kept, and who marked it when. Covered by the grant on the
-- whole table (SELECT, INSERT, UPDATE to trustline_app) and its
-- tenant_isolation policy.
ALTER TABLE "incidents" ADD COLUMN IF NOT EXISTS "duplicate_of" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN IF NOT EXISTS "duplicate_marked_by" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN IF NOT EXISTS "duplicate_marked_at" timestamp with time zone;--> statement-breakpoint

DO $$
BEGIN
  -- Within the same client only.
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'incidents_duplicate_of_fk') THEN
    ALTER TABLE "incidents" ADD CONSTRAINT "incidents_duplicate_of_fk"
      FOREIGN KEY ("tenant_id", "duplicate_of") REFERENCES "public"."incidents"("tenant_id", "id");
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'incidents_duplicate_marked_by_fk') THEN
    ALTER TABLE "incidents" ADD CONSTRAINT "incidents_duplicate_marked_by_fk"
      FOREIGN KEY ("tenant_id", "duplicate_marked_by") REFERENCES "public"."users"("tenant_id", "id");
  END IF;
  -- A duplicate, and only a duplicate, points to the incident kept, never
  -- to itself, and says who marked it when.
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'incidents_duplicate_link') THEN
    ALTER TABLE "incidents" ADD CONSTRAINT "incidents_duplicate_link" CHECK (
      ("status"::text = 'duplicate') = ("duplicate_of" IS NOT NULL)
      AND ("duplicate_of" IS NULL OR "duplicate_of" <> "id")
      AND (("duplicate_of" IS NULL) = ("duplicate_marked_at" IS NULL))
      AND ("duplicate_marked_by" IS NULL OR "duplicate_marked_at" IS NOT NULL));
  END IF;
END
$$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "incidents_duplicate_of_idx" ON "incidents" USING btree ("tenant_id", "duplicate_of") WHERE "duplicate_of" IS NOT NULL;--> statement-breakpoint

-- The kept incident is never itself a duplicate: no chains, whatever the
-- code does (checked again under lock by the API).
CREATE OR REPLACE FUNCTION "incidents_duplicate_kept_is_not_one"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."duplicate_of" IS NOT NULL AND NEW."duplicate_of" IS DISTINCT FROM OLD."duplicate_of" AND EXISTS (
    SELECT FROM "incidents" k
    WHERE k."tenant_id" = NEW."tenant_id" AND k."id" = NEW."duplicate_of" AND k."duplicate_of" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'the incident kept is not itself a duplicate'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'incidents_duplicate_kept_is_not_one',
            TABLE = 'incidents';
  END IF;
  -- Nor can an incident that others point to become one.
  IF NEW."duplicate_of" IS NOT NULL AND OLD."duplicate_of" IS NULL AND EXISTS (
    SELECT FROM "incidents" d WHERE d."tenant_id" = NEW."tenant_id" AND d."duplicate_of" = NEW."id"
  ) THEN
    RAISE EXCEPTION 'an incident kept for others cannot be a duplicate'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'incidents_duplicate_kept_is_not_one',
            TABLE = 'incidents';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "incidents_duplicate_kept_is_not_one"
BEFORE UPDATE OF "duplicate_of" ON "incidents"
FOR EACH ROW EXECUTE FUNCTION "incidents_duplicate_kept_is_not_one"();
