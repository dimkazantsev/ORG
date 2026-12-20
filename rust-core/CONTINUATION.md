# Real editor save, reopen, compile and Intro on the Rust stand

Base 5428a3371cae605ea00d41732d8c721b29a1f7b9: that parent proves the
prepared Roulette/Tap Battle pair, not the editor. Its original editor RPC
returned HTTP 404. This slice runs the original editor's overview,
build_save and build_get against persisted owner-scoped build and card rows.
The Rust compiler reads real bank records at preparation, selects distinct
least-used tasks, shuffles answers and remaps the correct index. It reuses
the established SQL content key, catalog usage and common-settings policy.
No compiled build or timeline is seeded for this path. The old precompiled
fixtures still serve the earlier prepared lanes.

A moderator built and saved six cards via the original UI: Intro, ordinary,
Roulette, Tap Battle, ordinary, finale. A fresh browser context reopened
the same saved build. Preparing its room produced two questions from the
seeded source topics, with source-correct option text after shuffling and
the real card positions. The original host, player and projector showed the
separate nine-second Intro, then the ordinary countdown and bank question.
One ordinary answer scored ten points; all three views reached Roulette.
The previous prepared-path proof covers the bonus pair through finale, but
this newly saved-deck browser proof stops at entry into Roulette.

Functional gates: real PostgreSQL, HTTP, WebSocket and Chromium; one editor
save, no new game polling, subscription or frontend changes. Synthetic
direct requests verify that a participant and a different moderator cannot
read/replace the saved build. An owner's invalid inherited setting after
the attempted update returns 400 and preserves the previous title and all
saved card rows. Native unit tests separately check content usage, correct
answer remapping and refusal of unsupported bank entries. This is not a
latency comparison, a full catalog compiler, an external pilot or a deployment.
The native source compiler is limited to plain single-choice questions
with two to six text options, 60 cards, 100 output questions and 400
candidate bank rows (256 KiB of input); other shapes remain fail-closed.

Next: extend only the existing closed local pilot to this saved build, using
separate synthetic participant sessions and the existing per-role allowlist,
then accept its complete route through finale over controlled HTTPS/WSS.
Do not start a hosted pilot, switch production or claim public publication
on the strength of the local test or a GitHub Pages build.

---

# Prepared editor: Roulette immediately followed by Tap Battle

Base 3ea2948937f5c0fa59ec71210a7c2f0988ba9656 (standalone Tap Battle).
The exact base rejected this prepared build with HTTP 409. This public-UUID
Rust stand now admits ordinary -> Roulette -> Tap Battle -> ordinary -> finale.
The compiler resolves the next playable card while parsing the existing build.
Settlement records that position atomically; the existing role read marks
only the affected player and only for the target card. Ordinary eligibility
returns on the following card. No client, original role page, polling interval
or subscription changed; this starts with a prepared build, not editor saving.

Original host, projector and three player sessions finished the route in
Chromium against local PostgreSQL/HTTP/WSS. The isolated fixture produced
three accepted Roulette picks and one skip. The skipped player's screen
survived a socket reconnect, and direct tap and vote requests were rejected.
The other two players submitted two batches (5 + 3 taps). Eight taps over
three starting members produced 2.7 in adaptive ranking, not 4.0; only the
two eligible members voted. Four ballot writes selected support then
headstart. Six ordinary answers, five Tug rating points and exactly one
12-point boost on the following ordinary card yielded 77. With every player
skipped, a separate local HTTP/PG test reached results on expiry with no
winner, tap, award or boost, then restored ordinary eligibility.

This verifies the counted action requests for this route, not total traffic,
a Rust-vs-SQL speedup, every possible card pairing or a public release.
Next open path: save, reopen and compile one deck in the actual editor,
with an intro, ordinary questions and the already checked Roulette/Tug pair.
Start that real compiled deck on the original role pages without supplying a
prepared timeline from a fixture. Other orders remain fail-closed. Deployment,
external pilot and rollback remain separate gates. Verify exact push/PR checks by commit before advancing the branch.

---

# Prepared editor Tap Battle (Tug)

Base 2169d39ff4a08dfb825ee93066253223489314f2. The public-UUID Rust stand
accepts one editor `type=bonus, arcade_mode=tug` between ordinary rounds.
The unchanged players' existing tap batches are acknowledged through
`qwiz_arcade_tap_once(p_room,p_batch,p_count)`. A shared room lock fences
settlement; a player-row lock and per-subject receipt make fresh taps and
their acknowledgement atomic. A lost ACK can be retried after the deadline
without spending tokens or incrementing the score again. The checked host
Next finalizes immediately; a timed round without a ballot goes straight to
its normal results screen, without an extra results timer. Existing native
ranking, participation gates and the two-stage winner ballot are reused.

The exact-base preparation failed with HTTP 409 before this adapter. In
Chromium, two original player pages issued three tap writes for two batches (3 and
2 taps) when the fixture dropped one successful ACK. The original host and
projector, socket reconnection, four ordinary answers and a final team rating
of 45 were checked. A separate synthetic HTTP/PG room exercises concurrent
delivery, rate/deadline rejection and checked Next. A second two-team HTTP
case uses the editor defaults: 18 taps qualify the winner for 15 rating
points and the original strategy/effect ballot. The loser cannot vote.
The selected +12 headstart is queued once, on the following ordinary card
only (15 to 27); duplicate late votes cannot award it twice. Native tests compare raw
team taps with normalized starting-roster scores, check the 12-token/8 per
second public bucket, and reject mixed/repeated editor bonuses. UI files and
the browser's poll/subscription schedule are unchanged. This measures tap
writes in a specific replay scenario, not total traffic or a speed advantage.

Next: validate the remaining combinations of existing editor special cards.
Do not repeat the individual editor lanes as new migration work. Editor save
(the fixture starts at a compiled build), the external private pilot and its
separate ingress/database, physical devices, paired load/latency, fallback
and an empty-live-room switch remain separate gates. No production deployment.

---

# Prepared editor Roulette: modern blitz alias

Base 4c9f580601134e4241e4b0b805ad52bb19b826e6. This separate fixture lane
accepts one editor bonus between ordinary rounds. Its `arcade_mode=blitz`
selects Roulette in the current editor; legacy Blitz Consensus and ordinary
blitz questions were not substituted. Rust decides when voting closes, when
results may be shown, and when the existing role read advances the room.
It reuses the native roulette settlement window. The fixture persists the
private selection, individual choices and the single-round skip; nothing
is added to the original clients' RPC vocabulary.

Verified locally: the original prepare call was rejected with HTTP 409 on
the base commit, then passed with the new adapter. In the complete PostgreSQL,
HTTP/WSS and Chromium role test, two participants chose different positions,
their choices remained private until reveal, one reconnected without losing
their selection and the last pick closed the round early. The affected player
skipped one ordinary round including its results and returned for the next.
Five ordinary answers produced 50 team points, one normal knowledge_3 award
and no roulette-specific awards/boosts. Direct checks on the same isolated
room denied picks from a host, an outsider and an unauthenticated caller,
and denied an ordinary answer from the skipped participant without saving it.
Two native tests cover timing/config
and public result projection. The browser test uses a precompiled editor
build and synthetic accounts, not the editor save flow or a production room.

Not claimed: whole-game speed, physical device/audio behavior, external
Roulette pilot, mixed or repeated special cards, or a production switchover.
The next existing editor mode to wire through its original role pages is
Tap Battle; keep the outstanding protected-pilot, parity/load, rollback and
empty-live-room release gates. Do not rerun this accepted UI scenario as a new
migration step.

---

# Editor Noise checkpoint: two modes, one prepared bonus

