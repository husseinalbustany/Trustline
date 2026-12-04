# Where to resume (written 4 December 2026, 21:10 Beirut)

## Current goal: Trustline for the owner's own fintech company (PCI DSS)
Docs: docs/deployments/pci-company.md, pci-company-setup.md (officer's guide,
first-month checklist, what stays outside Trustline), card-data-purge.md
(operator runbook, DRAFT, never rehearsed), deploy/azure/README.md.

Done on 4 December (all merged; migrations to 0137):
- All six PCI gaps built with screens: evidence attachments (0132, incl. on
  control-check occurrences 0135; signature covers the files kept), external
  notifications log (final in DB, 0133), provider register, compliance
  calendar (reviewer must hold compliance.manage for the whole organization;
  signature binds to the result and files seen; email reminders and a 7-day
  review-overdue escalation, 0136; remediation note + action required before
  signing a not-done result, 0137 — API only, screen in progress), in-scope
  systems and keys inventory (secret material refused, expiry emails link to
  the item), PCI DSS evidence view (per-module visibility; major incidents
  and notice logs under 12.10.1).
- Starter content: 15 suggested checks; existing catalogue courses shown as
  "Already in your catalogue". Acquirer notice default 4 hours.
- Azure Bicep compiles and lints clean (Bicep 0.49.2); migrations 0000-0134
  run from an empty database as the production image would.
- Reviews: security 36, 37, 38; language 22; quality 10 (PCI) — all decided;
  see .branch-backups/reviews/.

First jobs next session:
1. Done at close: the check page's remediation step (maya/remediation,
   merged). Not tried in a browser: the sign-time 403 message and the
   "files changed" refusal.
2. Quality 10 "must" still open: none in code; the purge
   runbook needs the redaction register (proposal 1) before audit entries can
   ever be masked, then a security review and a rehearsal.
3. Quality 10 "should": evidence view export (CSV/PDF); plan-test checklist
   (12.10.2/12.10.6); off-cycle "add an occurrence now"; provider matrix at
   sub-requirement level and an agreement file on the provider; inventory in
   the evidence view with "last confirmed current"; scheduled re-acknowledgement
   of an unchanged policy (12.6.3).
4. Follow-ups: actions tracker reads compliance tables directly for the
   control_check source (move behind a service); action source link for an
   occurrence; reporter attaching a file to their own report (later);
   language review of tonight's last wording (evidence incidents, remediation,
   compact file panel, reminders).
5. Saved by the owner (4 Dec, for later): two-factor login for
   administrators (and anyone holding compliance.manage or audit.view):
   authenticator-app codes (TOTP) with recovery codes, required at sign-in,
   reset only by another administrator, audited. About a day of team time.
6. Proposed (4 Dec), not yet approved: automatic evidence collectors.
   The company is mainly on Azure with one application on Google Cloud, so:
   Trustline stays hosted on Azure; connectors in order: Microsoft Entra ID,
   Azure subscription (Defender for Cloud), code host (Azure DevOps:
   pull request approvals, branch policies, secret scanning), Google Cloud for the one project (read-only service
   account: Security Reviewer, Cloud Asset Viewer, Findings Viewer), laptops
   (Intune: encryption, antivirus, updates, compliance policies), HR list, scan report import. Common part about 2
   days, then about 1 day per connector. Confirmed by the owner: Azure DevOps
   and Intune. Still to learn: HR system, scanning vendor. Saved for later.
7. Waiting on the owner: Azure web apps vs VM; existing or new PostgreSQL;
   domain/DNS; mail service; off-site backup location and key holder;
   Mastercard deadline with the acquirer. Then: az deployment what-if and the
   first deployment (README "Only checkable with the Azure account").

---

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
