# Deploying Trustline

This folder deploys Trustline for **one company on one Linux host**, sized for
under 100 staff: 2 vCPU, 4 to 8 GB of memory and 40 GB of disk. It works
the same on any cloud's VM or on a server of your own.

For Azure App Service with a managed database, see [`azure/README.md`](azure/README.md).

**On a cloud VM.** One VM with Docker is enough: 2 vCPU and 4 to 8 GB, for
example AWS `t3.large`/`m6i.large`, Azure `B2ms`/`D2s_v5`, or GCP
`e2-standard-2`.
- **Firewall:** the cloud firewall or security group allows 80 and 443 from
  anywhere, and SSH from your administrators only.
- **Disk:** a managed disk with encryption at rest (on by default on all
  three clouds) and snapshots.
- **Managed PostgreSQL** instead of the container (RDS, Azure Flexible
  Server, Cloud SQL, version 16, private networking): add
  `docker-compose.managed-postgres.yml` (instructions in its header). The
  provider's point-in-time backups then replace the database part of
  `backup.sh`.

| Piece | What it is |
|---|---|
| `../apps/api/Dockerfile` | Two images. `api` (default target): Node 22, unprivileged, no browser; it also runs the one-off tasks (migrations, first admin, owner audit). `pdf-renderer`: Chromium, which prints the PDFs in a container with no secret, no identity and no network. |
| `../apps/web/Dockerfile` | The web app image, using Next.js standalone output and an unprivileged user. |
| `docker-compose.production.yml` | PostgreSQL 16, the migration step, the API, the web app, and Caddy (TLS). |
| `Caddyfile` | The only public entry point: HTTPS, an HTTP-to-HTTPS redirect, security headers and `X-Forwarded-For`. |
| `.env.production.example` | Every setting that is not a secret. |
| `secrets/` (not in git) | The secrets, one file each, written by `scripts/generate-secrets.sh` and mounted as Docker secrets. |
| `docker-compose.syslog.yml` | Optional: ships every container's logs to your syslog collector or SIEM. |
| `docker-compose.managed-postgres.yml` | Optional: a managed PostgreSQL instead of the container. |
| `scripts/` | Secret generation, first admin, and encrypted backup and restore. |

## What runs

```
internet ──443──▶ caddy ──▶ web (Next.js) ──▶ api (NestJS) ──▶ postgres
                                                  │   └─ socket ─▶ pdf (Chromium, no network)
                                                  └──▶ mail service (SMTP), AI providers if switched on
```

- **Ports:** only Caddy publishes ports (80 and 443).
- **Who can reach what:** the web app accepts connections from Caddy only.
  The API accepts connections from the web app only. PostgreSQL accepts
  connections from the API and the migration step only. Each of these is on
  a Docker network with no published port.
- **Outbound:** only the API can connect out. **Outbound allow-list:**
  restrict it at the host's firewall to the mail service's SMTP host and
  port and, only if AI is switched on, the AI provider's API host (for
  example with `DOCKER-USER` iptables rules, or the cloud's egress firewall).
- **PDFs:** printed by the `pdf` container, which has no network at all
  (`network_mode: none`), no secret and no identity. The API sends it the
  page over a socket on a volume only these two share. Chromium runs there
  without its own sandbox, which container runtimes do not allow, so that
  container is its boundary.
- **Secrets:** Docker secrets, files mounted read-only at `/run/secrets/`.
  The API reads them as `NAME_FILE`, so they appear in neither
  `docker inspect` nor the process environment. Each container gets only
  its own: `migrate` gets the three database URLs and nothing else, and
  `web`, `pdf` and `caddy` get none.
- **Background work:** the email sender, deadline checks, daily and weekly
  digests, audit-chain checks and data exports all run inside the API
  process. There is no separate worker. **Run exactly one API**, because its
  public-route rate limits are kept in memory.
- **Migrations:** `migrate` runs to completion before the API starts, on
  every `up`. It applies the migrations as the owner role. It also creates
  the two login roles the code expects, `trustline_app` (under row-level
  security) and `trustline_platform` (admin portal, no client data), or
  updates their passwords.

## First install

1. **Prepare the host.**
   - Install Docker Engine with the compose plugin, `age` (backup
     encryption) and, for off-site copies, `rclone`.
   - Point the domain's DNS at the host.
   - Open ports 80 and 443 to the internet. Keep SSH open to your
     administrators only.
