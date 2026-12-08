#!/usr/bin/env bash
# For an installation made before the redaction register had its own key
# (security review 43, S2): adds `audit-redaction-key` (private) and
# `audit-redaction-public-key` to an existing app vault, as bootstrap.sh
# does for a new one. Run once, before deploying a main.bicep that names
# them; running it again changes nothing.
#
#   ./upgrade-redaction-key.sh <prefix> <nameSuffix>
#
#   both secrets there        nothing is done
#   neither there             a new pair is made and written
#   private only              the public key is derived from it and written
#   public only               stops: see "rotate" in README.md. A public key
#                             list is never overwritten: it may check rows.
#
# The keys pass through files in a private temporary folder only (never a
# command line, never printed), emptied at the end. Whoever runs it needs
# "Key Vault Secrets Officer" on the app vault, as for bootstrap.sh.
# Needs: az, openssl. Untested against a live subscription.
set -euo pipefail
prefix=${1:?prefix}; suffix=${2:?nameSuffix}
vault="${prefix}-kv-${suffix}"

work=$(mktemp -d)
chmod 0700 "$work"
trap 'find "$work" -type f -exec shred -u {} + 2>/dev/null; rmdir "$work" 2>/dev/null || true' EXIT

# Whether a secret is there. Any answer but "found" or "not found" (no
# access, no such vault, a deleted secret of that name not yet purged)
# stops the script: a secret wrongly taken for missing would be replaced.
has() {
  local err="$work/err"
  if az keyvault secret show --vault-name "$vault" -n "$1" --query id -o tsv >/dev/null 2>"$err"; then return 0; fi
  if grep -q 'SecretNotFound' "$err"; then return 1; fi
  echo "Cannot tell whether $1 is in $vault:" >&2
  cat "$err" >&2
  exit 1
}
# Writes a secret from a file in the private folder, as bootstrap.sh does.
put() {
  az keyvault secret set --vault-name "$vault" -n "$1" --file "$2" --encoding utf-8 -o none
}
# The public key (SPKI DER, base64 on one line) of a private key file of the same form.
public_of() {
  openssl base64 -d -A < "$1" | openssl pkey -inform DER -pubout -outform DER | openssl base64 -A
}

private=no; public=no
if has audit-redaction-key; then private=yes; fi
if has audit-redaction-public-key; then public=yes; fi

case "$private/$public" in
  yes/yes)
    echo "Both secrets are in $vault already: nothing to do." ;;
  no/no)
    openssl genpkey -algorithm ed25519 -outform DER | openssl base64 -A > "$work/redaction.b64"
    public_of "$work/redaction.b64" > "$work/redaction.pub"
    # The public key first: a private key with no public one checks nothing.
    put audit-redaction-public-key "$work/redaction.pub"
    put audit-redaction-key "$work/redaction.b64"
    echo "Made audit-redaction-key and audit-redaction-public-key in $vault." ;;
  yes/no)
    az keyvault secret download --vault-name "$vault" -n audit-redaction-key --file "$work/redaction.b64" --encoding utf-8 -o none
    public_of "$work/redaction.b64" > "$work/redaction.pub"
    put audit-redaction-public-key "$work/redaction.pub"
    echo "Wrote audit-redaction-public-key in $vault from the private key there." ;;
  no/yes)
    echo "$vault holds audit-redaction-public-key and no audit-redaction-key." >&2
    echo "Nothing was changed. Make a new pair and add its public key to the list by hand (README.md, the redaction register's key)." >&2
    exit 1 ;;
esac
echo "Next: deploy main.bicep (it lets the API read the public key, and the redaction identity the private one), then restart the API."
