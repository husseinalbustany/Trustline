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

# Listen on the loopback address only.
sed -i -E 's|^port=.*|port=tcp://127.0.0.1:3389|' /etc/xrdp/xrdp.ini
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
ss -tlnp | grep -E ':3389\b' || { echo "xrdp is not listening" >&2; exit 1; }
echo "rdp.sh done"
