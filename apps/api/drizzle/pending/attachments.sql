-- Evidence file attachments (docs/specs/attachments.md, PCI gap 1). Written
-- by hand from a drizzle-kit probe of schema.ts, made safe to repeat; to be
-- numbered and registered.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_type WHERE typname = 'attachment_purpose') THEN
    CREATE TYPE "public"."attachment_purpose" AS ENUM('evidence', 'completion_evidence', 'supporting');
  END IF;
  IF NOT EXISTS (SELECT FROM pg_type WHERE typname = 'attachment_record_type') THEN
    CREATE TYPE "public"."attachment_record_type" AS ENUM('incident', 'action', 'investigation', 'document', 'risk_review', 'provider_review');
  END IF;
  IF NOT EXISTS (SELECT FROM pg_type WHERE typname = 'attachment_scan_status') THEN
    CREATE TYPE "public"."attachment_scan_status" AS ENUM('not_scanned', 'pending', 'clean', 'infected', 'scan_failed');
  END IF;
END $$;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_type" "attachment_record_type" NOT NULL,
	"record_id" uuid NOT NULL,
	"purpose" "attachment_purpose" NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"scan_status" "attachment_scan_status" NOT NULL,
	"scan_checked_at" timestamp with time zone,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"remove_reason" text,
	CONSTRAINT "attachments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "attachments_file_name" CHECK (length("attachments"."file_name") between 1 and 200),
	CONSTRAINT "attachments_size" CHECK ("attachments"."size_bytes" between 1 and 20971520),
	CONSTRAINT "attachments_sha256" CHECK ("attachments"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "attachments_removed" CHECK (("attachments"."removed_at" is null) = ("attachments"."removed_by" is null) and ("attachments"."removed_at" is null) = ("attachments"."remove_reason" is null)),
	CONSTRAINT "attachments_remove_reason" CHECK ("attachments"."remove_reason" is null or length("attachments"."remove_reason") between 1 and 2000)
);--> statement-breakpoint
ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'attachments_tenant_id_tenants_id_fk') THEN
    ALTER TABLE "attachments" ADD CONSTRAINT "attachments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'attachments_uploaded_by_fk') THEN
    ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'attachments_removed_by_fk') THEN
    ALTER TABLE "attachments" ADD CONSTRAINT "attachments_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policies WHERE tablename = 'attachments' AND policyname = 'tenant_isolation') THEN
    CREATE POLICY "tenant_isolation" ON "attachments" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "attachments_record_idx" ON "attachments" USING btree ("tenant_id","record_type","record_id");--> statement-breakpoint

-- Read, added, marked removed or scanned; never deleted.
GRANT SELECT, INSERT, UPDATE ON "attachments" TO trustline_app;--> statement-breakpoint

-- A file is attached to a record of its type in the same client, that
-- exists.
CREATE OR REPLACE FUNCTION "attachments_record_exists"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE found boolean;
BEGIN
  found := CASE NEW."record_type"::text
    WHEN 'incident' THEN EXISTS (SELECT FROM "incidents" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'action' THEN EXISTS (SELECT FROM "actions" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'investigation' THEN EXISTS (SELECT FROM "investigations" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'document' THEN EXISTS (SELECT FROM "documents" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'risk_review' THEN EXISTS (SELECT FROM "risk_reviews" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    WHEN 'provider_review' THEN EXISTS (SELECT FROM "provider_reviews" r WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."record_id")
    ELSE false
  END;
  IF NOT found THEN
    RAISE EXCEPTION 'an attachment belongs to a record of its client'
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'attachments_record_exists', TABLE = 'attachments';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "attachments_record_exists"
BEFORE INSERT ON "attachments"
FOR EACH ROW EXECUTE FUNCTION "attachments_record_exists"();--> statement-breakpoint

-- Written once: only its scan verdict changes, and its removal is set once.
CREATE OR REPLACE FUNCTION "attachments_written_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."record_type" IS DISTINCT FROM OLD."record_type"
    OR NEW."record_id" IS DISTINCT FROM OLD."record_id"
    OR NEW."purpose" IS DISTINCT FROM OLD."purpose"
    OR NEW."file_name" IS DISTINCT FROM OLD."file_name"
    OR NEW."content_type" IS DISTINCT FROM OLD."content_type"
    OR NEW."size_bytes" IS DISTINCT FROM OLD."size_bytes"
    OR NEW."sha256" IS DISTINCT FROM OLD."sha256"
    OR NEW."storage_key" IS DISTINCT FROM OLD."storage_key"
    OR NEW."uploaded_by" IS DISTINCT FROM OLD."uploaded_by"
    OR NEW."uploaded_at" IS DISTINCT FROM OLD."uploaded_at"
    OR (OLD."removed_at" IS NOT NULL AND (
      NEW."removed_at" IS DISTINCT FROM OLD."removed_at"
      OR NEW."removed_by" IS DISTINCT FROM OLD."removed_by"
      OR NEW."remove_reason" IS DISTINCT FROM OLD."remove_reason"))
  THEN
    RAISE EXCEPTION 'an attachment is written once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attachments_written_once', TABLE = 'attachments';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "attachments_written_once"
BEFORE UPDATE ON "attachments"
FOR EACH ROW EXECUTE FUNCTION "attachments_written_once"();
