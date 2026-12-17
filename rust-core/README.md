# КВИЗ-ПРИЗ / Rust migration

Experimental migration branch. Production remains on the existing GitHub Pages and Supabase stack. The HTML, CSS, assets, routes, database and security model are unchanged by this branch. No production deployment is authorized by a green Rust unit test alone.

## First vertical slice

The existing pure noise score module (next/noise-score.js) is ported to native Rust: schedules, phases, calibrated background, personal result, team standings. The existing audio worklet accumulator is ported with a bounded no-dependency WASM ABI. An optional precompiled module is now accepted by the existing worklet and microphone adapter; the default remains the original JS path. Browser integration is deliberately not switched on in production: the browser microphone permission, AudioWorklet lifecycle, renderer, server verification and transport must remain intact.

Tests cover native contracts, numerical comparisons with the original JS, frame boundaries, reset, invalid input and actual JS worklet comparison. The synthetic Node benchmark exercises the actual worklet adapter in the same V8 realm and includes the bridge copy, and cannot establish performance on real phones or the network.

## Migration sequence and acceptance

1. Capture production baselines and inventory routes/RPC/SQL contracts. Existing performance and browser fixtures are the reference. Measure cold/warm loads and 6/15/30/40/60/80/100 participants; record p50/p95/p99, errors, payloads, CPU/RAM, network requests and reconnect. No invented speedup.
2. Port pure client game rules and data processing into Rust crates, test the same inputs against JS. Add compact WASM only where actual browser measurements improve performance. Retain existing HTML/CSS and identical DOM contracts, accessibility, media behavior, native browser APIs and minimal browser glue.
3. Port state machine and scoring/authorization into a Rust server in a separate test environment. Preserve room codes, identities, role and ACL rules, server-only answers, idempotency, timers, early advancement, concurrent votes, reconnect and archival. Keep SQL atomic transactions and constraints. Do not expose service keys in WASM. PostgreSQL SQL does not disappear by switching application language.
4. Establish backend hosting before cutover: GitHub Pages is static and cannot run a persistent native Rust WebSocket service. Existing free Supabase is retained until an equivalent zero-cost deployment and recovery path are proven. No new paid service by default.
5. Run role-by-role parity for player, studio, projector and profile; all ordinary rounds, map, flags, cinema/music, every minigame and bonuses. Pixel comparisons at existing reference sizes, including mobile. Rust code cannot change current rules without explicit approval. Preserve active rooms and keep rollback to the old version.
6. Run concurrent real database and browser tests; compare with same-workload baseline. Only publish measured improvements without a regression. Browser integration and server cutover require independent deployment verification; don't claim full migration until all routes and authoritative operations are migrated and parity holds.

## Local verification

From repository root:
```sh
rustup target add wasm32-unknown-unknown
cargo test --locked --manifest-path rust-core/Cargo.toml
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path rust-core/Cargo.toml
node rust-core/parity.mjs
```

The generated WASM artifact is experimental; not included in Pages. No extra browser requests in the current production release.

## Second slice: native round authority

The native-only module `src/round.rs` ports typed grading and question gates from the live definitions of `public.qwiz_submit_answer` and `public.qwiz_stage_everyone_done`, inspected through a read-only Supabase catalog query. The deployed function now includes expected_question_generation and expected_question_index; the Rust gate preserves that contract for typed input. The module is explicitly excluded from browser WASM.

- Choice/poll, multi, ordered/match, pre-normalized text/alternative answers, numeric and hotspot scoring. Correct answers are worth 10; polls score zero. Choice masks preserve blind-zone validation.
- Exact fixed decimal math to 18 fractional digits and checked range, with a 256-bit square for hotspot distances. Unsupported precision returns NeedsSqlNumeric, not a guessed result. Text and flag color normalization must still be supplied by a trusted SQL adapter; raw JSON and PostgreSQL locale/type/null semantics are not implemented by this slice.
- Round gates: phase, pause, question generation, cinema wait, eligibility, flag memorization, team time fog and duplicate answers. Database transaction/authorization order and error payloads are not replaced.
- Indexed progress uses counters for the ordinary no-time-fog path and consults individual deadlines only when needed. Rebuild from authoritative data after a rollback, roster change or reconnect. Do not use it as a distributed database or publish stale in-memory state.
- Tests include 16 synthetic boundary cases evaluated in actual PostgreSQL (no user data or writes), and 28,000 randomized progress comparisons with an independent scan reference across 6/15/30/40/60/80/100 players. The native benchmark measures only in-memory CPU and includes initialization; it is not a database/network or concurrent-player load test.

