# NUME Enterprise Readiness Roadmap (target: 10/10 production grade)

Signed off today at 7.5/10 for single-node self-hosted. This plan closes every
known stub and operational gap. Each wave lands as a reviewed PR with tests.

## Wave 1 - Enterprise platform layer (this PR, Phase 31)

- Registry-published images (GHCR) with SBOM + provenance, tagged releases.
- CodeQL, Dependabot, PR template, CODEOWNERS, review-gated main.
- Backup-before-deploy, one-command rollback, deploy state tracking.
- Observability stack: Prometheus, alert rules, Grafana dashboards,
  node/postgres exporters.
- Kubernetes manifests (HPA, PDB, zero-downtime rolling updates).
- Incident response, DR/failover, and on-call runbooks.

## Wave 2 - Core stub closures (code)

1. Neural embedding provider behind a runtime kill switch, replacing the
   deterministic hash embedder for semantic search (pgvector indexes already
   in place). Acceptance: hybrid search quality A/B vs hash embedder.
2. Per-character sequence CRDT for collaborative drafts, with the local-first
   sync protocol and replay tests against the Lamport-clock engine.
3. WebSocket transport with multi-node fan-out (pub/sub over the event
   backbone), SSE kept as fallback.
4. Outbound note federation, remote notes in local ranking feeds, instance
   blocklist UI, actor key rotation (vault-backed).
5. ClamAV daemon integration (clamd socket) with the heuristic scanner kept
   as fallback; video transcoding pipeline in the worker.
6. Scheduled full-population trust recompute sweeps in the worker.

## Wave 3 - Scale & security hardening

1. Redis-compatible shared store option (shared_kv driver interface) with
   Postgres fallback; KEDA autoscaling of workers on outbox backlog.
2. KMS integration for the secrets vault (envelope encryption, rotation);
   KEM-based PQC key exchange to complete the Phase 25 envelope.
3. CAPTCHA/proof-of-work gating before open registration at scale.
4. Soak test + failure injection (chaos) evidence recorded in docs.
5. Multi-region posture: managed Postgres HA, object-storage media backend,
   CDN for media thumbnails.

## Wave 4 - Product completeness

1. Billing integration (plans, invoicing, usage-based webhooks).
2. Push notifications; E2E-encrypted direct messaging (v1 roadmap item).
3. WCAG audit of the web client with an accessibility conformance report.
4. Dedicated staff moderation dashboard spanning communities.

## Definition of done (10/10)

Every item above merged with tests; known-limitations.md empty of v1 items;
one recorded soak/chaos drill; one recorded DR drill; dashboards and alerts
provisioned (not just documented); releases tagged and rollback rehearsed.