Base: e2ed177aecee0912dde526e5cfebb75fcf4cab00 (draft PR #276). The
public-schema Rust role harness admits the existing editor timeline ordinary
round -> one Noise bonus -> ordinary round -> finale, in hall or devices mode.
It uses the original three Noise RPCs, the frozen team roster, Rust timing
and rating, idempotent PostgreSQL receipts and the existing room transition.
A Noise rating never changes ordinary team scores. No production schema,
route, original next/ client, timer or polling change. Unsupported repetitions
and combinations with other special cards remain rejected at prepare time.

On the disposable PostgreSQL stand the actual Rust HTTP contract passed for
both modes, including early/late input, replay without a duplicate receipt,
exclusion of late joiners, and automatic continuation. Pause/resume retained
the same attempt and cancelled its readings; moderator override returned to
the ordinary round. The complete local Chromium run passed both modes on the
original moderator, participant and projector pages (two participants). Each
room finished with four ordinary answers and 40 team points. Devices submitted
two aggregate receipts; hall submitted one from the moderator. Participants
reconnected and advanced automatically. The microphone was synthetic; no
claim about physical devices. Network observations are not a SQL parity
benchmark.
The local invitation-only pilot still admits its separate, two-question
ordinary scenario: Noise storage, its role-specific ingress and a full media
run have not been accepted on the protected container or a public host.

Correction verified against next/workspace.js, next/arcade.js and the enabled
SQL migrations: the modern editor **blitz** bonus is the Roulette minigame,
not a new Blitz Consensus round. Legacy consensus and ordinary blitz questions
are distinct. Continue with the modern prepared editor path. Keep the actual release gates: protected
pilot with a separate database, real devices, representative mixed sessions,
load/performance parity, rollback rehearsal and no live rooms at cutover.
No production deployment or switch.

---

# Closed container pilot checkpoint

Base 8f1f4f07320a70291e5204315de4a5da9e941987: accepted local pilot in draft PR #276.
The new package runs one ordinary two-question synthetic room in a single
non-root Linux container. A provider HTTPS terminator is simulated locally;
the ingress requires an exact configured authority and original same-origin
WSS. PostgreSQL and Rust remain private loopback services. The same role
pages are used; no source files under next/ or native game rules changed.

Local actual Docker Desktop cgroup v2 evidence: memory cap 256 MiB / no swap,
CPU quota 25000 per 100000 microseconds (0.25 vCPU), peak 131.8 MiB including
all service processes, zero OOM events/kills, startup 10.869 s. The exact
linux/amd64 image ID is sha256:d582f38930819c03734296a3ff819592d313beb5dc32392f711bacae13756c97.
Chromium verified a human invitation, ordinary moderator/player/projector
cycle, reconnect, ten mutations, two durable receipts, shared final 20 and
zero external browser requests. Read counts (20/13/12 for moderator/player/
projector) are observations, not equal-network or latency benchmarks. See
[pilot/BACK4APP.md](pilot/BACK4APP.md).

No provider deployment, branch publication, merge, or production actions
as part of this package. The expired QWIZ Free probe exposes no future URL;
prior to any approved external test, verify a pinned assigned origin,
provider HTTPS and cleartext handling, trusted Host forwarding and rollback.
Keep Noise as the next existing editor migration gate; the narrow ordinary
pilot does not advance other mini-games or prove capacity beyond one scenario.

---

# Closed Rust pilot checkpoint

Base: 05e3a33413cd91dcc0fda415c786cb6f461d23e3 (the optimized Secret Code package, independently green).
The local, invitation-only HTTPS/WSS pilot adds a supervised disposable PG17
cluster and a Rust-only ordinary two-question room, without modifying original
HTML, CSS, JS or assets in next/. On the served copies only, substitute the
remote SDK tag with the local synthetic auth/catalog bootstrap. Use the existing
Rust HTTP RPC and notification-only WSS. There is no production or legacy backend
fallback in this pilot.

Local Windows acceptance: valid scoped TLS trust; strict Host and Origin plus
invitation cookie; wrong role denied; native projector ticket and sanitized WSS
events; actual moderator, phone and projector with reconnect; ten game writes,
two PostgreSQL receipts and 20 points at the shared finale; zero external browser
requests observed. Acceptance markers: CLOSED_PILOT_TLS_API and
QWIZ_PILOT_ORIGINAL_ROLES. Browser background reads/reconnect are observed
separately, not compared to a new benchmark. Reproduction and boundaries:
[pilot/README.md](pilot/README.md).

Not yet hosted or public. The pilot has no real-user auth, no production data, no
three-device field rehearsal, and no new latency/load claim. If a hosted private
pilot is chosen, revalidate real ingress, cert, authorization and rollback before
exposing it; separately continue the next existing Noise/editor migration gate.
Do not rerun or widen the already accepted geography/captain/Secret Code scope.

---

# Public-schema checkpoint: Secret Code in an editor room

Base: `07020a591ed602580bc0b32b5ce5f257ec68530d`. The disposable Rust adapter now handles a single original editor Secret Code bonus between ordinary rounds. Uses the existing state, submit and vote operations, 5-second preparation, 16-second symbol display, private answers, configured response window and team reward settlement. No application HTML, JavaScript, CSS, media or production database changes. Repeated Secret Code and combinations with other special cards are not admitted by this package.

The existing per-symbol RPC now loads only its private frame and due flags after the same role/session checks, not standings, the board, rewards or the ballot. An overdue frame still follows the same settle/re-read path. A stale authorized read after the card ends returns null. A transaction-rolled-back PG17 contract verifies equal data and that full read calls the rank function but a frame does not. Local paired storage timings (one loopback client, 80 synthetic players in 10 teams, 12 warm-ups per lane then 240 alternating pairs, not HTTP end-to-end): full/frame p95 **2.171/0.517 ms**, repeat **1.949/0.559 ms**. Do not extrapolate to whole-game latency or production load.

Do not mark accepted until the exact commit emits both `PUBLIC_ANSWER_BROWSER_SECRET_CODE` and `PUBLIC_ANSWER_HTTP_SECRET_CODE`: three original pages, four symbols read from the interface, one confirmation after reconnect, two ordinary receipts, one 10-point rating plus one 12-point Headstart, final score 42. A passing build alone does not establish a release, physical-device behavior or speed improvement.

Resume at any failing gate. Once green, move to the next existing unverified editor mini-game (Noise) without repeating the accepted captain/geography or ordinary-card paths. Keep the whole-game publication gates intact.

---

# Public-schema checkpoint: Captain Duel before Geography of Russia

Base: `62a77930a0ffcc903c00a625890daa4360242642` (targeted touch on the original geo map and a clean end to the test input protocol). The disposable validator accepts one captain duel and one geography card in either order with ordinary questions before, between and after them. Adjacent specials, a second duel, and two geography visits plus a duel remain outside this contract; two separated geography visits alone are unchanged. No production, schema, game UI or frontend changes.

Check both `PUBLIC_ANSWER_BROWSER_CAPTAIN_GEOGRAPHY` and `PUBLIC_ANSWER_HTTP_CAPTAIN_GEOGRAPHY`, plus the forward-direction markers, on the exact CI commit. Original host, phone, projector: editor order, duel's first touch and reconnect, both votes, ordinary question, map confirmation, delayed duel flip rejected during map, three ordinary receipts, one 10-point geo run, one captain rating and a single 12-point headstart on the immediately following ordinary round. Expected visible and durable score: 67. Neither the order change nor this check establishes production readiness, physical-device behavior or a speed gain.

Resume at any failing exact-SHA check. After green, return to the existing list of unverified game modes/bonuses: select the next real editor-generated combination the Rust server cannot yet play; do not repeat already accepted ordinary, standalone or mixed geography/captain flows. Complete the existing release gates before production cutover.

---

# Public-schema checkpoint: Geography of Russia and Captain Duel in one editor room

Resumed `28f38d2f3fdc09e9a79d8cef80017d7b68b0d1e1` after the two-visit geography gate passed. The disposable Rust validator now admits one geography visit followed by one captain duel, with an ordinary round before, between and after them. Their original state, permissions, timers, scoring and request formats are unchanged. Reverse order, adjacency, duplicate captains and two geography visits plus a duel remain outside this gate. No production, application assets, SQL schema or role-client changes.

Require `PUBLIC_ANSWER_BROWSER_GEOGRAPHY_CAPTAIN` and `PUBLIC_ANSWER_HTTP_GEOGRAPHY_CAPTAIN` in the exact-head CI. The three original pages must complete the prepared editor room with three ordinary answers, one locate confirmation, six matching pairs, a captain reconnect and two votes. During the duel, replay of the prior map receipt must not award again; a new request using its stale map context must be rejected. Check persisted geo points (10), rating (15), one applied headstart (12) and the finale (67). Adjacent and reverse layouts must not create a room. These are acceptance criteria, not measured speed or deployment.

Resume at any failing exact-head gate. After green, close the reverse order (captain then geography, separated by an ordinary round) on the same editor/roles before widening the validator further. Do not re-port either engine or enable production before full compatibility, hosting, performance and rollback gates.

---

# Public-schema checkpoint: second interactive Geography of Russia visit in the same room

Resumed `c62c94b9eda2a5ad5f85634d98df96f91befc3df` (draft PR #276), whose seven-mode browser and eight-mode private-deck gates passed. The disposable Rust path now admits two geography cards separated by an ordinary round in one prepared room. Each card owns its configuration, timer, frozen roster cutoff and immutable generation; the existing room lock, one team score and original role traffic remain authoritative. Materializing a new deck reads the same player's previously assigned region/mode pairs once, including unanswered tasks. The existing planner avoids repeats while eligible unused regions exist. There are no changes to application HTML, CSS, JS, assets or live schema. Adjacent/third geography visits and mixes with Captain Duel deliberately remain fail-closed.

Require `PUBLIC_ANSWER_BROWSER_REPEAT_GEOGRAPHY`, `PUBLIC_ANSWER_HTTP_REPEAT_GEOGRAPHY`, `PUBLIC_ANSWER_HTTP_REPEAT_HISTORY` and the existing CI suite on the exact new head. The original three pages should see two independent map visits with an ordinary question between them, 4 distinct regions, a separately paused and restored second visit, replay of the first receipt without changing the new visit, rejection of a fresh stale request, and the 70-point finale. The companion HTTP test seeds an unanswered collision candidate to distinguish persisted history from random uniqueness. These are acceptance expectations until CI is verified; they do not measure geography performance or authorize production deployment.

Resume on the first failed exact-head gate, if any. After green, allow a prepared editor room to combine the separately verified interactive geography and Captain Duel with the same room lifecycle and existing role projections. Do not re-port their rules, repeat the prior seven modes or publish before the whole-game hosting and parity gates.

---

# Public-schema checkpoint: remaining interactive geography mechanics and mixed decks

Resumed `b4d63a4c4b491213c2713f9d57752301ec45c2a2` (draft PR #276). Capital was already accepted as a standalone scenario. The existing native runtime already admits all eight editor modes for one geography card; do not rewrite it or change `next/`. The new original-page scenario plays locate, identify, flag, silhouette, neighbour, detective and district in one private deck between two ordinary rounds. Verify one actual answer submission per question, the map's explicit confirmation, role-filtered RPC fields, preserved progress after reconnect, a shared score of 90 (70 geography + 20 ordinary) and no private geography traffic from the projector. A focused companion HTTP test puts all eight modes into a deck with two players and verifies separate tokens, independent progress, wrong option worth zero, stale view rejection and shared scoring.

Require `PUBLIC_ANSWER_BROWSER_MIXED_GEOGRAPHY`, `PUBLIC_ANSWER_HTTP_FULL_MAP_MIXED`, `PUBLIC_ANSWER_HTTP_MAP_PRIVATE` and the existing CI suite on the exact new head. The numbers above are acceptance expectations until CI is verified. Ordinary-load measurements do not measure geography performance. No production deployment.

Resume at the first failing exact-head gate if needed. After acceptance, support a second interactive geography visit in one editor room, preserving the original per-player region/mode no-repeat history across both visits and the existing room/role/score contract. Do not repeat the seven mechanics, the standalone capital scenario or static map cards as a new task.

---

# Public-schema checkpoint: interactive Geography of Russia in a mixed editor room

Base: `e3556abb97c1f090dd9e95f9a7a1ad8b42babb9a`, draft PR #276. The disposable Rust adapter now admits an ordinary → one interactive `round/russia_map` → ordinary → finale timeline, with no ordinary question consumed by the map. This is not the previously ported static map card. It uses the original geographic catalog, private per-player runs in the same UUID room, native task planning and grading, and one shared team score. Original RPCs and pages are unchanged. Stage expiry, checked host controls, pause/resume, host aggregates and role-filtered results use the existing room lifecycle.

The new acceptance scenario uses the actual editor-format timeline and the capital mechanic: a phone initializes its private question, reconnects without a redraw and submits a real answer. The projector must not fetch geography answers. A matching retry cannot award twice. Require both `PUBLIC_ANSWER_BROWSER_FULL_MAP` and `PUBLIC_ANSWER_HTTP_FULL_MAP` and all existing CI gates on the exact new head. The scenario expects 10 geography points and 30 points at the two-ordinary-question finale. These are **acceptance expectations, not measured results**, until that CI run is green. No production deployment, changes to next/ assets, or new geography performance comparison.

Resume: inspect that head's CI and repair its first actual failure if any. Once green, exercise the remaining existing editor-selected geography mechanics (especially map-click locate and mixed per-player decks) on the same role pages as one package; do not re-port the planner, captain duel or static cards. Multiple geography visits/mixed minigame combinations and the whole-game publication gates are not accepted by this change.

---

# Public-schema checkpoint: full mixed editor game on native Rust

Resumed 4e4efe36742e48a54232688f4338a7e5ff34aad6. Enable Start for the admitted mixed plan in the disposable listener, retaining the usual nonempty confirmed-lobby guard and room revision. The original role reads open the captain card at rules expiry under the room lock, or the host can use the existing Next. Exercise three unchanged full pages from the editor's room button to the finale, including captain reconnect, two ballot stages and one bonus in the second ordinary question. The test driver obtains board click order out of band only; no deck appears in the application page or protocol.

Require PUBLIC_ANSWER_BROWSER_FULL_MIXED and PUBLIC_ANSWER_HTTP_FULL_MIXED plus all existing independent gates on the exact head. Next reuse the proven mixed-card lifecycle to wire the existing interactive geography into the same public-schema room, without reimplementing its native rules or changing assets. Still no production migration/cutover; hosted parity, full supported modes and performance gate publication.

---

# Public-schema checkpoint: Captain Duel bonus ballot and return to ordinary play

Resumed e659ce30c1f97a7cae6cd51e032a90e44f54b322. Wire the existing vote RPC to the frozen winning-team electorate and the configured single deadline for both stages. Reuse the native tally, thresholds and valid choices. Resolve once under the room lock into the existing round-boost ledger; the existing fixture entry trigger applies the chosen effect once when the next ordinary question opens. The no-majority timeout records no effect. An authorized host can move from resolved results to the next countdown, ordinary question, standings and finale. No production frontend, routing or database changes.

Require PUBLIC_ANSWER_HTTP_CAPTAIN_BALLOT, PUBLIC_ANSWER_HTTP_CAPTAIN_BALLOT_TIMEOUT and PUBLIC_ANSWER_BROWSER_CAPTAIN_BALLOT on exact head. Next verify actual Start through the entire mixed room on unchanged full host, participant and projector pages. Wire automatic rules expiry and role reconnect where the original client requires them, then remove the isolated mixed Start guard only after full acceptance. Do not repeat flag, settlement or the component checks as new tasks. No public release yet.

---

# Public-schema checkpoint: settle the Captain Duel in the prepared editor room

Resumed c132d0bf3d8d4763a21ac752a0b8833d77c58f5c. Freeze the eligible roster at open. The final completed board or an existing authorized role read at the deadline settles under the same room lock. Reuse native Rust scoring, ranking and bonus eligibility; persist the winner, ranking, one rating increment and existing achievements/wallet credits in one transaction. Replays and concurrent reads cannot award twice. The original scoreboard and closed board have a Chromium gate. No production files or data changed.

Require PUBLIC_ANSWER_HTTP_CAPTAIN_SETTLED and PUBLIC_ANSWER_BROWSER_CAPTAIN_RESULT at exact head. Next route existing strategy/effect ballot with the frozen winner roster and its configured deadline, resolve once and advance to the next ordinary question. Then remove the mixed Start guard only after full-page mixed acceptance. Pending eligibility alone is not a playable ballot. This is not a public release.

---

# Public-schema checkpoint: one active captain board per team in the prepared editor room

Resumed 3c851903cc500b5b455a66026a3c3ed437845e1c. With the first question opened in the actual mixed editor test room, real answer requests and checked Next run first-round standings, captain rules and one atomic opening with the original duration. Use the existing room, memberships and captain board store. Rust shares the native Memory engine and flip reply with the other stand. The existing read and flip RPCs admit only the captain's own authorized board; other roles get progress. The original component exercises two touches and reconnect on the public-schema listener. No frontend or live data changed.

Require PUBLIC_ANSWER_HTTP_CAPTAIN_ACTIVE and PUBLIC_ANSWER_BROWSER_CAPTAIN at exact head. The mixed Start guard remains in place. Next implement deadline/all-complete settlement with the existing captain score/ranking and bonus rules on this same room, replay it under the room lock, route existing vote, then advance to the next ordinary question and verify the full-pages run from Start. Do not recalculate points in another room or database. No public release yet.

---

# Public-schema checkpoint: mixed editor lobby with a captain duel

Resumed 7685afc7b49b55f2724b60881fb5429da1aea087 after the native duel round-trip. Both existing editor preparation RPCs now share validation for a bounded round → captain duel → round → finale plan. The duel's position does not consume a question. Preserve the compiled questions, timeline and visible card metadata unchanged; record the validated captain settings with the same room and update them on empty-lobby reuse. Start remains fail-closed in the disposable public-schema listener before any countdown or gameplay, because no shared captain execution authority exists for that room yet. Existing ordinary rooms retain their path. No production or client files changed.

Require PUBLIC_ANSWER_HTTP_PREPARE_MIXED_CAPTAIN and PUBLIC_ANSWER_BROWSER_PREPARE_MIXED_CAPTAIN on the exact head. Next bind the existing captain lifecycle to this same prepared room, roster, clock and scores and wire original read/flip/vote and phase events. Once this is covered on all three original pages, remove the start guard and accept the completed mixed run. Do not mount a second room or recalculate awards in a separate authority.

---

# Native mixed timeline checkpoint: captain duel between ordinary rounds

Resumed b1352dc5d68a1f86b1439e500032373b69cacf59. Extend the existing disposable native captain timeline from its first live ordinary question through the duel, winner vote and one-time bonus, with a second ordinary question and the finale. Preserve the existing timeout/rollback lane. The original arcade component test uses real authenticated Rust calls on Chromium, checks private boards by role and reconnects a successful two-flip pair without another write. No design, production browser files, production database or hosting changes.

Require CAPTAIN_NATIVE_MIXED_GAME and CAPTAIN_BROWSER_COMPONENT in the exact-head disposable-http run. This proves native round/duel integration and component behavior, not preparation in the separate public-schema listener; that listener still admits only ordinary round cards. Continue there at qwiz_prepare_room[_mode] and the activity/role handoff, reusing native captain lifecycle and preserving one authoritative room, scores, and the original role screens. Do not copy fixture credentials or present the native test as a hosted release.

---

# Public-schema checkpoint: prepared flag assembly and personal verdict

Resumed 0a0430963c548992ba83b3971723defa4410b870 after the green backend gate. The disposable Rust listener now serves the existing personal-result RPC with the original two booleans. One scoped prepared database call validates room membership, session, phase and index and reads only the caller's result. The public projector stays separate. The original drag/drop and OK button need no request before confirmation, submit once, and use the existing result read after reveal. No production frontend, routing, or database changed.

Require PUBLIC_ANSWER_HTTP_FLAG_ASSEMBLY_VERDICT, PUBLIC_ANSWER_BROWSER_FLAG_ASSEMBLY, 32-round full-page acceptance and retained load/replay on exact head. Next verify one complete prepared transition from an ordinary round into the existing captain Memory duel and back to the next ordinary question through the integrated listener and unchanged role screens; do not redo the native board or settlement. This is separate from flag assembly.

---

# Public-schema checkpoint: prepared flag assembly backend

Resumed 0ec38ab87710f8fcc4ad87579511ca64b6e29e75. Prepared flag assembly reuses the established palette validator and ordered color grader. Public views expose the palette during answering and only the authored order at reveal. The HTTP regression checks incomplete, reversed and correct orders and durable receipts.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_ASSEMBLY on exact head. Next route qwiz_my_question_result through the prepared public-schema listener and exercise existing drag/drop and the personal verdict in the original browser flow. No frontend assets or production routing changed.

---

# Public-schema checkpoint: prepared several-correct-flags choices

Resumed 4300f0af14f2d489a0093c1848fec792eb01a642 after the green flag history gate. The existing multiple-flags editor card retains its four SVG choices and two or three distinct correct indices. The native set grader accepts the exact selection regardless of order, awarding ten only to the full set without extras. Public views expose just the images during play and authored labels and sources after reveal. The browser test uses the existing checkboxes and submits a single request on confirmation. No frontend assets, production routing or database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_MULTI, PUBLIC_ANSWER_BROWSER_FLAG_MULTI, 31-round full-page acceptance and retained load/replay at the exact head. Next verify the existing «Сборка флага» mode (ordered stripes and original drag/drop), separately from the memory mini-game.

---

# Public-schema checkpoint: prepared flag history and symbolism

Resumed cd0b246325b8fef8af2e6f601f22070e433dfda5 after the green country-outline gate. The existing history mode uses four authored text choices and one to three HTTPS sources. The public question hides the correct index, explanation and sources; the original participant result renders the source link and the projector shows the authored answer and explanation without a layout change. Invalid or missing sources are rejected at preparation. No frontend assets, production routing or database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_HISTORY, PUBLIC_ANSWER_BROWSER_FLAG_HISTORY, 30-round full-page acceptance and retained load/replay at the exact head. Next verify the existing flag-card «Несколько правильных ответов» mode (image options with a set of correct indices). Flag assembly remains a distinct next gate after that.

---

# Public-schema checkpoint: prepared flag geography and maps

Resumed 968c3658bd0712a3efc92f4201efc08a24eceb7b after the green mislabeled-flags gate. The existing static country-outline flag mode uses the original HTTPS SVG and four compiled picture options. Authored labels and sources are kept out of the public question during answering; resolution uses the compiled index and the original result display. Sources use the existing HTTPS allowlist at reveal. The browser test uses the repository's existing Italy outline and flags; no interactive geography, production assets, routing or database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_GEO, PUBLIC_ANSWER_BROWSER_FLAG_GEO, 29-round full-page acceptance and retained load/replay at the exact head. Next verify «История и символика» (ordinary answer strings and result sources).

---

# Public-schema checkpoint: prepared mislabeled flag choices

Resumed 74275202124cac4de9a7f8f76d8e1aba0e7fa103 after the green fragments gate. The existing error-detection card uses four distinct SVGs with their authored public labels, and grades only the compiled index. Public role views do not receive the correct index or solution while the question is open. The mistaken pair and its authored explanation are shown by the original screens when the result opens. Inline correctness markers and duplicate options are rejected. No frontend assets, production routing or database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_ERROR, PUBLIC_ANSWER_BROWSER_FLAG_ERROR, 28-round full-page acceptance and retained load/replay at the exact head. Next verify «География и карты» in the flag category, separately from the interactive geography mode.

---

# Public-schema checkpoint: prepared hidden flag fragments and pixel mode

Resumed b5e4a9dd278621e86996df4110bcbf4415218466 after the green symbols PR gate. The fragments editor mode now admits only crop or pixel presentation using the existing bounded validator and answers by compiled index. The original pages render the clipped zoom or the pixel canvas, then the unobscured flag at reveal. The browser continues to use the original public image asset; the visual treatment does not make the asset private. Both variants are covered and out-of-range pixel values are rejected. No frontend assets, production routing or database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_FRAGMENT, PUBLIC_ANSWER_BROWSER_FLAG_FRAGMENT, 27-round full-page acceptance and retained load/replay at the exact head. Next verify «Поиск ошибок на флагах» as a separate labeled-option mode.

---

# Public-schema checkpoint: prepared flag symbols and coats of arms

Resumed e9dace3df0169015901b27e58cd770e03fcfb201 after the green flag stripes gate. The existing symbols card reuses indexed grading and the shared native flag visual validator. Player and projector receive the original bounded focus and zoom; the original frontend displays the magnified fragment until result and the full flag afterward. The image is the same public asset throughout; this is presentation, not image secrecy. Malformed coordinates and other visual types cannot be admitted as a symbols card. No production assets, routing or database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_SYMBOL, PUBLIC_ANSWER_BROWSER_FLAG_SYMBOL, 25-round full-page acceptance and retained load/replay at the exact head. Next verify «Скрытые фрагменты и пиксели» (crop and pixel rendering).

---

# Public-schema checkpoint: prepared flag stripes

Resumed 413324af627c3bb029d7ffb076caf5bde5c04e31 after the green similar-flags gate. The existing colors card reuses indexed grading and the shared stripe validator, with no allocation in stripe validation. Original screens show only the authored palettes and common orientation; the answer reveal uses the original stripe rendering. Malformed colors and mixed orientations fail before launch. No production assets, routing or database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_COLORS, PUBLIC_ANSWER_BROWSER_FLAG_COLORS, 24-round full-page acceptance and retained load/replay at the exact head. Next verify «Символы и гербы» using the existing masked-flag rendering.

---

# Public-schema checkpoint: prepared similar flags

Resumed fed925743da2d536de3847adb2d76a02a0a6c753 after the green flag picker gate. The existing similar-flags card reuses indexed grading and public image options, preserves their compiled order, and reveals only the correct SVG and label after scoring. It accepts four distinct valid image choices without leaking authored labels before reveal. Assembly and memory are unchanged. No frontend assets or production routing changed.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG_SIMILAR, PUBLIC_ANSWER_BROWSER_FLAG_SIMILAR, 23-round full-page acceptance and retained load/replay at the exact head. Next verify the existing «Цвета и полосы» mode separately from assembly and memory.

---

# Public-schema checkpoint: prepared image-option flag picker

Resumed 1f5ef15ef98b8c60c4e721dc91ea725fe14d9ccc. Picker accepts four HTTPS image options, preserves the existing option order and grades by index. The test checks the original player and projector, hidden labels, and result reveal. Assembly and memory remain separate.

Require PUBLIC_ANSWER_BROWSER_FLAG_PICKER and 22-round full-page acceptance at exact head. Continue with the remaining flag mechanics after verification. No production assets or routing changed.

---

# Public-schema checkpoint: prepared country-identification flag

Resumed 3cda755f208965abe99ef4e9f66f65f7ef90f0a5 after the green video/fallback gate. The existing ordinary country-identification card retains its HTTPS flag and string choices in the original player and projector. Reuse indexed grading and reveal the authored country only in the result. The correctly compiled null flag fields and round sound are supported; alternate flag mechanics are not implicitly enabled. No frontend or production database changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FLAG, PUBLIC_ANSWER_BROWSER_FLAG, 21-round full-page acceptance and retained load/replay on exact head. Next verify the existing image-option flag picker, independently of assembly and memory.

---

# Public-schema checkpoint: prepared video and cinema fallback

Resumed d155125dc2eee52b977d93682858e7785fbe3958 after the hotspot acceptance. Prepared video preserves the existing projector-only clip, the player's still, the projector-key/host readiness contract, and the same timer when a playing clip switches to a still. The disposable Rust listener handles the existing cinema RPC; the original frontend is unchanged. The PostgreSQL fixture atomically applies transitions under the room lock and validates session, key and current question. Before publishing, verify key issuance through the real host projector launch, actual playback across devices and hosted delivery. The browser test uses a fixture key and a deliberately unavailable test clip. No production changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_VIDEO, PUBLIC_ANSWER_BROWSER_VIDEO, 20-round full-page acceptance and retained load/replay on exact head. Next verify the existing ordinary flag contract independently of flag assembly and memory modes.

---

# Public-schema checkpoint: prepared hotspot card

Resumed bee7b576210bfa37b53511205cd5bd841605e2ce after the static-map and audio steps. The existing hotspot uses the original HTTPS image and the existing exact coordinate grader, not an indexed map or a geographic mini-game. Player and projector receive only the image before reveal, with the original answer region returned when the result opens. The browser test selects the point through the original click control, confirms once and sees the projector marker. The HTTP regression checks that the radius edge counts, a point just beyond it scores zero, and an out-of-range click leaves no receipt.

Require PUBLIC_ANSWER_HTTP_PREPARED_HOTSPOT, PUBLIC_ANSWER_BROWSER_HOTSPOT and 19-round full-page acceptance at exact head. Next verify the existing ordinary video contract and cinema fallback without changing the existing role-specific playback. No production changes.

---

# Public-schema checkpoint: prepared audio card

Resumed b2807521daac28d304159b1a3a8dc8685761e50b, all jobs green in 50440973853. Ordinary audio uses the existing HTTPS media projection and indexed grading. The role-page test checks MP3 metadata on the original player and projector, and one answer POST. No production assets or routing changed.

Require PUBLIC_ANSWER_BROWSER_AUDIO and 18-round full-page acceptance at exact head. Next verify hotspot and video contracts, including the existing cinema fallback.

---

# Public-schema checkpoint: prepared static map card

Resumed 8d8174201ffcea8555bba4e6fc3af896e880f2f1, all jobs green in 50434946157. The ordinary static map uses the HTTPS illustration and indexed grading contract. Geographic arcade settings remain outside prepared ordinary admission. Original participant and projector pages test image decode and one answer POST. No production assets or routing changed.

Require PUBLIC_ANSWER_BROWSER_MAP and 17-round full-page acceptance at exact head. Next verify remaining audio, video and hotspot contracts.

---

# Public-schema checkpoint: prepared portrait cards

Resumed 15b694b641d68bb1b165f34b24d17b0ab2188520, all jobs green in 50429419055. The ordinary portrait uses the existing HTTPS image and indexed answer contract, preserving its original kind and controls. The role-page test verifies the decoded portrait appears for participant and projector, and checks one answer POST. No production assets or routing changed.

Require PUBLIC_ANSWER_BROWSER_PORTRAIT and 16-round full-page acceptance at exact head. Next verify the ordinary static map contract independently of geographic mini-games, then the remaining media formats.

---

# Public-schema checkpoint: prepared image cards

Resumed e7feaa7fdf482ebc69c73e30d003689df893f6eb, all jobs green in 50424079064. The prepared image card exposes the authored HTTPS image URL to the player and projector, and reuses indexed grading. The browser test serves the existing test image locally and checks decoded image visibility and one answer POST. No production assets or routing changed.

Require PUBLIC_ANSWER_BROWSER_IMAGE and 15-round full-page acceptance at exact head. Continue with the remaining media and visual contracts after verification.

---

# Public-schema checkpoint: prepared ordinary blitz question

Resumed 07ea4a251eb87ccb5e0acfe262f38ac88990cf23, all jobs green in 50415607697. The ordinary blitz question uses the existing text grader, answer redaction and per-question timer. Arcade settings remain excluded from prepared ordinary cards. The HTTP and original-page browser tests cover authored aliases and scoring. No application assets or production routing changed.

Require PUBLIC_ANSWER_HTTP_PREPARED_BLITZ, PUBLIC_ANSWER_BROWSER_BLITZ and 14-round full-page acceptance at exact head. Next verify remaining media and visual ordinary card contracts against the existing compiler and role projections.

---

# Public-schema checkpoint: prepared sequence card

Resumed beb26c2883044ef08ca76428b5e8dc0e9692d565, all jobs green in 50407337914. Ordinary sequence reuses order validation, grading and reveal while retaining its authored kind and the original player controls. It does not activate the Secret Code mini-game. Require PUBLIC_ANSWER_BROWSER_SEQUENCE and 13-round full-page acceptance at exact head. Continue with remaining ordinary formats after verification. No application assets or production routing changed.

---

# Public-schema checkpoint: prepared puzzle card

Resumed cc78ada02daeb6e90d805ec7b8f64ab22f27cd25, all jobs green in 50397456403. Prepared puzzle reuses the established text grader and redaction rules. HTTP validation and the original browser input are exercised in the same suite as earlier formats. No application assets or production routing changed.

Require PUBLIC_ANSWER_HTTP_PREPARED_PUZZLE, PUBLIC_ANSWER_BROWSER_PUZZLE and 12-round full-page acceptance at exact head. Continue with remaining ordinary formats after verification, preserving the distinction between ordinary cards and timed mini-games.

---

# Public-schema checkpoint: prepared riddle card

Resumed ee797cb0fe8e3bb2acaf9918b56760b438ad62e5, with push CI 50389958433 green. Prepared ordinary riddle now follows the text grader and redaction rules. The isolated HTTP test exercises date and riddle through identical validation, alias normalization, hidden alternatives, canonical reveal, and saved scoring checks.

Require PUBLIC_ANSWER_HTTP_PREPARED_RIDDLE, PUBLIC_ANSWER_BROWSER_RIDDLE and eleven-round full-page acceptance at exact head. Next continue with the remaining prepared card kinds. No application assets or production routing changed.

---

# Public-schema checkpoint: prepared date card

Resumed 8cb651bf1283d741b1c015c36b737e08f21b58ea; public-answer 155452997828 verified estimate. The editor’s distinct `date` type now reuses the established normalized text grader rather than introducing a new calendar parser. The authored canonical date is revealed; alternative forms are never disclosed, and only the authored forms (after the existing case/space normalization) score. The original phone date field submits one existing RPC; no frontend asset or request flow changed.

Require PUBLIC_ANSWER_HTTP_PREPARED_DATE, PUBLIC_ANSWER_BROWSER_DATE, ten-round full-page acceptance and retained load/replay markers at exact head. Next existing unsupported ordinary format: riddle (`riddle`), preserving its author-provided aliases without conflating it with a timed mini-game. Production site unchanged.

---

# Public-schema checkpoint: prepared estimate card

Resumed e0aab7d64889167da870869ca98cc51068b8f570; public-answer 155444264895 verified the unscored poll. The editor’s distinct `estimate` type now reuses the established exact numeric grader and the same public redaction as `number`. Acceptance covers a signed author-provided decimal string with numeric tolerance, both inclusive boundaries, an exact long decimal outside the lower boundary, invalid input without a receipt, and reveal without tolerance or solution leakage. The original signed comma entry submits one existing RPC; no frontend asset or request flow changed.

Require PUBLIC_ANSWER_HTTP_PREPARED_ESTIMATE, PUBLIC_ANSWER_BROWSER_ESTIMATE, nine-round full-page acceptance and retained load/replay markers at exact head. Next existing unsupported ordinary format: date (`date`), preserving textual dates, legacy normalization and authored alternate answers. Production site unchanged.

---

# Public-schema checkpoint: prepared unscored poll

Resumed 482670b68bc7f5643ade76049c8ed8bd0b355f4c; public-answer 155420541866 verified true/false. The existing `poll` card now uses the established indexed vote path without a correct key. The public view preserves the authored labels; reveal follows the legacy text and empty indices. A rejected or repeated vote cannot increase the vote count, and accepted votes are recorded individually with zero points. The existing eight-round browser scenario includes the original poll buttons and one answer POST; the poll contributes zero to the final score. No frontend assets or request flow changed.

Require PUBLIC_ANSWER_HTTP_PREPARED_POLL, PUBLIC_ANSWER_BROWSER_POLL, eight-round full-page acceptance and retained load/replay markers at exact head. Next existing unsupported ordinary format: the editor’s estimate card (`estimate`), preserving exact decimal tolerance, labels and the original numeric input. Production site unchanged.

---

# Public-schema checkpoint: prepared true/false card

Resumed fe98f05eabe5f97359aab58c39121da744ec10f8; public-answer 155411336061 verified matching. The existing `boolean` card now uses the established indexed-choice grader. It requires two original text labels and a valid authored index. The index is not exposed to participant/projector until reveal. The fixture verifies that choosing “Неверно” can be the correct answer, that the other option gets zero, and that an out-of-range index receives no receipt. The original two-button UI sends one existing RPC; no frontend asset or request flow changed.

Require PUBLIC_ANSWER_HTTP_PREPARED_BOOLEAN, PUBLIC_ANSWER_BROWSER_BOOLEAN, seven-round full-page acceptance and retained load/replay markers at exact head. Next existing unsupported ordinary format: unscored poll (`poll`), preserving vote counts and not assigning points. Production site unchanged.

---

# Public-schema checkpoint: prepared matching card

Resumed cf190e6905288452cb055afd3067a32a01802acd; release public-answer 155396198896 verified ordering. The existing `match` card now uses the established ordered grader. The participant and projector see the authored left labels and unchanged public choice bank (including distractors) but not the mapping. Reveal reproduces the SQL display as left → right pairs, in the authored row order. Preparation rejects malformed shapes; incomplete submissions leave no receipt and swapped answers score zero. The actual phone selectors and confirmation button send one existing answer request across six prepared rounds, with no frontend changes.

Require PUBLIC_ANSWER_HTTP_PREPARED_MATCH, PUBLIC_ANSWER_BROWSER_MATCH, six-round full-page acceptance and retained load/replay markers on exact-head CI. Next existing unsupported ordinary format: true/false (`boolean`), preserving its option labels and the original choice controls. Production site unchanged.

---

# Public-schema checkpoint: prepared ordering card

Resumed a1471b9afc3945a7d00cf424020c399b688735b4; release public-answer 155388642153 verified exact number cards. The existing `order` card now uses the established ordered grader and unchanged selector controls on the original pages. Player and projector receive the supplied option order but not the key; reveal displays the canonical sequence joined by arrows. Invalid key shape is rejected before preparation, an incomplete response has no receipt, and the two completed permutations are scored individually. The full-page fixture runs five supported ordinary cards and sends one existing RPC for ordering; no frontend changes or new gameplay requests.

Require PUBLIC_ANSWER_HTTP_PREPARED_ORDER, PUBLIC_ANSWER_BROWSER_ORDER, five-round full-page acceptance and retained load/replay markers on exact-head CI. Next existing unsupported ordinary format: matching, preserving the original pair selectors and display. Flag assembly is separate. Production site unchanged.

---

# Public-schema checkpoint: prepared numeric answer with exact tolerance

Resumed 152fe7b7a1a8ca9738f7d09d6a3efe9680be6a10; release public-answer 155379184411 passed text cards. Prepared number cards now use the existing exact numeric grader (native fixed point, exact SQL NUMERIC fallback only when needed), preserve submitted comma/dot text, and expose only the canonical display value upon reveal. HTTP checks malformed input without a receipt, both inclusive tolerance edges, and a long exact decimal just outside the edge. Original full-page acceptance now runs four rounds (single, multi, text, number); no browser requests or frontend changes introduced.

Require PUBLIC_ANSWER_HTTP_PREPARED_NUMBER, PUBLIC_ANSWER_BROWSER_NUMBER and retained load/replay markers. Next existing unsupported ordinary format: ordering, retaining its original controls and score semantics. Production site unchanged; no unrelated work.

---

# Public-schema checkpoint: prepared text-answer card

Resumed 00b9d02a629e5b9272dac76b6aa9218093a64eb6; multiple-choice passed release public-answer 155371228015. Prepared ordinary cards now accept the existing text kind, canonical answer and optional equivalent forms through the already-tested grading path. Public snapshots never expose canonical text or alternatives before reveal; even after reveal only the canonical display answer is exposed. Malformed keys fail closed before preparation. The actual original phone input and confirmation button send one existing answer request. Original full-page acceptance now runs single choice, multiple choice and text in three consecutive rounds; the unchanged Realtime load rehearsal still follows.

Require PUBLIC_ANSWER_HTTP_PREPARED_TEXT and PUBLIC_ANSWER_BROWSER_TEXT on exact-head CI. Next existing unsupported ordinary format is the numeric answer with its existing precision/tolerance and interface. No new UI, unrelated work, live writes or publication.

---

# Public-schema checkpoint: prepared multiple-choice card

Resumed 82229642191692c48ad422da40c98762873ac3d0; the single-choice load rehearsal passed 155365765902. The new prepared lane accepts bounded text multiple-choice cards with at least two unique correct options. It reuses the established native set grader. Question snapshots preserve the original kind/prompt/options without the solution for players and projector; revealed answer indices and text follow the original contract. The exact original phone checkboxes and confirmation button send one existing answer request. The loaded 80-player single-choice benchmark and the original source assets are unchanged.

Require PUBLIC_ANSWER_HTTP_PREPARED_MULTI, PUBLIC_ANSWER_BROWSER_MULTI and retained realtime/load markers. Scope excludes rich multimedia choices and all other card families. Next: continue the existing migration with the next unsupported ordinary card (text/number) and verify its original interface and scoring. Do not start unrelated tooling work. Working site stays unchanged until actual modes, hosting and rollback are ready.

---

# Public-schema checkpoint: matched minute-long Realtime load rehearsal

Resumed f89a89895ffc562435998bdc41dc37a516968347; prior release 155361482973 verified original role pages and native replay. New isolated release acceptance runs matched 60-second six-question workloads: 80 authenticated players, one host and 19 projector reads, with no sockets in the reference room and 100 real sockets in the measured room. At question four, 40 player sockets disconnect before the host advances and must recover the missing event from each acknowledged cursor. Both rooms must persist 480 unique answers and score 4800. The harness logs HTTP answer and phase-event p50/p95, reconnect latency, identical HTTP counts, Rust test-process CPU ticks/RSS and durable journal size; it creates no client polling or telemetry and separates this load from the prior focused browser run.

Require PUBLIC_ANSWER_LOAD_BASELINE, PUBLIC_ANSWER_LOAD_REALTIME and PUBLIC_ANSWER_LOAD_PERSISTENCE on exact-head CI. This is a local release rehearsal, not multi-hour or hosted acceptance. Next: use the measured result to check the event reader under reconnect bursts and add the next non-ordinary cards; repeat on a stable authorized staging host with real devices and rollback before public cutover.

---

# Public-schema checkpoint: real WebSocket invalidation and dropped-player replay

Resumed ce0ebc74cd47601953acfc2b2e216d339020e7b1; full original pages passed 155357575851 with synthetic wake delivery. The disposable public-schema listener now has an opt-in room journal via committed PostgreSQL NOTIFY and the existing Rust WebSocket transport, with a separate bounded read queue. Each cursor read requires a verified live member/host session or a short-lived room-bound projector ticket. Messages contain only state_changed sequence numbers, not answer data or player records. Original role pages use the existing native socket path and HTTP snapshots. During a real disconnect the leading player resumes its last cursor and receives missed changes without resending the first answer. No shipped layout, live database or production routing changes.

Require PUBLIC_ANSWER_HTTP_REALTIME_TICKET and PUBLIC_ANSWER_REALTIME_PAGES with the original two-round full-page result. Real user login, host-to-popup ticket handoff and hosting are not tested by this fixture. Next: run native Realtime under sustained multi-role load and add the next non-ordinary cards against this acceptance suite. Public release still requires remaining game modes, hosting and rollback.

---

# Public-schema checkpoint: two rounds on the untouched role pages

Resumed c4e586b4491202bef540ceeb0c0f93ffdf40d7c3; release public-answer 155350477152 proved two rounds over HTTP and a single round through focused renderers. Extend acceptance to original next/workspace.html, next/index.html and next/presenter.html with all local assets. Synthetic identities and lightweight Supabase SDK shim provide only app boot and simulated channel wakes; actual team confirmation, room reads, answer writes and checked host transitions go to the isolated Rust HTTP listener and PostgreSQL. Match the original question prompt schema (earlier fixture only returned text). No shipped interface changes.

Require PUBLIC_ANSWER_FULL_PAGES plus previous HTTP and focused Chromium markers. Next: compiled cards beyond ordinary choice, real authenticated Realtime instead of synthetic wake delivery, and sustained multi-role hosting and rollback rehearsal. Public site is unchanged.

---

# Public-schema checkpoint: multiple prepared ordinary rounds

Resumed cac8a36762613735ecef3182dbd20cb050a9cda0. Validated contiguous nonempty plain-choice cards, preserved the global question index, and reused the existing room-locked transition to open the next card after round standings. Standings filter receipts by the current card bounds and retain the cumulative team total. Existing design assets and production routes were not edited.

Resume with exact-head public-answer CI and PUBLIC_ANSWER_HTTP_MULTIPLE_ROUNDS; then exercise the complete browser flow across cards and continue with prepared arcade modes, real Realtime, sustained load and live hosting. The new HTTP test is pending CI.

---

# Public-schema checkpoint: prepared question sequence, round stats and finale

Resumed 0fc036bca7ef3144a1acff75c53ed7f61c6c85d7; prepared Intro, pause and first answer passed release public-answer 155340744274. The one-round plain-choice prepared lane now runs through further questions, timed ordinary round standings and finale using the existing checked control/state reads. Deadlines transition only under the canonical room lock and do not add browser requests. Statistics remain private (host all, player self, projector aggregates); scores/receipts are preserved, stale generations cannot submit. Original projector standings and finale are exercised in focused Chromium panes.

Require PUBLIC_ANSWER_HTTP_PREPARED_FINALE and PUBLIC_ANSWER_BROWSER_PREPARED_FINALE. Next: admit validated multiple ordinary round cards and advance from the first round's stats into the next card's countdown (including consistent indexes and per-round, not cumulative, stats). Full published role pages, real Realtime, remaining game modes, sustained load, hosting and rollback still gate cutover.

---

# Public-schema checkpoint: prepared round intro and shared countdown

Resumed a6d88e38d03f49a3f600f97f016940e35d6a5dfd; original workspace prepare/reuse/force-new passed release public-answer 155335908066. Authorized host confirmation and Start now produce the five-second introductory phase for the bounded single-round prepared snapshot. Phone and projector use the original intro markup. During the countdown no question or answer key is exposed and submissions are rejected. The existing deadline state read may progress the room once under its row lock; no additional browser timer/request. Checked pause/resume and explicit host Next remain allowed with a fresh control revision; the existing opening trigger creates a question generation.

Require PUBLIC_ANSWER_HTTP_PREPARED_INTRO and PUBLIC_ANSWER_BROWSER_PREPARED_INTRO on the exact new head. The browser has separate focused role panes, not the full pages. Next: port prepared next-round/round-stats and final transitions, then test intact pages and deployed Realtime. Production compiler, unsupported cards, sustained load, hosting and rollback still gate cutover.

---

# Public-schema checkpoint: prepared ordinary build reuse and force-new

Resumed d7cfecf841a1d5684f0d82911f60e96052d71a03; ordinary room creation and election start passed release public-answer 155331300133. The isolated Rust listener now serves the existing qwiz_prepare_room and qwiz_prepare_room_mode requests for a validated precompiled plain-choice snapshot. It uses the owner lock and locked lobbies to reuse/refresh only an empty room with the same build and team count, create a new room for an occupied lobby or an explicit restart, and refuse unsupported content without mutating rooms. The original workspace launch handler is exercised for both actions on real Chromium. No deployed assets, production data or routing changes.

Require PUBLIC_ANSWER_HTTP_PREPARE and PUBLIC_ANSWER_BROWSER_PREPARE plus the original creation and election checks. The production compiler itself is not replaced; the input is a synthetic precompiled snapshot. Start for prepared builds is still blocked rather than skipping the existing intro/timeline semantics. Resume by porting the initial prepared timeline transition/intro and its projector/controller behavior, then run the intact host interface. Full arcade, Realtime, sustained load, hosting and rollback still gate cutover.

---

# Public-schema checkpoint: create a real ordinary room then run captain elections

Resumed 0edd1a3f3b31139b7ac2766ebaf770ead37609a6, release public-answer 155327627617 verified the original assignment flow and election settings. The disposable Rust listener now accepts the original org_next_create_room contract for a bounded plain-choice quiz owned by a verified host. Within one serialized transaction it creates an eight-character code, writes the room and nonrepeating original team names, creates lobby settings, and closes older ordinary lobbies for that owner only. It refuses to displace an unsupported active room; no live data or published front end changes. Chromium invokes the original create handler and uses the resulting new room (not a preseeded lobby) for the existing election-to-Start acceptance.

Require PUBLIC_ANSWER_HTTP_CREATE and PUBLIC_ANSWER_BROWSER_CREATE and retained PUBLIC_ANSWER_BROWSER_ELECTION. This is not the full production host page or prepared workspace build path. Next: port qwiz_prepare_room_mode for a validated ordinary compiled build, preserving reuse and force-new behavior, then run the intact host interface. Advanced modes, Realtime, sustained load, hosting and rollback still gate cutover.

---

# Public-schema checkpoint: host team assignment and election settings

Resumed 5f717746cf068b81cfacc81f123843540e5447fb; release public-answer 155313705808 passed. The isolated native listener preserves org_next_assign and the single qwiz_team_admin settings slice for turning on captain elections with the current team count in a prepared random room. Host session and owner/admin authorization use the room lock; assignments reject foreign teams/players, captains, confirmed teams and live stages. A legacy manual lobby can enroll pending participants and cannot advance with unassigned members. The authenticated host gets its roster; players and projector do not. Browser fixture exercises the original host roster/select handler and the existing election settings payload. No production or layout changes.

Require PUBLIC_ANSWER_HTTP_TEAM_SETUP and PUBLIC_ANSWER_BROWSER_MANUAL plus retained PUBLIC_ANSWER_BROWSER_ELECTION. Next: connect actual new-room creation/preparation to these tested settings without extra requests, then exercise the complete host interface and carousel/arcade modes. Team resizing, shuffle, full public host app and cutover with Realtime/load/rollback have not been verified.

---

# Public-schema checkpoint: browser captain elections and late entrants

Resumed dc1282aaa43dd2091e4674aba5a2a572e0bb5ed5 (all three jobs in CI 50345494459 green; HTTP election preserved the frozen electorate and strict majority). The prepared-election lane now admits a normal late participant into an existing team without modifying confirmed ballots. Neither a late participant nor the anonymous projector sees the candidate list. The original mobile ballot markup and submission handler are exercised in real Chromium; two eligible votes elect a captain and unlock Start. Host confirm and Start use existing RPC shapes in the role fixture, not the full host page. No changes to shipped frontend, requests, database or production routing.

Require PUBLIC_ANSWER_HTTP_ELECTION with late_guest_seated=1 and late_guest_can_vote=0 plus PUBLIC_ANSWER_BROWSER_ELECTION on the exact new head. Next: manual team assignment with the existing org_next_assign contract and verify election settings from actual room creation. Linked sign-in, full UI, arcade, Realtime, sustained load, native hosting and rollback still gate cutover.

---

# Public-schema checkpoint: prepared captain election HTTP lane

Resumed 043e887c05558f197c9e527420041cd204495ff1. Push QA 50344700027 public-answer and contract jobs succeeded. This slice adds the prepared election lobby (regular join before confirmation, reconnect of an existing member, host confirmation and ballot reset, member vote, projector-safe projection and Start readiness). The authorized Rust dispatch holds the existing canonical room lock across context, write and response; the disposable fixture reuses the legacy roster, ballot and projection helpers. Lobby settings, browser election transport and enrollment of new arrivals after confirmation remain outside this slice.

Verified compiled SQL and 12 direct election checks in embedded PostgreSQL with the fixture loopback guard bypassed only in the temporary local harness, the existing legacy election test, 22 existing browser transport unit cases, and git diff --check. Run the new exact-head public-answer job for PUBLIC_ANSWER_HTTP_ELECTION. No local native Rust test has run. No production routes, visual files, or hosting changes.

Continue from exact-head CI and address any failures first. Then complete election settings/manual lobby and browser transport using existing RPC contracts, parity and physical-device tests. Full arcade, Realtime, sustained load, native hosting and publication remain pending.

---

# Public answer checkpoint: captain rename and handoff, including an active board

Resume from fcced12a33aac06a478eb9b217a69dea7f2f4799, release public-answer 155284493699 passed. Keep the existing lobby and role checks, without expanding the production client or public router.

The isolated public-schema lobby lane admits the original rename and transfer inputs only for current captains. Names trimmed to 3–40 characters with case-insensitive uniqueness in the room. Transfers use the canonical room lock and verify same-room/same-team membership, so simultaneous repeats cannot leave two captains. A stale QR is denied and the successor QR admits a player. In a bounded captain-memory intermission fixture, the transfer and the unfinished board owner update share one transaction; the deck, moves, matched pairs, current tiles, timing, completed boards and other teams are preserved. No production changes. This is a persistence transfer test, not a fully playable memory duel on the new server.

Require both PUBLIC_ANSWER_HTTP_CAPTAIN_HANDOFF and PUBLIC_ANSWER_BROWSER_CAPTAIN_HANDOFF on this exact head. Next use existing election and manual-lobby API shapes and exact SQL parity; separately exercise the real captain duel from opening to repeated play/cutover. Full browser UI, real Realtime, sustained load, hosting and rollback are still outside this checkpoint.

---

# Public answer checkpoint: make and confirm teams from empty lobbies

Resumed at 634eb3935c2a8e871c23c4b45077db5c9b302846; team QR passed release CI 155277008794.

In the disposable public-schema lane, the original code join now admits a pending player for a configured random/captain lobby. The original lobby RPC accepts only the tested claim and confirm actions. A captain claim preserves first-arrival eligibility and is idempotent; random confirmation preserves existing placements and fills only empty seats. A previously pending player can accept a valid captain QR without losing their ID. Opening a configured room remains locked until the lobby is ready. Role views retain the existing team_lobby contract (private roster/captains not exposed to the projector). The first CI exposed an intentionally revoked fixture token being reused and a missing scoped capability declaration; the follow-up uses the fresh session and restricts the route to explicit public-schema fixture mode. No production browser assets/wires changed.

Require PUBLIC_ANSWER_HTTP_LOBBY and PUBLIC_ANSWER_BROWSER_LOBBY on the exact new head. The browser uses the original captain action and QR code paths, not full-page acceptance. Next: port lobby team rename and captain transfer including invalidating old QR and migrating active memory duel ownership; implement election/manual modes only with parity fixtures and test unchanged full UI. Linked student-account join, countdown/advanced modes, stable staging, sustained multi-role load and safe cutover still outstanding.

---

# Public answer checkpoint: team QR acceptance in a locked lobby

Resumed 97206f4612d97591097997c7d9fbb9d6c6c23809 after successful release CI 50331067398. No same-lane late-join work repeated.

The disposable Rust listener accepts the existing qwiz_join_team contract for open lobbies. Preserve authenticated identity, canonical room lock, 80 cap, and response fields. Configured random invites require confirmation. Captain invites require a current selected captain of the same team and a valid captain for every room team. A valid retry returns one stable seat; out-of-room teams, stale inviters and switching an assigned team are rejected. The synthetic fixture stages team selection and confirmation; it does not migrate those host/leader actions. No shipped assets, extra browser network traffic or live database changes.

Require PUBLIC_ANSWER_HTTP_TEAM_QR and PUBLIC_ANSWER_BROWSER_TEAM_QR on this exact head. Chromium uses the unchanged QR URL generator and original join request builder in a role fixture, not the complete hosted game. Next: port lobby team confirmation and captain claim/selection before testing the full sequence from an empty lobby, compare unassigned participants and identity-linked profile cases with the legacy flow, then verify release gates.

---

# Public answer checkpoint: late entry without backdated answers

Resumed ac53ec1ba799200a952aa54e4d79e3f25642f833. Release public-answer CI 155257061406 verified normalized/authenticated join by code, concurrent repeat returning one stable ID, two balanced teams, limit of 80, and real Chromium using the original QwizTeams join request twice into an initially empty roster through the original two-question finale. No production changes.

Allow the same existing join RPC during the supported plain single-choice question/result lane. Rust computes the first eligible index from the locked current room state and never backdates it. Transactional SQL rechecks phase/index before saving. Test connects a new participant during question one, rejects their early submission, confirms it does not hold up the prior reveal, admits their answer on question two, and preserves their existing identity on a retry. Finished rooms, nonordinary phases and real invites remain outside this lane. No extra production browser calls, UI changes or staged public cutover.

Resume on the exact new head: require PUBLIC_ANSWER_HTTP_LATE_JOIN and retain prior HTTP/Chromium join and lifecycle markers. Then use only already-tested shapes to extend selected-team QR and captain/identity contracts; prove actual hosted full-page/Realtime/bracket parity separately before release.

---

# Public answer checkpoint: authenticated join-by-code in the ordinary role lane

Resumed c3d1c135804f443f05a873517a14386174e1b4e4. Release CI 155248860663 passed the native lobby-to-finale HTTP flow and original Chromium projector finale, score 30. Browser/Pages build did not switch production.

Added the existing org_next_join request to the disposable Rust listener. Scope is intentionally a verified session and an open random-team lobby without a compiled build. Rust validates names, assigns a balanced team through scoped SQL persistence, preserves identity on concurrent duplicate/reconnect, and caps the room at 80 under the same room lock. Targeted HTTP tests cover authentication, short names, normalization, simultaneous retries, balancing and a full room. The Chromium lifecycle now starts with an empty roster; both players go through the original QwizTeams.joinRequest, then play the same prepared two-question deck and see the original finale. No production layout, database, network call count or public release changes.

Resume on the exact new head: require PUBLIC_ANSWER_HTTP_JOIN and PUBLIC_ANSWER_BROWSER_LIFECYCLE with original_join_requests=2. Repair exact failures first. This still does not activate team invitation/captain mode, join during an active game, institution-linked identity imports, or the real hosted full game. Continue these from the measured checkpoint before cutting over.

---

# Public answer checkpoint: native start in the minimal lobby lane

Initial lifecycle candidate f3fecddb3cb1e9e937eaeff05a89fdae125941bf failed in release CI 155246539980 at the valid host Start (503). The shared legacy advance function requires public.qwiz_room_snapshot_issue for Start, which is not present in the intentionally minimal fixture and governs much broader prepared room-build semantics. The basic fixture never admits those room builds. Instead of stubbing the check, Rust now chooses the first permitted question and bounded duration, and a narrow fixture persistence helper starts only a locked lobby that still has a seated participant and no compiled build. The original opening trigger rotates the generation and records stage state. No change to production behavior.

Recheck exact-head HTTP and Chromium lifecycle markers. After green, the next boundary is replacing prepared participants with the existing authenticated join-by-code flow and correct team/reconnect behavior in the same fixture.

---

# Public answer checkpoint: ordinary lobby-to-finale role lane

Resumed 77d57dce246f4545c6cd5a93c6ffdd41b2e84724. Release CI 155241938641 passed checked host Next, freeze/resume across all three roles, stale-generations and existing two-question Chromium fixture. Production Pages deploy was skipped.

Added lobby/start and terminal state to the restricted plain single-choice role lane. Only the authenticated host can start or explicitly finish; closing the last result through the existing Next command also reaches the finale. Final scores and aggregate question stats remain available while late answers are refused, the public projector gets neither personal records nor answer keys, and the original question-opening trigger rotates the fence without an extra fixture trigger. Chromium uses the unchanged host handler, unchanged player choice handler and unchanged presenter final-screen renderer in focused role panes. No shipped assets, extra browser polling or live state changes.

Resume on the exact new head: require PUBLIC_ANSWER_HTTP_LIFECYCLE and PUBLIC_ANSWER_BROWSER_LIFECYCLE. Repair any specific failure. A simple fixture from a prepared lobby is not the whole game or a hosted release: actual join/team preparation, nonordinary rounds, unchanged full pages, authenticated Realtime, sustained load and verified rollback still gate cutover.

---

# Public answer checkpoint: reliable host Next and pause/resume

Predecessor 68e6bb615ca0ee1219ee47a79facf36dbc252a40 public-answer CI 155239370548 passed the real TCP host race, score preservation, and stale-answer protection, and failed Chromium on the test-only host pane: its mock renderer did not re-enable a button after the genuine workspace control function disabled it, and the fixture attempted to click legacy Reveal even though the original workspace hides it and uses Next. No production UI issue was inferred.

The isolated host pane now follows the original workspace Next behavior and re-enables buttons after receiving the new state. Extend the restricted ordinary lane with checked pause/resume: freeze the existing deadline, block answers during pause, preserve generation and score, and expose paused state consistently to host, player and projector. Both direct HTTP and Chromium test it through the same candidate and existing contract; nothing changed in the shipped frontend or live database.

Resume exact new head: require PUBLIC_ANSWER_HTTP_HOST_NEXT, PUBLIC_ANSWER_HTTP_HOST_PAUSE and PUBLIC_ANSWER_BROWSER_HOST_NEXT with pause_resume. Repair exact failures only. Continue with the remaining phases (lobby/start and legitimate finale), broader game modes and hosted whole-game acceptance/rollback once the two-question lane is verified. Full Rust release is not yet live.

---

# Public answer checkpoint: native checked presenter Next on the role lane

Resumed b026ccdf7406afc6344f556ffbee7741979478b4 (release public-answer job 155235005481: presenter, player, anonymous projector, original Chromium answer control, linked reconnect without replay; UI polish succeeded, Pages deployment skipped).

Added the existing checked host RPC to the isolated plain single-choice lane. Rust validates the current revision/action after obtaining the room lock and verifying the live fixture session and owner/admin role. The shared persistence primitive reveals the current question or opens only a supported successor; generation rotation occurs on the same row update. Preserve score and old receipts, reject stale/double transitions and old answers. Browser harness now invokes the original workspace host handler for Next and Reveal and the original player answer control for three sends across two questions. Separate role panes are fixture-only, not a full-page hosted acceptance test. Layout and production system untouched.

Resume by confirming PUBLIC_ANSWER_HTTP_HOST_NEXT and PUBLIC_ANSWER_BROWSER_HOST_NEXT on the exact new head, along with existing performance/ACL regressions. Then continue pause/resume, other phases and hosted end-to-end coverage. No public release yet.

---

# Public answer checkpoint: real Chromium for the one-question role lane

Predecessor d2d851326bcfe3503f5068ee364317f52d477d01 passed release public-answer 155233062458: presenter, authenticated player, anonymous projector, linked reconnect, no early key, one reveal. Native/WASM contract also passed. No released site changes.

Use real Chromium with the unchanged native RPC client and original player choice markup and submit handler. Separate browser role contexts are only a focused fixture (not the whole original app). Host and anonymous projector read the same isolated PostgreSQL state as players. A player submits, briefly goes offline, reloads with a linked identity, and sees the original choice locked without sending another answer. A second player decides the reveal; assert exactly two browser submissions, durable score 20 and one reveal, no legacy replay and no external network. No production front-end changes.

Resume exact new-head PUBLIC_ANSWER_BROWSER_ROLE_LANE and PUBLIC_ANSWER_HTTP_ROLE_LANE alongside Rust checks. If green, expand to genuine full-page and host-transition flows and a stable closed host only as authorized. The old public stack and its data remain unchanged.

---

# Public answer checkpoint: same-room read roles for the isolated public-schema lane

Resumed 657ed3bff246180bcc50e5cdf16eb68d24c6ef95. Release public-answer CI 155229232169 passed; with two rooms, Rust 2 workers p95 76902 us, Rust 4 workers 86223 us, SQL 4 workers 67210 us. No change to global worker defaults. Read only the deployed state/projection definitions and ACL metadata: member state requires authentication; projection is public and does not include player records.

Next slice adds the existing two read URLs to the strictly disposable public-schema Rust listener for a deliberately fail-closed lane: plain single-choice questions and results. Authenticated host must be both room owner and fixture-admin, player must resolve to one enrolled identity, and anonymous projector receives only display fields. Existing Rust submission writes the same database. TCP test covers presenter tally, anonymous projector no early key/score, private player state, logout and linked-device reconnect without duplicate points, and one shared reveal. This is not a full implementation of live read RPCs or a browser/hosted release. No frontend assets, additional browser requests or production database changes.

Resume on the exact new head: verify PUBLIC_ANSWER_HTTP_ROLE_LANE alongside latency and existing regression markers. Then run the unchanged real browser clients through these supported paths, extend phase/role parity only where required and stage on a stable authorized host. Whole-game cutover remains blocked on unswitched routes, performance and release/rollback evidence.

---

# Public answer checkpoint: release-mode two-room validation

Exact ea538541c8c813763528ad3e48697a28b66b3d55 public-answer job 155227779071 passed six paired questions. Per path 600 HTTP calls, six exact durable states. Same-run debug p95: Rust 4 workers 965807 us, Rust 2 workers 608962 us, SQL 4 workers 354051 us; p50 roughly 178 ms for both Rust pools. Runner stalls affected tails; fewer workers lower measured PostgreSQL lock wait but single-room debug result is not grounds to change the default.

Run the fixture with release code and add simultaneous two-room waves (40 primary, 10 linked per room; 100 total, 3 paired questions) to expose starvation across rooms. Both Rust worker counts and legacy SQL run in balanced order with the same decoder, test DB, and workload. Report both aggregate and per-room p95 as well as accepted queue stage metrics; all states must match. No default pool change, frontend, actual user data, deployed database or public game changes.

Resume exact new-head PUBLIC_ANSWER_HTTP_POOL, PUBLIC_ANSWER_HTTP_TWO_ROOMS and PUBLIC_ANSWER_HTTP_PROFILE. If load improvements are limited to one-room workload, preserve the current general setting until mixed-role hosted tests. Need a verified closed native runtime host, whole game coverage, rollback and health gate before switch.

---

# Public answer checkpoint: fewer database workers under single-room contention

Profiling commit 3f5d359412736e31103cbdfe2c225667c2317b23 passed public-answer job 155226314222. Identical state after each of four paired questions, per-engine HTTP p95 Rust 172804 us and SQL 149495 us. Among 320 accepted Rust requests, stage p95: app queue 115309 us, worker execution 9604 us, actual PostgreSQL room-lock wait 6418 us (inside context 7357 us), grading 29 us, persistence 1422 us. Stage percentiles are not additive. This isolates queue and contention rather than expensive Rust grading.

Test one lower-load option: 2 Rust PostgreSQL workers versus the existing 4, with the old SQL at 4 as reference. No extra production traffic or changes to default configuration. Same runner, HTTP parser, JWT and input data; six mixed linked-device questions (600 requests per pool), with all six possible orders balanced and exact answer/score/phase comparisons across independent fixture rooms. Profile 480 accepted calls per pool. Watch PUBLIC_ANSWER_HTTP_POOL and PUBLIC_ANSWER_HTTP_PROFILE on exact new head. If fewer workers help this single-room case, don't apply globally until two simultaneous rooms and mixed presenter/participant/projector use are tested; the current web experiment is answer submission only.

---

# Public answer checkpoint: stage timings in the paired HTTP harness

Resumed f98392b522115561a52d83dbce1451c556fd9034. Public-answer job 155217151944 passed; indexed identity, real lock contention and four state comparisons verified. Paired 400 calls per engine: Rust p95 114090 us, old SQL 90989 us. Legacy still ahead on this runner. UI regression passed; Pages skipped deployment.

Add opt-in, in-process bounded timings for successful requests on the disposable paired benchmark only. No HTTP telemetry, user identities, browser requests or production state. Both record queue and worker execution. Rust additionally records BEGIN, context, database room-lock wait inside context, grading, persistence and COMMIT. Per-stage percentiles are not additive. Validate PUBLIC_ANSWER_HTTP_PROFILE (320 accepted samples per engine) on exact head, then change the largest controllable source and run the paired comparison. Don't infer hosted game speed or readiness.

---

# Public answer checkpoint: indexed identity and fresh context under contention

The batched-persistence predecessor 83d4c448b2d39e65c7e329b35426d01c93befe1b passed public-answer job 155215651839: four exact-state pairs; Rust pooled p50 133999 us / p95 314080 us versus SQL p50 96249 us / p95 164444 us. One slower Rust wave drove the tail, so no speedup is established. The reduction in protocol calls is real, but does not establish lower latency.

Verified production catalog indexes read-only: both direct membership and linked device use unique (room_id,user_id). Split the fixture candidate lookup into two keyed probes with deduplication and retained denial when two distinct participants match. Combined room lock and context retrieval in a single socket call, with *separate* internal SQL statements under a VOLATILE invoker function for a fresh post-lock snapshot. Rust retains admission/answer grading and transaction control. Added HTTP regression that observes a real PostgreSQL lock wait, commits a new generation, and requires rejection of the old answer without a write. No deployed SQL, browser requests or design changed.

Validate exact new-head PUBLIC_ANSWER_HTTP_LOCK_FRESH, PUBLIC_ANSWER_IDENTITY_INDEX and PUBLIC_ANSWER_HTTP_PAIRED. Benchmark results are synthetic loopback only; do not claim fast whole-game release. If still behind the old SQL path, measure lock hold and network overhead before further tuning. Hosted mixed roles, missing methods, actual rollback and go-live still open.

---

# Public answer checkpoint: batch database persistence, not grading

Confirmed baseline commit 9f9596ea8c43cbd3a00ecb42b3e2a3a859785149, public-answer job 155214283013. Four paired questions, 400 HTTP calls per engine, equivalent durable scores/receipts/phase. Combined Rust p50 138496 us / p95 242918 us; legacy SQL p50 82230 us / p95 150430 us. Rust was slower in this matched loopback workload, not release-ready.

Reduce answer persistence from up to three database protocol calls to one while the room lock is held. This remains a volatile invoker function with the existing narrow DB privileges, not expanded browser requests. Keep separate SQL statements inside the same transaction so the receipt's AFTER INSERT trigger completes before details/score and normal reveal. Rust retains authentication/validation/grading and owns the transaction; no change to deployed SQL, browser or design. Use the same paired harness and verify numeric/clock, auth/ACL, rollback, single reveal and throughput on the exact new head. Compare Rust and SQL in each same-run pair; cross-job before/after is indicative only.

If a measurable gap remains, don't publish; profile the other room-lock work, confirm hosted authenticated role/playback and finish missing methods according to the current inventory.

---

# Public answer checkpoint: paired four-question HTTP comparison

Resumed 39df66a166d7dc18b6bae437a3de66e1a51ce14b. Push public-answer job 155211468488 passed under the restricted PostgreSQL login: six denied privileges, logout/expiry/reconnect/rollback, 100 HTTP calls, 80 unique answers, 20 repeat/closed, p95 202579 us. UI polish browser job 155211346772 passed. No production switch.

Added an oracle fixture-only HTTP binder using the genuine old SQL submission function, separate restricted login, and the same JWT decoder, bounded HTTP queues, TCP listener type, PostgreSQL fixture, and four workers per engine. Compares alternating execution order across four successive questions, 100 simultaneous calls each (80 primary, 20 linked) with exact room/receipt/score/reveal parity and stale/nonparticipant write checks. Both compare server paths on IPv4 loopback, not a hosted game. Real presenter/projector reads and complete UI workflow remain unverified in this paired harness. No changes to shipped layout, assets, requests or databases.

Resume on the actual head: check PUBLIC_ANSWER_HTTP_PAIR_WAVE and PUBLIC_ANSWER_HTTP_PAIRED in public-answer job, fix real failures. Quote comparable measurements without extrapolating to the whole game. If Rust is behind, isolate DB round trips/lock wait by the same workload; then hosted mixed-role gameplay, full route parity, rollback and release readiness. Do not copy fixture credentials or grants into production.

---

# Public answer checkpoint: restricted database runtime

Previous exact head 1fa192ef7f06383aba8218dcc1b041058b8ae588 passed public-answer job 155208296155. Login and deletion/logout semantics passed; 100 actual loopback HTTP calls, 80 unique durable answers, 20 repeat/closed, p95 228019 us, max 242881 us. One burst, synthetic local accounts only.

The isolated HTTP binder now refuses any database login except a dedicated fixture runtime role with no superuser or RLS bypass. The PostgreSQL role has narrow column grants and exact helper permissions, but no direct Auth-session read, no room write, no answer delete and no broad room-control execution. Narrow session/room-lock/reveal helpers are fixture-only and run in the existing transaction and statements; legacy oracle remains independent. CI will exercise the full HTTP session gate and 100 requests through this actual role, not the database owner. Local-only; no production grants or UI changes.

Resume by confirming PUBLIC_ANSWER_HTTP_SESSION restricted_login and forbidden_privileges plus HTTP_BURST on the exact new head. Then gate an isolated hosted candidate with parity/rollback and sustained mixed-role traffic. Do not copy fixture credentials or grants into production. Release only after complete game coverage and visual/device parity, load, rollback, stable Rust hosting and no unfinished live game.

---

# Public answer checkpoint: live-compatible Auth session shape on the stand

Predecessor a3cf4e1b5c51b268a58705cb5551eca40a7b6fec passed public-answer job 155207215508. Real loopback HTTP: 100 signed calls through four DB workers, 80 unique accepted, 20 repeat/closed, p95 201356 us and max 204635 us; rejected session and atomic overflow/retry controls passed. Single burst, not hosted or comparable to the prior direct-call runner.

Verified production catalog metadata read-only: auth.sessions uses UUID id/user_id and nullable timestamptz not_after, no revoked_at; anon/authenticated cannot read that table. Only authenticated executes the legacy submit RPC. Per the Supabase session lifecycle documentation, sign-out removes the session row. Read no user rows and made no live changes.

Replaced synthetic revocation columns with the minimal matching auth.sessions schema in the isolated fixture. The existing context query guards the verified JWT subject, absent/expired sessions, and a NULL (no database-imposed expiry). Test checks deletion as on sign-out, legacy column shape, expired and nullable deadlines, without changing browser requests. Production roles, real Auth issuance and cutover remain separate gated work; this still cannot attach outside the disposable fixture.

Resume exact new-head PUBLIC_ANSWER_HTTP_SESSION and PUBLIC_ANSWER_HTTP_BURST; on green, prove a least-privilege hosted QA runtime role and run the complete original screen/reconnect and sustained role-mixed test. Verify rollback and no live unfinished rooms before the eventual release. Don't repeat accepted numeric/clock slices.

---

# Public answer checkpoint: authenticated loopback HTTP

Resumed 86e20c24181d1e9bfbe63fe6808e341d310b59c9. Public answer CI 155204449336 confirmed numeric/clock parity, 100 direct adapter calls, 80 unique answers, one final reveal. UI polish browser job 155204288154 passed; Pages build was successful but production deploy was skipped.

Added an explicitly separate loopback HTTP binder for the existing qwiz_submit_answer URL and payload, reusing JWT authentication and bounded workers; the existing disposable game handler and production are unchanged. The binder requires an isolated Postgres fixture and enforces a valid non-revoked session tied to the verified subject inside the existing room-context query. No extra browser request, no fallback after a write, and no UI or production file changes. The integration checks actual TCP for expired/unknown/revoked/mismatched sessions, wrong participant, reconnect without duplicate credit, database failure rollback and single reveal; then 100 signed HTTP submissions with four PG workers and 80 distinct players plus 20 linked devices. This is a staged fixture, not the deployed auth system or the public game.

Next exact step: inspect final-head CI, PUBLIC_ANSWER_HTTP_SESSION and PUBLIC_ANSWER_HTTP_BURST; repair concrete failures. Continue with repeatable mixed-role load, tested native hosting, actual deployed auth/session policy, whole-game visual and rollback proof before switching production. Do not duplicate numeric/clock work.

---

# Public answer checkpoint: clock gate comparisons

Extended the public-schema integration suite to compare authenticated legacy SQL and Rust before and after the flag-memory, time-fog and cinema-wait gates. All denied submissions must leave identical state and no receipt; the accepted cinema-wait submission must persist without revealing before the answer clock begins. No sleeps, no changed implementation or frontend assets. Verify markers PUBLIC_ANSWER_NUMERIC_COMPAT and PUBLIC_ANSWER_CLOCK_COMPAT on the exact new head. Then continue isolated session/ACL routing, additional penalty boundary parity, hosted sustained load and visual/rollback proof. Do not repeat the confirmed signed-batch gate as a new task.

---

# Public answer checkpoint: numeric wire compatibility

Resumed draft PR #276 at 4e063999ceb24b10b748b69f2aeacc9e8f8822af. Push QA 50306772802 passed all three jobs. Isolated public-answer job 155174441557 confirmed 21 question-kind comparisons, duplicate protection, atomic overflow and milestone rollback, and one final reveal. 100 signed calls through eight database workers: 80 durable answers, 20 closed after settlement, p95 448861 us and max 454216 us. This measured the direct adapter, not HTTP, not production, and not a before/after speedup.

Keep JSON-number as well as decimal-string answers and solution keys for historical number/estimate cards when using the isolated public adapter. Existing string inputs are borrowed; exact decimal parsing and the original stored response JSON are unchanged. Existing prepared-stand behavior is unchanged. Added direct comparison against the authenticated legacy SQL oracle for three accepted shapes and five invalid or oversized payload shapes, with no writes on rejection. No UI, browser requests or live database/routing changes.

Resume on the exact new head: verify public-answer CI and marker PUBLIC_ANSWER_NUMERIC_COMPAT; fix specific failures only. Continue with flagged memory and cinema no-deadline/boundary parity and actual staged session/ACL routing, then sustained native HTTP load, visual and device checks, and rollback. Release only against the verified native hosting target; this commit does not enable production.

---

# Exact CI corrective checkpoint

Follow-up ed511d13c6a46be6776310c3dcc2cec91db79366 push QA 50306270159: contract succeeded (including 9 browser cases), disposable-http failed to compile public_answer test, E0282 OnceLock type inference, before PostgreSQL execution. Explicit Instant type added. Public schema gate moved to an independent loopback PostgreSQL CI job with no browser install or repeated synthetic fixture initialization, while the existing disposable-http gate stays intact. The follow-up trigger/batch results are still unverified. Resume public-answer job logs, then the remaining work below.

---

# Follow-up / production answer trigger parity and mixed signed batch

Verified predecessor 47b3c9b4dcec0772c0dd8ab4ea985019005895b2 push QA 50305255745. Both jobs succeeded. Disposable-http 155169274626: 47 existing TCP/PG tests, 1 public adapter comparison (21 kinds, linked duplicate, score overflow rollback and final reveal), 1 standalone clock. Existing synthetic 600-request gate happened to measure P95 73186 us, max 79263 us, 419 answers and 3800 score. This is not a comparable production-adapter speedup. Contract job 155169275370 succeeded.

Further read-only catalog review found actual AFTER INSERT achievement/wallet and room reveal deadline, cinema cleanup, question-run membership/closure, and change broadcast triggers. The follow-up clones ordinary-path trigger bodies and verified dependent table columns/constraints into the fixture; hosted realtime is explicitly a synthetic transactional event sink, other foreign-key targets are identity stubs. ACL exercise uses fixture roles anon/authenticated and legacy oracle runs under authenticated role. Receipt insertion is its own statement before settlement so actual answer AFTER INSERT trigger completes before detail/score. The new test exercises cap tie order, team cap, roulette skip, achievement credit and run/phase updates rolling back with overflow; plus 100 queued signed requests (80 primary, 20 linked) through eight independent PostgreSQL workers, exact 80 unique durable answers/800 score and one reveal. No HTTP load claim; new CI pending until logs verified. Mixed batch measures latency from batch release without retry, not physical devices or network.

Resume exact new-head CI: PUBLIC_ANSWER_GATE and PUBLIC_ANSWER_BATCH in disposable-http; fix actual failures. Continue with invalid payload and penalty/cinema boundary differential cases, actual production ACL/session policy and route binding, host isolated staging, real HTTP 100-client and physical device visual tests. Native gameplay serving and production switching still not authorized by evidence, no UI files touched. Do not expand other methods.

---

# Current checkpoint / isolated public-schema ordinary answer transaction

Resumed verified remote head 5d9e58a5ee8f1cd4cd8c1d854e7c60947d2983f3 (draft PR #276). The previous mixed 600-request gate and host/tie checks are not repeated. Local worktree was clean at this exact head.

Implemented an isolated, not routed, PublicAnswer adapter using the real public table/key names and UUID player/device ownership. It locks the canonical room, rereads context on READ COMMITTED, validates JWT expiry after lock, generation/index, pause/deadline/cinema waiting, eligibility, flag unlock and penalty gate. Existing Rust grade logic is shared rather than cloned; public-schema path uses public normalization. No call to legacy qwiz_submit_answer in the adapter. Receipt, separate detail and score writes are one transaction; the shared production completion/reveal primitives run after insertion, before commit. No automatic replay. Ambiguous identity fails closed. Legacy optional generation pair behavior is deliberately preserved. Attachment is restricted to loopback qwiz_geo_stand with an explicit fixture marker. This does not enable a production route.

Fixture columns/constraints and ordinary helper definitions obtained read-only from deployed public catalog on 2026-12-18; includes the existing submit function as differential oracle. External FK targets are minimal test identity stubs, unrelated paths are not exercised, production triggers/policies/ACLs are not yet cloned. New integration test covers 21 kinds, linked duplicate, wrong generation, late entry, pause, closed deadline and forced score-overflow rollback followed by final reveal. Tests authored, not yet executed at checkpoint. Local node browser contract 27/27 and git diff --check pass. No local Cargo/PostgreSQL binaries, no new latency measurement. No next/ or UI assets touched, no live database mutation or publication.

Resume exactly here: inspect new exact-head disposable-http CI for public_uuid_answer_differential_and_atomic_rollback and PUBLIC_ANSWER_GATE, repair concrete errors. Then close remaining public-adapter obligations: differential rejection/error/legacy old-card shapes, actual ACL and triggers plus signed issuer/session/routing policy, cap and roulette/penalty cases, 100 concurrent mixed-role requests on this actual-schema fixture with score/details/phase rollback, isolated native host and full physical-device visual QA before production switching. Do not expand unrelated RPCs. Keep existing game published unchanged until cutover verified.

---

# Current checkpoint / repeated ordinary answer acceptance verified

Commit f0e2c0de1b08d57bfb5ae87fa932631aa32877b6, push QA 50289302996: contract 155115118295 and disposable-http 155115118637 both succeeded. 47 HTTP/PG tests, 1 standalone clock; 6 consecutive 100-client mixed waves (600 mixed requests, zero busy/unexpected responses), combined P95 133865 us, max 153121 us. Per visit accepted 56,56,57,57,57,57; final 419 durable answers and 3800 total score including the preceding atomic gate. In this run 80 slots: 8 busy, accepted P95 156573 us; 100 slots: zero busy, accepted P95 122416 us. Different previous run measured 170857 us at 100 slots, so do not assert stable speedup. Local Node contract/regression suite 39/39, git diff --check passed. No production test session.

Follow-up preserves non-player host eligibility projection (SQL NULL before existing coalesce), asserts it in each mixed wave, matches nonnegative entry_question production constraint and checks equal-join-time cap ordering by public UUID. Exact follow-up CI pending. Read-only production catalog also confirmed RLS on all six involved tables, SECURITY DEFINER authenticated-only submit (anon EXECUTE denied), UUID room/player/team identity, unique room/player/question receipt, separate qwiz_answer_details FK and unique answer_id, choice range 0..5 and nonnegative score. No production writes. Import, auth/authorization equivalence and transaction mapping to actual public schema remain necessary. No source UI assets changed.

Resume at final follow-up head: verify CI logs for ORDINARY_ANSWER_REPEAT_GATE and host/tie assertions, repair any concrete failure. Then implement production-compatible transactional adapter for qwiz_submit_answer against an isolated copy of actual public schema, including authorized session identity, exact key/constraint and eligibility semantics, atomic detail + score + advance; verify staged compatibility, rollback, sustained realistic session and native hosting before switch. Do not add unrelated RPC methods. Do not claim release from green disposable fixtures.

---

# Current checkpoint / ordinary answer eligibility and repeated mixed-role waves

Resumed actual draft PR #276 at d280a86c18f069dfb4aee220bc10695d86047140. Push 50243237488 and PR 50243241633 succeeded; all 16 runs for this head were green. Push disposable-http 154960593096 passed 47 tests plus 1 standalone clock. ORDINARY_ANSWER_BURST: 80 queue slots, 6 busy responses, accepted p95 127754 us; 100 slots, 0 busy, accepted p95 170857 us. Both admitted 78 answers before the final rollback test; atomic gate passed. Larger queue improved admission, not latency on this run. Original UI browser test covered 30 cases / 21 kinds / zero legacy replays.

Read only the deployed production PostgreSQL catalog (no player records, schema or routing writes). Current public.qwiz_submit_answer definition MD5 9a881a123e22db04b9be169dca385508; qwiz_answer_eligible 351cb3489f8450a633bcbfe00066bec8. Production resolves entry_question, roulette exclusion, team position cap, and join-time/public UUID player cap. The disposable authority had only global eligibility plus frozen membership, and its player snapshot could expose eligible=true for a member excluded from the frozen visit.

This slice changes only rust-core: prepared stand card caps and entry question, one roster projection at question open (rank all participants before filtering; actual public UUID tie order), current player snapshot reconciles with the same active visit that admits answers, write enforces entry index and removes a redundant membership lookup. The cap fields are synthetic prepared inputs, not a production schema importer. The earlier 100-client gate now also checks the late entrant snapshot. Added six sequential 100-way mixed answer/read waves on one room with checked host transitions, capped roster, changing visit generations, rotating linked session, stale write rejection, exact receipt/score totals and single reveal per visit. No retries or simulated HTTP replies. The first visit intentionally starts with the existing uncapped fixture; future synthetic prepared limits are installed after settlement. Not a sustained real-device or production staging test.

Local clone and git diff --check completed; no local Cargo or PostgreSQL installed. New exact-head CI pending, no red/green result or new latency claim yet. Do not repeat the previous atomic gate implementation. Next exact action: check new push/PR disposable-http logs for ORDINARY_ANSWER_REPEAT and ORDINARY_ANSWER_REPEAT_GATE; fix concrete failures, and verify UI/contract jobs. Then close actual production-authority adapter/import and gated native host staging for qwiz_submit_answer, including real schema identity/eligibility, mixed-role sustained load, physical devices, rollback and verified release. Do not expand unrelated RPC methods or merge/publish disposable code. Preserve design.

---

# Current checkpoint / ordinary answer release gate

Resumed PR #276 at 9838ff7483a17fcfb285132a816b3f4d982d4a61. All 16 workflows completed successfully, push 50152356493; disposable-http job 154653107385 confirmed 46 HTTP/PG tests + 1 ordinary clock test; nativeActiveAnswerBrowser passed 30 prepared cases, 21 kinds, no legacy replay. Contract job 154653106920 confirmed 39 Node tests and 9 Chromium tests. The user explicitly prioritizes closing qwiz_submit_answer rather than adding other partial methods.

This slice adds a dedicated paired disposable HTTP/PG acceptance test for a 100-client burst (80 primary students including one late entrant and an invalid last answer, 18 linked devices, teacher and projector), with the same four PG workers and 80 versus 100 bounded queue slots. Raise the default stand queue capacity to 100, not the number of workers; the explicit smaller queue remains available for comparisons. Assert no premature reveal, exact per-player receipts and score, no key in the reads, late entrant rejection, duplicate isolation, and full rollback of a forced PostgreSQL score overflow at the final answer. Then retry explicitly on the test client after restoring the synthetic score; require exactly one reveal. Print accepted and rejected counts, p50/p95/max latency and observed backpressure. No production HTTP or SQL behavior switched. No frontend assets, CSS, or layout changes. No new RPC method classification. Predecessor coverage is 22 native_stand, 7 partial_native_stand, 25 uncovered of 54.

Next exact action: inspect CI on the new head, especially ordinary_answer_load::ordinary_answer_hundred_clients_and_atomic_rollback, ORDINARY_ANSWER_BURST and ORDINARY_ANSWER_ATOMIC_GATE markers. Repair concrete failures; do not claim 100-client acceptance or speedup if unverified. Production cutover of qwiz_submit_answer remains a separate gate: real production schema/identity/room authority, authorized staging, mixed-role sustained load, full-page/client and physical device checks, rollback and verified release. Do not expand other methods until this gate is resolved. Synthetic stand is not production deployment.

---

# Current checkpoint: verified arcade hints, geography exclusion bridge and room event journal

Resumed actual PR #276 head 8ab707ec16fe654083cf88dad0ca9889bfcaa5a3. Checked accessible Dot history: no independently verified newer SHA; GitHub is authoritative.

## Verified baseline
- 8ab707e push QA 50019566686 and PR QA 50019575496 both succeeded. Each 26 HTTP/PG tests + 1 standalone ordinary clock test. Cross-mode arcade hint, stale route recovery, projector denial and empty-roster tests passed; other PR workflows (including browser room recovery) succeeded. Do not repeat route hints or previous roulette exclusion paths.
- Warm authenticated HTTP read, 60 samples/mode, one worker, nonempty roster, push P50/P95 us: Secret 965/1040, Blitz 1121/1180, Captain 1203/1280. PR repeat 1307/1410,1558/1662,1583/1682. No equivalent cold/baseline timing, so no measured speedup claim; code path one SQL read vs two before warm hit, bonus may add another query.
- Both runs 400/400 Noise operations, submit P95 33768us and 50665us, zero submit retries; first run all retries zero, second 7 read backpressure retries. New aggregate push old 290/310 vs inline 297/321 us (slightly slower); PR old 342/371 vs inline 341/369 us (near parity). Former batched 667/688 and 828/847 us. Pre-result aggregate gating remains. No sustained mixed-game load yet.

## Implemented in this slice (new integration verification pending)
- 90920cc718a85feffd7f7a4db151251d7bac4686: card_exclusions in geography schema, card_skipped() scoped to room/card/player; both geography authentication SQL paths, readonly reconnect, answer denial, projector aggregates, finish-gate eligible set, deck restore/admission and host skip respect exclusions. Global eligible unchanged. Explicit roulette_geo_bridge binds same public room UUID and prepared geography card, transfer by public player UUID (not local bigint); atomic transfer with roulette outcomes, reject missing mapping/unsafe active geography and rollback. Next-playable receipt recognizes geography. Ordinary timeline intentionally still parks at geography until both authorities share actual transition ownership. No automatic cross-runtime launch. Stand SQL only. Previous push contract passed; HTTP cancelled by newer push, no claim of integration pass.
- d245244539dee86db2e0841020c5a0e662862c48: bounded per-public-room commit journal (256 durable entries, 32/page, monotonic head allocated under per-room row lock, transactional NOTIFY qwiz_room_events_v1). Ordinary room insert and phase/generation/question-index/pause/deadline updates and aliased geography runtime phase updates emit invalidation hints only. No raw game state, personal data or answers. Authenticated qwiz_room_events(p_room,p_after) checks session, room access/owner, expiry every read, linked dual-authority room requires both scopes, gap/future cursor returns reset with head. Added rollback, unauthorized, retention, paging and stale-cursor tests in ordinary snapshot scenario. Not a WebSocket endpoint; no per-answer or per-vote events, no projector subscription, no fanout/connection lifecycle or benchmark yet. Journal must not be called complete realtime.
- 5c42f439979dd09bc8329983047d1a7239332923: additional real HTTP/PG test roulette_geography_bridge_is_atomic_and_scoped: two eliminated player identities map to different geography bigint IDs; missing mapping causes last-pick rollback, retry after mapping persists only correct exclusions, prepared geography activation excludes players and projector count, next geography card restores all, shared journal contains both source hints. Synthetic explicit DB handoff, NOT automatic runtime merge. Latest push QA 50021703729 jobs [{"id":154196744991,"name":"disposable-http","status":"in_progress","conclusion":null},{"id":154196745450,"name":"contract","status":"completed","conclusion":"success"}].
Latest HTTP/PG result not confirmed at checkpoint.
- Requested studio skills read and applied. All changes in rust-core sources, disposable SQL, tests and checkpoint. No UI assets changed, no physical device screenshots, no actual native deployment. PR draft unmerged. Existing live game unchanged.

## Resume here
1. Verify latest CI exact logs, especially uuid_rpc_fences_visits_and_preserves_player_and_projector_contracts, ordinary_snapshot_recovers_an_unread_reply_and_keeps_roles_separate, roulette_geography_bridge_is_atomic_and_scoped. Repair exact failures. Verify geography all-excluded timeout, nonexcluded final answer early advance, no retroactive transfer to already passed/started card; tighten bridge lock guard if needed. Verify journal rollback and linked access revocation. Do not repeat completed route optimization.
2. Unify actual ordinary/geography timeline and canonical room/team/player state, import/ownership, atomic handoff and return. Existing bridge only operates on explicit prepared pairing; do not route production before this. Add committed hint events for gameplay changes (ordinary answers, ballots, bonus/arcade settlement etc.) with coalescing and measured contention; authenticate projector separately using existing visibility settings. Journal currently phase/deadline only.
3. Implement bounded authenticated WebSocket fanout with one shared LISTEN connection, cursor recovery and snapshot on gap, revoke/recheck access, backpressure/heartbeat/reconnect, no token in URL, browser transport opt-in and no design changes. Read Cargo.lock and actual pinned dependencies before change. Mixed-mode sustained 100-client test including reconnect, visual/physical-device checks, native hosting and production release remain open. Do not merge disposable stand into live.

---

# Latest corrective follow-up

Previous QA 50014262243 failed 24/26 HTTP/PG: 100-client submit burst returned 503 after bounded retries; error body was not logged, so exact subtype unknown. Three read bursts succeeded, p95 80.646/35.787/40.010 ms; aggregation benchmark was not reached. Roulette exclusion test returned 400 at line 2982 because it requested host revision from an expired unsettled snapshot (the read contract rejects it). Replaced that test's manual Next with real clock worker and verified settlement marker in test. Noise submission now shares room/attempt locks rather than serializing independent receipt inserts; still excludes concurrent host transitions/source claims and locks membership rows. Load test distinguishes stand_busy from stand_unavailable, retries only the former, adds bounded jitter and logs error bodies on failure. Final CI pending, no new performance claim. First task is verify latest head and exact failures, then resume below.

---

# Current checkpoint: confirmed 100-client Noise burst and corrective aggregation optimization

Resumed PR #276 head e906afedbef4b3443a94601ed8ed6598ca8a78e6. Dot history search yielded earlier work and the same checkpoint, no later independent SHA. Actual GitHub branch is authoritative.

## Verified
- Push Rust QA 50010624485 and PR Rust QA 50010631738 both succeeded, each 25 HTTP/PG tests and 1 standalone clock test. Push job 154159257445: 100 clients x4 synchronized bursts, 400/400 successful requests, zero 503 retries. Read waves p50/p95/max in us: 80577/97069/102624, 53060/63448/63677, 48887/68833/69914. Submit wave 71069/116590/119643. PR job 154159321639 repeated 400/400, zero retries, read p95 95095/68334/65667 us, submit p95 95466 us. 100 unique measurement receipts and all ten team scores 80.0 confirmed. Scope is prepared Noise, not whole game sustained load.
- IMPORTANT measured aggregation regression: previous correlated SQL p50/p95 304/389 us vs batched SQL function 861/919 us; PR repeat 336/399 vs 891/915 us. Do not call this an acceleration. Native timer improvement same push run old 2141/2233 us vs new 1154/1272 us. Separate browser room recovery workflow 50010631791 failed 1 test in presenter-room-recovery.spec.mjs:35 clock.pauseAt(time+50) cannot fast-forward to past. Existing UI code unchanged; investigate virtual-clock setup flake, not a confirmed gameplay regression. Not all workflows green.

## Implemented this slice
- e0fab885383dde57839d797cd4e0aacd1a027e44: keep previous batched SQL as noise_totals_reference for measured comparison. Remove per-call SET configuration from SECURITY INVOKER SQL table function, qualify source relations and aggregates, enable planner inlining. Noise read now skips measurement/member aggregation entirely before rating deadline or with stored final rating, while returning same team list. Compare old correlated, previous batched and new inline in same 100-sample rotating-order benchmark, exact row parity and EXPLAIN ANALYZE BUFFERS. Actual new speed not confirmed yet. Allow empty frozen Blitz/Captain rosters to finish normally with zero scores/awards rather than reject launch; Captain still rejects nonempty roster without boards. Configured captain skipped by roulette falls back to eligible teammate using existing order.
- 8f8eabd3753fdb127369cfb0da0c82ca8f9d39f4: reuse full roulette timeline fixture for six new scenarios (Secret, Blitz, Captain with one eligible or nobody eligible); check frozen member ids, elected eliminated captain fallback, denied submissions, zero awards/scores on unanswered timeout and all players return next ordinary card. These are newly authored integration scenarios, not yet verified unless logs below confirm. Native contract job succeeded. Push QA 50014262243 jobs [{"id":154171491212,"name":"contract","status":"completed","conclusion":"success"},{"id":154171491728,"name":"disposable-http","status":"completed","conclusion":"failure"}].
2026-12-17T08:53:26.8451113Z thread '<unnamed>' (8407) panicked at tests/geography_http_stand.rs:3210:29:
2026-12-17T08:53:26.8451490Z assertion `left == right` failed
2026-12-17T08:53:26.8469276Z thread '<unnamed>' (8399) panicked at tests/geography_http_stand.rs:3210:29:
2026-12-17T08:53:26.8470147Z assertion `left == right` failed
2026-12-17T08:53:26.8484293Z thread '<unnamed>' (8409) panicked at tests/geography_http_stand.rs:3210:29:
2026-12-17T08:53:26.8484733Z assertion `left == right` failed
2026-12-17T08:53:26.8491163Z thread '<unnamed>' (8401) panicked at tests/geography_http_stand.rs:3210:29:
2026-12-17T08:53:26.8491655Z assertion `left == right` failed
2026-12-17T08:53:26.8503599Z thread '<unnamed>' (8403) panicked at tests/geography_http_stand.rs:3210:29:
2026-12-17T08:53:26.8504162Z assertion `left == right` failed
2026-12-17T08:53:26.8507922Z thread '<unnamed>' (8414) panicked at tests/geography_http_stand.rs:3210:29:
2026-12-17T08:53:26.8508370Z assertion `left == right` failed
2026-12-17T08:53:28.5888365Z thread 'tokio-rt-worker' (8002) panicked at tests/geography_http_stand.rs:3220:53:
2026-12-17T08:53:28.5889217Z called `Result::unwrap()` on an `Err` value: Any { .. }
2026-12-17T08:53:28.5920506Z thread 'noise_hundred_clients_burst_and_aggregate_benchmark' (8001) panicked at tests/geography_http_stand.rs:3265:14:
2026-12-17T08:53:28.5922315Z called `Result::unwrap()` on an `Err` value: JoinError::Panic(Id(1136), "called `Result::unwrap()` on an `Err` value: Any { .. }", ...)
2026-12-17T08:53:28.5937665Z FAILED
2026-12-17T08:53:31.4071576Z thread 'tokio-rt-worker' (8620) panicked at tests/geography_http_stand.rs:2982:17:
2026-12-17T08:53:31.4072443Z assertion `left == right` failed
2026-12-17T08:53:31.4074615Z thread 'roulette_exclusion_other_native_games' (8619) panicked at tests/geography_http_stand.rs:3056:14:
2026-12-17T08:53:31.4075769Z called `Result::unwrap()` on an `Err` value: JoinError::Panic(Id(2105), "assertion `left == right` failed\n  left: 400\n right: 200", ...)
2026-12-17T08:53:31.4088939Z test roulette_exclusion_other_native_games ... FAILED
2026-12-17T08:53:38.6217611Z     roulette_exclusion_other_native_games
2026-12-17T08:53:38.6218084Z test result: FAILED. 24 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 23.46s
- Five source/test files changed plus checkpoint, no frontend source/assets or production schema changed. Three studios read and applied. No real screenshot/device verification, no production deployment. Draft PR #276 remains unmerged.

## Resume here
1. Verify final head CI, NOISE_AGG_COMPARE, NOISE_AGG_PLAN, NOISE_100_CLIENT_BURST and roulette_exclusion_other_native_games. Fix exact failure. If inline path still slower than old correlated, use proven faster path and retain pre-result gating; measure same-run and EXPLAIN, do not claim unsupported speed. Check that empty roster path has no unintended rewards and no new blocked transitions. Browser recovery test clock setup remains an independent blocker.
2. Geography still separate stand model; design common card-scoped eligibility bridge and tests without globally disabling players. Roulette rollback/cross-rewind coverage, Secret manual Next/pause, Noise pause/cancellation parity, per-player stats. Optimize actual arcade routing (existing narrow lookup reduces Secret/Roulette queries but adds one Blitz query); measure before changing. No routing optimization performed this slice.
3. Remaining legacy modes/multi-card identity, production import/lobby/media, client Rust and authenticated WebSocket, sustained mixed whole-game 100-client staging load, visual/physical-device validation, hosting and actual release remain open. Do not merge disposable stand to live.

---

# Current checkpoint: verified Noise timeline and roulette exclusion, 100-client benchmark

Resumed actual PR #276 head 253f0b87bcb08c56dd43ba6f20701ddea36c2c6a. Dot context search found no newer independently verifiable checkpoint. GitHub branch is authoritative.

## Verified
- PR QA 50008915698 on 253f0b8 completed both jobs successfully. Job 154153344563 confirms 23 HTTP/PG tests, 1 standalone clock test; prepared Noise hall/device authority and Roulette automatic launch, next ordinary card exclusion and return/cancel all passed. Do not repeat these implementations.
- 7d4ed3f8eca8cfb22e07f913e05cc1ccdce5c8dc: automatic Noise native timeline. Prepared mode/seconds config; fresh attempt generation, frozen ordered teams/members, roulette card-only exclusion, exact Window::done deadline, independent shared rating calculation and persisted outcome under room lock, manual Next cancellation before results, no global rating points (legacy Noise ranking only). Activity snapshot retains existing noise mode/settings. Batched totals groups members and results once, two covering/scoped indexes, shared result helper used for reads and settlement. Read remains side-effect free. Empty roster allowed. Normal pause/resume host parity still absent, other mini-game modes unchanged.
- c277ce2c621250f6c7c5d5cd8b1e6fb757786330: actual HTTP/PG roulette-to-Noise test includes hall, devices, host cancellation and all three players excluded (empty hall), verifies frozen roster, excluded write rejection, valid score, deadline worker auto-advance, saved rating, return to ordinary card with all players. Push QA 50009796354 both jobs succeeded. Job 154156427029: 24 HTTP/PG passed, 1 standalone clock passed, all new tests passed. Timer comparison same run on 100-member synthetic roster: old p50 2445us/p95 2517us; new p50 1371us/p95 1422us. Not a whole-game load test. No more changes needed to tested launch/finish path.
## Implemented, verification pending unless logs below confirm
- adbe197d6fb5a6da1894d376313c79625f5bd3f8: add real TCP/PG 100 independent authenticated clients on 10 teams, 3 synchronized read bursts plus 1 synchronized submit burst, 8 DB workers and existing 80-job bound, explicit 503 retries counted (12 max, 25ms wait), p50/p95/max measured per client including retries, verify 100 unique result rows and all team scores 80.0. Alternating old correlated aggregate vs new batched function, same prepared input, 10 warmups and 100 measured samples each, exact normalized row parity. This is scoped Noise workload, not sustained 100-client whole-game validation. Push QA 50010325235 jobs [{"id":154158091065,"name":"disposable-http","status":"in_progress","conclusion":null},{"id":154158091522,"name":"contract","status":"completed","conclusion":"success"}].
Latest HTTP/PG result not confirmed at checkpoint.
- Eight implementation/test files changed from resume, only rust-core source, test schema and test code. Three requested studios read/applied; no frontend design files or live DB touched. No screenshots or physical-device validation. Draft PR #276 unmerged; production publication not complete.

## Resume here
1. Verify final head CI and logs NOISE_100_CLIENT_BURST / NOISE_AGG_COMPARE. If failed, diagnose exact assertion; if aggregate is slower, inspect EXPLAIN and avoid aggregation before rating window. Report retries and p50/p95, no extrapolation to whole game. Keep already verified Noise automatic lifecycle and roulette return.
2. Complete roulette exclusion tests on Secret, Blitz, Captain and geography, all-excluded rosters. Blitz/Captain currently reject zero-member launch; explicitly handle empty eligible roster without assigning awards and preserve configured captain fallback for a skipped captain. Geography is separate DB model; do not claim it enforces roulette until integration. Host pause/resume Noise cancellation semantics and remaining per-player result stats; verify production wire parity.
3. Finish dispatch optimization with same-run measurements, remaining modes, multi-card identities, import/lobby/media, client/WebSocket, sustained whole-game 100-client staging, physical-device visual checks, Rust host and actual publication. Do not merge incomplete disposable stand into live game.

---

# Current checkpoint: roulette automatic launch/card eligibility and prepared Noise authority

Resumed PR #276 head 642a5387e4addc58a576e5a4bd5ae5121392d9fc. Dot context lookup found no independently verifiable newer checkpoint; actual GitHub branch is authoritative.

## Verified
- On 642a538, PR QA 49998417159 succeeded both jobs. Job 154118693962: 22 HTTP/PG passed, 1 standalone clock passed. Captain personal stats/timeout and prepared Roulette privacy/early/timeout passed. Push QA 49998407124 failed only the older Secret Code eligibility notification assertion (Parked instead of Wake), with 21/22; the same commit's PR run passed. Treat this as an intermittent test failure, not all-green history. Do not repeat previously verified rollback, transfer, Captain or prepared Roulette paths.
- 090d59c723630d98342b94db83f03de02a22b975 native contract job 154151502619 succeeded, explicitly including noise_authority::tests::exact_legacy_noise_edges_and_coverage. No end-to-end speed claim.

## Implemented this slice, full integration verification pending
- 9832e15833e9519c06e7909edc19abb288fab25f: explicit roulette_config and automatic 10-second rules + betting launch, generation-scoped frozen electorate, 1..120s configured betting, unbiased count via UUID byte rejection and distinct slots via UUID order, exact card skip index/function, exclusion from next ordinary run roster and answer authorization, Secret/Blitz/Captain frozen rosters, reconnect roulette_skip flag, persisted round results with projector redaction, early/timeout advance and manual Next cancellation (no new skip), cross-roulette rewind fails closed. Native timeline supports one roulette visit per room; geography/other future modes and production import still need enforcement. Empty or completely excluded rosters require additional coverage. No global player disable.
- c51836ea6f9fb71286faef91baa173f6f4b56e40: extend real TCP/PG test with auto launch, valid random draw then deterministic test draw, results, excluded members, allowed answer, early reveal, return on following card and cancel. Change prior Secret Code clock notification assertion to bounded loop ignoring unrelated room events, preserving phase/early-reveal assertions. QA 50007653076 contract passed; HTTP 21/22 failed at line 2932 because the new test used choice rather than existing index payload for the allowed ordinary answer. Before failure, auto launch, skip projection, frozen roster [2], and both excluded HTTP 403 assertions passed. Corrected payload in e9aad842; following-card return/cancel not confirmed yet.
- 090d59c723630d98342b94db83f03de02a22b975: native Noise Window exact microsecond claim/submit/grace/results edges, sample validity >=90%, team coverage >=80%, integer tenths score and cancellation. Prepared attempt, frozen teams/members and immutable result rows; authenticated qwiz_noise_claim/submit (hall host instance, devices own member, identical replay only), qwiz_noise_snapshot role-scoped team aggregate results and no raw audio. Both modes and legacy 5s grace, 8s result window preserved. No automatic timeline launch/freeze or worker finish for Noise yet; active prepared card parks deliberately. Add noise to roulette next-playable target, actual exclusion from Noise launch must be implemented before live routing. Existing arcade read dispatch now narrow kind lookup + selected reader; stable active Roulette base reads 3->2, Secret 4->2, Captain 2->2, Blitz 1->2. No latency benchmark; verify race/fallback and optimize Blitz overhead. No browser changes.
- e9aad8420fde7832288278d2a54f3dd70fc48c69: correct existing ordinary answer RPC fixture index field; add prepared real HTTP/PG Noise hall and devices cases (claim owner/instance, sample counts, deadlines, pause, identical retry, low coverage, aggregate score, cancelled and projector disabled). Latest push QA 50008667081 jobs [{"id":154152573260,"name":"contract","status":"completed","conclusion":"success"},{"id":154152573503,"name":"disposable-http","status":"in_progress","conclusion":null}].
Latest HTTP/PG result not confirmed at checkpoint.
- Diff from resume 18 implementation/test files, no frontend HTML/CSS/JS/media. Rust Development Studio, Software Engineering Studio and UI/UX Design Studio skills read. No screenshots/physical device tests or actual 100-client load. Draft PR unmerged, live game unchanged.

## Resume here
1. Verify latest CI, fix exact errors in new Roulette full timeline and Noise prepared HTTP tests. Check prior intermittent clock test. Do not repeat verified earlier tests or native Noise arithmetic. Add roulette rollback, all-excluded roster and skip across native minigame and later ordinary return tests. Ensure next-card penalty cannot bypass via rewind or other mode; enforce in future Noise/Geography and production import. Verify read counts and race behavior.
2. Finish Noise native automatic timeline launch with mode/seconds config, exact authoritative start/done, ordered nonempty eligible frozen roster, card-scoped roulette skip filter, fresh attempt id/source, worker completion, host cancellation/pause behavior matching legacy, result stats, whole game integration. Use existing noise_authority and prepared RPC; do not duplicate it. Add end-to-end tests and measured dispatch comparison.
3. Remaining modes, multi-card identity, stats/achievements, Secret Code pause/Finish, import/lobby/media, client/WebSocket, sustained 100-client staging load, visual/physical-device parity, native hosting and production publication remain open. Do not merge incomplete test stand into live game.

---

# Current checkpoint: Captain personal statistics and prepared Roulette authority

Resumed actual PR #276 head f3e93bfe05108c988b835325abb52dc6bfb3d021. Dot context search returned older reports only. GitHub is the authoritative continuation.

## Verified
- Push QA 49996840695 on f3e93bf succeeded both jobs. Job 154113585828 confirms 21 HTTP/PG tests and one standalone clock test, zero failures. Previous Captain award rollback/restart and nonzero Blitz Resource Intercept debit/credit rollback and retry passed. The tested transfer is 5 points (50/7 to 45/12). Do not repeat these changes.

## Implemented in this slice
- e69b8dce21b021da8c21f5fec2a12cfa85b8c05e: persist Captain round results in the same settlement transaction (winner rating and team total, captain-only personal game metric, other frozen teammates zero; existing projector redaction), align active scoreboard with completed speed/moves and include empty teams. Extend timeline test with incomplete second board at timeout and personal metrics. QA 49997430319 contract passed, HTTP 20 passed/1 failed due to JSON numeric representation 99.0 vs 99 at line 2774, not a score discrepancy. The test assertion is corrected in cb1d11b below; timeout scenario not yet confirmed by that failed run.
- 8580a9e34313f1ee80443337d06cbdb893adebc6: reviewed actual legacy 20261207_roulette_authoritative.sql, 20261208_roulette_early_secret_rules.sql, automatic_restore and manual_start. Implement explicit prepared roulette kind distinct from historical consensus, legacy wire mode blitz, durable frozen membership and mutable picks, authenticated qwiz_roulette_pick(p_room,p_card,p_slot), 10s intro guard, server deadline, room/generation/card checks, atomic last-pick settlement and clock timeout settlement, hidden blocked slots until committed result, own pick/result and aggregate counts. Persist next playable card skip receipts for eliminated participants, no score changes. Worker intentionally parks after results: skip receipts are not yet enforced in all gameplay paths. No automatic launch/random draw or host cancellation yet; one prepared visit per room. No production writes.
- cb1d11b8cf14f1262b9425ee80ad186690f07bbc: fix Captain numeric assertions via as_f64, project legacy roulette activity shape, can_pick respects pause, add actual HTTP/PG fixture testing intro, authorization, changed choice, stale card/generation, pause, two concurrent final votes, privacy, six-second early result, timeout with nonvoter, skip receipts, no score changes and disabled projector. Latest QA 49998092665 jobs [{"id":154117631009,"name":"disposable-http","status":"in_progress","conclusion":null},{"id":154117631657,"name":"contract","status":"completed","conclusion":"success"}].
Latest HTTP/PG result not confirmed at checkpoint.
- Read latest Noise legacy contract 20261210_noise_results_reliability.sql. No new Noise implementation. No HTML/CSS/JS/assets changed. Existing arcade dispatch now adds a failed roulette lookup for non-roulette modes after earlier lookups; consolidate and measure before release. No screenshot/device checks, no new independent performance benchmark, no 100-client load. Draft PR #276 remains unmerged.

## Resume here
1. Verify final head CI, particularly roulette_picks_private_early_and_timeout_settlement and Captain timeout/personal stats. Fix exact failures, do not repeat verified rollback/intercept or earlier migration. Check roulette fixture schema and timeout worker. Test Captain actual bonus effect in next round and no-target/tie.
2. Complete roulette automatic timeline launch (legacy clamp 1..120 seconds, 10s rules, unbiased random distinct 1..7 blocked slots, frozen eligible roster); enforce skip receipt across ordinary question roster/answer, all minigame admissions, bonus voters and reconnect projection for exactly next playable card; cancellation/manual Next and result stats; then remove intentional park. Add end-to-end PG/HTTP tests including rollback, skipped players excluded from early completion, timeout and subsequent return. Keep explicit kind and compatible wire alias.
3. Noise: preserve latest claim/submit contract, hall and phones mode, one source instance, frozen roster, 5 samples per second, observed >=90%, identical replay only, 5s submit grace, >=80% team coverage, numeric mean quiet*20/seconds, no client trust beyond legacy contract; durable server timing and rating, actual tests. Unify arcade dispatch, complete remaining mini-games/statistics, import/lobby/media, multi-card identity, client/WebSocket. Sustained 100-client staging, visual/physical-device parity, Rust hosting and actual production publication remain open.

---

# Current checkpoint: Captain Duel early completion, settlement and bonus authority verified

Resumed actual PR #276 head 2e325e14ea14f4cebd943841c78113b078a8ed79. Personal context search for Dot's later checkpoint returned older reports only; GitHub head is the authoritative continuation. QA 49995684136 contract succeeded; HTTP 20 passed / 1 failed. Job 154109751508 confirmed previous Captain automatic launch test passed; remaining failure was fixture foreign key rewind_rooms_room_fkey (missing clock_rooms parent), before flip assertions.

## Verified
- 8eb42e8ad95c4e52b4ee4a7e547d15e6f5baa643: fix fixture parent clock_rooms; automatic Captain intro/launch, private read/reconnect, individual flip/mismatch/duplicate/authorization/generation tested. Freeze complete eligible team roster and configured rating points (0..200, legacy missing setting=0), gap/minimum/vote duration at launch. Reuse captain_score/rank_teams/bonus_eligible and legacy 20261205_adaptive_team_tap.sql: winner-only rating increments, captain_win 15 credits, participant 5. Persist rank/winner/awards and wallet/score in one transaction; one awarded marker prevents duplicate settlement. Shared bonus runs/members/Resolve/Apply include Captain, whole frozen winning team may vote, nonwinner cannot. Host Next after settlement closes pending vote; before completion or deadline remains guarded. Last captain completion updates room deadline under room lock; existing clock notification causes early settlement, without new polling. First completion leaves deadline untouched. Projection exposes settled rank/awards/winner and role-filtered bonus. Test uses actual HTTP flips and clock wake, synthetic fixed 1s/3s completion timestamps for deterministic ranking, verifies scores [15,0], credits [20,5], authorized whole-team ballot and host Next to finale. Push QA 49996337758 both jobs succeeded. Job 154111801364 confirms 21 HTTP/PG passed, zero failed/ignored, 1 standalone clock passed; both Captain tests passed. Timer repeat in same job old p50=1687 us p95=1844 us; optimized p50=932 us p95=1126 us (isolated 100-member query only). This is the latest fully verified commit.

## Implemented, verification pending
- 7cb9407b0fc1ebfab9901f4f48eda7b7d18eb244: extend already verified Captain timeline test with forced wallet check failure during settlement; assert award marker, team rating and award receipts rollback, restart worker and finish normally. Extend existing Blitz Resource Intercept test with target balance 50, forced second score update failure, verify both balances and unapplied receipt survive rollback, retry expects 45/12 (5 transferred). Existing fixtures deliberately synthetic; no production DB. Push QA 49996705911 in progress at inspection.
- Skills read: Rust migration/checkpoint/testing, UI/UX visual regression/multiplayer screens, Software Engineering auth/CI/incremental/transactions/state machines. Diff only rust-core files; no HTML/CSS/JS/assets or live schema changed. No actual new screen captures, physical-device validation or 100-client load. Draft PR #276 remains unmerged.

## Resume here
1. Verify final head CI including new forced rollback/restart and nonzero Blitz Resource Intercept. Fix exact failures; do not repeat verified Captain flip/read/launch/early settlement/bonus authority. Add timeout with incomplete Captain boards, manual Next while playing parity if needed, full actual bonus effect on next ordinary card, no-target/tie and per-player result/achievement projections. Existing Captain active rank projection still uses pairs*10 until awarded; make completion-speed score consistent, and handle frozen eligibility/empty teams. Keep one visit per room until generation-aware protocol.
2. Port remaining durable mini-games Noise/Tug and Roulette next, then remaining legacy modes. Review actual rules and RPC shapes, reuse timer/score/bonus authority and preserve UI. Finish Blitz personal stats, Secret Code host Next/pause/Finish, autonomous fog eligibility rearm, unify arcade dispatch and benchmark. Production import/lobby/media, multi-card identity, client and authenticated WebSocket, sustained 100-client staging test, visual and physical device parity, Rust hosting and production release remain open. Do not merge incomplete test-stand implementation into live game.

---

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