Remaining integration: build the trusted server-side wire decoder and exact normalization, choose the runtime host, implement transaction boundaries, authentication and durable idempotency, verify against full schema and all game types. No production RPCs, DB tables, HTML or CSS were changed by this slice.

Native benchmark:
```sh
cargo run --locked --release --manifest-path rust-core/Cargo.toml --example round_bench
```


## Third slice: native minigame and bonus rules

`src/minigame.rs` is native-only, excluded from public WASM. Its rules were extracted from read-only inspection of the deployed SQL functions for arcade duration, geography duration, Secret Code, captain memory, runner, roulette, consensus and bonus eligibility/voting/ranking.

- Secret Code exact positions and the 10/6/3/0 result thresholds; 21 seconds of preparation/showing, then the existing configured answer window.
- Captain memory: private deck, 12 tile bitmask, 640 ms mismatch delay, moves and completion.
- Runner: closed-form exact millisecond obstacle times, original 720 ms early and 420 ms late windows.
- Tap: existing token-bucket rate limit and 1–6 idempotent API batch size. Durable batch IDs and atomic writes remain adapter work.
- Roulette: server-provided private blocked slots, picks/revotes, early settlement, forced cancellation, six-second results, next-card skip. Secure random draws and dynamic roster reconciliation are not yet implemented in Rust.
- Bonus: existing strict-majority strategy, shared time window and 46% first-stage boundary, allowed effects and early completion; indexed ballot counts. Eligibility uses the current SQL thresholds and frozen-roster inputs. Actual effect application and durable votes remain adapter work.
- Legacy consensus choice/timing and rank score calculations; exact rational comparisons before display rounding. Geography duration only; geography question generation, answers, map drawing, and data integration remain.
- Oracle tests: 348 clock cases evaluated by production PostgreSQL, 21 SQL arithmetic cases, and 70,000 randomized voting transitions compared to an independent scan. These are synthetic inputs, not production player records.
- Native microbenchmarks compare the closed-form runner calculation and indexed bonus counts to scanning algorithms, including output checksum equality. They do not measure live network or database performance.

All new state machines require a trusted server adapter, durable transactional storage, authorization, concurrency tests and integration before use. Neither production database nor user interface nor the deployed Pages release is modified.

```sh
cargo run --locked --release --manifest-path rust-core/Cargo.toml --example minigame_bench
```

## Fourth slice: application of stored round effects

`src/effects.rs` ports the pure trigger planning from the repository's `20261209_distinct_sabotage_effects.sql`. It handles Headstart, Teamwork, Momentum, the three legacy deductions, Time Fog and Blind Zone activation, and Resource Intercept. It preserves clamping, exact SQL rounding, duplicate/application guards, zero-transfer updates, and rejects SQL score overflow instead of returning a partial plan.

The API consumes one already-locked boost row and same-room team snapshots. The future transactional adapter must enforce ownership and scope, apply the plan atomically, preserve source row order, and re-read scores between overlapping effects. This slice does not issue writes, decide the actual question-level penalty duration or blind pair, or replace any production RPC. All code is excluded from public WASM.

The checked-in fixture is generated by executing the original migration trigger on 261 synthetic cases using in-memory PGlite (PostgreSQL 19.0; not the production schema or database). The harness verifies score writes, both sides of transfers, recorded points, first question and application markers. The Cargo tests read the fixture without depending on Node or PGlite. For regeneration, use a separately installed `@electric-sql/pglite@0.6.3` and pass its `dist/index.js` to `tests/fixtures/generate-effects-oracle.mjs`.

```sh
cargo run --locked --release --manifest-path rust-core/Cargo.toml --example effects_bench
```

