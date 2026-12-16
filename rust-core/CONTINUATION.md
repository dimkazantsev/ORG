# Rust checkpoint: One-shot geography deadlines and recovery on the disposable stand

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: a245c08.

## Done in this slice

- A stand-only Rust worker subscribes to commit notifications, then reconstructs pending work from the current bound rooms and their persisted completion markers. It holds one monotonic alarm per room. PostgreSQL rechecks the exact generation, deadline, pause and room lock before every move. Duplicated notifications are wakeup hints, never instructions to advance.
- No periodic database scan: startup/reconnect reconstructs once, later notifications look up one room, and idle wakes do not execute SQL. A busy handoff retries only that room with bounded backoff. If the target still cannot open after the retry budget, durable state is kept and a later room/deck change or reconnect re-arms it. The worker example reconnects with backoff after connection loss.
- The stand pause command freezes the remaining phase time, shifts the active player's question clocks by the elapsed pause, and re-arms the same generation on resume. Duplicate and stale controls cannot move a later generation. Phase and answer-room clocks remain in sync.
- Real PostgreSQL tests check notification-driven arming, no transition while paused, the resumed timer, shared room lock recovery, duplicate/stale events, parking and recovery when decks appear, and missed completion/deadline after a PostgreSQL process restart. This is an opt-in stand, not a production service or a change to browser requests, assets or design.

## Reproduce on the stand

Initialize `geography_pg_stand` against the disposable loopback database, then run ignored `geo_phase_worker` test `deadline_worker_on_live_notifications`. It installs `tests/fixtures/geo_phase_worker.sql` and leaves two pending jobs without a listener. Restart the database process, then run `recovers_missed_work_after_postgres_restart`. The manual runner is `cargo run --locked --features pg-stand --manifest-path rust-core/Cargo.toml --example geography_phase_worker` against the same fixture. It refuses a non-loopback database or missing triggers. Never install the fixture on the production database.

## Resume here without repeating this slice

1. Connect the versioned answer/projector contract to the existing staging transport. Preserve identity, UUID mapping, authorization, projector visibility and the existing realtime/request budget. Prove that older payloads cannot answer for a new visit, keep the fallback, and do not add browser ticks.
2. Replace manually seeded revisit and deck fixtures with the actual moderator navigation and authoritative deck restoration paths. Verify room/pause/auth lifecycle, then test a full staged room with existing participant/projector requests and compare sustained latency at 6, 40 and the supported upper limit. Do not claim production speed based on isolated tests.
3. Require verified rollback and a zero-active-game release gate before considering cutover. No live deployment from this draft.
