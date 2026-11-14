# syntax=docker/dockerfile:1
#
# Reader-Image (T-103): baut die Web-App mit Node und liefert sie mit Caddy aus.
# Build-Kontext ist die Wurzel des Repositories:
#
#   docker build -f deploy/docker/Dockerfile -t pagefliqqer-reader .
#
# Das Image läuft auf linux/amd64 und linux/arm64 und unverändert unter Docker Desktop (Windows, WSL 2).

ARG NODE_VERSION=24.22.3
ARG CADDY_VERSION=2.11.9

# ---- Stufe 1: Web-App bauen -------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS build

# Die pnpm-Version steht im Feld packageManager der package.json.
RUN corepack enable

WORKDIR /repo
COPY . .

# Abhängigkeiten exakt nach der Lock-Datei; der Store-Cache beschleunigt wiederholte Builds.
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# Die Versionskennung macht jeden Build zu einer eigenen Version (Update-Erkennung der PWA).
ARG APP_VERSION=
ENV APP_VERSION=${APP_VERSION}
RUN pnpm --filter web build

# ---- Stufe 2: Auslieferung mit Caddy ----------------------------------------------------------
FROM caddy:${CADDY_VERSION}-alpine

COPY --from=build /repo/apps/web/build /srv/www
COPY deploy/docker/Caddyfile /etc/caddy/Caddyfile
COPY deploy/docker/tls/ /etc/caddy/tls/
COPY deploy/docker/entrypoint.sh /usr/local/bin/reader-entrypoint.sh
COPY deploy/docker/opds-routes.sh /usr/local/bin/reader-opds-routes.sh
RUN chmod 0755 /usr/local/bin/reader-entrypoint.sh /usr/local/bin/reader-opds-routes.sh

# Standard: automatische Zertifikate über die HTTP-Challenge (siehe docs/deploy/docker.md).
ENV TLS_MODE=acme-http

EXPOSE 80 443 443/udp

# Prüft den internen Gesundheits-Endpunkt (nur im Container erreichbar, siehe Caddyfile).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8081/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/reader-entrypoint.sh"]
