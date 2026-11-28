-- AI insights on incidents (docs/specs/ai-insights.md): what the
-- application and the admin portal may do with the new tables, what no
-- role may change, the outcome counts Trustline's staff read, and the
-- clinical categories of the clients that already exist. Nothing the
-- release running from before this migration does is refused: it never
-- touches these tables or columns. Every statement is safe to repeat.

-- 1. Grants. The application keeps the client's settings, signs the
-- agreement and records suggestions and what was done with them; it can
-- delete none of them. The portal reads the agreement and confirms the
-- signed addendum, and nothing else of it: it reaches no suggestion.
GRANT SELECT, INSERT, UPDATE ON "ai_insight_settings" TO trustline_app;--> statement-breakpoint
-- Not Trustline's confirmation: the application signs, it never confirms
-- (security review 21, M2).
GRANT SELECT ON "ai_agreements" TO trustline_app;--> statement-breakpoint
REVOKE INSERT ON "ai_agreements" FROM trustline_app;--> statement-breakpoint
GRANT INSERT ("id", "tenant_id", "kind", "version", "locale", "text", "text_sha256", "signed_by", "signed_at", "method") ON "ai_agreements" TO trustline_app;--> statement-breakpoint
GRANT SELECT ON "ai_agreements" TO trustline_platform;--> statement-breakpoint
GRANT UPDATE ("confirmed_by", "confirmed_at", "confirmation_reference") ON "ai_agreements" TO trustline_platform;--> statement-breakpoint
GRANT SELECT, INSERT ON "ai_suggestions" TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("status", "content", "evidence", "confidence", "ai_request_id", "model", "decided_by", "decided_at", "dismiss_reason", "specialist_id") ON "ai_suggestions" TO trustline_app;--> statement-breakpoint

-- 2. A signed agreement does not change: only Trustline's confirmation of
-- the addendum is added, once. By any role.
CREATE OR REPLACE FUNCTION public."ai_agreements_signed_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."locale" IS DISTINCT FROM OLD."locale" OR NEW."text" IS DISTINCT FROM OLD."text"
     OR NEW."text_sha256" IS DISTINCT FROM OLD."text_sha256" OR NEW."signed_by" IS DISTINCT FROM OLD."signed_by"
     OR NEW."signed_at" IS DISTINCT FROM OLD."signed_at" OR NEW."method" IS DISTINCT FROM OLD."method"
     OR OLD."confirmed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a signed agreement does not change, and is confirmed once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ai_agreements_signed_once', TABLE = 'ai_agreements';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "ai_agreements_signed_once" ON public."ai_agreements";--> statement-breakpoint
CREATE TRIGGER "ai_agreements_signed_once" BEFORE UPDATE ON public."ai_agreements"
FOR EACH ROW EXECUTE FUNCTION public."ai_agreements_signed_once"();--> statement-breakpoint

