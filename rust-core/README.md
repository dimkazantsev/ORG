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
