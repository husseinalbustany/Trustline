-- The chat assistant, security review 22 (L1, L2): the hourly counter of
-- a person's messages, and the removal of conversations past a client's
-- retention period, which no person's transaction may do for others now
-- that each person sees only their own. Safe to repeat.

-- 1. The counter: counted and read by the person's own transaction only.
GRANT SELECT, INSERT, UPDATE ON "assistant_usage" TO trustline_app;--> statement-breakpoint

-- 2. Conversations past the client's retention period, of every person of
-- the client of the calling transaction only, and the counters of hours
-- past. Returns how many conversations were removed. Its search_path ends
-- with pg_temp and every name is qualified, so that no temporary table of
-- the session can stand in for a real one.
CREATE OR REPLACE FUNCTION public."assistant_remove_old"(p_tenant uuid, p_days integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  removed integer;
BEGIN
  IF p_tenant IS DISTINCT FROM nullif(pg_catalog.current_setting('app.tenant_id', true), '')::uuid THEN
    RAISE EXCEPTION 'old conversations are removed for the client of the transaction only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_days IS NULL OR p_days < 7 THEN
    RAISE EXCEPTION 'a retention period is at least 7 days' USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM public."assistant_conversations" c
  WHERE c."tenant_id" = p_tenant AND c."last_activity_at" < pg_catalog.now() - pg_catalog.make_interval(days => p_days);
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM public."assistant_usage" u WHERE u."tenant_id" = p_tenant AND u."hour" < pg_catalog.now() - interval '2 hours';
  RETURN removed;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public."assistant_remove_old"(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public."assistant_remove_old"(uuid, integer) TO trustline_app;
