-- Security review 33, decision 4: the guard against chains of duplicates
-- (0123) also on INSERT, not only on UPDATE: no row is ever written that
-- points to a duplicate, or as a duplicate of something while others point
-- to it. Written by hand, unnumbered; to be numbered and registered. Safe
-- to repeat.
CREATE OR REPLACE FUNCTION "incidents_duplicate_kept_is_not_one"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."duplicate_of" IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW."duplicate_of" IS DISTINCT FROM OLD."duplicate_of")
    AND EXISTS (
      SELECT FROM "incidents" k
      WHERE k."tenant_id" = NEW."tenant_id" AND k."id" = NEW."duplicate_of" AND k."duplicate_of" IS NOT NULL
    ) THEN
    RAISE EXCEPTION 'the incident kept is not itself a duplicate'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'incidents_duplicate_kept_is_not_one',
            TABLE = 'incidents';
  END IF;
  -- Nor can an incident that others point to become one (on INSERT a new
  -- row has nothing pointing to it yet).
  IF TG_OP = 'UPDATE' AND NEW."duplicate_of" IS NOT NULL AND OLD."duplicate_of" IS NULL AND EXISTS (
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
BEFORE INSERT OR UPDATE OF "duplicate_of" ON "incidents"
FOR EACH ROW EXECUTE FUNCTION "incidents_duplicate_kept_is_not_one"();
