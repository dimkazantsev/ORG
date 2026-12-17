# Current checkpoint: Captain Duel private recovery and prepared timeline launch

Resumed PR #276 head 5a94c70525ef988cfd5b5fecc4f24cbe4e8b81d6. Searched available Dot history; no later verified implementation found. Previous 19 HTTP/PG tests and one clock test passed at 6a852efb. Current QA 49994770338 contract passed but HTTP failed: job 154106796039, 19 passed / 1 failed. Exact failure is PostgreSQL foreign key ordinary_cards_room_fkey (prepared Captain fixture missing rewind_rooms binding), before any Captain HTTP assertion. Do not describe previous Captain integration test as successful yet.

## Implemented this slice
- 5a39763e9be8ffff0a8f74c705fe04c5c1fec630: Captain read-only single snapshot via existing qwiz_party_arcade_read with legacy extra.kind=memory, 12 private tile projections for the assigned captain only, open/matched icons, expired mismatch hidden without writes, public/team spectator progress, own team wallet and role. No deck is sent to spectators/host/projector. Extended existing HTTP test with reconnect reads, two independent decks, observer privacy, expiry, completion and disabled projector. Current dispatch adds one failed Captain lookup for non-Captain modes; unify mode dispatch later. Active team points are pairs*10, full completion-speed scoring and awards still pending.
- 67cf39af61ed37185d657ad3bfac119939177605: add missing rewind_rooms binding to failing test fixture before inserting ordinary_cards. Intermediate push QA 49995338044 contract succeeded; HTTP cancelled by next push, so correction not yet verified.
- 049408c46b79ff0ac48563698d4ede680cc06449: native Captain timeline entry after ordinary round results, 10s intro, prepared duration/config, explicit elected captain or earliest joined eligible fallback, independent shuffled six pairs per selected captain in one SQL insert, generation-scoped run, deadline and role-compatible state projection. Added actual timeline HTTP/PG test verifying intro, automatic launch, selected/fallback captains, valid private decks, spectator and no skip. No settlement yet; worker/host park launched Captain card intentionally. One visit per room retained pending generation-aware client protocol. Push QA 49995545549 pending at inspection. No new benchmark or load measurements.
- Rust Development Studio, UI/UX Design Studio (director, multiplayer screens, visual regression) and Software Engineering Studio (director, auth, CI, incremental, locks) instructions applied. Only rust-core source/fixtures/tests/checkpoint modified; no HTML/CSS/JS/media. No real screenshots/device test, no native production release.

## Resume here
1. Verify final head CI. Specifically captain_flip_persists_private_board_and_rejects_stale_or_foreign_requests, captain_timeline_launch_freezes_captains_and_deals_private_pairs and memory_durable_tests. Repair exact failures without disabling tests. Do not repeat completed read and launch code.
2. Implement Captain atomic settlement using existing captain_score/rank_teams, legacy ranking/reward rules and shared bonus authority. Freeze team roster and rating/bonus settings at launch; all captains finished triggers worker wake; timeout and host Next semantics, rollback and restart tests, public rank/awards and per-player stats. Remove park only when verified. Keep private board separation.
3. Complete outstanding Blitz statistics/nonzero resource intercept/tie/no-target, Secret Code Next/pause/Finish and autonomous fog eligibility rearm. Unify arcade dispatch and measure it; then Noise/Tug, Roulette, remaining modes, multi-card generation identity, import/lobby/media, client/WebSocket. Sustained 100-client staging load, visual/physical-device parity, native Rust hosting and actual release remain open. Draft PR #276 unmerged.

---

# Current checkpoint: measured faster native timer, Blitz bonus parity, Captain Duel write authority

Resumed actual PR #276 head a91a0b503577745d3490658ee078e312cd0e2015. Checked available Dot history and actual branch; no more recent implementation found at resume. Do not repeat earlier timer optimization or bonus authority.

