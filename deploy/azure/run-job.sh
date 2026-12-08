#!/usr/bin/env bash
# Runs a one-off Trustline task in the VNet as an Azure Container Instance,
# which reads its secrets from the vaults itself (dist/ops/with-key-vault.js):
# no secret passes through this machine or any command line. Waits, prints
# its log, removes it. Every task runs as the jobs' identity (`-job-id`: the
# owner's URL and the two role URLs), except redact-audit-entry, which runs
# as its own (`-redact-id`: the owner's URL and the redaction key only;
# security review 41, M1).
#
#   ./run-job.sh <rg> <prefix> <nameSuffix> <imageTag> migrate
#   ./run-job.sh <rg> <prefix> <nameSuffix> <imageTag> db-audit
#   ./run-job.sh <rg> <prefix> <nameSuffix> <imageTag> create-admin <email> "<name>"
#   ./run-job.sh <rg> <prefix> <nameSuffix> <imageTag> redact-audit-entry <clientId> <seq> <field.path> "<marker>" "<ordered by>" "<reason>"
#
# migrate: applies the migrations and creates or updates the two login
# roles with the passwords in their URLs. Run before every API update.
# db-audit: once, after the first migration: the owner role's statements
# audited by pgaudit (security review 34, M5).
# create-admin: the first admin of the admin portal; its password is asked
# here and given to the container in a private file (an ACI secure value),
# never on a command line.
# redact-audit-entry: masks one field of one audit entry with the fixed
# marker ("[card data removed, INC-2026-00042]"), and records it, signed with
# the redaction key, in the register, in the client's trail
# (audit_entry_redacted) and in Trustline's own log (audit_redaction), in one
# transaction (docs/deployments/card-data-purge.md, 5.3). The entry must be
# as sealed or as its last signed redaction left it; the chain check then
# reports it as redacted. Who runs it (your az sign-in) and the container
# group are recorded. Never pass the value being removed: only where it is.
# Needs: az. Untested against a live subscription.
set -euo pipefail
rg=${1:?}; prefix=${2:?}; suffix=${3:?}; tag=${4:?}; task=${5:?}
vault="https://${prefix}-kv-${suffix}.vault.azure.net/secrets"
admin_vault="https://${prefix}-kva-${suffix}.vault.azure.net/secrets"
registry="${prefix}acr${suffix}.azurecr.io"
# The redaction job runs as its own identity (security review 41, M1);
# every other job as the jobs' identity.
job_identity="${prefix}-job-id"
[ "$task" = redact-audit-entry ] && job_identity="${prefix}-redact-id"
identity=$(az identity show -g "$rg" -n "$job_identity" --query id -o tsv)
client_id=$(az identity show -g "$rg" -n "$job_identity" --query clientId -o tsv)
subnet=$(az network vnet subnet show -g "$rg" --vnet-name "${prefix}-vnet" -n jobs --query id -o tsv)
location=$(az group show -n "$rg" --query location -o tsv)
name="${prefix}-job-$(date +%s)"
secrets="DATABASE_URL=${admin_vault}/database-url-owner;APP_DATABASE_URL=${vault}/database-url-app;PLATFORM_DATABASE_URL=${vault}/database-url-platform"
secure=""
# Values go into a YAML file as single-quoted strings: no escapes at all,
# a quote written twice (security review 39, S1). A line break is refused,
# here and not in a subshell, so that the script stops.
single_line() {
  # And U+0085, U+2028, U+2029, which YAML also reads as line breaks (security review 41, C2).
  for v in "$@"; do case "$v" in *$'\n'*|*$'\r'*|*$'\xc2\x85'*|*$'\xe2\x80\xa8'*|*$'\xe2\x80\xa9'*) echo "Line breaks are not accepted here." >&2; exit 2 ;; esac; done
}
yq() { printf "'%s'" "${1//\'/\'\'}"; }
case "$task" in
  migrate) script=dist/database/migrate.js ;;
  db-audit) script=dist/database/owner-audit.js ;;
  create-admin)
    email=${6:?email}; admin_name=${7:?name}
    read -r -s -p "Password for $email (12+ characters): " pw; echo
    single_line "$email" "$admin_name" "$pw"
    script=dist/platform/create-admin.js
    secure=$(printf '      - name: PLATFORM_ADMIN_EMAIL\n        value: %s\n      - name: PLATFORM_ADMIN_NAME\n        value: %s\n      - name: PLATFORM_ADMIN_PASSWORD\n        secureValue: %s\n' "$(yq "$email")" "$(yq "$admin_name")" "$(yq "$pw")")
    unset pw ;;
  redact-audit-entry)
    r_tenant=${6:?clientId}; r_seq=${7:?seq}; r_field=${8:?field}; r_marker=${9:?marker}; r_by=${10:?orderedBy}; r_reason=${11:?reason}
    # Who at Trustline runs it (security review 39, S3).
    r_operator=$(az account show --query user.name -o tsv)
    single_line "$r_tenant" "$r_seq" "$r_field" "$r_marker" "$r_by" "$r_reason" "$r_operator"
    script=dist/platform/redact-audit-entry.js
    # The row is signed with the redaction register's own key, never the
    # checkpoints' (security review 41, M1). Only the owner's URL and that
    # key: this identity reads nothing else.
    secrets="DATABASE_URL=${admin_vault}/database-url-owner;AUDIT_REDACTION_KEY=${vault}/audit-redaction-key"
    secure=$(printf '      - name: REDACT_TENANT_ID\n        value: %s\n      - name: REDACT_SEQ\n        value: %s\n      - name: REDACT_FIELD\n        value: %s\n      - name: REDACT_MARKER\n        value: %s\n      - name: REDACT_ORDERED_BY\n        value: %s\n      - name: REDACT_REASON\n        value: %s\n      - name: REDACT_OPERATOR\n        value: %s\n      - name: REDACT_CONTAINER_GROUP\n        value: %s\n' \
      "$(yq "$r_tenant")" "$(yq "$r_seq")" "$(yq "$r_field")" "$(yq "$r_marker")" "$(yq "$r_by")" "$(yq "$r_reason")" "$(yq "$r_operator")" "$(yq "$name")") ;;
  *) echo "unknown task: $task" >&2; exit 2 ;;
