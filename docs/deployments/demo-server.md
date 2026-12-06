# The demo server

A Hostinger VPS that shows Trustline to prospects at
**https://trustline.clinova.me**. It holds **made-up data only**: the
fictional hospitals and the fictional fintech client of `pnpm db:seed`. No
real hospital, patient, person or company data goes on it, ever.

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
  `TRUST_PROXY_HOPS=1`, AI off (`AI_PROVIDERS=fake`), no mail (emails wait
  in the outbox). Unlike production, the API has no way out to the internet
  either, since nothing on the demo needs one. Add `outbound` back to its
  networks in `compose.demo.yml` when mail is set up.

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
- Every statement the owner makes is logged (`log_statement=all`), as
  Trustline's own compose does. That includes the migration step's
  `ALTER ROLE … PASSWORD`, so **the two API roles' passwords are in the
  PostgreSQL container's log**, readable by root only. Production has the
  same flaw: see "What is left".
- Nobody else may connect to `trustline` (CONNECT is taken from PUBLIC).
  No app login may connect to the `postgres` or `template1` databases.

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
  `<name>@fintech-demo.invalid`, same file and password. It does not yet
  show the PCI features (control checks, providers, inventory, evidence by
  requirement): see "What is left".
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

### Demo data

`deploy/demo-server/trustline/seed-demo.sh` runs `pnpm db:seed` once,
against the server's database, with the API's own secrets. It writes the
demo people's password and their two-factor setup links to
`/opt/trustline/demo-sign-in.txt`. Running it again leaves the fictional
clients as they are. To build the showcase hospital or the fintech client
again from scratch, use the seed's `--reset-showcase` or `--reset-fintech`
(see `apps/api/scripts/seed-showcase.mjs`). This deletes that demo client's
data only, and needs the database superuser, so ask first.

## Backups

- **Nightly** at 02:30 UTC (`platform-backup.timer`):
  `/opt/platform/bin/backup.sh` writes `/var/backups/platform/<UTC time>/`
  (root only):
  - every app database, as `pg_dump` custom format;
  - the roles, without passwords;
  - Trustline's `exports` and `attachments` volumes as tar files;
  - a checksum file.
- **Seven days** are kept. Every update makes one more, before migrating.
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
sudo sh -c 'bin/new-app-db.sh trustline --createrole --extra-role trustline_app --extra-role trustline_platform --log-statements < /opt/trustline/secrets/postgres_owner_password'
sudo docker compose exec -T postgres pg_restore -U postgres --role=trustline -d trustline --exit-on-error --single-transaction < /var/backups/platform/<time>/trustline.dump
```

Always restore with `--role=<the app's owner>`, never plainly as
`postgres`. A dump can contain functions the app's owner wrote, which run
while the rows load. As the superuser, such a function could make its
owner a superuser of the whole cluster.

Then `tl up -d`. The migration step sets the roles' passwords again. Then
check the audit chain in the admin portal.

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
`deploy/demo-server/`:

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

## What is left

- **PCI features in the fintech demo.** `seed-fintech.ts` makes people,
  risks, incidents, an investigation, documents and courses. It makes no
  compliance checks, providers, inventory, attachments or external notices,
  and sets no requirement references, so the PCI DSS evidence view shows
  only 12.10.1. The PCI evidence the company keeps was mapped
  requirement by requirement to what the seed would need, with invented
  records only. Building that is a change to the seed, then
  `--reset-fintech` on the server.
- **Cloudflare** must stay **DNS only** for this name. Proxied, every
  visitor would reach Caddy from a Cloudflare address, and the limits per
  address would count them all as one. That would need `trusted_proxies`
  in Caddy and `TRUST_PROXY_HOPS=2`.
- **Off-site backups.** The backups are on the same disk as the data. Turn
  on Hostinger's weekly VPS backups, or copy `/var/backups/platform`
  elsewhere. Encrypt the copy first, as `deploy/scripts/backup.sh` does with
  age: the dumps here are not encrypted. For made-up data this is a
  convenience, not a duty.
- **A copy of the secrets** (`/opt/trustline/secrets`) in a secret store off
  the server. Without them, a restore elsewhere loses the attachments,
  exports and two-factor enrolments, and the old audit signatures can no
  longer be checked.
- **The API roles' passwords in the PostgreSQL log** (security review of
  this setup, finding 3). The migration step sets them with a plain
  `ALTER ROLE … PASSWORD` as the statement-logged owner, on every start.
  The fix belongs in `apps/api/src/database/migrate.ts`: send a SCRAM
  verifier computed in Node, not the password. It affects production too.
- **The admin portal is open to the internet** with a password only (it has
  no second factor). Restrict `/en/platform*` and `/api/v1/platform/*` by
  address in `sites/trustline.caddy`, or reach it only through the SSH
  tunnel, before the demo holds anything but made-up data.
- **PostgreSQL's own access rules** (`pg_hba.conf`) are the image's default:
  any app network may try any role against any database (passwords still
  apply). Once there is a second app: one line per app, its database and
  roles only, and `postgres` refused over the network.
- **Mail.** Unset: invitations and notifications wait in the outbox. Set
  `SMTP_*` and `secrets/smtp_password` if the demo should send email.
- **The 61-request check** of the address chain (main README, "In front of
  the web app") from a machine outside, before showing public reporting.
- **Reboots** after kernel updates are manual: `sudo reboot` at a quiet
  moment. Everything comes back by itself.