## Verified
- Push QA 49993049057 succeeded both jobs, including 19 HTTP/PG tests and one clock test. Job 154101183634 records same-run 100-member, 100 warm samples each: shared p50=92 us, p95=109 us; original effective deadline p50=1654 us, p95=1694 us; optimized p50=939 us, p95=970 us (43.4%/42.7% less time). Differential oracle and eligibility notifications passed. No end-to-end 100-client load claim.
- 6a852efb0198fd374c0daa213f6a9584f369d02b: pass explicit manual Next authority through host control, transitions and Blitz boundary to shared resolver. Host Next during pending Blitz bonus closes with current tally and advances atomically; automatic worker still waits for complete or timeout. No change to Secret Code manual semantics in this slice. Extended actual Blitz timeline HTTP/PG test with all six effects plus manual/timeout (one-voter winner). Push QA 49994089954 both jobs success; job 154104450477 confirms 19 HTTP/PG and 1 clock test. Same-run timer repeat: old p50=1311 us p95=1345 us, new p50=744 us p95=774 us; shared p50=78 us p95=92 us. Resource Intercept case exercises receipt/applied path with zero transfer on a 7-point target, so nonzero transfer and rollback on Blitz source still need coverage (already tested for Secret Code). Blitz tie/no-target and player round stats still open.

## Implemented, latest CI pending
- 4d86ade9d9d75c8330516ca61a2df667a48b3422: started Captain Duel durable prepared visit. Read legacy 20261027_captain_memory_fast_flip.sql and 20261025_memory_runner_teamtap.sql and existing arcade.js. Reuse Memory primitive; validated snapshot restoration with matched mask, first and second tile, move count, mismatch expiry. Keep old ms API; new exact microsecond server API with 640ms mismatch and ceil wait response. Unit regression covers restore after mismatch, invalid snapshot, all six pairs. Fixture captain_runs/captain_boards freeze single visit and board/captain, unique per team/player. Authenticated qwiz_arcade_play flip RPC checks room/generation, session, assigned captain/current eligibility, phase, pause, deadline, and settled state under room/board lock. Returns clicked icons only; no hidden deck in RPC response. No-write duplicate/wait; complete state persists once. No automatic launch or read projection yet; host/worker park active Captain card deliberately.
- cf86d007c41ce59a2e404b952a76b478ee29c02c: disposable real HTTP/PG test for two private decks, unauthorized and noncaptain rejection, mismatch persisted and wait, matched pair, stale generation, paused/expired rejection, concurrent duplicate tile, six pairs, idempotent completion and no modification of rival board. New test not yet confirmed. Earlier native contract run 49994453917 success; HTTP job cancelled. Push QA 49994599398 on cf86d007 in progress. Verify logs before claiming success. No changes to HTML, CSS, JS, images or other frontend source. Skills used: Rust migration/checkpoint/testing, UI/UX visual regression and multiplayer screens, Software Engineering transactions/authorization/benchmarking/CI. Source diff only, no new screenshot/device comparison. Live game unchanged.

## Resume here
1. Verify latest CI, especially captain_flip_persists_private_board_and_rejects_stale_or_foreign_requests and memory_durable_tests. Fix exact failures. Do not repeat tested timer or Blitz six-effect/manual/timeout slice.
2. Implement Captain read-only private board projection matching legacy qwiz_party_arcade_read extra.kind='memory', tiles with clicked/matched icons only, scoreboard without decks, reconnect and expired mismatch projection. Automatic 10s intro, shuffled six pairs and frozen captain selection, worker settlement with existing captain_score/rank_teams/shared bonus authority and atomic receipts; all-captains completion and timeout, launch/restart/rollback tests. Keep one-visit guard until compatible generation protocol.
3. Remaining Blitz statistics/achievements, production object/media options, nonzero intercept and tie/no-target, Secret Code host Next/pause/Finish, and autonomous wake after final normal eligibility change. Unify arcade dispatch to remove extra lookup. Then Noise/Tug, Roulette, remaining games, import/lobby/media, client/WebSocket. Sustained 100-client staging load, visual and physical-device parity, Rust server hosting and actual release remain open. Draft PR #276 unmerged.

