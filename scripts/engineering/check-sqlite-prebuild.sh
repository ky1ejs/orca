#!/usr/bin/env bash
#
# Fail unless better-sqlite3 under <folder>/node_modules will load its
# prebuilt binary for macOS on <arch>: prebuilds/darwin-<arch>.node must be
# there and built for <arch>, and there must be no build/ folder, because
# better-sqlite3 loads build/Debug or build/Release ahead of its prebuilds.
#
#   scripts/engineering/check-sqlite-prebuild.sh x64 web
#   scripts/engineering/check-sqlite-prebuild.sh arm64 Orca.app/Contents/Resources/app.asar.unpacked
#
# Reads the Mach-O header with od rather than lipo, so it runs on Linux too.

set -euo pipefail

usage="usage: check-sqlite-prebuild.sh <arm64|x64> <folder containing node_modules>"
case "${1:-}" in
  arm64) want=arm64 cputype=0100000c ;;
  x64) want=x86_64 cputype=01000007 ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
pkg="${2:?$usage}/node_modules/better-sqlite3"
prebuild="$pkg/prebuilds/darwin-$1.node"

# Prints the bytes at offset $2 of file $1 as hex, in the order they're stored.
hex() { od -An -tx1 -j "$2" -N "${3:-4}" "$1" | tr -d ' \n'; }

# A Mach-O file starts with a magic number that says whether it's a thin
# 64-bit binary (little-endian header, CPU type after the magic) or a
# universal one (big-endian header listing one CPU type per 20-byte entry).
# Prints the CPU types, each as a big-endian hex number.
cputypes() {
  case "$(hex "$1" 0)" in
    cffaedfe)
      local le
      le=$(hex "$1" 4)
      echo "${le:6:2}${le:4:2}${le:2:2}${le:0:2}"
      ;;
    cafebabe)
      local n i
      n=$((16#$(hex "$1" 4)))
      for ((i = 0; i < n; i++)); do hex "$1" $((8 + 20 * i)); echo; done
      ;;
    *) return 1 ;;
  esac
}

[ -f "$prebuild" ] || { echo "FAIL: $prebuild is missing"; exit 1; }
types=$(cputypes "$prebuild" | tr '\n' ' ') || { echo "FAIL: $prebuild is not a Mach-O binary"; exit 1; }
case " $types" in
  *" $cputype "*) echo "ok: $prebuild: $want" ;;
  *) echo "FAIL: $prebuild: CPU types ${types% }, not $want ($cputype)"; exit 1 ;;
esac

if [ -e "$pkg/build" ]; then
  echo "FAIL: $pkg/build exists, and better-sqlite3 would load a binary there instead of $prebuild"
  exit 1
fi
echo "ok: no $pkg/build to load ahead of the prebuilt binary"
