#!/usr/bin/env bash
#
# Fail if any binary that node-gyp left in a package's
# build/Release folder is built for another architecture. Checks .node
# modules and helper executables such as node-pty's spawn-helper.
#
#   scripts/engineering/check-native-arch.sh x64 web/node_modules/node-pty
#
# Packages' prebuilds/ folders hold one binary per platform on purpose, so
# they're skipped; check-sqlite-prebuild.sh checks the one better-sqlite3
# loads. macOS only (uses lipo).

set -euo pipefail

usage="usage: check-native-arch.sh <arm64|x64> <folder>..."
case "${1:-}" in
  arm64) want=arm64 ;;
  x64) want=x86_64 ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
shift
[ "$#" -gt 0 ] || { echo "$usage" >&2; exit 2; }

failed=0
checked=0
for root in "$@"; do
  while IFS= read -r file; do
    # Skip what isn't Mach-O, such as node-gyp's dependency files.
    archs=$(lipo -archs "$file" 2>/dev/null) || continue
    checked=$((checked + 1))
    case " $archs " in
      *" $want "*) echo "ok: $file: $archs" ;;
      *) echo "FAIL: $file: built for $archs, not $want"; failed=1 ;;
    esac
  done < <(find "$root" -path '*/build/Release/*' -type f)
done

if [ "$checked" = 0 ]; then
  echo "FAIL: no native binaries found under build/Release in: $*"
  exit 1
fi
[ "$failed" = 0 ] || exit 1
