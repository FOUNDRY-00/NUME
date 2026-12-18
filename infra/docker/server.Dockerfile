# NUME server image (multi-stage, reproducible).
# Runs migrations at startup, serves the API and the built-in web client.
FROM node:25-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm ci
RUN npm run build -w @nume/core && npm run build -w @nume/server
RUN npm prune --omit=dev

FROM node:25-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV WEB_ROOT=/app/apps/web/public
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/core/package.json ./packages/core/package.json
COPY --from=build /app/apps/server/dist ./dist
COPY --from=build /app/apps/web/public ./apps/web/public
EXPOSE 3000
USER node
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "dist/main.js"]
