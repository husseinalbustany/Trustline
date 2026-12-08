# Where to resume (written 8 December 2026, 21:35 Beirut)

## State
Branch claude/wonderful-mendel-bb1urc, migrations to 0154. Demo server live at
https://trustline.clinova.me (Hostinger VPS; docs/deployments/demo-server.md),
last released on 6 December: NONE of the 8 December work is on it yet. The
cloud workspace cannot open SSH; releases go from the owner's PC.

## 6 December (owner's local session; not in earlier notes)
Demo server set up; mail settings per client (0145, 0146, 0149), sent-email
log (0147, 0148), demonstration clients (0150), control checks recorded later
(0151, 0152), sign-in link emailed to the person, a designed look for every
email. Reviewed only on 8 December (security 45, language 25).

## 8 December session (all merged; at close: lint, typecheck, web build, 2,022 main and 158 timing tests pass)
- Calendar: the day opens only when chosen (drawer below 1728 px, column
  beside the grid from 1728 px: the 1728 change was NOT viewed in a browser);
  committee meetings have an optional time (0153), on the meeting pages,
  minutes PDF, export and calendar; language review 25 applied.
- Fintech demonstration seed: 38 evidence files, steering group with signed
  minutes, a session, risk reviews, dates across all 12 calendar kinds; the
  PCI evidence view shows 12 of 12 requirements. `pnpm db:seed` works with
  two-factor enforced (it writes a TWO_FACTOR_KEY to the local .env when none
  is set, never in production).
- Redaction register (security 43): S4 cut-off per retired key
  (`AUDIT_REDACTION_RETIRED_KEY_IDS=<id>@<moment>`; production refuses to start
  on a retired id without one), C1, the chain file and
  scripts/verify-audit-chain.mjs apply the register, vault upgrade script,
  Activity Log and Key Vault AuditEvent export in Bicep (NOT compiled: no az
  here), Compose runner (not run). Runbook 5.3 still NOT FOR PRODUCTION.
- Security review 45 (6 December work): M1 a mail connection with no login is
  refused in production; C1 ports, C2 ranges, C4 deleted client; S2 limit on
  emailed links (3 per person, 30 per client an hour, counted from the audit
  trail); M2 the demo's staff portal answers 404 from the internet unless the
  address is in PLATFORM_ALLOWED_IPS, with a tunnel site on 127.0.0.1:8081
  (Caddy file NOT validated: run `caddy validate` on the server first; nothing
  deployed); S1 partly: where the client's mail is sent the link is emailed,
  never returned (POST /users/:id/invite only).
- Security review 46 (two-factor as a whole): M1 renewal lock (0154), S2
  enrolment ends other sessions, S1 simple form (a change that newly requires
  two-factor ends the person's sessions), S3 reset link by email only, S5 30
  sign-ins per 10 minutes per address on each sign-in route, S6 boot check and
  no 500 on an unreadable secret, C2, C4, C7, C6 partly.
- Reviews saved: security-45, security-46, security-47 (of the fixes
  themselves), language-25, language-26 (applied). Decisions inside each.

## First jobs next session
0. Security 47 (review of 8 December's own fixes): M1 MERGED the same
   evening (a no-login connection is held at send time, refused on attach,
   and can be switched off in production; still open: deactivating with
   clients attached answers 409 connection_in_use, and "verify" still
   connects to such a row); S2 MERGED (per address per route: 30 refused
   requests and 300 of any kind per 10 minutes; a parallel burst is held by
   the 300, not the 30, as the code comment says); S1 MERGED (import rows
   carry source: 'import' and are left out; 10 an hour per acting
   administrator before the client's 30; the extended linkLimit wording in
   ar/fr is not language-reviewed); STILL OPEN: S3 a retired redaction key
   can still replace a row it signed before its cut-off (put the body hashes
   in the audit_entry_redacted entry and compare them); C1-C6. None of the
   three merged fixes has had its own security review.
1. Security 46 S8: two-factor for platform administrators, always required
   (with 45 M1/M2 this is the weakest sign-in). Then S7 (platform reset of a
   sole administrator, reason, both trails), S4 (four notices: enrolment,
   recovery code used, codes renewed, second-factor lock), S6 key rotation
   (previous-keys list, key id in the sealed format), S1 whole (per-session
   second_factor mark and the block), C1, C3, C5.
2. Security 45 deferred: the notice to settings.manage holders when the mail
   route changes (new notification kind: keep every kind in the constraint),
   S3 owner client on a mail connection, C3 RLS on mail_connections, C5, C6,
   C7; S1 rest (POST /users first link; the form's buttons need a "mail is
   sent" field); an existing no-login connection still sends in production
   (check at send time); the recorded-later count on the first page of the
   evidence file.
3. Demo server release from the owner's PC: validate the Caddy file, copy the
   site file and compose.yml to /opt/platform, recreate Caddy, check the portal
   answers 404 from outside and works on the tunnel (cookie on
   http://localhost:8081 untested); fix seed-demo.sh so evidence files reach
   the API's attachments volume and two-factor setup links go to
   SEED_TWO_FACTOR_FILE; then `--reset-fintech`. Ask the owner whether real
   people or real keys were put on the server.
4. Reviews not yet run on 8 December work: security on the meeting time
   (signed content, export), on the seed writing a key to .env, and on the
   fixes for 45 and 46 themselves; language on the new ar/fr wording
   (login_required, client_deleted, portHelp, linkLimit, emailHelp,
   two_factor_locked, two_factor_required_sessions_ended, tooMany, meeting
   time labels); quality review of A1-B3 and the calendar.
5. Small: the sign-in ceiling counts a whole hospital behind one address as
   one (30 per 10 minutes may be low at shift change); meeting-time change
   does not notify members; browser check of the calendar at 1728 px, the
   2FA code field on set-password; French "e-mails" word joiner in
   email/wording/fr.ts; « piste d'audit » in profiles/infosec/fr.json;
   redaction job on Azure lacks AUDIT_REDACTION_PUBLIC_KEYS (grant for
   redact-id); rows between a checkpoint and a compromised key's cut-off;
   purge-record retention figure (2555 days is a placeholder).
6. Owner items: Azure inputs; PIM and alerts in the owner's tenant; evidence
   connectors (saved).

## Previous resume note (5 December 2026, 19:15 Beirut)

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
- 8 December: the PCI seed content is built (see the top); still open on the server: portal closed to the internet (written, not deployed), off-site encrypted backups, seed-demo.sh attachment volume.
