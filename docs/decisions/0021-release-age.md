# 0021: No release is taken until it has been out seven days

- **Date:** 2026-12-19
- **Status:** accepted

## Context

Dependabot already waits seven days before it proposes a release (`cooldown` in `.github/dependabot.yml`, #273). A version picked by hand, with `bun add` or an edit to `package.json`, had no wait: jsdom 31.3.0 installed on its sixth day while jsdom 31 was being adopted by hand on 2026-12-19.

## Decision

`backend/bunfig.toml` and `web/bunfig.toml` set `install.minimumReleaseAge = 604800` (seven days, in seconds). Bun then refuses to resolve any package younger than that, in `bun add`, `bun update` and Dependabot's own lockfile updates. Frozen installs resolve nothing, so they are unchanged, and they don't check the age of what a lockfile already holds: a `bun.lock` written without the setting passes CI. Make lockfile changes with the setting in place.

A security fix skips the wait. Dependabot's security updates skip its cooldown, but Bun still refuses a fix younger than seven days, so the update may not arrive. Then open the fix's pull request by hand: bump the package, add it to `minimumReleaseAgeExcludes` in that package's `bunfig.toml` with the advisory beside it, and remove the entry once the release is seven days old. If the fix needs a dependency that is also younger than seven days, Bun refuses it too: exempt that dependency the same way, and only the ones the fix needs.

## Reason

A broken release, or one published from a stolen maintainer account, is usually found and pulled within days. The wait has to hold for every way a version gets picked, not only the bot's, or an agent working a major by hand takes the newest release on its first day.

## Would reopen it

A move away from Bun, or Dependabot pull requests that keep failing because a package's new dependency is younger than seven days (they should pass on the next weekly run).
