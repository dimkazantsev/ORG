# ADR: one room lock, explicit mixed-card cursor

Status: implemented on the disposable PostgreSQL stand, not a production migration.

Context: the verified ordinary transition authority previously assumed that the successor of an ordinary card was either another ordinary round or the finale. The deployed qwiz_advance_room and qwiz_tick_pre_noise distinguish passive cards, round results, minigame introductions and settled games. Host controls and timer callbacks must not independently decide the active card.

Decision: keep the existing room lock and generation/revision, add an explicit persisted active-card cursor for break, intro, team_stats and player_stats, and let the shared Rust transition authority advance it. Use 12 seconds for break and 9 seconds for the other passive cards (live tick defaults). Rotate the room generation on entry. Reuse cached round metrics and the existing role-filtered snapshot rather than adding a browser request. Checked Finish closes the actual running ordinary run, stores final metrics, removes the active passive card and clears pause within the same transaction; never calculate new awards when ending the game. Require explicit admitted timeline and saved question history. Missing successor is a conflict, not an implicit jump or replay.

Alternatives rejected: separate browser-controlled timer (duplicates requests and permits divergent state), a generic "skip unknown card" fallback (loses game/bonus effects), a second parallel room authority (creates race conditions).

Next extension: use the same room lock and explicit card cursor for an admitted Secret Code card. Persist private prepared code, frozen eligible roster, unique per-player answers and durable settlement. Use existing native secret_score, secret_team_score, rank_teams and bonus_eligible. Implement authenticated existing secret RPC contracts, unique (room,card,team,code) award receipt plus wallet mutation in one transaction; do not let the clock move past an unsettled bonus. Introductions, answer window, settlement, optional vote and effects need separate tested transitions. Keep unknown/unported active cases rejected; no new production RPCs, schema or client routing until full parity.

Revisit: production schema import and full mixed timeline tests, transaction rollback/recovery, role-safe browser parity and sustained load must pass before replacing legacy routing. Current stand timing measurements are not a measured speedup for the new card transitions.
