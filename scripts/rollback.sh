#!/usr/bin/env bash
# NUME one-command rollback to the previously deployed image tag.
# Restores the tag recorded in .deploy_state.previous (written by deploy.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -f .deploy_state.previous ]; then
  echo "No previous deployment recorded (.deploy_state.previous missing)." >&2
  exit 1
fi

set -a; source .deploy_state.previous; set +a
export NUME_TAG NUME_SERVER_IMAGE NUME_WORKER_IMAGE

COMPOSE="docker compose -f infra/docker/docker-compose.prod.yml"

echo "==> Rolling back to tag: $NUME_TAG"
$COMPOSE up -d

echo "==> Waiting for server health"
for i in $(seq 1 30); do
  if $COMPOSE exec -T server wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
    echo "Rollback complete. Running $NUME_TAG."
    $COMPOSE ps
    exit 0
  fi
  sleep 2
done

echo "Server did not become healthy after rollback; recent logs:" >&2
$COMPOSE logs --tail 50 server >&2
exit 1