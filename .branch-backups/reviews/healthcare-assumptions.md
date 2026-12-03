# Survey: healthcare assumptions in Trustline (3 Dec 2026)

## Healthcare assumptions in Trustline (apps/api, apps/web), and what an industry profile would take

**Overall.** The product is less hospital-bound than CLAUDE.md and README suggest. The screens say "organization" and "the person served", not "hospital" or "patient". The AI prompts say "organization". The risk, policy and training defaults are written for any sector. The healthcare model sits in five places: the incident harm scale, the sentinel-event logic, the medical-decision AI gate, the accreditation enum, and the seed data. There is no tenant-level `industry` or `profile` field today. The closest thing is `identity.sector` in the AI drafting profile (`apps/api/src/drafting/profile-input.ts`, `SECTORS`: healthcare, manufacturing, logistics, ..., other; there is no finance option). The client edits it, and only the drafting feature reads it.

### 1. Harm scale none/mild/moderate/severe/death — **L**
- **Hard-coded as a Postgres enum:** `incident_harm_level` (`apps/api/src/database/schema.ts` ~l.669) is used by `incidents.harmLevel` and by `incident_response_rules.harmLevel`. It is also listed literally in several other places:
  - `incidents/response-rules.ts` (`HARM_LEVELS`; default triage/close times 72h/30d, and 24h/45d for severe and death)
  - `insights/prompts.ts` l.16 and l.83 (the AI returns one of the five levels)
  - `reports/breakdowns.ts`, `reports/input.ts`, `reports/wording/*`
  - `audit/actions.ts` l.147
  - `risks/register.service.ts` l.111 (`IMPACT_OF_HARM`, harm to risk impact)
  - `web/src/lib/incidents.ts` l.6 and `web/src/components/reports/incident-breakdowns.tsx` l.20
- **The rules hang off "severe" and "death":** `incidents/status.ts` has `SERIOUS_HARM`, `isSerious`, the second-signature rule (`isSentinel || harmLevel==='death'`), and `ruleLevelOf` (a sentinel event uses the death row). These rules also drive the dashboard "serious" count, the alerts that are always emailed (`email/kinds.ts`) and report packs (`reports/packs/content.ts` l.134, which has `('severe','death')` in SQL).
- **Wording:** `incidents.harm.*` and `incidents.harmHelp.*` in the dictionaries. The help texts are clinical ("needed further treatment or a longer stay", "life-saving treatment"). The PDFs carry it too (`incidents/record-pdf.ts`, `investigations/report-pdf.ts`).
- **Public form:** it collapses harm to three answers ("Nobody was hurt / Someone was hurt / Someone was seriously hurt or died"). See `publicReport.harm` and `components/incidents/report-fields.tsx`.
- **Per client today:** only the response times per level (Settings, deadlines). The level names cannot be changed.
- **Cheapest route:** keep the five enum values as internal severity ranks and make the labels, help texts and public-form wording come from the profile (PCI/infosec: none/low/medium/high/critical). This is **M**. Making the scale truly client-defined is **L**.

### 2. Sentinel events and the 45-day RCA rule — **M**
- **Data:** `incidents.isSentinel`, `sentinelFlagged`, `sentinelReleased*` and a database trigger (schema l.788-804). Notification kind `sentinel_flagged`, and audit kinds `sentinel_without_investigation` and `sentinel_untracked_past_deadline`.
- **Closure:**
  - `incidents/closure-guards.ts`: a sentinel event cannot close without an approved investigation.
  - The `awaiting_sign_off` status and the `incidents.sign_off` permission.
- **Investigation deadline:**
  - `investigations/investigations.service.ts` l.35: `DEFAULT_INVESTIGATION_SETTINGS {sentinelDays:45, otherDays:60, untrackedAlertDays:7}`. Each client can change these.
  - The cap is hard-coded: `investigations/input.ts` l.60 has `max(45)` (Joint Commission).
  - Checks and alerts: `investigations/investigation-check.service.ts`.
  - Report measure `investigations.sentinel_on_time` (`reports/measures.ts`, `reports/investigation-measures.ts`).
  - Report packs: `investigations/pack-section.ts`.
- **Wording:** about 51 dictionary keys say "sentinel". Arabic uses «حدث جسيم». The term also appears in the email wording (`email/wording/*.ts`, about 15 hits in en) and in PDFs.
- **Per client today:** the day count, up to 45.
- **Profile route:** rename to "major / reportable incident" (for PCI, e.g. a suspected cardholder-data compromise) through wording keys, and make the 45-day cap a profile value. The mechanism itself (flag, RCA required, second signature) is useful for infosec unchanged.