This microbenchmark measures only native planning cost. It does not establish a gameplay latency improvement. The next unfinished slice is question-level penalties and safe randomness, then geography and the authenticated transactional server adapter.

## Fifth slice: question penalties and private roulette randomness

`src/penalty.rs` ports the multi-choice revision of `qwiz_penalty_for_question`. It selects the newest applicable award, preserves the three-question rules and flag-memory deduction, and keeps exact quarter-microsecond cuts for inputs expressible in microseconds. A future SQL adapter must fall back for finer NUMERIC inputs. A per-quiz prefix index makes the applicable-question count constant-time after construction. Blind Zone still uses the original UUID/position/choice MD5 ordering (including its tie-break), selecting the best two in a single pass; it has no access to correct answers.

The native roulette draw uses OS entropy and rejection sampling plus a partial Fisher-Yates shuffle. It selects 1–7 distinct slots with uniform cardinality and uniform subsets per cardinality. Store this draw once inside the authoritative round-creation transaction and do not reveal the slots before the result. No RPC, authorization, shared storage, or client state changes are made here. Both dependencies are exact-pinned and native-only; no WASM imports or assets are added.

The fixture replays the unmodified function from `next/migrations/20261209_sabotage_multi_choice.sql` in an in-memory PGlite PostgreSQL 19.0 instance with synthetic data: 180 lookups, including overlaps, multi-choice, flags and incompatible questions. Regenerate with `node rust-core/tests/fixtures/generate-penalty-oracle.mjs <pglite-dist/index.js>` using separately installed PGlite 0.6.3. Roulette tests exhaust all accepted choice paths for every cardinality, plus bounded rejection and native entropy smoke tests.

```sh
cargo run --locked --release --manifest-path rust-core/Cargo.toml --example penalty_bench
```

This benchmark compares pure native scan-and-sort with indexed lookup; index setup is amortized across calls. It does not measure production PostgreSQL, network or browser latency. Next work: complete the geography rule port, then connect an authenticated, transactional server adapter preserving existing response shapes and request counts.

## Sixth slice: native Geography rules

See [the continuation checkpoint](CONTINUATION.md) for implemented contracts and the next unstarted step. The pure rules in `src/geography.rs` and `src/geography/state.rs` remain native-only; the running game and Supabase are unchanged.

The oracle uses the original `20261208_mini_catalog_no_repeat.sql` geography function with an injected fixed clock and synthetic surrounding services. Generate its fixture via `node rust-core/tests/fixtures/generate-geography-oracle.mjs <pglite-dist/index.js>` with a separately installed `@electric-sql/pglite@0.6.3`. Run the pure planner benchmark with `cargo run --locked --release --manifest-path rust-core/Cargo.toml --example geography_bench`. The benchmark matches exact output against an independent native scan/sort reference for Locate; it does not measure live database or website latency.

## Seventh slice: persisted geography tasks

The native-only decoder in `src/geography/restore.rs` reads trusted stored task arrays and rebuilds the player view and grading access without regenerating any choice. It rejects malformed payloads with no answer or token in the error. `tests/fixtures/postgres_geography_restore.json` records nine saved snapshots and grades from the same synthetic PostgreSQL harness. The adapter is not deployed; session scope, row locks, atomic score persistence and legacy fallback must be wired before use. See [CONTINUATION.md](CONTINUATION.md).

For a local CPU measurement, use `cargo run --locked --release --manifest-path rust-core/Cargo.toml --example geography_restore_bench`. It compares JSON decode plus one public projection to repeated projections from an already validated local deck. It says nothing about live reconnect latency or a deployed cache.

## Eighth slice: transactional geography stand

`src/geo_pg_stand.rs` is compiled only with the native `pg-stand` feature. It verifies a disposable DB marker, scopes an expiring hashed session to an eligible player, restores existing tasks, and commits run progress, team score and the scoped retry receipt together. Prepared statements are reused for requests on an attached connection. The stand has no HTTP listener, Supabase JWT verification, production table access, or automatic deployment.

