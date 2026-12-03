#!/usr/bin/env bash
# Step 1 on Azure (README): the resource group, the Key Vault, and every
# secret, generated here and written straight into the vault. Nothing is
# printed or written to disk. Run once, from a machine with the az CLI,
# signed in as someone who may create resources and write secrets.
#
#   ./bootstrap.sh <resource-group> <location> <prefix> <nameSuffix>
#   e.g. ./bootstrap.sh rg-trustline westeurope trustline acme
#
# Needs: az, openssl. Untested against a live subscription.
set -euo pipefail
rg=${1:?resource group}; location=${2:?location}; prefix=${3:?prefix}; suffix=${4:?nameSuffix}
vault="${prefix}-kv-${suffix}"
pg_host="${prefix}-pg-${suffix}.postgres.database.azure.com"

az group create -n "$rg" -l "$location" -o none
az keyvault create -g "$rg" -n "$vault" -l "$location" \
  --enable-rbac-authorization true --enable-purge-protection true --retention-days 90 -o none
# Whoever runs this may write secrets (the apps get read-only access from main.bicep).
me=$(az ad signed-in-user show --query id -o tsv)
az role assignment create --assignee-object-id "$me" --assignee-principal-type User \
  --role "Key Vault Secrets Officer" --scope "$(az keyvault show -n "$vault" --query id -o tsv)" -o none
echo "Waiting for the role to apply..."; sleep 60

rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
ed25519() { openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A; }
put() { az keyvault secret set --vault-name "$vault" -n "$1" --value "$2" -o none; }

owner_pw=$(rand 40); app_pw=$(rand 40); platform_pw=$(rand 40)
put postgres-admin-password "$owner_pw"
# Every connection encrypted and the server's certificate checked.
put database-url-owner "postgres://trustline:${owner_pw}@${pg_host}:5432/trustline?sslmode=verify-full"
put database-url-app "postgres://trustline_app:${app_pw}@${pg_host}:5432/trustline?sslmode=verify-full"
put database-url-platform "postgres://trustline_platform:${platform_pw}@${pg_host}:5432/trustline?sslmode=verify-full"
put audit-signing-key "$(ed25519)"
put export-signing-key "$(ed25519)"
put export-storage-key "$(openssl rand -base64 32)"
put signing-pin-pepper "$(rand 48)"
put email-link-secret "$(rand 48)"
echo "Vault $vault ready. Add the mail service's password when you have it:"
echo "  az keyvault secret set --vault-name $vault -n smtp-password --value '<password>'"
