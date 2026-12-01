-- Investigations, step 3: recommendations (docs/specs/investigations.md,
-- decision 13), the causes each answers, and the action made of it through
-- the shared engine (`actions.investigation_id`, from 0106). Written by
-- hand from a generated probe; unnumbered.
CREATE TABLE "investigation_recommendation_causes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"recommendation_id" uuid NOT NULL,
	"cause_id" uuid NOT NULL,
	CONSTRAINT "investigation_recommendation_causes_key" UNIQUE("tenant_id","recommendation_id","cause_id")
);--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "investigation_recommendations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"written_by" uuid NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"text" jsonb NOT NULL,
	"strength" "action_strength" NOT NULL,
	"hierarchy" "action_hierarchy",
	"proposed_owner_id" uuid,
	"proposed_due_on" date,
	"action_id" uuid,
	"position" integer NOT NULL,
	CONSTRAINT "investigation_recommendations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "investigation_recommendations_removed" CHECK (("investigation_recommendations"."removed_at" is null) = ("investigation_recommendations"."removed_by" is null)),
	CONSTRAINT "investigation_recommendations_kept" CHECK ("investigation_recommendations"."action_id" is null or "investigation_recommendations"."removed_at" is null)
);--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ADD CONSTRAINT "investigation_recommendation_causes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ADD CONSTRAINT "investigation_recommendation_causes_recommendation_fk" FOREIGN KEY ("tenant_id","recommendation_id") REFERENCES "public"."investigation_recommendations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendation_causes" ADD CONSTRAINT "investigation_recommendation_causes_cause_fk" FOREIGN KEY ("tenant_id","cause_id") REFERENCES "public"."investigation_causes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_investigation_fk" FOREIGN KEY ("tenant_id","investigation_id") REFERENCES "public"."investigations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_owner_fk" FOREIGN KEY ("tenant_id","proposed_owner_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_action_fk" FOREIGN KEY ("tenant_id","action_id") REFERENCES "public"."actions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigation_recommendations" ADD CONSTRAINT "investigation_recommendations_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "investigation_recommendation_causes_cause_idx" ON "investigation_recommendation_causes" USING btree ("tenant_id","cause_id");--> statement-breakpoint
CREATE UNIQUE INDEX "investigation_recommendations_action_key" ON "investigation_recommendations" USING btree ("tenant_id","action_id");--> statement-breakpoint
CREATE INDEX "investigation_recommendations_investigation_idx" ON "investigation_recommendations" USING btree ("tenant_id","investigation_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_recommendation_causes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "investigation_recommendations" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON investigation_recommendations TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("text", "strength", "hierarchy", "proposed_owner_id", "proposed_due_on", "action_id", "position", "updated_at", "removed_at", "removed_by", "revision") ON investigation_recommendations TO trustline_app;--> statement-breakpoint
-- The causes a recommendation answers are replaced as a whole; the audit
-- keeps what they were.
GRANT SELECT, INSERT, DELETE ON investigation_recommendation_causes TO trustline_app;