---

# Current checkpoint: shared Blitz bonus verified; native timer optimization

Resumed actual PR #276 head 23492c6179f1756fbc1e3bfc992578202198efea, which was newer than the previous written checkpoint 4d659688. Inspected its changes and completed CI rather than repeating prior work.

## Verified
- 4d659688: PR QA 49991469071 passed both jobs, including atomic Blitz settlement, rollback and finale. Job 154096037973 confirms 19 HTTP/PG and one clock test.
- 5de742dad4ca8dbe0a1e5747c34943e3f0955820 and 23492c6179f1756fbc1e3bfc992578202198efea were already present on resume. Shared durable bonus ballot and receipt authority for Blitz and Secret Code, common Tally/Resolve/Apply, frozen winner roster, actual bonus winner rather than ranking position for sabotage target, 60-second default, early completion. Existing integrated timeline test adds headstart and time fog, with next ordinary round receipt/effects. Push QA 49992296356 passed both jobs; job 154098771044 logs 19 HTTP/PG and one clock test, including extended Blitz scenario. No repeat of these changes. Prior wake benchmark same job: shared p50=122 us p95=139 us, effective p50=1743 us p95=1759 us. Existing shared bonus manual Next while ballot incomplete still parks; this differs from live moderator override. Remaining Blitz bonus combinations and production option/media parity not confirmed.

## Implemented, verification pending
- aaec86cde9c67b755d694172fdbbc8713fab8263: native wake computation uses a single generation-scoped roster/eligible/answered aggregate, with covering range indexes for visit membership and answer lookups. Preserve old SQL as disposable comparison oracle. Existing hundred-member benchmark now alternates shared, old and new paths (100 warm samples each) and tests legacy cut fallback, empty electorate and closed visit. New eligibility/cut-change notification trigger wakes only active native fog visits; worker refuses attachment if trigger absent/disabled. Existing real HTTP timed-effect test now checks notification and no phase change when eligible member is disabled/restored under room lock. No browser polling. All eligibility writers must hold room lock; production writers not ported yet. New measurements and CI pending at checkpoint; no claimed acceleration. No changes to HTML/CSS/JS, assets or live schema. No screenshots/device test.

## Resume here
1. Verify CI on latest head and logs for NATIVE_WAKE_COMPARE, differential results and eligibility notifications. Compare old/new measured p95 in same run; if regression, revise query with actual EXPLAIN ANALYZE. Do not repeat verified Blitz bonuses or settlement. Test autonomous reveal after final ordinary eligibility change and concurrent eligibility writer/worker. Ensure no extra query cost in non-fog rooms.
2. Complete Blitz bonus manual Next parity (explicit host bypass only), remaining shared effects/target/tie/timeout tests; per-player round statistics, achievements, option/media parity, one-visit guard until generation-capable client. Unify arcade dispatch to remove failed Blitz lookup on other modes.
3. Continue durable Captain Duel, Tug/Noise, Roulette and remaining mini-games; multi-card, Secret Code pause/Finish, import, lobby/media, client/WebSocket. Whole-game parity, real-device screenshots, sustained 100-client load, Rust hosting and production publication remain open. Draft PR #276 unmerged; do not claim production release.

---

# Current checkpoint: Blitz projection, automatic launch and atomic settlement

Resumed actual PR #276 head 05c011c94ef077ffb2adef29fd7f147f0f3b3dd5, matching latest available continuation. PR QA 49988701268 passed both jobs; job 154087026397 confirms 17 HTTP/PG tests and one ordinary clock test, including the previous Blitz voting/captain scenario. No repeat of completed vote authority.

