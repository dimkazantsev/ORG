# Current checkpoint: native timed penalties on disposable ordinary timeline

Resumed actual head 5fe8a437ed15a8c83cd42e85b17b443d093258c7. Previous QWIZ Rust migration QA push 49983872565 and PR 49983879962 completed successfully; both contract and disposable-http jobs passed. Do not repeat bonus vote snapshot work.

## Implemented in this slice (new CI pending)
- 80efc798: fixture adds per-question frozen member cut_micros, blind_indices and penalty_remaining, plus persisted first_question and private seed on decision receipt.
- 9660fbde / 5ca67289: answer validation, early reveal on a subsequent accepted answer, and player snapshot read the same frozen per-run projection. Whole-second legacy JSON retained; fractional cut and duration sent numerically. Host/projector do not receive player penalties. Legacy player-level penalties remain supported and guarded.
- e9582a9a / 3b6b9dd4 / ef3a52e7: ordinary question opening projects existing native penalty::QuizPenalties under the room lock, persists first question and seed once, uses same seed on subsequent questions and same-round rewind; removes the earlier timed-penalty parking guard. The run members are deleted by existing rewind cascade and recreated. This is disposable stand only, not production schema.
- 49d09fe7: extend existing real TCP/PG scenario with both sabotage choices, 31s duration and 7.75s cut, unauthorized view protection, forbidden blind choice, stable allowed pair, stored receipt, answer rejection after private deadline, subsequent accepted answer revealing early and finale. Tests written but new run not yet verified. Previous native penalty oracle already checks three-question scope; new full multi-question/reconnect/rewind PG test still required.
- Verified diff against last head: seven files, all rust-core; no frontend or asset changes. No screenshot comparison, benchmark or 100-player test. No production database writes or merge.
- New CI at test commit: push 49984904572 and PR 49984910503 pending when checked. Verify final checkpoint head, not a canceled intermediate run. No measured latency claim.

## Resume here
1. Verify final head CI, inspect exact failure if any and fix. Add a real PostgreSQL multi-question sabotage scenario through three eligible questions, an ineligible question for Blind Zone, expiry, same-round rewind, stable seed, pause/resume and transaction rollback. Check against legacy SQL/JS field and duration semantics; do not rewrite completed projection.
2. Implement one-shot early-reveal wakeup when the final unanswered penalized member expires without any further submission; current answer-triggered completion works but standalone clock still uses shared deadline. Review per-player timing metrics and optimize deck prefix scan (currently loads prefix on each opening when timed award exists) before load test.
3. Test remaining score awards Teamwork, Momentum and Resource Intercept, tied/expired vote and no-target cases. Continue other minigames, multi-card identity, Secret Code pause/Finish, import, lobby/media and authenticated WebSocket. Whole-game parity, physical-device/UI comparison, 100-player load, native hosting and publication remain open.

---

# Current checkpoint: authorized single-query bonus snapshot

Resumed actual PR #276 head e23ae0033d2955146aaa3c40180689c8fa7a2b8c. No rewrite of the durable ballot or score-effect path.

## Implemented in this slice (verification pending)
- 0ce0825d6f98d8661e06a67893d5765bd6a94e79: rust-core/src/bonus_pg_stand.rs. Bonus view now uses one prepared PostgreSQL statement rather than four (metadata, tally, personal choice, timestamps). A materialized scope rechecks the existing projector/host/member access policy and one wall-clock instant; counts and personal ballots come from the same SQL snapshot. Existing public JSON fields and 46% stage cutoff retained. The enclosing arcade read remains a separate statement (two reads total on this path instead of five). No measured latency claim.
- 4fa68e438828d213274785de0ed28514406da083: rust-core/tests/geography_http_stand.rs. Extended existing Secret Code TCP/PostgreSQL test to verify empty and populated stage totals, private choice visibility, public/loser projection, can_vote, and the two deadline fields. No new test count claimed.
- No changes to HTML, CSS, JS, assets, production database or routing. No visual screenshot test, local Rust/PostgreSQL runner or benchmark executed: local git remote DNS failed and Cargo/PostgreSQL tools were not available. GitHub Actions on test commit were queued/pending when inspected (push 49983794833, PR 49983801049); must verify actual final head before marking verified. No merge or release.

