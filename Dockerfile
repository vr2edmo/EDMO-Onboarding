# Production image: the API (which also serves the built client), the Agenda worker and,
# optionally, the stub product service, run together by scripts/start-production.mjs.
# Chromium is installed for Playwright so URL (crawled) catalog sources work.
#
#   docker build -t tce-console .
#   docker run -p 4000:4000 --env-file .env -e NODE_ENV=production -v tce-storage:/data tce-console
#
# Hosts that build from the repository (Railway, Render, Fly.io, Koyeb) pick this file up as is.

FROM node:22-bookworm-slim AS build
ENV NODE_ENV=development \
    MONGOMS_DISABLE_POSTINSTALL=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /app
# Install with the lockfile first so dependency layers cache across source changes.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    STORAGE_DIR=/data/storage \
    API_PORT=4000
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/shared/package.json ./shared/package.json
COPY --from=build /app/shared/dist ./shared/dist
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/client/dist ./client/dist
COPY scripts/start-production.mjs ./scripts/start-production.mjs
# Chromium plus its system libraries, matching the installed playwright version.
RUN npx playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm
RUN mkdir -p /data/storage
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||process.env.API_PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "scripts/start-production.mjs"]
