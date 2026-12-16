# Rust migration checkpoint: Restore saved geography runs

Branch: rust/migration-core-20261216 (draft PR #276). Previous checkpoint: 2d4ade4.

## Done in this slice

- Added a bounded, server-only decoder for the existing `qwiz_geo_runs.tasks` JSON shape. Original questions, choice order, question labels, location IDs and opaque answer tokens survive reconnect and restart without new randomness.
- Restore validates supported modes, answer/option membership, unique opaque tokens, and payload shape. Unexpected legacy data produces a structured error with no private field values; the future adapter must keep that run on the legacy SQL path. No data is migrated in place.
- Restored and generated tasks share one grading/timing engine; the public restored projection matches the existing allowlist. A trusted catalog supplies the current Locate answer label only during feedback; the question shows its original saved text. Missing trusted label returns a fallback error.
- In-memory PostgreSQL oracle: 9 saved question projections and 9 grading results from the original RPC; the 204 geography comparisons from the previous checkpoint still pass. This does not exercise live authentication, authorization, concurrency, locks or commit behavior.

## Next unstarted implementation

1. Add an isolated transactional geography API adapter using `geography/restore.rs` and `state.rs`. Bind the authenticated session and existing role/roster rules to room, team, player and card before loading private tasks. Preserve the existing RPC response/projection and load the current trusted Locate label without adding client requests.
2. Lock or version-check the authoritative run, persist the run and team score in one transaction, and prove that retries or simultaneous submissions do not duplicate points or use a stale answer. Document legacy input behavior when the client does not provide an idempotency key. Reconnect and restart must keep original tokens and snapshots. Handle invalid decks with the existing SQL implementation.
3. Then link other Rust game modules through the same adapter, and run production-like latency/request-budget and role parity gates independently. No paid hosting, live database changes or production switch until rollback, deployment approval and safe room state are verified.

The main branch, browser WASM and live room/API paths are unchanged.