## Resume here
1. Check actual branch head and QWIZ Rust migration QA on final head. Inspect failed steps, if any, and fix only the failure. Confirm the PostgreSQL snapshot test passes; then measure bonus read p95 and query count under concurrent load. Do not repeat the snapshot implementation.
2. Continue with Time Fog and Blind Zone: integrate penalty::QuizPenalties into ordinary open, answer, view, early completion and rewind, with exact microseconds, three eligible questions and deterministic option restrictions. Existing guard remains fail-closed until full integration. Add parity and real PG/HTTP tests for timed penalties, remaining score effects, tie/timeout and rollback.
3. Continue remaining tasks in the prior checkpoint below. Do not merge or publish until whole-game parity, authenticated WebSocket and 100-player staging test and native server hosting are verified.

---

# Rust checkpoint: Secret Code durable bonus voting and score effects

Draft PR #276, branch rust/migration-core-20261216. Resumed actual head 49ba824; previous CI 49980293094 passed 52 Rust, 12 JS, 15 HTTP/PG and one clock test. No newer Dot implementation found in available conversation context or this branch.

## Done
- Previous Secret Code lifecycle was verified without rewriting it. Added durable winner-only two-stage ballots, strict-majority option selection, 60-second default shared window and 46% strategy boundary, early completion notification, authorization under room lock, and unique decision receipt. Existing qwiz_vote_boost and arcade read shapes used. The vote query uses the frozen Secret Code electorate. No extra browser RPCs.
- Resolution records a chosen effect, next ordinary target card, and recipient (winner for support, ranked runner-up for sabotage), or an explicit no-effect decision. Shared timer/host command uses the same transaction. Countdown applies Headstart, Teamwork, Momentum or Resource Intercept using the existing effects::plan and marks the receipt applied atomically. Time Fog and Blind Zone choices are stored but block entry to the target ordinary card; not silently discarded. One Secret Code card per admitted room remains a limitation. Secret Code pause/Finish not yet supported.
- Extended real TCP/PG scenario with actual eligible winner, unauthorized losing team, invalid stage choice, two-stage Headstart vote, duplicate rejection, score award exactly once on opening next round and complete finale. Previous settlement rollback test retained. Other three score effects have prior native planner tests but not new end-to-end verification. Timing penalties need full native application/projection and rewind integration. Vote read currently adds SQL reads within the existing RPC; optimize into one consistent query before release. No new performance benchmark for this path.
- CI 49981900496 on 5fddfc4: both jobs passed, including 52 native Rust, 12 JS, 15 HTTP/PG and one standalone clock test; WASM parity 26895 bytes. The bonus scenario is part of the existing Secret Code HTTP test (not an additional test count).
- Compared changed files to previous commit: all within rust-core; no HTML/CSS/client JS/assets changed. Visual-regression skill used as constraint; no new actual screenshot comparison for bonus view. Production database/routing unchanged.

## Resume here
1. Verify latest branch and CI 49981900496. Fix any remaining failure only; do not rewrite Secret Code lifecycle, durable ballots or four immediate score effects.
2. Integrate Time Fog and Blind Zone from existing penalty::QuizPenalties into trusted ordinary open/answer/view/early-completion paths, including exact microsecond cuts, deterministic option restrictions, duration across 3 eligible questions, cleanup and safe rewind. Add end-to-end tests for sabotage and all remaining score effects, ties/timeout, authorization and rollback. Coalesce vote snapshot SQL into a single read with authorization. Keep unported cases fail-closed.
3. Integrate other minigames, multi-card identity, pause/Finish, full schema import, lobby/media, client logic and private WebSocket; physical-device/visual parity and sustained 100-player load. Provision verified Rust host and publish only complete tested release. GitHub Pages cannot host persistent native server.

No production deployment or paid services.
