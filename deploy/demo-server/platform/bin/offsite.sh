#!/usr/bin/env bash
# Sends an encrypted copy of the newest backup, and of the secrets when they
# have changed, off the server (docs/deployments/demo-server.md, "Off-site
# copies"). Run by platform-backup.service right after backup.sh, or by hand
# as root:
#   /opt/platform/bin/offsite.sh
#
# Settings, in /opt/platform/.env:
#   OFFSITE_REMOTE      rclone destination, e.g. offsite:trustline-demo-backups.
#                       Unset: the script says so and does nothing.
#   BACKUP_AGE_RECIPIENTS_FILE   age public keys, one per line
#                       (default /opt/platform/backup-recipients.txt).
#   OFFSITE_SECRET_PATHS  what counts as the secrets, space separated
#                       (default below).
#
# Everything leaves encrypted with age to public keys only: this server can
# write the copies but not read them. The private key stays off the server
# (the PC and a password manager). Sent:
#   <remote>/backups/backup-<time>.tar.age   the backup folder, whole
#   <remote>/secrets/secrets-<time>.tar.age  the secrets, when they changed
# Never deletes anything there: the bucket's own rules keep and expire them.
set -euo pipefail
cd "$(dirname "$0")/.."
setting() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
remote=${OFFSITE_REMOTE:-$(setting OFFSITE_REMOTE)}
recipients=${BACKUP_AGE_RECIPIENTS_FILE:-$(setting BACKUP_AGE_RECIPIENTS_FILE)}
recipients=${recipients:-/opt/platform/backup-recipients.txt}
secret_paths=${OFFSITE_SECRET_PATHS:-$(setting OFFSITE_SECRET_PATHS)}
secret_paths=${secret_paths:-/opt/trustline/secrets /opt/trustline/.env.production /opt/trustline/platform-admin.txt /opt/trustline/demo-sign-in.txt /opt/platform/.env}
dir=${BACKUP_DIR:-$(setting BACKUP_DIR)}; dir=${dir:-/var/backups/platform}
state=/var/lib/platform-offsite

if [ -z "$remote" ]; then
  echo "OFFSITE_REMOTE is not set in /opt/platform/.env: no off-site copy"
  exit 0
fi
for tool in age rclone; do
  command -v "$tool" >/dev/null || { echo "$tool is not installed (apt-get install age rclone)" >&2; exit 1; }
done
[ -s "$recipients" ] || { echo "no age public keys in $recipients" >&2; exit 1; }
# A private key here by mistake would sit beside the copies it opens.
if grep -q 'AGE-SECRET-KEY' "$recipients"; then
  echo "$recipients holds a PRIVATE key: remove it and keep only the public key (age1...)" >&2
  exit 1
fi

umask 077
mkdir -p "$state"
work=$(mktemp -d /var/tmp/offsite.XXXXXX)
trap 'rm -rf "$work"' EXIT

send() { # <local file> <remote path>
  rclone copyto --immutable --retries 5 --low-level-retries 10 "$1" "$remote/$2"
  echo "sent $2 ($(du -h "$1" | cut -f1))"
}

# --- the newest backup --------------------------------------------------------
latest=$(find "$dir" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -1)
[ -n "$latest" ] || { echo "no backup in $dir" >&2; exit 1; }
stamp=$(basename "$latest")
if [ "$(cat "$state/last-backup" 2>/dev/null || true)" = "$stamp" ]; then
  echo "backup $stamp is already off-site"
else
  tar -C "$dir" -cf - "$stamp" | age --encrypt -R "$recipients" -o "$work/backup-$stamp.tar.age"
  send "$work/backup-$stamp.tar.age" "backups/backup-$stamp.tar.age"
  echo "$stamp" > "$state/last-backup"
fi

# --- the secrets, when they changed -------------------------------------------
paths=()
for p in $secret_paths; do
  if [ -e "$p" ]; then paths+=("${p#/}"); else echo "not found, left out of the secrets copy: $p" >&2; fi
done
[ ${#paths[@]} -gt 0 ] || { echo "none of the secret paths exist" >&2; exit 1; }
# A fingerprint of names and contents (and of the keys they are sent to), so
# a copy goes only when something changed. Only the hash is kept here.
fingerprint=$( { (cd / && find "${paths[@]}" -type f -print0 | sort -z | xargs -0 sha256sum); sha256sum < "$recipients"; } | sha256sum | cut -d' ' -f1)
if [ "$(cat "$state/secrets.sha256" 2>/dev/null || true)" = "$fingerprint" ]; then
  echo "secrets unchanged since the last copy"
else
  now=$(date -u +%Y%m%dT%H%M%SZ)
  tar -C / -cf - "${paths[@]}" | age --encrypt -R "$recipients" -o "$work/secrets-$now.tar.age"
  send "$work/secrets-$now.tar.age" "secrets/secrets-$now.tar.age"
  echo "$fingerprint" > "$state/secrets.sha256"
fi
