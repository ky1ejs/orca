#!/usr/bin/env bash
# Checks that every place that pins Bun pins the version in .bun-version:
# backend/Dockerfile's image tags (each pinned to a digest too). CI and
# scripts/ read .bun-version directly. Rule: "Pin the toolchain"
# (kstack engineering rules, any-tech.md, Repository).
#
# Dependabot bumps the Dockerfile image; this check then fails until
# .bun-version is bumped in the same pull request.

set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

want="$(tr -d '[:space:]' <.bun-version)"
failed=0
count=0
while IFS= read -r line; do
  count=$((count + 1))
  image="$(awk '{print $2}' <<<"$line")"
  if [[ ! "$image" =~ ^oven/bun:([^@]+)@sha256:[0-9a-f]{64}$ ]]; then
    echo "FAIL: backend/Dockerfile: $image isn't oven/bun:<version>@sha256:<digest>"
    failed=1
  elif [[ "${BASH_REMATCH[1]}" != "$want" ]]; then
    echo "FAIL: backend/Dockerfile: $image is Bun ${BASH_REMATCH[1]}, but .bun-version pins $want"
    failed=1
  fi
done < <(grep -E '^FROM[[:space:]]+oven/bun' backend/Dockerfile)

if [[ $count -eq 0 ]]; then
  echo "FAIL: backend/Dockerfile has no oven/bun image"
  failed=1
fi
[[ $failed -eq 0 ]] && echo "ok: $count Bun images in backend/Dockerfile match .bun-version ($want)"
exit "$failed"
