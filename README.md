# NUME

**NUME** — a sovereign, community-driven discussion platform. *"Where Knowledge Meets Community."*

NUME is independently owned and operable: its application code, data model, ranking, moderation,
and deployment are NUME-owned. It does not depend on any third-party social platform to function.

## Status

- Phase 0: planning package complete (`docs/phase-0/`).
- Phase 1: repository scaffold, standards, CI, health vertical slice — done.
- Phase 2: database foundations — migrations, outbox, job queue, metrics, DB-aware readiness — done.
- Phase 3: identity — registration, email verification, sessions, login + TOTP MFA, password recovery, profiles with privacy controls, account deletion, data export — done (email delivery deferred to notifications phase).
- Phase 4: communities — creation, membership, role hierarchy, bans, invitations, discovery, audit — done.
- Phase 5: content & discussion — posts (text/link/poll; media types land with Phase 11), lifecycle (draft/scheduled/lock/archive/remove), nested comments with edit history and tombstones, thread locking, subscriptions, mention events — done (ranking arrives Phase 7).
- Phase 6: voting — server-authoritative up/down/retract votes (unique per user+target), append-only integrity ledger, per-community downvote policy, contribution-score deltas, per-actor rate limiting — done (nightly score reconciliation scheduled with maintenance jobs).
- Phase 7: feeds — latest/popular/trending/home/following with runtime-configurable ranking (time decay + engagement), per-user preferences, engagement signals, user follows — done (caching layer arrives with scale work).
- Phase 8: search & discovery — Postgres full-text search over posts, comments, communities and users (generated tsvector columns + GIN indexes), filters, snippets, aggregate search, trending topics, related communities — done (search caching/typeahead arrive with scale work).
- Phase 9: moderation — community-scoped reports, moderator queue, actions (remove/lock content, ban users), action log, and appeals with reversible decisions — done (platform-wide staff tooling arrives with the trust & safety phase).
- Phase 10: notifications — outbox-projected inbox (mentions, replies, follows, moderation actions, appeal decisions), unread state, per-type preferences — done (email/push delivery and vote notifications arrive with later phases).
- Phase 11: media pipeline — self-hosted uploads (filesystem volume + Postgres metadata, no third-party storage), magic-byte type verification, size limits, owner-gated downloads that open up once media is attached to a visible post, image/video/gallery post types with 1-10 attachments — done (virus scanning, thumbnails/transcoding and avatar wiring arrive with later phases).
- Phase 12: email delivery — dependency-free SMTPS transport (node:tls) plus console fallback, MIME builder with dot-stuffing, outbox-driven verification and password-recovery emails, per-message delivery journal (email_messages with status/transport/error) — done (retry/backoff jobs, unsubscribe handling and inbound parsing arrive later).
- Phase 13: admin & platform tooling — platform stats API, user administration (suspend/restore with session revocation), platform roles (admin/staff) with guard rails, runtime platform settings (registration gate, maintenance message, upload limit) backed by platform_config, email delivery journal inspection, and platform audit-log query API — done (admin UI console and metrics dashboards arrive with the frontend phase).
- Phase 14: monetization & developer API — self-service API keys (hashed at rest, plaintext shown once), per-key rate tiers (standard/elevated/internal) with per-minute and daily quotas, rate-limit headers, daily usage journal, admin tier management (audited) — done (billing integration and OAuth apps arrive later).
- Phase 15: hardening & load tests — baseline security headers (HSTS in production), transport timeouts, per-IP throttle on auth endpoints, worker retention sweeps (outbox, login attempts, sessions, auth tokens) with the append-only audit log untouched, dependency-free load-test harness with recorded targets, living security checklist — done (WCAG/a11y work is scoped to the web client phase; soak tests and failure injection arrive with the reliability phase).
- Phase 16: beta, audits, reliability — email retry with exponential backoff (5 attempts) plus a due-message rescuer in the worker, graceful server shutdown, production readiness review (`docs/production-readiness.md`), known-limitations register (`docs/known-limitations.md`) — done. **Status: ready for open beta on a single self-hosted node.**
- Phase 17: web client — zero-dependency, accessible (skip link, landmarks, aria-live toasts, reduced-motion support), hash-routed SPA served by the API server itself (feed, communities, post + comments, voting, submit, login/register, notifications, profiles); traversal-proof static hosting; verification/reset tokens no longer returned in production — done (React/Next client with full WCAG audit is future work).
- Phase 18: anti-abuse & resilience — per-user trust scoring (signals-based, banded; restricted accounts cannot post links), optional registration proof-of-work (SHA-256, one-shot challenges, runtime toggle), admin trust inspection/recompute API, backup/restore drill script and runbook with WAL archiving for point-in-time recovery — done (event-driven trust recomputation and CAPTCHA provider integration are future work).
- Phase 19: semantic search & recommendations — pgvector post embeddings (worker-indexed on publish/update via the outbox), hybrid search blending full-text and vector candidates with reciprocal rank fusion (k=60), and a collaborative recommendation feed (community affinity + peer co-membership + popularity, time-decayed) behind a `recommendations_enabled` platform_config kill switch — done (neural embedding providers, comment embeddings and per-user ML personalization are future work).
- Phase 20: real-time & platform integrations — Server-Sent Events stream of notifications (cursor bootstrap, replay endpoint, heartbeats, session-or-OAuth auth), OAuth 2.0 authorization-code apps (hashed client secrets shown once, single-use 10-minute codes, 24-hour bearer tokens, read/write/notifications scopes), HMAC-SHA256-signed webhooks with at-least-once delivery, exponential backoff and an inspectable delivery journal — done (WebSocket transport, API-wide OAuth scope enforcement and per-app analytics are future work).
- Phase 21: AI moderation & media pipeline completion — dependency-free heuristic spam classifier (lexicon, link/URL-shortener/suspicious-TLD, shouting, stuffing and new-account signals) wired into the outbox: posts and comments are scored on creation with verdicts stored on the row, and anything over the runtime review threshold auto-files an anonymous report in the moderator queue (kill switch + thresholds in platform_config); uploads run a heuristic malware scan (EICAR, executable/script payloads) with per-file clean/infected status and dimensions, images get generated placeholder thumbnails, and avatars are wired end to end (PUT/DELETE /api/v1/me/avatar, public GET /api/v1/users/:username/avatar, avatarUrl on profiles) — done (neural moderation models, pixel-accurate transcoding and ClamAV-style engine integration are future work).
- Phase 22: federation (ActivityPub) spike — opt-in and off by default: WebFinger discovery, actor documents with per-user RSA keys, HTTP-signed (draft-cavage) inbox delivery verified against remote actor keys, an append-only inbox journal with replay deduplication, Follow/Undo/Accept handling in both directions (signed Accept replies, outbound signed follows with injectable transport) behind a `federation_enabled` kill switch and a `federation_require_signatures` toggle — done as a spike (content mirroring, follower feeds, instance blocklist UI and key rotation are future work).
- Phase 23: scale-out foundations — a Postgres-backed shared key-value store (shared_kv) with cache and cross-node fixed-window rate limiting (the auth throttle is now cluster-wide; in-memory fallbacks for no-DB mode), read-replica routing (SELECT/WITH without locking clauses go to an optional DATABASE_REPLICA_URL replica), a database circuit breaker (closed/open/half-open, fail-fast, env-tunable threshold) wrapping the request-path pool, and an AES-256-GCM/HKDF secrets vault now sealing federation signing keys at rest — done (Redis-compatible stores, full OpenTelemetry tracing and per-module bulkheads are future work).
- Phase 24: power features I — real-time event backbone (a migration-installed trigger pg_notify's every outbox insert on the `nume_events` channel; the worker listens via LISTEN/NOTIFY and is nudged to dispatch instantly, keeping the 1s poll as fallback), federation content mirroring (signed Create/Note deliveries are sanitized and stored in remote_objects, Delete removes them, and a read-only GET /api/v1/federation/timeline exposes the merged remote timeline), and API-wide OAuth scope enforcement (bearer tokens now need `read` for GET/HEAD and `write` for mutating methods on every route, enforced by a single request hook) — done (outbound note federation, remote notes in local ranking feeds, WAL logical-replication streaming and self-hosted neural models are future work).
- Phase 25: futuristic differentiators — post-quantum-ready hybrid webhook signatures (an `X-NUME-Signature-v2` envelope carrying HMAC-SHA256 plus an algorithm-tagged asymmetric slot filled by Ed25519 today, so an NIST PQC algorithm drops in with no receiver format change; SHA3-256 for hash agility; worker support via `WEBHOOK_ED25519_KEY`), autonomous trust (every post/comment/follow event re-runs the Phase 18 scorer, journaled to `trust_events`, broadcast as `trust.updated`, with an explainable self-service `GET /api/v1/me/trust` report), and CRDT collaboration (a deterministic LWW-register engine with Lamport clocks powering convergent post drafts via `GET/PUT /api/v1/posts/:id/draft`) — done (per-character sequence CRDTs, the full local-first sync protocol and KEM-based PQC key exchange are future work).
- Phase 26: deployment hardening - a worker image (the background worker is now containerized), a hardened server image with a built-in HEALTHCHECK that also ships the web client and the compiled core library, a production Docker Compose stack (pgvector Postgres, server, worker, Caddy reverse proxy with automatic HTTPS, health-gated startup order, shared media and pgdata volumes), a complete .env.example template, a one-command deploy script with post-deploy health verification, and an operations alerting checklist (docs/ops/alerting.md) - done (image registry publishing, Kubernetes manifests and provisioned Grafana dashboards are future work).
- Phase 27: web client v2 - the zero-dependency SPA gains a full search view over the Phase 8/19 search API (posts, comments, communities and people in one query-string-aware route), an explainable self-service trust report page (score, band, plain-language reasons, signal table, recent trust events), and a collaborative CRDT draft editor for post bodies (persistent browser replica id plus per-post Lamport clock in localStorage; losing races to a concurrent device shows the merged value for re-application), with search and trust added to the primary navigation and a regression test proving static serving still blocks path traversal - done (admin console UI, media upload UI in the composer and WCAG audit are future work).
- Phase 28: admin console UI - a tabbed console in the SPA over the Phase 13 platform API: live platform stats (users, communities, posts, votes, media, email journal health, outbox backlog, open reports), user administration with search and status filters plus suspend/restore and staff role grant/revoke, runtime settings editing (registration gate, maintenance message, upload limit), the email delivery journal and the platform audit log; server-side staff/admin authorization remains the single gate, so the console renders an access message for everyone else - done (community-scoped moderation queue UI in the console, API-key tier management UI and a dedicated staff dashboard are future work).
- Phase 29: composer, media and polls in the UI - the submit form now covers all six post types (text, link, image, video, gallery with 1-10 files, poll with up to four options) plus NSFW/spoiler flags; media uploads go as raw bytes to /api/v1/media (server-side magic-byte verification and worker scanning unchanged) and the returned ids are attached on publish; post pages render image/video attachments inline and interactive polls with live percentages, per-option vote counts, the viewer choice and re-voting; the API client gained a raw-byte upload path - done (draft scheduling UI, spoiler blur styling and gallery lightbox are future work).
- Phase 30: UI completion - scheduled posts (optional datetime in the composer publishes with status scheduled and scheduledFor), spoiler/NSFW posts render body and media blurred behind an accessible reveal button, post images open in a full-screen lightbox, and moderators get a community moderation queue page (#/mod/<slug> with status filters and inline resolution: dismiss, remove post/comment, lock post, ban user, with a note) linked from posts; this phase also fixes a Phase 29 regression where the post-view media block was partially written - done (WCAG audit and a platform-wide staff moderation overview are future work).
- Phase 4: communities — creation, membership, role hierarchy (owner/admin/mod), rules, bans, invitations, discovery, per-community audit log — done.

## Stack

| Layer | Choice |
|---|---|
| Backend | TypeScript / Node.js 22, Fastify, modular monolith |
| Shared library | `@nume/core` (config, logger, errors, db, outbox, queue, metrics) |
| Frontend | TypeScript, React, Next.js (Phase 3+) |
| Database | PostgreSQL 16 |
| Queue/cache | Postgres-backed job queue + outbox now; Redis-compatible optional later |
| Deployment | Linux, Docker Compose, self-hosted |

See `docs/adr/` for architecture decisions.

## Deployment (production)

    cp .env.example .env    # fill in secrets and your domain
    ./scripts/deploy.sh     # build, start postgres + server + worker + Caddy, verify health

Migrations run automatically at server startup. See docs/ops/alerting.md
for the minimum monitoring alert set.

## Development

```bash
npm install
docker compose -f infra/docker/docker-compose.yml up -d postgres
npm run build          # builds @nume/core first, then all workspaces
npm run typecheck && npm run lint
npm run test           # unit tests always; DB integration tests when DATABASE_URL is set
DATABASE_URL=postgres://nume:nume@localhost:5432/nume npm run test
```

## Migrations

Forward-only, transactional, tracked in `schema_migrations`. Defined in
`packages/core/src/db/migrations/` and applied by `runMigrations()` (server startup and tests).
Migration N+1 must never depend on being applied before N.

## License

AGPL-3.0-or-later. See `LICENSE`.
