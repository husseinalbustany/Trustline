-- Two-factor sign-in (docs/specs/two-factor.md): each person's TOTP secret,
-- encrypted at rest; their one-time recovery codes, hashed; the pending
-- sign-in between the password and the second factor. Written by hand from
-- a generated probe, unnumbered; to be numbered and registered. Safe to
-- repeat. The application may read, add and change, never delete: a reset
-- empties the secret and voids the codes, and a challenge is used up.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "two_factor_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"challenge_hash" text NOT NULL,
	"purpose" text NOT NULL,
	"client" text DEFAULT 'web' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "two_factor_challenges_challengeHash_unique" UNIQUE("challenge_hash"),
	CONSTRAINT "two_factor_challenges_purpose" CHECK ("two_factor_challenges"."purpose" in ('verify', 'enrol')),
	CONSTRAINT "two_factor_challenges_client" CHECK ("two_factor_challenges"."client" in ('web', 'mobile'))
);
--> statement-breakpoint
ALTER TABLE "two_factor_challenges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "two_factor_recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "two_factor_recovery_codes_hash_key" UNIQUE("tenant_id","code_hash")
);
--> statement-breakpoint
ALTER TABLE "two_factor_recovery_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_two_factor" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"secret_encrypted" text,
	"enabled_at" timestamp with time zone,
	"last_used_step" bigint DEFAULT 0 NOT NULL,
	"pending_secret_encrypted" text,
	"pending_created_at" timestamp with time zone,
	"pending_attempts" integer DEFAULT 0 NOT NULL,
	"reset_at" timestamp with time zone,
	"reset_by" uuid,
	"reset_reason" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_two_factor_pkey" PRIMARY KEY("tenant_id","user_id"),
	CONSTRAINT "user_two_factor_enabled" CHECK (("user_two_factor"."enabled_at" is null) = ("user_two_factor"."secret_encrypted" is null)),
	CONSTRAINT "user_two_factor_pending" CHECK (("user_two_factor"."pending_secret_encrypted" is null) = ("user_two_factor"."pending_created_at" is null)),
	CONSTRAINT "user_two_factor_never_self_reset" CHECK ("user_two_factor"."reset_by" is null or "user_two_factor"."reset_by" <> "user_two_factor"."user_id")
);
--> statement-breakpoint
ALTER TABLE "user_two_factor" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "two_factor_challenges" DROP CONSTRAINT IF EXISTS "two_factor_challenges_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "two_factor_challenges" ADD CONSTRAINT "two_factor_challenges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "two_factor_challenges" DROP CONSTRAINT IF EXISTS "two_factor_challenges_user_fk";
--> statement-breakpoint
ALTER TABLE "two_factor_challenges" ADD CONSTRAINT "two_factor_challenges_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "two_factor_recovery_codes" DROP CONSTRAINT IF EXISTS "two_factor_recovery_codes_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "two_factor_recovery_codes" ADD CONSTRAINT "two_factor_recovery_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "two_factor_recovery_codes" DROP CONSTRAINT IF EXISTS "two_factor_recovery_codes_user_fk";
--> statement-breakpoint
ALTER TABLE "two_factor_recovery_codes" ADD CONSTRAINT "two_factor_recovery_codes_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_two_factor" DROP CONSTRAINT IF EXISTS "user_two_factor_tenant_id_tenants_id_fk";
--> statement-breakpoint
ALTER TABLE "user_two_factor" ADD CONSTRAINT "user_two_factor_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_two_factor" DROP CONSTRAINT IF EXISTS "user_two_factor_user_fk";
--> statement-breakpoint
ALTER TABLE "user_two_factor" ADD CONSTRAINT "user_two_factor_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_two_factor" DROP CONSTRAINT IF EXISTS "user_two_factor_reset_by_fk";
--> statement-breakpoint
ALTER TABLE "user_two_factor" ADD CONSTRAINT "user_two_factor_reset_by_fk" FOREIGN KEY ("tenant_id","reset_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "two_factor_recovery_codes_user_idx" ON "two_factor_recovery_codes" USING btree ("tenant_id","user_id");
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "two_factor_challenges";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "two_factor_challenges" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "two_factor_recovery_codes";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "two_factor_recovery_codes" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "tenant_isolation" ON "user_two_factor";
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_two_factor" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON user_two_factor TO trustline_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON two_factor_recovery_codes TO trustline_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON two_factor_challenges TO trustline_app;
