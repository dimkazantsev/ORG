# Rust checkpoint: Forward successor and deadline event on the geography stand

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: f349c33.

## Done in this slice

- The disposable stand can now open the configured next geography card. A new final eligible answer commits its score and receipt, then makes a nonblocking attempt to apply the durable completion marker. A separate trusted server deadline event can call the same transition without any browser call. It moves the exact current card only when unpaused and complete or due. A busy room skips the attempt without dropping the durable mark.
- Room card, new deadline, pre-seeded player clocks, projector title/count and transition journal update in one PostgreSQL statement. The plan is deliberately forward-only; missing next-card data, a stale callback or a paused room makes no change. A matching authorized receipt is still replayable after moving to the next card. New old-card submissions remain rejected. No new SQL round trip for ordinary answers and no client request/poll or new external endpoint.
- Isolated tests exercise early completion, a deadline while paused and after resume, competing duplicate deadline events, a held room lock, missing successor data, next-card timer and projector data, and replay across database restart. SQL oracle regressions still test the fingerprinted answer and eligibility paths. No design, assets, browser WASM or live tables changed.

## Resume here without repeating this slice

1. Replace the pre-seeded forward-only plan with the real isolated runtime sequence for geography: deployed qwiz_tick -> qwiz_tick_pre_noise (9b1e118b8a10ff1c338f87ba31f7d1c2) -> qwiz_advance_room (19b72984688fec666c7deac64504c9fd). Stage result/intro/next-mode routing, card reentry with an authoritative activation ID (not card number alone), and state/realtime parity. No new browser tick.
2. Connect and verify a trusted deadline event source and recovery for a skipped handoff on staging. The stand currently exposes a native event handler; it does not run a periodic scheduler or modify the public deployment. Compare actual UUID mapping, Auth lifecycle and existing player/projector requests before an external test.
3. Repeat paired sustained workloads after real stage parity. Keep rollback and the zero-active-room release gate. No production cutover in this branch.
