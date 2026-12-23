FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
RUN npm run build

# The server's production dependencies. The bundle in server/dist leaves out
# only the native better-sqlite3; everything else is compiled into it.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
# prepare runs husky, a dev dependency
RUN npm pkg delete scripts.prepare \
  && npm ci --omit=dev --workspace=@taproot/server

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    TAPROOT_DB=/data/taproot.db \
    PORT=3000
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/drizzle server/drizzle
COPY --from=build /app/client/dist client/dist
VOLUME /data
EXPOSE 3000
CMD ["node", "--enable-source-maps", "server/dist/index.mjs"]
