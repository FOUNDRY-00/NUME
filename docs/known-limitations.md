# NUME Known Limitations (v1 / open beta)

Maintained per the roadmap risk register (R12: overclaiming readiness).

## Architecture

- Single-region, single-node deployment. Scale-out (read replicas, shared
  cache, shared rate-limit store) is future work.
- Ranking tuned for moderate scale; the runtime-configurable engine (Phase 7)
  is the tuning surface, not a personalization ML system.
- Semantic search (Phase 19) uses a deterministic hashing embedder
  ("nume-hash-1"), not a neural model; swapping in a real embedding provider
  is future work. The recommendation feed uses collaborative community
  signals, not personalized ML profiles.
- Real-time updates (Phase 20) are Server-Sent Events with per-user
  notification polling; WebSocket transport and multi-node fan-out are
  future work. OAuth tokens authorize the realtime stream and identity
  endpoints; API-wide scope enforcement is future work.
- No federation. NUME is sovereign and self-hosted by design.

## Messaging & notifications

- Notifications are in-product only; email covers verification, password
  recovery and (via outbox) transactional mail. No push notifications.
- Direct messaging is not E2E encrypted (roadmap: explicit v1 limitation).

## Content & media

- Thumbnails, transcoding and virus scanning are not implemented; uploads
  are type-verified by magic bytes and size-limited only.
- Avatars are stored but not yet wired into profiles.

## Operations

- Vote-score reconciliation and retention sweeps run in the worker; there
  is no scheduling UI (operated via env/deployment).
- Email retry is capped at 5 attempts; bounce/complaint (suppression-list)
  handling is not implemented.
- Closed in Phase 17: tokens are no longer returned in production; the
  zero-dependency web client ships with the server (React/Next client with
  full WCAG audit is future work).

## Trust & safety

- Moderation is human-powered; there are no automated spam classifiers.
- CAPTCHA/proof-of-work anti-flood lands before open registration at scale.
