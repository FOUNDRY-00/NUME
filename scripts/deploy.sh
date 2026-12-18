#!/usr/bin/env bash
# NUME production deploy with pre-deploy backup, registry images, and rollback support.
# Usage: ./scripts/deploy.sh [--tag vX.Y.Z | local]
# Rollback: ./scripts/rollback.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -f .env ]; then
  echo "Missing .env: copy .env.example to .env and fill it in first." >&2
  exit 1
fi

# Resolve the tag to deploy: --tag argument > NUME_TAG > short git sha > local.
ARG_TAG="${2:-}"
if [ -n "$ARG_TAG" ]; then
  TAG="$ARG_TAG"
elif [ -n "${NUME_TAG:-}" ]; then
  TAG="$NUME_TAG"
elif git rev-parse --short HEAD >/dev/null 2>&1; then
  TAG="$(git rev-parse --short HEAD)"
else
  TAG="local"
fi

REGISTRY="${NUME_REGISTRY:-}"
export NUME_TAG="$TAG"
export NUME_SERVER_IMAGE="${NUME_SERVER_IMAGE:-${REGISTRY:+$REGISTRY/}nume-server}"
export NUME_WORKER_IMAGE="${NUME_WORKER_IMAGE:-${REGISTRY:+$REGISTRY/}nume-worker}"

COMPOSE="docker compose -f infra/docker/docker-compose.prod.yml"

# Snapshot the currently deployed tag for one-command rollback.
if [ -f .deploy_state ]; then
  cp .deploy_state .deploy_state.previous
fi
{
  echo "NUME_TAG=$TAG"
  echo "NUME_SERVER_IMAGE=$NUME_SERVER_IMAGE"
  echo "NUME_WORKER_IMAGE=$NUME_WORKER_IMAGE"
} > .deploy_state

echo "==> Deploying tag: $TAG"

echo "==> Pre-deploy database backup"
mkdir -p backups
BACKUP="backups/pre-deploy-$(date +%Y%m%d-%H%M%S).sql.gz"
if $COMPOSE exec -T postgres pg_isready -U "${POSTGRES_USER:-nume}" >/dev/null 2>&1; then
  $COMPOSE exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > "$BACKUP"
  echo "    Backup written: $BACKUP"
else
  echo "    WARNING: postgres not reachable; refusing to deploy without a backup." >&2
  exit 1
fi

echo "==> Building images (no-op when pulling published tags)"
$COMPOSE build

echo "==> Starting stack"
$COMPOSE up -d

echo "==> Waiting for server health (migrations run at startup)"
for i in $(seq 1 30); do
  if $COMPOSE exec -T server wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
    echo "Server is healthy. Deployed $TAG (previous state in .deploy_state.previous)."
    $COMPOSE ps
    exit 0
  fi
  sleep 2
done

echo "Server did not become healthy within 60s; recent logs:" >&2
$COMPOSE logs --tail 50 server >&2
echo "Run ./scripts/rollback.sh to restore the previous deployment." >&2
exit 1