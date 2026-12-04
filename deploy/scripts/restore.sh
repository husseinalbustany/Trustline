#!/usr/bin/env bash
# Restores a Trustline backup made by backup.sh.
#
#   ./scripts/restore.sh --verify  <db.dump.age> <age-identity-file>
#       decrypts and lists the dump's contents; changes nothing.
#   ./scripts/restore.sh --restore <db.dump.age> <age-identity-file> [<files.tar.age>]
#       REPLACES the database (and the export archives and attachments) with the backup.
#
# The identity file is the age private key kept off this host. Run from the
# deploy/ folder. The API and web app are stopped during a restore.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-.env.production}
# Reads only the settings this script needs from the env file, without
# running it as a script or exporting every value (security review 34, L5).
setting() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
TRUSTLINE_DOMAIN=${TRUSTLINE_DOMAIN:-$(setting TRUSTLINE_DOMAIN)}
COMPOSE=(docker compose -f docker-compose.production.yml)
# A site's own override file, if any (e.g. a registry mirror, extra mounts).
[ -n "${COMPOSE_OVERRIDE:-}" ] && COMPOSE+=(-f "$COMPOSE_OVERRIDE")
COMPOSE+=(--env-file "$ENV_FILE")
mode=${1:-}; dump=${2:-}; identity=${3:-}; exports=${4:-}
[ -f "$dump" ] && [ -f "$identity" ] || { echo "usage: $0 --verify|--restore <db.dump.age> <identity> [<files.tar.age>]" >&2; exit 2; }

case "$mode" in
  --verify)
    age --decrypt -i "$identity" "$dump" | "${COMPOSE[@]}" exec -T postgres pg_restore --list > /dev/null
    echo "The dump decrypts and is readable."
    ;;
  --restore)
    read -r -p "This replaces the database of $TRUSTLINE_DOMAIN. Type the domain to go on: " answer
    [ "$answer" = "$TRUSTLINE_DOMAIN" ] || { echo "Stopped." >&2; exit 1; }
    "${COMPOSE[@]}" stop caddy web api
    "${COMPOSE[@]}" exec -T postgres psql -U trustline -d postgres -v ON_ERROR_STOP=1 <<'SQL'
DROP DATABASE IF EXISTS trustline WITH (FORCE);
CREATE DATABASE trustline OWNER trustline;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'trustline_app') THEN CREATE ROLE trustline_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'trustline_platform') THEN CREATE ROLE trustline_platform NOLOGIN; END IF;
END $$;
SQL
    age --decrypt -i "$identity" "$dump" \
      | "${COMPOSE[@]}" exec -T postgres pg_restore -U trustline -d trustline --exit-on-error --single-transaction
    if [ -n "$exports" ]; then
      age --decrypt -i "$identity" "$exports" \
        | "${COMPOSE[@]}" run --rm --no-deps -T --entrypoint sh api -c 'find /var/lib/trustline/exports /var/lib/trustline/attachments -mindepth 1 -delete && tar -C /var/lib/trustline -xf -'
    fi
    # Applies any newer migrations and sets the login roles' passwords.
    "${COMPOSE[@]}" up -d
    echo "Restored. Check the audit trail's chain in the admin portal once the API is up."
    ;;
  *) echo "usage: $0 --verify|--restore ..." >&2; exit 2 ;;
esac