esac

work=$(mktemp -d); chmod 0700 "$work"
trap 'find "$work" -type f -exec shred -u {} + 2>/dev/null; rmdir "$work" 2>/dev/null || true' EXIT
cat > "$work/job.yaml" <<YAML
apiVersion: '2023-05-01'
location: ${location}
name: ${name}
identity:
  type: UserAssigned
  userAssignedIdentities:
    '${identity}': {}
properties:
  osType: Linux
  restartPolicy: Never
  subnetIds:
    - id: ${subnet}
  imageRegistryCredentials:
    - server: ${registry}
      identity: ${identity}
  containers:
    - name: job
      properties:
        image: ${registry}/trustline-api:${tag}
        command: ["node", "dist/ops/with-key-vault.js", "${script}"]
        resources:
          requests: { cpu: 1, memoryInGB: 1.5 }
        environmentVariables:
          - name: NODE_ENV
            value: production
          - name: AZURE_CLIENT_ID
            value: ${client_id}
          - name: KEY_VAULT_SECRETS
            value: "${secrets}"
${secure}
YAML
az container create -g "$rg" --file "$work/job.yaml" -o none
until [[ "$(az container show -g "$rg" -n "$name" --query 'containers[0].instanceView.currentState.state' -o tsv)" == "Terminated" ]]; do sleep 5; done
az container logs -g "$rg" -n "$name"
code=$(az container show -g "$rg" -n "$name" --query 'containers[0].instanceView.currentState.exitCode' -o tsv)
az container delete -g "$rg" -n "$name" --yes -o none
[ "$code" = "0" ] || { echo "The job failed (exit $code)." >&2; exit 1; }
