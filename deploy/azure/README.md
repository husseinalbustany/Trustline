# Trustline on Azure (App Service + PostgreSQL Flexible Server)

Untested against a live subscription. The template (`main.bicep`) and the
scripts were written from the Azure documentation. Validate first with
`az deployment group what-if` (step 4).

**Checked without Azure (4 Dec 2026, Bicep CLI 0.49.2):**
- `bicep build main.bicep`, `bicep build-params main.bicepparam` and
  `bicep lint` on both: no errors, no warnings.
- `bash -n` on both scripts.
- The API image's migration command (`node dist/database/migrate.js`,
  built as the Dockerfile builds it) applied every migration, 0000 to 0134,
  to an empty PostgreSQL 16 database. It ran as an owner that is not a
  superuser, with CREATEROLE and the ADMIN option on the two API roles, as
  the server's administrator login has on a new server. A second run
  changed nothing.

**Added on 8 Dec 2026 and not compiled** (no az or Bicep CLI on the
machine it was written on): `activity-log.bicep`, and in `main.bicep` the
vaults' diagnostic settings, the retention of `AzureActivity` and
`AZKVAuditLogs`, and the parameters `redactionEvidenceDays`,
`exportActivityLog` and `auditRedactionRetiredKeyIds`. Run
`az bicep build -f main.bicep`, `az bicep lint -f main.bicep` and
`az bicep build-params -f main.bicepparam` before anything else.
`upgrade-redaction-key.sh` passed `bash -n` and a dry run of its four
cases against a stand-in for `az`; shellcheck was not run.

**Only checkable with the owner's Azure account:**
- `what-if`. It resolves `az.getSecret` in `main.bicepparam`, checks the
  names against what exists, and checks the SKUs, regions and quotas, the
  private endpoints and DNS, and the PostgreSQL server parameters
  (`pgaudit`, logging).
