# Engineering checks

Checks for the [kstack engineering rules](https://github.com/ky1ejs/kstack/tree/main/plugins/engineering) that a script can see.

- `check-actions-pinned.sh` and `verify-release-artifacts.sh` are copied unchanged from kstack's `plugins/engineering/checks/` (commit 67182a7). Copy them again to take a newer version; don't edit them here.
- `check-bun-pins.sh` is Orca's own: the Bun images in `backend/Dockerfile` must match `.bun-version` and be pinned by digest.
- `check-zod-pins.sh` is Orca's own: `backend/bun.lock` and `web/bun.lock` must resolve the same `zod`, because the MCP parity test compares the JSON Schema each package's `zod` renders (see `docs/mcp.md`).
- `verify-mac-release.sh` is Orca's own: it runs `verify-release-artifacts.sh` on what one macOS release build produced, and checks that the app's executable and native modules are built for the architecture it ships for. It runs `check-native-arch.sh` and `check-sqlite-prebuild.sh` on the packaged app.
- `check-native-arch.sh` is Orca's own: it fails if a binary in a package's `build/Release` folder (a `.node` module or a helper such as node-pty's `spawn-helper`) is built for another architecture. It doesn't look in `prebuilds/` folders, which hold every platform's binary on purpose.
- `check-sqlite-prebuild.sh` is Orca's own: it fails unless better-sqlite3 will load its prebuilt binary for the architecture: `prebuilds/darwin-<arch>.node` must be there and built for it, and there must be no `build/` folder, whose binary better-sqlite3 would load first. It reads the Mach-O header itself, so it also runs on Linux.

`.github/workflows/engineering-checks.yml` runs `check-actions-pinned.sh`, `check-bun-pins.sh` and `check-zod-pins.sh`. `ci.yml` calls it on every pull request and push to main, and its `status` job fails if a check does. The release workflow runs `verify-mac-release.sh` before it uploads anything. `ci.yml`'s `native-x64` job rebuilds the native modules for Intel on an Apple silicon runner and runs `check-native-arch.sh` and `check-sqlite-prebuild.sh` on them, whenever a change could affect that build, so a mistake shows up before a release.
