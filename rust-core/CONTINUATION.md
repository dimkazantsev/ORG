# Rust checkpoint: Geography RPC transport on the disposable stand

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: a750d79.

## Done in this slice

- The loopback HTTP stand now accepts the known RPC request bodies and method paths for `qwiz_geo_read`, `qwiz_geo_play`, and `qwiz_geo_projection`. The authenticated player request maps the public room UUID and checks the verified ES256 session, owner/device access, membership, and visit within the existing database reads. The public code returns only active geography aggregates, not individual records or answers.
- An existing player read yields a strong `ETag` naming the room UUID, visit generation, card and question index. The staging transport must copy it to `If-Match` on play and provide `Idempotency-Key` (16 bytes as 32 lowercase hex digits; retain for an exact retry). The original RPC bodies are unchanged. An absent or invalid precondition is rejected with 428; an unmigrated generation stays on the legacy route rather than silently rebinding to the latest question. Versioned reads are non-mutating and reuse the existing `_write_required` + null-play catch-up path if a prepared question expires. No initialization without an authoritative prepared deck.
- Actual loopback TCP + PostgreSQL tests exercise owner/device isolation and revocation, unmapped UUID, no write lock on a player read, aggregate-only projector, absent precondition, stale visit, same-visit retry, timeout reconciliation, and last answer through the HTTP path moving the bound room to results. The legacy comparator remains. Read and projection are separate one-query requests; no new gameplay request, timer or poll was added. Release browser files and WASM remain unchanged. Nothing deployed externally.

## Resume here without repeating this slice

1. Replace manually seeded visits/decks with the actual moderator navigation and authoritative deck restore on the staging stand. Load the true room-build snapshot and deployed navigation semantics before wiring authoritatively; keep older clients on the legacy route. Use the existing read/play/projector requests and add no browser ticks.
2. Verify a complete staged room using the browser transport adapter with the new conditional headers, existing realtime recovery and live-shaped UUID/Auth lifecycle. No changes to browser design; preserve existing request budget and verify old clients continue using the fallback. Measure authorized end-to-end performance under 6, 40 and the supported upper limit with the same fixtures and request budget. Isolated HTTP checks here are not physical-device or production validation.
3. Require verified rollback and a zero-active-game release gate before considering cutover. No live deployment from this draft.
