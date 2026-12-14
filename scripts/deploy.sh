#!/usr/bin/env bash
# NUME one-command production deploy.
# Usage: ./scripts/deploy.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -f .env ]; then
  echo "Missing .env: copy .env.example to .env and fill it in first." >&2
  exit 1
fi

COMPOSE="docker compose -f infra/docker/docker-compose.prod.yml"

echo "==> Building images"
$COMPOSE build

echo "==> Starting stack"
$COMPOSE up -d

echo "==> Waiting for server health (migrations run at startup)"
for i in $(seq 1 30); do
  if $COMPOSE exec -T server wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
    echo "Server is healthy."
    $COMPOSE ps
    exit 0
  fi
  sleep 2
done

echo "Server did not become healthy within 60s; recent logs:" >&2
$COMPOSE logs --tail 50 server >&2
exit 1
