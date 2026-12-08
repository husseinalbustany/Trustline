#!/usr/bin/env bash
# Sets who may open the admin portals (docs/deployments/demo-server.md,
# "Who may open the admin portal"). Run as root:
#   /opt/platform/bin/platform-admin-allow.sh <address> [<address>...]   replace the list
#   /opt/platform/bin/platform-admin-allow.sh --add <address>...         add to it
#   /opt/platform/bin/platform-admin-allow.sh --show                     print it
# An address is IPv4 or IPv6, alone or as a range (203.0.113.0/24); a range
# wider than /16 (IPv4) or /32 (IPv6) is refused. From the PC,
# deploy/demo-server/pc/Allow-MyAddress.ps1 sends the address it connects from.
#
# Writes allow/platform-admin.caddy, checks Caddy's whole configuration with
# it, and reloads Caddy. If the check fails, the previous list is put back
# and nothing changes.
set -euo pipefail
cd "$(dirname "$0")/.."
file=allow/platform-admin.caddy

current() { [ -f "$file" ] && sed -n 's/^@platform_admin_ip remote_ip //p' "$file" | tr ' ' '\n' | sed '/^$/d' || true; }

case "${1:-}" in
  --show) current; exit 0 ;;
  --add) shift; add=1 ;;
  ''|-h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
  *) add=0 ;;
esac
[ $# -gt 0 ] || { echo "no address given" >&2; exit 2; }

valid() {
  local a=$1 ip=${1%%/*} bits=
  [[ $a == */* ]] && bits=${a#*/}
  if [[ $ip =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]]; then
    for o in "${BASH_REMATCH[@]:1}"; do (( 10#$o <= 255 )) || return 1; done
    [ -z "$bits" ] || { [[ $bits =~ ^[0-9]{1,2}$ ]] && (( 10#$bits >= 16 && 10#$bits <= 32 )); }
  elif [[ $ip =~ ^[0-9A-Fa-f:]+$ && $ip == *:* && ${#ip} -le 39 ]]; then
    [ -z "$bits" ] || { [[ $bits =~ ^[0-9]{1,3}$ ]] && (( 10#$bits >= 32 && 10#$bits <= 128 )); }
  else
    return 1
  fi
}

list=()
[ "$add" = 1 ] && mapfile -t list < <(current)
for a in "$@"; do
  valid "$a" || { echo "not an address, or a range too wide: $a" >&2; exit 2; }
  list+=("$a")
done
mapfile -t list < <(printf '%s\n' "${list[@]}" | awk '!seen[$0]++')

umask 077
mkdir -p allow
chmod 0755 allow
previous=$(mktemp)
trap 'rm -f "$previous"' EXIT
had=0
[ -f "$file" ] && { cp -p "$file" "$previous"; had=1; }
{
  echo "# Written by bin/platform-admin-allow.sh on $(date -u +%FT%TZ); do not edit by hand."
  echo "@platform_admin_ip remote_ip ${list[*]}"
} > "$file.new"
chmod 0644 "$file.new"
mv "$file.new" "$file"

caddy() { docker compose exec -T caddy caddy "$@"; }
if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null; then
  if [ "$had" = 1 ]; then cp -p "$previous" "$file"; else rm -f "$file"; fi
  echo "Caddy refused the configuration; the previous list is back, nothing changed" >&2
  exit 1
fi
caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
echo "admin portal open to: ${list[*]}"
