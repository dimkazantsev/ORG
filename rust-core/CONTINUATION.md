# Rust checkpoint: Mixed passive cards and checked early Finish

Draft PR #276, branch rust/migration-core-20261216. Resumed verified checkpoint 535763e, previous CI 49921526266. Implementation head 2da4c9f, architecture decision f243e14.

## Done
- Shared Rust timer and checked host transition authority now handle explicit break, intro, team_stats and player_stats between ordinary rounds. Durable active-card cursor and fresh room generation per card. Break 12 seconds; intro and statistics cards 9 seconds per live tick defaults. Reuse cached metrics; preserve projector aggregate-only privacy and existing browser RPC shape. Tested ordinary -> round_stats -> break -> team_stats -> countdown -> ordinary.
- Checked Finish for explicitly admitted ordinary/passive timelines uses the room lock and host revision. Closes open ordinary run, caches final statistics, clears pause and active card, preserves existing scores, rejects concurrent/stale or unauthorized commands. No additional awards are created by Finish. Tested early Finish while paused with one unanswered participant, correct final scores and accuracy, and rejection of a delayed answer. Other phases are implemented but not separately covered by the new scenario.
- Hardened missing successor and inconsistent saved history; missing next card must not replay a previous break. Mixed timeline ADR recorded in rust-core/MIXED_TIMELINE_ADR.md. Unsupported minigames and bonus/penalty cards are NOT yet integrated and must not be skipped.
- CI 49924539406 on b926f97 passed both jobs: 52 native tests, 12 JS tests, 14 HTTP/PostgreSQL tests and one standalone clock test. WASM 26895 bytes. Existing synthetic geography 4 workers/80 queue slots: 6/6,40/40,80/80 accepted, p95 7.7/40.3/73.3 ms. Narrow queue overloaded (18 and 64 busy at 40 and 80); existing mixed read p95 17.2 ms. No speedup demonstrated for the new transitions. No new ordinary finale browser visual comparison. Hardening rerun 49925133254 on 2da4c9f passed both jobs, including the missing-successor regression.
- All edits confined to rust-core and disposable fixture. No production schema, UI, CSS, live routing or paid services changed.

## Resume here
1. Verify latest branch and CI 49925133254; fix only any remaining failure. Do not redo ordinary round stats, Back, passive cards or checked Finish.
2. Implement actual Secret Code mixed-card lifecycle next, with authenticated existing qwiz_secret_code_state, qwiz_secret_code_submit and qwiz_party_arcade_read contracts. Use native secret_score and rank_teams, private prepared code, frozen eligible roster, durable (room,card,player) answer and (room,card,team,code) award receipts, wallet credit cap and exactly-once settlement. Integrate intro -> play -> settle -> stats -> next card under same room lock; bonus vote/effect must not be silently skipped. Keep unsupported cases fail-closed. Test ordinary -> actual minigame -> bonus -> ordinary over real PostgreSQL, including stale requests, interrupted/replayed settlement and authorization.
3. Remaining minigames/bonus/penalties, full schema import, lobby/media, client logic, private WebSocket, real browser parity, sustained 100-player load, production host and rollback. Publish only a verified complete release; static Pages cannot run persistent native Rust.

No publication.
