CREATE TYPE "public"."training_record_how" AS ENUM('online', 'session', 'external', 'imported');--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE 'training_completed';--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE 'training_recorded';--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE 'training_record_voided';--> statement-breakpoint
ALTER TYPE "public"."training_note_kind" ADD VALUE 'voided';--> statement-breakpoint
CREATE TABLE "training_record_voids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"note_id" uuid NOT NULL,
	"voided_by" uuid NOT NULL,
	"signature_id" uuid NOT NULL,
	"voided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_record_voids_once_key" UNIQUE("tenant_id","record_id")
);
--> statement-breakpoint
ALTER TABLE "training_record_voids" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"how" "training_record_how" NOT NULL,
	"completed_on" date NOT NULL,
	"expires_on" date,
	"certificate_number" text NOT NULL,
	"signature_id" uuid,
	"recorded_signature_id" uuid,
	"recorded_by" uuid,
	"external_issuer" text,
	"external_number" text,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_records_certificate_key" UNIQUE("tenant_id","certificate_number"),
	CONSTRAINT "training_records_hash_shape" CHECK ("training_records"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "training_records_expiry" CHECK ("training_records"."expires_on" is null or "training_records"."expires_on" >= "training_records"."completed_on"),
	CONSTRAINT "training_records_signed" CHECK (("training_records"."how" = 'online') = ("training_records"."signature_id" is not null) and ("training_records"."how" in ('external', 'imported')) = ("training_records"."recorded_signature_id" is not null and "training_records"."recorded_by" is not null) and ("training_records"."how" = 'external') = ("training_records"."external_issuer" is not null))
);
--> statement-breakpoint
ALTER TABLE "training_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "signatures" DROP CONSTRAINT "signatures_subject_type";--> statement-breakpoint
ALTER TABLE "training_assignments" DROP CONSTRAINT "training_assignments_completed";--> statement-breakpoint
ALTER TABLE "training_assignments" ADD COLUMN "record_id" uuid;--> statement-breakpoint
ALTER TABLE "training_record_voids" ADD CONSTRAINT "training_record_voids_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_record_voids" ADD CONSTRAINT "training_record_voids_record_fk" FOREIGN KEY ("tenant_id","record_id") REFERENCES "public"."training_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_record_voids" ADD CONSTRAINT "training_record_voids_note_fk" FOREIGN KEY ("tenant_id","note_id") REFERENCES "public"."training_notes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_record_voids" ADD CONSTRAINT "training_record_voids_by_fk" FOREIGN KEY ("tenant_id","voided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_record_voids" ADD CONSTRAINT "training_record_voids_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_course_fk" FOREIGN KEY ("tenant_id","course_id") REFERENCES "public"."training_courses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "public"."training_course_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_recorded_signature_fk" FOREIGN KEY ("tenant_id","recorded_signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "training_records_person_idx" ON "training_records" USING btree ("tenant_id","user_id","course_id");--> statement-breakpoint
ALTER TABLE "training_assignments" ADD CONSTRAINT "training_assignments_record_fk" FOREIGN KEY ("tenant_id","record_id") REFERENCES "public"."training_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version', 'training_record'));--> statement-breakpoint
ALTER TABLE "training_assignments" ADD CONSTRAINT "training_assignments_completed" CHECK (("training_assignments"."status" = 'completed') = ("training_assignments"."completed_at" is not null) and ("training_assignments"."status" = 'completed') = ("training_assignments"."record_id" is not null));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_record_voids" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_records" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Training records (docs/specs/training.md, step 4): what the schema
-- above could not say. Every statement is safe to repeat. trustline_platform
-- gets nothing: these are client data.

-- 1. A record and its void are written once: never changed or deleted.
GRANT SELECT, INSERT ON training_records TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_record_voids TO trustline_app;--> statement-breakpoint

-- 2. An assignment keeps its person, its course and its first due day; a
-- withdrawn one stays so; a completed one stays so, except that voiding
-- the record that completed it opens it again (status back to open, its
-- record and completion cleared, nothing else).
CREATE OR REPLACE FUNCTION "training_assignments_keep_shape"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
    OR NEW."course_id" IS DISTINCT FROM OLD."course_id"
    OR NEW."original_due_on" IS DISTINCT FROM OLD."original_due_on"
    OR NEW."assigned_at" IS DISTINCT FROM OLD."assigned_at"
    OR NEW."assigned_by" IS DISTINCT FROM OLD."assigned_by"
  THEN
    RAISE EXCEPTION 'an assignment keeps its person, course and first due day'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_assignments_fixed',
            TABLE = 'training_assignments';
  END IF;
  IF OLD."status" = 'completed' AND NEW."status" = 'open'
    AND NEW."record_id" IS NULL AND NEW."completed_at" IS NULL
    AND NEW."reasons" IS NOT DISTINCT FROM OLD."reasons"
    AND NEW."due_on" IS NOT DISTINCT FROM OLD."due_on"
    AND NEW."requirement_id" IS NOT DISTINCT FROM OLD."requirement_id"
    AND EXISTS (SELECT FROM "training_record_voids" v WHERE v."record_id" = OLD."record_id")
  THEN
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'open' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a completed or withdrawn assignment does not change'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_assignments_fixed',
            TABLE = 'training_assignments';
  END IF;
  RETURN NEW;
END
$$;
