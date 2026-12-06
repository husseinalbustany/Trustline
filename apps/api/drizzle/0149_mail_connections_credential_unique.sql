-- One credential, one connection (security review of the API, L5): a
-- credential's variable names at most one mail connection, whatever reaches
-- the database. The API refuses a second one first, under a lock (409
-- `credential_in_use`), so no existing data breaks this.
CREATE UNIQUE INDEX "mail_connections_credential_env_key" ON "mail_connections" USING btree ("credential_env") WHERE "mail_connections"."credential_env" is not null;
