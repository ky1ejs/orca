#!/usr/bin/env bash
#
# Verify what one macOS release build left in a dist folder before any of it
# is uploaded: exactly one DMG and one zip, the update manifest, and the app
# in each signed, notarized (ticket stapled) and accepted by Gatekeeper.
#
#   scripts/engineering/verify-mac-release.sh web/dist-electron
#
# electron-builder notarizes and staples the app, not the DMG around it, and
# Gatekeeper checks the app inside a downloaded DMG. So the DMG is mounted and
# its app verified, rather than the DMG's own signature. macOS only.

set -euo pipefail

dist=${1:?usage: verify-mac-release.sh <dist folder>}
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
echo "ok: ${dmgs[0]} contains a verified app"
