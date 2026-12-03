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
