#!/usr/bin/env bash
# Copies Trustline's public information page (landing/ in the repository)
# to where Caddy serves it: /opt/platform/www/trustline
# (docs/deployments/demo-server.md, "The information page"). Run by
# release.sh for every release, or by hand as root to update only the page:
#   sudo /opt/trustline/landing.sh /opt/trustline/current/landing
# The swap is atomic: visitors see the old page or the new one, never half.
set -euo pipefail
src=${1:?usage: $0 <landing folder>}
[ -f "$src/index.html" ] || { echo "no index.html in $src" >&2; exit 1; }
www=/opt/platform/www
dest=$www/trustline
umask 022
install -d -m 0755 "$www"
rm -rf "$dest.new" "$dest.old"
cp -R "$src" "$dest.new"
# Only the page's own files, never the notes beside it.
rm -f "$dest.new/README.md"
chmod -R a+rX,go-w "$dest.new"
[ -d "$dest" ] && mv "$dest" "$dest.old"
mv "$dest.new" "$dest"
rm -rf "$dest.old"
echo "information page installed in $dest"
