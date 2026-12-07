# Русская рулетка — QWIZ-PARTY

Compatibility: the persisted internal mode remains `blitz`. New room/card runs use private roulette tables rather than the old consensus mechanics. Completed historical consensus data is not rewritten.

- Authoritative migration: `next/migrations/20261207_roulette_authoritative.sql`.
- Rollback-only server fixture: `next/migrations/qa_roulette_rollback.sql`. Uses 40 distinct authenticated test identities in an ephemeral room and rolls everything back.
- Runtime UI: arcade.js, arcade.css, app.js, presenter.js, workspace.js and card-sandbox.js.
- 10-second rules, configured choice time, 6-second results, no old consensus ranking or bonus awards. The next playable timeline card is skipped, not every subsequent question or a non-playable break. No selection means no penalty; a moderator who skips an unfinished roulette cancels it without penalty.
- Digital sound is played on the audience screen once per reveal, subject to the existing volume/mute and browser autoplay policy.
- Run `node --test next/roulette-rules.test.mjs` for isolated logic and the roulette Playwright suite for mocked browser interaction.
