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
