# 0005: Dependencies pinned by the lockfile

- **Date:** 2026-12-12
- **Status:** accepted

## Context

The engineering rules say to pin each dependency to an exact version and check a hash, so CI and a dev machine can't resolve different code. Both `package.json` files use caret ranges. `DEPS.md` holds the rules for choosing a dependency in the first place.

## Decision

Pinning comes from `bun.lock`, which records the exact version and an integrity hash of every package. Every install in CI and in `scripts/` uses `bun install --frozen-lockfile`, which fails if `bun.lock` doesn't match `package.json`. `backend/bunfig.toml` and `web/bunfig.toml` set `install.exact = true`, so `bun add` writes exact versions from now on. Existing ranges stay as they are. Dependabot proposes updates to `bun.lock` on a schedule.

## Reason

With a frozen install the range is never resolved, so it can't pull in different code; the lockfile already gives the exact version and the hash the rule asks for. Rewriting every existing range would be a large diff with no change in what installs.

## Would reopen it

An install path that ignores `bun.lock` (for example publishing a package to npm), or a move away from Bun.
