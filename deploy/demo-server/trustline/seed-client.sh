#!/usr/bin/env bash
# Builds the fintech demonstration story for a client of your own, from a
# people file (deploy/README.md, "A client from a people file"), on the demo
# server. Run as root:
#   sudo bash /opt/trustline/current/deploy/demo-server/trustline/seed-client.sh <name> [--reset]
#
# MADE-UP DATA ONLY. This is the demonstration server
# (docs/deployments/demo-server.md): its backups are on the same disk and
# not encrypted, and its staff portal has a password only. The people file
# must hold invented people only, with addresses nobody real reads: no real
# person, company or client goes on this server.
# A real client or pilot needs, first: the staff portal closed to the
# internet, encrypted off-site backups, and the owner's decision.
#
# Its files live on the host, in /opt/trustline/clients (root only, 0700),
# which outlives the container the seed runs in:
#   - /opt/trustline/clients/<name>.client.json        the people file: put it
#     there first, mode 0600. Never in the repository.
#   - /opt/trustline/clients/<name>-client-passwords.txt  written by the seed:
#     each password person's own password, mode 0600. Never overwritten: move
#     it away (once each person has theirs) before running again.
#   - /opt/trustline/clients/<name>-seed.log            the run's whole output.
# --reset removes the client, and only a client this seed made, and builds it
# again. The seed runs as seed-demo.sh runs it: in the API image's build
# stage, on `trustline-db`, with the API's secrets (the two-factor
# enrolments it makes, and resets, are sealed with the API's key). The
# folder is mounted read-write at /clients, outside the source tree, so the
# seed can write the passwords file. Nothing secret is printed.
set -euo pipefail
usage() { echo "usage: sudo bash $0 <name> [--reset]   (name: lowercase letters, digits and hyphens)" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "Run as root." >&2; exit 1; }
name="${1:-}"
reset="${2:-}"
[[ "$name" =~ ^[a-z0-9][a-z0-9-]{0,39}$ ]] || usage
case "$reset" in "" | --reset) ;; *) usage ;; esac
[ "$#" -le 2 ] || usage

base=/opt/trustline
clients="$base/clients"
umask 077
install -d -m 0700 -o root -g root "$clients"
chmod 0700 "$clients"
people="$clients/$name.client.json"
passwords="$clients/$name-client-passwords.txt"
log="$clients/$name-seed.log"
[ -f "$people" ] || { echo "No people file at $people: put it there (root only) first." >&2; exit 1; }
chown root:root "$people"
chmod 0600 "$people"
if [ -e "$passwords" ]; then
  echo "$passwords exists, and is never overwritten. Move it away first (once each person has their password)." >&2
  exit 1
fi

cd "$base/current"
docker build -q -f apps/api/Dockerfile --target build -t trustline-seed:local . > /dev/null

# The evidence files the seed attaches go where the API reads them: its
# `trustline_attachments` volume, owned by the API's user (uid 10001,
# apps/api/Dockerfile). The seed, as root with no capabilities, cannot write
# there, so it writes to a staging folder of root's, and this script moves
# the files into the volume and hands them to that user once it has run.
staging=$(mktemp -d "$base/seed-attachments.XXXXXX")
trap 'rm -rf "$staging"' EXIT

s=/run/secrets
# Only the secrets the seed uses, each read-only; no Linux capabilities.
mounts=()
for secret in database_url_owner database_url_app database_url_platform audit_signing_key export_signing_key \
  export_storage_key attachment_storage_key signing_pin_pepper two_factor_key email_link_secret; do
  mounts+=(-v "$base/secrets/$secret:$s/$secret:ro")
done
args=(--fintech-client "/clients/$name.client.json" --fintech-client-passwords "/clients/$name-client-passwords.txt")
[ "$reset" = --reset ] && args+=(--reset-fintech)
status=0
docker run --rm --network trustline-db \
  --cap-drop ALL --security-opt no-new-privileges:true \
  "${mounts[@]}" \
  -v "$clients:/clients" \
  -w /src/apps/api \
  -e NODE_ENV=production \
  -e DATABASE_URL_FILE=$s/database_url_owner \
  -e APP_DATABASE_URL_FILE=$s/database_url_app \
  -e PLATFORM_DATABASE_URL_FILE=$s/database_url_platform \
  -e AUDIT_SIGNING_KEY_FILE=$s/audit_signing_key \
  -e EXPORT_SIGNING_KEY_FILE=$s/export_signing_key \
  -e EXPORT_STORAGE_KEY_FILE=$s/export_storage_key \
  -e EXPORT_STORAGE_DIR=/tmp/exports \
  -e ATTACHMENT_STORE=local \
  -v "$staging:/var/lib/trustline/attachments" \
  -e ATTACHMENT_STORAGE_DIR=/var/lib/trustline/attachments \
  -e ATTACHMENT_STORAGE_KEY_FILE=$s/attachment_storage_key \
  -e SIGNING_PIN_PEPPER_FILE=$s/signing_pin_pepper \
  -e TWO_FACTOR_KEY_FILE=$s/two_factor_key \
  -e EMAIL_LINK_SECRET_FILE=$s/email_link_secret \
  -e WEB_BASE_URL="https://$(grep -E '^TRUSTLINE_DOMAIN=' "$base/.env.production" | cut -d= -f2-)" \
  -e AI_PROVIDERS=fake \
  --entrypoint sh trustline-seed:local \
  -c 'umask 077; mkdir -p /tmp/exports; pnpm db:seed -- "$@"' sh "${args[@]}" \
  >> "$log" 2>&1 || status=$?
chmod 0600 "$log"
[ -e "$passwords" ] && chmod 0600 "$passwords"
# Moved even after a failed run: the records the seed made before it
# stopped are in the database and name their files.
if [ -n "$(find "$staging" -type f -print -quit)" ]; then
  volume=$(docker volume inspect -f '{{.Mountpoint}}' trustline_attachments)
  cp -a "$staging/." "$volume/"
  chown -R 10001:10001 "$volume"
  echo "evidence files moved into the attachments volume: $(find "$staging" -type f | wc -l)"
fi
# What can be shown: the lines with neither a password nor a two-factor link.
grep -viE 'password|otpauth|secret' "$log" | tail -15
echo "seed exit status: $status (full output: $log; passwords, if any: $passwords; both root only)"
exit "$status"
