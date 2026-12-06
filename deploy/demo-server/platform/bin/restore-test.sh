#!/usr/bin/env bash
# Checks that a backup restores (docs/deployments/demo-server.md). Run as root:
#   /opt/platform/bin/restore-test.sh [<backup folder>]     (default: the newest)
#
# For each <db>.dump: restores it, as the database's own owner, into a
# scratch database restoretest_<db> only that owner may open, compares its
# tables and row counts with the live database (counted by the superuser:
# a count runs none of the app's code), then drops the scratch database. Each volume tar is listed in full. Changes nothing else:
# no live database or volume is touched. A row count that differs is
# reported, not failed (the live database keeps working after the backup);
# a missing table, a restore error or a checksum mismatch fails.
set -euo pipefail
cd "$(dirname "$0")/.."
setting() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
dir=${BACKUP_DIR:-$(setting BACKUP_DIR)}; dir=${dir:-/var/backups/platform}
backup=${1:-$(find "$dir" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -1)}
[ -d "$backup" ] || { echo "no backup found in $dir" >&2; exit 1; }
echo "backup: $backup"
(cd "$backup" && sha256sum --quiet -c SHA256SUMS) && echo "checksums: ok"

pg() { docker compose exec -T postgres "$@"; }
psql_on() { pg psql -U postgres -d "$1" -qAtX -v ON_ERROR_STOP=1 -c 'SET client_min_messages = warning' -c "$2"; }
# Every table's exact row count, one "schema.table|rows" line each.
counts() {
  pg psql -U postgres -d "$1" -AtX -v ON_ERROR_STOP=1 <<'SQL'
SELECT format('SELECT %L || ''|'' || count(*) FROM %I.%I', schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1 \gexec
SQL
}

failed=0
for dump in "$backup"/*.dump; do
  db=$(basename "$dump" .dump)
  [[ $db =~ ^[a-z][a-z0-9_]{1,30}$ ]] || { echo "$db: skipped (unexpected name)"; failed=1; continue; }
  scratch="restoretest_$db"
  # Restored as the app's own owner, never as the superuser: a dump can
  # hold functions its owner wrote (in checks, defaults, triggers), which
  # would run with the restoring role's rights. Nobody else may connect.
  owner=$(psql_on postgres "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '$db'")
  [[ $owner =~ ^[a-z][a-z0-9_]{1,30}$ ]] || { echo "$db: FAILED, no live database to take its owner from"; failed=1; continue; }
  psql_on postgres "DROP DATABASE IF EXISTS \"$scratch\"" >/dev/null
  psql_on postgres "CREATE DATABASE \"$scratch\" OWNER \"$owner\"" >/dev/null
  psql_on postgres "REVOKE ALL ON DATABASE \"$scratch\" FROM PUBLIC" >/dev/null
  if pg pg_restore -U postgres --role="$owner" -d "$scratch" --exit-on-error --single-transaction < "$dump"; then
    live=$(counts "$db" | sort); restored=$(counts "$scratch" | sort)
    tables_live=$(cut -d'|' -f1 <<<"$live"); tables_restored=$(cut -d'|' -f1 <<<"$restored")
    rows=$(awk -F'|' '{ s += $2 } END { print s + 0 }' <<<"$restored")
    if [ "$tables_live" != "$tables_restored" ]; then
      echo "$db: FAILED, the restored tables differ from the live ones"; failed=1
    else
      changed=$(diff <(echo "$live") <(echo "$restored") | grep -c '^>' || true)
      echo "$db: restored, $(wc -l <<<"$tables_restored") tables, $rows rows; $changed tables' counts changed since the backup"
    fi
  else
    echo "$db: FAILED to restore"; failed=1
  fi
  psql_on postgres "DROP DATABASE IF EXISTS \"$scratch\"" >/dev/null
done

for tarball in "$backup"/volume-*.tar; do
  [ -e "$tarball" ] || continue
  if files=$(tar -tf "$tarball" | wc -l); then echo "$(basename "$tarball"): readable, $files entries"; else echo "$(basename "$tarball"): FAILED"; failed=1; fi
done
[ "$failed" = 0 ] && echo "restore test: passed" || { echo "restore test: FAILED"; exit 1; }
