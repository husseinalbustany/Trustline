# Industry profiles, stage 1: API contract (Hadi, 3 Dec)

Spec: `docs/specs/industry-profiles.md` (decided). Branch `industry-profiles`.
Migration: `apps/api/drizzle/pending/industry_profiles.sql` (hand-written,
safe to repeat, to be numbered and registered).

## The profile

- `tenants.industry_profile`: `healthcare` (every existing client, and the
  default) or `infosec` ("Information security (PCI DSS)").
- **In the session:** `GET /auth/me` → `tenant.industryProfile`, beside
  `tenant.accreditationStandard`, which may now be `null`.
- **All profile values in one place:** `apps/api/src/identity/industry-profiles.ts`,
  `PROFILES[profile]`:

| Value | healthcare | infosec |
|---|---|---|
| `signOffLevels` (second signature, besides sentinel / major incident) | `death` | `death` (= Critical) |
| `seriousLevels` (dashboard, packs, always-emailed alerts) | `severe`, `death` | `severe`, `death` (= High, Critical) |
| `investigationDays` (sentinel / major incident RCA) | default 45, cap 45 | default 30, cap 90 |
| `medicalOption` | yes | no (forced off, hidden) |
| `roleNames` | — | `quality_officer` → "Information security officer" (en/ar/fr) |
| `cardNumberGuard` | no | yes |
| `defaults.incidentCategories` | today's ten | placeholder: facility, security, other |
| `defaults.fishbone` | today's seven | placeholder: without `person_served` |

  - Severity is one internal scale (decision 2), so both profiles' levels
    are the same internal values. Only the labels differ, and those are web
    and API wording.
  - `isSerious(incident, profile?)` and `callsForSignOff(incident, profile?)`
    in `incidents/status.ts` read these values. `SERIOUS_HARM` stays as the
    healthcare value, for the SQL queries.
  - The database trigger of migration 0030 holds the same rule on the same
    internal values.

### For Omar: the default content (wired, 3 Dec)

`PROFILES[profile].defaults` in `apps/api/src/identity/industry-profiles.ts`
holds, for infosec, the content in `identity/infosec-content.ts`:

| Slot | Infosec source | Read by |
|---|---|---|
| `incidentCategories` | `INFOSEC_INCIDENT_CATEGORIES` | `ensureIncidentCategories` |
| `fishbone` | today's seven without `person_served` (no research list yet) | `addStartingCategories`, when an investigation is opened |
| `risk.likelihood` | `INFOSEC_LIKELIHOOD` | `ensureRiskDefaults` |
| `risk.impact` | `INFOSEC_IMPACT` | `ensureRiskDefaults` |
| `risk.domains` | `INFOSEC_IMPACT_DOMAINS` | `ensureRiskDefaults` |
| `risk.categories` | `INFOSEC_RISK_CATEGORIES` | `ensureRiskDefaults` |
| `responseRules` | `INFOSEC_RESPONSE_RULES` | `ensureResponseRules` |

- **Critical's closing days:** `closeWithinDays: null` is provisioned as
  **30 days**, which the client can change in Settings. The `closeNote` has
  no column, so it stays in `infosec-content.ts` for the web to show as
  help beside Critical's row.
- **Starter content:** starter risks, documents and courses are not
  created at provisioning: offered later.
- **Unchanged:** committees, routes and assessment forms still use the
  shared defaults.

### Creating an infosec client (once on main)

```
POST /api/v1/platform/tenants   (portal session cookie)
{
  "slug": "acme-pay",
  "name": { "en": "Acme Pay" },
  "locales": ["en", "ar"],
  "defaultLocale": "en",
  "signInMethod": "password",
  "dataRegion": null,
  "industryProfile": "infosec",
  "accreditationStandard": "PCI_DSS_4",
  "timeZone": "Asia/Beirut"
}
```

Then:
- `POST /api/v1/platform/tenants/:id/administrators` with
  `{ "name": { "en": "…" }, "email": "…" }`;
