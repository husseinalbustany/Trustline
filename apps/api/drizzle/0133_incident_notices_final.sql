-- Security review 36, L3 (decision 4): a sent or not-required external
-- notification is final in the database too, as the compliance
-- calendar's signed occurrences are. The reminder job and the clock only
-- update pending rows. Written by hand, unnumbered; to be numbered and
-- registered. Safe to repeat.
CREATE OR REPLACE FUNCTION "public"."incident_notice_closed_is_final"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD."status" <> 'pending' THEN
    RAISE EXCEPTION 'incident notice % is % and final', OLD."id", OLD."status" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "incident_notice_closed_is_final" ON "incident_notices";
--> statement-breakpoint
CREATE TRIGGER "incident_notice_closed_is_final" BEFORE UPDATE ON "incident_notices" FOR EACH ROW EXECUTE FUNCTION "public"."incident_notice_closed_is_final"();
