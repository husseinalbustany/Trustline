#!/usr/bin/env bash
# Writes fresh secrets as files in deploy/secrets/ (Docker secrets: the
# containers read them at /run/secrets/). Refuses to overwrite any that
# exist: changing some of them later has consequences (deploy/README.md).
# Keep a copy of each in your secret store. Needs openssl.
#
# The folder is readable by root alone (0700); the files inside are 0444 so
# the containers' unprivileged users can read them through their mounts.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=secrets
umask 077
mkdir -p "$dir"
chmod 0700 "$dir"
rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
ed25519() { openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A; }
put() {
  local name=$1 value=$2
  if [ -e "$dir/$name" ]; then echo "kept:    $name (exists)"; return; fi
  printf '%s' "$value" > "$dir/$name"
  chmod 0444 "$dir/$name"
  echo "written: $name"
}
owner=$(rand 40); app=$(rand 40); platform=$(rand 40)
if [ -e "$dir/postgres_owner_password" ]; then owner=$(cat "$dir/postgres_owner_password"); fi
put postgres_owner_password "$owner"
put database_url_owner "postgres://trustline:${owner}@postgres:5432/trustline"
put database_url_app "postgres://trustline_app:${app}@postgres:5432/trustline"
put database_url_platform "postgres://trustline_platform:${platform}@postgres:5432/trustline"
put audit_signing_key "$(ed25519)"
put export_signing_key "$(ed25519)"
put export_storage_key "$(openssl rand -base64 32)"
put attachment_storage_key "$(openssl rand -base64 32)"
put signing_pin_pepper "$(rand 48)"
# Two-factor secrets and recovery codes are sealed with it: changing it
# voids every enrolment.
put two_factor_key "$(rand 48)"
put email_link_secret "$(rand 48)"
# Filled in by hand once the mail service is known (empty: no SMTP login).
put smtp_password ""
# Clients' own mail connections: one MAIL_CREDENTIAL_<NAME>=<value> line
# each, filled in by hand (deploy/README.md, "Clients' own mail connections").
put mail_credentials ""
# AI connections: one AI_CREDENTIAL_ANTHROPIC_<NAME>=<value> or
# AI_CREDENTIAL_BEDROCK_<NAME>=<value> line each, filled in by hand
# (deploy/README.md, "AI connections' credentials").
put ai_credentials ""
