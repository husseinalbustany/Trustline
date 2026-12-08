#!/usr/bin/env bash
# Reads a mail service key without showing it and stores it in the
# root-only mail credentials file as MAIL_CREDENTIAL_<NAME>. Prints no secret.
# Usage: sudo bash /opt/trustline/add-mail-key.sh <NAME>
#
# MADE-UP DATA ONLY. This is the demonstration server
# (docs/deployments/demo-server.md): its backups are on the same disk and
# not encrypted, and its staff portal has a password only. Store here only a key
# made for the demonstration (mail send only, an account and a sender
# domain of Trustline's own), never a real client's key.
# A real client or pilot needs, first: the staff portal closed to the
# internet, encrypted off-site backups, and the owner's decision.
set -euo pipefail
name="${1:-}"
[[ "$name" =~ ^[A-Z0-9_]{1,50}$ && "$name" != *_HOST ]] || { echo "usage: add-mail-key.sh <NAME in capitals, digits, _>" >&2; exit 1; }
dir=/opt/trustline/secrets; f="$dir/mail_credentials"
install -d -m 0700 "$dir"; [ -f "$f" ] || install -m 0444 /dev/null "$f"
read -rsp "Paste the key for MAIL_CREDENTIAL_$name, then Enter (nothing will show): " key; echo
key="${key//[$'\r\n ']/}"
[ ${#key} -ge 20 ] || { echo "That looks too short; nothing saved." >&2; exit 1; }
tmp=$(mktemp "$dir/.mail.XXXXXX")
grep -v -E "^MAIL_CREDENTIAL_${name}=" "$f" > "$tmp" || true
printf 'MAIL_CREDENTIAL_%s=%s\n' "$name" "$key" >> "$tmp"
mode=$(stat -c %a "$f"); chmod "$mode" "$tmp"; mv "$tmp" "$f"
unset key
echo "Saved MAIL_CREDENTIAL_$name ($(grep -c . "$f") line(s) in the file, mode $mode)."
case "$(sed -n "s/^MAIL_CREDENTIAL_${name}=\(...\).*/\1/p" "$f")" in SG.) echo "It looks like a SendGrid key.";; *) echo "Note: it does not start with SG. - check it is a SendGrid API key.";; esac
