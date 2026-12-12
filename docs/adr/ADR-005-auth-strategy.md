# ADR-005: Session cookies for web, OAuth 2.1 for API clients

Status: Accepted (Phase 0)

Decision: first-party web uses httpOnly, Secure, SameSite=Lax session cookies (hashed at rest, rotating). API clients use bearer tokens; full OAuth 2.1 (PKCE) lands in Phase 13.
Authorization is enforced by a central, deny-by-default policy engine, never inline in handlers.
