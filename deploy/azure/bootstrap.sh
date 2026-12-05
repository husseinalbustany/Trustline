#!/usr/bin/env bash
# Step 1 on Azure (README): the resource group, the two Key Vaults, and every
# secret, generated here and written straight into the vaults through files
# in a private temporary folder (never on a command line, never printed),
# which is emptied at the end. Run once, from a machine with the az CLI,
# signed in as someone who may create resources and write secrets.
#
#   ./bootstrap.sh <resource-group> <location> <prefix> <nameSuffix>
#   e.g. ./bootstrap.sh rg-trustline westeurope trustline acme
#
#   app vault   <prefix>-kv-<suffix>   the API's secrets
#   admin vault <prefix>-kva-<suffix>  the owner's URL and the administrator's
#                                      password: deployers and the jobs only
#
# Needs: az, openssl. Untested against a live subscription.
set -euo pipefail
rg=${1:?resource group}; location=${2:?location}; prefix=${3:?prefix}; suffix=${4:?nameSuffix}
vault="${prefix}-kv-${suffix}"
admin_vault="${prefix}-kva-${suffix}"
pg_host="${prefix}-pg-${suffix}.postgres.database.azure.com"

work=$(mktemp -d)
chmod 0700 "$work"
trap 'find "$work" -type f -exec shred -u {} + 2>/dev/null; rmdir "$work" 2>/dev/null || true' EXIT

az group create -n "$rg" -l "$location" -o none
me=$(az ad signed-in-user show --query id -o tsv)
for v in "$vault" "$admin_vault"; do
  az keyvault create -g "$rg" -n "$v" -l "$location" \
    --enable-rbac-authorization true --enable-purge-protection true --retention-days 90 -o none
  # The admin vault gives the deployment the administrator's password (az.getSecret in main.bicepparam).
  [ "$v" = "$admin_vault" ] && az keyvault update -n "$v" --enabled-for-template-deployment true -o none
  # Whoever runs this may write secrets; the apps get read access to named
  # secrets only, from main.bicep.
  az role assignment create --assignee-object-id "$me" --assignee-principal-type User \
    --role "Key Vault Secrets Officer" --scope "$(az keyvault show -n "$v" --query id -o tsv)" -o none
done
echo "Waiting for the roles to apply..."; sleep 60

rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
ed25519() { openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A; }
# Writes a secret from a file in the private folder, so the value is never
# an argument of az (visible in `ps`).
put() {
  local target=$1 name=$2 file="$work/$2"
  cat > "$file"
  az keyvault secret set --vault-name "$target" -n "$name" --file "$file" --encoding utf-8 -o none
  shred -u "$file" 2>/dev/null || rm -f "$file"
}

owner_pw=$(rand 40); app_pw=$(rand 40); platform_pw=$(rand 40)
printf '%s' "$owner_pw" | put "$admin_vault" postgres-admin-password
# Every connection encrypted and the server's certificate checked.
printf '%s' "postgres://trustline:${owner_pw}@${pg_host}:5432/trustline?sslmode=verify-full" | put "$admin_vault" database-url-owner
printf '%s' "postgres://trustline_app:${app_pw}@${pg_host}:5432/trustline?sslmode=verify-full" | put "$vault" database-url-app
printf '%s' "postgres://trustline_platform:${platform_pw}@${pg_host}:5432/trustline?sslmode=verify-full" | put "$vault" database-url-platform
ed25519 | put "$vault" audit-signing-key
# The redaction register's own key (security review 41, M1): the private
# key for the redaction job's identity only, the public one for the API.
ed25519 > "$work/redaction.b64"
put "$vault" audit-redaction-key < "$work/redaction.b64"
openssl base64 -d -A < "$work/redaction.b64" | openssl pkey -inform DER -pubout -outform DER | openssl base64 -A | put "$vault" audit-redaction-public-key
shred -u "$work/redaction.b64" 2>/dev/null || rm -f "$work/redaction.b64"
ed25519 | put "$vault" export-signing-key
openssl rand -base64 32 | tr -d '\n' | put "$vault" export-storage-key
rand 48 | put "$vault" signing-pin-pepper
rand 48 | put "$vault" two-factor-key
rand 48 | put "$vault" email-link-secret
# Replaced by hand with the mail service's password once known (README).
printf '%s' "" | put "$vault" smtp-password
unset owner_pw app_pw platform_pw
echo "Vaults $vault and $admin_vault ready."
