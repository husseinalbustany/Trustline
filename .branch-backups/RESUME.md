# Where to resume (written 5 December 2026, 19:15 Beirut)

## 5 December session (A1-A5, B1-B3): all merged; migrations to 0144
- A1 two-factor sign-in (0143, 0144): TOTP + 10 recovery codes; required for
  users.manage, roles.manage, settings.manage, compliance.manage, audit.view;
  enrolment at sign-in and in My preferences; reset only by another admin with
  a reason, and the person is told (in-app + compulsory email). Secrets
  AES-256-GCM under TWO_FACTOR_KEY (Key Vault wired). TWO_FACTOR_ENFORCEMENT=off
  only outside production. Seeds enrol demo admins for real (print otpauth URIs).
- A2 forgot password (0141): same 202 for everyone, work done after the reply
  (timing test in TIMING_FILES); 3 links/h per account, 30/h per hospital,
  20/h per network address; link 30 min, single use; "password changed"
  notice; no email reset for anyone who must use 2FA but hasn't enrolled;
  2FA accounts must give a code on the set-password page; no addresses in URLs.
- A3 language reviews 23 and 24 applied. A4 browser checks done (sign dialog
  files now read-only). A5 tracker uses ComplianceService.readsOccurrence;
  control-check actions link back to /compliance/checks/<id>.
- B1 audit redaction register (0138, 0139): signed rows under a dedicated
  redaction key (own Azure identity redact-id), each tied to a sealed
  audit_entry_redacted entry, fixed marker "[card data removed, INC-YYYY-NNNNN]",
  client notified, count on the audit status screen. Redaction keys at
  /audit/keys (redactionKeys). Runbook 5.3 says NOT FOR PRODUCTION YET.
- B2 PCI evidence export CSV/PDF (audited). B3 re-acknowledge every N months
  (0140, 0142): rounds table, close function is the only gate (due check,
  one statement, round columns protected by a trigger).
- Reviews: security 39-43, language 23-24 (all decided, in reviews/).

Also built at the owner's request (late 5 Dec): one Calendar page (/calendar)
with all 12 dated kinds through each module's own read rule (security 44
applied), month/week/list, summary cards, kind filters, day panel, keyboard,
print, and a 'Next 14 days' dashboard card. Open: at 1280 px with the day panel
open, the month chips are very narrow (consider hiding the panel until a day
is clicked, or a wider breakpoint); language and quality review of the
calendar; committee meetings have no time field; `pnpm db:seed` still needs
TWO_FACTOR_ENFORCEMENT=off per Maya (check Hadi's seed-sign-in).

First jobs next session:
1. Redaction before production (security 43): S2 upgrade script for existing
   vaults; S3 export Activity Log + Key Vault AuditEvent for the purge
   retention period; S4 cut-off per retired key; PIM/just-in-time for
   redact-id and RG Contributor with alerts; C1 daily-window count; Compose
   runner for the job. Then a rehearsal of card-data-purge.md.
2. Browser check still missing: the 2FA code field on the set-password page
   (built and API-tested, not seen on screen); fresh screenshots of the PCI
   export and re-acknowledgement screens if not taken at close.
3. Security review of the 2FA screens + reset notice as a whole (A1 was
   reviewed through security 40 only); quality review of A1-B3.
4. Backlog: SECURITY DEFINER functions owned by a non-superuser (security 42
   C1); chain file/hand check apply the register; quality-10 "should" items
   (plan-test checklist, off-cycle checks, provider matrix, inventory in the
   evidence view); presentation update.
5. Owner items unchanged: automatic evidence connectors (saved); Azure
   deployment inputs; demo server (InterServer 4 Slices recommended, waiting
   for order + DNS + SSH key).

## Previous resume note (4 December 2026, 21:10 Beirut)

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

## Demo server (6 December 2026)
- Hostinger KVM 2 (2 vCPU, 8 GB, 100 GB), 12 months, Ubuntu 26.04 LTS plain, Europe location, no panel, no Docker Manager, no Monarx.
- Owner's SSH public key (public, safe to store): `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIed47y+prMZzLKWWcS8sYqEP5SvsaI5ZuIwfl0cZZDl trustline-demo`
  The private key is `%USERPROFILE%\.ssh\trustline` on the owner's PC; connect with `ssh -i ~/.ssh/trustline root@<ip>`.
- The cloud workspace cannot open SSH (port 22 blocked). Set up through the owner's PC (Remote Control) or a script pasted into Hostinger's browser terminal.
- Plan: Docker, PostgreSQL 16 in a container (not exposed), Caddy with TLS per subdomain, ufw, key-only SSH, unattended upgrades, nightly pg_dump kept 7 days. Made-up data only.
- DONE 6 December (set up from the owner's PC): https://trustline.clinova.me,
  VPS 189.105.53.53, SSH as `deploy` (key only; root and passwords refused).
  Everything is in docs/deployments/demo-server.md, scripts in deploy/demo-server/.
  Security review of the setup applied (restore as owner, role claims refused,
  API without internet, xrdp on loopback); left open there under "What is left".
- Open: PCI features in the fintech demo seed (it makes no compliance checks,
  providers, inventory, attachments, notices or requirement references; the
  company's PCI evidence was mapped to invented records to add, nothing real
  goes on the server); migrate.ts sends the API roles' passwords in plain text
  to the statement-logged owner session (fix: SCRAM verifier); portal open to
  the internet; off-site encrypted backups; mail.
