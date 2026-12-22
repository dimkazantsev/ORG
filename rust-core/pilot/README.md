# Closed Rust pilot (local acceptance, not a deployment)

This pilot runs one synthetic saved build with two ordinary questions, using the
original moderator, participant and projector pages. It is not a public endpoint,
an external test environment, live account sign-in, or a full migration. Original
files under next/ are unchanged. Only the served SDK script tag is replaced
with the local bootstrap. Read-only synthetic catalog and moderator metadata are
bootstrapped locally; room creation, joining, answers, transitions and signals go
through the existing Rust RPC and PostgreSQL fixture.

## Run

Build the isolated binary without new Rust dependencies:

    cargo build --locked --manifest-path rust-core/Cargo.toml --features http-stand --example closed_pilot

Use Node 26 (verified), PostgreSQL 17 tools and OpenSSL. Set these **absolute local
paths** in the process environment:

- QWIZ_PILOT_RUST: compiled closed_pilot executable.
- QWIZ_PILOT_PG_BIN: directory with initdb, postgres and pg_ctl.
- QWIZ_PILOT_PG_DRIVER: installed node-postgres module (verified pg 8.16.3).
- QWIZ_PILOT_OPENSSL: OpenSSL executable used only to issue the disposable TLS
  certificate for 127.0.0.1.
- QWIZ_PLAYWRIGHT_MODULE: installed playwright-core/playwright module if
  not already resolvable; Chromium must already be installed.

From the repository root:

    node rust-core/pilot/supervise.mjs rust-core/pilot/ingress.test.mjs
    node rust-core/pilot/supervise.mjs rust-core/browser/pilot-role-e2e.mjs

The supervisor starts a dedicated SCRAM cluster on loopback, creates a one-use
empty-database proof, provisions a synthetic host and participant, and keeps the
Rust server bound to a different localhost-only port. The pilot refuses reuse of
a populated database. It deletes its verified temporary directory and shuts
down the database and Rust when a run ends; raw port and secrets are never
published or printed. Do not copy fixture credentials or connection strings from
an existing workspace. The caller-supplied acceptance runner must be trusted code.

## Boundaries

- The localhost HTTPS ingress is the only supported browser entrypoint. Its
  ephemeral certificate is explicitly trusted in the API test; Chromium's
  exception is pinned to this certificate's public key, not all certificates.
  The supervisor does not install a system trust root or publish an address.
- Invitation secrets stay in the operator runner's memory, are presented only on
  exact-Origin POST and confer a short-lived HttpOnly, Secure, SameSite=Strict
  cookie; no credential in a URL. The runtime has a separate local signed
  short-lived synthetic member session. The projector does not get a bearer.
  The popup uses the original MessageChannel and authenticated host-issued
  projector ticket. WS cookie verifies ingress admission; the Rust first frame
  separately verifies its member/session or room-bound projector-ticket role.
- Every page, asset, bootstrap, RPC and WSS route requires admission. Unknown
  RPCs do not fall back, the upstream receives no client forwarding metadata,
  and CSP prevents external connections and service workers. The two
  frontend-only test setup requests are not gameplay requests. Room traffic uses
  the existing Rust HTTP and notification-only WSS routes rather than new
  polling. The pilot uses none of the production database, auth or CDN.
- No production schema, Pages deployment, hosted auth, or production switch.
  Local test results do not prove external protected ingress, physical devices,
  a production rollout, a 100-client pilot benchmark, or remaining game modes.
