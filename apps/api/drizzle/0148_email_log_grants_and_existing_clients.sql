-- The sent-email log (docs/specs/email.md, "The sent-email log"): what the
-- application may do on the table of migration 0147, and `email.log.view`
-- for the built-in Administrator of every existing client, audited per
-- client, once. Nothing the release running from before this migration does
-- is refused: it neither reads nor writes the table. Safe to repeat.

-- 1. Written by the worker and the requests that send, as each email's
-- outcome is recorded; deleted by the worker 30 days after it last changed.
GRANT SELECT, INSERT, UPDATE, DELETE ON "email_log" TO trustline_app;--> statement-breakpoint

-- 2. Reading the log is the Administrator's (a client's own role of that
-- code is left alone). The audit entry first, for the clients whose role
-- does not hold it yet, then the role.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT r."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', r."tenant_id",
  jsonb_build_object(
    'migration', '0148_email_log_grants_and_existing_clients',
    'roles', jsonb_build_array('administrator'),
    'permissionsAdded', jsonb_build_array('email.log.view')
  )
FROM "roles" r
WHERE r."is_system" AND r."code" = 'administrator'
  AND NOT ('email.log.view' = ANY (r."permissions"))
  AND NOT EXISTS (
    SELECT FROM "audit_log" a
    WHERE a."tenant_id" = r."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
      AND a."changes" ->> 'migration' = '0148_email_log_grants_and_existing_clients'
  );--> statement-breakpoint
UPDATE "roles" SET "permissions" = array_append("permissions", 'email.log.view')
WHERE "is_system" AND "code" = 'administrator'
  AND NOT ('email.log.view' = ANY ("permissions"));