2. **Get the code** at the release you deploy, for example into
   `/opt/trustline`. Then `cd /opt/trustline/deploy`.
3. **Settings.**
   ```bash
   cp .env.production.example .env.production && chmod 600 .env.production
   ./scripts/generate-secrets.sh      # writes deploy/secrets/*, never overwrites one
   ```
   - Fill in `TRUSTLINE_DOMAIN` and `ACME_EMAIL`, and the mail service
     settings (`SMTP_*`, `MAIL_FROM_ADDRESS`). Put the mail password in
     `secrets/smtp_password`.
   - `secrets/` is readable by root only. Its files are mode 0444 so the
     containers' unprivileged users can read their mounts.
   - Keep a copy of every file in `secrets/` in your secret store. Several
     cannot be changed later without consequences: changing
     `SIGNING_PIN_PEPPER` voids every signing PIN, `EMAIL_LINK_SECRET` ends
     every unsubscribe link already sent, and the signing keys need a
     planned rotation.
4. **Build and start.**
   ```bash
   docker compose -f docker-compose.production.yml --env-file .env.production up -d --build
   docker compose -f docker-compose.production.yml --env-file .env.production ps
   ```
   - `migrate` should show `Exited (0)`, and `api` and `web` should show
     `healthy`.
   - Check: `curl https://<domain>/api/v1/health` returns
     `{"status":"ok","database":"up"}`.
   - Behind a proxy that inspects TLS, the build needs that proxy's CA. See
     the header of either Dockerfile.
5. **Audit the owner role:** every statement it makes is logged. On a new
   database this is set when it is created; on one created before this
   release, run once:
   `docker compose -f docker-compose.production.yml --env-file .env.production run --rm --no-deps migrate node dist/database/owner-audit.js`.
6. **Create the first admin** for the admin portal (Trustline staff side).
   The script asks for the password without showing it.
   ```bash
   ./scripts/create-platform-admin.sh it-admin@yourcompany.example "Your Name"
   ```
7. **Create the single client**, your company, English only.
   - Sign in at `https://<domain>/en/platform` and choose **Add**.
   - Enter a slug (for example `yourcompany`, fixed once created), the name
     in English, and **English as the only language and the default**.
   - Set the time zone, sign-in method **Password**, and the data region
     as a note.
   - The accreditation field offers only JCI or CBAHI. Pick either; it
     changes no behaviour you rely on, but see the note in "Known
     limitations".
   - With no plan chosen, the client gets every module.
   - On the client's page, **add its first administrator** (name and email).
     With mail configured they receive an invitation email. Without mail,
     the portal shows the invitation link to pass on by hand.
   - The same steps through the API (used in the local trial):
     `POST /api/v1/platform/tenants` with
     `{"slug":"yourcompany","name":{"en":"Your Company"},"locales":["en"],"defaultLocale":"en","accreditationStandard":"JCI","signInMethod":"password","dataRegion":"…","timeZone":"Europe/London"}`,
     then `POST /api/v1/platform/tenants/<id>/administrators` with
     `{"name":{"en":"…"},"email":"…"}`.
8. **Backups.** Set them up before real use (see below).
9. **Check the address chain** from a machine outside, using the 61-request
   test in the main README ("In front of the web app"). Expect 60 times
   `404` and once `429`.

## Upgrade

```bash
cd /opt/trustline && git fetch && git checkout <release>
cd deploy
./scripts/backup.sh                                   # always, first
docker compose -f docker-compose.production.yml --env-file .env.production build
docker compose -f docker-compose.production.yml --env-file .env.production up -d
```

- `up` runs `migrate` again before the new API starts, then replaces the
  API and the web app.
- Expect a short interruption, under a minute.
- Images are built on the host. To build elsewhere, push to a registry,
  set `TRUSTLINE_VERSION` to the tag, and `pull` instead of `build`.

## Backup and restore

