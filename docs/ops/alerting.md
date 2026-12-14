# NUME operations: monitoring and alerting checklist

NUME exposes everything an external monitor needs; this document is the
minimum alert set we recommend for a production node. NUME itself ships no
metrics collector (zero-dependency rule); point any Prometheus-compatible
scraper or managed monitor at the endpoints below.

## Endpoints

- GET /healthz - liveness. Must return 200 with status ok. Monitor from
  OUTSIDE the host (a dead-man's-switch service such as Uptime Kuma,
  healthchecks.io or a hosted uptime monitor). A silent node must page someone.
- GET /readyz - readiness. 200 means the database is reachable and migrations
  succeeded. Alert if it stays non-200 for more than 2 minutes.
- GET /metrics - Prometheus-format metrics (prom-client). Scrape every 30s.

## Minimum alert set

| Alert | Condition | Why |
| --- | --- | --- |
| Node down | /healthz unreachable for 2 min, from an external prober | Catches host, proxy and process death |
| Not ready | /readyz non-200 for 2 min | Catches database loss and failed migrations |
| HTTP 5xx rate | error responses > 5% of requests over 10 min | Application-level failure |
| Queue starvation | job queue depth > 1000 for 15 min, or oldest job age > 30 min | Worker down or stuck |
| Outbox backlog | outbox rows with status pending older than 10 min | Event backbone (webhooks, notifications, trust) is stalled |
| Email failures | email_messages with status failed grown in the last hour | SMTP credentials or upstream mail problems |
| Webhook failures | webhook delivery journal failures > 20 in one hour | Downstream consumers are not receiving events |
| Disk | media volume > 80% full | Uploads fail hard at 100% |
| Database disk | pgdata volume > 80% full | Postgres stops accepting writes when full |
| Replica lag | (if DATABASE_REPLICA_URL is set) replica lag > 30s | Stale reads become user-visible |

## Handy SQL for the queue/outbox alerts

Run against the production database from your monitor's SQL check:

    -- pending outbox rows older than 10 minutes
    SELECT count(*) FROM outbox WHERE status = 'pending' AND created_at < now() - interval '10 minutes';

    -- oldest unclaimed job age in seconds
    SELECT coalesce(max(extract(epoch FROM now() - created_at)), 0) FROM jobs WHERE status = 'pending';

## Backups

The backup/restore drill and WAL archiving runbook live in
docs/production-readiness.md (Phase 16/18). Verify the nightly backup
completed as part of this alert set: alert when the backup file is older
than 25 hours.
