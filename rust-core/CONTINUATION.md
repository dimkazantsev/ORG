# Rust checkpoint: Geography early-completion gate

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: fd8ae8c.

## Done in this slice

- A final accepted answer can now close the geography stage in the disposable Rust/PostgreSQL stand by recording one durable completion marker for its room/card. Score, question progress, replay receipt and the marker are in one transaction. Two cross-team last answers racing with a retry still produce one marker and two scoring receipts. Nonfinal answers keep their previous SQL statement count, and the extra readiness check is server-side only after a new final answer. No new client request.
- A dedicated per-card marker serializes final submissions without upgrading the shared room lock. The check runs in a fresh READ COMMITTED statement, after waiting for a previous finisher, so the fast finisher cannot miss the other's committed progress. The test fixture expects roster/generation updates to obey room-lock discipline; this is not a live Supabase rollout.
- The separate native SQL oracle uses the fingerprinted deployed geography eligibility function (repository 20261208_atomic_early_completion.sql) and the geography branch of qwiz_stage_everyone_done (next/perf/postgres-20261209/read-write-locks.sql; the deployed ordinary-question branch differs). Team and player caps, excluded players, missing runs and paused/expired answers are exercised. The roulette lookup and stage tick use test substitutes. The Rust marker is not wired to the actual post-stage successor or the public projector.
- The exact deployed qwiz_tick body was identified in qwiz_tick_nonblocking_perf.sql. This change did not port its next-phase orchestration or timeout/backstop, did not implement repeated activation of the same card position, and changed no design, WASM, browser/game traffic or live tables.

## Resume here without repeating this slice

1. Wire the durable marker into the real stage successor on an isolated schema-shaped stand. Compare the deployed geography successor chain qwiz_tick -> qwiz_tick_pre_noise (catalog definition MD5 9b1e118b8a10ff1c338f87ba31f7d1c2) -> qwiz_advance_room (19b72984688fec666c7deac64504c9fd) and verify one transition per authoritative stage instance, including repeated card positions, simultaneous finishes, deadline-only completion, pause/resume and retry after restart. No new browser tick/poll.
2. Stage real-schema UUID mapping, Auth session lifecycle and trusted HTTPS key refresh; confirm player/projector read parity, handoff and rollback.
3. Repeat equivalent sustained load after stage successor parity. Leave production on SQL until verified rollback and zero active games.