- **Daily.** `scripts/backup.sh` streams `pg_dump` (custom format) and a tar
  of the export archives and evidence attachments, each encrypted with
  [age](https://age-encryption.org), into `BACKUP_DIR`.
  - Files are encrypted to **public keys only**: the host cannot read its
    own backups.
  - Local copies older than `BACKUP_RETENTION_DAYS` are deleted.
  - If `BACKUP_OFFSITE_REMOTE` is set, each new file is copied off-site
    with rclone (Azure Blob, S3, GCS…).
  ```bash
  age-keygen -o trustline-backup.key        # on an offline/admin machine; keep it in the secret store
  age-keygen -y trustline-backup.key        # the public key → BACKUP_AGE_RECIPIENTS_FILE on the host
  crontab -e   # 30 2 * * * cd /opt/trustline/deploy && ./scripts/backup.sh >> /var/log/trustline-backup.log 2>&1
  ```
- **Off-site storage:** give it versioning or immutability and its own,
  longer retention. For example, Azure Blob immutable storage with 35 days.
- **Check a backup** without changing anything:
  `./scripts/restore.sh --verify <db.dump.age> <identity-file>`.
- **Restore.** This replaces the database and stops the apps meanwhile.
  It asks you to type the domain first.
  `./scripts/restore.sh --restore <db.dump.age> <identity-file> [<files.tar.age>]`.
  - Then sign in to the admin portal and check the audit trail chain.
  - **Test a restore every quarter**, on a separate host if you can.

## Logs

- **Where they go:** every container logs to Docker's `json-file` driver,
  20 MB × 5 files per container.
- **Reading them:**
  `docker compose -f docker-compose.production.yml logs -f api` (or `web`,
  `caddy`, `postgres`, `migrate`). Caddy writes JSON access logs.
- **Ship them centrally (required under PCI DSS 10.5.1):** keep 12 months,
  the last 3 immediately searchable. Add `docker-compose.syslog.yml` with
  `SYSLOG_ADDRESS` (for example `tcp+tls://siem.example.com:6514`) to send
  every container's logs to your syslog collector or SIEM. The local
  json-file copies (about 100 MB per container) are then not kept.
- **Database activity:** PostgreSQL logs every connection and
  disconnection, and every statement of the owner role (migrations and
  one-off tasks; see "First install", step 5). The application's roles are
  not statement-logged; their actions are in the audit trail.
- **The API roles' passwords and these logs.** The migration step sets the
  passwords of `trustline_app` and `trustline_platform` on every run. It
  sends them as SCRAM verifiers (`apps/api/src/database/role-passwords.ts`),
  so the log shows the verifier and never the password. **Releases before
  this one sent them in plain text**, so database logs from those releases
  (and the SIEM, if they were shipped) hold both passwords. To change them:
  1. Write a new password into the URL in `secrets/database_url_app` and
     `secrets/database_url_platform` by hand: letters and digits, 40
     characters, for example from
     `openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 40`.
     `generate-secrets.sh` never overwrites a file.
  2. Run `docker compose -f docker-compose.production.yml --env-file .env.production up -d --force-recreate migrate api`.
     The migration step sets the new passwords and the API reconnects with
     them.
  3. Keep the new values in your secret store, and treat the old log copies
     as holding expired passwords.

  The passwords must be printable ASCII: the migration step refuses any
  other rather than guess how PostgreSQL would normalise it.
- **In the application:** the audit trail itself is inside the
  application (signed daily checkpoints), separate from these logs.

## Security checklist

- [ ] **TLS only.** Caddy redirects HTTP to HTTPS, sends HSTS and accepts
  TLS 1.2+. Nothing else is published (`docker compose ps` shows ports on
  `caddy` only).
- [ ] **The database is not exposed.** There is no `ports:` on `postgres`,
  and the host firewall allows 80, 443 and administrators' SSH only.
- [ ] **Secrets.**
  - Secrets live in `secrets/` (folder 0700, root only; git-ignored) and in
    your secret store. None are in `.env.production`, git, images, tickets
    or chat.
  - Containers get them as Docker secrets, each only its own. Check:
    `docker inspect trustline-api-1` shows `*_FILE` names, no values.
  - The scripts read only the settings they need from `.env.production`.
  - Images bake in no secrets. `docker history` shows none.
- [ ] **`NODE_ENV=production`.** It is set in the API image and in compose.
  In production the API refuses to start without valid
  `AUDIT_SIGNING_KEY`, `EXPORT_SIGNING_KEY`, `EXPORT_STORAGE_KEY` and
  `EXPORT_STORAGE_DIR`.
- [ ] **The redaction register's key** (security review 41, M1;
  `docs/deployments/card-data-purge.md`, 5.3). Its own Ed25519 pair,
  never the checkpoints' key. Make it as `azure/bootstrap.sh` does, in a
  private folder:

  ```bash
  umask 077
  work=$(mktemp -d) && chmod 0700 "$work"
  openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A > "$work/redaction.b64"
  openssl base64 -d -A < "$work/redaction.b64" | openssl pkey -inform DER -pubout -outform DER | openssl base64 -A; echo
  ```

  - The second line prints the public key: put it in
    `AUDIT_REDACTION_PUBLIC_KEYS` in `.env.production` (comma-separated
    with any older one still to be checked) and restart the API.
  - `"$work/redaction.b64"` is the private key: keep it in your secret
    store, then `shred -u "$work/redaction.b64" && rmdir "$work"`. It is given only to a run of the redaction
    job, as `AUDIT_REDACTION_KEY`, never to the API, never as a file in
    `secrets/`, and never to whoever holds the checkpoints' key alone.
  - To rotate: make a new pair, add its public key, keep the old one. To
    retire a key, add its id to `AUDIT_REDACTION_RETIRED_KEY_IDS` and keep
    its public key: its rows still hold. **Never remove a redaction public
    key while rows it signed are kept** (security review 43, decision 1): a
    key id retired without its public key is refused, and every redaction it
    signed becomes a break. Until a cut-off per retired key exists (review
    43, S4), retiring a key is not a response to its compromise: a retired
    key still checks rows signed after it was retired. Each key's id is shown at
    `/api/v1/audit/keys`, under `redactionKeys`.
  - Known gap: Compose has no runner for the redaction job yet
    (`card-data-purge.md`, 5.3).
