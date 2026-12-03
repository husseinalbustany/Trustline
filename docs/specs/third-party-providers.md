# Third-party service providers (PCI DSS 12.8, 12.9)

Status: decided 3 December 2026 (decisions 1, 2 and 6 confirmed by the owner); API built on `karim/tpsp`. For the information security profile
(docs/specs/industry-profiles.md, docs/deployments/pci-company.md, gap 3).
Requirements from docs/specs/pci-dss-profile-research.md, 1.3.

## Why

PCI DSS 12.8 asks for a list of every third-party service provider (TPSP)
that handles account data or could affect its security, with:

- a written agreement acknowledging its responsibility (12.8.2);
- due diligence before it is engaged (12.8.3);
- its compliance checked at least every 12 months (12.8.4);
- which requirements it manages, which the client manages, and which are
  shared (12.8.5).

The most common reminder in a PCI programme is a provider's Attestation of
Compliance (AOC) about to expire. Today this lives in spreadsheets. Trustline
has the reminders, the audit trail and the export, but no record to attach
them to.

## Words used here

- **Provider:** a third-party service provider on the register.
- **AOC:** the provider's PCI DSS Attestation of Compliance. It has a date and
  is valid for 12 months.
- **Responsibility matrix:** for each PCI DSS requirement, who meets it: the
  provider, the client, both, or neither (not applicable).
- **Review:** the yearly check of a provider's compliance status (12.8.4).

## Decisions

1. **Module.** A new module, `providers` ("Third-party providers"). It stands
   on core and needs no other module. It is in the plans for infosec clients,
   and any client may have it. Its routes, checks and notifications are off
   without it, like every other module's.
2. **Permissions.**
   - `providers.view` reads the register. Given to Administrator, Quality
     officer (Information security officer in the infosec profile) and
     External reviewer.
   - `providers.manage` adds providers, changes them and records reviews.
     Given to Administrator and Quality officer.
   - Both are for the whole organization only: a provider serves the
     organization, not a unit.
   - A provider's owner may open that provider (read only) without
     `providers.view`, since its reminders reach them.
   - Existing clients' built-in roles get them by migration, audited.
   - Another client's provider is 404.
3. **A provider** (`providers`) has:
   - a reference (`TPP-2026-00001`);
   - a name and a description of the services it provides, both per
     language;
   - its **account-data relation**: `handles` (stores, processes or
     transmits account data) or `could_affect` (could affect its security);
   - a **status**: `onboarding` (due diligence under way), `active` or
     `ended`, with the date it ended and why;
   - an **owner**: an active staff member who looks after the relationship;
   - **due diligence**: the day it was completed and a note (12.8.3);
   - **written agreement**: whether the provider acknowledges its
     responsibility in writing, the day signed, and a reference to the
     contract (12.8.2). This is a reference only until evidence attachments
     are built (gap 1);
   - **compliance**: `aoc` (it has an AOC), `in_client_assessment` (covered
     by the client's own assessment) or `not_assessed`. With an AOC, its date
     and the day it expires (12 months later by default, editable);
   - **next review day**: 12 months after the last review, or after it was
     made active.
4. **The responsibility matrix** (12.8.5):
   - one line per PCI DSS principal requirement (1 to 12, as codes `1` to
     `12`), each `provider`, `client`, `shared` or `not_applicable`, with an
     optional note per language;
   - it is replaced whole and audited;
   - a requirement not listed is "not stated".
5. **Reviews** (12.8.4):
   - a review records its day, the outcome (`compliant`, `not_compliant`,
     `no_evidence`), the AOC's dates if a new one was seen, and a note;
   - it moves the next review day 12 months on;
   - reviews are never changed or deleted.
6. **Reminders**, to the owner and to those who hold `providers.manage`, each
   once per provider and date:

   | Kind | When | Channel |
   |---|---|---|
   | `provider_aoc_expiring` | 30 days before the AOC expires | `daily_digest`: listed in the morning digest |
   | `provider_aoc_expired` | The day it expires | `immediate`: an AOC lapsing is a finding at assessment |
   | `provider_review_due` | 30 days before the next review day | `daily_digest` |
   | `provider_review_overdue` | The day after the review day | `immediate` |

   Ended providers get none. The two "lapsed" emails go out while a
   subscription is suspended too: security work, like sentinel alerts.
   The module is in the Complete plan and in `everything`, the plan every
   client that existed before plans is on and which holds every module by
   definition: those clients have it as soon as it is merged (its screens
   show only once built).
7. **Audit:** every change is audited in the same transaction. This covers
   creation, each change (names of the fields changed, never their text),
   ending, the matrix, and each review.
8. **Export:** the register, its matrix and its reviews are in the full data
   export (`providers/…`).
9. **Not in scope here:**
   - the client's own customers as a TPSP (12.9.1, 12.9.2): policies and
     actions cover them for now;
   - file attachments (gap 1);
   - a due-diligence questionnaire;
   - linking a provider to a risk or an incident.

## API outline (`/api/v1/providers`, `@ForModule('providers')`)

| Route | Who | |
|---|---|---|
| `GET /providers?status=&q=&page=` | view | the register, with AOC and review standing (`aocExpiresIn`, `reviewOverdue`) |
| `GET /providers/:id` | view | one provider, with its matrix and reviews |
| `POST /providers` | manage | a new provider (`onboarding` or `active`) |
| `PATCH /providers/:id` | manage | fields, `revision` |
| `POST /providers/:id/end` | manage | `{ endedOn, reason, revision }` |
| `PUT /providers/:id/responsibilities` | manage | `{ lines: [{ requirement, responsibility, note? }], revision }` |
| `POST /providers/:id/reviews` | manage | `{ reviewedOn, outcome, aocDate?, aocExpiresOn?, note?, revision }` |

## Data outline

- `providers`, `provider_responsibilities` and `provider_reviews`, each with
  `tenant_id`, the tenant isolation policy and composite tenant keys.
- `provider_reminders` holds a claimed key per kind, provider and date.
- Reviews are insert-only for `trustline_app`.
