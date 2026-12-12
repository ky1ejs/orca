# Engineering checks

Checks for the [kstack engineering rules](https://github.com/ky1ejs/kstack/tree/main/plugins/engineering) that a script can see.

- `check-actions-pinned.sh` and `verify-release-artifacts.sh` are copied unchanged from kstack's `plugins/engineering/checks/` (commit 67182a7). Copy them again to take a newer version; don't edit them here.
- `check-bun-pins.sh` is Orca's own: the Bun images in `backend/Dockerfile` must match `.bun-version` and be pinned by digest.
- `verify-mac-release.sh` is Orca's own: it runs `verify-release-artifacts.sh` on what one macOS release build produced, and checks that the app's executable and native modules are built for the architecture it ships for.

`.github/workflows/engineering-checks.yml` runs the first and third. `ci.yml` calls it on every pull request and push to main, and its `status` job fails if a check does. The release workflow runs `verify-mac-release.sh` before it uploads anything.
