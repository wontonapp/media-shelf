FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY packages/adapter-core/package.json packages/adapter-core/
COPY apps/bff/package.json apps/bff/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production PORT=3760 DATA_DIR=/data
# LGPL-only ffmpeg build (version 3, no --enable-gpl); the LICENSE stays in /opt/ffmpeg.
# Assets are pinned by checksum. Bump all four values together when the tag is pruned.
ARG FFMPEG_AMD64_URL=https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-06-12-40/ffmpeg-n8.1.4-4-g49be4137df-linux64-lgpl-8.1.tar.xz
ARG FFMPEG_AMD64_SHA256=9740b38685700d9d66cee90398c201d1905839d4d0fc3f0f3af35fa89fb92425
ARG FFMPEG_ARM64_URL=https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-06-12-40/ffmpeg-n8.1.4-4-g49be4137df-linuxarm64-lgpl-8.1.tar.xz
ARG FFMPEG_ARM64_SHA256=c2fdfb54f8c4cd57339dbdc22fc85a0fcbedb2dcae3878cac522507d02093773
ARG TARGETARCH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils tzdata \
 && arch=${TARGETARCH:-$(dpkg --print-architecture)} \
 && case "$arch" in \
      amd64) url=$FFMPEG_AMD64_URL; sha=$FFMPEG_AMD64_SHA256 ;; \
      arm64) url=$FFMPEG_ARM64_URL; sha=$FFMPEG_ARM64_SHA256 ;; \
      *) echo "没有 $arch 的 ffmpeg 包" >&2; exit 1 ;; \
    esac \
 && curl -fsSL --retry 5 --retry-all-errors "$url" -o /tmp/ffmpeg.tar.xz \
 && echo "$sha  /tmp/ffmpeg.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/ffmpeg \
 && tar -xJf /tmp/ffmpeg.tar.xz --strip-components=1 -C /opt/ffmpeg \
 && ln -s /opt/ffmpeg/bin/ffmpeg /usr/local/bin/ffmpeg \
 && ln -s /opt/ffmpeg/bin/ffprobe /usr/local/bin/ffprobe \
 && rm -rf /opt/ffmpeg/doc /opt/ffmpeg/bin/ffplay \
 && rm /tmp/ffmpeg.tar.xz \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data \
 && chown node:node /data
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
