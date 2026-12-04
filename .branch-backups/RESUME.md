# Where to resume (written 3 December 2026, late evening, Beirut)

## Current goal: deploy for the owner's own fintech company (PCI DSS)
See docs/deployments/pci-company.md (decisions, Azure layout, PCI gaps) and
docs/deployments/pci-company-setup.md (setting up their client).

Done tonight (all merged; migrations to 0127):
- Industry profiles: `tenants.industry_profile` (healthcare | infosec), infosec
  wording on screens, emails, PDFs, reports, exports; PCI starter content
  (apps/api/src/identity/infosec-content.ts); profile changes only before
  incidents and replace defaults; Information security officer role.
- Card-number guard on every free-text write for infosec clients (services,
  after parsing); AI redaction masks card numbers.
- Production packaging (deploy/): images, compose with a separate PDF
  renderer, Caddy TLS, Docker secrets, encrypted backups, Azure Bicep with
  separate identities/vaults/subnets, 365-day logs, pgaudit.
- Third-party service provider register (API and screens, module `providers`).
- Fictional fintech demo (`pnpm db:seed`, client fintech-demo).
- Reviews: security 34 (all fixed); PCI research docs/specs/pci-dss-profile-research.md.

First jobs next session:
1. Waiting on the owner: Azure web apps vs VM; existing or new PostgreSQL;
   domain/DNS; mail service; off-site backup location and key holder.
2. Evidence attachments: branch `ziad/attachments` (164665f) — fix the
   missing `Logger` import in src/main.ts first; spec docs/specs/attachments.md.
3. Security review of the provider register; language review of infosec
   wording and the provider screens (Arabic/French of the starter content).
4. Remaining PCI gaps: incident notifications log, compliance calendar with
   independent sign-off, in-scope system/key inventory, PCI requirement tags
   and per-requirement evidence view; a button to load starter policies,
   risks and courses.
5. Azure: `az bicep build` + `what-if`, first deployment checks listed in
   deploy/azure README (storage key reference, PDF sidecar identity, pgaudit
   role setting, client-address port).
6. Unverified: demo seed with Asia/Beirut time zone from empty; Settings
   panel without "Coming later"; the provider owner picker (for=provider) in a browser.

---

# Earlier notes (3 December 2026, evening)

Everything is merged into `claude/wonderful-mendel-bb1urc`. Migrations run to
0125; tests use `<db>_test`. No pending SQL. `pnpm test` runs the main suite
and then the timing-sensitive files on their own (`apps/api/test/timing-files.ts`).
Lint, typecheck and the web build pass at 59f9503; see the last "Verified"
commit for the final full API runs.

## Done on 3 December
- The owner's three saved items, all reviewed and fixed:
  - **Pop-up people picker** for large hospitals (department, role, job role,
    name or employee-number search, paging, several at once) on every screen
    that picks people: investigations, actions, committees, training, risks,
    documents, approval routes, triage assignee. `GET /people` with purposes
    (contracts/people-picker-contract.md); rate-limited; employee numbers only
    matched in full by callers who already see them; names sorted in the
    reader's language; Arabic search normalised.
  - **Link to an investigation** from the incident page (and remove).
  - **Duplicate reports** (docs/specs/incident-duplicates.md, contract
    incident-duplicates-contract.md): mark/undo, severity rule, triage over
    both, reporter and anonymous views, kept incident's own trail, counts,
    no investigations on a duplicate, closure notices to duplicate reporters.
- Committee minute items name the records discussed; "Discussed at" panel.
- Regulator-reporting section in the pilot guide; guide and supplements
  updated for every new screen.
- Outside surveyors can never be assignees or owners.
- Reviews: language 20, security 32 and 33, quality 9 — all fixed.
- Timing-sensitive tests run separately; flaky tests explained and fixed.
- Gallery and presentation (57 slides) updated.

## First jobs next session
1. Language review of the last wording (duplicates, minute records, picker,
   surveyor refusal, timeline entries on the kept incident).
2. Screens not tried in a browser: three duplicate refusals that need two
   triagers with different reach; the policy approval step in ar/fr (Omar
   was checking at close); joining to a closed incident; the risk assessment pickers and the import batch owner picker (switched to the pop-up, typecheck only).
3. The risk/policy screens still load `/risks/people` and `/policies/people`
   once for names; drop when names come another way.
4. Deferred, by decision: training policy→retraining decision step and
   awareness campaigns, FMEA, file attachments, AI extras (incl. AI hints
   in duplicate candidates), branding, SSO, mobile app, admin 2FA, forgot
   password, safety alerts and good catch (Phase 1, after the pilot starts).

## Waiting on the owner
- Written acceptance from both pilots of what is not in the pilot (guide
  section 13): regulator reporting, patient identifiers, NCC MERP.
- Safety alerts and "good catch" after the pilot starts: confirm.
- CBAHI pilot: keep the 45-day sentinel default or use CBAHI's own.
- Approval for the portal's written-request screen (blocked by a safety check).
- Sidebar placement: Committees under Reports, Actions under Incidents.
- Mail service, AI keys, plan prices, the lawyer's review.
