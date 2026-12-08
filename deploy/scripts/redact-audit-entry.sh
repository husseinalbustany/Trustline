#!/usr/bin/env bash
# Masks one field of one audit entry on a Docker Compose deployment, and
# records it in the redaction register, as azure/run-job.sh does on Azure
# (docs/deployments/card-data-purge.md, 5.3). Run from the deploy/ folder,
# on the server, by the operator, with the security officer watching.
#
#   ./scripts/redact-audit-entry.sh <private key file> <client id> <seq> <field.path> \
#     "[card data removed, INC-2026-00042]" "<who at the client ordered it, and how>" "<reason>"
#
# <private key file>: the redaction register's private key (README, "The
# redaction register's key"), brought from your secret store for this run
# into a private folder (mktemp -d, mode 0700), and shredded after. Never
# the checkpoints' key, never a file in secrets/. It is given to the one-off
# container by name only (`-e NAME`), so it is in no command line, and the
# container is removed when the job ends.
# Never pass the value being removed: only where it is.
# REDACT_OPERATOR: who at Trustline runs it, if not your login on this server.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-.env.production}
key_file=${1:?private key file}
export REDACT_TENANT_ID=${2:?client id} REDACT_SEQ=${3:?seq} REDACT_FIELD=${4:?field.path}
export REDACT_MARKER=${5:?marker} REDACT_ORDERED_BY=${6:?ordered by} REDACT_REASON=${7:?reason}
export REDACT_OPERATOR=${REDACT_OPERATOR:-${SUDO_USER:-$(id -un)}@$(hostname)}
export REDACT_CONTAINER_GROUP="compose:$(hostname)"

[ -f "$key_file" ] && [ -r "$key_file" ] || { echo "The private key file cannot be read." >&2; exit 2; }
# Readable by its owner alone, in a folder of the same kind.
mode=$(stat -c %a "$key_file")
case "$mode" in 400|600) ;; *) echo "The private key file is readable by others (mode $mode): keep it in a private folder, mode 0600." >&2; exit 2 ;; esac

# Reads only the settings this script needs from the env file, without
# running it as a script (security review 34, L5). The public keys of
# replaced keys, so that the job can build on a row an older key signed.
setting() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
AUDIT_REDACTION_PUBLIC_KEYS=$(setting AUDIT_REDACTION_PUBLIC_KEYS)
AUDIT_REDACTION_RETIRED_KEY_IDS=$(setting AUDIT_REDACTION_RETIRED_KEY_IDS)
AUDIT_REDACTION_KEY=$(cat "$key_file")
export AUDIT_REDACTION_PUBLIC_KEYS AUDIT_REDACTION_RETIRED_KEY_IDS AUDIT_REDACTION_KEY

COMPOSE=(docker compose -f docker-compose.production.yml)
[ -n "${COMPOSE_OVERRIDE:-}" ] && COMPOSE+=(-f "$COMPOSE_OVERRIDE")
# The migration service's container: the owner's URL (a Docker secret) and
# the data network, nothing of the API's. The job runs in one transaction,
# under the chain check's own lock for the client: the API may stay up.
"${COMPOSE[@]}" --env-file "$ENV_FILE" run --rm --no-deps -T \
  -e AUDIT_REDACTION_KEY -e AUDIT_REDACTION_PUBLIC_KEYS -e AUDIT_REDACTION_RETIRED_KEY_IDS \
  -e REDACT_TENANT_ID -e REDACT_SEQ -e REDACT_FIELD -e REDACT_MARKER \
  -e REDACT_ORDERED_BY -e REDACT_REASON -e REDACT_OPERATOR -e REDACT_CONTAINER_GROUP \
  migrate node dist/platform/redact-audit-entry.js
