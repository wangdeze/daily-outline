#!/usr/bin/env bash
# Build Ubuntu .deb desktop client (Tauri v2) on tqs-fortress
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -d "$HOME/.nvm/versions/node/v22.23.2/bin" ]; then
  export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"
fi
export PATH="$HOME/.cargo/bin:$PATH"

if ! pkg-config --exists webkit2gtk-4.1 gtk+-3.0 librsvg-2.0 2>/dev/null; then
  echo "Missing Tauri Linux system dev packages. Please install once via:" >&2
  echo "  sudo apt-get update && sudo apt-get install -y build-essential pkg-config libssl-dev libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev patchelf" >&2
  exit 1
fi

echo "[1/3] Building shared web frontend..."
cd "$REPO_DIR"
npm run build

echo "[2/3] Building Tauri v2 Ubuntu .deb package..."
cd "$REPO_DIR/apps/desktop"
if [ ! -d node_modules ]; then
  npm install --legacy-peer-deps --registry=https://registry.npmmirror.com --no-audit --no-fund
fi
npm run build:deb

echo "[3/3] Copying .deb to release/..."
mkdir -p "$REPO_DIR/release"
cp -f "$REPO_DIR/apps/desktop/src-tauri/target/release/bundle/deb/"*.deb "$REPO_DIR/release/"
ls -lh "$REPO_DIR/release/"*.deb
