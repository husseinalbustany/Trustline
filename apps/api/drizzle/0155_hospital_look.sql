ALTER TABLE "tenants" ADD COLUMN "look" text DEFAULT 'calm' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_look" CHECK ("tenants"."look" in ('calm', 'bright', 'night'));--> statement-breakpoint
-- The second setting a hospital may change on its own record: how its
-- screens look (docs/specs/hospital-looks.md). The tenants_app_own_settings
-- policy limits it to the hospital the transaction acts for.
GRANT UPDATE (look) ON tenants TO trustline_app;
