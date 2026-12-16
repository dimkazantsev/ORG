# Rust checkpoint: Durable phase relay and safe new-room drain

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: 28c2e91.

## Done in this slice

- The private browser rehearsal now receives actual committed PostgreSQL phases, rather than manually entering the results screen. A loopback WebSocket relay delivers only the room code, generation and public phase hint in the existing phase-event shape. It uses the persisted journal as the source of truth, orders by generation, and resumes from a cursor after reconnect. PostgreSQL notifications only wake the relay; duplicate or missed notifications do not become repeat state changes.
- The original geography player and projector renderer and moderator Next handler exercised this transport. The projector rejoined the same topic after being disconnected through the round-results transition; it received the current phase before a deliberately replayed, real older hint and ignored the latter. The stand browser harness still isn't the complete public site's shells or hosted Supabase Realtime.
- The stand can stop admission of future Rust rooms without changing authority for a running room. One transactional gate serializes new imports against the switch; the operator supplies an exact revision, a stale operator action fails, and closed admission leaves existing Rust progress readable. It does not forward an active room or an uncertain answer to SQL. The existing stand importer example accepts `--status`, `--drain REVISION` and `--enable REVISION`; those commands are loopback-only.
- A five-question backend comparison uses the same decks, stored inputs and roster for Rust and the fingerprinted SQL oracle at 6, 40 and 80 participants. Clock arming waits for prepared connections on both sides. All 630 answer outcomes, team totals and projector aggregates matched, with one Rust receipt per answer. p95 (SQL → Rust) was 186.1 → 32.8 ms at 6, 514.6 → 236.1 ms at 40, and 855.3 → 364.3 ms at 80. This is one local paired backend run per tier with opened connections, not HTTP/production performance or a full quiz.
- Release assets and requests are unchanged. This draft is not a production deployment.

## Resume here without repeating this slice

1. **Remaining staging gate for Geography:** run the actual participant, moderator and projector shells against an isolated production-shaped Realtime session and existing SQL. Prove the drain flag routes only new eligible rooms to SQL (not retries or active Rust rooms). Rehearse failures, authentication/session renewal, and a complete rollback time. The local Docker daemon was unavailable in this turn; the verified loopback relay provides the stage fallback, not proof of Supabase deployment.
2. **Whole-game migration:** move the ordinary round lifecycle/answer and scoreboard transport off SQL next, using the existing native round rules as the starting point. Do the same for voting/penalties, all mini-games, session/lobby/host and projector flows. Maintain a route inventory with exact parity and latency evidence; do not claim "full Rust" while production RPCs still provide game authority.
3. **Publication:** require identical-request end-to-end loads, verified fallback and artifact, real-device/layout checks, and no unfinished games at cutover. Working production and user data remain untouched.
