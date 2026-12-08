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

## A client from a people file

The fintech demonstration seed (`apps/api/src/database/seed-fintech.ts`)
can build its story (a PCI DSS programme in use: incidents, risks,
documents, the compliance calendar, providers, the PCI inventory) for a
client of your own, with the people who will look at it.

**Its records are invented.** Only the company's name and the people come
from the file. Every incident, risk, approval, signature, acknowledgement
and review is the story's, recorded and signed under the names of the
people who play its parts. None of them did any of it. Say so to them
before they look.

1. **Write the people file outside the repository.** Copy
   `apps/api/src/database/fintech-client.example.json` there. A people file
   or passwords file inside the repository is refused unless git ignores it
   (`*.client.json`, `*client-passwords*`), and so is any path inside it
   when git cannot be asked. Fields:
   - `slug` (3 to 40 lowercase letters, digits, hyphens; not a demo
     client's), `company` (`{ "en": "Name" }`), `domain` (every email must
     be at it), `timeZone` (IANA, optional, UTC if left out), `languages`
     (optional, only `["en"]`: the client works in English only).
   - `people`: each with `key`, `name`, `email`, `jobTitle`, `plays` (story
     keys: `admin`, `samir`, `leila`, `tomas`, `jonas`, `priya`, `marco`,
     `farah`, `nour`, `elena`), optional `roles` (built-in roles by code or
     English name, for the whole organization, such as `administrator`),
     and `signIn` (`password` or `invite`). Every story key is played by
     exactly one person; one person may play several, and holds the roles
     of each part plus their `roles`.
   - A file that does not hold is refused before anything is built, each
     problem named by its field; values are never repeated.
2. **Run** `pnpm db:seed -- --fintech-client <path.json> --fintech-client-passwords <path>`
   with absolute paths.
   - Each `password` person gets a password of their own, written only to
     the passwords file (mode 0600). It is never printed, and an existing
     file is never overwritten. It is written before anything else changes.
   - `FINTECH_CLIENT_PASSWORD` is refused: one password for several people
     would let one sign in as another.
   - Add `--reset-fintech` to remove that client and build it again. Only a
     client this seed made is ever removed (its first audit entry names the
     seed and no member of Trustline's staff).
3. **On the demo server**, run
   `sudo bash /opt/trustline/current/deploy/demo-server/trustline/seed-client.sh <name> [--reset]`
   (the scripts under `deploy/demo-server/` are kept without the executable
   bit, so always with `sudo bash`). It runs the seed as `seed-demo.sh`
   does, with the API's secrets, and
   keeps its files on the host in `/opt/trustline/clients` (root only,
   0700), mounted into the container:
   - put the people file at `/opt/trustline/clients/<name>.client.json`
     first;
   - the seed writes `<name>-client-passwords.txt` and `<name>-seed.log`
     beside it, mode 0600. Give each person their own password, then move
     the passwords file away: the next run refuses to overwrite it.
4. **What the people find:**
   - `password` people sign in with their password and set up their own
     authenticator at their first sign-in, if their roles require
     two-factor sign-in.
   - `invite` people have no password, no session and no two-factor
     enrolment. Invite them from **Users** (the invitation link is shown to
     the administrator, not emailed).
   - Nobody keeps a session or a two-factor enrolment the build made. Those
     resets, the invited status and the email switch are audited with no
     person as their actor: the seed did them, not the client's
     administrator.
   - **The client's email is off** from the moment it is made, and left
     off. Emails the build queued are marked skipped, and nothing is sent to
     its people. Switch email on in **Settings** when they should start
     receiving it.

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
- A release can need a secret file the installation does not have yet
  (`mail_credentials` since per-client mail delivery, `ai_credentials`
  since AI credentials moved to a file). Run
  `./scripts/generate-secrets.sh` before `up`: it writes only the files
  that are missing and keeps every other one as it is.

## Clients' own mail connections

A client can send its email through a mail service of its own, with its own
sender address, instead of the deployment's `SMTP_*` (docs/specs/email.md,
"Per-client mail delivery"). Trustline staff add the connection in the admin
portal (`/api/v1/platform/mail/connections`) and choose it for the client
(`/api/v1/platform/tenants/<id>/mail`). The connection names the variable its
password or API key is in, `MAIL_CREDENTIAL_<NAME>`. The key itself is never
typed into the portal; it goes on the host:

