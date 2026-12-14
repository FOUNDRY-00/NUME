#!/usr/bin/env bash
# NUME backup/restore drill (Phase 18). Run against a scratch database;
# see docs/runbook-backup-restore.md. No dependencies beyond postgres
# client tools (pg_dump, pg_restore, psql).
set -euo pipefail
: "${SOURCE_DB:?SOURCE_DB=postgres://user:pass@host:5432/nume}"
: "${DRILL_DB:?DRILL_DB=postgres://user:pass@host:5432/nume_drill}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${DRILL_DIR:-./drill}"
mkdir -p "$OUT"
echo "[1/4] Dumping source database..."
pg_dump --format=custom --file="$OUT/nume-$STAMP.dump" "$SOURCE_DB"
echo "[2/4] Restoring into scratch database..."
pg_restore --clean --if-exists --dbname="$DRILL_DB" "$OUT/nume-$STAMP.dump"
echo "[3/4] Verifying critical tables..."
psql "$DRILL_DB" -tAc "SELECT count(*) FROM users" > "$OUT/users.count"
psql "$DRILL_DB" -tAc "SELECT count(*) FROM posts" > "$OUT/posts.count"
psql "$DRILL_DB" -tAc "SELECT count(*) FROM schema_migrations" > "$OUT/migrations.count"
echo "[4/4] Restore drill complete. Artifacts in $OUT:"
cat "$OUT/users.count" "$OUT/posts.count" "$OUT/migrations.count"
