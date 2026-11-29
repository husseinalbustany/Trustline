CREATE TYPE "public"."risk_assessment_answer" AS ENUM('not_present', 'controlled', 'risk');--> statement-breakpoint
CREATE TYPE "public"."risk_assessment_kind" AS ENUM('area', 'hira');--> statement-breakpoint
CREATE TYPE "public"."risk_assessment_status" AS ENUM('draft', 'completed', 'approved', 'superseded');--> statement-breakpoint
ALTER TYPE "public"."action_source" ADD VALUE 'assessment';--> statement-breakpoint
CREATE TABLE "risk_assessment_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"kind" "risk_assessment_kind" NOT NULL,
	"name" jsonb NOT NULL,
	"description" jsonb,
	"hazards" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"review_months" integer DEFAULT 12 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_assessment_forms_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "risk_assessment_forms_tenant_id_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "risk_assessment_forms_review_months" CHECK ("risk_assessment_forms"."review_months" between 1 and 60),
	CONSTRAINT "risk_assessment_forms_code" CHECK ("risk_assessment_forms"."code" ~ '^[a-z][a-z0-9_]{1,39}$')
);
--> statement-breakpoint
ALTER TABLE "risk_assessment_forms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "risk_assessment_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"hazard_key" text,
	"hazard" jsonb NOT NULL,
	"task" jsonb,
	"who_harmed" jsonb,
	"existing_controls" jsonb,
	"answer" "risk_assessment_answer",
	"likelihood" integer,
	"impact" integer,
	"score" integer,
	"band" "risk_band",
	"matrix_id" uuid,
	"further_controls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expected_likelihood" integer,
	"expected_impact" integer,
	"expected_score" integer,
	"expected_band" "risk_band",
	"owner_id" uuid,
	"risk_id" uuid,
	"carried" text,
	"carried_by" uuid,
	"carried_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "risk_assessment_rows_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "risk_assessment_rows_position_key" UNIQUE("tenant_id","assessment_id","position"),
	CONSTRAINT "risk_assessment_rows_rating" CHECK (num_nonnulls("risk_assessment_rows"."likelihood", "risk_assessment_rows"."impact", "risk_assessment_rows"."score", "risk_assessment_rows"."band", "risk_assessment_rows"."matrix_id") in (0, 5)
        and num_nonnulls("risk_assessment_rows"."expected_likelihood", "risk_assessment_rows"."expected_impact", "risk_assessment_rows"."expected_score", "risk_assessment_rows"."expected_band") in (0, 4)
        and ("risk_assessment_rows"."expected_score" is null or "risk_assessment_rows"."score" is not null)),
	CONSTRAINT "risk_assessment_rows_carried" CHECK (("risk_assessment_rows"."risk_id" is null) = ("risk_assessment_rows"."carried" is null) and ("risk_assessment_rows"."carried" is null or ("risk_assessment_rows"."carried" in ('raised', 'linked') and "risk_assessment_rows"."carried_by" is not null and "risk_assessment_rows"."carried_at" is not null)))
);
--> statement-breakpoint
ALTER TABLE "risk_assessment_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "risk_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"form_id" uuid NOT NULL,
	"kind" "risk_assessment_kind" NOT NULL,
	"org_unit_id" uuid NOT NULL,
	"subject" jsonb NOT NULL,
	"assessor_id" uuid NOT NULL,
	"status" "risk_assessment_status" DEFAULT 'draft' NOT NULL,
	"supersedes_id" uuid,
	"completed_by" uuid,
	"completed_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"review_due_on" date,
	"superseded_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "risk_assessments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "risk_assessments_tenant_id_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "risk_assessments_life" CHECK (("risk_assessments"."status" = 'draft' or ("risk_assessments"."completed_by" is not null and "risk_assessments"."completed_at" is not null))
        and ("risk_assessments"."status" not in ('approved', 'superseded') or ("risk_assessments"."approved_by" is not null and "risk_assessments"."approved_at" is not null and "risk_assessments"."review_due_on" is not null))
        and (("risk_assessments"."status" = 'superseded') = ("risk_assessments"."superseded_at" is not null))),
	CONSTRAINT "risk_assessments_two_people" CHECK ("risk_assessments"."approved_by" is distinct from "risk_assessments"."assessor_id" or "risk_assessments"."approved_by" is null),
	CONSTRAINT "risk_assessments_not_superseding_itself" CHECK ("risk_assessments"."supersedes_id" is distinct from "risk_assessments"."id")
);
--> statement-breakpoint
ALTER TABLE "risk_assessments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "actions" DROP CONSTRAINT "actions_source_column";--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN "assessment_id" uuid;--> statement-breakpoint
ALTER TABLE "actions" ADD COLUMN "assessment_row_id" uuid;--> statement-breakpoint
ALTER TABLE "risk_assessment_forms" ADD CONSTRAINT "risk_assessment_forms_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessment_rows" ADD CONSTRAINT "risk_assessment_rows_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessment_rows" ADD CONSTRAINT "risk_assessment_rows_assessment_fk" FOREIGN KEY ("tenant_id","assessment_id") REFERENCES "public"."risk_assessments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessment_rows" ADD CONSTRAINT "risk_assessment_rows_matrix_fk" FOREIGN KEY ("tenant_id","matrix_id") REFERENCES "public"."risk_matrices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessment_rows" ADD CONSTRAINT "risk_assessment_rows_owner_fk" FOREIGN KEY ("tenant_id","owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessment_rows" ADD CONSTRAINT "risk_assessment_rows_risk_fk" FOREIGN KEY ("tenant_id","risk_id") REFERENCES "public"."risks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessment_rows" ADD CONSTRAINT "risk_assessment_rows_carried_by_fk" FOREIGN KEY ("tenant_id","carried_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_form_fk" FOREIGN KEY ("tenant_id","form_id") REFERENCES "public"."risk_assessment_forms"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_assessor_fk" FOREIGN KEY ("tenant_id","assessor_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "public"."risk_assessments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_completed_by_fk" FOREIGN KEY ("tenant_id","completed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_approved_by_fk" FOREIGN KEY ("tenant_id","approved_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "risk_assessment_rows_risk_idx" ON "risk_assessment_rows" USING btree ("tenant_id","risk_id");--> statement-breakpoint
CREATE INDEX "risk_assessments_unit_idx" ON "risk_assessments" USING btree ("tenant_id","org_unit_id");--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_source_column" CHECK (("actions"."source_type"::text = 'risk') = ("actions"."risk_id" is not null)
        and ("actions"."source_type"::text = 'assessment') = ("actions"."assessment_id" is not null)
        and ("actions"."assessment_row_id" is null or "actions"."assessment_id" is not null));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "risk_assessment_forms" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "risk_assessment_rows" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "risk_assessments" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);