## Verified
- 0895a7e32c444569244a589140e013a07fab3873: one read-only authorized MVCC snapshot for active Blitz via existing qwiz_party_arcade_read. Native window stage, exact UTC deadline fields, prepared option permutation, no answer/explanation before reading/finish, viewer's own choice/team tally, aggregate public/host progress, captain and final choice, reconnect reads, disabled projector denial. Tests extend existing voting scenario. Push QA 49990208757 passed both jobs, 17 HTTP/PG + 1 clock. Other arcade modes now incur one failed Blitz lookup before existing read; remove that extra query in a later unified mode dispatch benchmark. Current fixture supports text options and optional media URL, not all production object options.
- 303108217aa464882b9c3fd108a7dabfeea0bcba: prepared Blitz config and explicit captain assignment, timeline entry after ordinary stats, 10s rules intro, one automatic worker launch, freeze eligible roster and configured or earliest-joined fallback captain, copy private prepared question/permutation. One visit per room remains intentional. New actual timeline test passed (18 HTTP/PG tests in job 154092680193, run later cancelled during cleanup). Next successful complete QA verifies same changes.
- 136e96a8b4a966c60ad1c50a1f3ca5f2d484b485: disposable 100-member native wake query benchmark (50 ordinary and 50 penalized, 100 warm samples per query; verify eligibility change and final normal answer). Push QA 49990760300 succeeded, 19 HTTP/PG and 1 standalone clock tests, zero failures. Logs job 154093637787: shared deadline p50=87 us, p95=136 us; native effective deadline p50=1818 us, p95=1958 us. This quantifies added DB cost of effective deadline calculation, not a 100-client or whole-game load test. Optimize this measured path next; eligibility-change calculation verified, autonomous rearming after eligibility changes not yet implemented.

## Implemented, verification pending
- f534e568a230cb1e08aa5639a29d52aa5450502c: settlement uses legacy adaptive scoring from 20261205_adaptive_team_tap.sql, existing consensus_choice/rank_teams/bonus_eligible, exact rational support, earliest vote and position for reward winner. Freeze rating 0..10 and adaptive settings on opening; store per-team receipts, rating increments, correct-answer/consensus/participation/coordinated credits, ranking/winner/bonus eligibility in one transaction. Project team points and public awards into existing arcade response. Synthetic timeline test has both teams correct with rating 7, captain override and majority fallback, adaptive winner, forced wallet error rollback, no duplicate scores, then finale with min=11 to isolate no-pending bonus path. Native contract job succeeded; HTTP/PG job 154095234259 in progress in push QA 49991268309. Bonus eligibility only; actual shared bonus voting for Blitz not yet wired. Pending bonus parks (no silent skip), manual early settlement remains deliberately unadmitted. Player achievements/round result and production object options still incomplete. Existing Secret Code bonus tables/RPC unchanged.
- UI/UX Design Studio and Software Engineering Studio skills read. Diff from resume only nine rust-core implementation/fixture/test files plus checkpoint; no frontend CSS/HTML/JS/assets modified. No real-device or screenshot parity test. Production server/DB unchanged; no release.

## Resume here
1. Verify latest final head CI, specifically settlement/rollback/finale test. Fix exact failures only; do not repeat projection, launch, prior vote or timer benchmark.
2. Generalize verified durable Secret Code bonus authority (ballot/receipt/member/run sources) for Blitz without duplicating vote logic; use same 60s and two stages, target next ordinary card, score/time penalties, atomic resolution and no-target/tie/timeout. Add real PG/HTTP pending-vote and effect tests, manual Next parity, per-player stats/achievements and production option/media parity. Keep one-visit guard until card/generation protocol exists. Remove park only when confirmed.
3. Optimize measured native wake query (1.958 ms p95 on 100 frozen players), EXPLAIN internal joins, use same benchmark and correctness, implement eligibility-change rearm under room lock. Coalesce non-Blitz arcade lookup to avoid regression. Then remaining minigames, multi-card, Secret Code pause/Finish, import, lobby/media, client and authenticated WebSocket. Whole-game parity, visual/physical-device tests, sustained 100-client staging load, native hosting and publication remain open.

---

# Current checkpoint: Blitz PostgreSQL voting and captain authority

