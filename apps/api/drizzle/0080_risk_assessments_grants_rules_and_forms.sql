-- Risk management, step 10 (docs/specs/risk-management.md, "Assessments
-- that feed the register"): what the application role may do on the tables
-- of migration 0079, the foreign keys of an action from an assessment's
-- row, what the database keeps of an assessment and its rows, and the
-- starting forms for the clients that exist. Every statement is safe to
-- repeat. Custom SQL only: the tables are in schema.ts. trustline_platform
-- gets nothing: these are client data.

-- 1. Grants. A form, an assessment and a row change in place; nothing is
-- deleted: a form is switched off, an assessment superseded.
GRANT SELECT, INSERT, UPDATE ON risk_assessment_forms TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON risk_assessments TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON risk_assessment_rows TO trustline_app;--> statement-breakpoint

-- 2. An action from an assessment names it, and its row. Here, not in
-- schema.ts: the actions table is declared before the assessments'.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'actions_assessment_fk') THEN
    ALTER TABLE "actions" ADD CONSTRAINT "actions_assessment_fk"
      FOREIGN KEY ("tenant_id", "assessment_id") REFERENCES "risk_assessments" ("tenant_id", "id");
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'actions_assessment_row_fk') THEN
    ALTER TABLE "actions" ADD CONSTRAINT "actions_assessment_row_fk"
      FOREIGN KEY ("tenant_id", "assessment_row_id") REFERENCES "risk_assessment_rows" ("tenant_id", "id");
  END IF;
END
$$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "actions_assessment_idx" ON "actions" ("tenant_id", "assessment_id");--> statement-breakpoint

-- 3. An action keeps its reference, its source (a risk, or an assessment
-- and its row), its author and its first due day, as migration 0075 has it.
CREATE OR REPLACE FUNCTION "actions_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."reference" IS DISTINCT FROM OLD."reference"
    OR NEW."source_type" IS DISTINCT FROM OLD."source_type"
    OR NEW."risk_id" IS DISTINCT FROM OLD."risk_id"
    OR NEW."assessment_id" IS DISTINCT FROM OLD."assessment_id"
    OR NEW."assessment_row_id" IS DISTINCT FROM OLD."assessment_row_id"
    OR NEW."original_due_on" IS DISTINCT FROM OLD."original_due_on"
    OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  THEN
    RAISE EXCEPTION 'an action keeps its reference, source, author and first due day'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'actions_history_kept',
            TABLE = 'actions';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- 4. An assessment keeps its reference, form, kind, unit and author, and
-- its status moves forward only: draft to completed, completed to
-- approved, approved to superseded. It is kept for ever.
CREATE OR REPLACE FUNCTION "risk_assessments_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."reference" IS DISTINCT FROM OLD."reference"
    OR NEW."form_id" IS DISTINCT FROM OLD."form_id"
    OR NEW."kind" IS DISTINCT FROM OLD."kind"
    OR NEW."org_unit_id" IS DISTINCT FROM OLD."org_unit_id"
    OR NEW."supersedes_id" IS DISTINCT FROM OLD."supersedes_id"
    OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  THEN
    RAISE EXCEPTION 'an assessment keeps its reference, form, unit and author'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'risk_assessments_history_kept',
            TABLE = 'risk_assessments';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'draft' AND NEW."status" = 'completed')
    OR (OLD."status" = 'completed' AND NEW."status" = 'approved')
    OR (OLD."status" = 'approved' AND NEW."status" = 'superseded')
  ) THEN
    RAISE EXCEPTION 'an assessment moves from % to no %', OLD."status", NEW."status"
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'risk_assessments_status_order',
            TABLE = 'risk_assessments';
  END IF;
  -- What was completed is not rewritten: only its approval and its end.
  IF OLD."status" <> 'draft' AND (NEW."subject" IS DISTINCT FROM OLD."subject" OR NEW."assessor_id" IS DISTINCT FROM OLD."assessor_id") THEN
    RAISE EXCEPTION 'a completed assessment keeps what it says'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'risk_assessments_completed_fixed',
            TABLE = 'risk_assessments';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "risk_assessments_history_kept"
BEFORE UPDATE ON "risk_assessments"
FOR EACH ROW EXECUTE FUNCTION "risk_assessments_keep_history"();--> statement-breakpoint

-- 5. A row is written while its assessment is a draft, and never after.
CREATE OR REPLACE FUNCTION "risk_assessment_rows_while_draft"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."assessment_id" IS DISTINCT FROM OLD."assessment_id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id") THEN
    RAISE EXCEPTION 'a row keeps its assessment'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'risk_assessment_rows_while_draft',
            TABLE = 'risk_assessment_rows';
  END IF;
  IF NOT EXISTS (
    SELECT FROM "risk_assessments" a
    WHERE a."tenant_id" = NEW."tenant_id" AND a."id" = NEW."assessment_id" AND a."status" = 'draft'
  ) THEN
    RAISE EXCEPTION 'the rows of an assessment no longer a draft do not change'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'risk_assessment_rows_while_draft',
            TABLE = 'risk_assessment_rows';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "risk_assessment_rows_while_draft"
