#!/usr/bin/env bash
# One-time EC2 bootstrap for Ubuntu 22.04 / 24.04.
# Paste this as "User data" when launching the instance, or run it once:
#   sudo bash ec2-setup.sh
set -euo pipefail

APP_DIR=/opt/taskboard
APP_USER=ubuntu

echo ">>> Updating packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
apt-get install -y ca-certificates curl gnupg ufw fail2ban unattended-upgrades

echo ">>> Installing Docker Engine + Compose plugin (official repository)"
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

# Let the deploy user run docker without sudo
usermod -aG docker "$APP_USER"

echo ">>> Adding 1 GB swap (helps small t2/t3.micro instances)"
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo ">>> Configuring host firewall (in addition to the AWS Security Group)"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo ">>> Creating app directory $APP_DIR"
mkdir -p "$APP_DIR/certbot/www"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo ">>> Done. Next: create $APP_DIR/.env (see .env.example) and run the CD pipeline."
