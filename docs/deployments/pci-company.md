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

## Status, 4 December 2026

All six gaps above are built with screens and reviewed (security reviews
36–38, language review 22, quality review 10). What remains before the first
assessment:

- The check page's remediation step (note and action before signing a "not
  done" result): the rule is enforced by the API; the screen is next.
- The card-data purge runbook (card-data-purge.md) is a draft: it needs the
  redaction register in the code before any audit entry may be masked, then a
  rehearsal on a copy.
- The company's own items in pci-company-setup.md section 16 ("What stays
  outside Trustline"), and the decisions still waiting on the owner (hosting
  choice, database, domain, mail, backup location and key holder).

Later improvements (quality review 10, "should"): evidence view export,
incident-response plan test checklist, off-cycle checks, sub-requirement
provider matrix, inventory in the evidence view, scheduled re-acknowledgement.
