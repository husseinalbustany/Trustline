#!/usr/bin/env bash
# Loads Trustline's demonstration data on the demo server (docs/deployments/
# demo-server.md, "Demo data"): the fictional hospitals, the showcase
# hospital and the fictional fintech client of `pnpm db:seed`. Made-up
# names and records only. Run as root, once (a second run leaves what is
# there as it is):
#   sudo bash /opt/trustline/current/deploy/demo-server/trustline/seed-demo.sh
#
# `--reset-fintech` (or `--reset-showcase`) removes that demonstration
# client and builds it again from the release's seed, with new sign-in
# details in demo-sign-in.txt (apps/api/scripts/seed-showcase.mjs):
#   sudo bash .../seed-demo.sh --reset-fintech
#
# The seed runs in the API image's build stage (it has the source and the
# development tools the seed needs), on `trustline-db`, with the same secrets
# as the API: the two-factor enrolments it makes are sealed with the API's
# key. The demo people's password is made here and kept, with the seed's
# whole output (two-factor setup links included), in
# /opt/trustline/demo-sign-in.txt, root only. Nothing secret is printed.
set -euo pipefail
for arg in "$@"; do
  case "$arg" in --reset-fintech | --reset-showcase) ;; *) echo "usage: sudo bash $0 [--reset-fintech] [--reset-showcase]" >&2; exit 2 ;; esac
done
base=/opt/trustline
cd "$base/current"
out="$base/demo-sign-in.txt"
umask 077

docker build -q -f apps/api/Dockerfile --target build -t trustline-seed:local . > /dev/null
if [ ! -s "$base/secrets/demo_password" ]; then
  openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 20 > "$base/secrets/demo_password"
fi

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
for name in database_url_owner database_url_app database_url_platform audit_signing_key export_signing_key \
  export_storage_key attachment_storage_key signing_pin_pepper two_factor_key email_link_secret demo_password; do
  mounts+=(-v "$base/secrets/$name:$s/$name:ro")
done
status=0
docker run --rm --network trustline-db \
  --cap-drop ALL --security-opt no-new-privileges:true \
  "${mounts[@]}" \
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
  -e SHOWCASE_PASSWORD_FILE=$s/demo_password \
  --entrypoint sh trustline-seed:local \
  -c 'export SHOWCASE_PASSWORD="$(cat "$SHOWCASE_PASSWORD_FILE")"; unset SHOWCASE_PASSWORD_FILE; mkdir -p /tmp/exports; pnpm db:seed -- "$@"' sh "$@" \
  >> "$out" 2>&1 || status=$?
chmod 0600 "$out"
# Moved even after a failed run: the records the seed made before it
# stopped are in the database and name their files.
if [ -n "$(find "$staging" -type f -print -quit)" ]; then
  volume=$(docker volume inspect -f '{{.Mountpoint}}' trustline_attachments)
  cp -a "$staging/." "$volume/"
  chown -R 10001:10001 "$volume"
  echo "evidence files moved into the attachments volume: $(find "$staging" -type f | wc -l)"
fi
# What can be shown: the lines with neither a password nor a two-factor link.
grep -viE 'password|otpauth|secret' "$out" | tail -15
echo "seed exit status: $status (full output, with sign-ins: $out, root only)"
exit "$status"
