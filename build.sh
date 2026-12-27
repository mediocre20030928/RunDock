#!/bin/bash
# Build the Tauri .app and package it into a DMG.
# Usage: bash build.sh   (run in a normal terminal; creating the DMG attaches a temporary image)
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
if [ -z "${CARGO_HOME:-}" ] && [ -d /tmp/cargo-home ]; then
  export CARGO_HOME=/tmp/cargo-home
fi

node_modules/.bin/tauri build --bundles app --ci

APP="target/release/bundle/macos/RunDock.app"
if [ ! -d "$APP" ]; then
  echo "missing app bundle: $APP" >&2
  exit 1
fi

# Register rundock:// URL scheme in Info.plist (for deep links / automation).
PLIST="$APP/Contents/Info.plist"
if [ -f "$PLIST" ] && [ -x /usr/libexec/PlistBuddy ]; then
  PB=/usr/libexec/PlistBuddy
  "$PB" -c "Delete :CFBundleURLTypes" "$PLIST" >/dev/null 2>&1 || true
  "$PB" -c "Add :CFBundleURLTypes array" "$PLIST"
  "$PB" -c "Add :CFBundleURLTypes:0 dict" "$PLIST"
  "$PB" -c "Add :CFBundleURLTypes:0:CFBundleURLName string com.hong.launchpad" "$PLIST"
  "$PB" -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "$PLIST"
  "$PB" -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string rundock" "$PLIST"
fi

# Ad-hoc sign the local build so it launches without a developer identity.
codesign --force --deep --sign - "$APP"

rm -rf build/out
mkdir -p build/out/dmg dist
ditto "$APP" "build/out/dmg/RunDock.app"
ln -s /Applications "build/out/dmg/Applications"

rm -f dist/RunDock.dmg
if command -v diskutil >/dev/null 2>&1; then
  diskutil image create from --format UDZO --volumeName RunDock build/out/dmg dist/RunDock.dmg
else
  hdiutil create -volname RunDock -srcfolder build/out/dmg -ov -format UDZO -fs HFS+ dist/RunDock.dmg
fi
rm -rf build/out/dmg
ls -lh dist/RunDock.dmg
