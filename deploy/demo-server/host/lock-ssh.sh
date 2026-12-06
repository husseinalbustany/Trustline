#!/usr/bin/env bash
# Demo server, step 2 (docs/deployments/demo-server.md): SSH by key only, as
# `deploy` only. Run as root, and only after `deploy` has been seen to log in
# with its key and run sudo: after this, root cannot log in over SSH and no
# password is accepted. (Hostinger's browser console still reaches the host.)
set -euo pipefail
conf=/etc/ssh/sshd_config.d/10-hardening.conf
# sshd keeps the first value it reads for each setting; files in
# sshd_config.d are read in name order, so 10- comes before cloud-init's 50-.
cat > "$conf" <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
AllowUsers deploy
MaxAuthTries 3
X11Forwarding no
EOF
chmod 0644 "$conf"
sshd -t
systemctl reload ssh.service 2>/dev/null || systemctl restart ssh.service
sshd -T | grep -E '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication|authenticationmethods|allowusers) '
echo "lock-ssh.sh done"
