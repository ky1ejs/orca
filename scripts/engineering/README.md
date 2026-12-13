# Engineering checks

Checks for the [kstack engineering rules](https://github.com/ky1ejs/kstack/tree/main/plugins/engineering) that a script can see.

- `check-actions-pinned.sh` and `verify-release-artifacts.sh` are copied unchanged from kstack's `plugins/engineering/checks/` (commit 67182a7). Copy them again to take a newer version; don't edit them here.
- `check-bun-pins.sh` is Orca's own: the Bun images in `backend/Dockerfile` must match `.bun-version` and be pinned by digest.
- `check-zod-pins.sh` is Orca's own: `backend/bun.lock` and `web/bun.lock` must resolve the same `zod`, because the MCP parity test compares the JSON Schema each package's `zod` renders (see `docs/mcp.md`).
- `verify-mac-release.sh` is Orca's own: it runs `verify-release-artifacts.sh` on what one macOS release build produced, and checks that the app's executable and native modules are built for the architecture it ships for.
- `check-native-arch.sh` is Orca's own: it fails if a binary in a package's `build/Release` folder (a `.node` module or a helper such as node-pty's `spawn-helper`) is built for another architecture. `verify-mac-release.sh` runs it on the packaged app.

`.github/workflows/engineering-checks.yml` runs `check-actions-pinned.sh`, `check-bun-pins.sh` and `check-zod-pins.sh`. `ci.yml` calls it on every pull request and push to main, and its `status` job fails if a check does. The release workflow runs `verify-mac-release.sh` before it uploads anything. `ci.yml`'s `native-x64` job rebuilds the native modules for Intel on an Apple silicon runner and runs `check-native-arch.sh` on them, whenever a change could affect that build, so a mistake shows up before a release.
