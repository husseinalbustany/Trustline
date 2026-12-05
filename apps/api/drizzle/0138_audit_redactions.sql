-- The redaction register (security review 38, item 2; card-data-purge.md 5.3).
-- Safe to run again.
CREATE TABLE IF NOT EXISTS "audit_redactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"entry_id" uuid NOT NULL,
	"field_path" text[] NOT NULL,
	"original_value_hash" text NOT NULL,
	"original_body_hash" text NOT NULL,
	"redacted_body_hash" text NOT NULL,
	"ordered_by" text NOT NULL,
	"reason" text NOT NULL,
	"redacted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_redactions_hashes" CHECK ("audit_redactions"."original_value_hash" ~ '^[0-9a-f]{64}$' and "audit_redactions"."original_body_hash" ~ '^[0-9a-f]{64}$' and "audit_redactions"."redacted_body_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "audit_redactions_path" CHECK (cardinality("audit_redactions"."field_path") between 1 and 10),
	CONSTRAINT "audit_redactions_words" CHECK (length("audit_redactions"."ordered_by") between 1 and 300 and length("audit_redactions"."reason") between 1 and 2000)
);--> statement-breakpoint
ALTER TABLE "audit_redactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'audit_redactions_tenant_id_tenants_id_fk') THEN
    ALTER TABLE "audit_redactions" ADD CONSTRAINT "audit_redactions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policies WHERE tablename = 'audit_redactions' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY "tenant_isolation" ON "audit_redactions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_redactions_tenant_seq_idx" ON "audit_redactions" USING btree ("tenant_id","seq");--> statement-breakpoint

-- Read by the application role, for the chain check of its client; written
-- only by the owner (the operator job). The platform role has nothing.
REVOKE ALL ON "audit_redactions" FROM trustline_app, trustline_platform;--> statement-breakpoint
GRANT SELECT ON "audit_redactions" TO trustline_app;--> statement-breakpoint

-- Insert-only, for everyone: a redaction once recorded is never changed or
-- removed, so that it cannot be bent to cover a later change.
CREATE OR REPLACE FUNCTION "audit_redactions_insert_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'the redaction register is insert-only'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'audit_redactions_insert_only', TABLE = 'audit_redactions';
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "audit_redactions_insert_only"
BEFORE UPDATE OR DELETE ON "audit_redactions"
FOR EACH ROW EXECUTE FUNCTION "audit_redactions_insert_only"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "audit_redactions_no_truncate" ON "audit_redactions";--> statement-breakpoint
CREATE TRIGGER "audit_redactions_no_truncate"
BEFORE TRUNCATE ON "audit_redactions"
FOR EACH STATEMENT EXECUTE FUNCTION "audit_redactions_insert_only"();--> statement-breakpoint

-- How many entries each check found masked as the register records.
ALTER TABLE "audit_chain_verifications" ADD COLUMN IF NOT EXISTS "redacted" integer DEFAULT 0 NOT NULL;
