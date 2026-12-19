# The demo server

A Hostinger VPS that shows Trustline to prospects at
**https://trustline.clinova.me**. It holds **made-up data only**: the
fictional hospitals and the fictional fintech client of `pnpm db:seed`, and
any client made here with `seed-client.sh`, whose people file must hold
invented people only. No real hospital, patient, person or company data goes
on it, ever, and no real person is given an account on it.

**This server is not fit for a real client, and not for a pilot.** Its
backups are on the same disk and are not encrypted, the staff portal has a
password only, and a mail or AI key put here (below) is a real key on a
demonstration host: use one made for the demonstration, limited at its
provider, with a sender address of Trustline's own, never a client's
production key or domain. A real pilot needs, first: the staff portal
closed to the internet (not done here, by the owner's decision: see "The
admin portal"), encrypted
off-site backups (written, see "Off-site copies", and not yet set up on
the server), and the owner's decision. Until then it runs on a
deployment built from `deploy/README.md`, not here. `seed-client.sh`,
`add-mail-key.sh` and `add-ai-key.sh` say the same at their top.

It is built to take more apps later: one PostgreSQL server and one Caddy are
shared, and each app gets its own database, login, networks and site.

| | |
|---|---|
| Host | Hostinger VPS, Paris, Ubuntu 26.04 LTS, 2 vCPU, 8 GB, 96 GB disk, 2 GB swap |
| Address | `189.105.53.53`; DNS (Cloudflare): `trustline.clinova.me` A record to it, **DNS only** (grey cloud), no AAAA |
| Log in | `ssh -i $env:USERPROFILE\.ssh\trustline deploy@189.105.53.53` (key only) |
| Code | branch `claude/wonderful-mendel-bb1urc`, sent from a PC as a `git archive`; the server has no GitHub access |
| Files in git | `deploy/demo-server/` (everything below); secrets are on the server only |

## What runs

```
internet ─80/443─▶ caddy ─(trustline-edge)─▶ trustline web ─(app)─▶ api ─(trustline-db)─▶ postgres
                   (platform)                (trustline project)          └ pdf (no network)
```

- **Host:** ufw allows 22, 80 and 443 (TCP, and UDP 443 for HTTP/3) in,
  anything out. fail2ban bans an address for an hour after 5 failed SSH
  logins in 10 minutes. Automatic security updates are on, with **no
  automatic reboot**: check `/var/run/reboot-required` now and then.
- **SSH:** key only, user `deploy` only (`/etc/ssh/sshd_config.d/10-hardening.conf`).
  Root cannot log in over SSH and no password is accepted. `deploy` has sudo
  without a password, so releases can be piped in over SSH. Stated plainly:
  whoever holds `deploy`'s SSH key, the Hostinger account, or the right to
  push to the deployed branch is root on this host. Keep the key private,
  and turn on two-factor sign-in for the Hostinger account. If the key is
  lost, Hostinger's browser console still reaches the server.
- **Docker** Engine and the compose plugin from Docker's own apt repository.
  `deploy` is not in the `docker` group: use `sudo docker …`.
- **Shared services**, `/opt/platform` (root only), compose project
  `platform` (`deploy/demo-server/platform/compose.yml`):
  - **PostgreSQL 16.16**, data on the volume `platform_postgres-data`. It
    publishes no port and sits only on internal networks, so neither the
    internet nor the host's other containers reach it. Its superuser
    password is `POSTGRES_SUPERUSER_PASSWORD` in `/opt/platform/.env`
    (0600), given to the container as a Docker secret.
  - **Caddy 2.11**, the only service with public ports: HTTPS certificates
    from Let's Encrypt, HTTP redirected to HTTPS, one site file per app in
    `/opt/platform/sites/`. The demo is marked `noindex`.
  - Per app, two **internal** networks made here: `<app>-db` (the app and
    PostgreSQL) and `<app>-edge` (its web front and Caddy).
- **Trustline**, `/opt/trustline`, compose project `trustline`: Trustline's
  own `deploy/docker-compose.production.yml` with
  `deploy/demo-server/trustline/compose.demo.yml` on top, which leaves out
  Trustline's own PostgreSQL and Caddy and joins the platform's networks.
  Everything else is the production setup: Docker secrets, unprivileged
  read-only containers, the PDF renderer with no network,
  `TRUST_PROXY_HOPS=1`, AI off unless `.env.production` says
  `AI_PROVIDERS=real`, no deployment-wide mail (emails wait in the outbox
  unless a client has a mail connection of its own). The API is on the
  `outbound` network, for one client's SendGrid and Anthropic key; the
  host lets it out on DNS and TCP 443, 465 and 587 only (see "The API's way
  out").

| Where | What |
|---|---|
| `/opt/trustline/releases/<rev>` | the code of the three newest releases (readable by `deploy`) |
| `/opt/trustline/current` | link to the release running |
| `/opt/trustline/.env.production` | settings, no secrets (0600) |
| `/opt/trustline/secrets/` | the secrets, one file each (folder 0700, root only) |
| `/opt/trustline/demo-sign-in.txt` | the demo sign-ins the seed made (0600) |
| `/opt/trustline/platform-admin.txt` | the admin portal sign-in (0600) |
| `/root/deploy-desktop-password.txt` | `deploy`'s password, for the remote desktop (0600) |

Read any of them with `sudo cat <file>` over SSH. None is ever printed by
the scripts, committed, or sent anywhere.

### Trustline's database

Trustline has its own database `trustline` and login `trustline`, made by
`/opt/platform/bin/new-app-db.sh`:

- `trustline` owns the database and runs the migrations. It is **not** a
  superuser and cannot create databases. It has `CREATEROLE`, which the
  migrations need. In PostgreSQL 16 that lets it change only the roles it
  holds ADMIN on (its own two), but it can also **create new roles**.
  `new-app-db.sh` therefore refuses a role that someone else already
  holds, so no app can claim another app's role names in advance.
- `trustline_app` (row-level security) and `trustline_platform` (admin
  portal) are made beforehand as roles that cannot log in. `trustline`
  holds ADMIN on them, so it can set their passwords and settings, and
  could grant itself either role. The migration step gives them their
  passwords from the secrets, as on any installation.
- It may set `session_replication_role` (`--replication-role`: `GRANT SET
  ON PARAMETER`, nothing else), which removing one client's rows needs:
  the seed's `--reset` and the portal's client deletion. It owns the
  tables and their triggers already, so this gives it nothing new. Without
  it they refuse, removing nothing, and say what to run.
- Every statement the owner makes is logged (`log_statement=all`), as
  Trustline's own compose does. The migration step's `ALTER ROLE … PASSWORD`
  carries the SCRAM verifier, never the password
  (`apps/api/src/database/role-passwords.ts`). The first release on this
  server still sent them in plain text; both passwords were changed once
  the fix was installed, so the old log lines hold expired ones.
- Nobody else may connect to `trustline` (CONNECT is taken from PUBLIC).
  No app login may connect to the `postgres` or `template1` databases.

## The information page

Prepared on 19 December 2026, **not switched on yet**. Until it is, the app
stays at https://trustline.clinova.me as described below.

Once switched:

| Address | What it serves |
|---|---|
| https://trustline.clinova.me | the public information page, `landing/` in the repository, served by Caddy from `/opt/platform/www/trustline` |
| https://app.trustline.clinova.me | the Trustline app (sign-in, the admin portal, the API) |

Old links to the app (`/en/...`, `/ar/...`, `/fr/...`, `/api/...`) on the
main address are redirected (308) to the same path on `app.`, so sign-in
links, public report links and their QR codes keep working. Sessions are
per address, so everyone signs in again once.

`release.sh` copies `landing/` for every release (`trustline/landing.sh`);
to update only the page: `sudo /opt/trustline/landing.sh /opt/trustline/current/landing`.

### Switching on

In this order, so the app is never without an address:

1. **DNS** (Cloudflare, zone `clinova.me`): add an `A` record `app.trustline`
   to `189.105.53.53`, **DNS only** (grey cloud), no AAAA. Wait until
   `nslookup app.trustline.clinova.me` answers with that address.
2. **Release** the commit with `landing/` (from the PC, as in "Updating to a
   newer commit"). This installs `/opt/trustline/landing.sh` and copies the
   page to `/opt/platform/www/trustline`. Nothing visible changes yet.
3. **Caddy**: copy `deploy/demo-server/platform/compose.yml` and
   `deploy/demo-server/platform/sites/trustline.caddy` from that release over
   the ones in `/opt/platform`, then recreate Caddy so it gets the `www`
   folder:

   ```bash
   sudo cp /opt/trustline/current/deploy/demo-server/platform/compose.yml /opt/platform/compose.yml
   sudo cp /opt/trustline/current/deploy/demo-server/platform/sites/trustline.caddy /opt/platform/sites/trustline.caddy
   cd /opt/platform && sudo docker compose up -d caddy
   sudo docker compose logs --tail 50 caddy    # a certificate obtained for app.trustline.clinova.me
   ```

   If `/opt/platform/compose.yml` on the server differs from the repository's
   (check with `sudo diff` first), add only the `./www:/srv/www:ro` line to
   Caddy's volumes instead of copying the file.

   From here the page is at the main address and the app at `app.`.
4. **The app's own address**, used in the links its emails carry: in
   `/opt/trustline/.env.production` set
   `TRUSTLINE_DOMAIN=app.trustline.clinova.me`, then restart:

   ```bash
   sudo sed -i 's/^TRUSTLINE_DOMAIN=.*/TRUSTLINE_DOMAIN=app.trustline.clinova.me/' /opt/trustline/.env.production
   cd /opt/trustline/current/deploy && sudo docker compose -f docker-compose.production.yml -f demo-server/trustline/compose.demo.yml --env-file .env.production up -d
   ```

5. **Check**:

   ```bash
   curl -sI https://trustline.clinova.me | head -1                       # 200
   curl -sI https://trustline.clinova.me/en/login | grep -i location      # https://app.trustline.clinova.me/en/login
   curl -s https://app.trustline.clinova.me/api/v1/health                # ok
   ```

   Then sign in once at https://app.trustline.clinova.me/en/login and open
   the admin portal at https://app.trustline.clinova.me/en/platform.
6. Update the addresses in this file ("Signing in to the demo" and below),
   and anything already sent out with the old sign-in address still works
   through the redirect.

**Going back:** copy `sites/trustline-app-only.caddy.previous` over
`/opt/platform/sites/trustline.caddy` (without its first three comment
lines it is the old file exactly), reload Caddy
(`cd /opt/platform && sudo docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`),
and set `TRUSTLINE_DOMAIN` back to `trustline.clinova.me`, then restart as
in step 4. The `app.` record can stay.

## Signing in to the demo

- **Hospital screens:** https://trustline.clinova.me/en/login, organization
  `showcase`: the fictional showcase hospital, with the richest data. The
  people are `<first name>@showcase.invalid` and all share one password,
  kept in `/opt/trustline/demo-sign-in.txt`. With the password alone:
  - `sara` (director of nursing, department manager)
  - `hana` (medical director, approving authority and committee chair)
  - `youssef` (staff nurse, reporter)
  - `tarek`, `walid` and `rima` (reporters)
- **Two-factor sign-in** is required in production for anyone who manages
  users, roles, settings or compliance, or reads the audit log. Of the demo
  people, that is:
  - `admin`, `rami` and `layla` in `showcase`;
  - `admin`, `leila` and `tomas` in `fintech-demo`.

  The seed enrolled them. Their authenticator setup links are in the same
  file: add one to an authenticator app before showing that person. Their
  recovery codes were not kept, so a lost authenticator means another
  administrator resets it.
- **Fintech client:** organization `fintech-demo`, people
  `<name>@fintech-demo.invalid`, same file and password. Its seed shows the
  PCI features with invented records: control checks with their earlier
  cycles and evidence files, providers with their reviews, the PCI
  inventory, and records under every requirement of the PCI DSS evidence
  view. A server seeded before 8 December 2026 shows them only after
  `seed-demo.sh --reset-fintech` has been run once: see "What is left".
- **Admin portal** (Trustline's own staff side):
  https://trustline.clinova.me/en/platform, the account in
  `/opt/trustline/platform-admin.txt`.

## Updating to a newer commit

From the repository on the PC, after the commit is on the branch:

```powershell
git -c core.autocrlf=false archive --format=tar.gz claude/wonderful-mendel-bb1urc | ssh -i $env:USERPROFILE\.ssh\trustline deploy@189.105.53.53 "sudo /opt/trustline/release.sh $(git rev-parse --short claude/wonderful-mendel-bb1urc)"
```

`release.sh` unpacks the release beside the others, builds the images,
**backs the databases up**, switches `current`, and starts it. The migration
step runs before the new API. Expect a minute without service. If the new
release misbehaves, go back to one of the two kept before it:

```powershell
ssh -i $env:USERPROFILE\.ssh\trustline deploy@189.105.53.53 "ls /opt/trustline/releases; sudo /opt/trustline/release.sh --switch <revision>"
```

A migration is not undone by going back. If one has to be, restore the
backup taken just before the release (see below).

`core.autocrlf=false` matters: this repository is checked out on Windows
with CRLF line endings, which break the shell scripts in a Linux image.

### Operating Trustline

On the server, as `deploy`:

```bash
cd /opt/trustline/current/deploy
alias tl='sudo docker compose -f docker-compose.production.yml -f demo-server/trustline/compose.demo.yml --env-file .env.production'
tl ps                     # migrate Exited (0); api, web, pdf healthy
tl logs -f api            # or web, pdf, migrate
tl restart api
curl -s https://trustline.clinova.me/api/v1/health
```

PostgreSQL and Caddy: `cd /opt/platform && sudo docker compose ps` (or
`logs -f caddy`). After editing a site file:
`sudo docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`.

Rebuild the images monthly (Node, Chromium and Debian fixes): run the
update command above for the same commit; it builds again.

### The admin portal

The staff portal sees every client's settings, mail and subscription, and
signs in with a password only, no second factor. On this server it is
**open to the internet**, at https://trustline.clinova.me/en/platform,
like the rest of the demo: anyone may reach its sign-in page, and the
password is all that stands in front of it.

This is the owner's decision of 10 December 2026. Security review 45
(finding M2) asked for the portal to be closed to the internet, and a rule
for it was written (404 from outside, an SSH tunnel on port 8081, named
addresses in `PLATFORM_ALLOWED_IPS`); it was never put on the server, and
was taken out of the repository on that day. The finding stays open, as an
accepted risk of a demonstration server. It is one of the reasons this
server is not fit for a real client or a pilot.

What limits the risk meanwhile: a long password made on the server
(`/opt/trustline/platform-admin.txt`, root only), the account's lock for
15 minutes after repeated wrong passwords, and made-up data. To close the portal again, the rule is in the
repository's history: commit `f731f67c`,
`deploy/demo-server/platform/sites/trustline.caddy` and `compose.yml`.

### Demo data

`sudo bash /opt/trustline/current/deploy/demo-server/trustline/seed-demo.sh`
runs `pnpm db:seed` once,
against the server's database, with the API's own secrets. It writes the
demo people's password and their two-factor setup links to
`/opt/trustline/demo-sign-in.txt`. Running it again leaves the fictional
clients as they are. To build the showcase hospital or the fintech client
again from scratch, pass `--reset-showcase` or `--reset-fintech` to the same
script (see `apps/api/scripts/seed-showcase.mjs`). This deletes that demo
client's data only, and needs the database superuser, so ask first. The
evidence files the seed attaches are moved into the API's
`trustline_attachments` volume and given to the API's user when it ends.

### A client's own mail connection

A client can send through its own mail service (SendGrid, say) with its own
sender address, while the others keep the outbox (docs/specs/email.md,
"Per-client mail delivery"). The key lives on the server only, beside the
other secrets; it is never typed into the admin portal.

On this server the "client" is a made-up one, and the key one made for the
demonstration: a restricted key (mail send only) of an account of
Trustline's own, with a sender on a domain of Trustline's own. Never a real
client's key or domain: whoever got into this host could send as it. In
production a connection must have a login (`login_required`), so every
connection here names a credential.

1. `release.sh` makes `/opt/trustline/secrets/mail_credentials` (empty,
   root only) if it is missing. Add the key to it, typed so that it is in no
   shell history:

   ```bash
   sudo sh -c 'cat >> /opt/trustline/secrets/mail_credentials'
   MAIL_CREDENTIAL_<NAME>=<the API key>
   ```

   then Enter and Ctrl-D. `<NAME>` in capitals, digits and `_`, e.g.
   `MAIL_CREDENTIAL_CLIENT_A_SENDGRID`. One line per connection. A SendGrid
   key needs nothing more. A credential for any other SMTP service also
   needs the host it belongs to, as the connection will name it, on a line
   of its own: `MAIL_CREDENTIAL_<NAME>_HOST=<host>`. Without it the API
   will not use the credential (`credential_host_mismatch`); see
   `deploy/README.md`, "Clients' own mail connections".
2. The API's way out: `compose.demo.yml` puts it on `outbound`, and the
   host's rule lets it reach port 587 (see "The API's way out"). Without
   the network the connection's check fails with `ECONNECTION`.
3. Restart the API so it reads the file: `tl up -d api` (alias above).
4. In the admin portal: add the connection (kind `sendgrid`, the variable's
   name), check that it shows the credential present and that "Verify"
   works, then set the client's sender (an address on its domain
   authenticated at SendGrid) and send a test message to an address you
   read.

`/opt/trustline/secrets` is not in the nightly backup. Its encrypted
off-site copy ("Off-site copies") takes the new key the next night. Keep
the key in your password manager as well.

### A client's own AI key

One client can use the real Anthropic API with a key of its own: here, a
key made for the demonstration, with a low spending limit at Anthropic,
never a real client's; only made-up data is sent with it. The key
lives on the server only, beside the other secrets; it is never typed into
the admin portal. `AI_PROVIDERS` is one switch for the whole API: once it
is `real`, no client gets the fake provider's sample answers any more, and
a client whose connection's key is not on the server gets `ai_unavailable`
(the connection fails with `credentials_missing`). Before switching, take AI off the other clients,
or leave them on a connection without a key knowingly.

1. `release.sh` makes `/opt/trustline/secrets/ai_credentials` (empty, 0444
   in the root-only 0700 folder) if it is missing. Add the key with the
   helper installed on the server (it is not part of a release):

   ```bash
   sudo bash /opt/trustline/add-ai-key.sh <NAME>
   ```

   It asks for the key without showing it and prints no secret.

   It writes one `AI_CREDENTIAL_ANTHROPIC_<NAME>=<the API key>` line into
   `/opt/trustline/secrets/ai_credentials` and leaves the file 0444, as the
   mail credentials' file is. `<NAME>` in capitals, digits and `_`, e.g.
   `AI_CREDENTIAL_ANTHROPIC_CLIENT_A`. Without the helper, the same by hand,
   typed so that the key is in no shell history:

   ```bash
   sudo sh -c 'cat >> /opt/trustline/secrets/ai_credentials && chmod 0444 /opt/trustline/secrets/ai_credentials'
   AI_CREDENTIAL_ANTHROPIC_<NAME>=<the API key>
   ```

   then Enter and Ctrl-D. Any line that is not
   `AI_CREDENTIAL_ANTHROPIC_<NAME>=…` or `AI_CREDENTIAL_BEDROCK_<NAME>=…`
   (or blank, or a `#` comment) stops the API at start; the log names the
   line number only, never what it holds. The key can go nowhere but
   `api.anthropic.com`: the Anthropic connection has no host to set, and a
   connection can only name a variable of its own kind (`deploy/README.md`,
   "AI connections' credentials").
2. Switch AI on: add `AI_PROVIDERS=real` to `/opt/trustline/.env.production`
   (`sudo nano`, or `echo 'AI_PROVIDERS=real' | sudo tee -a …`). Without it
   the API keeps answering with the fake provider whatever the file holds.
3. Make sure the host's egress rule is in place (below), then restart the
   API so it reads both: `tl up -d api` (alias above). `tl logs api` says
   "AI requests are answered by the configured providers".
4. In the admin portal: add an Anthropic connection naming the variable,
   check that it shows the credential present and that "Test" works, then
   choose it, with its models and allowances, for the client.

To take the key away: delete its line, restart the API, and revoke the key
at Anthropic. Keep a copy of the key in a secret store, as for mail.

### The API's way out

Compose cannot limit a network to some ports, so the host does it.
`compose.demo.yml` gives the `outbound` network's bridge the fixed name
`tl-outbound`; a rule in Docker's `DOCKER-USER` chain lets traffic leave
through it only for DNS (53) and TCP 443 (`api.anthropic.com`), 465 and 587
(`smtp.sendgrid.net`), and drops the rest. Only the API is on that network.
Anything the API sends to the host itself is not forwarded traffic, and ufw
already refuses it except on the public ports.

Put the rule in place **before** releasing a commit with `outbound` in
`compose.demo.yml`, so that the API is never out without it. As root
(`sudo -i`), once:

```bash
cat > /usr/local/sbin/trustline-egress.sh <<'EOF'
#!/bin/sh
# The Trustline API's way out (bridge tl-outbound): DNS, and TCP 443, 465
# and 587. Everything else leaving through that bridge is dropped.
set -e
iptables -N TRUSTLINE-EGRESS 2>/dev/null || iptables -F TRUSTLINE-EGRESS
iptables -A TRUSTLINE-EGRESS -p udp --dport 53 -j RETURN
iptables -A TRUSTLINE-EGRESS -p tcp -m multiport --dports 53,443,465,587 -j RETURN
iptables -A TRUSTLINE-EGRESS -j DROP
iptables -C DOCKER-USER -i tl-outbound ! -o tl-outbound -j TRUSTLINE-EGRESS 2>/dev/null ||
  iptables -I DOCKER-USER -i tl-outbound ! -o tl-outbound -j TRUSTLINE-EGRESS
EOF
chmod 0755 /usr/local/sbin/trustline-egress.sh

# Again after every boot and every Docker restart, which empty DOCKER-USER.
cat > /etc/systemd/system/trustline-egress.service <<'EOF'
[Unit]
Description=Limit the Trustline API's way out to DNS and TCP 443, 465, 587
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/trustline-egress.sh

[Install]
WantedBy=multi-user.target docker.service
EOF
systemctl daemon-reload
systemctl enable --now trustline-egress.service
```

Check it:

```bash
sudo iptables -S DOCKER-USER          # -A DOCKER-USER -i tl-outbound ! -o tl-outbound -j TRUSTLINE-EGRESS
sudo iptables -S TRUSTLINE-EGRESS
# After the release, from the API: 443 answers, 80 does not.
tl exec api node -e "fetch('https://api.anthropic.com').then(r => console.log('443 open', r.status), e => console.log('443', e.cause?.code))"
tl exec api node -e "const s = require('net').connect(80, 'example.com', () => { console.log('80 open: rule missing'); s.destroy() }); s.setTimeout(5000, () => { console.log('80 blocked'); s.destroy() }); s.on('error', (e) => console.log('80', e.code))"
```

This needs Docker's iptables firewall (the default): `sudo iptables -S
DOCKER-USER` must list the chain. The networks are IPv4 only, so no
`ip6tables` rule is needed. If compose says the `trustline_outbound`
network exists with other options (it was made before the bridge was
named), stop the API and remove it once: `tl stop api && sudo docker
network rm trustline_outbound`, then release again. To take the API off the
internet again, take `outbound` out of the API's networks in
`compose.demo.yml` and release; the rule can stay.

## Backups

- **Nightly** at 02:30 UTC (`platform-backup.timer`):
  `/opt/platform/bin/backup.sh` writes `/var/backups/platform/<UTC time>/`
  (root only):
  - every app database, as `pg_dump` custom format;
  - the roles, without passwords;
  - Trustline's `exports` and `attachments` volumes as tar files;
  - a checksum file.
- **Seven days** are kept. Every update makes one more, before migrating.
- **Off-site:** an encrypted copy of the newest backup, and of the secrets
  when they change, leaves right after (see "Off-site copies").
- **Restore test:** `sudo /opt/platform/bin/restore-test.sh` restores the
  newest backup into scratch databases and compares their tables and row
  counts with the live ones. It then drops the scratch databases and
  touches nothing else. Run it after any change to the backups, and monthly.
- `sudo systemctl list-timers platform-backup.timer` shows the next run,
  and `sudo journalctl -u platform-backup` the last ones.

**Restoring for real** replaces live data, so it is a decision, not a
routine. Stop Trustline (`tl stop api web`), then drop and recreate the
database as the superuser:

```bash
cd /opt/platform
sudo docker compose exec -T postgres psql -U postgres -c 'DROP DATABASE trustline WITH (FORCE)'
sudo sh -c 'bin/new-app-db.sh trustline --createrole --extra-role trustline_app --extra-role trustline_platform --log-statements --replication-role < /opt/trustline/secrets/postgres_owner_password'
sudo docker compose exec -T postgres pg_restore -U postgres --role=trustline -d trustline --exit-on-error --single-transaction < /var/backups/platform/<time>/trustline.dump
```

Always restore with `--role=<the app's owner>`, never plainly as
`postgres`. A dump can contain functions the app's owner wrote, which run
while the rows load. As the superuser, such a function could make its
owner a superuser of the whole cluster.

Then `tl up -d`. The migration step sets the roles' passwords again. Then
check the audit chain in the admin portal.

## Off-site copies

Every night, right after the backup, `/opt/platform/bin/offsite.sh`
(same `platform-backup.service`) sends away:

- `backups/backup-<time>.tar.age`: the newest backup folder, whole;
- `secrets/secrets-<time>.tar.age`: `/opt/trustline/secrets`,
  `/opt/trustline/.env.production`, the two sign-in files and
  `/opt/platform/.env`, **only when one of them changed** (a fingerprint
  of their contents is kept in `/var/lib/platform-offsite`).

Both are encrypted with [age](https://age-encryption.org) to a **public**
key only, in `/opt/platform/backup-recipients.txt`. The server can write
the copies but cannot read them. The private key lives on the PC and in a
password manager. **Lose the private key and every off-site copy is
lost with it.** The script refuses to run if a private key is in the
recipients file.

The destination is any [rclone](https://rclone.org) remote, set as
`OFFSITE_REMOTE` in `/opt/platform/.env`. The setup below uses
**Backblaze B2**: 10 GB free, then very cheap, and its Object Lock makes
an uploaded copy impossible to delete for a set time, even with the
server's own key. A thief on the server can't wipe the off-site copies.
The script itself never deletes anything there. The bucket's rules keep
and expire the copies.

Check a copy (monthly, and after any change): download the newest
`backup-*.tar.age`, and a `secrets-*.tar.age`, from the bucket (Backblaze
web page, Browse Files), then on the PC:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\demo-server\pc\Test-OffsiteBackup.ps1 -File $env:USERPROFILE\Downloads\backup-<time>.tar.age
powershell -ExecutionPolicy Bypass -File deploy\demo-server\pc\Test-OffsiteBackup.ps1 -File $env:USERPROFILE\Downloads\secrets-<time>.tar.age
```

The first decrypts, unpacks and checks every file against `SHA256SUMS`.
The second only lists the secrets, unless given `-Unpack`. Delete the
unpacked folder when done.

**Restoring on a new server** from these: build it as in "How it was
built", put the secrets back from the secrets copy (`tar -xf` from `/`
as root, after decrypting on the PC and copying over SSH), then restore
the database dump from the backup copy as in "Backups".

### Setting it up (once)

Each step is checked before the next. If something fails, stop: nothing
below changes what the demo serves.

1. On the PC, in the repository, with this change checked out, send the
   platform files to a scratch folder on the server:

   ```powershell
   git -c core.autocrlf=false archive --format=tar.gz HEAD deploy/demo-server/platform | ssh -i $env:USERPROFILE\.ssh\trustline deploy@189.105.53.53 "rm -rf /tmp/platform-new && mkdir /tmp/platform-new && tar -xzf - -C /tmp/platform-new"
   ```

2. Log in (`ssh -i $env:USERPROFILE\.ssh\trustline deploy@189.105.53.53`)
   and install the two scripts and the backup service. Until
   `OFFSITE_REMOTE` is set (step 6), `offsite.sh` says so and does
   nothing:

   ```bash
   n=/tmp/platform-new/deploy/demo-server/platform
   cd /opt/platform
   sudo install -m 0700 $n/bin/backup.sh $n/bin/offsite.sh bin/
   sudo install -m 0644 $n/systemd/platform-backup.service "$(systemctl show -P FragmentPath platform-backup.service)"
   sudo systemctl daemon-reload
   ```

3. On the PC, install age and make the key pair:

   ```powershell
   winget install FiloSottile.age
   mkdir $env:USERPROFILE\.trustline
   age-keygen -o $env:USERPROFILE\.trustline\trustline-backup.key
   ```

   It prints `Public key: age1…`; keep that line for step 6. Put the
   whole key file's content in your password manager as well.
4. At Backblaze (backblaze.com, B2 Cloud Storage), with two-factor
   sign-in on:
   - **Create a bucket**: a unique name such as
     `trustline-demo-backups-<random>`, **Private**, **Object Lock
     enabled**. Then set its default retention to **30 days**.
   - **Lifecycle settings**: a custom rule that hides files 45 days after
     upload and deletes them 1 day after that.
   - **App Keys, Add a New Application Key**: access to that bucket only,
     **Read and Write**. Note the keyID and applicationKey (shown once).
5. On the server, install the tools and add the remote. The key is typed
   at rclone's prompts, so it lands in no shell history:

   ```bash
   sudo apt-get install -y age rclone
   sudo rclone config     # n, name: offsite, storage: b2, account: <keyID>, key: <applicationKey>, the rest: Enter
   sudo rclone lsd offsite:     # lists the bucket
   ```

6. Give the server the public key and the destination:

   ```bash
   echo 'age1…' | sudo tee /opt/platform/backup-recipients.txt
   echo 'OFFSITE_REMOTE=offsite:<bucket name>' | sudo tee -a /opt/platform/.env
   ```

7. First run, by hand: `sudo /opt/platform/bin/offsite.sh` prints a `sent
   backups/…` and a `sent secrets/…` line. From then on it runs nightly:
   `sudo journalctl -u platform-backup` shows it.
8. Check both copies on the PC, as above. Then delete `/tmp/platform-new`
   on the server.

## Remote desktop

An XFCE desktop with xrdp, listening on the server itself only
(127.0.0.1:3389), so the firewall stays at 22, 80 and 443. Reach it through
SSH:

```powershell
ssh -i $env:USERPROFILE\.ssh\trustline -N -L 13389:127.0.0.1:3389 deploy@189.105.53.53
```

Leave that window open. Connect Remote Desktop to `localhost:13389` as
`deploy`, with the password in `/root/deploy-desktop-password.txt`
(`sudo cat` it over SSH). The desktop is minimal: a terminal, no browser.

## Adding another app

1. In `/opt/platform/compose.yml`, add the networks `<app>-db` and
   `<app>-edge` (internal). Attach `postgres` to the first and `caddy` to the
   second. Then run `sudo docker compose up -d`.
2. Generate the app's database password on the server, into a root-only
   file. Then run `sudo sh -c 'bin/new-app-db.sh <app> < <file>'`.
3. Run the app in its own compose project, its database client on
   `<app>-db` (host `postgres`) and its web front on `<app>-edge` with an
   alias of its own. Aliases must be unique on the whole platform:
   Caddy sits on every app's edge network, so a second `trustline-web`
   would take Trustline's traffic.
4. Add `/opt/platform/sites/<app>.caddy`, point its DNS at the server, and
   reload Caddy.
5. Add its volumes, if any, to `BACKUP_VOLUMES` in `/opt/platform/.env`.
   Its database is backed up automatically.

## How it was built

In order, each step checked before the next. The scripts are in
`deploy/demo-server/`. They are kept without the executable bit (a release
unpacked from `git archive` cannot run them directly), so each is run as
`sudo bash <script>`, e.g. `sudo bash host/harden.sh`:

1. `host/harden.sh` (as root): updates, `deploy` with root's key, ufw,
   fail2ban, automatic updates, swap.
2. `deploy` checked: logs in with its key and runs sudo.
3. `host/lock-ssh.sh`: root and password logins closed. Checked: `deploy`
   gets in, root and passwords are refused. Both steps ran with a timer
   that would have undone them in 10 to 15 minutes had the server stopped
   answering.
4. `host/docker.sh`.
5. `platform/` copied to `/opt/platform`, `.env` written on the server, then
   `docker compose up -d`.
6. Trustline's first release unpacked. Then
   `deploy/scripts/generate-secrets.sh` wrote its secrets on the server, and
   `.env.production` was written with `TRUSTLINE_DOMAIN`.
   `ACME_EMAIL` is a placeholder, since Trustline's own Caddy is not used.
   Then `new-app-db.sh trustline …`, and `release.sh`.
7. `seed-demo.sh`, and the admin portal's first account.
8. The backup timer, a first backup, `restore-test.sh`.
9. `host/rdp.sh`.

### SSH on a second port

For a network that blocks outbound port 22: `sudo bash
host/ssh-second-port.sh [port]` (default 2222) opens SSH on that port as
well as 22, with the same rules (key only, `deploy` only), allows it in ufw,
and has fail2ban's `[sshd]` jail watch it: a `port` line the jail already
has is rewritten to include it, or one is added for 22 and it. Safe to run
again. Then `ssh -p <port> -i ~/.ssh/trustline deploy@<server>`.

## What is left

- **PCI features in the fintech demo: built in the seed, not yet on the
  server.** `seed-fintech.ts` now makes the compliance calendar (the 15
  starter checks and six of a card programme, with their earlier cycles),
  the provider register, the PCI inventory, the external notices, the
  steering group's meetings, a classroom session, risk reviews and small
  invented evidence files, with requirement references throughout: the
  PCI DSS evidence view has records under all twelve requirements and the
  calendar has every kind of date in the next 60 days. The server still
  has the client as an earlier seed built it:
  `sudo bash .../seed-demo.sh --reset-fintech` there builds it again (ask
  first, as under "Demo data"). Its new sign-in details are then in
  `demo-sign-in.txt`.
- **The seed's evidence files on the server: written, not yet tried
  there.** `seed-demo.sh` and `seed-client.sh` run the seed in a container
  of its own, which now writes the files it attaches to a staging folder
  of root's; the script then moves them into the API's
  `trustline_attachments` volume and gives them to the API's user. After
  the first `--reset-fintech`, open a control check and a provider review
  in the fintech client and download a file from each: a file that is
  listed and does not download means its bytes did not reach the volume.
- **Cloudflare** must stay **DNS only** for this name. Proxied, every
  visitor would reach Caddy from a Cloudflare address, and the limits per
  address would count them all as one. That would need `trusted_proxies`
  in Caddy and `TRUST_PROXY_HOPS=2`.
- **Off-site copies and the secrets copy: written, not yet on the
  server.** `bin/offsite.sh` sends an encrypted copy of each night's
  backup, and of the secrets when they change, off the server ("Off-site
  copies"). It is only in place once "Setting it up (once)" has been run
  there. Until then the backups are on the same disk as the data and are
  not encrypted, and there is no copy of the secrets
  (`/opt/trustline/secrets`): without them, a restore elsewhere loses the
  attachments, exports and two-factor enrolments, and the old audit
  signatures can no longer be checked.
- **The admin portal is open to the internet, with a password only and no
  second factor** (security review 45, M2, left open by the owner's
  decision: see "The admin portal"). It needs closing, or a second
  factor, before the server holds anything but made-up data.
- **Before any real client or pilot:** the off-site copies set up and a
  copy checked, the portal closed to the internet (both above), and the
  owner's decision. Until then, made-up data only.
- **PostgreSQL's own access rules** (`pg_hba.conf`) are the image's default:
  any app network may try any role against any database (passwords still
  apply). Once there is a second app: one line per app, its database and
  roles only, and `postgres` refused over the network.
- **Mail.** Unset: invitations and notifications wait in the outbox. Set
  `SMTP_*` and `secrets/smtp_password` if the demo should send email, or
  give one client a mail connection of its own (above).
- **The egress rule** ("The API's way out") must be on the host before the
  release that puts the API on `outbound`.
- **The 61-request check** of the address chain (main README, "In front of
  the web app") from a machine outside, before showing public reporting.
- **Reboots** after kernel updates are manual: `sudo reboot` at a quiet
  moment. Everything comes back by itself.
