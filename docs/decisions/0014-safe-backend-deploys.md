# 0014: Backend deploys check the database first and start with one canary machine

- **Date:** 2026-12-13
- **Status:** accepted

## Context

On 2026-12-13 the Prisma 7 release refused production's `DATABASE_URL` at startup, and both `orca-api` machines went down. `flyctl deploy` used its default rolling strategy. One machine was running and the other had been stopped by `auto_stop_machines`. flyctl updated the stopped one straight away, since it served no traffic, and counted it good once it reached the stopped state, without starting it. It updated the running one, which crash-looped, then gave up waiting for its health check and failed the deploy. A rolling deploy doesn't roll back, so that machine stayed on the bad release, and the stopped one started on it the next time a request woke it. Migrations ran in `bun run start` on every machine as it booted.

## Decision

`backend/fly.toml` sets, under `[deploy]`:

- `release_command = "bun run release"`. Fly runs it once, on a temporary machine with the new image and the app's secrets, before it touches any machine, and stops the deploy if it exits non-zero. It runs `src/scripts/check-database.ts`, which builds the server's Prisma client and queries the database as the server does before it listens, then `prisma migrate deploy`. `bun run start` only starts the server.
- `strategy = "canary"`. flyctl updates one existing machine alone, starts it and waits for its health check before it updates the others. That is what the first deploy with this setting did (run 49136227613). flyctl also created a separate canary machine, as Fly's docs describe, but never started it and then tried to destroy it, so the check that counted was the existing machine's.

## Reason

The release command catches a bad `DATABASE_URL` or an unreachable database before any machine changes, which is the failure that happened, and it runs migrations once per deploy instead of once per machine. The canary is meant to stop any other release that can't start, such as a missing environment variable or a crash on boot, after one machine has it and before the other does, so the other machine stays on the old release, running or stopped. Under rolling, the stopped machine took the release unchecked in the same step. The first deploy with the canary passed every check, so that failure path hasn't been seen yet. Blue-green would also leave the old machines serving, but it boots a new machine beside every existing one; one canary is enough for two machines. Fly doesn't document whether the deploy that a plain `fly secrets set` starts runs either of them, so `backend/AGENTS.md` says to stage a changed secret and then run the deploy workflow on `main`, which can now be run by hand. CI's Docker check runs the release command in the built image, so it is tested before it reaches production.

## Would reopen it

A volume on the app (canary doesn't support volumes), migrations that must run after the new code is live, or enough machines that a blue-green deploy is worth its cost.
