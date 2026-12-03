#!/usr/bin/env bash
# Prints fresh values for the [SECRET] variables of .env.production, for you
# to paste into your secret store and .env.production. Prints to the
# terminal only; writes no file. Needs openssl.
set -euo pipefail
rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
ed25519() { openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A; }
echo "POSTGRES_OWNER_PASSWORD=$(rand 40)"
echo "APP_DB_PASSWORD=$(rand 40)"
echo "PLATFORM_DB_PASSWORD=$(rand 40)"
echo "AUDIT_SIGNING_KEY=$(ed25519)"
echo "EXPORT_SIGNING_KEY=$(ed25519)"
echo "EXPORT_STORAGE_KEY=$(openssl rand -base64 32)"
echo "SIGNING_PIN_PEPPER=$(rand 48)"
echo "EMAIL_LINK_SECRET=$(rand 48)"
