#!/usr/bin/env bash
# Opens SSH on a second port (default 2222) as well as 22, for networks that
# block outbound 22. Same rules on both: key only, `deploy` only. Port 22 is
# kept, so nobody is locked out. Run as root, with bash (the repository keeps
# it without the executable bit): `sudo bash ssh-second-port.sh [port]`. Safe
# to run again.
set -euo pipefail
port="${1:-2222}"
[[ "$port" =~ ^[0-9]+$ ]] && (( port > 1024 && port < 65536 )) || { echo "bad port: $port" >&2; exit 1; }

# Both ports, explicitly: a Port line alone would replace the default 22.
printf 'Port 22\nPort %s\n' "$port" > /etc/ssh/sshd_config.d/05-ports.conf
sshd -t

ufw allow "$port"/tcp comment ssh-alt

# fail2ban watches both ports. A `port` line the [sshd] jail already has is
# rewritten to include the new port (kept as it is if it does); with none,
# one is added for 22 (`ssh`) and the new port.
jail=/etc/fail2ban/jail.d/sshd.local
if [ -f "$jail" ]; then
  if awk '/^\[/ { s = ($0 == "[sshd]") } s && /^port[[:space:]]*=/ { found = 1 } END { exit !found }' "$jail"; then
    tmp="$(mktemp)"
    awk -v port="$port" '
      /^\[/ { s = ($0 == "[sshd]") }
      s && !done && /^port[[:space:]]*=/ {
        value = $0
        sub(/^port[[:space:]]*=[[:space:]]*/, "", value)
        sub(/[[:space:]]+$/, "", value)
        n = split(value, parts, /[[:space:]]*,[[:space:]]*/)
        have = 0
        for (i = 1; i <= n; i++) if (parts[i] == port) have = 1
        print "port     = " value (have ? "" : "," port)
        done = 1
        next
      }
      { print }
    ' "$jail" > "$tmp"
    # Written in place, so that the file keeps its owner and mode.
    cat "$tmp" > "$jail"
    rm -f "$tmp"
  else
    sed -i "/^\[sshd\]/a port     = ssh,$port" "$jail"
  fi
  grep -E '^port' "$jail"
fi
systemctl restart fail2ban

# Ubuntu 24.04 and later start sshd from ssh.socket, whose ports are made
# from the sshd configuration when systemd reloads.
systemctl daemon-reload
if systemctl is-enabled ssh.socket >/dev/null 2>&1; then
  systemctl restart ssh.socket
fi
systemctl restart ssh

ss -ltn | grep -E ":(22|$port)\b"
echo "SSH listens on 22 and $port"
