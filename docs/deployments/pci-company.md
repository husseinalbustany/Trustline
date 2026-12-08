# Own-company deployment (fintech, PCI DSS)

Decided by the owner on 3 December 2026:

- **Hosting:** the company's own cloud account (provider to be named), on
  infrastructure the company controls. Trustline holds no cardholder data.
- **Installation:** a separate installation with its own server and database,
  not shared with the hospital clients.
- **Languages:** English only.
- **Size:** under 100 staff; one small server is enough.

In progress:
- Production packaging (Docker images, compose file, TLS, backups, deployment
  guide).
- PCI DSS v4.0.1 mapping and a starting configuration
  (`docs/specs/pci-dss-profile-research.md`).
- A survey of what in the product assumes a hospital, to add an
  information-security profile per client.

## Azure layout (recommended 3 December, awaiting the owner's confirmation)

- Screens and API as two Linux web apps on one Azure App Service plan; only
  the screens are public; the API runs as exactly one always-on instance
  (in-process workers). Not Azure Static Web Apps: the web app renders on the
  server and forwards API calls with the session.
- Azure Database for PostgreSQL Flexible Server 16, private access, TLS,
  automated backups; a separate small server preferred over a shared one.
- Secrets in Key Vault; logs to Log Analytics.
- Alternative if a VM is required: a Linux VM running the same containers.

Open questions for the owner: confirm App Service vs a VM; existing shared
PostgreSQL or a new Flexible Server.

## PCI gaps to close (from docs/specs/pci-dss-profile-research.md)

Proposed order, estimates in team hours (run in parallel):

1. Evidence file attachments on records (incidents, actions, documents,
   reviews), stored in the company's own storage — about 4 h.
2. External notifications log on an incident (card brands, acquirer, bank
   customers, regulator) with deadlines from the moment of suspicion — about 2 h.
3. Third-party service provider register (12.8): services, who is responsible
   for which requirement, Attestation of Compliance expiry reminders, annual
   review — about 3 h.
4. Compliance calendar: recurring checks with an independent reviewer's
   sign-off (12.4.2 every 3 months, scope every 6 months, incident-response
   plan test every 12 months, targeted risk analyses) — about 4 h.
5. A light inventory of in-scope systems and of keys and certificates
   (12.5.1, 12.3.3) — about 3 h.
6. PCI requirement tags on records, and an evidence view per requirement for
   the assessor — about 3 h.

Not planned: 24/7 on-call paging (12.10.3) stays in the company's existing
paging tool; Trustline records who is on the response team.

## Status, 8 December 2026

- **Demonstration:** the fintech demonstration client now carries a full,
  invented PCI DSS programme: 21 checks with a year of history, 11 providers,
  the in-scope systems and keys inventory, 38 evidence files, a steering
  group with signed minutes, and the evidence view filled for all 12
  requirements. It is on the demo server only after the next release.
- **Calendar:** committee meetings can have a time; the month view keeps its
  width and the day opens on demand.
- **Sign-in:** two-factor hardened after a whole-flow review (security 46).
  Still to build before production: two-factor for Trustline's own staff
  portal, a reset path for a sole administrator, notices to the person, and
  key rotation.
- **Mail per client:** a connection without a login is refused in production
  (security 45). The notice to the client when its mail route changes is
  still to build.
- **Redaction register:** key cut-off, daily count, offline check and the
  Azure scripts are written. Section 5.3 of the purge runbook stays not for
  production until just-in-time access and alerts exist in the Azure tenant,
  the retention figure is set, the Azure parts are deployed once, and the
  runbook is rehearsed.

## Status, 5 December 2026

Added since 4 December, all reviewed (security 39-43, language 23-24):

- Two-factor sign-in (authenticator app and recovery codes) is required for
  administrators, compliance managers and audit readers (8.4.2). Only another
  administrator can reset it, with a reason, and the person is told.
- Staff can reset a forgotten password by email. Accounts that must use
  two-factor need their code to do so; those not yet enrolled are sent to an
  administrator.
- The evidence view can be downloaded as CSV or PDF for the assessor.
- Policies can ask everyone to acknowledge again every N months (12.6.3). The
  Information Security and Acceptable Use policies start at 12 months.
- The audit redaction register exists (signed, tied to the trail, visible to
  the organization). It is **not to be used in production** until the items in
  card-data-purge.md section 5.3 are done and the runbook has been rehearsed.
  Built on 8 December 2026, not yet deployed: the key upgrade step, the log
  export and retention, and the retired key's cut-off. Still open: just-in-time
  access and alerts (the company's own Azure tenant), the retention figure, a
  first deployment of the Azure parts, and the rehearsal.

Still open before the first assessment: the redaction items above and the
rehearsal; the company's own items in pci-company-setup.md section 16; the
owner's hosting decisions. Recommendation for the company's Azure: use
Privileged Identity Management (just-in-time access) for resource group
Contributor and the redaction identity.

## Status, 4 December 2026

All six gaps above are built with screens and reviewed (security reviews
36–38, language review 22, quality review 10), including the remediation step
(a note and an action before a "not done" result can be signed). What remains
before the first assessment:

- The card-data purge runbook (card-data-purge.md) is a draft: it needs the
  redaction register in the code before any audit entry may be masked, then a
  rehearsal on a copy.
- The company's own items in pci-company-setup.md section 16 ("What stays
  outside Trustline"), and the decisions still waiting on the owner (hosting
  choice, database, domain, mail, backup location and key holder).

Later improvements (quality review 10, "should"): evidence view export,
incident-response plan test checklist, off-cycle checks, sub-requirement
provider matrix, inventory in the evidence view, scheduled re-acknowledgement.
