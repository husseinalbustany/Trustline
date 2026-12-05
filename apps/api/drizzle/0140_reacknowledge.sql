-- Asking staff to acknowledge a document again every so many months
-- (docs/specs/reacknowledgement.md; PCI DSS 12.6.3). Safe to run again.

-- 1. The setting, on the document: null is "never again". With it, which
--    round of acknowledgement its published version is in (1 from its
--    publication) and the client's day that round opened (null: the day the
--    version took effect). Both start again with each version published.
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "reacknowledge_months" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "acknowledgement_round" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "acknowledgement_round_on" date;--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT IF EXISTS "documents_reacknowledge_months";--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_reacknowledge_months" CHECK ("documents"."reacknowledge_months" is null or "documents"."reacknowledge_months" between 1 and 60);--> statement-breakpoint

-- 2. The rounds that are over: every acknowledgement asked in an earlier
--    round of a version, as it stood when the round closed, with its
--    signature. Written only by the function below; read by the client.
CREATE TABLE IF NOT EXISTS "document_acknowledgement_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"due_on" date NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"signature_id" uuid,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_acknowledgement_rounds_once_key" UNIQUE("tenant_id","version_id","user_id","round"),
	CONSTRAINT "document_acknowledgement_rounds_round" CHECK ("document_acknowledgement_rounds"."round" >= 1),
	CONSTRAINT "document_acknowledgement_rounds_signed" CHECK (("document_acknowledgement_rounds"."acknowledged_at" is null) = ("document_acknowledgement_rounds"."signature_id" is null))
);--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" DROP CONSTRAINT IF EXISTS "document_acknowledgement_rounds_tenant_id_tenants_id_fk";--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" ADD CONSTRAINT "document_acknowledgement_rounds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" DROP CONSTRAINT IF EXISTS "document_acknowledgement_rounds_version_fk";--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" ADD CONSTRAINT "document_acknowledgement_rounds_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "public"."document_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" DROP CONSTRAINT IF EXISTS "document_acknowledgement_rounds_user_fk";--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" ADD CONSTRAINT "document_acknowledgement_rounds_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" DROP CONSTRAINT IF EXISTS "document_acknowledgement_rounds_signature_fk";--> statement-breakpoint
ALTER TABLE "document_acknowledgement_rounds" ADD CONSTRAINT "document_acknowledgement_rounds_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_acknowledgement_rounds_version_idx" ON "document_acknowledgement_rounds" USING btree ("tenant_id","version_id","round");--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "document_acknowledgement_rounds";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "document_acknowledgement_rounds" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Read only for the application: no insert, update or delete.
GRANT SELECT ON "document_acknowledgement_rounds" TO trustline_app;--> statement-breakpoint

-- 3. Closing a round. The application may not delete an acknowledgement or
--    change when it was asked (migration 0039), and that stays so. This is
--    the one way a round ends: in one step, the version's acknowledgements
--    are copied to the rounds that are over, each with its signature, and
--    only then cleared, so that everyone can be asked again. It works on
--    the caller's own client only, and only on the published version of an
--    active document that is set to be acknowledged again. Returns the
--    number of the round it closed; the caller then opens the next one on
--    the document, in the same transaction.
CREATE OR REPLACE FUNCTION "document_acknowledgements_close_round"("p_version" uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_round integer;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'a round is closed for one client' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT d."acknowledgement_round" INTO v_round
  FROM "documents" d
  JOIN "document_versions" v ON v."tenant_id" = d."tenant_id" AND v."id" = d."published_version_id"
  WHERE d."tenant_id" = v_tenant AND v."id" = p_version AND d."status" = 'active'
    AND d."reacknowledge_months" IS NOT NULL AND v."acknowledgement_required"
  FOR UPDATE OF d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this version is not one to be acknowledged again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_acknowledgements_round_closable', TABLE = 'document_acknowledgements';
  END IF;
  INSERT INTO "document_acknowledgement_rounds" ("tenant_id", "version_id", "user_id", "round", "assigned_at", "due_on", "acknowledged_at", "signature_id")
  SELECT a."tenant_id", a."version_id", a."user_id", v_round, a."assigned_at", a."due_on", a."acknowledged_at", a."signature_id"
  FROM "document_acknowledgements" a
  WHERE a."tenant_id" = v_tenant AND a."version_id" = p_version;
  DELETE FROM "document_acknowledgements" a WHERE a."tenant_id" = v_tenant AND a."version_id" = p_version;
  RETURN v_round;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "document_acknowledgements_close_round"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "document_acknowledgements_close_round"(uuid) TO trustline_app;
