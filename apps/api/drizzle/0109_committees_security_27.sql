-- Security review 27, L2: the committee meetings' database guards. Written
-- by hand, unnumbered; to be numbered and registered. Safe to repeat.

-- 1. The freeze reads the meeting's status under a share lock: a change to
--    its minutes waits for a signature being written, and is then refused.
CREATE OR REPLACE FUNCTION "committee_minutes_open"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  meeting uuid := CASE TG_OP WHEN 'DELETE' THEN OLD."meeting_id" ELSE NEW."meeting_id" END;
  state text;
BEGIN
  IF TG_OP = 'DELETE' AND current_user <> 'trustline_app' THEN
    RETURN OLD;
  END IF;
  SELECT m."status" INTO state FROM "committee_meetings" m WHERE m."id" = meeting FOR SHARE;
  IF state IN ('signed', 'cancelled')
    OR (TG_OP = 'UPDATE' AND NEW."meeting_id" IS DISTINCT FROM OLD."meeting_id")
  THEN
    RAISE EXCEPTION 'signed or cancelled minutes do not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'committee_minutes_fixed', TABLE = TG_TABLE_NAME;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint

-- 2. A meeting keeps its client, committee, reference and author, signed or
--    not; signed or cancelled, nothing of it changes.
CREATE OR REPLACE FUNCTION "committee_meeting_open"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user <> 'trustline_app' THEN
    RETURN OLD;
  END IF;
  IF OLD."status" IN ('signed', 'cancelled') THEN
    RAISE EXCEPTION 'signed or cancelled minutes do not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'committee_minutes_fixed', TABLE = TG_TABLE_NAME;
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id" OR NEW."committee_id" IS DISTINCT FROM OLD."committee_id"
    OR NEW."reference" IS DISTINCT FROM OLD."reference" OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
  ) THEN
    RAISE EXCEPTION 'a meeting keeps its client, committee, reference and author'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'committee_meetings_keep_shape', TABLE = TG_TABLE_NAME;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint

-- 3. A committee action's item is an item of its own meeting.
ALTER TABLE "actions" DROP CONSTRAINT IF EXISTS "actions_committee_item_fk";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_committee_item_fk" FOREIGN KEY ("tenant_id","committee_meeting_id","committee_item_id") REFERENCES "public"."committee_minute_items"("tenant_id","meeting_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- 4. A proposed action's action exists, in the same client.
ALTER TABLE "committee_proposed_actions" DROP CONSTRAINT IF EXISTS "committee_proposed_actions_action_fk";--> statement-breakpoint
ALTER TABLE "committee_proposed_actions" ADD CONSTRAINT "committee_proposed_actions_action_fk" FOREIGN KEY ("tenant_id","action_id") REFERENCES "public"."actions"("tenant_id","id") ON DELETE no action ON UPDATE no action;
