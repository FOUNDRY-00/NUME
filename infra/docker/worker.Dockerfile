# NUME worker image (multi-stage, reproducible).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm ci
RUN npm run build -w @nume/core && npm run build -w @nume/worker

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/core/package.json ./packages/core/package.json
COPY --from=build /app/apps/worker/dist ./dist
USER node
CMD ["node", "dist/main.js"]