To reproduce, point `QWIZ_GEO_STAND_URL` at an explicitly disposable loopback PostgreSQL instance and set the database name to `qwiz_geo_stand`; keep the credential in a local environment variable, not the repository. The integration test creates that database if missing (the test role requires CREATE DATABASE only for bootstrap), creates the fixture schema, and truncates its synthetic tables on rerun. Run from the repo root:

```sh
cargo test --locked --release --features pg-stand --manifest-path rust-core/Cargo.toml --test geography_pg_stand -- --ignored --nocapture
```

The concurrent measurements exclude connection setup and target the same team score row. They are not production performance or proof of an improvement over the deployed SQL. See [CONTINUATION.md](CONTINUATION.md) for the exact next integration point and the legacy wire gap.

For a durable receipt check, restart only that disposable PostgreSQL process after this suite, then run the same command with `--test geography_pg_reopen`. The restart check does not reseed or truncate the database.

## Ninth slice: loopback geography HTTP/auth stand

Enable the native `http-stand` feature only on the disposable environment described above. Run `cargo test --locked --features http-stand --manifest-path rust-core/Cargo.toml --test geography_http_stand -- --include-ignored --nocapture` with `QWIZ_GEO_STAND_URL` pointing to the initialized PG fixture. The integration test generates ephemeral ES256 keys; neither tokens nor private keys are committed.

To run the loopback example, initialize the synthetic auth fixture via the ignored PostgreSQL test. Provide `QWIZ_GEO_STAND_URL`, `QWIZ_STAND_JWT_ISSUER`, and `QWIZ_STAND_KEY_SNAPSHOT_FILE`. The local JSON snapshot has `issuer`, `fetched_at` (Unix seconds) and `jwks` (object with a `keys` array). A trusted operator supplies it from the intended issuer and replaces it atomically in a directory writable only by the operator. Do not advance the timestamp for an old or failed response. The example reads the file every five seconds outside the request path, keeps the last-good set only until 15 minutes from fetch, and then fails closed. A valid replacement drops omitted keys; already admitted requests may finish. The example does not fetch the network.

Start `cargo run --locked --features http-stand --manifest-path rust-core/Cargo.toml --example geography_http_server`; optional `QWIZ_STAND_HTTP_PORT` defaults to a free loopback port. POST JSON to `/stand/geography/answer` with a test bearer JWT and `room`, `card`, `expected_index`, `request_id` (32 lowercase hex characters), and `answer`. Synthetic records match session ID, account and room-scoped owner or secondary-login grant. Removed grants and missing or expired sessions deny even retries. This is not physical-device attestation. Do not expose the service publicly or use it for production. See [CONTINUATION.md](CONTINUATION.md).

## Tenth slice: native projector and live-SQL comparison

After initializing the disposable stand, run
`cargo test --locked --features pg-stand --manifest-path rust-core/Cargo.toml --test geography_sql_parity -- --ignored --nocapture`.
The test replays the identified deployed function bodies from existing migrations in a separate fixture schema, then compares against the native stand on the same loopback PostgreSQL instance. It checks normalized source-body fingerprints, not just migration dates. The test creates synthetic rooms, requires the existing stand marker, and never connects to Supabase. The Rust projector returns aggregate-only payloads from one prepared read; it is not exposed to clients. Outputs and performance limits are recorded in [CONTINUATION.md](CONTINUATION.md).

## Eleventh slice: geography answer snapshots

A new guarded stand fixture stores the remaining paused time on the synthetic room so player and projector reads agree. Run the existing PostgreSQL stand bootstrap test before starting the HTTP example. The answer endpoint now returns no-write, legacy-shaped snapshots when an authenticated room member cannot advance the current game due to pause, deadline, stage, a finished run or late join. Stale-generation and retry conflicts still block writes. Production clients remain on the existing SQL path.

## Twelfth slice: early completion

The guarded native stand records a durable room/card completion marker after the final eligible answer. Run the existing disposable PostgreSQL fixture, then the SQL parity test and restart test. Only a new final answer uses the serialized readiness check. No browser request, live route, or next-stage controller is added; see [CONTINUATION.md](CONTINUATION.md).

## Thirteenth slice: opening a forward-only successor

