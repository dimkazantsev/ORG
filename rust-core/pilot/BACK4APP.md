# Closed container pilot (not deployed)

This image is only for a timeboxed synthetic QWIZ-Priz acceptance exercise. It
does not connect to a real game host, existing database, Supabase, public CDN,
or production auth. It carries the original moderator, participant and
projector pages and their ordinary-room UI assets. Only the served SDK tag and
the isolated transport bootstrap differ; nothing in next/ is overwritten.

## Build and local acceptance

From this repository root:

    docker build --progress plain -t qwiz-closed-pilot:qa .
    node --test rust-core/pilot/provider-profile.test.mjs rust-core/pilot/container-budget.test.mjs
    node rust-core/pilot/container-acceptance.mjs qwiz-closed-pilot:qa

Use Node 26, a Docker Linux engine with cgroup v2, Playwright Chromium, and an
absolute local OpenSSL path in QWIZ_PILOT_OPENSSL. The runner uses a loopback-only
port mapping and its own certificate for a supervised reverse proxy outside the
container. It verifies 268435456-byte memory and total memory+swap budgets and a
25000/100000 CPU quota; Chromium is not counted inside the service container.
It stops and removes only its disposable container. Do not infer the result
from image build success.

The root Docker build context uses an explicit allowlist. It does not contain
any environment secret, repository history or bulk media/catalog binaries for
unsupported cards. Keep deployments based on that isolated allowlist, not a
copy of a developer workspace. Official image indexes and npm dependencies are
pinned; no build-time credential is needed.

## Expected ingress and expiration

- Only HTTP at the container's PORT is reachable by the provider's terminating
  proxy. PostgreSQL and Rust bind to 127.0.0.1 inside the container on different
  private ports. Do not map either private port, deploy a second raw server,
  or reuse an existing PostgreSQL cluster.
- Configure QWIZ_PILOT_ORIGIN with the exact canonical HTTPS origin (without a
  slash); no browser-provided Host or X-Forwarded value selects it. Verify the
  actual service has HTTPS and WSS, preserves canonical Host, and never forwards
  public cleartext HTTP to the app; the container cannot attest the first hop.
  Do not disable these checks to work around an unknown temporary hostname.
- Set QWIZ_PILOT_EXPIRES_AT to an absolute Unix time no more than 3600 seconds
  away. Set QWIZ_PILOT_INVITE_HOST, QWIZ_PILOT_INVITE_PLAYER and
  QWIZ_PILOT_INVITE_PROJECTOR using three independent random 32-byte
  base64url values, only in controlled runtime configuration. Never put them
  in an image, logs, command history, URL, or user-facing issue.
- The separate /pilot/access form is a generic unauthenticated landing page
  containing no gameplay data. An exact-same-origin submission proves the
  invitation and returns an HttpOnly Secure Strict cookie. A person uses the
  original moderator or player page after entry. The presenter flow supported for
  people is the original moderator popup with a room-bound ticket, not an
  independent projector login. Role bootstrap, normal RPC and WSS all require
  the ingress credential.
- The provider's /__pilot_provider_health GET is a constant bodyless 204, not a
  gameplay-readiness or data endpoint. The active Docker HEALTHCHECK runs a
  separate loopback-only readiness probe; do not make that probe public.
- If the provider cannot allocate an address in advance, the optional explicit
  QWIZ_PILOT_PROVIDER_PROBE=1 is address-allocation-only: constant provider
  health, 503 for all other requests, all WS upgrades denied, no PostgreSQL,
  Rust, cookie, roles or remote activation. A separate configuration must unset QWIZ_PILOT_PROVIDER_PROBE and pin
  the exact observed HTTPS origin before admitting any traffic. Do not assume a
  second deployment preserves the host or extends the provider window. If the
  hostname moves, keep the application closed. Do not deploy even probe mode
  without approval for that separate provider action.
- When active, the service ends with the earlier configured deadline or the
  10-minute key/session expiry. The cluster is disposable, and a restart starts
  a fresh room/identities without extending the configured absolute time. Only
  the OCI acceptance test may enable QWIZ_PILOT_CONTAINER_ASSERTIONS=1 for
  an owner-only Unix socket returning aggregate fixture results. The HTTP proxy
  neither exposes that socket nor has a database-audit route.

## Real provider checks before sharing

Back4app documents 0.25 CPU and 256 MB on its
[Free plan](https://www.back4app.com/pricing/container-as-a-service), managed
HTTPS and a temporary address in its
[deployment example](https://www.back4app.com/blog/deploy-node-app-dockerfile-back4app),
and [WebSockets](https://www.back4app.com/docs-containers/release-notes).
These sources are not evidence of this image or of cleartext redirect, Host
preservation, first-hop behavior or route accessibility on the allocated app.
Treat the provider's actual urlExpiresAt as an additional independent deadline.

Back4app MCP settings/environment mutations (including the redeploy they
trigger) require the owner's explicit agreement to the provider's change
summary and its matching confirmation. A draft repository update, source
packaging or local Docker test is separate and does not authorize or substitute
for that provider confirmation. Do not write origin, secrets or provider
settings into a code deployment or automatic action to bypass it. A possible
one-shot operator activation of a provider-assigned host is not implemented
here; it needs separate design, tests and approval before any deployment.
The local cap run proves only one bounded game on the local runtime, not
external availability, production launch, device parity or capacity at scale.


## Measured local run

The capped Docker Desktop Linux run completed on image
sha256:d582f38930819c03734296a3ff819592d313beb5dc32392f711bacae13756c97
(linux/amd64, 210665435 image bytes on disk; not runtime memory). The actual
cgroup reported max memory 268435456 bytes, zero swap and CPU quota
25000/100000 microseconds. Startup was 10.869 s, readiness peak was 97.1 MiB,
whole-run peak was 131.8 MiB (138182656 bytes), and OOM/OOM kills were both 0.
During the game 73 CPU periods were throttled; this is not a capacity or
latency comparison.

Playwright Chromium outside the container used the actual human invitation
form, the original three browser roles, scoped TLS, a real room-bound
projector WSS ticket and participant reconnect. Ten gameplay writes, two
persisted receipts, 20 final points, zero external browser requests and
no failed admitted original asset requests; the test container was removed.
The local proxy uses a certificate-specific trust fixture. This does not
test the provider's actual transport or certificates.
