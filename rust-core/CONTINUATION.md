# Rust checkpoint: Checked ordinary host controls

Draft PR #276, branch rust/migration-core-20261216. Resumed the actual Dot checkpoint 56080f2 (not the older e2f0f5c).

## Done
- Native disposable host controls for reveal, next (question to result, prepared same-round result to question), pause and resume. Both manual and clock transitions use ordinary_clock::Transitions under the room lock. A different round index or missing prepared successor fails closed.
- Existing checked host RPC shape retained. Ordinary host snapshots issue a revision only for opted-in rooms and authorized owner/admin sessions. Revision includes phase, index, generation, deadline, pause state and monotonic host epoch. Player/projector cannot receive it. A stale or unauthorized command cannot write. Concurrent moderator commands share the revision gate. Geography retains the existing next route.
- Pause remaining time is rounded down to milliseconds, resume has a 1 ms minimum. Next can clear pause; reveal requires resumption. No browser calls added and no production UI/DB changes.
- Added real TCP/PG regression ordinary_host_commands_share_timer_authority_and_reject_stale_revisions. First run 49916157616 passed the new test and 8 other HTTP tests; two older import tests failed because Docker port forwarding violated the intentional loopback-only importer guard. Fixed test environment without weakening the guard: host-network PostgreSQL listening only on 127.0.0.1:55432. Browser install on ubuntu-latest failed (26.04 unsupported by pinned Playwright 1.56.1); pinned 24.04 in code/workflow commit 84470dd. Native/WASM/JS regression job passed.
- Both final CI jobs passed on 84470dd, run 49916833817. Inspect the linked logs for full results.

## Resume here
1. Inspect GitHub Actions run 49916833817 and the latest branch/this checkpoint first. If any failure, fix only the remaining failure, do not reimplement the host controls. Then implement checked Back for same-round ordinary rooms, with durable score/answer reversal, generation rotation and countdown. Respect milestone/wallet rollback constraints from live qwiz_party_control; reject unsupported cases rather than silently diverge. Add real PostgreSQL tests for Back and stale/duplicate submissions.
2. Extend shared transitions to countdown, round_stats and card boundaries, finish and full role-safe wire/ranking parity. Preserve current visual assets and client RPC count.
3. Finish remaining room lifecycle, bonus/minigame integrations, private Realtime and safe fallback. Run full parity and sustained 6/15/30/40/60/80/100 player load with recovery and rollback, then publish only a fully verified release. Need production runtime hosting and live-schema staging; current loopback stand is not a production deployment.

No publication or production schema changes. No paid services added.
