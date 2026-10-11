FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.25.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod=false
COPY index.html tsconfig.json vite.config.ts vitest.config.ts playwright.config.ts ./
COPY src ./src
COPY server ./server
COPY scripts ./scripts
COPY public ./public
RUN pnpm run build && pnpm prune --prod

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends gosu && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000 RUN_STATIC=1
ENV LIFE_REQUIRE_GOOGLE_AUTH=1 LIFE_ACCOUNT_DIR=/var/data/accounts LIFE_OPERATION_DIR=/var/data/operations
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server-dist ./server-dist
COPY scripts/container-entrypoint.sh /usr/local/bin/ideal-life-entrypoint
RUN chmod 755 /usr/local/bin/ideal-life-entrypoint
EXPOSE 10000
ENTRYPOINT ["ideal-life-entrypoint"]
CMD ["node", "server-dist/index.mjs"]
