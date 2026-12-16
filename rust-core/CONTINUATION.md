# Rust checkpoint: Geography answers drive phase transitions on the disposable stand

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: 7a30110.

## Done in this slice

- The opt-in versioned geography answer path now drives the timeline router. Last eligible answers commit receipts and a generation-scoped completion marker before attempting an exclusive transition. If the room is busy, completion stays durable and a later trusted invocation can recover it. Completion cannot move the bound room before that marker exists.
- Runs, receipts and completion markers are scoped by room, card and generation. Once a card opens again, a fresh answer from its old visit is denied; the identical authorized retry from that visit can still return its original receipt without scoring again. The generation-zero comparator and HTTP wire contract still work as before.
- Opening a geography intro atomically publishes phase, shared deadline, the new visit's player clocks, settings and stand projector aggregates. An incomplete set of prepared decks rolls back the whole phase change. Geography results close answer acceptance while retaining historical receipts. No extra database round trip for an ordinary answer, no added browser request or change to browser files, and no production write or deployment.
- Real PostgreSQL integration checks concurrent final answers, held room lock and subsequent recovery, refusing a missing deck, replay and fresh answers under a repeated logical card, projector reset and consistent clocks. The moderation revisit and decks are explicitly seeded. The phase/answer HTTP wiring, renderer, and trusted event source are not migrated to the live system.

## Resume here without repeating this slice

1. Add and test an isolated trusted one-shot deadline/recovery source for the bound phase driver: publish the generation and deadline, re-arm on resume using the adjusted deadline, retry busy handoffs, and recover outstanding work on startup. Do not add browser polling or turn retries into recurring scans. Exercise duplicate/stale orders, pause/resume boundary, restart and missed delivery. No live scheduler.
2. Connect the versioned answer/projector contract to existing transport on staging. Preserve player identity, authorization and UUID mapping, projector visibility and existing realtime request budget. Replace manual revisit and prepared deck fixtures with the real moderator/reentry and restore paths. Keep the legacy route until checked parity and rollback.
3. Measure sustained same-request-budget staging throughput and latency once both routes can be exercised end to end. Keep the zero-active-game release gate. Do not publish to production from this draft.
