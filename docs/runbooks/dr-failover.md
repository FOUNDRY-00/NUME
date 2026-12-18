# Disaster Recovery & Failover Runbook

## RPO / RTO targets (single-node enterprise deployment)

- RPO: 5 minutes (WAL archiving for point-in-time recovery).
- RTO: 1 hour (provision new host, restore, redeploy, verify).

## Failure modes and recovery

### Lost server host (Postgres data intact via volume snapshots)
1. Restore the pgdata volume snapshot on a new host, or restore from the
   latest `backups/` dump + WAL archive to a point in time.
2. Copy .env and .deploy_state to the new host; run `./scripts/deploy.sh`.
3. Point DNS at the new host; Caddy re-issues certificates automatically.

### Lost Postgres (point-in-time recovery)
1. Stop server and worker to freeze writes.
2. Restore base backup, then replay WAL to the last consistent point
   (see the Phase 18 backup/restore drill runbook).
3. Note the recovery point: outbox-projected state (notifications, trust
   events, email journal) will re-derive from source rows on replay of
   pending work; federation deliveries are at-least-once and deduplicate.

### Lost media volume
1. Restore the media volume snapshot. Media rows in Postgres carry metadata
   and per-file scan status; files without rows are orphaned and safe to
   delete after the restore window.

## Quarterly drills (required for enterprise sign-off)

- [ ] Full restore to a scratch host from a backup taken > 24h ago
- [ ] Rollback drill (`./scripts/rollback.sh`) after a synthetic bad deploy
- [ ] Alert delivery test: fire a synthetic S1, confirm notification path
- [ ] Secrets rotation rehearsal (APP_SECRET) on staging

## Multi-region (Phase 32+)

Track hot-standby Postgres with streaming replication, read-replica routing
(Phase 23, DATABASE_REPLICA_URL), and object-storage-backed media before
claiming multi-region DR.