Resumed actual PR #276 head d71c9a10e9736d42f2271ca147ef32a244b2f89c. Checked available Dot history; older checkpoints only. PR QA 49987709385 completed with both jobs successful. Job 154083737603 logs show both BlitzWindow boundary tests passed; job 154083738016 shows 16 HTTP/PG tests and one ordinary clock test passed. Repeat benchmark on 3,000-question synthetic deck (60 warm samples): old p50 6134 us, p95 6299 us; new p50 110 us, p95 204 us. Not a whole-game speed result. Do not repeat completed bonus or BlitzWindow work.

## Implemented this slice
- 6504f63ec70e9506aaa8c391692ed2823cee38cf, one atomic nine-file commit: new disposable blitz_runs, blitz_members, blitz_votes, blitz_decisions tables; private prepared four-option question/permutation; one visit per room, stored generation and frozen member/captain identities, unique per-player ballot and per-team decision, indexed team counts. A deliberately manually prepared test visit only; automatic timeline entry and freeze not yet implemented.
- New blitz_pg_stand::Rpc and existing qwiz_consensus_vote HTTP shape (p_room, p_choice, p_phase) wired through authenticated adapter. Room and visit locks, session expiry and frozen/current membership check; fresh ballot timestamp read under lock; reuse BlitzWindow for reading/voting/captain/deadline authority. Upsert preserves legacy change-of-choice behavior. Current read projection and settlement not wired. A stale request cannot select a second Blitz visit because only one is admitted per room; generation must match stored visit. No client polling or UI change.
- Park unimplemented Blitz lifecycle in ordinary_results; prevent host pause/finish/back bypass while active. Existing Secret Code behavior unchanged. No automatic launch or score/bonus writes yet.
- Add real HTTP/PG test for auth, invalid choice/phase, reading lock, pre-cutoff captain rejection, changed ballot, concurrent voters, all-voted cutoff, captain-only final decision, pause, stale generation, timeout and unchanged scores. Synthetic prepared visit, not an end-to-end playable game. New push QA 49988511764: contract job succeeded; disposable-http job in progress at checkpoint. Do not claim new test passed before logs confirm.
- UI/UX multiplayer-game-screens and visual-regression skills read; source diff shows only rust-core files, no frontend assets. No screenshot or physical-device test, no new timer benchmark. Production unchanged.

## Resume here
1. Verify final head CI and specifically blitz_votes_and_captain_decisions_are_generation_scoped_and_serialized; repair exact failures. Do not rewrite vote storage or authenticated RPC. Current one-visit restriction is intentional pending compatible protocol.
2. Implement read-only role-filtered Blitz projection matching existing qwiz_party_arcade_read/consensus fields (hidden answer before settlement, own ballot and team-only counts, captain, vote_ends_at/ends_at), then automatic timeline entry/10s rules intro and prepared question/roster freeze. Wire worker and atomic settlement with score/rank/achievement/bonus receipts and rollback tests; reuse consensus_choice, rank_teams and existing bonus authority rather than duplicate it. Remove park only after verified. Review legacy adaptive ranking and exact rating point rules before scoring. No live UI routing until full parity.
3. Benchmark native wake planner on disposable 100-member roster; review per-player timing metrics; then remaining minigames, multi-card identity, Secret Code pause/Finish, import, lobby/media, client and authenticated WebSocket. Whole-game parity, visual and physical-device checks, sustained 100-player load, native hosting and actual release remain open.

---

# Current checkpoint: verified bonuses and measured bounded SQL; start Blitz

Resumed actual PR #276 head 6ef17221750ab7ca3c2b4072812252ea51006b11. Checked available Dot history; no later verified implementation for this branch. PR QA 49986897034 succeeded, 15 HTTP/PG tests and one ordinary clock test, both jobs passed. Previous bounded projection, all six effects and timer restart are verified.

