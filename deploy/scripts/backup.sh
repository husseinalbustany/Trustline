#!/usr/bin/env bash
# Daily encrypted backup of Trustline: the database (pg_dump, custom
# format) and the files volumes (export archives, evidence attachments). Encrypted with age to public keys
# only, so this host cannot read its own backups; the private key lives
# offline (or in your secret store) with the people allowed to restore.
#
# Run from the deploy/ folder, e.g. from cron at 02:30:
#   30 2 * * * cd /opt/trustline/deploy && ./scripts/backup.sh >> /var/log/trustline-backup.log 2>&1
# Needs: docker compose, age, and rclone if BACKUP_OFFSITE_REMOTE is set.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-.env.production}
# Reads only the settings this script needs from the env file, without
# running it as a script or exporting every value (security review 34, L5).
setting() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
BACKUP_AGE_RECIPIENTS_FILE=${BACKUP_AGE_RECIPIENTS_FILE:-$(setting BACKUP_AGE_RECIPIENTS_FILE)}
BACKUP_DIR=${BACKUP_DIR:-$(setting BACKUP_DIR)}
BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-$(setting BACKUP_RETENTION_DAYS)}
BACKUP_OFFSITE_REMOTE=${BACKUP_OFFSITE_REMOTE:-$(setting BACKUP_OFFSITE_REMOTE)}
: "${BACKUP_AGE_RECIPIENTS_FILE:?}" "${BACKUP_DIR:?}"
RETENTION=${BACKUP_RETENTION_DAYS:-14}
COMPOSE=(docker compose -f docker-compose.production.yml)
# A site's own override file, if any (e.g. a registry mirror, extra mounts).
[ -n "${COMPOSE_OVERRIDE:-}" ] && COMPOSE+=(-f "$COMPOSE_OVERRIDE")
COMPOSE+=(--env-file "$ENV_FILE")
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
umask 077
mkdir -p "$BACKUP_DIR"
db="$BACKUP_DIR/trustline-db-$STAMP.dump.age"
files="$BACKUP_DIR/trustline-files-$STAMP.tar.age"

# The database, consistent in one snapshot; streamed, never on disk in clear.
"${COMPOSE[@]}" exec -T postgres pg_dump -U trustline -d trustline --format=custom --compress=6 \
  | age --encrypt -R "$BACKUP_AGE_RECIPIENTS_FILE" -o "$db.partial"
mv "$db.partial" "$db"

# The export archives and the evidence attachments (each already encrypted
# at rest, by EXPORT_STORAGE_KEY and ATTACHMENT_STORAGE_KEY).
"${COMPOSE[@]}" exec -T api tar -C /var/lib/trustline -cf - exports attachments \
  | age --encrypt -R "$BACKUP_AGE_RECIPIENTS_FILE" -o "$files.partial"
mv "$files.partial" "$files"

# A cheap check that the dump is whole: its table of contents decrypts and lists.
# (Needs the private key, so it is skipped here; see `restore.sh --verify`.)
sha256sum "$db" "$files" > "$BACKUP_DIR/trustline-$STAMP.sha256"

if [ -n "${BACKUP_OFFSITE_REMOTE:-}" ]; then
  rclone copy --immutable "$db" "$BACKUP_OFFSITE_REMOTE/"
  rclone copy --immutable "$files" "$BACKUP_OFFSITE_REMOTE/"
  rclone copy --immutable "$BACKUP_DIR/trustline-$STAMP.sha256" "$BACKUP_OFFSITE_REMOTE/"
fi

# Local retention only; the off-site copy keeps its own (set a lifecycle
# rule there, longer than this, with immutability if the store offers it).
find "$BACKUP_DIR" -maxdepth 1 -name 'trustline-*' -type f -mtime +"$RETENTION" -delete
echo "$(date -u +%FT%TZ) backup done: $(basename "$db") $(basename "$files")"