- The first deployment:
  - the role assignments (registry pull, Key Vault secret reads);
  - the Key Vault references in app settings resolving under each
    identity;
  - the sidecar containers starting;
  - the PDF renderer receiving no app settings
    (`inheritAppSettingsAndConnectionStrings: false`; check the
    container's environment);
  - the API's health check.
- The jobs (`run-job.sh migrate`, `db-audit`) against the managed server.
  The admin login creates `trustline_app` and `trustline_platform` there,
  which gives it the ADMIN option migration 0028 needs.
- The domain, certificate and address chain (steps 6 and 8), and the
  backups and log retention.
- The redaction evidence (security review 43, S3): that the subscription's
  diagnostic setting deploys under the deployer's rights, that the vaults'
  `AuditEvent` logs arrive in `AZKVAuditLogs` (resource-specific mode) and
  the Activity Log in `AzureActivity`, and that both tables show the
  retention set. `upgrade-redaction-key.sh` against a real vault.

## Layout

```
internet ──HTTPS──▶ App Service "web" (trustline-web; public; custom domain + managed certificate)
                         │  outbound through subnet "web"
                         ▼
                    App Service "api" (trustline-api + sidecar trustline-pdf; reachable from subnet "web" only;
                         │             1 instance, Always On; outbound through subnet "api")
                         ▼
                    PostgreSQL Flexible Server 16 (private; NSG: 5432 from subnets "api" and "jobs" only)

App vault (the API's secrets) · Admin vault (owner URL, admin password) · Container Registry
Azure Files share "exports" (API) · Log Analytics (90 days searchable, 365 kept)
One-off jobs (migrations, owner audit, first admin): Azure Container Instances in subnet "jobs"
```

- **One App Service plan, Linux, Always On.** `P0v3` is enough for under 100
  staff; `P1v3` gives headroom.
- **API: exactly one instance.** The email sender, checks, digests and
  exports run inside its process, and its rate limits are kept in memory.
  - Do not scale it out.
  - Do not use deployment slots for it: a warm slot would be a second API
    running the same background work.
- **PDFs** are printed by a sidecar container of the API (`trustline-pdf`),
  which is given no app setting, so no secret. It listens on
  `127.0.0.1:3002`. A sidecar shares the site's network namespace and
  cannot be cut off from it (in compose the renderer has no network at
  all); Chromium itself starts with every network path closed. Whether
  App Service hands the identity endpoint to sidecars is not documented:
  check on the first deployment (step 5).
- **Web app on App Service, not Static Web Apps.** It is a Next.js server
  application: server rendering, and `/api` proxied to the API with the
  session cookie on one origin.

## Identities and vaults (security review 34, H1)

| Identity | May | May not |
|---|---|---|
| `<prefix>-web-id` (web app) | pull `trustline-web` | read any vault |
| `<prefix>-api-id` (API + PDF sidecar image pulls) | pull images; read **its own secrets, each by name**, in the app vault | read the admin vault, list or read other secrets |
| `<prefix>-job-id` (one-off jobs) | pull `trustline-api`; read the admin vault, and the two role URLs in the app vault | anything else |
| `<prefix>-redact-id` (`run-job.sh … redact-audit-entry` only) | pull `trustline-api`; read `database-url-owner` in the admin vault and `audit-redaction-key` in the app vault, each by name | read `audit-signing-key` or any other secret (security review 41, M1: one identity holding the owner's URL and the checkpoints' key could rewrite the trail and re-sign it) |

- **The app vault** (`<prefix>-kv-<suffix>`) holds the API's secrets.
- **The redaction register's key** is its own: `audit-redaction-key` (private, read by `<prefix>-redact-id` only) signs register rows; `audit-redaction-public-key` (read by the API as `AUDIT_REDACTION_PUBLIC_KEYS`) checks them and never a checkpoint. To rotate: put the new private key, add its public key to the list (comma-separated) and keep the old one. **Never remove a redaction public key while rows it signed are kept** (security review 43, decision 1): a key id retired without its public key is refused, and every redaction it signed becomes a break.
- **Retiring a redaction key (security review 43, S4).** Set the parameter `auditRedactionRetiredKeyIds` (the API's `AUDIT_REDACTION_RETIRED_KEY_IDS`) to `<key id>@<moment>`, comma-separated for several, the moment in ISO 8601 with its zone: `ed25519-0123456789abcdef@2026-12-08T10:00:00Z`. Keep its public key in the list, and redeploy.
  - **What the cut-off does.** The retired key signs nothing new. It still checks a row only if the row's own entry in the client's trail (`audit_entry_redacted`) lies under a signed checkpoint made at or before that moment. A row it signs later is a break (`content_changed`) on the next check, daily or full, whatever time the row itself claims: the row's time is signed by the very key, a checkpoint is not.
  - **Routine retirement:** choose a moment after every client's nightly check that followed the key's last redaction (a day after its last use is enough; a moment still to come is accepted, and until it comes every row holds).
  - **After a compromise:** choose the last moment the key was known to be safe. A redaction made after a client's last checkpoint before that moment cannot be told from a forged one, and becomes a break: compare each with its purge record, and record the outcome. There is no way yet to accept such a row again.
  - **Without a cut-off** (a bare key id whose public key is still listed), or with one that cannot be read, the API does not start in production, and says why: such a key would go on checking rows signed after it was retired.
  - **Keep the checkpoints' replaced public keys** (`AUDIT_PREVIOUS_PUBLIC_KEYS`) too: a checkpoint whose key is no longer known anchors nothing.
- **The admin vault** (`<prefix>-kva-<suffix>`) holds the owner's database
  URL and the administrator's password. People: only those who deploy.
- **No secret passes through an operator's command line.** `bootstrap.sh`
  writes them from private temporary files. The jobs read theirs inside the
  container, with their own identity (`dist/ops/with-key-vault.js`). The
  deployment reads the administrator's password from the vault itself
  (`az.getSecret` in `main.bicepparam`).

## Steps

You need the az CLI (with Bicep), Docker and openssl, and rights to create
resources and assign roles in the subscription.

### 1. Resource group, vaults and secrets

```bash
cd deploy/azure
./bootstrap.sh rg-trustline westeurope trustline <suffix>
```

- **Creates** both vaults (RBAC, purge protection) and every secret,
  generated and written straight into them. The admin vault is enabled for
  template deployment, so that step 4 can read the administrator's
  password.
- **Mail:** later, replace the empty `smtp-password` from a file:
  `az keyvault secret set --vault-name trustline-kv-<suffix> -n smtp-password --file <file>`
  (then delete the file).

### 2. Registry and images

The template creates the registry. To push before the first deployment,
create it first with `az acr create -n trustlineacr<suffix> --sku Basic`
(the name must match `main.bicep`), or run step 4 once with a placeholder
tag.

```bash
az acr login -n trustlineacr<suffix>
tag=$(git rev-parse --short HEAD); r=trustlineacr<suffix>.azurecr.io
docker build -f apps/api/Dockerfile --target api -t $r/trustline-api:$tag .
docker build -f apps/api/Dockerfile --target pdf-renderer -t $r/trustline-pdf:$tag .
# The web app reaches the API at its App Service address; it is written into the build.
docker build -f apps/web/Dockerfile --build-arg API_URL=https://trustline-api-<suffix>.azurewebsites.net -t $r/trustline-web:$tag .
docker push $r/trustline-api:$tag; docker push $r/trustline-pdf:$tag; docker push $r/trustline-web:$tag
```

Rebuild and redeploy **monthly** (new base digest) for Chromium, Node and
Debian security fixes.

### 3. Parameters

Edit `main.bicepparam`: `nameSuffix`, `vaultName`, `adminVaultName`,
`imageTag`, `publicHostName`, the mail settings if known, and the
subscription and resource group in the `az.getSecret` line.

### 4. Deploy

```bash
az bicep build -f main.bicep
az deployment group what-if -g rg-trustline -f main.bicep -p main.bicepparam
az deployment group create  -g rg-trustline -f main.bicep -p main.bicepparam
```

### 5. Migrations, the owner audit, then start the API

```bash
./run-job.sh rg-trustline trustline <suffix> $tag migrate
./run-job.sh rg-trustline trustline <suffix> $tag db-audit     # once
az webapp restart -g rg-trustline -n trustline-api-<suffix>
```

- **migrate** runs as the administrator (owner) role. It creates the roles
  `trustline_app` and `trustline_platform` and gives them the passwords
  from their URLs. On Flexible Server the administrator is a member of
  `azure_pg_admin` with `CREATEROLE`, which is enough: the code needs no
  superuser. Removing a client's data (`delete-client`) also sets
  `session_replication_role` for its one transaction; it refuses with a
  clear message, deleting nothing, if the owner may not. Check on the
  first deletion that Flexible Server lets `azure_pg_admin` set it.
- **db-audit** makes pgaudit log every statement of the owner role
  (`pgaudit.log = 'all'` for that role; the server parameters in
  `main.bicep` load pgaudit, and log every connection).
- Until migrate has run, the API's health check fails, which is expected.
- **Check on the first deployment:**
  - the exports share is mounted (its key is a Key Vault reference: if the
    mount does not resolve it, the API refuses to start because
    `EXPORT_STORAGE_DIR` does not exist);
  - a PDF prints (the sidecar);
  - in the sidecar's console, `env` lists no `IDENTITY_*` variable.

### 6. Domain and certificate

- Add the custom domain to the **web** app (CNAME plus TXT verification).
- Add an App Service managed certificate and bind it with SNI.
- The API keeps its `azurewebsites.net` name, which only the web app can
  reach.

### 7. First admin and the single client

```bash
./run-job.sh rg-trustline trustline <suffix> $tag create-admin it-admin@yourcompany.example "Your Name"
```

- **Then:** sign in at `https://<domain>/en/platform`, add the client with
  English as its only language, and add its first administrator. The steps
  are the same as in `../README.md`, step 7.

### 8. Check the address chain

Run the 61-request check from the main README ("In front of the web app")
against `https://<domain>`. Expect 60 times `404` and once `429`.

- **Why it matters here:** App Service's front end appends to
  `X-Forwarded-For` once for the web app and again for the API.
  `trustProxyHops = 2` is therefore expected.
- **If it fails:** a result of 61 × `404` means the value is too high, and
  `429` from the first requests means it is too low. Adjust
  `TRUST_PROXY_HOPS` and re-check.
- **Also check** (security review 34, M6): sign in once and compare the
  address in the audit trail's sign-in entry with your own. App Service may
  add a port to the address; a sign-in recorded without your address means
  every caller shares one limit.

## Settings: where each one lives

| Variable | App Service setting | Source |
|---|---|---|
| `NODE_ENV`, `API_HOST`, `API_PORT`, `WEBSITES_PORT` | plain | template |
| `TRUST_PROXY_HOPS`, `WEB_BASE_URL` | plain | parameters |
| `APP_DATABASE_URL`, `PLATFORM_DATABASE_URL` | Key Vault reference | `database-url-app`, `database-url-platform` |
| `DATABASE_URL` (owner) | **not on the API**; read by the one-off jobs only, from the **admin vault** | `database-url-owner` |
| `AUDIT_SIGNING_KEY`, `EXPORT_SIGNING_KEY`, `EXPORT_STORAGE_KEY` | Key Vault reference | `audit-signing-key`, `export-signing-key`, `export-storage-key` |
| `AUDIT_REDACTION_PUBLIC_KEYS` | Key Vault reference | `audit-redaction-public-key`: public keys only, comma-separated; the private `audit-redaction-key` is never given to the API |
| `AUDIT_REDACTION_RETIRED_KEY_IDS` | plain | parameter `auditRedactionRetiredKeyIds`: `<key id>@<moment>`, comma-separated; empty until a redaction key is retired ("Identities and vaults") |
| `SIGNING_PIN_PEPPER`, `EMAIL_LINK_SECRET` | Key Vault reference | `signing-pin-pepper`, `email-link-secret` |
| `TWO_FACTOR_KEY` | Key Vault reference | `two-factor-key` (changing it locks every enrolled person out: their codes and recovery codes stop being accepted until the old value is put back; rotating to a new key is not built yet; the API does not start without it) |
| `SMTP_PASSWORD` | Key Vault reference | `smtp-password` (empty until the mail service is known) |
| `PDF_RENDERER_URL`, `PDF_RENDER_PORT` | plain | template (the sidecar on `127.0.0.1:3002`) |
| exports mount key | Key Vault reference | `storage-account-key` (written by the template) |
| `SMTP_HOST/PORT/TLS/USER`, `MAIL_FROM_*` | plain | parameters |
| `EXPORT_STORAGE_DIR` | plain | Azure Files mount `/var/lib/trustline/exports` |
| `AI_PROVIDERS` | plain, `fake` | change only after the AI decision |
| `ATTACHMENT_STORE`, `ATTACHMENT_BLOB_*`, `ATTACHMENT_SCAN=required` | plain | template: container `attachments`, written by the API's identity (Storage Blob Data Contributor on that container only), no key; Defender for Storage scans every new file |
| `API_URL` (web) | **build argument**, not a setting | step 2 |

- **The owner URL** (`DATABASE_URL`) is never given to the running API.
  Only the jobs (`run-job.sh`) read it, with their own identity, from the
  admin vault.
- **Mail on Azure:**
  - Azure blocks outbound port 25; use 587 with STARTTLS.
  - Microsoft 365 needs SMTP AUTH enabled for the sending mailbox. Azure
    Communication Services Email offers SMTP with a Microsoft Entra
    application.

## Upgrade

```bash
# build and push the three images with a new $tag (step 2)
./run-job.sh rg-trustline trustline <suffix> $tag migrate
az deployment group create -g rg-trustline -f main.bicep -p main.bicepparam -p imageTag=$tag
```

- **Order:** migrations first, then the API, then the web app.
- **Downtime:** expect a short interruption while the API restarts.
- **No slots:** slot swaps are not used, for the reason given under
  "Layout".
- **The template sets the images**, both the API's containers and the web
  app's, so upgrading is redeploying it with the new tag.

### An installation made before the redaction register had its own key

`bootstrap.sh` makes `audit-redaction-key` and `audit-redaction-public-key`
only for a new installation, and `main.bicep` names both: on a vault
without them the deployment fails (security review 43, S2). Once, before
that deployment, as someone with "Key Vault Secrets Officer" on the app
vault:

```bash
cd deploy/azure
./upgrade-redaction-key.sh trustline <suffix>
```

- **Safe to run again:** with both secrets there it does nothing. With
  only the private key, it writes the public key derived from it. With only
  the public key it stops and changes nothing: a public key list is never
  overwritten, since it may still check rows.
- **Then** deploy `main.bicep` as above: it lets the API read the public
  key and `<prefix>-redact-id` the private one, and restarts the API.
- **Check:** `https://<host>/api/v1/audit/keys` lists the key under
  `redactionKeys`, with `retired` false.
- The same deployment starts exporting the Activity Log and the vaults'
  `AuditEvent` logs ("Logs"): whoever deploys needs Monitoring Contributor
  on the subscription for that one setting, or `exportActivityLog = false`.

## Backups

- **Automated database backups.** Flexible Server keeps point-in-time
  backups for 35 days (`postgresBackupDays`). They are geo-redundant, so a
  copy sits in the paired region (`postgresGeoRedundantBackup`).
  - **Restore:** `az postgres flexible-server restore` creates a new server.
    Then point the three URLs in the vault at it.
- **Longer retention:** for PCI DSS evidence, add Azure Backup's vaulted
  long-term retention for PostgreSQL Flexible Server, and Azure Backup or
  snapshots for the `exports` file share.
- **Logical copy (optional):** `../scripts/backup.sh` can also run from a
  small VM or ACI in the VNet against the server, writing age-encrypted
  dumps to an immutable Blob container.
- **Test a restore every quarter.**

## Logs

- **Where they go:** both apps' console, HTTP, platform and audit logs, and
  the database's logs (every connection, and pgaudit's record of the owner
  role), go to Log Analytics (`trustline-logs`).
- **The API roles' passwords.** `migrate` sets the passwords of
  `trustline_app` and `trustline_platform` on every run, and pgaudit logs
  that statement. It now sends them as SCRAM verifiers, never in plain
  text. **Earlier releases sent the passwords themselves**, so the
  workspace's database rows from runs after `db-audit` may hold them. To
  change both:
  1. Write each new URL, with a new password of 40 letters and digits
     (`openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 40`), into a
     file, then
     `az keyvault secret set --vault-name trustline-kv-<suffix> -n database-url-app --file <file>`,
     and the same for `database-url-platform`. Delete the files.
  2. `./run-job.sh rg-trustline trustline <suffix> $tag migrate`, which
     sets the new passwords.
  3. `az webapp restart -g rg-trustline -n trustline-api-<suffix>`, so the
     API reads the new references.
  4. Treat the old workspace rows as holding expired passwords.

  The passwords must be printable ASCII; `migrate` refuses any other.
- **Retention (PCI DSS 10.5.1):** 90 days searchable and 365 in total
  (`logInteractiveDays`, `logTotalDays`), set per table in `main.bicep`. To
  keep longer or immutably, also export to a storage account with an
  immutability policy, or forward to the company SIEM.
- **Who ran a redaction, and who read its key (security review 43, S3).**
  Azure keeps the Activity Log 90 days on its own, and a vault's reads
  nowhere. The template sends both to the workspace and keeps them
  `redactionEvidenceDays` (2555, seven years, unless you set it): **set it
  to at least as long as the company keeps its purge records**
  (`card-data-purge.md`, step 9).
  - **The Activity Log** of the subscription (`activity-log.bicep`, table
    `AzureActivity`): every container group created, under whose sign-in and
    with which identity, and every role assignment. It is a setting of the
    subscription: whoever deploys needs Monitoring Contributor (or Owner) on
    the subscription, or sets `exportActivityLog = false` where the
    subscription already exports it for that long.
  - **Both vaults' `AuditEvent` logs** (table `AZKVAuditLogs`): every read
    of a secret, by which identity. A redaction shows as one `SecretGet` of
    `audit-redaction-key` and one of `database-url-owner` by
    `<prefix>-redact-id`, next to the container group in the Activity Log
    and the job's own record (`audit_redaction` in Trustline's log).

    ```kusto
    // Written from the documentation, not run: check the column names on first use.
    AZKVAuditLogs
    | where OperationName == "SecretGet" and RequestUri has "/secrets/audit-redaction-key"
    | order by TimeGenerated desc
    ```
  - **Not immutable.** Whoever may change the workspace may shorten the
    retention or purge rows; that change is itself in the Activity Log.
    For a copy nobody can alter, also export both to a storage account
    with an immutability policy, or to the company SIEM.
  - **Not here, and still needed before a redaction in production**
    (security review 43, S1): the alerts on these two signals, and
    just-in-time access (PIM) for `<prefix>-redact-id` and for resource
    group Contributor. Both are set in the company's own Entra tenant.
