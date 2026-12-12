# NUME server image (multi-stage, reproducible).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/server/package.json apps/server/
RUN npm ci
COPY tsconfig.base.json ./
COPY eslint.config.js ./
COPY apps/server apps/server
RUN npm run build -w apps/server

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server/dist ./dist
EXPOSE 3000
USER node
CMD ["node", "dist/main.js"]
