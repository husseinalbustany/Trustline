-- The chat assistant, security review 22 (M1): a confirmed proposal is
-- claimed (`confirming`) by the one request that does it, before it is
-- done, so that it is done once; then decided once. What it was never
-- changes. By any role. Safe to repeat.
CREATE OR REPLACE FUNCTION public."assistant_actions_decided_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."conversation_id" IS DISTINCT FROM OLD."conversation_id" OR NEW."message_id" IS DISTINCT FROM OLD."message_id"
     OR NEW."user_id" IS DISTINCT FROM OLD."user_id" OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."params" IS DISTINCT FROM OLD."params" OR NEW."summary" IS DISTINCT FROM OLD."summary"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR NOT (
       (OLD."status"::text = 'proposed' AND NEW."status"::text IN ('confirming', 'cancelled', 'expired', 'refused'))
       OR (OLD."status"::text = 'confirming' AND NEW."status"::text IN ('done', 'refused'))
     ) THEN
    RAISE EXCEPTION 'a proposal does not change, is claimed once, and is decided once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'assistant_actions_decided_once', TABLE = 'assistant_actions';
  END IF;
  RETURN NEW;
END
$$;
