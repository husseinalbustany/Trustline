-- The chat assistant (docs/specs/ai-conversational-assistant.md): what the
-- application may do with its tables, and what no role may change.
-- trustline_platform gets nothing here: conversations are the client's,
-- and a person's own. Nothing the release running from before this
-- migration does is refused. Every statement is safe to repeat.

-- 1. Grants. A conversation is removed by its owner or after the client's
-- retention period, its messages and proposals with it; a message is never
-- changed; of a proposal, only what came of it is added.
GRANT SELECT, INSERT, UPDATE ON "assistant_settings" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "assistant_conversations" TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("last_activity_at") ON "assistant_conversations" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "assistant_messages" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "assistant_actions" TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("status", "result", "decided_at") ON "assistant_actions" TO trustline_app;--> statement-breakpoint

-- 2. A proposal is decided once: from `proposed` to what came of it, and
-- then never again, by any role. What it was never changes.
CREATE OR REPLACE FUNCTION public."assistant_actions_decided_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."conversation_id" IS DISTINCT FROM OLD."conversation_id" OR NEW."message_id" IS DISTINCT FROM OLD."message_id"
     OR NEW."user_id" IS DISTINCT FROM OLD."user_id" OR NEW."kind" IS DISTINCT FROM OLD."kind"
     OR NEW."params" IS DISTINCT FROM OLD."params" OR NEW."summary" IS DISTINCT FROM OLD."summary"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR OLD."status" <> 'proposed' THEN
    RAISE EXCEPTION 'a proposal does not change, and is decided once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'assistant_actions_decided_once', TABLE = 'assistant_actions';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "assistant_actions_decided_once" ON public."assistant_actions";--> statement-breakpoint
CREATE TRIGGER "assistant_actions_decided_once" BEFORE UPDATE ON public."assistant_actions"
FOR EACH ROW EXECUTE FUNCTION public."assistant_actions_decided_once"();
