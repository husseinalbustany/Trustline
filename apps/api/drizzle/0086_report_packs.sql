CREATE TYPE "public"."report_pack_status" AS ENUM('draft', 'awaiting_signature', 'issued');--> statement-breakpoint
ALTER TYPE "public"."signature_meaning" ADD VALUE 'pack_signed';--> statement-breakpoint
CREATE TABLE "report_packs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text DEFAULT 'monthly_quality' NOT NULL,
	"month" date NOT NULL,
	"org_unit_id" uuid,
	"status" "report_pack_status" DEFAULT 'draft' NOT NULL,
	"content" jsonb NOT NULL,
	"as_at" timestamp with time zone NOT NULL,
	"commentary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"content_hash" text,
	"prepared_by" uuid NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"chair_id" uuid,
	"issued_at" timestamp with time zone,
	"signature_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_packs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_packs_kind" CHECK ("report_packs"."kind" in ('monthly_quality')),
	CONSTRAINT "report_packs_month_first" CHECK (extract(day from "report_packs"."month") = 1),
	CONSTRAINT "report_packs_hash_shape" CHECK ("report_packs"."content_hash" is null or "report_packs"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "report_packs_sent" CHECK ("report_packs"."status" = 'draft' or ("report_packs"."content_hash" is not null and "report_packs"."chair_id" is not null and "report_packs"."submitted_by" is not null and "report_packs"."submitted_at" is not null and "report_packs"."chair_id" <> "report_packs"."submitted_by")),
	CONSTRAINT "report_packs_issued" CHECK ("report_packs"."status" <> 'issued' or ("report_packs"."issued_at" is not null and "report_packs"."signature_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "report_packs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "signatures" DROP CONSTRAINT "signatures_subject_type";--> statement-breakpoint
ALTER TABLE "report_packs" ADD CONSTRAINT "report_packs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_packs" ADD CONSTRAINT "report_packs_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "public"."org_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_packs" ADD CONSTRAINT "report_packs_prepared_by_fk" FOREIGN KEY ("tenant_id","prepared_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_packs" ADD CONSTRAINT "report_packs_submitted_by_fk" FOREIGN KEY ("tenant_id","submitted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_packs" ADD CONSTRAINT "report_packs_chair_fk" FOREIGN KEY ("tenant_id","chair_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_packs" ADD CONSTRAINT "report_packs_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "report_packs_number_key" ON "report_packs" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "report_packs_month_idx" ON "report_packs" USING btree ("tenant_id","month");--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_subject_type" CHECK ("signatures"."subject_type" in ('document_version', 'document', 'risk_acceptance', 'risk', 'report_pack'));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "report_packs" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);