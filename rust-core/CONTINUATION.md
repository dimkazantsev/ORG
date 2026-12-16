# Rust checkpoint: Geography SQL parity and projector read

Branch: rust/migration-core-20261216 (draft PR #276). Previous checkpoint: 061041f.

## Done in this slice

- Added a native read-only projector adapter for the disposable PostgreSQL stand. One prepared query validates the current room/card scope and retrieves player/answer/correct aggregates. Rust emits the existing projector JSON fields, without individual results, answer IDs, or deck data. This is not an HTTP route and no client calls it yet.
- Ran the native comparison on PostgreSQL 17.9 using four repository function bodies verified against read-only fingerprints of the deployed geography answer/projection RPC and timer helpers. The SQL runs in a separate test schema against synthetic twin rooms; its adjacent eligibility/room-transition helpers are fixture shims, not full production dependencies.
- Compared correct and wrong answers, last answer, one or all questions expiring, pause, end of room, late join, stale generation and secondary-account grant behavior. Team scores and projector aggregate counters matched. The Rust projector also matched inactive/paused and empty-roster cases. In the five answer cases, three payloads matched exactly; the two timeout cases had only the one-second clock-sampling difference. Paused, closed and late-join Rust outcomes still differ from the old SQL success-shaped snapshots. Old SQL cannot reject stale generation or guarantee idempotency. The Rust stand does not advance an entire live room.
- Compared bursts at 8 players/2 teams and 32/4, three pairs each (120 responses per implementation). Median of the three p95s: 8/2 SQL 78.44 ms, Rust 39.86 ms; 32/4 SQL 289.12 ms, Rust 118.53 ms. Both paths used prepared statements and warm loopback DB connections. These measurements compare a legacy SQL function with the experimental native transaction, not HTTP, iPhone, Supabase, production traffic, or sustained load.
- No changes to next/, browser WASM, live tables, game requests, or design. No cutover.

## Resume here without repeating validated slices

1. Add a compatibility boundary on the stand for pause, closed and ineligible snapshots and the timeout clock; assert the whole wire result and last-answer/score details. Keep old clients on original SQL and test same-request generation/retry metadata for newer clients. Do not add polling or an extra answer call.
2. Replace fixture shims for stage eligibility and early advance with version-checked, schema-shaped dependencies. Add real-schema UUID/authorization and stage transition tests, and verify both player and projector reads from the existing client with no added traffic.
3. Re-run paired sustained workloads once behavior is equivalent. Validate trusted HTTPS key refresh and staging session lifecycle before enabling anything externally. No live switch without verified rollback and the zero-active-room gate.
