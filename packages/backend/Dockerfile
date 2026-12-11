FROM oven/bun:1.4.5 AS base
WORKDIR /app

FROM base AS install
COPY package.json bun.lock ./
COPY packages/backend/package.json packages/backend/
COPY packages/frontend/package.json packages/frontend/
COPY packages/shared/package.json packages/shared/
RUN bun install --frozen-lockfile

FROM base AS release
COPY --from=install /app /app

COPY tsconfig.base.json ./
COPY packages/backend packages/backend
COPY packages/shared packages/shared

WORKDIR /app/packages/backend
ENV NODE_ENV=production
ENV DATA_DIR=/app/data
EXPOSE 8081 8082 25

CMD ["bun", "run", "src/index.ts"]