### 3. Death/serious rule for second-signature closure — **S–M**
- Lives in `incidents/status.ts` (l.39-53, 69-80, 398-402) and its matching SQL in `incidents/incidents.service.ts` (`isSerious` l.211).
- It also blocks "Do not take forward" (`serious_cannot_be_rejected`).
- Make the trigger severities a profile setting, e.g. `signOffLevels: ['death']`, which becomes `['critical']` for PCI.

### 4. Medical-decision AI gate ("medical option") — **M**
- **Schema:**
  - `incident_categories.clinical` (l.741)
  - `incidents.needsMedicalDecision` (l.824)
  - `ai_settings.medicalOptionAllowed` (platform side, l.3597)
  - `ai_insight_settings.medicalOption*` (l.5995)
  - `ai_agreements.kind='medical_option'` (l.6035)
  - Permission `ai.medical_agreement` (`identity/permissions.ts` l.49)
  - Plan extra `clinicalAiSuggestions` (`subscriptions/modules.ts` l.115)
- **Prompts:**
  - `assistant/prompts.ts` l.62-63, 195-218: incidents needing a medical decision get facts only.
  - `insights/prompts.ts` l.74: "no legal, clinical or engineering advice".
  - `ai/redaction.ts`: patient, MRN, nurse and doctor patterns. These are harmless to keep for other sectors.
- **Web:** `components/ai/feature-settings.tsx`, `ai/insights-panel.tsx`, `platform/client-ai.tsx`, `admin/incident-categories.tsx`. About 23 dictionary keys say "medical" and 7 say "clinical".
- **Per client today:** the platform allows it per client, and the client switches it on and marks categories.
- **For infosec:** hide the option, or generalise it to "needs a specialist decision". There is no ICD coding and no clinical-notes field anywhere; grep finds none.

### 5. Default incident categories — **S**
- `apps/api/src/incidents/categories.ts`: medication, fall, infection, equipment/medical devices, patient identification, clinical care, laboratory (all `clinical:true`), then facility, security, other.
- Seeded into each new client in `identity/provisioning.service.ts` l.199. The client can add, rename, reorder and switch off categories (`categories.controller.ts`).
- Needs a per-profile set, e.g. phishing, malware, unauthorised access, data leak/CHD exposure, lost device, change failure, vendor incident, physical security, other.

### 6. Default roles and permissions — **S**
- `identity/permissions.ts` defines six built-in roles: Administrator, Quality officer, Department manager, Approving authority (the comment says "a medical director, a chief executive, a plant manager"), Reporter, External reviewer.
- The names are neutral apart from "Quality officer". Clients can rename and add roles.
- Quality officer is a hard dependency by code:
  - `investigations/defaults.ts` (the report route uses `quality_officer`)
  - `policies/defaults.ts` and `risks/defaults.ts` routes
  - `quality_officer` is used as the hook for `policies.import`
- For PCI, the profile would rename it, e.g. "Information security officer / CISO". Keep the code and swap the name.

### 7. Accreditation standard JCI/CBAHI — **S**
- Postgres enum `accreditation_standard ('JCI','CBAHI')`, NOT NULL on `tenants` (schema l.82, l.117).
- Platform input: `platform/platform-tenants.controller.ts` l.48 (`z.enum`). Web: `components/platform/client-form.tsx` l.307-311 (hard-coded options) and `lib/platform-api.ts` l.10.
- It is sent in the session (`identity/auth.service.ts` l.591) and written into exports (`exports/archive.ts`, `trustline-records.ts`).
- **It drives no logic.** It is a natural place to put `industry_profile` (healthcare | infosec_pci) and to make the standard nullable or extend it (ISO 27001, PCI DSS 4.0).

### 8. Risk matrix and risk categories — **S (already mostly neutral)**
- `risks/defaults.ts` holds the 5×5 matrix, four bands and five impact domains:
  - The "Safety of people" domain matches the harm levels: "first aid", "professional treatment", "Death".
  - The Compliance domain mentions accreditation.
  - Nine categories: people_safety, staff_safety, operations, compliance, finance, reputation, information, facilities, strategy.
  - Two committees: Risk committee, Governing body.
  - Twelve area hazards, including "infection and biological agents".
  - Assessment forms: area assessment and HIRA.
- All of it is copied into each client by `ensureRiskDefaults` (provisioning l.345-460) and is editable afterwards.
- PCI would want a confidentiality/data-breach impact domain and infosec categories, i.e. a per-profile set of defaults.

