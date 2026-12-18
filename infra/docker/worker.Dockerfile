# NUME worker image (multi-stage, reproducible).
FROM node:25-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm ci
RUN npm run build -w @nume/core && npm run build -w @nume/worker
RUN npm prune --omit=dev

FROM node:25-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/core/package.json ./packages/core/package.json
COPY --from=build /app/apps/worker/dist ./dist
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD kill -0 1 || exit 1
CMD ["node", "dist/main.js"]
