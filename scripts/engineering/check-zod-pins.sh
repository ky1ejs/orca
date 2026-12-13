#!/usr/bin/env bash
# Checks that backend/ and web/ resolve the same zod version. Each package
# renders its MCP tools' input schemas to JSON Schema with its own zod, and
# web/src/shared/hooks/mcp-tools.test.ts compares the web's rendering with
# backend/src/mcp/tools.manifest.json, which the backend's zod writes. See
# "Keeping the two copies in sync" in docs/mcp.md.
#
# Dependabot updates /backend and /web in separate pull requests; this check
# fails on either one alone, so zod moves in both packages together.

set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

# The top-level "zod" entry in bun.lock is the version the package resolves.
resolved() {
  sed -nE 's/^    "zod": \["zod@([^"]+)".*/\1/p' "$1/bun.lock"
}

backend="$(resolved backend)"
web="$(resolved web)"

if [[ -z "$backend" || -z "$web" ]]; then
  echo "FAIL: no top-level zod entry in backend/bun.lock (${backend:-none}) or web/bun.lock (${web:-none})"
  exit 1
fi
if [[ "$backend" != "$web" ]]; then
  echo "FAIL: backend resolves zod $backend but web resolves zod $web. Move zod in both packages in one pull request (docs/mcp.md)"
  exit 1
fi
echo "ok: backend and web both resolve zod $backend"