## Verified in this slice
- 85afbd6496dffc01ffa43a805990721267e0b711: expanded Secret Code HTTP/PG scenario with tied vote, missing ranked sabotage recipient, expired vote (previous case retained), and rollback after failed second score update in Resource Intercept. Tie and absent recipient use explicitly synthetic frozen electorate/ranking fixtures; actual room transitions and database receipts exercised. Added SQL/Rust predicate parity (19 kinds including missing kind x 6 option representations) and disposable PostgreSQL benchmark. Push QA 49987273039: both jobs succeeded, 16 HTTP/PG tests and one standalone clock test, zero failures. Test logs job 154082212907.
- Measured on synthetic 3,000-question deck, prepared statements, loopback PostgreSQL, 60 warm samples per path alternating order: old p50 5668 us, p95 6072 us; new p50 120 us, p95 181 us. EXPLAIN ANALYZE old 1.863 ms (sequential scan and sort, 3000 rows, 250 shared buffer hits), new 0.031 ms (primary key scan + partial-index scan limited to 4, 1 row, 6 shared buffer hits). This measures query and row transfer, NOT end-to-end game speed, throughput or 100-player load. No production DB write. Native deadline planner cost and timing metrics still require measurement.

## Implemented (CI pending)
- ade9e46d3ae6676c81b06c9be1a95ce089058096: began Blitz Consensus native server phase contract in minigame.rs. Read actual legacy migrations 20261027_blitz_consensus_core.sql, 20261027_blitz_consensus_integrations.sql and 20261206_blitz_vote_early_cutoff.sql. Reuse existing cutoff algorithm, now parameterized for microsecond timestamps; new BlitzWindow supplies 3s reading, ceil(65% duration) voting cutoff (at least 7s), early transition after all frozen eligible players vote, overall deadline, captain-only final decision, invalid choice/phase/member/pause/settled rejection. Two unit tests cover precise boundaries including short-duration legacy display order and checked time arithmetic. Not yet attached to PostgreSQL lifecycle or RPC. Existing score/ranking/choice primitives not rewritten.
- UI/UX Design Studio visual regression and Software Engineering Studio benchmarking/incremental/SQL skills read. No frontend/CSS/JS/assets altered. No actual screenshot comparison or physical-device test; source diff only. Local environment lacks Cargo and psql; direct git remote DNS failed. GitHub Actions used for verification.

## Resume here
1. Verify final head CI and fix exact failures. Do not repeat bonus tests or bounded SQL implementation. Retain benchmark results above. Measure native wake planner p95 with frozen roster and eligibility changes, review timing metrics.
2. Continue Blitz integration: private prepared question/option permutation and frozen team/captain/eligible roster, generation/card-scoped persisted votes and captain decisions, authorized qwiz_consensus_vote RPC and read-only consensus projection, worker transitions, settlement/score/bonus receipts, real PG/HTTP tests including reconnect and two concurrent writers. Reuse BlitzWindow, consensus_choice, rank_teams and existing bonus authority. Legacy duration 5-6 seconds can project voting after finish but writes must reject at deadline; do not silently redesign.
3. Then remaining minigames, multi-card identity, Secret Code pause/Finish, schema import, lobby/media, client and authenticated WebSocket. Whole-game parity, visual/physical-device checks, 100-player staging load, native hosting and actual publication remain open. Keep draft PR and live version isolated until release gates pass.

---

# Current checkpoint: bounded native penalty projection and score award coverage

Resumed actual PR #276 head b5cd00f69b9da7946d3e21a1516d7e0187461351. PR QA 49985975970 succeeded, both contract and disposable-http jobs, including one-shot fog expiration. Push run 49985969504 was later cancelled. Previous code not rewritten.

