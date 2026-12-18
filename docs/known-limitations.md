# NUME Known Limitations (v1 / open beta)

Maintained per the roadmap risk register (R12: overclaiming readiness).

## Architecture

- Phase 23 adds shared rate limiting/cache (shared_kv), read-replica
  routing and a DB circuit breaker; full multi-node deployment (shared
  nothing workers, autoscaling, multi-region) is still future work.
- Collaborative drafts (Phase 25) use a last-writer-wins register with
  Lamport clocks; per-character sequence CRDTs and the full local-first
  sync protocol are future work.
- Post-quantum readiness (Phase 25) is an envelope + Ed25519 slot; ML-DSA
  or other NIST PQC signatures land when Node exposes them, with no
  receiver format change. KEM-based PQC key exchange is future work.
- Trust recomputation is event-driven (Phase 25) with an explainable
  report; scheduled full-population recompute sweeps are future work.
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
- Federation (Phase 22, extended in Phase 24) is opt-in, off by default:
  WebFinger, actor documents, HTTP-signed inbox delivery, Follow/Undo/Accept
  handling and read-only Note mirroring into a federation timeline. Remote
  notes do not yet appear in local ranking feeds and outbound notes are not
  yet federated; instance blocklist UI, key rotation and follower feeds are
  future work. Actor private keys are sealed with the Phase 23 vault; a
  dedicated KMS and key rotation are future work.

## Messaging & notifications

- Notifications are in-product only; email covers verification, password
  recovery and (via outbox) transactional mail. No push notifications.
- Direct messaging is not E2E encrypted (roadmap: explicit v1 limitation).

## Content & media

- Thumbnails are generated with `sharp` (aspect-preserving PNG resizing) and
  served at `/api/v1/media/:id/thumb` with sandboxed CSP headers; video
  transcoding and external ClamAV scanning (beyond the built-in heuristic
  scanner for EICAR and executable/script payloads) remain future work.
- Closed in Phase 21: avatars are wired end to end (upload, public
  serving, profile wiring).

## Operations

- Vote-score reconciliation and retention sweeps run in the worker; there
  is no scheduling UI (operated via env/deployment).
- Email retry is capped at 5 attempts; permanent SMTP bounce codes (550-554)
  automatically add recipients to `email_suppressions`, manageable via the
  admin console.
- Closed in Phase 17: tokens are no longer returned in production; the
  zero-dependency web client ships with the server.

## Trust & safety

- Federation signing keys are sealed at rest with the Phase 23 vault
  (AES-256-GCM/HKDF from APP_SECRET); a dedicated KMS and key rotation are
  future work.
- The Phase 21 spam classifier is a deterministic heuristic ensemble, not
  a neural model; it auto-reports into the human queue and never removes
  content by itself. Model-based classification is future work.
- CAPTCHA/proof-of-work anti-flood lands before open registration at scale.
