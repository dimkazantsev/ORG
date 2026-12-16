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
