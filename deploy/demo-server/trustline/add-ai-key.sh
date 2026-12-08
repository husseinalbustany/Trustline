#!/usr/bin/env bash
# Reads an Anthropic API key without showing it and stores it in the
# root-only AI credentials file as AI_CREDENTIAL_ANTHROPIC_<NAME>.
# Prints no secret. Usage: sudo bash /opt/trustline/add-ai-key.sh <NAME>
#
# MADE-UP DATA ONLY. This is the demonstration server
# (docs/deployments/demo-server.md): its backups are on the same disk and
# not encrypted, and its staff portal has a password only. Store here only a key
# made for the demonstration, with a low spending limit, never a real
# client's key; only made-up data is sent with it.
# A real client or pilot needs, first: the staff portal closed to the
# internet, encrypted off-site backups, and the owner's decision.
set -euo pipefail
name="${1:-}"
[[ "$name" =~ ^[A-Z0-9_]{1,40}$ ]] || { echo "usage: add-ai-key.sh <NAME in capitals, digits, _>" >&2; exit 1; }
var="AI_CREDENTIAL_ANTHROPIC_$name"
dir=/opt/trustline/secrets; f="$dir/ai_credentials"
install -d -m 0700 "$dir"; [ -f "$f" ] || install -m 0444 /dev/null "$f"
read -rsp "Paste the key for $var, then Enter (nothing will show): " key; echo
key="${key//[$'\r\n\t ']/}"
[ ${#key} -ge 20 ] || { echo "That looks too short; nothing saved." >&2; exit 1; }
tmp=$(mktemp "$dir/.ai.XXXXXX")
grep -v -E "^${var}=" "$f" > "$tmp" || true
printf '%s=%s\n' "$var" "$key" >> "$tmp"
case "$key" in sk-ant-*) kind="It looks like an Anthropic key." ;; *) kind="Note: it does not start with sk-ant- - check it is an Anthropic API key." ;; esac
unset key
mode=$(stat -c %a "$f"); chmod "$mode" "$tmp"; mv "$tmp" "$f"
echo "Saved $var ($(grep -c . "$f") line(s) in the file, mode $mode)."
echo "$kind"
