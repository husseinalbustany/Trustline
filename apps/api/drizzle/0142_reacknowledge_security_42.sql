-- Security review 42 of "acknowledge again every N months"
-- (docs/specs/reacknowledgement.md). Safe to run again.
--
-- S1. Closing a round is decided by the database alone: the function
--     refuses unless the round is due, and itself moves the document to the
--     next round. Nothing else may change a document's round or the day it
--     opened: a trigger refuses it to every role that is not the table's
--     owner, and starts the rounds again when another version is published.
-- S2. A round's acknowledgements are moved in one statement, so that one
--     added while the round closes is never cleared without being kept.

-- 1. The guard on the two columns. (Column privileges would do the same,
--    but `trustline_app` holds UPDATE on the whole table: taking two columns
--    out means granting every other column by name, and every later
--    migration that adds a column would have to remember to grant it.)
CREATE OR REPLACE FUNCTION "documents_keep_acknowledgement_round"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_owner boolean := pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'USAGE');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_owner THEN
      NEW."acknowledgement_round" := 1;
      NEW."acknowledgement_round_on" := NULL;
    END IF;
    RETURN NEW;
  END IF;
  -- Another version published: its rounds start again, whoever publishes.
  IF NEW."published_version_id" IS DISTINCT FROM OLD."published_version_id" THEN
    NEW."acknowledgement_round" := 1;
    NEW."acknowledgement_round_on" := NULL;
    RETURN NEW;
  END IF;
  IF NOT v_owner AND (NEW."acknowledgement_round" IS DISTINCT FROM OLD."acknowledgement_round"
      OR NEW."acknowledgement_round_on" IS DISTINCT FROM OLD."acknowledgement_round_on") THEN
    RAISE EXCEPTION 'a round of acknowledgement is opened by closing the one before it'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'documents_acknowledgement_round_fixed', TABLE = 'documents';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "documents_acknowledgement_round_fixed" ON "documents";--> statement-breakpoint
CREATE TRIGGER "documents_acknowledgement_round_fixed" BEFORE INSERT OR UPDATE ON "documents"
FOR EACH ROW EXECUTE FUNCTION "documents_keep_acknowledgement_round"();--> statement-breakpoint

-- 2. Closing a round, and opening the next. `p_today` is the client's day
--    the caller closes it for: never later than the client's day by the
--    database's own clock, and the round must have run its months by then.
--    Returns the number of the round it opened.
DROP FUNCTION IF EXISTS "document_acknowledgements_close_round"(uuid);--> statement-breakpoint
DROP FUNCTION IF EXISTS "document_acknowledgements_close_round"(uuid, timestamp with time zone);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "document_acknowledgements_close_round"("p_version" uuid, "p_today" date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_document uuid;
  v_round integer;
  v_months integer;
  v_opened date;
  v_today date;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'a round is closed for one client' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT d."id", d."acknowledgement_round", d."reacknowledge_months",
         coalesce(d."acknowledgement_round_on", v."effective_on"),
         (now() AT TIME ZONE t."time_zone")::date
  INTO v_document, v_round, v_months, v_opened, v_today
  FROM "documents" d
  JOIN "document_versions" v ON v."tenant_id" = d."tenant_id" AND v."id" = d."published_version_id"
  JOIN "tenants" t ON t."id" = d."tenant_id"
  WHERE d."tenant_id" = v_tenant AND v."id" = p_version AND d."status" = 'active'
    AND d."reacknowledge_months" IS NOT NULL AND v."acknowledgement_required"
  FOR UPDATE OF d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this version is not one to be acknowledged again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_acknowledgements_round_closable', TABLE = 'document_acknowledgements';
  END IF;
  IF p_today IS NULL OR p_today > v_today THEN
    RAISE EXCEPTION 'a round is not closed for a day that has not come'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_acknowledgements_round_day', TABLE = 'document_acknowledgements';
  END IF;
  IF v_opened IS NULL OR (v_opened + make_interval(months => v_months))::date > p_today THEN
    RAISE EXCEPTION 'this round has not run its months'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_acknowledgements_round_due', TABLE = 'document_acknowledgements';
  END IF;
  WITH gone AS (
    DELETE FROM "document_acknowledgements" a
    WHERE a."tenant_id" = v_tenant AND a."version_id" = p_version
    RETURNING a.*
  )
  INSERT INTO "document_acknowledgement_rounds" ("tenant_id", "version_id", "user_id", "round", "assigned_at", "due_on", "acknowledged_at", "signature_id")
  SELECT g."tenant_id", g."version_id", g."user_id", v_round, g."assigned_at", g."due_on", g."acknowledged_at", g."signature_id"
  FROM gone g;
  UPDATE "documents" d
  SET "acknowledgement_round" = v_round + 1, "acknowledgement_round_on" = p_today
  WHERE d."tenant_id" = v_tenant AND d."id" = v_document;
  RETURN v_round + 1;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "document_acknowledgements_close_round"(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "document_acknowledgements_close_round"(uuid, date) TO trustline_app;
