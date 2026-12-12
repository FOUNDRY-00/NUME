# NUME

**NUME** — a sovereign, community-driven discussion platform. *"Where Knowledge Meets Community."*

NUME is independently owned and operable: its application code, data model, ranking, moderation,
and deployment are NUME-owned. It does not depend on any third-party social platform to function.

## Status

Phase 1 (repository scaffold, standards, CI). Phase 0 planning package lives in `docs/phase-0/`.

## Stack

| Layer | Choice |
|---|---|
| Backend | TypeScript / Node.js 22, Fastify, modular monolith |
| Frontend | TypeScript, React, Next.js (Phase 3+) |
| Database | PostgreSQL 16 |
| Cache/queue | Optional Redis-compatible behind abstraction (Postgres default) |
| Deployment | Linux, Docker Compose, self-hosted |

See `docs/adr/` for architecture decisions and `docs/phase-0/` for requirements, threat model,
roadmap, and risk register.

## Development

```bash
npm install
npm run typecheck && npm run lint && npm run build && npm run test
docker compose -f infra/docker/docker-compose.yml up -d   # local Postgres
```

## License

AGPL-3.0-or-later. See `LICENSE`.
