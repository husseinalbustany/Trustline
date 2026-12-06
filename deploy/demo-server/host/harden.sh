#!/usr/bin/env bash
# Demo server, step 1 (docs/deployments/demo-server.md): system updates, the
# `deploy` administrator, firewall, fail2ban, automatic security updates and
# a swap file. Run as root; safe to run again. SSH itself is left as it is:
# lock-ssh.sh closes root and password logins, and is run only once `deploy`
# has been seen to log in and use sudo.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get -y -q -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold full-upgrade
apt-get -y -q install ufw fail2ban unattended-upgrades ca-certificates curl gnupg git jq

# --- deploy: the administrator, with the same SSH key as root ----------------
if ! id deploy >/dev/null 2>&1; then
  adduser --disabled-password --comment "" deploy
fi
usermod -aG sudo deploy
install -d -m 0700 -o deploy -g deploy /home/deploy/.ssh
install -m 0600 -o deploy -g deploy /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
# sudo without a password: releases are piped in over SSH (release.sh), and
# deploy's SSH key is the way in. Whoever holds that key is root here.
umask 0227
printf 'deploy ALL=(ALL:ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/90-deploy
umask 0022

# --- firewall: SSH, HTTP and HTTPS in; anything out ---------------------------
# Docker publishes ports past ufw; only Caddy publishes any (80, 443).
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment ssh
ufw allow 80/tcp comment http
ufw allow 443/tcp comment https
ufw allow 443/udp comment http3
ufw --force enable

# --- fail2ban: bans an address after 5 failed SSH logins in 10 minutes -------
cat > /etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled  = true
backend  = systemd
maxretry = 5
findtime = 10m
bantime  = 1h
EOF
systemctl enable fail2ban
systemctl restart fail2ban

# --- automatic security updates (no automatic reboot) -------------------------
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
systemctl enable --now unattended-upgrades

# --- 2 GB swap, so image builds do not run out of memory ----------------------
if ! swapon --show=NAME --noheadings | grep -qx /swapfile; then
  [ -f /swapfile ] || { fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile; }
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "harden.sh done"
