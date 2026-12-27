#!/bin/bash
# Quick debug build/run (no DMG).
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
[ -d /tmp/cargo-home ] && export CARGO_HOME="${CARGO_HOME:-/tmp/cargo-home}"
node_modules/.bin/tauri build --bundles app --ci
echo "Built: target/release/bundle/macos/RunDock.app"
