-- Security review 35, decision 3: a hospital's external reviewer does not
-- read the third-party provider register. Migration 0127 gave
-- `providers.view` to the built-in External reviewer role of every client;
-- this takes it off again for the clients of the healthcare profile only.
-- An information-security client's external reviewer (a QSA) keeps it, as
-- the code now gives it (industry-profiles.ts `rolePermissions`). Custom
-- roles are untouched. Audited once per client changed.
--
-- Written by hand, unnumbered: to be numbered and registered in the
-- journal, renaming the 'migration' named in the audit entry (twice below)
-- to the file's own name. Safe to repeat.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT r."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', r."tenant_id",
  jsonb_build_object(
    'migration', '0128_providers_external_reviewers',
    'roles', jsonb_build_array('external_reviewer'),
    'permissionsRemoved', jsonb_build_object('external_reviewer', jsonb_build_array('providers.view'))
  )
FROM "roles" r
JOIN "tenants" t ON t."id" = r."tenant_id"
WHERE r."is_system" AND r."code" = 'external_reviewer'
  AND t."industry_profile" = 'healthcare'
  AND 'providers.view' = ANY (r."permissions")
  AND NOT EXISTS (
    SELECT FROM "audit_log" a
    WHERE a."tenant_id" = r."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
      AND a."changes" ->> 'migration' = '0128_providers_external_reviewers'
  );--> statement-breakpoint
UPDATE "roles" r SET "permissions" = array_remove(r."permissions", 'providers.view')
FROM "tenants" t
WHERE t."id" = r."tenant_id"
  AND r."is_system" AND r."code" = 'external_reviewer'
  AND t."industry_profile" = 'healthcare'
  AND 'providers.view' = ANY (r."permissions");