## Implemented (new CI pending)
- 8bd2870c / 34efe7c8 / 6d40dc61: native penalty projection now loads only the current question JSON and at most four eligible question indices, using an indexed predicate in the disposable stand. Expired Time Fog rows filtered at source; no history read for Time Fog-only award. Rust shares the same projection function between full-prefix oracle and bounded recent-index calculation. New deterministic test covers 6,400 combinations with overlaps, future/spent awards and ineligible questions. No new browser calls. Eliminated transfer of all preceding question JSON and prefix allocation; SQL round trips unchanged. Relies on admitted complete basic deck (historical deck gap validation no longer performed at each opening); SQL eligibility predicate must match native kind/options rules. Actual query plan/p95 not measured.
- bb283414: extend existing HTTP/PostgreSQL scenario to Teamwork (+3 with one member), Momentum (+6 on 40), Resource Intercept (5 transferred from 50), check applied receipt and stale host control. Extend fog case to pause, resume, worker restart and competing worker, with exactly one phase event.
- e2be03c: expired vote with support majority but no option ballot; assert null decision, no bonus score and ordinary continuation.
- Push QA 49986804046 pending on e2be03c. Check final head, not cancelled intermediate run. No local test execution. Compare from b5cd00f shows only four rust-core code/fixture/test files plus checkpoint. No HTML/CSS/JS or media changes, no physical-device visual check. Production unchanged.

## Resume here
1. Verify final head native and HTTP/PG CI; fix exact failures only. Confirm new bounded projection, all six bonus choices, expiry and fog restart/race. Add tie and no-target cases, eligibility changes, SQL/Rust predicate parity test and rollback for immediate score awards.
2. Measure actual SQL plan, p50/p95 and deadline planner cost on disposable staging; check per-player timing metrics against legacy behavior. Do not repeat bounded projection. Add multi-card identity and remaining minigames (start with Blitz Consensus), Secret Code pause/Finish, import, lobby/media and authenticated WebSocket.
3. Complete client parity without redesign, physical-device visual checks, sustained 100-player staging load, verified Rust host and actual publication. Keep live game untouched until release gates pass.

---

# Current checkpoint: verified timed bonus scope and native expiration wake

Resumed actual head eee224cd9e617fad8fbd22cf74fbad3a8685a3bf. Previous push QA 49985048638 and PR QA 49985054129 both succeeded (contract and disposable-http). No newer implementation in PR #276 at resume. No rewriting prior native bonus projection.

## Completed and verified
- fcb86dc71350aca205329fb1fb59ab03bce1cf98 extends existing real HTTP/PostgreSQL Secret Code scenario to six questions for timed effects. Tests cover three-question Time Fog, three eligible-question Blind Zone (skips text), expiration, same-round rewind with stable seed and projection, stale generation rejection, pause/resume, rollback of pending award and ordinary run on forced projection failure, and final score. Push QA 49985557384 completed successfully, both contract and disposable-http jobs. Existing test count unchanged.
- No production schema, frontend, design or public contract changes in this slice.

## Implemented, verification pending
- 56cb6fd9 / 33905ba0 / 33c96474 / 170d4b3b: one-shot native fog expiration scheduling. Shared host/projector deadline remains unchanged. The worker plans the latest effective deadline among unanswered eligible frozen members, receives a committed answer notification only for native fog, and rechecks the effective deadline under the room lock before revealing early. No client polling or new RPC. Extended HTTP scenario to assert reveal before the shared deadline even if the penalized member never submits. Fixed ambiguous SQL join during source review. New test not yet confirmed; push QA 49985891620 pending at inspection.
- Diff from eee224cd touches only ordinary_clock.rs, round_pg_stand.sql and geography_http_stand.rs, plus this checkpoint. No screenshots or real-device regression tests, no latency benchmark, no 100-player test. Additional database work from notification and deadline plan must be measured; no speed multiplier claimed.

## Resume here
1. Verify QA on final checkpoint head. Fix exact failure only. Do not repeat already verified multi-question scope, rollback, pause or rewind coverage. Confirm one-shot expiration and test worker restart, two-worker race and paused cancellation on native fog specifically; verify eligibility-change assumptions.
2. Reduce prefix scanning for penalty projection and measure deadline planner/query cost and p95 on disposable staging. Review per-player timing metrics against legacy SQL.
3. Add end-to-end coverage for Teamwork, Momentum, Resource Intercept, ties, timeout and no-target votes. Then continue other minigames, multi-card identity, Secret Code pause/Finish, schema import, lobby/media, client and authenticated WebSocket. Preserve frontend and keep experimental branch isolated until whole-game parity, visual QA, 100-player load and native hosting are proven. No production publication yet.

---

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
