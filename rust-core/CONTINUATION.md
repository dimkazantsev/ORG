# Rust checkpoint: Geography session authority and key rotation

Branch: rust/migration-core-20261216 (draft PR #276). Previous checkpoint: fcaa8bd.

## Done in this slice

- Native loopback HTTP now reads issuer-bound ES256 key snapshots off the answer path. Valid snapshots replace the whole set; wrong issuer, malformed data, and stale or future snapshots never extend validity. The example checks its local file every five seconds and expires a snapshot after fifteen minutes. It never fetches public keys over the network. This limit does not measure upstream freshness.
- HTTP no longer uses the synthetic JWT-to-opaque-token map. Disposable PostgreSQL checks the verified subject/session, explicit room-scoped owner or secondary-login grant, and eligible player in the answer transaction. Session and grant are locked; session/token expiry is checked again after the run lock. Same number of SQL statements as before: three for new answers or two for retries, excluding transaction control. No added browser requests.
- Verified public RPC definitions via catalog metadata only: qwiz_geo_play(p_room uuid, p_answer text), fingerprint a2a0a1b6262358b3eda3d0ecb15631e4; qwiz_geo_projection, fingerprint 61f727fba3edee455a20ed0027642039. The player RPC accepts the primary account or explicit (room_id, player_id, user_id) device grant, checks team and stage eligibility; auth.sessions includes id, user_id and not_after. No live sessions or player rows read, no production changes.
- Tests use generated keys and disposable PostgreSQL; not evidence of hosted speed, wire parity or full production session policy.

## Resume here without redoing prior slices

1. Use the pinned SQL RPC and projection as oracles on a separate schema-shaped test stand. Compare output, failures, room generation, pause, timeout, reveals, team points, and primary/secondary grants. Keep legacy clients on SQL; add generation and retry ID within the existing answer request, never an extra request.
2. Verify real-schema UUID mapping and Auth timebox/inactivity/logout semantics on staging. Add a trusted HTTPS refresh process with issuer and upstream freshness checks before any deployment; the current example only reloads a local snapshot.
3. Measure both Rust and SQL on the same staged multi-team workload, then continue integrating remaining Rust modules. Keep design and live traffic unchanged. No live cutover before parity, safe rollback and the zero-active-room gate.