BEFORE INSERT OR UPDATE ON "risk_assessment_rows"
FOR EACH ROW EXECUTE FUNCTION "risk_assessment_rows_while_draft"();--> statement-breakpoint

-- 6. The starting forms (risks/defaults.ts), for every client that has
-- none of their codes, as `ensureAssessmentForms` gives a new client. The
-- entry first, written by the system, naming the forms the client is about
-- to get.
CREATE TEMPORARY TABLE "risk_default_forms" ON COMMIT DROP AS
SELECT * FROM (VALUES
  ('area_assessment', 'area', '{"en": "Area risk assessment", "ar": "تقييم مخاطر منطقة", "fr": "Évaluation des risques d’une zone"}'::jsonb, '{"en": "For one area: each hazard to consider is not present, controlled, or a risk, rated.", "ar": "لمنطقة واحدة: كل خطر يُنظر فيه إما غير موجود أو تحت السيطرة أو خطر يُقيَّم.", "fr": "Pour une zone : chaque danger à examiner est absent, maîtrisé, ou un risque, évalué."}'::jsonb, '[{"key": "slips_trips_falls", "label": {"en": "Slips, trips and falls", "ar": "الانزلاق والتعثر والسقوط", "fr": "Glissades, trébuchements et chutes"}}, {"key": "manual_handling", "label": {"en": "Lifting, carrying and moving", "ar": "الرفع والحمل والنقل اليدوي", "fr": "Manutention (soulever, porter, déplacer)"}}, {"key": "hazardous_substances", "label": {"en": "Hazardous substances", "ar": "المواد الخطرة", "fr": "Substances dangereuses"}}, {"key": "fire", "label": {"en": "Fire", "ar": "الحريق", "fr": "Incendie"}}, {"key": "electricity", "label": {"en": "Electricity", "ar": "الكهرباء", "fr": "Électricité"}}, {"key": "equipment", "label": {"en": "Equipment and machinery", "ar": "المعدات والآلات", "fr": "Équipements et machines"}}, {"key": "working_at_height", "label": {"en": "Working at height", "ar": "العمل على ارتفاع", "fr": "Travail en hauteur"}}, {"key": "violence", "label": {"en": "Violence and aggression", "ar": "العنف والعدوانية", "fr": "Violence et agressivité"}}, {"key": "biological", "label": {"en": "Infection and biological agents", "ar": "العدوى والعوامل البيولوجية", "fr": "Infections et agents biologiques"}}, {"key": "environment", "label": {"en": "Noise, lighting and temperature", "ar": "الضوضاء والإضاءة ودرجة الحرارة", "fr": "Bruit, éclairage et température"}}, {"key": "workload", "label": {"en": "Workload and stress", "ar": "عبء العمل والإجهاد", "fr": "Charge de travail et stress"}}, {"key": "security", "label": {"en": "Security of people and property", "ar": "أمن الأشخاص والممتلكات", "fr": "Sûreté des personnes et des biens"}}]'::jsonb),
  ('hira', 'hira', '{"en": "Hazard identification and risk assessment (HIRA)", "ar": "تحديد المخاطر وتقييمها (HIRA)", "fr": "Identification des dangers et évaluation des risques (HIRA)"}'::jsonb, '{"en": "For an activity or a process: one row per hazard, with the task, who could be harmed, the controls, the rating, the further controls and the rating expected after them.", "ar": "لنشاط أو عملية: صف لكل خطر، مع المهمة ومن قد يتضرر والضوابط القائمة والتقييم والضوابط الإضافية والتقييم المتوقع بعدها.", "fr": "Pour une activité ou un processus : une ligne par danger, avec la tâche, qui pourrait être atteint, les moyens de maîtrise, l’évaluation, les mesures supplémentaires et l’évaluation attendue après elles."}'::jsonb, '[]'::jsonb)
) AS v(code, kind, name, description, hazards);--> statement-breakpoint
INSERT INTO "audit_log" ("tenant_id", "actor_id", "action", "entity_type", "entity_id", "changes")
SELECT t."id", NULL, 'risk_defaults_created_by_system', 'tenant', t."id",
  jsonb_build_object(
    'migration', '0080_risk_assessments_grants_rules_and_forms',
    'forms', (SELECT jsonb_agg(f.code ORDER BY f.code) FROM "risk_default_forms" f
      WHERE NOT EXISTS (SELECT FROM "risk_assessment_forms" x WHERE x."tenant_id" = t."id" AND x."code" = f.code))
  )
FROM "tenants" t
WHERE EXISTS (
    SELECT FROM "risk_default_forms" f
    WHERE NOT EXISTS (SELECT FROM "risk_assessment_forms" x WHERE x."tenant_id" = t."id" AND x."code" = f.code)
  );--> statement-breakpoint
INSERT INTO "risk_assessment_forms" ("tenant_id", "code", "kind", "name", "description", "hazards")
SELECT t."id", f.code, f.kind::"risk_assessment_kind", f.name, f.description, f.hazards
FROM "tenants" t
CROSS JOIN "risk_default_forms" f
ON CONFLICT ("tenant_id", "code") DO NOTHING;--> statement-breakpoint
-- Gone now, so that the section may be run again in the same transaction.
DROP TABLE "risk_default_forms";
