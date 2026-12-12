# NUME — Project Directory Structure

```
nume/
├── README.md
├── CONTRIBUTING.md
├── SECURITY.md
├── CODE_OF_CONDUCT.md
├── LICENSE
├── docs/
│   ├── phase-0/                  # planning package
│   ├── adr/                      # architecture decision records
│   └── operations/               # deployment, backup/DR, ops manual (later phases)
├── apps/
│   ├── server/                   # modular monolith (Fastify, module folders)
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── shared/           # config, db, logging, errors, authz, events/outbox
│   │   │   └── modules/          # one folder per domain, public-api.ts per module
│   │   ├── migrations/           # versioned SQL migrations
│   │   └── test/
│   ├── worker/                   # background jobs (Phase 2+)
│   └── web/                      # Next.js frontend (Phase 3+)
├── packages/
│   ├── contracts/                # OpenAPI spec + generated TS types (Phase 5+)
│   ├── design-system/            # tokens + React components (Phase 3+)
│   └── config/                   # shared eslint/ts/prettier configs
├── infra/
│   ├── docker/                   # Dockerfiles, docker-compose
│   ├── iac/                      # infrastructure as code (Phase 15)
│   └── scripts/                  # backup, restore, maintenance
└── .github/workflows/            # CI pipelines
```

Only implemented packages exist as code. Placeholder packages are not committed until they contain real code (Phase 1 rule).
