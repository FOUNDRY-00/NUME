# NUME Backup & Restore Runbook

Phase 18 deliverable. Targets: RPO 15 minutes (WAL archiving),
RTO 1 hour. The drill must be run quarterly and after every major
release; record results in the table below.

## Backups

### Nightly logical backup

```bash
pg_dump --format=custom --file=/backups/nume-$(date -u +%F).dump "$SOURCE_DB"
# retain 30 days; copy off-node (rsync to a second disk/box)
```

### Continuous WAL archiving (RPO 15 min)

In postgresql.conf:

```
archive_mode = on
archive_command = 'test ! -f /backups/wal/%f && cp %p /backups/wal/%f'
wal_level = replica
```

Take a base backup first:

```bash
pg_basebackup -D /backups/base -F tar -X stream -P
```

## Restore drill

```bash
SOURCE_DB=postgres://... DRILL_DB=postgres://... bash infra/backup/restore-drill.sh
```

The script dumps, restores into a scratch database, and verifies the
critical tables (`users`, `posts`, `schema_migrations`). A drill passes
when the counts match the source and the server starts against the
restored database (`DATABASE_URL=<drill db> npm run dev`, then
`curl localhost:3000/readyz` returns `db: ok`).

## Point-in-time recovery (data-corruption scenario)

1. Stop the application (both server and worker).
2. Restore the latest base backup into a fresh cluster.
3. Create `recovery.signal` and set `restore_command =
   "cp /backups/wal/%f %p"` plus `recovery_target_time =
   "<timestamp before corruption>"`.
4. Start Postgres; it replays WAL up to the target.
5. Run the verification steps above, then cut the application over.

## Drill log

| Date | Source size | Restore time | Result | Operator |
|---|---|---|---|---|