-- 3. A suggestion is what the assistant wrote: written once, when the run
-- that claimed it ends (`pending` to `open`, `empty`, `withheld` or
-- `failed`), and then only what a person did with it is added, once (an
-- open one `used` or `dismissed`). What it is about, who asked and when
-- never change. By any role.
CREATE OR REPLACE FUNCTION public."ai_suggestions_written_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."incident_id" IS DISTINCT FROM OLD."incident_id" OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."trigger" IS DISTINCT FROM OLD."trigger" OR NEW."locale" IS DISTINCT FROM OLD."locale"
     OR NEW."medical" IS DISTINCT FROM OLD."medical" OR NEW."own_view" IS DISTINCT FROM OLD."own_view"
     OR NEW."requested_by" IS DISTINCT FROM OLD."requested_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'what a suggestion is about does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ai_suggestions_written_once', TABLE = 'ai_suggestions';
  END IF;
  IF OLD."status" = 'pending' AND NEW."status" IN ('open', 'empty', 'withheld', 'failed')
     AND NEW."decided_by" IS NULL AND NEW."decided_at" IS NULL AND NEW."dismiss_reason" IS NULL AND NEW."specialist_id" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'open' AND NEW."status" IN ('used', 'dismissed')
     AND NEW."content" IS NOT DISTINCT FROM OLD."content" AND NEW."evidence" IS NOT DISTINCT FROM OLD."evidence"
     AND NEW."confidence" IS NOT DISTINCT FROM OLD."confidence" AND NEW."ai_request_id" IS NOT DISTINCT FROM OLD."ai_request_id"
     AND NEW."model" IS NOT DISTINCT FROM OLD."model"
     AND (NEW."status" = 'dismissed' OR NEW."dismiss_reason" IS NULL)
     AND (NEW."status" = 'used' OR NEW."specialist_id" IS NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a suggestion is written once, and decided once'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'ai_suggestions_written_once', TABLE = 'ai_suggestions';
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "ai_suggestions_written_once" ON public."ai_suggestions";--> statement-breakpoint
CREATE TRIGGER "ai_suggestions_written_once" BEFORE UPDATE ON public."ai_suggestions"
FOR EACH ROW EXECUTE FUNCTION public."ai_suggestions_written_once"();--> statement-breakpoint

-- 3b. A suggestion is written undecided: nobody's use or dismissal, and no
-- specialist, from the start (security review 21, M2). By any role.
CREATE OR REPLACE FUNCTION public."ai_suggestions_written_undecided"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."status" IN ('used', 'dismissed') OR NEW."decided_by" IS NOT NULL OR NEW."decided_at" IS NOT NULL
     OR NEW."dismiss_reason" IS NOT NULL OR NEW."specialist_id" IS NOT NULL THEN
    RAISE EXCEPTION 'a suggestion is written undecided'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ai_suggestions_written_undecided', TABLE = 'ai_suggestions';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "ai_suggestions_written_undecided" ON public."ai_suggestions";--> statement-breakpoint
CREATE TRIGGER "ai_suggestions_written_undecided" BEFORE INSERT ON public."ai_suggestions"
FOR EACH ROW EXECUTE FUNCTION public."ai_suggestions_written_undecided"();--> statement-breakpoint

-- 3c. An agreement is signed unconfirmed: Trustline's confirmation is added
-- afterwards, by the portal only (security review 21, M2). By any role.
CREATE OR REPLACE FUNCTION public."ai_agreements_signed_unconfirmed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."confirmed_by" IS NOT NULL OR NEW."confirmed_at" IS NOT NULL OR NEW."confirmation_reference" IS NOT NULL THEN
    RAISE EXCEPTION 'an agreement is signed unconfirmed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ai_agreements_signed_unconfirmed', TABLE = 'ai_agreements';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "ai_agreements_signed_unconfirmed" ON public."ai_agreements";--> statement-breakpoint
CREATE TRIGGER "ai_agreements_signed_unconfirmed" BEFORE INSERT ON public."ai_agreements"
FOR EACH ROW EXECUTE FUNCTION public."ai_agreements_signed_unconfirmed"();--> statement-breakpoint

-- 4. How a client's suggestions fared this month (its own calendar), per
-- kind and outcome: what Trustline's staff see of them (the spec, "Checked
-- for quality"), counts only, never what was suggested nor on what. The
-- month is the function's own, and only what is shown is counted, so that
-- the portal cannot watch a client's activity from moment to moment
-- (security review 21, L6). Search path and names as 0073 section 2.
DROP FUNCTION IF EXISTS public."ai_suggestion_outcomes"(uuid, timestamptz);--> statement-breakpoint
CREATE OR REPLACE FUNCTION public."ai_suggestion_outcomes"(p_tenant uuid)
RETURNS TABLE ("kind" text, "status" text, "count" integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s."kind"::text, s."status"::text, count(*)::integer
  FROM public."ai_suggestions" s
  JOIN public."tenants" t ON t."id" = s."tenant_id"
  WHERE s."tenant_id" = p_tenant
    AND s."status" IN ('open', 'used', 'dismissed', 'empty')
    AND s."created_at" >= (date_trunc('month', pg_catalog.now() AT TIME ZONE t."time_zone") AT TIME ZONE t."time_zone")
  GROUP BY s."kind", s."status"
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public."ai_suggestion_outcomes"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public."ai_suggestion_outcomes"(uuid) TO trustline_platform;--> statement-breakpoint

-- 5. The starting categories of a patient's care need a medical decision
-- (decision 5: when in doubt, an incident is treated as needing one), for
-- the clients that already exist as for a new one
-- (incidents/categories.ts). A client's own categories, and any it changed
-- since, are left alone; each client is told in its audit trail, once.
-- One statement, so that a client is marked only as it is told, and a
-- client told already is never marked again (one that unmarked a category
-- keeps it unmarked).
WITH "marked" AS (
  UPDATE "incident_categories" c SET "clinical" = true
  WHERE c."code" IN ('medication', 'fall', 'infection', 'equipment', 'identification', 'clinical_care', 'laboratory')
    AND NOT c."clinical"
    AND NOT EXISTS (
      SELECT FROM "audit_log" a
      WHERE a."tenant_id" = c."tenant_id" AND a."action" = 'incident_categories_marked_clinical_by_system'
        AND a."changes" ->> 'migration' = '0077_ai_insights_grants_and_safeguards'
    )
  RETURNING c."tenant_id", c."code", c."position"
)
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT m."tenant_id", NULL, 'incident_categories_marked_clinical_by_system', 'tenant', m."tenant_id",
  jsonb_build_object(
    'migration', '0077_ai_insights_grants_and_safeguards',
    'categories', jsonb_agg(m."code" ORDER BY m."position", m."code")
  )
FROM "marked" m
GROUP BY m."tenant_id";
