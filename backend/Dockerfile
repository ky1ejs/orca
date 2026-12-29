# Bun is pinned to the version in .bun-version (scripts/engineering/check-bun-pins.sh
# fails CI when they differ) and to the image digest, so a rebuild gets the same image.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS build
WORKDIR /app

# Copy and install all dependencies (including dev)
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy source and generate Prisma client
COPY . .
RUN bunx prisma generate

FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8
WORKDIR /app

# Install production dependencies only
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile

# Copy source, Prisma schema and config (needed for migrations), then the
# Prisma client generated in the build stage (src/__generated__ is git-ignored
# and kept out of the build context)
COPY src/ ./src/
COPY prisma/ ./prisma/
COPY prisma.config.ts ./
COPY --from=build /app/src/__generated__/prisma ./src/__generated__/prisma

EXPOSE 4000
CMD ["bun", "run", "start"]
