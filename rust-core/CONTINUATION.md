# Rust checkpoint: Browser transport rehearsal for geography

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: c141561.

## Done in this slice

- The opt-in module in `rust-core/browser` speaks the existing geographic RPC request bodies, carries visit tags and an idempotency key on the same answer request, and passes unrelated calls to the previous client unchanged. It has no timer, retry loop, extra query or subscription. The Rust API issues the new visit context on a normal answer response so the browser need not read it separately. Historical replays do not advertise an old context.
- A loopback Chromium and WebKit rehearsal exercised two isolated participant pages using the original `QwizGeo` renderer, the original Next handler in a thin host harness, and the original geography projector scene. The host opened saved tasks and finished the scenario after results. The database accepted four answers once (four receipts, 40 points), including deliberately losing one response and reconnecting a browser offline/online. Each run observed four player reads, four player writes, and zero geography RPCs from the static projector scene. The existing phase hint was simulated, not connected to Supabase Realtime.
- Three JavaScript contract tests cover old transport passthrough, rejection of obsolete responses, no implicit replay on transport loss, and context piggybacking. Release browser files, CSS and WASM are unchanged. The harness is not the complete public site, does not use live users, and adds no production traffic.

## Run

Use the private disposable PostgreSQL fixture initialized by `geography_pg_stand`, Node.js and an available Playwright installation (`QWIZ_PLAYWRIGHT_MODULE` may point to that module). Run the ignored `browser_roles_use_live_rust_stand_without_new_gameplay_calls` integration test with feature `http-stand`; set `QWIZ_BROWSER_ENGINE=webkit` to use WebKit instead of Chromium. `node --test rust-core/browser/geo-transport.test.mjs` runs isolated transport checks. Do not point the test at an external database or endpoint.

## Resume here without repeating this slice

1. Build a controlled staging importer for the authorized room-build, player/deck, pause and UUID/Auth mappings; validate on synthetic schema-compatible snapshots before using any private room data. Wire the staged adapter into the actual room shells and exercise existing realtime delivery/reconnect end to end with the legacy fallback still enabled. Keep UI files and gameplay request cadence fixed.
2. Compare end-to-end latency, error/recovery rate and network counts on identical staged inputs at 6, 40 and the supported upper limit. Investigate bottlenecks based on measured results. Browser verification here is a two-player isolated rehearsal, not a scalability or physical-device result.
3. Retain rollback and a zero-active-game release gate. No live deployment from this draft.
