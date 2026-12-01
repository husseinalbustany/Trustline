-- Security review 28 (investigations): M1, M2, L3, L4. Written by hand from
-- a generated probe; unnumbered.

-- M1. The memory of a sentinel flag: set whenever an incident is flagged,
-- kept when the flag is taken off, cleared only by a release (a separate
-- step by a second person, with a reason).
ALTER TABLE "incidents" ADD COLUMN "sentinel_flagged" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "sentinel_cleared_by" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "sentinel_released_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "sentinel_released_by" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "sentinel_release_reason" text;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_sentinel_cleared_by_fk" FOREIGN KEY ("tenant_id","sentinel_cleared_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_sentinel_released_by_fk" FOREIGN KEY ("tenant_id","sentinel_released_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_sentinel_release_said" CHECK (("incidents"."sentinel_released_at" is null) = ("incidents"."sentinel_released_by" is null) and ("incidents"."sentinel_released_at" is null) = ("incidents"."sentinel_release_reason" is null));--> statement-breakpoint
-- Raised with the flag; once raised, kept, unless this very change releases
-- it (a new `sentinel_released_at`). As `sign_off_needed`, a write that
-- would clear it otherwise does not happen.
CREATE OR REPLACE FUNCTION "incidents_keep_sentinel_flagged"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."is_sentinel" THEN
    NEW."sentinel_flagged" := true;
  ELSIF TG_OP = 'UPDATE' AND OLD."sentinel_flagged" AND NOT NEW."sentinel_flagged"
    AND NEW."sentinel_released_at" IS NOT DISTINCT FROM OLD."sentinel_released_at" THEN
    NEW."sentinel_flagged" := true;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "incidents_keep_sentinel_flagged"
BEFORE INSERT OR UPDATE ON "incidents"
FOR EACH ROW EXECUTE FUNCTION "incidents_keep_sentinel_flagged"();--> statement-breakpoint
-- The incidents flagged now, or whose timeline shows they once were.
UPDATE "incidents" i SET "sentinel_flagged" = true
WHERE NOT i."sentinel_flagged" AND (
  i."is_sentinel"
  OR EXISTS (
    SELECT FROM "incident_events" e
    WHERE e."tenant_id" = i."tenant_id" AND e."incident_id" = i."id" AND e."kind" = 'triaged'
      AND (e."details" -> 'isSentinel' ->> 'from' = 'true' OR e."details" -> 'isSentinel' ->> 'to' = 'true')
  )
);--> statement-breakpoint

-- M2. Who prepared a report, kept on it at submission.
ALTER TABLE "investigation_reports" ADD COLUMN "prepared_by" uuid[];--> statement-breakpoint
-- The reports submitted before: their team as submitted, and the submitter.
UPDATE "investigation_reports" r SET "prepared_by" = ARRAY(
  SELECT DISTINCT u FROM (
    SELECT r."submitted_by" AS u
    UNION SELECT (r."content" -> 'team' -> 'lead' ->> 'id')::uuid
    UNION SELECT (m ->> 'id')::uuid FROM jsonb_array_elements(r."content" -> 'team' -> 'members') m
    UNION SELECT im."user_id" FROM "investigation_members" im WHERE im."investigation_id" = r."investigation_id"
  ) x WHERE u IS NOT NULL
);--> statement-breakpoint
ALTER TABLE "investigation_reports" ALTER COLUMN "prepared_by" SET NOT NULL;--> statement-breakpoint

-- L4. A decided report changes no more: only one in review takes an outcome.
CREATE OR REPLACE FUNCTION "investigation_reports_decided_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD."status" <> 'in_review' THEN
    RAISE EXCEPTION 'investigation report % is decided', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "investigation_reports_decided_once"
BEFORE UPDATE ON "investigation_reports"
FOR EACH ROW EXECUTE FUNCTION "investigation_reports_decided_once"();--> statement-breakpoint

-- L3. A note's earlier text, kept when it is corrected: insert-only.
CREATE TABLE "investigation_note_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"note_id" uuid NOT NULL,
	"text" jsonb NOT NULL,
	"evidence_reference" text,
	"revision" integer NOT NULL,
	"replaced_by" uuid NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investigation_note_versions_once_key" UNIQUE("tenant_id","note_id","revision")
);--> statement-breakpoint
ALTER TABLE "investigation_note_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_note_versions" ADD CONSTRAINT "investigation_note_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_note_versions" ADD CONSTRAINT "investigation_note_versions_note_fk" FOREIGN KEY ("tenant_id","note_id") REFERENCES "public"."investigation_notes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_note_versions" ADD CONSTRAINT "investigation_note_versions_replaced_by_fk" FOREIGN KEY ("tenant_id","replaced_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_note_versions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_note_versions TO trustline_app;