The disposable PostgreSQL fixture can pre-seed a next geography card and its runs. The Rust adapter attempts the handoff after the last accepted answer commits; a trusted server event can invoke the same guarded handler at the deadline. This does not start a scheduler, change the browser, or expose another endpoint. Run the native fixture and reopen test as described above.

## Explicit native RPC browser transport (disposable stand only)

The adapter in `browser/native-rpc.mjs` binds a role and room to the loopback stand. It is not a production asset. Disabled mode returns the existing client unchanged. Enabled mode rejects unsupported methods instead of falling back to another authority. It obtains the member session for each request, omits member credentials for projector reads, uses an abortable single-start builder, refuses redirects and ignores late replies after invalidation. The existing server still validates the JWT and authorization. Ordinary writes require the existing generation guard; geography writes still need their separate ETag and idempotency contract, and are deliberately excluded. No automatic retries of mutations.

Run `node --test rust-core/browser/native-rpc.test.mjs` for the transport contract. The existing disposable HTTP browser room-event test uses the same adapter for actual role-separated snapshot reads. The fixture uses same-origin loopback forwarding, not a deployed service. Full player/host workflow integration and the remaining RPC coverage are separate gates.

The disposable HTTP suite also includes `ordinary_browser_native_rpc_recovers_lost_mutations_without_replay`. It runs the actual extracted player claim/reconciliation and host checked-control functions against the native transport, real Chromium and PostgreSQL. Rendering is stubbed; it is not a full production-page or physical-device test. Two deliberately truncated successful responses test authoritative read recovery without mutation replay. The fixture uses browser-compatible UUID question generations and asserts the final durable answer count, score and phase event.

The versioned `browser/rpc-capabilities.v1.json` inventories literal and resolved dynamic RPC names in the specified application roots. Its contract detects changes to that inventory and checks native method names against the stand router; it is not runtime coverage or release readiness. The native adapter now supports a room-bound host projector ticket, and noise writes only for the latest successful eligible attempt snapshot (host hall claim/submit or player devices submit). A changed attempt/start, pause, cancellation, missing snapshot or newest failed read fences the old binding. The server still validates all identities and timing; no cross-authority replay. The actual projector popup rehearsal obtains its ticket through the adapter. Real noise UI and remaining RPC integration are separate gates.

The disposable noise browser contract runs actual extracted request/poll/consent/submit functions for both hall and devices through the native transport and Rust/PostgreSQL. It uses synthetic microphone/counts and controlled server timestamp changes, not physical audio or full-page visual acceptance. It checks lost response recovery by the existing same-attempt immutable receipt retry, start-change reset, cancellation/deadline fencing, role scope and one durable receipt per mode.

The native room transport now handles player geography reads and conditional plays using room-scoped strong ETags, fresh cryptographic idempotency keys, serialized writes, abort/stale-response fences and explicit read recovery after uncertainty. Null-answer preparation remains conditional on a valid server context; no cross-authority fallback. The existing real geography browser rehearsal now uses the same native transport for player, host and projector. The older standalone geography adapter remains only for its historical regression tests, not for authority selection.

Private ordinary verdict RPC `qwiz_my_question_result` returns only answered/correct to the authenticated room member after reveal or finish, using one prepared read with session, membership and phase checks. Current result reads require the current question generation. The native player transport requires room and integer question index. Existing ordinary browser rehearsal exercises the actual client verdict read, early/foreign/wrong-index denials and unanswered isolation. Flag assembly question rendering and grading remain separate unsupported contracts; this does not enable that question type.

## Partial lobby admission (disposable stand)

`org_next_join` and `qwiz_join_team` support an explicit `lobby_admission` opt-in for preconfirmed random teams and preprovisioned guest subjects. The room lock serializes new membership, balanced random assignment, invitation validation and the 80-seat cap. Rejoining a provisioned member or linked device returns the same IDs without changing name or team; no new membership outside the lobby. A private/public lobby projection hides the question and player details from projector and other participants. The browser adapter requires the already bound stand room and code; it never discovers a production room or replays into Supabase. Registration, account/device linking, unassigned manual/captain/election lobbies, late entries and full-page integration are unported. The two join methods remain classified partial. Direct HTTP/PostgreSQL and adapter tests exercise this bounded slice.
