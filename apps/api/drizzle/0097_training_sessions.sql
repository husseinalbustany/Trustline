CREATE TYPE "public"."training_attendance_how" AS ENUM('own_device', 'shared_device', 'qr', 'paper');--> statement-breakpoint
CREATE TYPE "public"."training_session_person_state" AS ENUM('invited', 'attended', 'absent', 'excused', 'not_yet');--> statement-breakpoint
CREATE TYPE "public"."training_session_status" AS ENUM('planned', 'signing', 'held', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE 'training_attended';--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE 'training_session_held';--> statement-breakpoint
ALTER TYPE "public"."training_note_kind" ADD VALUE 'session_cancelled';--> statement-breakpoint
ALTER TYPE "public"."training_note_kind" ADD VALUE 'attendance_struck';--> statement-breakpoint
CREATE TABLE "training_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"how" "training_attendance_how" NOT NULL,
	"signature_id" uuid,
	"device_user_id" uuid,
	"paper_reference" text,
	"recorded_by" uuid,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_attendance_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_attendance_once_key" UNIQUE("tenant_id","session_id","user_id"),
	CONSTRAINT "training_attendance_how_shape" CHECK (("training_attendance"."how" = 'paper') = ("training_attendance"."signature_id" is null) and ("training_attendance"."how" = 'paper') = ("training_attendance"."paper_reference" is not null and "training_attendance"."recorded_by" is not null) and ("training_attendance"."how" = 'shared_device') = ("training_attendance"."device_user_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "training_attendance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_attendance_strikes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"attendance_id" uuid NOT NULL,
	"note_id" uuid NOT NULL,
	"struck_by" uuid NOT NULL,
	"struck_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_attendance_strikes_once_key" UNIQUE("tenant_id","attendance_id")
);
--> statement-breakpoint
ALTER TABLE "training_attendance_strikes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_session_people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"state" "training_session_person_state" DEFAULT 'invited' NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_session_people_once_key" UNIQUE("tenant_id","session_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "training_session_people" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_session_trainers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "training_session_trainers_once_key" UNIQUE("tenant_id","session_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "training_session_trainers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"course_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"org_unit_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"place" jsonb NOT NULL,
	"locale" text NOT NULL,
	"capacity" integer,
	"walk_ins" boolean DEFAULT false NOT NULL,
	"status" "training_session_status" DEFAULT 'planned' NOT NULL,
	"check_in_secret" text NOT NULL,
	"signing_opened_at" timestamp with time zone,
	"signed_off_at" timestamp with time zone,
	"signed_off_by" uuid,
	"signature_id" uuid,
	"list_hash" text,
	"cancelled_at" timestamp with time zone,
	"cancel_note_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "training_sessions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_sessions_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "training_sessions_times" CHECK ("training_sessions"."ends_at" > "training_sessions"."starts_at"),
	CONSTRAINT "training_sessions_capacity" CHECK ("training_sessions"."capacity" is null or "training_sessions"."capacity" between 1 and 1000),
	CONSTRAINT "training_sessions_locale" CHECK ("training_sessions"."locale" ~ '^[a-z]{2}$'),
	CONSTRAINT "training_sessions_held" CHECK (("training_sessions"."status" = 'held') = ("training_sessions"."signed_off_at" is not null) and ("training_sessions"."signed_off_at" is null) = ("training_sessions"."signature_id" is null) and ("training_sessions"."signed_off_at" is null) = ("training_sessions"."list_hash" is null) and ("training_sessions"."signed_off_at" is null) = ("training_sessions"."signed_off_by" is null)),
	CONSTRAINT "training_sessions_cancelled" CHECK (("training_sessions"."status" = 'cancelled') = ("training_sessions"."cancelled_at" is not null and "training_sessions"."cancel_note_id" is not null)),
	CONSTRAINT "training_sessions_list_hash_shape" CHECK ("training_sessions"."list_hash" is null or "training_sessions"."list_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "training_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_signing_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"device_user_id" uuid NOT NULL,
	"failed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "training_signing_failures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "signatures" DROP CONSTRAINT "signatures_subject_type";--> statement-breakpoint
ALTER TABLE "training_records" DROP CONSTRAINT "training_records_signed";--> statement-breakpoint
ALTER TABLE "training_records" ADD COLUMN "session_id" uuid;--> statement-breakpoint
ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."training_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_device_user_fk" FOREIGN KEY ("tenant_id","device_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance_strikes" ADD CONSTRAINT "training_attendance_strikes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance_strikes" ADD CONSTRAINT "training_attendance_strikes_attendance_fk" FOREIGN KEY ("tenant_id","attendance_id") REFERENCES "public"."training_attendance"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance_strikes" ADD CONSTRAINT "training_attendance_strikes_note_fk" FOREIGN KEY ("tenant_id","note_id") REFERENCES "public"."training_notes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attendance_strikes" ADD CONSTRAINT "training_attendance_strikes_by_fk" FOREIGN KEY ("tenant_id","struck_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_people" ADD CONSTRAINT "training_session_people_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_people" ADD CONSTRAINT "training_session_people_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."training_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_people" ADD CONSTRAINT "training_session_people_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_people" ADD CONSTRAINT "training_session_people_added_by_fk" FOREIGN KEY ("tenant_id","added_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_trainers" ADD CONSTRAINT "training_session_trainers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_trainers" ADD CONSTRAINT "training_session_trainers_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."training_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_session_trainers" ADD CONSTRAINT "training_session_trainers_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_version_fk" FOREIGN KEY ("tenant_id","course_id","version_id") REFERENCES "public"."training_course_versions"("tenant_id","course_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_signed_off_by_fk" FOREIGN KEY ("tenant_id","signed_off_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_cancel_note_fk" FOREIGN KEY ("tenant_id","cancel_note_id") REFERENCES "public"."training_notes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_signing_failures" ADD CONSTRAINT "training_signing_failures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_signing_failures" ADD CONSTRAINT "training_signing_failures_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."training_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_signing_failures" ADD CONSTRAINT "training_signing_failures_device_user_fk" FOREIGN KEY ("tenant_id","device_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "training_session_people_user_idx" ON "training_session_people" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE INDEX "training_session_trainers_user_idx" ON "training_session_trainers" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE INDEX "training_sessions_course_idx" ON "training_sessions" USING btree ("tenant_id","course_id","starts_at");--> statement-breakpoint
CREATE INDEX "training_signing_failures_session_idx" ON "training_signing_failures" USING btree ("tenant_id","session_id","failed_at");--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."training_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack', 'training_course_version', 'training_record', 'training_attendance', 'training_session'));--> statement-breakpoint
ALTER TABLE "training_records" ADD CONSTRAINT "training_records_signed" CHECK (("training_records"."how" <> 'online' or "training_records"."signature_id" is not null) and ("training_records"."how" not in ('external', 'imported') or "training_records"."signature_id" is null) and ("training_records"."how" = 'online') = ("training_records"."recorded_signature_id" is null) and ("training_records"."how" = 'online') = ("training_records"."recorded_by" is null) and ("training_records"."how" = 'external') = ("training_records"."external_issuer" is not null) and ("training_records"."how" = 'session') = ("training_records"."session_id" is not null));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_attendance" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_attendance_strikes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_session_people" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_session_trainers" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_sessions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_signing_failures" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Training sessions and signed attendance (docs/specs/training.md,
-- "Sessions" and "Signed attendance"): written by hand from schema.ts, to
-- be generated at the merge. What the application role may do; nothing a
-- client writes is deleted, except a planned session's trainers and the
-- people taken off its list before they signed. trustline_platform gets
-- nothing: these are client data.
GRANT SELECT, INSERT, UPDATE ON training_sessions TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON training_session_trainers TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON training_session_people TO trustline_app;--> statement-breakpoint
-- Attendance, strikes and failed signing on a shared device are written once.
GRANT SELECT, INSERT ON training_attendance TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_attendance_strikes TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_signing_failures TO trustline_app;--> statement-breakpoint

-- A session keeps its reference, course, version, secret and author; once
-- held or cancelled it does not change, and its status goes one way.
CREATE OR REPLACE FUNCTION "training_sessions_keep_shape"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."reference" IS DISTINCT FROM OLD."reference"
    OR NEW."course_id" IS DISTINCT FROM OLD."course_id"
    OR NEW."version_id" IS DISTINCT FROM OLD."version_id"
    OR NEW."check_in_secret" IS DISTINCT FROM OLD."check_in_secret"
    OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  THEN
    RAISE EXCEPTION 'a session keeps its reference, course, version and author'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'training_sessions_fixed', TABLE = 'training_sessions';
  END IF;
  IF OLD."status" IN ('held', 'cancelled') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a held or cancelled session does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'training_sessions_fixed', TABLE = 'training_sessions';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'planned' AND NEW."status" IN ('signing', 'cancelled'))
    OR (OLD."status" = 'signing' AND NEW."status" IN ('held', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'a session''s status does not go that way'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'training_sessions_status_order', TABLE = 'training_sessions';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "training_sessions_fixed"
  BEFORE UPDATE ON "training_sessions"
  FOR EACH ROW EXECUTE FUNCTION "training_sessions_keep_shape"();