1. Make the key at the mail service. For SendGrid: an API key with the
   "Mail Send" permission only, and the client's domain authenticated
   (SPF and DKIM) for the sender address the client will use.
2. Add one line to `secrets/mail_credentials` (made empty by
   `generate-secrets.sh`; the folder is root only). Typed, so that the key
   is in no shell history:

   ```bash
   sudo sh -c 'cat >> secrets/mail_credentials && chmod 0444 secrets/mail_credentials'
   MAIL_CREDENTIAL_CLIENT_A_SENDGRID=<the API key>
   ```

   (then Enter and Ctrl-D). One `MAIL_CREDENTIAL_<NAME>=<value>` per line,
   `<NAME>` in capitals, digits and `_`; `#` lines are comments. Any other
   line stops the API at start, naming its line number only. Keep a copy in
   your secret store.

   **The host the credential belongs to.** The API sends a credential to
   one host only. A SendGrid key needs nothing more: its host is
   `smtp.sendgrid.net`. For any other SMTP service, add a second line with
   the host, exactly as the connection will name it:

   ```bash
   MAIL_CREDENTIAL_CLIENT_B_RELAY=<the password>
   MAIL_CREDENTIAL_CLIENT_B_RELAY_HOST=smtp.relay.example
   ```

   Without that line, or with a connection that names another host, the
   connection does not log in or send (`credential_host_mismatch`). This
   stops anyone with portal access from sending a client's key to a server
   of their own. Each variable can be named by one connection only.
3. Restart the API: `docker compose -f docker-compose.production.yml
   --env-file .env.production up -d api`. The variables are read when it
   starts.
4. In the portal, create the connection with that variable's name. It
   shows `credentialsPresent: true`. "Verify" logs in without sending;
   then set the client's sender and send a test message to an address you
   read.
5. Allow the API out to the service's SMTP host and port at the host's
   firewall (`smtp.sendgrid.net`, 587, for SendGrid): see "Outbound
   allow-list".

A connection's host must be on the internet: a name with a dot, or a public
address. Hosts on the server's own networks (`postgres`, `10.x`, `127.x`,
`169.254.x`, `.localhost`) are refused (`host_not_allowed`), checked again
on every connection. `MAIL_CONNECTIONS_ALLOW_PRIVATE_HOSTS=true` lifts this
for development only; it is ignored in production.

Clients' own connections send even when `SMTP_HOST` is not set, as long as
`WEB_BASE_URL` and `EMAIL_LINK_SECRET` are (their links and unsubscribe
signatures need them). While a connection's variable is missing, or the
service refuses its login, only that connection's clients wait; the API log
says which connection, never the key. To rotate a key: change the line,
restart the API, then revoke the old key at the service.

## AI connections' credentials

AI is off until `AI_PROVIDERS=real` is set in `.env.production` (the API
runs as production, so `real` takes effect). Trustline staff add the
provider connection in the admin portal (`/api/v1/platform/ai/connections`)
and choose it for the client (`/api/v1/platform/tenants/<id>/ai`). The
connection names the variable its key is in; the key itself is never typed
into the portal. It goes on the host, in one file for every connection:

1. Make the key at the provider. For the Anthropic API: a key in a
   workspace of its own for this deployment, with a spending limit.
2. Add one line to `secrets/ai_credentials` (made empty by
   `generate-secrets.sh`; the folder is root only). Typed, so that the key
   is in no shell history:

   ```bash
   sudo sh -c 'cat >> secrets/ai_credentials && chmod 0444 secrets/ai_credentials'
   AI_CREDENTIAL_ANTHROPIC_CLIENT_A=<the API key>
   ```

   (then Enter and Ctrl-D). One line per connection, named for its kind:
   `AI_CREDENTIAL_ANTHROPIC_<NAME>=<value>` for the Anthropic API,
   `AI_CREDENTIAL_BEDROCK_<NAME>=<value>` for Amazon Bedrock (a Bedrock API
   key, or `ACCESS_KEY_ID:SECRET_ACCESS_KEY[:SESSION_TOKEN]`). `<NAME>` in
   capitals, digits and `_`, the whole name at most 64 characters; `#`
   lines are comments. Any other line, including an `AI_CREDENTIAL_<NAME>`
   of no kind, stops the API at start, naming its line number only. Keep a
   copy in your secret store.

   **Where the key can go.** A connection can name only a variable of its
   own kind (400 `credential_env_mismatch`, and checked again before every
   call), and neither kind has a host to set: the Anthropic adapter always
   calls `https://api.anthropic.com`, the Bedrock adapter
   `https://bedrock-runtime.<region>.amazonaws.com` for an Amazon region
   code. Neither reads a base URL from the environment. So no one with
   portal access can send a key to a server of their own.
