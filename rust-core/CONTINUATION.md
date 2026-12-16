# Rust migration checkpoint: Geography transactional PostgreSQL stand

Branch: rust/migration-core-20261216 (draft PR #276). Previous checkpoint: 65a722d.

## Done in this slice

- Opt-in native `pg-stand` adapter binds an expiring test session to an eligible room member and derives player/team from PostgreSQL. No live JWT, environment or Supabase credentials are used.
- Under READ COMMITTED the adapter locks the authorized run, then reads any prior receipt with a fresh snapshot. Each submitted command carries its expected question index and a scoped request ID. A repeated command returns its durable receipt; conflicting reuse and a stale index are denied. The run update, team points and receipt are committed atomically. Failure rolls back all three.
- Real PostgreSQL 17.9, loopback only: covered invalid and expired credentials, cross-room and wrong-card attempts, replay via a new connection, concurrent duplicate commands, conflicting request IDs, simultaneous distinct IDs for the same question, missed deadlines, pause, malformed decks and transaction rollback on team score overflow. Batches of 6 and 40 on the same team preserved each correct award and total score.
- This is a Rust library adapter and isolated schema, not a hosted HTTP route or production Supabase replacement. No source under `next/`, no Pages assets, no production database and no game request flow were modified.

## Resume here, without redoing the stand

1. Build a bounded, authenticated server endpoint on a separate staging database. Map verified Supabase user/device identity and deployed eligibility/role rules to the stand contract; inventory the live geography RPC read-only. Provide a legacy bridge: the current `qwiz_geo_play` accepts only an answer and cannot guarantee idempotency for repeated map IDs without a question generation or index and a request ID. Evaluate carrying these in the existing request (not new polls or RPCs) and keep unsupported old clients on the legacy path.
2. Adapt locking/storage and receipt retention to the real schema, including existing auth, room transitions, read-only paths, rollback, reconnect and role-specific projections. Prove wire parity and exact request budgets behind a staging flag. Benchmark sustained concurrency across teams and compare p95 with the existing implementation on identical workloads; the same-team score row serializes updates on the current stand.
3. Integrate other already-ported native modules through the server API. No production cutover until hosted service, recovery and zero-active-room release conditions are independently verified.

Local stand is opt-in, expects a disposable PostgreSQL instance on 127.0.0.1 and exact database name qwiz_geo_stand. Its integration test creates that database if necessary and truncates only its explicitly disposable fixture schema between runs. Never target production.
