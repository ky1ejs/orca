#!/usr/bin/env bash
#
# Verify what one macOS release build left in a dist folder before any of it
# is uploaded: exactly one DMG and one zip, the update manifest, and the app
# in each signed, notarized (ticket stapled) and accepted by Gatekeeper, with
# its executable and native modules built for the architecture it ships for.
#
#   scripts/engineering/verify-mac-release.sh web/dist-electron arm64
#   scripts/engineering/verify-mac-release.sh web/dist-electron x64
#
# electron-builder notarizes and staples the app, not the DMG around it, and
# Gatekeeper checks the app inside a downloaded DMG. So the DMG is mounted and
# its app verified, rather than the DMG's own signature. macOS only.

set -euo pipefail

usage="usage: verify-mac-release.sh <dist folder> <arm64|x64>"
dist=${1:?$usage}
case "${2:-}" in
  arm64) want=arm64 ;;
  x64) want=x86_64 ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
here=$(cd "$(dirname "$0")" && pwd)
verify="$here/verify-release-artifacts.sh"

cd "$dist"
shopt -s nullglob
dmgs=(*.dmg)
zips=(*-mac.zip)
if [ "${#dmgs[@]}" -ne 1 ] || [ "${#zips[@]}" -ne 1 ]; then
  echo "FAIL: expected one .dmg and one -mac.zip in $dist, found: ${dmgs[*]:-no dmg} ${zips[*]:-no zip}"
  exit 1
fi

bash "$verify" "${zips[0]}" latest-mac.yml

mnt=$(mktemp -d)
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "${dmgs[0]}" >/dev/null
trap 'hdiutil detach "$mnt" >/dev/null || true' EXIT
apps=("$mnt"/*.app)
if [ "${#apps[@]}" -ne 1 ]; then
  echo "FAIL: expected one app in ${dmgs[0]}, found ${#apps[@]}"
  exit 1
fi
bash "$verify" "${apps[0]}"

# An app whose native modules are built for the other architecture passes
# every check above and then fails to load them on a user's Mac.
app=${apps[0]}
exe="$app/Contents/MacOS/$(basename "$app" .app)"
archs=$(lipo -archs "$exe")
case " $archs " in
  *" $want "*) echo "ok: Contents/MacOS/$(basename "$exe"): $archs" ;;
  *) echo "FAIL: Contents/MacOS/$(basename "$exe"): built for $archs, not $want"; exit 1 ;;
esac
unpacked="$app/Contents/Resources/app.asar.unpacked"
bash "$here/check-native-arch.sh" "$2" "$unpacked"
# better-sqlite3 isn't compiled: it ships a prebuilt binary for each platform
# and loads the one for the running architecture, so that one must be there.
sqlite="node_modules/better-sqlite3/prebuilds/darwin-$2.node"
sqlite_archs=$(lipo -archs "$unpacked/$sqlite" 2>/dev/null) || {
  echo "FAIL: $sqlite is missing from the app"
  exit 1
}
case " $sqlite_archs " in
  *" $want "*) echo "ok: $sqlite: $sqlite_archs" ;;
  *) echo "FAIL: $sqlite: built for $sqlite_archs, not $want"; exit 1 ;;
esac
echo "ok: ${dmgs[0]} contains a verified app"
