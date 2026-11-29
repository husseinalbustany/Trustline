-- Training and awareness (docs/specs/training.md), steps 1 to 3, and the
-- core list of job roles: what the generated migration before this one
-- could not say in the schema. What the application role may do on the new
-- tables, what the database keeps of a published course version, and the
-- module's permissions on the built-in roles of the clients that existed
-- before it. Every statement is safe to repeat. trustline_platform gets
-- nothing: these are client data.

-- 1. What the application role may do. Row-level security further limits
-- every statement to one tenant. Nothing a client writes is deleted: a job
-- role, a course or a requirement is switched off or ended, a version
-- retired, an assignment withdrawn. A course's documents are replaced as a
-- whole, as a document's audience is.
GRANT SELECT, INSERT, UPDATE ON job_roles TO trustline_app;--> statement-breakpoint
-- Who held a job role when: a row is ended, never changed otherwise.
GRANT SELECT, INSERT ON user_job_roles TO trustline_app;--> statement-breakpoint
GRANT UPDATE ("until_at", "ended_by") ON user_job_roles TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON training_settings TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON training_courses TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON training_course_versions TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON training_course_documents TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON training_requirements TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON training_assignments TO trustline_app;--> statement-breakpoint
-- Notes, an assignment's timeline and reminders are written once.
GRANT SELECT, INSERT ON training_notes TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_assignment_events TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT ON training_reminders TO trustline_app;--> statement-breakpoint

-- 2. A course version keeps its course and number; once published, what
-- was published, its hash and its signature never change, and its status
-- goes one way: draft to published, published to retired.
CREATE OR REPLACE FUNCTION "training_course_versions_keep_published"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."course_id" IS DISTINCT FROM OLD."course_id"
    OR NEW."version" IS DISTINCT FROM OLD."version"
  THEN
    RAISE EXCEPTION 'a course version keeps its course and number'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_fixed',
            TABLE = 'training_course_versions';
  END IF;
  IF OLD."status" <> 'draft' AND (
    NEW."name" IS DISTINCT FROM OLD."name"
    OR NEW."content" IS DISTINCT FROM OLD."content"
    OR NEW."links" IS DISTINCT FROM OLD."links"
    OR NEW."change_summary" IS DISTINCT FROM OLD."change_summary"
    OR NEW."retraining_needed" IS DISTINCT FROM OLD."retraining_needed"
    OR NEW."content_hash" IS DISTINCT FROM OLD."content_hash"
    OR NEW."signature_id" IS DISTINCT FROM OLD."signature_id"
    OR NEW."published_at" IS DISTINCT FROM OLD."published_at"
    OR NEW."published_by" IS DISTINCT FROM OLD."published_by"
  ) THEN
    RAISE EXCEPTION 'a published course version does not change'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_fixed',
            TABLE = 'training_course_versions';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'draft' AND NEW."status" = 'published')
    OR (OLD."status" = 'published' AND NEW."status" = 'retired')
  ) THEN
    RAISE EXCEPTION 'a course version''s status does not go that way'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_course_versions_status_order',
            TABLE = 'training_course_versions';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "training_course_versions_fixed"
  BEFORE UPDATE ON "training_course_versions"
  FOR EACH ROW EXECUTE FUNCTION "training_course_versions_keep_published"();--> statement-breakpoint

-- 3. An assignment keeps its person, its course and its first due day; a
-- completed or withdrawn one stays so.
CREATE OR REPLACE FUNCTION "training_assignments_keep_shape"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
    OR NEW."course_id" IS DISTINCT FROM OLD."course_id"
    OR NEW."original_due_on" IS DISTINCT FROM OLD."original_due_on"
    OR NEW."assigned_at" IS DISTINCT FROM OLD."assigned_at"
    OR NEW."assigned_by" IS DISTINCT FROM OLD."assigned_by"
  THEN
    RAISE EXCEPTION 'an assignment keeps its person, course and first due day'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_assignments_fixed',
            TABLE = 'training_assignments';
  END IF;
  IF OLD."status" <> 'open' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a completed or withdrawn assignment does not change'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'training_assignments_fixed',
            TABLE = 'training_assignments';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "training_assignments_fixed"
  BEFORE UPDATE ON "training_assignments"
  FOR EACH ROW EXECUTE FUNCTION "training_assignments_keep_shape"();--> statement-breakpoint

