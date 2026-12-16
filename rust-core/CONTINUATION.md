# Rust checkpoint: Checked host Next and saved geography decks on the disposable stand

Draft PR #276, branch rust/migration-core-20261216. Previous checkpoint: 924319a.

## Done in this slice

- The loopback stand implements the supported host subset of `qwiz_party_state` and `qwiz_party_control_checked`. A verified current session must belong to both an authorized administrator and the room owner. `Next` locks the current revision; an identical concurrent control is rejected. Player answers do not change the host revision. Within geography it skips one question for all unfinished runs, without adding or subtracting points; Next while paused clears the pause. Once there are no remaining geography questions, Next can open the results and advance the saved timeline. Other controls and non-migrated phases still require the legacy route.
- Bound navigation uses the stored room-build snapshot rather than editable runtime timeline data. A queued intro must agree with that snapshot. Both manual and scheduled starts can restore the exact saved per-player tasks from trusted, private PostgreSQL rows. A missing or malformed deck prevents activation; successful restore copies all missing decks in one batch and commits clocks, phase, and projector together. No regenerated tasks, no implicit import of live progress or scoring.
- Read-only catalog verification, not game data: the current `qwiz_party_control` body hash was `872f2f1d9eed55fa78efb17bc8e34ba7`, the checked wrapper `4659358a7eaf48e9b2b6f288a7d78b89`, and the revision function `b7f0e7e474e9aedf52c9b6bd83cb4e8b`. The deployed geography skip block matches the pinned migration after newline normalization. The production room-build and run schemas were checked; the stand uses synthetic copies, not real rooms or users.
- Actual loopback HTTP/PostgreSQL exercises owner and admin separation, bad snapshots and incomplete decks, exact restore, unchanged player-era host revision, competing controls, pause clearing, no scoring on skip, and publishing results and finale. Worker recovery is checked when the archive changes and after database restart. Browser files, design and request cadence remain unchanged. No production deployment.

## Resume here without repeating this slice

1. Build and test the isolated browser transport adapter for a complete staged room. Route only opted-in geography requests to Rust; forward legacy requests unchanged, attach the visit tag and stable request ID to the same existing calls, and reconcile the existing realtime flow without a new poll or channel. Cover teacher/participant/projector together, reconnect, timeout, and obsolete replies. Browser design remains fixed.
2. Replace manual extraction/import of the trusted saved snapshot fixture with a controlled staging importer based on authorized room/UUID/Auth mappings. Maintain legacy fallback for ordinary rounds and unsupported host actions. Measure the full staged route with the same requests at 6, 40 and the supported upper limit; no live performance claim from unit/isolated integration runs.
3. Require verified rollback and a zero-active-game release gate before considering cutover. No live deployment from this draft.