3. Restart the API: `docker compose -f docker-compose.production.yml
   --env-file .env.production up -d api`. The file is read when it starts.
4. In the portal, create the connection with that variable's name. It
   shows `credentialsPresent: true`; "Test" makes one small call.
5. Allow the API out to the provider's host on TCP 443 at the host's
   firewall (`api.anthropic.com`): see "Outbound allow-list".

To rotate a key: change the line, restart the API, then revoke the old key
at the provider. The older way, one secret per credential as
`AI_CREDENTIAL_<KIND>_<NAME>_FILE`, still works; a variable set that way, or
directly, wins over the file's line.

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
  - To rotate: make a new pair, add its public key, keep the old one.
    **Never remove a redaction public key while rows it signed are kept**
    (security review 43, decision 1): a key id retired without its public
    key is refused, and every redaction it signed becomes a break. Each
    key's id is shown at `/api/v1/audit/keys`, under `redactionKeys`, with
    `retired` and its cut-off, `retiredAt`.
  - To retire a key (security review 43, S4), write it in
    `AUDIT_REDACTION_RETIRED_KEY_IDS` as `<key id>@<moment>`, the moment in
    ISO 8601 with its zone
    (`ed25519-0123456789abcdef@2026-12-08T10:00:00Z`; comma-separated for
    several), keep its public key, and restart the API.
    - The retired key signs nothing new, and still checks a row only if
      the row's own entry in the client's trail (`audit_entry_redacted`)
      lies under a signed checkpoint made at or before that moment. A row
      it signs later is a break (`content_changed`) on the next check,
      whatever time the row itself claims.
    - Routine: a moment after every client's nightly check that followed
      the key's last redaction (a day after its last use is enough; a
      moment still to come is accepted).
    - After a compromise: the last moment the key was known to be safe. A
      redaction made after a client's last checkpoint before that moment
      cannot be told from a forged one and becomes a break: compare each
      with its purge record. There is no way yet to accept such a row
      again.
    - A bare key id with no cut-off, while its public key is listed, or a
      cut-off that cannot be read: the API does not start, and says why.
    - Keep `AUDIT_PREVIOUS_PUBLIC_KEYS` complete: a checkpoint whose key
      is no longer known anchors nothing.
  - To run the redaction job (`card-data-purge.md`, 5.3; **not for
    production yet**, see there), bring the private key from your secret
    store into a private folder for the run:

    ```bash
    umask 077
    work=$(mktemp -d) && chmod 0700 "$work"
    # put the private key (base64 DER, one line) in "$work/redaction.b64", then:
    ./scripts/redact-audit-entry.sh "$work/redaction.b64" <client id> <seq> description.en \
      "[card data removed, INC-2026-00042]" \
      "<who at the client ordered it, and how>" "<reason, with the incident reference>"
    shred -u "$work/redaction.b64" && rmdir "$work"
    ```

    - It runs once in the migration service's container (the owner's URL,
      the data network, nothing of the API's), with the key given by name
      only, and the container is removed. The API may stay up.
    - With an override file (the demo server), set `COMPOSE_OVERRIDE` as
      for the other scripts.
    - The operator recorded is your login on the server, or
      `REDACT_OPERATOR` if you set it. Unlike Azure, nothing outside the
      server records who ran it: keep the shell's own record (auditd, or
      the session log) as long as purge records.
    - Not run against a deployment: rehearse it on a restored copy first.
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
  data processing agreement. Keys go in `secrets/ai_credentials` ("AI
  connections' credentials").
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
  (503 `two_factor_unavailable`), and the API does not start. Changing it
  later locks every enrolled person out (their codes and recovery codes stop
  being accepted) until the old value is put back: rotating to a new key is
  not built yet.
- **Malware scanning of attachments** is off in compose (`ATTACHMENT_SCAN=none`;
  files are marked "not scanned"). Scanning needs Azure Blob with Defender
  for Storage (see `azure/README.md`).
- **Single instance:** there is no high availability for the API. A restart
  takes seconds and the database volume survives it.
- **Image size:** the API image is about 530 MB, the PDF renderer about
  1.5 GB (most of it Chromium), the web image about 460 MB.
