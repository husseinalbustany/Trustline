-- Quality review 8, decision 7: each client keeps its own incident
-- categories (add, rename, reorder, switch off; never delete). Written by
-- hand, unnumbered; to be numbered and registered. Safe to repeat.
-- The table, its tenant_isolation policy and its grants (SELECT, INSERT,
-- UPDATE to trustline_app, no DELETE) exist since 0010 and 0011.

-- 1. A revision, so two people editing the list do not overwrite each other.
ALTER TABLE "incident_categories" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint

-- 2. A code is lowercase letters, digits and underscores, as the ten
-- defaults are: measures, packs, the AI and reports find a category by it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'incident_categories_code_shape') THEN
    ALTER TABLE "incident_categories" ADD CONSTRAINT "incident_categories_code_shape"
      CHECK ("code" ~ '^[a-z][a-z0-9_]{1,39}$');
  END IF;
END
$$;--> statement-breakpoint

-- 3. A category keeps its code and its client, whatever the code does.
CREATE OR REPLACE FUNCTION "incident_categories_keep_code"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."code" IS DISTINCT FROM OLD."code"
  THEN
    RAISE EXCEPTION 'an incident category keeps its code'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'incident_categories_code_kept',
            TABLE = 'incident_categories';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "incident_categories_code_kept"
BEFORE UPDATE ON "incident_categories"
FOR EACH ROW EXECUTE FUNCTION "incident_categories_keep_code"();--> statement-breakpoint

-- 4. Every existing client has the ten defaults (codes as in
-- incidents/categories.ts); one already there, perhaps renamed or switched
-- off, is left as the client made it. New clients get them on creation.
INSERT INTO "incident_categories" ("tenant_id", "code", "name", "position", "clinical")
SELECT t."id", d."code", d."name"::jsonb, d."position", d."clinical"
FROM "tenants" t
CROSS JOIN (VALUES
  ('medication', '{"en":"Medication","ar":"الأدوية","fr":"Médicaments"}', 1, true),
  ('fall', '{"en":"Fall","ar":"السقوط","fr":"Chute"}', 2, true),
  ('infection', '{"en":"Infection","ar":"العدوى","fr":"Infection"}', 3, true),
  ('equipment', '{"en":"Equipment and medical devices","ar":"الأجهزة والمعدات الطبية","fr":"Équipements et dispositifs médicaux"}', 4, true),
  ('identification', '{"en":"Patient identification","ar":"تحديد هوية المريض","fr":"Identification du patient"}', 5, true),
  ('clinical_care', '{"en":"Clinical care","ar":"الرعاية السريرية","fr":"Soins et prise en charge clinique"}', 6, true),
  ('laboratory', '{"en":"Laboratory","ar":"المختبر","fr":"Laboratoire"}', 7, true),
  ('facility', '{"en":"Facility and environment","ar":"المرافق والبيئة","fr":"Locaux et environnement"}', 8, false),
  ('security', '{"en":"Security","ar":"الأمن","fr":"Sécurité des personnes et des biens"}', 9, false),
  ('other', '{"en":"Other","ar":"أخرى","fr":"Autre"}', 10, false)
) AS d("code", "name", "position", "clinical")
ON CONFLICT ("tenant_id", "code") DO NOTHING;
