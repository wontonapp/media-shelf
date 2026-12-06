FROM shelf-base:node22 AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY packages/adapter-core/package.json packages/adapter-core/
COPY apps/bff/package.json apps/bff/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

FROM shelf-base:node22 AS run
WORKDIR /app
ENV NODE_ENV=production PORT=3760 DATA_DIR=/data
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg poppler-utils tzdata && rm -rf /var/lib/apt/lists/* && mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/packages/adapter-core/dist packages/adapter-core/dist
COPY --from=build --chown=node:node /app/packages/adapter-core/package.json packages/adapter-core/
COPY --from=build --chown=node:node /app/apps/bff/dist apps/bff/dist
COPY --from=build --chown=node:node /app/apps/bff/package.json apps/bff/
COPY --from=build --chown=node:node /app/apps/web/dist apps/web/dist
USER node
VOLUME ["/data"]
EXPOSE 3760
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3760/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/bff/dist/server.js"]
