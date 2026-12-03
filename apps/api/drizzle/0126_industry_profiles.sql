-- Industry profiles, stage 1 (docs/specs/industry-profiles.md): the
-- client's profile, the accreditation standard optional with the
-- information-security standards, and room for the information-security
-- RCA deadline (up to 90 days; each profile's cap is the API's). Written by
-- hand from a generated probe; unnumbered, to be numbered and registered.
-- Every statement is safe to repeat. Existing clients are hospitals.
DO $$
BEGIN
  CREATE TYPE "public"."industry_profile" AS ENUM('healthcare', 'infosec');
EXCEPTION WHEN duplicate_object THEN NULL;
END
$$;--> statement-breakpoint
ALTER TYPE "public"."accreditation_standard" ADD VALUE IF NOT EXISTS 'PCI_DSS_4';--> statement-breakpoint
ALTER TYPE "public"."accreditation_standard" ADD VALUE IF NOT EXISTS 'ISO_27001';--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "accreditation_standard" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "industry_profile" "industry_profile" DEFAULT 'healthcare' NOT NULL;--> statement-breakpoint
ALTER TABLE "investigation_settings" DROP CONSTRAINT IF EXISTS "investigation_settings_days";--> statement-breakpoint
ALTER TABLE "investigation_settings" ADD CONSTRAINT "investigation_settings_days" CHECK ("investigation_settings"."sentinel_days" between 1 and 90 and "investigation_settings"."other_days" between 1 and 365);
