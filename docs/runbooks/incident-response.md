# Incident Response Runbook

## Severity ladder

| Sev | Definition | Response |
|---|---|---|
| S1 | Platform down, data loss risk, security breach | Immediate, all hands, status page within 15 min |
| S2 | Major feature broken, error rate > 5% | Same business day |
| S3 | Degraded performance, single-component failure | Next business day |
| S4 | Cosmetic, minor | Backlog |

## First 15 minutes (S1/S2)

1. Acknowledge the alert (Prometheus alert name links here).
2. Check `docker compose -f infra/docker/docker-compose.prod.yml ps` and
   `logs --tail 100 server worker`; check Grafana NUME Overview dashboard.
3. Identify the change window: was there a deploy in the last hour?
   If yes and unexplained: **roll back first, investigate after**
   (`./scripts/rollback.sh`; the pre-deploy backup in `backups/` covers data).
4. For DB issues: verify `/readyz` (DB-aware readiness), connection count,
   circuit-breaker state in logs. The breaker is fail-fast by design; fix the
   pool/replica, it will half-open automatically.
5. Open a status message (maintenance mode via admin console runtime settings
   if users must be held back).

## Security incident

1. Revoke active sessions via user administration; rotate APP_SECRET
   (invalidates sessions and vault-sealed keys, see known-limitations).
2. Preserve evidence: snapshot logs before restarts; do not delete audit rows
   (append-only by design).
3. If media/supply-chain suspected: check `npm audit` output in CI and the
   Dependabot queue; pin to the last known-good release tag and roll back.

## Post-incident

- Blameless postmortem within 3 business days: timeline, root cause, action
  items as tracked issues. File actions as GitHub issues, not TODO comments.

## On-call minimum

- Access: server host SSH, .env knowledge, admin console staff account.
- Rehearsals: one rollback drill and one restore-from-backup drill per
  quarter (the Phase 18 backup/restore drill script covers the latter).