-- 4. The module's permissions on the built-in roles of the clients that
-- existed before it (docs/specs/training.md, "Permissions"): the
-- Administrator, the Quality officer and the Department manager read and
-- manage training; the External reviewer reads it (decision 19). The audit
-- entry first, while it can still be seen what each role lacks: one per
-- client that gets something. No actor: it was the system.
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT g."tenant_id", NULL, 'built_in_roles_changed_by_system', 'tenant', g."tenant_id",
  jsonb_build_object(
    'migration', '0091_training_grants_rules_and_existing_clients',
    'roles', jsonb_agg(g."code" ORDER BY g."code"),
    'permissionsAdded', jsonb_object_agg(g."code", g."added")
  )
FROM (
  SELECT r."tenant_id", r."code",
    to_jsonb(ARRAY(SELECT p FROM unnest(v.perms) AS p WHERE NOT (p = ANY (r."permissions")))) AS "added"
  FROM "roles" r
  JOIN (VALUES
    ('administrator', ARRAY['training.view', 'training.manage']::text[]),
    ('quality_officer', ARRAY['training.view', 'training.manage']::text[]),
    ('department_manager', ARRAY['training.view', 'training.manage']::text[]),
    ('external_reviewer', ARRAY['training.view']::text[])
  ) AS v(code, perms) ON v.code = r."code"
  WHERE r."is_system" AND NOT (r."permissions" @> v.perms)
) g
WHERE NOT EXISTS (
  SELECT FROM "audit_log" a
  WHERE a."tenant_id" = g."tenant_id" AND a."action" = 'built_in_roles_changed_by_system'
    AND a."changes" ->> 'migration' = '0091_training_grants_rules_and_existing_clients'
)
GROUP BY g."tenant_id";--> statement-breakpoint
UPDATE "roles" r SET "permissions" = r."permissions" || ARRAY(
    SELECT p FROM unnest(ARRAY['training.view', 'training.manage']::text[]) AS p
    WHERE NOT (p = ANY (r."permissions")))
WHERE r."is_system" AND r."code" IN ('administrator', 'quality_officer', 'department_manager')
  AND NOT (r."permissions" @> ARRAY['training.view', 'training.manage']::text[]);--> statement-breakpoint
UPDATE "roles" r SET "permissions" = array_append(r."permissions", 'training.view')
WHERE r."is_system" AND r."code" = 'external_reviewer'
  AND NOT ('training.view' = ANY (r."permissions"));--> statement-breakpoint
-- The three descriptions that name what the role does say so, in every
-- language.
UPDATE "roles" SET "description" = '{"en": "Triages incidents, manages actions, policies, risks and training, and views reports.", "ar": "يفرز الحوادث ويدير الإجراءات التصحيحية والسياسات والمخاطر والتدريب ويطّلع على التقارير.", "fr": "Trie les incidents, gère les actions, les politiques, les risques et la formation, et consulte les rapports."}'::jsonb
WHERE "is_system" AND "code" = 'quality_officer';--> statement-breakpoint
UPDATE "roles" SET "description" = '{"en": "Sees incidents, manages actions, risks and training, and reads and approves documents for a department.", "ar": "يطّلع على الحوادث ويدير الإجراءات التصحيحية والمخاطر والتدريب ويقرأ الوثائق ويعتمدها في قسمه.", "fr": "Consulte les incidents, gère les actions, les risques et la formation, et lit et approuve les documents de son service."}'::jsonb
WHERE "is_system" AND "code" = 'department_manager';--> statement-breakpoint
UPDATE "roles" SET "description" = '{"en": "Reads, for a limited time, the audit trail, all documents, reports, the risk register, training records, and incidents without the reporters'' names. For surveyors and auditors from outside.", "ar": "يطّلع لمدة محدودة على سجل التدقيق وجميع الوثائق والتقارير وسجل المخاطر وسجلات التدريب، وعلى الحوادث دون أسماء المبلّغين. للمقيّمين والمدققين من خارج المنشأة.", "fr": "Consulte pour une durée limitée le journal d’audit, tous les documents, les rapports, le registre des risques, les dossiers de formation et les incidents sans le nom des déclarants. Pour les évaluateurs et auditeurs extérieurs."}'::jsonb
WHERE "is_system" AND "code" = 'external_reviewer';
