# 0004: Release the desktop app on every merge

- **Date:** recorded 2026-12-12; in place since `specs/release-strategy.md` was built.
- **Status:** accepted

## Context

The desktop app updates itself with `electron-updater` from GitHub Releases. Someone has to decide when a release happens and what its notes say.

## Decision

`.github/workflows/release.yml` runs on every push to `main` that touches `web/`. It bumps the patch version (or uses a higher version in `web/package.json`), builds, signs and notarizes the macOS app for arm64 and x64, verifies that the app in each DMG and zip is signed, notarized and accepted by Gatekeeper, with native modules built for that architecture (`scripts/engineering/verify-mac-release.sh`), and publishes a GitHub Release whose notes GitHub generates from the merged pull requests' titles. It publishes only when both architectures built and verified; otherwise it deletes the draft release and its tag. So each pull request title must describe the change to a user.

## Reason

Small, frequent releases reach the few current users quickly, and generated notes can't be skipped or drift from what shipped.

## Would reopen it

More users, where a slower channel (betas, or batched releases) matters more than speed.
