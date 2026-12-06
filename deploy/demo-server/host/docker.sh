#!/usr/bin/env bash
# Demo server, step 3 (docs/deployments/demo-server.md): Docker Engine and the
# compose plugin from Docker's own apt repository. Run as root; safe to run
# again. `deploy` is deliberately not in the docker group (that group is
# root in all but name): docker commands go through sudo.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
codename=$(. /etc/os-release && echo "$VERSION_CODENAME")
if ! curl -fsI "https://download.docker.com/linux/ubuntu/dists/$codename/Release" >/dev/null; then
  echo "Docker publishes no packages for Ubuntu '$codename' yet" >&2
  exit 1
fi
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $codename
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update -q
apt-get -y -q install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Container logs rotated (20 MB x 5 each); containers keep running while the
# daemon itself is upgraded.
install -d -m 0755 /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "5" },
  "live-restore": true
}
EOF
systemctl enable docker
systemctl restart docker
docker version --format 'docker {{.Server.Version}}'
docker compose version
echo "docker.sh done"
