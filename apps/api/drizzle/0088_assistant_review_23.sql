-- The chat assistant, security review 23 (M1, L1). Safe to repeat. Written
-- by hand as 0088 (0086 and 0087 are Ziad's): to be numbered again when it
-- is merged.

-- 1. Whether a person has conversations with the assistant (M1): what
-- decides that a new-password link goes to them by email, never to an
-- administrator, whatever roles they hold at the moment. For the client of
-- the calling transaction only; says nothing of what they hold. Search path
-- and names as the other definer functions.
CREATE OR REPLACE FUNCTION public."assistant_has_conversations"(p_tenant uuid, p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_tenant IS DISTINCT FROM nullif(pg_catalog.current_setting('app.tenant_id', true), '')::uuid THEN
    RAISE EXCEPTION 'asked for the client of the transaction only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN EXISTS (SELECT 1 FROM public."assistant_conversations" c WHERE c."tenant_id" = p_tenant AND c."user_id" = p_user);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public."assistant_has_conversations"(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public."assistant_has_conversations"(uuid, uuid) TO trustline_app;--> statement-breakpoint

-- 2. A person's conversations and counter removed (M1, belt and braces):
-- when a new-password link an administrator was handed is used, whoever
-- uses it starts with nothing of what the person said before. For the
-- client of the calling transaction only. Returns how many conversations
-- went.
CREATE OR REPLACE FUNCTION public."assistant_forget_person"(p_tenant uuid, p_user uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  removed integer;
BEGIN
  IF p_tenant IS DISTINCT FROM nullif(pg_catalog.current_setting('app.tenant_id', true), '')::uuid THEN
    RAISE EXCEPTION 'for the client of the transaction only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public."assistant_conversations" c WHERE c."tenant_id" = p_tenant AND c."user_id" = p_user;
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM public."assistant_usage" u WHERE u."tenant_id" = p_tenant AND u."user_id" = p_user;
  RETURN removed;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public."assistant_forget_person"(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public."assistant_forget_person"(uuid, uuid) TO trustline_app;--> statement-breakpoint

-- 3. Old conversations removed by the client's own retention period, read
-- here, never given by the caller (L1): 90 days when the client set none.
DROP FUNCTION IF EXISTS public."assistant_remove_old"(uuid, integer);--> statement-breakpoint
CREATE OR REPLACE FUNCTION public."assistant_remove_old"(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  removed integer;
  days integer;
BEGIN
  IF p_tenant IS DISTINCT FROM nullif(pg_catalog.current_setting('app.tenant_id', true), '')::uuid THEN
    RAISE EXCEPTION 'old conversations are removed for the client of the transaction only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s."retention_days" INTO days FROM public."assistant_settings" s WHERE s."tenant_id" = p_tenant;
  days := coalesce(days, 90);
  DELETE FROM public."assistant_conversations" c
  WHERE c."tenant_id" = p_tenant AND c."last_activity_at" < pg_catalog.now() - pg_catalog.make_interval(days => days);
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM public."assistant_usage" u WHERE u."tenant_id" = p_tenant AND u."hour" < pg_catalog.now() - interval '2 hours';
  RETURN removed;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public."assistant_remove_old"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public."assistant_remove_old"(uuid) TO trustline_app;