- [ ] **`TRUST_PROXY_HOPS`** is `1` with Caddy alone, or `2` with a load
  balancer in front that adds its entry. Confirm with the 61-request
  check.
- [ ] **Mail.**
  - `SMTP_*` points to your mail service on port 587 with STARTTLS.
    Certificates are always verified.
  - Set SPF, DKIM and DMARC for `MAIL_FROM_ADDRESS`.
  - Until mail is set, emails wait in the outbox and the API log says so.
- [ ] **AI off.** `AI_PROVIDERS=fake` (the default) never contacts a
  provider. Switch it on only after the AI decision: provider, region and
  data processing agreement.
- [ ] **Unprivileged containers.**
  - The containers run as non-root users, with no Linux capabilities,
    `no-new-privileges`, and read-only root filesystems (API and web).
  - The PDF browser runs in its own container, without its own sandbox
    (`PDF_BROWSER_NO_SANDBOX=1`), because container runtimes do not allow
    the user namespaces it needs. That container has no network, no secret
    and no identity, and refuses any page holding a script, frame or
    embedded object. (Chromium's `--blink-settings=scriptEnabled=false`
    stops `--print-to-pdf` from printing at all in Chromium 156, so it
    cannot be used; the pages' own policy allows no script.)
  - Caddy keeps only `NET_BIND_SERVICE`. PostgreSQL keeps only what its
    entrypoint needs to own its data and switch to the `postgres` user.
- [ ] **Updates.** Patch the host OS. Rebuild the images **monthly**, with a
  new base digest, for Node, Chromium and Debian security fixes (PCI DSS
  6.3.3); sooner for a Chromium security release.
- [ ] **Outbound allow-list** at the host firewall: the SMTP host and port,
  and the AI provider only if AI is on.
- [ ] **Log shipping** to the SIEM, kept 12 months (`docker-compose.syslog.yml`).
- [ ] **Backups** are encrypted, copied off-site and restore-tested.
- [ ] **Admin portal accounts** belong to named people only. The portal has
  no second factor yet: restrict `/en/platform` by IP in the `Caddyfile`
  if you can.

## Known limitations

- **Domain:** the product is built for hospitals (incidents with harm
  levels and sentinel events, accreditation JCI/CBAHI). It runs for any
  organization, but the wording and some fields assume healthcare.
- **Existing installations** (before evidence attachments): run
  `./scripts/generate-secrets.sh` once more; it writes only the new
  `attachment_storage_key` and keeps every other secret.
- **Existing installations** (before two-factor sign-in): the same, for
  `two_factor_key`. Until it exists, administrators cannot sign in
  (503 `two_factor_unavailable`). Changing it later voids every enrolment.
- **Malware scanning of attachments** is off in compose (`ATTACHMENT_SCAN=none`;
  files are marked "not scanned"). Scanning needs Azure Blob with Defender
  for Storage (see `azure/README.md`).
- **Single instance:** there is no high availability for the API. A restart
  takes seconds and the database volume survives it.
- **Image size:** the API image is about 530 MB, the PDF renderer about
  1.5 GB (most of it Chromium), the web image about 460 MB.
