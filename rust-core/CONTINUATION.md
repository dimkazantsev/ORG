# Rust checkpoint: Ordinary-round server timer and prepared next question

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: e2f0f5c.

## Done in this slice

- The disposable ordinary-question clock worker listens to committed PostgreSQL notifications. It schedules one monotonic timer per explicitly opted-in room, recovers outstanding deadlines on reconnect, and makes no periodic database reads while idle. It validates the exact generation, index, phase and deadline under a nonblocking lock and uses the PostgreSQL clock before changing state.
- An expired basic question enters results and records the event in the same transaction. Result duration uses the existing default and clamp (8s, 5–30s). On result expiry only an explicitly prepared same-round successor can start, with its own generation and standard duration (30s, 10–120s). Old answers and scores remain intact. No automatic jump across a card or round boundary; if the next edge isn't ready, the worker waits for a commit notification. Media gates, flag study/assembly and active timed player effects requiring next-question parity remain out of scope.
- Run the standalone disposable worker after installing the fixture with `cargo run --locked --features pg-stand --manifest-path rust-core/Cargo.toml --example ordinary_phase_worker`. It rejects non-loopback/non-stand connections. This is not the production timer and is not invoked by the browser. No changes to shipped JS, CSS, WASM or the live game; no new client requests.
- Disposable PostgreSQL tests cover no writes before opt-in, lock contention and retry, pausing before expiry is applied, competing timers, recovery of an expired result, a missing successor arriving by notification, exact duration limits, and preservation of scores/answer history. Loopback HTTP checks verify player/host/projector views across real committed timer transitions and no early answer disclosure.

## Resume here without repeating this slice

1. Add authenticated, checked host controls for ordinary rooms (reveal/next, then pause/resume/back), using the same transition authority and expected revision. Extend to countdowns, end-of-round statistics/card transitions, and full feedback/ranking parity. Compare full live wire behavior; the current read adapter remains deliberately limited and never starts a legacy mutating tick.
2. Preserve private Realtime and safe legacy fallback in staging; test real full-room rollout, reconnect, rollback and sustained play. The main Supabase project remains untouched.
3. Migrate the remaining lobby, voting/effects and other game modes. Release the entire game only after matching visual and request behavior, supported load, rollback proof and zero unfinished rooms.
