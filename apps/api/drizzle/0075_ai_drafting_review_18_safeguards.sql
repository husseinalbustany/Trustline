-- Security review 18 of AI drafting (docs/specs/ai-policy-drafting.md), L2:
-- a conversation handed over cannot be changed, and so cannot be made
-- removable; and an AI draft's conversation and owner are of the same
-- client only. Nothing the release running from before this migration does
-- is refused: it never changes a conversation once handed over. Every
-- statement is safe to repeat.

-- 1. A conversation handed over is part of its document's history: no
-- change of it is taken, by any role, so that it cannot be set back to be
-- removed. (Its removal is refused besides, by the policy
-- drafting_sessions_keep_handed_over and by the key below.)
CREATE OR REPLACE FUNCTION public."drafting_sessions_frozen_once_handed_over"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD."status" = 'handed_over' THEN
    RAISE EXCEPTION 'a conversation handed over does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'drafting_sessions_handed_over_fixed', TABLE = 'drafting_sessions';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "drafting_sessions_frozen_once_handed_over" ON public."drafting_sessions";--> statement-breakpoint
CREATE TRIGGER "drafting_sessions_frozen_once_handed_over" BEFORE UPDATE ON public."drafting_sessions"
FOR EACH ROW EXECUTE FUNCTION public."drafting_sessions_frozen_once_handed_over"();--> statement-breakpoint

-- 2. An AI draft's conversation and the person who took ownership of it,
-- of the same client: the two tables point at each other, so the keys are
-- added here rather than in schema.ts.
ALTER TABLE "documents" DROP CONSTRAINT IF EXISTS "documents_ai_draft_session_fk";--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_ai_draft_session_fk"
  FOREIGN KEY ("tenant_id", "ai_draft_session_id") REFERENCES "drafting_sessions" ("tenant_id", "id");--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT IF EXISTS "documents_ai_draft_owned_by_fk";--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_ai_draft_owned_by_fk"
  FOREIGN KEY ("tenant_id", "ai_draft_owned_by") REFERENCES "users" ("tenant_id", "id");
