CREATE TYPE "public"."mail_connection_kind" AS ENUM('smtp', 'sendgrid');--> statement-breakpoint
CREATE TABLE "mail_client_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"connection_id" uuid NOT NULL,
	"from_address" text NOT NULL,
	"from_name" text NOT NULL,
	"reply_to" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_client_settings_from_address" CHECK (length("mail_client_settings"."from_address") between 3 and 254),
	CONSTRAINT "mail_client_settings_from_name" CHECK (length("mail_client_settings"."from_name") between 1 and 100),
	CONSTRAINT "mail_client_settings_reply_to" CHECK ("mail_client_settings"."reply_to" is null or length("mail_client_settings"."reply_to") between 3 and 254)
);
--> statement-breakpoint
ALTER TABLE "mail_client_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mail_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" "mail_connection_kind" NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"tls" text NOT NULL,
	"username" text,
	"credential_env" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_connections_name_unique" UNIQUE("name"),
	CONSTRAINT "mail_connections_name" CHECK (length("mail_connections"."name") between 1 and 100),
	CONSTRAINT "mail_connections_host" CHECK ("mail_connections"."host" ~ '^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$'),
	CONSTRAINT "mail_connections_port" CHECK ("mail_connections"."port" between 1 and 65535),
	CONSTRAINT "mail_connections_tls" CHECK ("mail_connections"."tls" in ('starttls', 'implicit', 'none')),
	CONSTRAINT "mail_connections_username" CHECK ("mail_connections"."username" is null or length("mail_connections"."username") between 1 and 200),
	CONSTRAINT "mail_connections_credential_env" CHECK ("mail_connections"."credential_env" is null or "mail_connections"."credential_env" ~ '^MAIL_CREDENTIAL_[A-Z0-9_]{1,50}$'),
	CONSTRAINT "mail_connections_login" CHECK (("mail_connections"."username" is null) = ("mail_connections"."credential_env" is null)),
	CONSTRAINT "mail_connections_sendgrid" CHECK ("mail_connections"."kind" <> 'sendgrid' or ("mail_connections"."host" = 'smtp.sendgrid.net' and "mail_connections"."port" = 587 and "mail_connections"."tls" = 'starttls' and "mail_connections"."username" = 'apikey' and "mail_connections"."credential_env" is not null))
);
--> statement-breakpoint
ALTER TABLE "mail_client_settings" ADD CONSTRAINT "mail_client_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_client_settings" ADD CONSTRAINT "mail_client_settings_connection_id_mail_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mail_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_client_settings_connection_idx" ON "mail_client_settings" USING btree ("connection_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "mail_client_settings" AS PERMISSIVE FOR ALL TO "trustline_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "mail_client_settings_platform" ON "mail_client_settings" AS PERMISSIVE FOR ALL TO "trustline_platform" USING (true) WITH CHECK (true);