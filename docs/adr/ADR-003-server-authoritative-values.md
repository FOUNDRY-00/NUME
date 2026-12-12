# ADR-003: Server-authoritative voting, scores, and ranking

Status: Accepted (Phase 0)

Decision: clients never submit scores, counts, or ranking values. Votes are unique per (user, target) via DB constraints; scores are computed server-side with an append-only vote-event ledger.
Rationale: manipulation resistance; reconciliation and audit.