### 9. Investigations — **S**
- The fishbone starting categories `investigations/categories.ts`: people, tasks, equipment, environment, organization, communication, person_served. Only "person_served" is healthcare-flavoured; for infosec it could become "systems/data" or "third party".

### 10. Training, committees, policies — **generic**
- Training: `training/catalogue.service.ts` `DEFAULT_TRAINING_SETTINGS` (due 30 days, renew 60, escalate 14, target 90%). Courses are not seeded. The only healthcare wording is the job-role example "nurse or cleaner".
- Committees: no healthcare defaults. The only committee defaults are the two risk committees above.
- Policies: `policies/defaults.ts` holds generic types and categories (GOV, QUA, SAF, OPS, HR, INF) and generic routes. Review cycle `DEFAULT_MAX_REVIEW_MONTHS=36` (the comment cites JCI/CBAHI).

### 11. Report measures — **S**
- `reports/measures.ts` has 11 measures; only `investigations.sentinel_on_time` and the harm breakdown are healthcare-specific.
- Packs (`reports/packs/content.ts`, `packs/wording.ts` ~22 hits) list "serious and sentinel events" by harm level. PCI would want measures such as time to contain and mean time to detect.

### 12. Wording (web dictionaries) — **M**
- `apps/web/src/i18n/dictionaries/en.json` has about 6,588 leaf keys, and about 140 of them touch the healthcare model (ar.json and fr.json have matching keys).
- Approximate counts by term: harm 52, sentinel 51, medical 23, death 11, clinical 7, surveyor 4, patient 2, ward 2, nurse 2, hospital 3 (all example or help text), medication 0, doctor 0.
- By area: incidents 31, investigations 19, insights 13, aiSettings 12, admin 11, reports 10, notifications 8, packs 8, audit 7, platform 5, dashboard 4, publicReport 3.
- **Mechanism needed:** profile-specific overrides for a small key set, e.g. an `overrides/infosec.json` merged over the base. There is no such mechanism today, and every language file must have the same keys.
- API-side wording files carry their own copies: `email/wording` (15 hits in en), `audit/wording` (22), `reports/packs/wording.ts` (22), `incidents/record-pdf.ts` (15), `investigations/report-pdf.ts` (21). The document PDF, training certificate, minutes and risk exports have 0.

### 13. Seed and demo data — **M (content work)**
- `database/seed.ts`:
  - Four fictional hospitals: demo-jci, demo-cbahi, demo-fr, showcase "Cedar Grove Demonstration Hospital".
  - `hospitalStructure()` builds QM, Nursing (ICU, Medical ward), ER and Pharmacy units.
- `database/seed-showcase.ts` (about 40 clinical hits): anticoagulant dose stories, falls, nurses, pharmacist, "Patient safety officer".
- `database/seed-documents.ts` is generic and already includes an "Information security" document.
- A fintech/PCI demo tenant would need a new structure and stories.

### Already generic, reusable as is for infosec/PCI
- **Documents:** policies, procedures and work instructions with numbering, versions, approval routes with password signatures, publication, acknowledgement campaigns, periodic review, import, PDF with QR.
- **Corrective actions (CAPA)** with effectiveness checks.
- **Risk register** engine: matrix, bands, appetite and tolerance, acceptance and closure routes, escalation.
- **Training:** courses, quizzes, sessions, requirements by unit and job role, certificates, compliance.
- **Committees and minutes.**
- **Audit trail:** hash chain, seal emails, downloadable verification script, `audit.view`.
- **External reviewer:** time-limited, read-only, for an auditor (the wording says "surveyor").
- **Platform pieces:** organization tree, SSO, tenant isolation, data export, plans and modules, email digests.
- **Incident workflow mechanics:** triage, assignment, deadlines, duplicates, anonymous/public reporting with follow-up codes, second sign-off.
- **AI:** the drafting profile (already has sectors and standards; add "financial services"), and the assistant and insights prompts.

### Suggested order
1. Add `tenants.industry_profile` and make accreditation optional or extend it (S).
2. Profile-keyed default packs in provisioning: categories, risk domains and categories, fishbone, role names, investigation limits (S–M).
3. Severity labels and wording overrides, including the public form, PDFs and emails (M).
4. Profile-driven serious/sign-off levels and sentinel naming (M).
5. Hide or reword the medical option outside healthcare (S–M).
6. Infosec demo seed (M).

A truly client-defined harm scale is the only **L** item.
