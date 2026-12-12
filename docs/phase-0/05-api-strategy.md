# NUME — API Strategy

Version 0.1 (Phase 0)

## Principles

- Versioned REST (`/api/v1/...`), JSON, camelCase over the wire, snake_case in Postgres.
- Contract-first: OpenAPI 3.1 generated from typed route definitions; TypeScript client generated for the web app from the same spec.
- AuthN: httpOnly session cookie for the first-party web app; `Authorization: Bearer` for API clients (OAuth 2.1 client-credentials + authorization-code with PKCE in Phase 13).
- AuthZ: every route declares required role/policy; enforced by a shared policy engine — never inline in handlers.
- Server-authoritative values: clients never send scores, counts, or computed fields.
- Idempotency keys for mutating POSTs from API clients.
- Cursor-based pagination everywhere (?cursor=&limit=, max 100).

## Resource map (v1 surface, implemented across phases)

```
POST /auth/register | /auth/login | /auth/logout | /auth/mfa/verify | /auth/recovery/*
GET  /me · PATCH /me · DELETE /me · GET /me/export
GET  /users/{username} · GET /users/{username}/posts
POST /users/{username}/follow · DELETE ...
GET  /communities · POST /communities · GET/PATCH /communities/{slug}
POST /communities/{slug}/join · DELETE /leave · GET/PATCH /members
POST /communities/{slug}/bans
GET  /posts?feed=home|popular|latest|following|community:{slug}
POST /posts · GET/PATCH/DELETE /posts/{id} · POST /posts/{id}/vote · /lock
GET  /posts/{id}/comments?sort=best|new|top · POST .../comments
PATCH/DELETE /comments/{id} · POST /comments/{id}/vote
POST /reports · GET /moderation/queue · POST /moderation/actions · POST /appeals
GET  /notifications · PATCH /notifications/{id}/read · GET/PATCH /me/notification-prefs
GET  /conversations · POST /conversations · GET/POST /conversations/{id}/messages
POST /media/uploads (register) · PUT to storage URL · POST /media/uploads/{id}/complete
GET  /search?q=&type=post|community|user|comment
Admin: /admin/config /admin/users /admin/communities /admin/flags /admin/audit /admin/health
Developer (Phase 13): /dev/clients /dev/webhooks /dev/events
```

## Error contract

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "...", "details": [], "requestId": "..." } }
```

Stable codes: UNAUTHENTICATED, FORBIDDEN, NOT_FOUND, VALIDATION_FAILED, RATE_LIMITED (with Retry-After), CONFLICT, PAYLOAD_TOO_LARGE, INTERNAL.

## Non-functional requirements

- p95 API latency < 300 ms for reads, < 500 ms for writes (benchmark targets, Phase 14).
- Rate limits per IP, per user, per API tier (token bucket in cache layer, Postgres fallback).
- CORS: allowlist only; no wildcard in production.
- All mutations audited where authorization-relevant.
