ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "contract_contact_name" text;
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "contract_contact_email" text;
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_contract_contact";
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_contract_contact" CHECK (("subscriptions"."contract_contact_name" is null) = ("subscriptions"."contract_contact_email" is null) and ("subscriptions"."contract_contact_email" is null or (length("subscriptions"."contract_contact_email") between 3 and 254 and length("subscriptions"."contract_contact_name") between 1 and 200)));
ALTER TABLE "client_deletions" ADD COLUMN IF NOT EXISTS "certificate_to" jsonb;
ALTER TABLE "client_deletions" ADD COLUMN IF NOT EXISTS "certificate_delivery" jsonb;
