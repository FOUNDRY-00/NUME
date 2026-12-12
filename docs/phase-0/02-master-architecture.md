# NUME — Master Architecture

Version 0.1 (Phase 0)

## 1. Topology

Modular monolith (single deployable web application + background workers + PostgreSQL),
with hard internal module boundaries enforced in code. Services are extracted later only
when measured load or failure isolation justifies it.

```
 Internet ──▶ Reverse proxy (TLS, rate limiting)
                    │
                    ▼
             NUME Web App (modular monolith, versioned REST API)
               │              │                    │
               ▼              ▼                    ▼
        PostgreSQL 16   Workers (media, feeds,   Object storage
        (+ replicas,     notifications, search,   (local dir or
         backups)        indexing, retention)     S3-compatible)
               │
               ▼
        Cache/queues (Redis-compatible, optional, graceful degradation)
```

## 2. Backend stack decision

**Decision: TypeScript / Node.js as the baseline, not Rust.**

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| Node.js + TypeScript | Same language as frontend, huge ecosystem, fast iteration, strong typing across the stack, adequate performance for v1 with proper DB indexing | Weaker CPU-bound performance; async runtime subtleties | **Chosen** |
| Rust (Axum/Actix) | Best perf/safety | Slower iteration, hiring, larger compile cycles | Revisit if benchmarks show hot-path bottleneck |
| Go | Simple concurrency, single binary | Less expressive domain modeling; split-stack friction | Rejected for v1 |

Module boundaries hold either way: all inter-module access is via interfaces, not shared tables.

## 3. Frontend stack

- TypeScript, React, Next.js (App Router), SSR + client islands.
- NUME-owned design system (tokens, accessible primitives), WCAG 2.1 AA.

## 4. Data layer

- PostgreSQL 16, explicit versioned forward-only migrations, tested.
- Authorization enforced in the service layer, explicit and tested.
- Redis-compatible cache/queue **optional**; Postgres-backed default implementation; graceful degradation.

## 5. Modular monolith domain boundaries

Each module owns its tables; cross-module reads go through module interfaces (in-process).
No module queries another module's tables directly in SQL. Modules: identity, profiles,
communities, content, discussion, voting, feeds, search, moderation, notifications, messaging,
media, analytics, monetization, admin, developer. Shared: config, db, logging, errors,
authorization policies, events (outbox).

## 6. Key cross-cutting decisions (ADR summary)

| ADR | Decision | Rationale / alternative |
|---|---|---|
| ADR-001 | Modular monolith, TypeScript/Node | Alternatives: microservices (premature), Rust (perf vs velocity) |
| ADR-002 | PostgreSQL-only persistence, outbox pattern for events | Event bus service deferred |
| ADR-003 | Server-authoritative voting and ranking; clients never submit scores | Manipulation resistance |
| ADR-004 | Storage/queue/cache/search/email behind internal interfaces with self-hosted defaults | Sovereignty requirement |
| ADR-005 | Session cookies (httpOnly, SameSite=Lax) for web + bearer tokens/OAuth2 for API clients | CSRF-safe web by default |
| ADR-006 | Full-text search in Postgres at v1; search module interface allows swapping engines | No mandatory external engine |
| ADR-007 | Soft delete + retention policy engine | Moderation/audit needs; privacy via retention jobs |

## 7. Request lifecycle

HTTP → proxy (TLS, rate limit) → app (validation → authn → authz policy → module service →
domain logic → persistence) → response. Domain events are written to an outbox table in the same
transaction; workers dispatch notifications, search indexing, media processing, analytics rollups.

## 8. Scalability path (evidence-driven)

1. Vertical: Postgres tuning, indexes, read replica.
2. Stateless app: horizontal app replicas behind the proxy.
3. Extract workers to separate containers (already separate).
4. Extract hot domains (feeds/search) into services only when benchmarks demand.

## 9. Observability

Structured JSON logs with request IDs; OpenTelemetry traces; Prometheus metrics
(latency, error rate, queue depth, DB pool, cache hit rate); health endpoints (`/healthz`, `/readyz`).
