#!/usr/bin/env bash
# Installs a Trustline release on the demo server (docs/deployments/
# demo-server.md, "Updating"). Run as root with the release's source as a
# gzipped tar on standard input, from the PC:
#
#   git -c core.autocrlf=false archive --format=tar.gz <branch> |
#     ssh deploy@<host> "sudo /opt/trustline/release.sh $(git rev-parse --short <branch>)"
#
# Unpacks it into /opt/trustline/releases/<revision>, links the server's
# settings and secrets into it, builds the images, backs the databases up,
# points /opt/trustline/current at it and starts it (the migration step runs
# first). The three newest releases are kept, to go back to one:
#   sudo /opt/trustline/release.sh --switch <revision>
set -euo pipefail
base=/opt/trustline
switch=0
[ "${1:-}" = "--switch" ] && { switch=1; shift; }
rev=${1:-}
[[ $rev =~ ^[0-9a-f]{7,40}$ ]] || { echo "usage: $0 [--switch] <git revision>" >&2; exit 2; }
dir="$base/releases/$rev"
umask 022

if [ "$switch" = 1 ]; then
  [ -d "$dir" ] || { echo "no release $rev here" >&2; exit 1; }
elif [ -d "$dir" ]; then
  echo "release $rev is here already: building and starting it again"
  cat > /dev/null
else
  mkdir -p "$dir.partial"
  tar -xzf - -C "$dir.partial"
  mv "$dir.partial" "$dir"
fi
echo "$rev" > "$dir/REVISION"
ln -sfn "$base/secrets" "$dir/deploy/secrets"
# Secrets added since the server was set up, empty until filled in by hand
# (docs/deployments/demo-server.md): compose needs each file to exist.
for secret in mail_credentials ai_credentials; do
  [ -e "$base/secrets/$secret" ] || install -m 0444 /dev/null "$base/secrets/$secret"
done
ln -sfn "$base/.env.production" "$dir/deploy/.env.production"

cd "$dir/deploy"
compose=(docker compose -f docker-compose.production.yml -f demo-server/trustline/compose.demo.yml --env-file .env.production)
"${compose[@]}" build
# Before any migration touches it.
[ -e "$base/current" ] && /opt/platform/bin/backup.sh
ln -sfn "$dir" "$base/current"
"${compose[@]}" up -d --remove-orphans --wait --wait-timeout 300
"${compose[@]}" ps --format 'table {{.Service}}\t{{.Status}}'

# The public information page (landing/), served by Caddy itself.
[ -x demo-server/trustline/landing.sh ] && demo-server/trustline/landing.sh "$dir/landing"

# This script, from the release just installed, for the next one.
install -m 0750 demo-server/trustline/release.sh "$base/release.sh"
install -m 0750 demo-server/trustline/landing.sh "$base/landing.sh"
# The three newest releases are kept; never the one running.
current=$(readlink -f "$base/current")
find "$base/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*.partial' -printf '%T@ %p\n' | sort -rn | tail -n +4 | cut -d' ' -f2- |
  while read -r old; do [ "$old" = "$current" ] || rm -rf -- "$old"; done
echo "Trustline $rev is running"
