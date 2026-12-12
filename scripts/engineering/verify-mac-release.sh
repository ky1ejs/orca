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
failed=0
check_arch() {
  local archs
  archs=$(lipo -archs "$1" 2>/dev/null) || { echo "FAIL: ${1#"$app"/}: not a Mach-O file"; failed=1; return; }
  case " $archs " in
    *" $want "*) echo "ok: ${1#"$app"/}: $archs" ;;
    *) echo "FAIL: ${1#"$app"/}: built for $archs, not $want"; failed=1 ;;
  esac
}
check_arch "$app/Contents/MacOS/$(basename "$app" .app)"
# Modules built for this app live in build/Release. Packages' prebuilds/
# folders hold one binary per platform on purpose, so they're skipped.
while IFS= read -r module; do
  check_arch "$module"
done < <(find "$app/Contents/Resources/app.asar.unpacked" -path '*/build/Release/*.node')
[ "$failed" = 0 ] || exit 1
echo "ok: ${dmgs[0]} contains a verified app"