- **Live view:** `az webapp log tail -g rg-trustline -n trustline-api-<suffix>`.

## Security checklist (Azure)

- [ ] **HTTPS only** on both apps, TLS 1.2+, FTP off, SCM site
  restricted, basic (user name and password) publishing off.
- [ ] **Headers:** the web app itself sends HSTS, `nosniff`,
  `X-Frame-Options: DENY` and `frame-ancestors 'none'` (`next.config.ts`),
  so they hold on App Service, where there is no Caddy.
- [ ] **API access** restricted to the `web` subnet (default deny). Test:
  `curl https://trustline-api-<suffix>.azurewebsites.net/api/v1/health`
  from outside returns 403.
- [ ] **PostgreSQL** has no public access, `require_secure_transport=on`,
  minimum TLS 1.2, URLs with `sslmode=verify-full`, and an NSG allowing
  5432 from the `api` and `jobs` subnets only.
- [ ] **Secrets** live only in Key Vault, in two vaults (RBAC, purge
  protection). The web app reads none; the API reads its own, each by
  name; the owner URL is in the admin vault, read by the jobs and the
  people who deploy.
- [ ] **pgaudit** on for the owner role (`run-job.sh … db-audit`), and logs
  kept 365 days.
- [ ] **Monthly image rebuilds** (Chromium, Node, Debian fixes).
- [ ] **Image pulls** from the registry use the managed identity (admin
  user disabled).
