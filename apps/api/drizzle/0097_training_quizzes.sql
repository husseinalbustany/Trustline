-- Quizzes (docs/specs/training.md): written by hand from schema.ts, to be
-- generated at the merge.
CREATE TYPE "public"."training_question_kind" AS ENUM('single', 'multiple', 'true_false');--> statement-breakpoint
ALTER TYPE "public"."training_note_kind" ADD VALUE 'attempts_granted';--> statement-breakpoint
CREATE TABLE "training_attempt_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"quiz_id" uuid NOT NULL,
	"extra" integer NOT NULL,
	"note_id" uuid NOT NULL,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_attempt_grants_extra" CHECK ("training_attempt_grants"."extra" between 1 and 10)
);--> statement-breakpoint
ALTER TABLE "training_attempt_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"quiz_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" "training_question_kind" NOT NULL,
	"prompt" jsonb NOT NULL,
	"options" jsonb NOT NULL,
	"explanation" jsonb,
	CONSTRAINT "training_questions_tenant_id_id_key" UNIQUE("tenant_id","id")
);--> statement-breakpoint
ALTER TABLE "training_questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_quiz_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"quiz_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"question_ids" jsonb NOT NULL,
	"option_order" jsonb NOT NULL,
	"locale" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deadline_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"answers" jsonb,
	"score" integer,
	"passed" boolean,
	CONSTRAINT "training_quiz_attempts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_quiz_attempts_number_key" UNIQUE("tenant_id","user_id","quiz_id","number"),
	CONSTRAINT "training_quiz_attempts_number" CHECK ("training_quiz_attempts"."number" >= 1),
	CONSTRAINT "training_quiz_attempts_submitted" CHECK (("training_quiz_attempts"."submitted_at" is null) = ("training_quiz_attempts"."score" is null) and ("training_quiz_attempts"."submitted_at" is null) = ("training_quiz_attempts"."passed" is null) and ("training_quiz_attempts"."submitted_at" is null) = ("training_quiz_attempts"."answers" is null)),
	CONSTRAINT "training_quiz_attempts_score" CHECK ("training_quiz_attempts"."score" is null or "training_quiz_attempts"."score" between 0 and 100)
);--> statement-breakpoint
ALTER TABLE "training_quiz_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "training_quizzes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"pass_mark" integer DEFAULT 80 NOT NULL,
	"questions_per_attempt" integer,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"wait_minutes" integer DEFAULT 0 NOT NULL,
	"time_limit_minutes" integer,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_quizzes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "training_quizzes_version_key" UNIQUE("tenant_id","version_id"),
	CONSTRAINT "training_quizzes_pass_mark" CHECK ("training_quizzes"."pass_mark" between 1 and 100),
	CONSTRAINT "training_quizzes_per_attempt" CHECK ("training_quizzes"."questions_per_attempt" is null or "training_quizzes"."questions_per_attempt" between 1 and 100),
	CONSTRAINT "training_quizzes_attempts" CHECK ("training_quizzes"."max_attempts" between 1 and 10),
	CONSTRAINT "training_quizzes_wait" CHECK ("training_quizzes"."wait_minutes" between 0 and 10080),
	CONSTRAINT "training_quizzes_time_limit" CHECK ("training_quizzes"."time_limit_minutes" is null or "training_quizzes"."time_limit_minutes" between 1 and 240)
);--> statement-breakpoint
ALTER TABLE "training_quizzes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "training_attempt_grants" ADD CONSTRAINT "training_attempt_grants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attempt_grants" ADD CONSTRAINT "training_attempt_grants_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attempt_grants" ADD CONSTRAINT "training_attempt_grants_quiz_fk" FOREIGN KEY ("tenant_id","quiz_id") REFERENCES "public"."training_quizzes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attempt_grants" ADD CONSTRAINT "training_attempt_grants_note_fk" FOREIGN KEY ("tenant_id","note_id") REFERENCES "public"."training_notes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_attempt_grants" ADD CONSTRAINT "training_attempt_grants_by_fk" FOREIGN KEY ("tenant_id","granted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_questions" ADD CONSTRAINT "training_questions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_questions" ADD CONSTRAINT "training_questions_quiz_fk" FOREIGN KEY ("tenant_id","quiz_id") REFERENCES "public"."training_quizzes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_quiz_attempts" ADD CONSTRAINT "training_quiz_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_quiz_attempts" ADD CONSTRAINT "training_quiz_attempts_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_quiz_attempts" ADD CONSTRAINT "training_quiz_attempts_quiz_fk" FOREIGN KEY ("tenant_id","quiz_id") REFERENCES "public"."training_quizzes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_quiz_attempts" ADD CONSTRAINT "training_quiz_attempts_course_fk" FOREIGN KEY ("tenant_id","course_id") REFERENCES "public"."training_courses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_quizzes" ADD CONSTRAINT "training_quizzes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_quizzes" ADD CONSTRAINT "training_quizzes_version_fk" FOREIGN KEY ("tenant_id","course_id","version_id") REFERENCES "public"."training_course_versions"("tenant_id","course_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_quizzes" ADD CONSTRAINT "training_quizzes_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "training_attempt_grants_person_idx" ON "training_attempt_grants" USING btree ("tenant_id","user_id","quiz_id");--> statement-breakpoint
CREATE INDEX "training_questions_quiz_idx" ON "training_questions" USING btree ("tenant_id","quiz_id","position");--> statement-breakpoint
CREATE INDEX "training_quiz_attempts_person_idx" ON "training_quiz_attempts" USING btree ("tenant_id","user_id","course_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_attempt_grants" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_questions" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_quiz_attempts" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "training_quizzes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- Quizzes (docs/specs/training.md, "Quizzes"): written by hand from
-- schema.ts, to be generated at the merge. What the application role may
-- do, and what the database keeps. Every statement is safe to repeat.
-- trustline_platform gets nothing: these are client data.

-- 1. A quiz and its questions change while their version is a draft; the
-- questions are replaced as a whole. Attempts are written once at the
-- start and once at submission; grants are written once.
GRANT SELECT, INSERT, UPDATE ON training_quizzes TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON training_questions TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_quiz_attempts TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("submitted_at", "answers", "score", "passed") ON training_quiz_attempts TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_attempt_grants TO trustline_app;--> statement-breakpoint

-- 2. A published version's quiz is what was taught: its settings and
-- questions change only while the version is a draft.
CREATE OR REPLACE FUNCTION "training_quizzes_while_draft"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM "training_course_versions" v WHERE v."id" = NEW."version_id" AND v."status" = 'draft')
    OR (TG_OP = 'UPDATE' AND (
      NEW."id" IS DISTINCT FROM OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
      OR NEW."course_id" IS DISTINCT FROM OLD."course_id" OR NEW."version_id" IS DISTINCT FROM OLD."version_id"))
  THEN
    RAISE EXCEPTION 'a quiz is written while its version is a draft, and keeps its version'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'training_quizzes_draft_only', TABLE = 'training_quizzes';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "training_quizzes_draft_only"
  BEFORE INSERT OR UPDATE ON "training_quizzes"
  FOR EACH ROW EXECUTE FUNCTION "training_quizzes_while_draft"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "training_questions_while_draft"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM "training_quizzes" q JOIN "training_course_versions" v ON v."id" = q."version_id"
    WHERE q."id" = NEW."quiz_id" AND v."status" = 'draft'
  ) OR (TG_OP = 'UPDATE' AND NEW."quiz_id" IS DISTINCT FROM OLD."quiz_id") THEN
    RAISE EXCEPTION 'a question is written while its quiz''s version is a draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'training_quizzes_draft_only', TABLE = 'training_questions';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- Not on delete: a client's data deleted at the end of its contract takes
-- them with it; the application deletes only a draft's questions.
CREATE OR REPLACE TRIGGER "training_questions_draft_only"
  BEFORE INSERT OR UPDATE ON "training_questions"
  FOR EACH ROW EXECUTE FUNCTION "training_questions_while_draft"();--> statement-breakpoint

-- 3. An attempt is submitted once: its answers, score and result are
-- written together, and then never change.
CREATE OR REPLACE FUNCTION "training_quiz_attempts_submit_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD."submitted_at" IS NOT NULL OR NEW."submitted_at" IS NULL THEN
    RAISE EXCEPTION 'an attempt is submitted once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'training_quiz_attempts_once', TABLE = 'training_quiz_attempts';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "training_quiz_attempts_once"
  BEFORE UPDATE ON "training_quiz_attempts"
  FOR EACH ROW EXECUTE FUNCTION "training_quiz_attempts_submit_once"();
