#!/usr/bin/env bash
# Nightly backup of the demo server (docs/deployments/demo-server.md), run by
# platform-backup.timer at 02:30 UTC, or by hand as root:
#   /opt/platform/bin/backup.sh
#
# Writes BACKUP_DIR/<UTC time>/:
#   globals.sql      roles and their settings (no passwords: each app's
#                    passwords are in its own secrets and set again on restore)
#   <db>.dump        every app database, pg_dump custom format
#   volume-<v>.tar   each Docker volume named in BACKUP_VOLUMES
#   SHA256SUMS
# Root only (0700/0600). Folders older than BACKUP_KEEP_DAYS are deleted.
# offsite.sh, run next by the same service, sends an encrypted copy away.
set -euo pipefail
cd "$(dirname "$0")/.."
setting() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
dir=${BACKUP_DIR:-$(setting BACKUP_DIR)}; dir=${dir:-/var/backups/platform}
keep=${BACKUP_KEEP_DAYS:-$(setting BACKUP_KEEP_DAYS)}; keep=${keep:-7}
volumes=${BACKUP_VOLUMES:-$(setting BACKUP_VOLUMES)}
[[ $keep =~ ^[1-9][0-9]*$ ]] || { echo "BACKUP_KEEP_DAYS must be a whole number" >&2; exit 2; }

umask 077
mkdir -p "$dir"
chmod 0700 "$dir"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
work="$dir/$stamp.partial"
mkdir "$work"
trap 'rm -rf "$work"' ERR

pg() { docker compose exec -T postgres "$@"; }
pg pg_dumpall -U postgres --globals-only --no-role-passwords > "$work/globals.sql"
for db in $(pg psql -U postgres -d postgres -AtX -c "select datname from pg_database where not datistemplate and datname <> 'postgres' order by 1"); do
  pg pg_dump -U postgres -d "$db" --format=custom --compress=6 > "$work/$db.dump"
done

# Volumes, read-only, through the PostgreSQL image already on the host.
image=$(docker inspect --format '{{.Config.Image}}' "$(docker compose ps -q postgres)")
for volume in $volumes; do
  if docker volume inspect "$volume" >/dev/null 2>&1; then
    docker run --rm --network none -v "$volume:/v:ro" --entrypoint tar "$image" -C /v -cf - . > "$work/volume-$volume.tar"
  else
    echo "volume $volume does not exist: skipped" >&2
  fi
done

(cd "$work" && sha256sum -- * > SHA256SUMS)
mv "$work" "$dir/$stamp"
trap - ERR

# Keep BACKUP_KEEP_DAYS days; drop leftovers of runs that failed.
find "$dir" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime +"$((keep - 1))" -exec rm -rf {} +
find "$dir" -mindepth 1 -maxdepth 1 -type d -name '*.partial' -mtime +0 -exec rm -rf {} +
echo "$(date -u +%FT%TZ) backup done: $dir/$stamp ($(du -sh "$dir/$stamp" | cut -f1))"