- open the link it returns.

The client starts with the infosec roles, categories, risk matrix content
and response times. In tests:
`bench.createHospital('x', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' })`.

## Platform (admin portal)

- **`POST /platform/tenants`:**
  - `industryProfile`: optional, default `healthcare`.
  - `accreditationStandard`: optional and nullable; one of `JCI`, `CBAHI`,
    `PCI_DSS_4`, `ISO_27001`.
  - Anything else: 400.
- **`PATCH /platform/tenants/:id`:** `industryProfile` may change only while
  the client has **no incident**; otherwise 409 `profile_locked`. On a
  change, once it is committed:
  - the built-in roles are renamed for the new profile;
  - the new profile's starting incident categories and response times are
    added where missing. Nothing is removed.

  Audited as before (`client_updated`, `client_settings_changed`, with from
  and to).
- **Client view:** `GET /platform/tenants` and `/:id` include
  `industryProfile`.

## RCA deadline (decision 3)

- Without settings of its own, a client's `sentinelDays` is its profile's
  default: 45 for healthcare, 30 for infosec.
- **`PATCH /investigations/settings`:** `sentinelDays` from 1 to 90 by
  shape. Above the profile's cap gives 400
  `{ code: 'sentinel_days_above_cap', cap }`: 45 for healthcare (as
  before), 90 for infosec.
- The database check is now 1 to 90.

## Medical option (decision 7)

For an infosec client:
- **Off:** `readClientAi` gives `medicalOptionAllowed: false` whatever is
  stored, so the option is off everywhere.
- **Hidden:**
  - no `medicalOptionAllowed` key in `GET /platform/tenants/:id/ai` and
    the client's AI settings;
  - no `medicalOption` key in the insights settings.
- **Refused:** `PATCH /platform/tenants/:id/ai` with
  `medicalOptionAllowed: true` gives 400 `not_for_profile`.

## Card numbers (decision 10)

- **What is refused:** for an infosec client, any `POST`, `PUT` or `PATCH`
  to `/incidents…` or `/actions…` (signed in), or to
  `/public/reporting/:slug` and `/public/follow-up/:slug/comments`, whose
  body holds, in any text field however nested, a full card number: a run
  of 13 to 19 digits (single spaces or dashes allowed), Luhn-valid, not all
  one digit.
- **The answer:** 400 `{ code: 'card_number_detected' }`. Nothing else: no
  field, no value, no message. The number is never logged or stored.
- **Where:** a global interceptor
  (`security/card-number-guard.interceptor.ts`). It runs before the route,
  so it covers every incident, comment and action text, now and later.
- **Healthcare clients:** unchanged.
- **AI redaction** (`ai/redaction.ts`, for every profile): such a number
  is replaced by a `[CARD_n]` placeholder before any model sees it.
- **Web:**
  - add the warning "Never enter card numbers or other cardholder data" on
    report and comment forms for infosec;
  - add wording for `card_number_detected`, for example "This looks like a
    card number. Remove it: card numbers must never be entered in
    Trustline."

## Tests

- `test/industry-profiles.e2e-spec.ts`:
  - the profile in the session, the optional standard, refusals;
  - the role name and the categories by profile;
  - the profile lock;
  - RCA days default and cap per profile;
  - the medical option hidden and refused;
  - the card-number guard: spaces, dashes, none; non-Luhn allowed;
    comments; the public report; healthcare unchanged.
- `src/security/card-numbers.spec.ts`: Luhn, edge cases, speed, the AI
  placeholder.
- Healthcare behaviour: the existing incident, investigation, platform,
  export, AI and tenant-isolation suites.

## Not in this stage

- Labels and help texts (wording overrides, decision 9): Karim's
  `src/i18n/profiles.ts`; the session carries `industryProfile` for it.
- Infosec default content (stage 2, Omar).
- The demo seed.