- [ ] **API scale** is one instance (`numberOfWorkers: 1`, no autoscale
  rule).
- [ ] **`NODE_ENV=production`**, `AI_PROVIDERS=fake`, mail configured, and
  `TRUST_PROXY_HOPS` verified.
- [ ] **Microsoft Defender for Cloud** on the subscription (App Service,
  databases, Key Vault, storage), with alerts to your security contact.
- [ ] **Portal access:** use Entra ID accounts with MFA, and review
  role assignments quarterly.

## If it must be a Windows VM (untested, not recommended)

The images are Linux images. On Windows they would need Docker with WSL2,
which is effectively a Linux host, so a Linux VM is simpler and cheaper. If
Windows is required without containers:

- **Node:** install Node 22 LTS and pnpm. Build with `pnpm install --frozen-lockfile`,
  `pnpm --filter api build`, and `pnpm --filter web build` (with
  `API_URL=http://127.0.0.1:3001` set at build time).
- **Run as Windows services:** use NSSM or WinSW to run both apps.
  - API: `node dist\main.js` in `apps\api`, with the same variables as
    `.env.production`, `API_HOST=127.0.0.1`, `NODE_ENV=production`, and
    `EXPORT_STORAGE_DIR` on a local NTFS folder that only the service
    account can access.
  - Web app: `next start -H 127.0.0.1 -p 3000` in `apps\web`.
- **Migrations:** `node dist\database\migrate.js` with `DATABASE_URL` set,
  before each API start after an upgrade.
- **PDFs:** install Google Chrome and set
  `PDF_BROWSER=C:\Program Files\Google\Chrome\Application\chrome.exe`.
  Install DejaVu Sans and set `PDF_FONT_DIR` to its folder.
  - Leave `PDF_BROWSER_NO_SANDBOX` unset: Chrome's sandbox works on
    Windows.
  - The renderer's Unix-only parts (process user id) are skipped on
    Windows, but this path has never been run.
- **Reverse proxy:** IIS with URL Rewrite and ARR, or Caddy for Windows,
  terminating TLS and proxying to `127.0.0.1:3000`. Set `X-Forwarded-For`
  to the client address, replacing the incoming header, and use
  `TRUST_PROXY_HOPS=1`.
- **Firewall:** open only 443 (and 80 for the redirect).
- **Database:** use the Flexible Server above, with the VM in the same VNet.
- **Backups and logs:** VM backup through Azure Backup, and the Windows
  services' output to files collected by the Azure Monitor agent.
