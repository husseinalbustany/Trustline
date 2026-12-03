#!/usr/bin/env bash
# Creates the first Trustline staff admin for the admin portal (or resets
# an admin's password). Asks for the password without echoing it; it never
# reaches the shell history or a file. Run from the deploy/ folder.
#   ./scripts/create-platform-admin.sh admin@example.com "Admin Name"
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-.env.production}
email=${1:?email}; name=${2:?name}
read -r -s -p "Password (12+ characters): " PLATFORM_ADMIN_PASSWORD; echo
# Passed by name only (`-e NAME`), so the password is not in any command line.
export PLATFORM_ADMIN_EMAIL="$email" PLATFORM_ADMIN_NAME="$name" PLATFORM_ADMIN_PASSWORD
COMPOSE=(docker compose -f docker-compose.production.yml)
[ -n "${COMPOSE_OVERRIDE:-}" ] && COMPOSE+=(-f "$COMPOSE_OVERRIDE")
"${COMPOSE[@]}" --env-file "$ENV_FILE" run --rm --no-deps -T \
  -e PLATFORM_ADMIN_EMAIL -e PLATFORM_ADMIN_NAME -e PLATFORM_ADMIN_PASSWORD \
  migrate node dist/platform/create-admin.js
