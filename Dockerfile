# ---- build ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
# toolchain only needed if better-sqlite3 has no prebuilt binary for the platform
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime ----
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    NUXT_DB_PATH=/data/game.db \
    NUXT_MIGRATIONS_DIR=/app/migrations \
    NUXT_CONTENT_DIR=/app/content
COPY --from=build /app/.output ./.output
COPY --from=build /app/server/db/migrations ./migrations
# only the shareable core pack is baked in; private packs are mounted at /app/content/private
COPY --from=build --chown=node:node /app/content/core ./content/core
RUN mkdir -p /app/content/private && chown node:node /app/content/private
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
USER node
CMD ["node", ".output/server/index.mjs"]
