#!/usr/bin/env bash
# Obtains a Let's Encrypt certificate and switches Nginx to HTTPS. Runs ON the EC2 instance.
# Prerequisites:
#   - Your domain's DNS A record points to this instance's public IP
#   - The app is already running in http mode (NGINX_MODE=http)
#   - DOMAIN and LETSENCRYPT_EMAIL are set in /opt/taskboard/.env
#   bash scripts/init-letsencrypt.sh
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

# shellcheck disable=SC1091
set -a; source .env; set +a
: "${DOMAIN:?DOMAIN must be set in .env}"
: "${LETSENCRYPT_EMAIL:?LETSENCRYPT_EMAIL must be set in .env}"

IMAGE_TAG="$(cat .deployed_tag)"
export IMAGE_TAG
COMPOSE=(docker compose -f docker-compose.prod.yml)

echo ">>> Requesting certificate for $DOMAIN (webroot challenge served by the running nginx)"
sudo mkdir -p /etc/letsencrypt
docker run --rm \
  -v /etc/letsencrypt:/etc/letsencrypt \
  -v "$APP_DIR/certbot/www:/var/www/certbot" \
  certbot/certbot:v2.11.0 certonly \
    --webroot -w /var/www/certbot \
    -d "$DOMAIN" \
    --email "$LETSENCRYPT_EMAIL" \
    --agree-tos --no-eff-email --non-interactive

echo ">>> Switching nginx to HTTPS mode"
if grep -q '^NGINX_MODE=' .env; then
  sed -i 's/^NGINX_MODE=.*/NGINX_MODE=https/' .env
else
  echo 'NGINX_MODE=https' >> .env
fi
"${COMPOSE[@]}" up -d --force-recreate nginx

echo ">>> Installing daily renewal cron job"
RENEW_CMD="docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v $APP_DIR/certbot/www:/var/www/certbot certbot/certbot:v2.11.0 renew --webroot -w /var/www/certbot --quiet && docker exec taskboard-nginx-1 nginx -s reload"
( crontab -l 2>/dev/null | grep -v 'certbot/certbot' ; echo "17 3 * * * $RENEW_CMD >> $APP_DIR/certbot/renew.log 2>&1" ) | crontab -

echo ">>> Done. Visit https://$DOMAIN"
