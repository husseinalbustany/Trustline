# PCI inventory: in-scope system components, keys and certificates

Status: built in the API, stage 1, 4 December 2026 (Hadi), for PCI gap 5
(docs/deployments/pci-company.md). Research:
docs/specs/pci-dss-profile-research.md.

## Why

PCI DSS asks for inventories that an assessor reads and that are kept
current:
- **12.5.1:** an inventory of the system components in scope, with a
  description of each one's function or use.
- **12.3.3:** the cipher suites and protocols in use, reviewed every 12
  months.
- **4.2.1.1:** an inventory of the trusted keys and certificates used to
  protect account data in transit.
- **3.6 and 3.7:** keys managed through their crypto-period.

Today these live in spreadsheets outside Trustline, and nothing warns
before a certificate expires or a key's crypto-period ends. This is a
**light** inventory: a register to show and keep current, not a
configuration database or a discovery tool.

## Decisions

1. **Two registers:**
   - **System components** (12.5.1), referenced `SYS-2026-00001`. Each
     has:
     - a name and its function, per language;
     - a kind: `server`, `database`, `network_device`, `application`,
       `cloud_service`, `workstation`, `payment_terminal`, `other`;
     - a scope: `cde` (stores, processes or transmits account data),
       `connected` (connected to or could affect the CDE),
       `security_impacting`, or `out_of_scope`, kept to record why;
     - where it is (one line), and an owner.
   - **Keys and certificates** (12.3.3, 4.2.1.1, 3.6, 3.7), referenced
     `KEY-2026-00001`. Each has:
     - a name and its purpose, per language;
     - a kind: `certificate` or `key`;
     - the algorithm and strength (one line, for example `RSA-2048`,
       `AES-256`, `TLS 1.2 ECDHE-RSA-AES256-GCM-SHA384`);
     - for a certificate, its issuer; an owner;
     - the system component it serves, if any;
     - an **end date**: the certificate's expiry, or the end of the key's
       crypto-period.
2. **Never deleted:**
   - a component is retired, with a reason;
   - a key or certificate is retired (replaced, revoked, destroyed), with
     a reason.
   - Retired items stay in the inventory as history.
3. **Reminders** for keys and certificates still in use, each once per
   item and end date (a new end date gives new reminders):
   - `inventory_crypto_expiring`: 30 days before the end date;
   - `inventory_crypto_expired`: from the end date.

   They go to the owner and those who keep the inventory, in Trustline
   and by email at once (quality review 10, item 5): owners of keys and
   certificates rarely sign in.
4. **Module and permissions:**
   - A new module, `inventory`. `inventory.view` reads it;
     `inventory.manage` keeps it. Both are for the whole organization.
   - The Administrator and Quality officer (Information security officer)
     hold both.
   - The External reviewer holds `inventory.view` for an
     information-security client only, as with the providers and the
     compliance calendar (security review 35, decision 3).
5. **Text** goes through the shared schemas: the card-number guard applies
   (industry profiles, decision 10). No secret is ever recorded: no key
   material, no private key, no certificate file. Only what identifies
   it. Text that looks like key material is refused (400
   `secret_detected`), for every client (security review 36, decision 2).
   The audit records that a reason was given and that the algorithm
   changed, never their text (decision 1).
6. **Audited:**
   - `inventory_component_created`, `inventory_component_updated`,
     `inventory_component_retired`;
   - `inventory_crypto_created`, `inventory_crypto_updated`,
     `inventory_crypto_retired`.

   Both registers are in the full data export.

## Later

- A yearly review of each inventory, through a compliance calendar check
  (`crypto_review`, `technology_review` starters).
- Linking a component to a provider (12.8).
- CSV import and export of the inventories.
- Email for the reminders.
