# Rust checkpoint: Live-shaped geography phase routing on the disposable stand

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: 7c0135a.

## Done in this slice

- Server-only Rust in `geo_phase.rs` follows the shipped room timeline: Geography -> same-card round statistics -> the next intermission or intro, a normal-round countdown, or finish. An intro restores its queued settings and kind; geography receives its legacy duration. The destination handler still owns gameplay for other modes.
- A separate PostgreSQL phase driver (`geo_phase_pg.rs`) applies a trusted completion or due event in the stand. It looks up the exact room/generation, does not wait on a held room lock, reads only the current and (for statistics) next card, and commits the phase, deadline and outgoing journal row atomically. Duplicate callbacks and a callback for a previous visit to a reused card cannot advance the current phase. The test explicitly seeds the revisit; it is not moderator navigation.
- Four Rust contract tests and two opt-in PostgreSQL integration tests. Eighteen comparisons use the captured fingerprint of deployed qwiz_advance_room, the exact repeated timer expression from qwiz_tick_pre_noise, and the deployed geography duration helpers. Coverage: sequence memory/russia-map intros, regular round with explicit/implicit first question, blitz/direct activity, break, and finale/end-of-timeline. Separately checked duplicate delivery, pause, future deadlines, skipped lock, reconnect, and a stale generation on a reused card.
- Isolated phase snapshots and a journal only. The existing forward-only stand remains a comparator; the new driver is not yet connected to its answer endpoint, projector, production payloads or a scheduler. No browser files, assets, client network behavior or live database changes. No new end-to-end performance claim.

## Resume here without repeating this slice

1. Bridge the phase driver to the geography answer adapter, keeping immutable timeline configuration and scoping runs, receipts and the completion gate by the activation generation (not a card number). Preserve authorized receipt replay across phase changes, without allowing an old answer to write against a reopened card. Publish the stand's phase and the new activation's clocks/decks together, then remove the opt-in forward-link route only after matching regression coverage.
2. Connect a trusted one-shot deadline source and recovery of a skipped handoff on staging; verify pause/resume, exact-deadline and stale callback races, and after restart. Compare projector/player state and the existing realtime contract before wiring any browser traffic. Do not add browser ticks.
3. Check UUID mapping, Auth lifecycle, same-request-budget sustained workloads, and rollback before considering cutover. Keep the zero-active-game release gate. No live rollout in this branch.
