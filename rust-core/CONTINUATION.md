# Rust migration checkpoint: Geography rules

Branch: rust/migration-core-20261216 (draft PR #276). Previous checkpoint: 20c95fb.

## Done in this slice

- Native geography task planning for all eight existing modes, with deterministic region/distractor choice and the existing no-repeat priorities. The planner indexes prior usage once, and keeps only the top three distractors instead of sorting all candidates.
- Private, one-time answer tokens for textual choices and uniform option order using OS entropy. Locate map choices retain their region IDs. The public projection omits answer keys and hides mode-specific fields as before.
- Native read/answer step: expiry, stale reply in the same expired request, pause, ten-point answers, feedback, and the early-finish hint. No writes or reads from the actual runtime. Do not treat roster eligibility, role authorization, storage idempotency or production state as ported by these pure functions.
- Differential regression: 24 generated task rows and 180 response rows against the actual repository qwiz_geo_play definition on in-memory PostgreSQL. The harness uses synthetic data and stubs surrounding authorization/eligibility/tick services, pinning the server clock. It is not a production-schema or concurrency test.

## Resume here, without repeating the completed ports

1. Design and build a trusted geography storage decoder/adapter: rehydrate existing tasks and opaque tokens without drawing again, scope player and team via the authenticated session, verify the configured modes/roster/round caps, and preserve open/paused/index/last-answer response fields. Mirror deployed PostgreSQL function definitions and keep invalid legacy inputs on the existing path until parity is proven.
2. Run first on an isolated transactional PostgreSQL-backed Rust endpoint. Preserve locking, updates to the run and team score, retry/idempotency, early completion and no extra queries or subscriptions. Test no double scoring with retries and concurrent submissions, timeout boundaries, pause/reconnect, early completion, and persistence across a restart. Validate private answer keys never leak to player/projector packets.
3. Then integrate the other already-ported native modules via the same server adapter. Preserve exact HTML/CSS and compare throughput/latency against the same load before deployment. No paid or production cutover until hosting, rollback and the zero-active-room release gate are satisfied.

The browser WASM is not linked to the private geography module. Branch publication is not an activation or deployment to the working game.
