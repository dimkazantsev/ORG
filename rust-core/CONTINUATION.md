# Rust checkpoint: Ordinary-round snapshots, score visibility and lost-reply recovery

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: cdd30aa.

## Done in this slice

- The isolated Rust HTTP server implements a guarded question/result subset of the existing `qwiz_party_state_read(p_code)` and `qwiz_party_projection_read(p_code)` contracts. Explicitly tagged stand rooms have player/device snapshots, host-only roster, and a public aggregate display when enabled. Player `has_answer` and answer counts are scoped to the current question generation. Ordinary read is one read-only SQL statement using one MVCC snapshot, with no write lock, timer or separate score request.
- Only approved question and option fields are serialized. No answer key or report of correctness reaches the projector before reveal, and normal results contain a display answer, not the stored solution. Public projector state excludes player identity, individual marks and acknowledgments. Counts and team points are read from the same snapshot. This is a limited stand protocol subset, not production parity for speed ranking, player rankings, video, flag-memory, hotspot or the full room lifecycle.
- A real loopback TCP test loses the response body after the server commits an ordinary answer. The same existing snapshot shows it as accepted on both the primary device and linked device, but not for a different player; neither request re-awards points. It also checks answer masking, disabled projector, host/admin separation, reading while a room write lock is held, and a reopened question's generation. An isolated 80-seat synthetic room served 40 concurrent mixed player/projector HTTP reads without errors or writes, p95 37.9 ms in the dedicated loopback run and 115.7 ms when other integration tests ran concurrently. This is not production latency or sustained gameplay.
- Read-only catalog anchors: `qwiz_party_state_read` 3555832fff2502c29b6ddbda98d9342d; underlying player state 1565543025b4e23677fe630ce950c003; `qwiz_party_projection_read` f123de292815085a901516bbaa2347d2; projector display-only d74867261c4760941020cd6811c45789. No live data or shipped UI/JS/WASM changed. No new client requests. No publication.

## Resume here without repeating this slice

1. Connect ordinary standby timing and host reveal/next so a timed-out question and result progress without changing browser cadence. The current stand snapshots intentionally do not run the SQL tick; unsupported states return the legacy-route signal on the isolated router. Keep ownership pinned for in-flight games. Implement official answer feedback and full scoreboard/metrics parity (including timing and privacy), and compare the existing wire contract end to end.
2. Preserve existing private Realtime and SQL fallback at staging, test a real private full-room rollout, reconnect and revert, and measure the ordinary path at the supported concurrency. The main Supabase project remains untouched.
3. Migrate the remaining lobby/modes/voting/penalties and production transport. Release the entire game only after matching visual and request behavior, sustained load, rollback proof and zero unfinished rooms.
