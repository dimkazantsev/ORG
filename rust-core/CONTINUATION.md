# Rust checkpoint: Checked same-round Back and atomic score reversal

Draft PR #276, branch rust/migration-core-20261216. Resumed the verified checkpoint d285a53; implementation head 6839eb0. Previous CI 49916833817 passed.

## Done
- Added checked host action back in the existing RPC shape. The room row and host revision serialize concurrent controls and answers. Only explicitly admitted disposable basic-round snapshots, with matching immutable current/previous questions, explicit same-round index and no external effects or active player penalties, can rewind. Unsupported conditions fail closed.
- Back deletes ordinary answers at and after the target question, subtracts corresponding team points with the original floor at zero, revokes knowledge_3/7/12 achievements whose thresholds are no longer met, and returns the remaining credits to the prior balance by deducting the revoked award. An insufficient wallet aborts the entire transaction, including answers, scores and other wallet updates. Unrelated achievement rows and phase audit events remain.
- Back installs a new question generation and a five-second countdown, clears pause, masks question content in countdown and uses the existing notification-driven timer or host Next to start the question. Saved catalog successors also receive a fresh generation, so delayed answers from either abandoned visit cannot be accepted. Legacy prepared successor edges for other stand rooms are preserved.
- Added range index on synthetic answers(room,question_index), batched score/achievement SQL and real TCP/PG regression ordinary_back_atomically_reverses_scores_and_rotates_generation. No additional browser RPC, no shipped UI/CSS changes, no production SQL or data changes. Wallet creation/accrual, unsupported effects and full production snapshot import remain outside this slice.
- CI run 49918437968 on 6839eb0 passed both jobs: 52 native tests, 12 JS tests, WASM parity, 12 HTTP/PostgreSQL tests and one standalone clock test. New Back regression passed, including spent-credit rollback, concurrent host commands, cross-round rejection, countdown privacy, stale/duplicate submissions and next-question replay. On the existing synthetic geography stand (4 workers, 80 queue slots): 6/40/80 accepted of 6/40/80, p95 8.8/32.2/47.0 ms; 40 mixed reads of 80-seat ordinary room p95 19.4 ms. These are local stand metrics, not live performance or a Back benchmark. Narrow 8-slot queue still returned busy responses at 40/80.
- The compiled browser WASM remains 26895 bytes. No publication.

## Resume here
1. Check the latest branch and this checkpoint first. Do not redo Back or ordinary countdown. Next implement end-of-round statistics/card-boundary transition for opted-in ordinary snapshots (including final card, round_stats duration 5–10 seconds, rank/visibility parity, host and timer sharing the same authority). Inspect current live wire and SQL, write real PostgreSQL regression for crossing card boundaries without score duplication, and preserve design/requests.
2. Complete remaining lobby, bonus/minigame integration (including real wallet accrual, effects and full snapshot import), full role-safe ranking and ordinary/media paths, client logic and private WebSocket/Realtime.
3. Provision production-compatible Rust runtime and staging on full schema; test rollback/reconnect and sustained 6/15/30/40/60/80/100-player load with no failed answers, visual parity and request budgets. Publish only after these gates pass. GitHub Pages alone cannot host the native server.

No paid service or production change.
