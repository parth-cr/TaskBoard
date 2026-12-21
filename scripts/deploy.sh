#!/usr/bin/env bash
# Zero-touch deploy with automatic rollback. Runs ON the EC2 instance.
#   bash scripts/deploy.sh sha-abc1234
#
# 1. Pull the requested image tag
# 2. Recreate containers
# 3. Wait for Docker health checks to pass
# 4. If unhealthy -> roll back to the last successful tag
set -euo pipefail

NEW_TAG="${1:?Usage: deploy.sh <image-tag>}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

COMPOSE=(docker compose -f docker-compose.prod.yml)
STATE_FILE="$APP_DIR/.deployed_tag"
PREV_TAG="$(cat "$STATE_FILE" 2>/dev/null || true)"
HEALTH_TIMEOUT=120 # seconds

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

if [ ! -f .env ]; then
  log "ERROR: $APP_DIR/.env not found. Create it from .env.example first."
  exit 1
fi

mkdir -p certbot/www

deploy_tag() {
  local tag="$1"
  export IMAGE_TAG="$tag"
  log "Pulling images for tag $tag"
  "${COMPOSE[@]}" pull --quiet
  log "Starting containers"
  "${COMPOSE[@]}" up -d --remove-orphans
}

container_health() {
  local id
  id="$("${COMPOSE[@]}" ps -q "$1")"
  [ -z "$id" ] && { echo "missing"; return; }
  docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id"
}

wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT))
  while [ $SECONDS -lt $deadline ]; do
    local backend frontend nginx
    backend="$(container_health backend)"
    frontend="$(container_health frontend)"
    nginx="$(container_health nginx)"
    log "health: backend=$backend frontend=$frontend nginx=$nginx"
    if [ "$backend" = "healthy" ] && [ "$frontend" = "healthy" ] && [ "$nginx" = "running" ]; then
      return 0
    fi
    sleep 5
  done
  return 1
}

log "Deploying $NEW_TAG (previous: ${PREV_TAG:-none})"
deploy_tag "$NEW_TAG"

if wait_healthy; then
  echo "$NEW_TAG" > "$STATE_FILE"
  log "Deployment of $NEW_TAG succeeded"
  docker image prune -f > /dev/null
  exit 0
fi

log "Deployment of $NEW_TAG FAILED health checks"
"${COMPOSE[@]}" logs --tail=50 backend frontend nginx || true

if [ -n "$PREV_TAG" ] && [ "$PREV_TAG" != "$NEW_TAG" ]; then
  log "Rolling back to $PREV_TAG"
  deploy_tag "$PREV_TAG"
  if wait_healthy; then
    log "Rollback to $PREV_TAG succeeded"
  else
    log "Rollback to $PREV_TAG ALSO failed: manual intervention required"
  fi
else
  log "No previous successful deployment to roll back to"
fi
exit 1
