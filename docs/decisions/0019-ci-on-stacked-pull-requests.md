# 0019: CI runs on every pull request, stacked ones included

- **Date:** 2026-12-14
- **Status:** accepted

## Context

CI ran only on pull requests into `main`. A stacked pull request, opened on the branch of the one before it, got no checks. When the one before it merged, GitHub moved the stacked one onto `main`, but moving a pull request to a new base starts no run. So it showed no `status` check and couldn't merge until someone pushed to it (#325 and #327 on 2026-12-14).

## Decision

`ci.yml` runs on every pull request, whatever its base. Pushes still run only on `main`.

## Reason

- Checks belong to the head commit, not the base. A stacked pull request that passed on its own branch keeps those checks when it moves onto `main`, so it can merge straight away.
- Stacking is how this repo keeps pull requests that change the same lines from conflicting, so it is common.
- The alternative, also running on the `edited` event when the base changes, would add a run on every title or body edit that has to be skipped. A skipped `status` job reads as passing and would hide a failed run on the same commit.

## Would reopen it

A stacked pull request whose checks passed against its own base but would fail against `main`. Its path filter diffs against the base it had then, so a check on code an earlier pull request changed can be skipped there. That code was checked on the earlier pull request, and `main` runs everything on each merge.
