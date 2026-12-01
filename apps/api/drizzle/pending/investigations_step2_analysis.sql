-- Investigations, step 2: the analysis (docs/specs/investigations.md,
-- decisions 8 to 12): the timeline, notes, chains of 5 Whys, the fishbone's
-- categories and the causes. Entries are taken off, never deleted.
CREATE TYPE "public"."investigation_cause_class" AS ENUM('none', 'contributing', 'root');--> statement-breakpoint
CREATE TYPE "public"."investigation_note_kind" AS ENUM('interview', 'evidence', 'observation', 'meeting');--> statement-breakpoint
CREATE TYPE "public"."investigation_timeline_source" AS ENUM('statement', 'record', 'observation');--> statement-breakpoint
CREATE TABLE "investigation_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"code" text,
	"name" jsonb,
	"position" integer NOT NULL,
	CONSTRAINT "investigation_categories_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_categories_named" CHECK (("investigation_categories"."code" is null) <> ("investigation_categories"."name" is null)),
	CONSTRAINT "investigation_categories_code" CHECK ("investigation_categories"."code" is null or "investigation_categories"."code" in ('people', 'tasks', 'equipment', 'environment', 'organization', 'communication', 'person_served')),
	CONSTRAINT "investigation_categories_removed" CHECK (("investigation_categories"."removed_at" is null) = ("investigation_categories"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_causes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"category_id" uuid,
	"chain_id" uuid,
	"text" jsonb NOT NULL,
	"classification" "investigation_cause_class" DEFAULT 'none' NOT NULL,
	CONSTRAINT "investigation_causes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_causes_removed" CHECK (("investigation_causes"."removed_at" is null) = ("investigation_causes"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_causes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"kind" "investigation_note_kind" NOT NULL,
	"text" jsonb NOT NULL,
	"evidence_reference" text,
	"corrected_at" timestamp with time zone,
	"corrected_by" uuid,
	"correction_reason" text,
	CONSTRAINT "investigation_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_notes_corrected" CHECK (("investigation_notes"."corrected_at" is null) = ("investigation_notes"."corrected_by" is null) and ("investigation_notes"."corrected_at" is null) = ("investigation_notes"."correction_reason" is null)),
	CONSTRAINT "investigation_notes_one_language" CHECK (("investigation_notes"."text" ? 'en')::int + ("investigation_notes"."text" ? 'ar')::int + ("investigation_notes"."text" ? 'fr')::int = 1 and "investigation_notes"."text" - 'en' - 'ar' - 'fr' = '{}'::jsonb),
	CONSTRAINT "investigation_notes_reference" CHECK ("investigation_notes"."evidence_reference" is null or length("investigation_notes"."evidence_reference") between 1 and 500),
	CONSTRAINT "investigation_notes_removed" CHECK (("investigation_notes"."removed_at" is null) = ("investigation_notes"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_timeline" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"precision" text NOT NULL,
	"text" jsonb NOT NULL,
	"source" "investigation_timeline_source" NOT NULL,
	CONSTRAINT "investigation_timeline_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_timeline_precision" CHECK ("investigation_timeline"."precision" in ('day', 'minute')),
	CONSTRAINT "investigation_timeline_removed" CHECK (("investigation_timeline"."removed_at" is null) = ("investigation_timeline"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_timeline" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_why_chains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"problem" jsonb NOT NULL,
	"whys" jsonb NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "investigation_why_chains_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_why_chains_count" CHECK (jsonb_array_length("investigation_why_chains"."whys") between 1 and 7),
	CONSTRAINT "investigation_why_chains_removed" CHECK (("investigation_why_chains"."removed_at" is null) = ("investigation_why_chains"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_categories" ADD CONSTRAINT "investigation_categories_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."investigation_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_chain_fk" FOREIGN KEY ("tenant_id","chain_id") REFERENCES "public"."investigation_why_chains"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_causes" ADD CONSTRAINT "investigation_causes_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_notes" ADD CONSTRAINT "investigation_notes_corrected_by_fk" FOREIGN KEY ("tenant_id","corrected_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_timeline" ADD CONSTRAINT "investigation_timeline_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_why_chains" ADD CONSTRAINT "investigation_why_chains_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_categories_code_key" ON "investigation_categories" USING btree ("tenant_id","investigation_id","code") WHERE "investigation_categories"."code" is not null and "investigation_categories"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "investigation_causes_investigation_idx" ON "investigation_causes" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE INDEX "investigation_notes_investigation_idx" ON "investigation_notes" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE INDEX "investigation_timeline_investigation_idx" ON "investigation_timeline" USING btree ("tenant_id","investigation_id","at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_categories" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_causes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_notes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_timeline" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_why_chains" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_timeline TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("at", "precision", "text", "source", "updated_at", "removed_at", "removed_by", "revision") ON investigation_timeline TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_notes TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("text", "evidence_reference", "corrected_at", "corrected_by", "correction_reason", "updated_at", "removed_at", "removed_by", "revision") ON investigation_notes TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_why_chains TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("problem", "whys", "position", "updated_at", "removed_at", "removed_by", "revision") ON investigation_why_chains TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_categories TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("name", "position", "updated_at", "removed_at", "removed_by", "revision") ON investigation_categories TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_causes TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("category_id", "chain_id", "text", "classification", "updated_at", "removed_at", "removed_by", "revision") ON investigation_causes TO trustline_app;--> statement-breakpoint
-- The starting categories of the fishbone (decision 11) for the
-- investigations opened before this step; new ones get them when opened.
INSERT INTO investigation_categories (tenant_id, investigation_id, written_by, code, position)
SELECT i.tenant_id, i.id, i.opened_by, c.code, c.position
FROM investigations i
CROSS JOIN (VALUES ('people', 1), ('tasks', 2), ('equipment', 3), ('environment', 4), ('organization', 5), ('communication', 6), ('person_served', 7)) AS c(code, position)
WHERE NOT EXISTS (SELECT FROM investigation_categories x WHERE x.investigation_id = i.id);
