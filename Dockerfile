FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.base.json ./
COPY shared ./shared
COPY server ./server
COPY client ./client
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium fonts-noto-cjk fonts-arphic-ukai fonts-liberation ca-certificates \
    && fc-cache -f \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/demo ./server/demo
COPY --from=build /app/client/dist ./client/dist
ENV NODE_ENV=production \
    CHROME_PATH=/usr/bin/chromium \
    STUDIO_DOCKER=1 \
    STUDIO_PUBLIC=1 \
    HOST=0.0.0.0 \
    PORT=3001 \
    STUDIO_STORAGE_ROOT=/app/storage
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r => { if (!r.ok) process.exitCode = 1 }).catch(() => { process.exitCode = 1 })"]
CMD ["node", "server/dist/server/src/index.js"]
