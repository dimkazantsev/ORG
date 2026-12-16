# Rust migration checkpoint: Geography HTTP/auth stand

Branch: rust/migration-core-20261216 (draft PR #276). Previous checkpoint: b96dd1d.

## Done in this slice

- Opt-in native feature `http-stand`: Rust loopback POST endpoint for the existing isolated PostgreSQL transaction adapter. It retains prepared statements on a small bounded worker pool and refuses an external DB address. No production router, live user data, UI or game traffic was used.
- Verifies Supabase-compatible ES256 claims and signatures with a startup-pinned public JWKS. Pins algorithm, key ID, issuer, authenticated audience/role, subject, session ID and time; unknown or invalid tokens fail closed. Resolves only explicitly configured synthetic subject/session bindings before the PostgreSQL membership/transaction check. No HTTP call is needed to verify a signature on this path.
- One answer POST includes expected question index and request ID. Success preserves the stand adapter snapshot shape; replay status is a response header. Missing version fields, stale questions, key conflicts, ineligible scope and unsupported decks are refused before any inappropriate write. Existing browser/API contract is not changed.
- Native integration used local PostgreSQL 17.9, generated test ES256 keys and HTTP sockets. No production Supabase token or JWKS was used. Local replay timings are not new-answer load or production latency.

## Resume here, without redoing prior modules

1. Read deployed `qwiz_geo_play`, assignment/secondary-device authorization and account/role rules read-only. On a separate staging database, implement real verified Supabase JWT issuer/JWKS refresh/rotation and map `sub` and `session_id` to the existing authorized player/device instead of the synthetic bridge. Validate actual project signing algorithm first; do not guess or use service-role tokens from clients. Keep existing clients on SQL until wire compatibility is demonstrated. ES256 only is implemented in this stand.
2. Introduce expected question generation/index and a retry ID through the same existing answer request, not a new call. Stage a real-schema transaction, replay/authority checks and run labelled parity for `qwiz_geo_play` fields, room transition, device fallback, pause/timers and projections. Compare sustained load across teams and p95 against the same SQL workload. No additional browser polling/RPCs or subscriptions.
3. Integrate other existing Rust modules under the same verified authority and staging transport. Any production switch requires hosting and rollback confirmation, equivalent auth/role behavior and the zero-active-room release gate.

The local stand is an experiment, never a public deployment. It intentionally does not do production key rotation or live session revocation.
