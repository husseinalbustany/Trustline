CREATE TABLE "assistant_usage" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"messages" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "assistant_usage_tenant_id_user_id_hour_pk" PRIMARY KEY("tenant_id","user_id","hour"),
	CONSTRAINT "assistant_usage_messages" CHECK ("assistant_usage"."messages" >= 0)
);
--> statement-breakpoint
ALTER TABLE "assistant_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "assistant_actions_own" ON "assistant_actions" AS RESTRICTIVE FOR ALL TO "trustline_app" USING ("assistant_actions"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("assistant_actions"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assistant_conversations_own" ON "assistant_conversations" AS RESTRICTIVE FOR ALL TO "trustline_app" USING ("assistant_conversations"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("assistant_conversations"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assistant_messages_own" ON "assistant_messages" AS RESTRICTIVE FOR ALL TO "trustline_app" USING (exists (select 1 from assistant_conversations c where c.tenant_id = "assistant_messages"."tenant_id" and c.id = "assistant_messages"."conversation_id" and c.user_id = nullif(current_setting('app.user_id', true), '')::uuid)) WITH CHECK (exists (select 1 from assistant_conversations c where c.tenant_id = "assistant_messages"."tenant_id" and c.id = "assistant_messages"."conversation_id" and c.user_id = nullif(current_setting('app.user_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assistant_usage" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assistant_usage_own" ON "assistant_usage" AS RESTRICTIVE FOR ALL TO "trustline_app" USING ("assistant_usage"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("assistant_usage"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);