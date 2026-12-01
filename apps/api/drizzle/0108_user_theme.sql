-- The theme on the account (docs/specs/ui-refresh.md, step 1b): `system`,
-- `light` or `dark`, changed only by the person. Written by hand,
-- unnumbered; to be numbered and registered. Safe to repeat. The
-- application's grants on `users` are for the whole table: none needed.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "theme" text DEFAULT 'system' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_theme";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_theme" CHECK ("users"."theme" in ('system', 'light', 'dark'));
