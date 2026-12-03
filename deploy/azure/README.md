# Trustline on Azure (App Service + PostgreSQL Flexible Server)

Untested against a live subscription. The template (`main.bicep`) and the
scripts were written from the Azure documentation and have not been
compiled with Bicep or run. Validate first with `az deployment group
what-if` (step 4).

## Layout

```
internet ──HTTPS──▶ App Service "web" (container trustline-web, public, custom domain + managed certificate)
                         │  outbound through VNet subnet "apps"
                         ▼
                    App Service "api" (container trustline-api; access restricted to subnet "apps"; 1 instance, Always On)
                         │  VNet
                         ▼
                    PostgreSQL Flexible Server 16 (private access only, TLS 1.2+ required)

Key Vault (secrets, RBAC) · Container Registry · Azure Files share "exports" (API) · Log Analytics
One-off jobs (migrations, first admin): Azure Container Instances in subnet "jobs"
```

- **One App Service plan, Linux, Always On.** `P0v3` is enough for under 100
  staff; `P1v3` gives headroom.
- **API: exactly one instance.** The email sender, checks, digests and
  exports run inside its process, and its rate limits are kept in memory.
  - Do not scale it out.
  - Do not use deployment slots for it: a warm slot would be a second API
    running the same background work.
- **Web app on App Service, not Static Web Apps.** It is a Next.js server
  application: server rendering, and `/api` proxied to the API with the
  session cookie on one origin.
- **The database** is reachable from the VNet only. Every connection uses
  TLS with the certificate checked (`sslmode=verify-full`).

## Steps

You need the az CLI (with Bicep), Docker, openssl and `age`, and rights to
create resources and assign roles in the subscription.

### 1. Resource group, vault and secrets

```bash
cd deploy/azure
./bootstrap.sh rg-trustline westeurope trustline <suffix>
```

- **What it creates:** the Key Vault `trustline-kv-<suffix>` (RBAC, purge
  protection), and every secret, generated and written straight into the
  vault:
  - the three database URLs, with the passwords of the owner, the
    application role and the platform role;
  - the two Ed25519 signing keys and the export storage key;
  - the signing-PIN pepper and the email link secret.
- **Nothing** is printed or saved locally.
- **Mail:** add the mail service's password later as the secret
  `smtp-password`.

### 2. Registry and images

The template creates the registry. To push before the first deployment,
create it first with `az acr create -n trustline<acr><suffix> --sku Basic`
(the name must match `main.bicep`), or run step 4 once with a placeholder
tag.

```bash
az acr login -n trustlineacr<suffix>
tag=$(git rev-parse --short HEAD)
docker build -f apps/api/Dockerfile -t trustlineacr<suffix>.azurecr.io/trustline-api:$tag .
# The web app reaches the API at its App Service address; it is written into the build.
docker build -f apps/web/Dockerfile --build-arg API_URL=https://trustline-api-<suffix>.azurewebsites.net \
  -t trustlineacr<suffix>.azurecr.io/trustline-web:$tag .
docker push trustlineacr<suffix>.azurecr.io/trustline-api:$tag
docker push trustlineacr<suffix>.azurecr.io/trustline-web:$tag
```

### 3. The database administrator's password, for the deployment only

```bash
export TRUSTLINE_PG_ADMIN_PASSWORD=$(az keyvault secret show --vault-name trustline-kv-<suffix> -n postgres-admin-password --query value -o tsv)
```

### 4. Deploy

Edit `main.bicepparam`: `nameSuffix`, `vaultName`, `imageTag`,
`publicHostName`, and the mail settings if known.

```bash
az deployment group what-if -g rg-trustline -f main.bicep -p main.bicepparam
az deployment group create  -g rg-trustline -f main.bicep -p main.bicepparam
unset TRUSTLINE_PG_ADMIN_PASSWORD
```

### 5. Migrations, then start the API

```bash
./run-job.sh rg-trustline trustline <suffix> $tag migrate
az webapp restart -g rg-trustline -n trustline-api-<suffix>
```

- The migration job runs as the administrator (owner) role. It creates the
  roles `trustline_app` and `trustline_platform` and gives them the
  passwords from their URLs.
- **Why the owner role can do this:** on Flexible Server the administrator
  is a member of `azure_pg_admin` with `CREATEROLE`. That is enough: the
  code needs no superuser, no extension, and only `ALTER ROLE … SET` on the
  roles it created.
