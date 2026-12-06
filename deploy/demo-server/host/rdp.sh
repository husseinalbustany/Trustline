#!/usr/bin/env bash
# Demo server, optional: a remote desktop (docs/deployments/demo-server.md,
# "Remote desktop"). XFCE and xrdp, listening on 127.0.0.1:3389 only, so it
# is reached through an SSH tunnel and the firewall stays at 22, 80 and 443:
#   ssh -i <key> -L 3389:127.0.0.1:3389 deploy@<host>    then RDP to localhost:3389
# Signs in as `deploy` with a password made here and kept in
# /root/deploy-desktop-password.txt (root only). SSH still accepts keys only;
# the password serves the desktop and Hostinger's browser console. Run as
# root; safe to run again (the password is made once).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
# Minimal on purpose: no browser (Ubuntu's Firefox is a snap and brings snapd).
apt-get -y -q install --no-install-recommends xfce4 xfce4-terminal dbus-x11 xrdp xorgxrdp

# Listen on the loopback address only. Starts from the package's own
# xrdp.ini and changes `port=` in [Globals] alone: the session sections
# ([Xorg], [Xvnc], ...) have port lines of their own that must stay.
work=$(mktemp -d)
(cd "$work" && apt-get download -q xrdp >/dev/null && dpkg-deb --fsys-tarfile xrdp_*.deb | tar -xO ./etc/xrdp/xrdp.ini > xrdp.ini)
awk '/^\[/ { section = $0 }
     section == "[Globals]" && /^port=/ { print "port=tcp://127.0.0.1:3389"; next }
     { print }' "$work/xrdp.ini" > /etc/xrdp/xrdp.ini
rm -rf "$work"
adduser xrdp ssl-cert >/dev/null 2>&1 || true
printf 'xfce4-session\n' > /home/deploy/.xsession
chown deploy:deploy /home/deploy/.xsession

pwfile=/root/deploy-desktop-password.txt
if [ ! -s "$pwfile" ]; then
  umask 077
  openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 24 > "$pwfile"
  printf 'deploy:%s\n' "$(cat "$pwfile")" | chpasswd
fi
systemctl enable xrdp
systemctl restart xrdp
sleep 2
listening=$(ss -Htln 'sport = :3389' | awk '{ print $4 }')
[ "$listening" = "127.0.0.1:3389" ] || { echo "xrdp listens on '$listening', not 127.0.0.1:3389 alone" >&2; exit 1; }
grep -nE '^port=' /etc/xrdp/xrdp.ini
echo "rdp.sh done"
