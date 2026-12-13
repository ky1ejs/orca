# 0012: Prisma reaches Postgres through node-postgres, with its client generated into `src/`

- **Date:** 2026-12-13
- **Status:** accepted; its `channel_binding=require` clause is superseded by 0013

## Context

Prisma 7 removed the Rust query engine that Prisma 6 used to connect to the database. `PrismaClient` now needs a driver adapter, the CLI reads its database URL from `prisma.config.ts` instead of the schema, neither loads `.env`, and the `prisma-client` generator writes the client to a folder you name instead of `node_modules/@prisma/client`.

## Decision

The backend connects through `@prisma/adapter-pg` (node-postgres), on `DATABASE_URL`, built in one place: `createPrismaClient()` in `backend/src/db/create-prisma-client.ts`. `DATABASE_URL` keeps the meaning it had under Prisma 6, or the server stops at startup: that function maps Prisma's own URL parameters and TLS semantics onto node-postgres and refuses the ones it can't honour, along with any parameter Prisma 6 ignored that node-postgres would apply, so an existing URL is not silently read another way. Where keeping Prisma 6's meaning would weaken security, it takes the stricter reading or refuses the URL: `sslmode=verify-ca|verify-full` now verify the certificate, a URL to a host other than loopback must name its `sslmode`, and `channel_binding=require` is refused because node-postgres can't enforce it. Since nothing connects until the first query, the server runs `SELECT 1` before it listens, so a TLS, certificate or password problem stops the deploy. Migrations use `DIRECT_DATABASE_URL`, falling back to `DATABASE_URL`, from `backend/prisma.config.ts`. The client is generated into `backend/src/__generated__/prisma/` (git-ignored, as 0003 says) and imported from `__generated__/prisma/client.js`, never from `@prisma/client`. `prisma.config.ts` and `vitest.config.ts` load `backend/.env` with Node's `process.loadEnvFile` when it exists, so nothing new is needed to read it; variables already set win.

## Reason

`@prisma/adapter-pg` is Prisma's own adapter for any Postgres server reached over TCP, pooled or not, which covers local Docker, CI and production. Prisma's other Postgres adapters (`adapter-neon`, `adapter-ppg`) are for hosted serverless drivers. Keeping the client under `src/` puts it next to the GraphQL types it feeds, and the `prisma-client-js` generator that wrote into `node_modules` is on its way out. `process.loadEnvFile` replaces the `.env` loading Prisma 6 did, without adding `dotenv`.

## Would reopen it

A move to a hosted Postgres with its own serverless driver, or a Prisma adapter for Bun's built-in SQL client that Prisma supports.