- Until the job has run, the API's health check fails, and that is
  expected.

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
  are the same as in `../README.md`, step 6.

### 8. Check the address chain

Run the 61-request check from the main README ("In front of the web app")
against `https://<domain>`. Expect 60 times `404` and once `429`.

- **Why it matters here:** App Service's front end appends to
  `X-Forwarded-For` once for the web app and again for the API.
  `trustProxyHops = 2` is therefore expected.
- **If it fails:** a result of 61 × `404` means the value is too high, and
  `429` from the first requests means it is too low. Adjust
  `TRUST_PROXY_HOPS` and re-check.

## Settings: where each one lives

| Variable | App Service setting | Source |
|---|---|---|
| `NODE_ENV`, `API_HOST`, `API_PORT`, `WEBSITES_PORT` | plain | template |
| `TRUST_PROXY_HOPS`, `WEB_BASE_URL` | plain | parameters |
| `APP_DATABASE_URL`, `PLATFORM_DATABASE_URL` | Key Vault reference | `database-url-app`, `database-url-platform` |
| `DATABASE_URL` (owner) | **not on the API**; given to the one-off jobs only | `database-url-owner` |
| `AUDIT_SIGNING_KEY`, `EXPORT_SIGNING_KEY`, `EXPORT_STORAGE_KEY` | Key Vault reference | `audit-signing-key`, `export-signing-key`, `export-storage-key` |
| `SIGNING_PIN_PEPPER`, `EMAIL_LINK_SECRET` | Key Vault reference | `signing-pin-pepper`, `email-link-secret` |
| `SMTP_PASSWORD` | Key Vault reference | `smtp-password` (once `smtpUser` is set) |
| `SMTP_HOST/PORT/TLS/USER`, `MAIL_FROM_*` | plain | parameters |
| `EXPORT_STORAGE_DIR` | plain | Azure Files mount `/var/lib/trustline/exports` |
| `AI_PROVIDERS` | plain, `fake` | change only after the AI decision |
| `API_URL` (web) | **build argument**, not a setting | step 2 |

- **The owner URL** (`DATABASE_URL`) is never given to the running API.
  Only the migration and admin jobs (`run-job.sh`) read it from the vault.
- **Mail on Azure:**
  - Azure blocks outbound port 25; use 587 with STARTTLS.
  - Microsoft 365 needs SMTP AUTH enabled for the sending mailbox. Azure
    Communication Services Email offers SMTP with a Microsoft Entra
    application.

## Upgrade

```bash
# build and push both images with a new $tag (step 2)
./run-job.sh rg-trustline trustline <suffix> $tag migrate
az webapp config container set -g rg-trustline -n trustline-api-<suffix> --container-image-name trustlineacr<suffix>.azurecr.io/trustline-api:$tag
az webapp config container set -g rg-trustline -n trustline-web-<suffix> --container-image-name trustlineacr<suffix>.azurecr.io/trustline-web:$tag
```

- **Order:** migrations first, then the API, then the web app.
- **Downtime:** expect a short interruption while the API restarts.
- **No slots:** slot swaps are not used, for the reason given under
  "Layout".
- **Configuration drift:** re-run step 4 with the new `imageTag` to keep the
  template and the apps in step.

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

- **Where they go:** both apps' console, HTTP and platform logs, and the
  database's logs, go to Log Analytics (`trustline-logs`, 90 days in the
  workspace).
- **Retention:** for a year or longer, set the workspace's total retention,
  or export to a storage account with immutability.
- **Live view:** `az webapp log tail -g rg-trustline -n trustline-api-<suffix>`.

## Security checklist (Azure)

- [ ] **HTTPS only** on both apps, TLS 1.2+, FTP off, SCM site
  restricted.
- [ ] **API access** restricted to the `apps` subnet (default deny). Test:
  `curl https://trustline-api-<suffix>.azurewebsites.net/api/v1/health`
  from outside returns 403.
- [ ] **PostgreSQL** has no public access, `require_secure_transport=on`,
  minimum TLS 1.2, and URLs with `sslmode=verify-full`.
- [ ] **Secrets** live only in Key Vault: RBAC, purge protection, and the
  apps' identity limited to **Key Vault Secrets User**.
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
