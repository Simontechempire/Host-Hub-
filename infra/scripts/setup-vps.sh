#!/bin/bash
# Host Hub - Real VPS Setup
# Run on Ubuntu 22.04 VPS as root: bash setup-vps.sh

set -e
echo "=== Host Hub VPS Setup Started ==="

# 1. Update system
apt update && apt upgrade -y

# 2. Install Node 20 - real
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs git nginx certbot python3-certbot-nginx

# 3. Install Docker - real
apt install -y ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# 4. Enable Docker
systemctl enable docker
systemctl start docker
usermod -aG docker $USER || true

# 5. Create Host Hub folder
mkdir -p /opt/host-hub
mkdir -p /opt/host-hub/deployments
echo "Folder created at /opt/host-hub - clone your repo there"

# 6. Firewall - real
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw allow 5000
ufw --force enable

echo "=== DONE ==="
echo "Next steps:"
echo "1. cd /opt/host-hub"
echo "2. git clone https://github.com/YOUR_USERNAME/Host-Hub.git ."
echo "3. cp .env.example .env and edit it"
echo "4. docker compose up -d --build"
echo "5. Setup Nginx + SSL below"
node -v
docker --version
