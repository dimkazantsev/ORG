# Closed, synthetic acceptance pilot only. Never use as a production service.
FROM rust:1.100.1-slim-bookworm@sha256:47145dcd375f5f2a29b245a79009b5a341c6001cf42e9bff5f5e5ab9f4abf16a AS rust-build
WORKDIR /work
COPY rust-core/ ./
RUN cargo build --release --locked --features http-stand --example closed_pilot

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS node-build
WORKDIR /driver
COPY rust-core/pilot/oci/package.json rust-core/pilot/oci/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
# Node 26 links libatomic, which the PostgreSQL runtime does not need itself.
# Resolve it from the pinned Node image on each build architecture.
RUN set -eu; lib="$(ldd /usr/local/bin/node | awk '$1=="libatomic.so.1" {print $3}')"; \
    mkdir -p /node-runtime; test -f "$lib"; cp -L "$lib" /node-runtime/libatomic.so.1

FROM postgres:17.9-bookworm@sha256:47f917f7409eacd22fc5dfb1dee634e1b55cf0c01d1a7eb701be2227a03e0641 AS pg-base
# Copy the official root filesystem, not the image configuration (in particular
# its implicit PGDATA volume). The pilot always uses a scratch data directory.
FROM scratch
COPY --from=pg-base / /
COPY --from=node-build /usr/local/bin/node /usr/local/bin/node
COPY --from=node-build /node-runtime/ /usr/local/lib/qwiz/
ENV LD_LIBRARY_PATH=/usr/local/lib/qwiz
COPY --from=node-build /driver/node_modules /app/driver/node_modules
COPY --from=rust-build /work/target/release/examples/closed_pilot /app/closed_pilot
WORKDIR /app
COPY next/ ./next/
COPY rust-core/browser/pilot-client.js ./rust-core/browser/pilot-client.js
COPY rust-core/pilot/access.html rust-core/pilot/container-audit.mjs rust-core/pilot/ingress.mjs rust-core/pilot/supervise.mjs ./rust-core/pilot/
RUN /usr/local/bin/node --version && /usr/lib/postgresql/17/bin/postgres --version
ENV PATH="/usr/local/bin:/usr/bin:/bin:/usr/lib/postgresql/17/bin" \
    LANG=C.UTF-8 \
    PORT=8080 \
    QWIZ_PILOT_RUST=/app/closed_pilot \
    QWIZ_PILOT_PG_DRIVER=/app/driver/node_modules/pg \
    QWIZ_PILOT_PG_BIN=/usr/lib/postgresql/17/bin
USER postgres
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=45s --retries=3 \
  CMD ["/usr/local/bin/node","-e","fetch('http://127.0.0.1:' + process.env.PORT + (process.env.QWIZ_PILOT_PROVIDER_PROBE==='1'?'/__pilot_provider_health':'/__pilot_ready')).then(r=>process.exit(r.status===204?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/usr/local/bin/node","--max-old-space-size=48","/app/rust-core/pilot/supervise.mjs","--external"]
