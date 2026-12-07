# Roulette core — staging only

Pure rules for the new virtual elimination mini-game. Run `node --test next/roulette-rules.test.mjs`.

Not connected to the public game or production database. The authoritative server must persist one randomly generated round under a room/card lock, use a cryptographically secure random source, validate authenticated player and phase on every submission, and publish only the red/green position results after the selection deadline. Never serialize private positions during intro or voting. The next playable round ID must come from the compiled timeline, not a question index. This module is a reference for the SQL integration and regression suite; it must not be used to resolve live multiplayer rounds on the client.

Remaining: verify production schema, implement and test RPCs, enforce skip on every server-side game action, wire mobile/projector and editor, run browser/load tests, deploy. Production is unchanged.