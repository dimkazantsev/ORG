# Rust checkpoint: Geography answer snapshots aligned with SQL

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: 9df6a97.

## Done in this slice

- The loopback Rust answer path now returns the legacy-shaped player snapshots for a paused room, elapsed room deadline, inactive stage, a finished run, and a late-joining member with no eligible run. None writes a score, advances the question, or consumes a retry ID. An authorized paused player can resubmit the same ID after resume. A missing grant, wrong room/card, or expired session is still denied. Becoming ineligible hides even a previously saved answer receipt.
- Player and projector use the same synthetic room pause source. The authenticated scope and device grant are locked before the player's run. New answers still use three prepared SQL statements excluding transaction control; snapshot responses use two. The browser makes no added requests.
- A timed-out answer only advances the expired question(s), never scores the next question, and returns the SQL-style rounded display time. The wire value after expiry uses the first elapsed second; the durable timer start stays unchanged. The SQL oracle can theoretically sample both timestamps in the same microsecond; the parity test permits that specific one-second boundary.
- Native PostgreSQL paired tests use the pinned deployed SQL from repository migrations and synthetic twin rooms; the test still substitutes adjacent stage helpers. The old SQL request has no generation/retry ID and is not routed through the stand. The five stored-answer payloads matched in the run, including the two timeout examples. On the 32-player / 4-team synthetic burst, median p95 across three pairs was 286.69 ms SQL and 116.99 ms Rust, warm loopback without HTTP; no production speed claim. No user interface, WASM, live traffic, or deployment changed.

## Resume here without repeating validated slices

1. Replace the stage eligibility and early-advance shims. Start from repo candidates 20261208_atomic_early_completion.sql and 20261209_distinct_sabotage_effects.sql, pin the actually installed qwiz_geo_player_eligible, qwiz_stage_everyone_done and qwiz_tick bodies via read-only metadata, and replay them with schema-shaped fixtures. Rust does not yet advance a stage: verify the last eligible answer, simultaneous finishers, paused/timeout runs, and one transition per exact room/card generation. Do not add a client tick request.
2. Stage real-schema UUID mapping, Auth session lifecycle and trusted HTTPS key refresh; compare existing player and projector requests without adding polling or answer calls.
3. Measure equal sustained workloads once behavior is equivalent. Leave production on SQL until verified rollback and zero active games.
