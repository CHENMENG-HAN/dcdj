# syntax=docker/dockerfile:1
# Build context is the repository root (the bot reads ../proto/music.proto at runtime and serves
# the built web console from ../web/dist):
#   docker build -f bot/Dockerfile .

# 1) The web console. Node 24: the theme generator runs TypeScript directly (native type stripping).
FROM node:24-bookworm-slim AS web-build
WORKDIR /repo/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# 2) The bot.
FROM node:22-bookworm-slim AS build
WORKDIR /repo/bot
# better-sqlite3 compiles from source (node-gyp) when no prebuilt binary matches, which needs python3, make and g++.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY bot/package.json bot/package-lock.json ./
RUN npm ci
COPY bot/tsconfig.json ./
COPY bot/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /repo/bot
COPY --from=build /repo/bot/node_modules ./node_modules
COPY --from=build /repo/bot/dist ./dist
COPY bot/package.json ./
# The radio's stations: none are built in. Mount a file (see bot/stations.example.json) and point
# RADIO_STATIONS_FILE at it; without one the radio is off.
# SQLite and the session secret live here (a named volume in docker-compose.yml, which copies this
# ownership); a bind-mounted host directory must belong to uid 1000 as well.
RUN mkdir -p /repo/bot/data && chown node:node /repo/bot/data
# The music server's generated MUSIC_AUTH_TOKEN (a volume shared with it, see docker-compose.yml).
# Owned by its uid, whichever container first fills the volume, so it can always write the token.
RUN mkdir -p /secrets && chown 10001:10001 /secrets
# `docker compose run --rm bot check-config`
RUN printf '#!/bin/sh\nexec node /repo/bot/dist/checkConfig.js "$@"\n' > /usr/local/bin/check-config \
    && chmod 0755 /usr/local/bin/check-config
COPY proto /repo/proto
COPY --from=web-build /repo/web/dist /repo/web/dist
USER node
CMD ["node", "dist/index.js"]
