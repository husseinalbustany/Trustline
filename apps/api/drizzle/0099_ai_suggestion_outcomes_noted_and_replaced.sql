-- Quality review 4, A3: Trustline's portal counts a client's AI suggestion
-- outcomes as the client's own settings screen does. A suggestion of a kind
-- whose "use" saves nothing on the incident (similar reports, possible
-- causes) and that was used is counted as `noted`, not `used`; an open
-- suggestion replaced by a newer one of its kind on the same incident is
-- not counted at all. Written by hand, to be put in the journal at the
-- merge. Safe to repeat.
CREATE OR REPLACE FUNCTION public."ai_suggestion_outcomes"(p_tenant uuid)
RETURNS TABLE ("kind" text, "status" text, "count" integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s."kind"::text,
    CASE WHEN s."status" = 'used' AND s."kind"::text IN ('duplicates', 'cause_hypotheses') THEN 'noted' ELSE s."status"::text END,
    count(*)::integer
  FROM public."ai_suggestions" s
  JOIN public."tenants" t ON t."id" = s."tenant_id"
  WHERE s."tenant_id" = p_tenant
    AND s."status" IN ('open', 'used', 'dismissed', 'empty')
    AND s."created_at" >= (date_trunc('month', pg_catalog.now() AT TIME ZONE t."time_zone") AT TIME ZONE t."time_zone")
    AND NOT (
      s."status" = 'open' AND EXISTS (
        SELECT FROM public."ai_suggestions" n
        WHERE n."tenant_id" = s."tenant_id" AND n."incident_id" = s."incident_id" AND n."kind" = s."kind"
          AND n."created_at" > s."created_at" AND n."status" IN ('open', 'empty', 'used', 'dismissed')
      )
    )
  GROUP BY 1, 2
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public."ai_suggestion_outcomes"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public."ai_suggestion_outcomes"(uuid) TO trustline_platform;
