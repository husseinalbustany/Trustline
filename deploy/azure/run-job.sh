#!/usr/bin/env bash
# Runs a one-off Trustline task in the VNet as an Azure Container Instance,
# with the API image and the owner's database URL from the vault, waits for
# it, prints its log, and removes it.
#
#   ./run-job.sh <resource-group> <prefix> <nameSuffix> <imageTag> migrate
#   ./run-job.sh <resource-group> <prefix> <nameSuffix> <imageTag> create-admin <email> "<name>"
#
# migrate: applies the migrations and creates or updates the two login
# roles (trustline_app, trustline_platform) with the passwords in their
# URLs. Run before every API update (README, "Upgrade").
# Needs: az. Untested against a live subscription.
set -euo pipefail
rg=${1:?}; prefix=${2:?}; suffix=${3:?}; tag=${4:?}; task=${5:?}
vault="${prefix}-kv-${suffix}"
registry="${prefix}acr${suffix}.azurecr.io"
identity=$(az identity show -g "$rg" -n "${prefix}-id" --query id -o tsv)
subnet=$(az network vnet subnet show -g "$rg" --vnet-name "${prefix}-vnet" -n jobs --query id -o tsv)
secret() { az keyvault secret show --vault-name "$vault" -n "$1" --query value -o tsv; }
name="${prefix}-job-$(date +%s)"
env=(DATABASE_URL="$(secret database-url-owner)" APP_DATABASE_URL="$(secret database-url-app)" PLATFORM_DATABASE_URL="$(secret database-url-platform)")
case "$task" in
  migrate) command=(node dist/database/migrate.js) ;;
  create-admin)
    email=${6:?email}; admin_name=${7:?name}
    read -r -s -p "Password for $email (12+ characters): " pw; echo
    env+=(PLATFORM_ADMIN_EMAIL="$email" PLATFORM_ADMIN_NAME="$admin_name" PLATFORM_ADMIN_PASSWORD="$pw")
    command=(node dist/platform/create-admin.js) ;;
  *) echo "unknown task: $task" >&2; exit 2 ;;
esac
az container create -g "$rg" -n "$name" --image "$registry/trustline-api:$tag" \
  --assign-identity "$identity" --acr-identity "$identity" \
  --subnet "$subnet" --os-type Linux --cpu 1 --memory 1.5 --restart-policy Never \
  --secure-environment-variables "${env[@]}" \
  --command-line "${command[*]}" -o none
az container wait -g "$rg" -n "$name" --custom "instanceView.state=='Succeeded' || instanceView.state=='Failed'" 2>/dev/null \
  || until [[ "$(az container show -g "$rg" -n "$name" --query instanceView.state -o tsv)" =~ ^(Succeeded|Failed|Stopped)$ ]]; do sleep 5; done
az container logs -g "$rg" -n "$name"
state=$(az container show -g "$rg" -n "$name" --query 'containers[0].instanceView.currentState.exitCode' -o tsv)
az container delete -g "$rg" -n "$name" --yes -o none
[ "$state" = "0" ] || { echo "The job failed (exit $state)." >&2; exit 1; }
