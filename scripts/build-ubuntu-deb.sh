#!/usr/bin/env bash
# Build Ubuntu .deb desktop client (Tauri v2) on tqs-fortress
# Uses `tauri build --no-bundle` + `dpkg-deb` to avoid GitHub gstreamer-plugin download stalls.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DESKTOP_DIR="$REPO_DIR/apps/desktop"
TAURI_DIR="$DESKTOP_DIR/src-tauri"
VERSION="1.2.0"
ARCH="amd64"
PKG_NAME="daily-outline"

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

echo "[2/3] Compiling Tauri v2 release binary..."
cd "$DESKTOP_DIR"
if [ ! -d node_modules ]; then
  npm install --legacy-peer-deps --registry=https://registry.npmmirror.com --no-audit --no-fund
fi
npx tauri build --no-bundle

BIN_PATH="$TAURI_DIR/target/release/$PKG_NAME"
if [ ! -x "$BIN_PATH" ]; then
  echo "Expected binary not found at $BIN_PATH" >&2
  exit 1
fi

echo "[3/3] Packaging standard Ubuntu .deb via dpkg-deb..."
STAGE_DIR="$(mktemp -d)"
chmod 755 "$STAGE_DIR"
trap 'rm -rf "$STAGE_DIR"' EXIT

mkdir -p \
  "$STAGE_DIR/DEBIAN" \
  "$STAGE_DIR/usr/bin" \
  "$STAGE_DIR/usr/share/applications" \
  "$STAGE_DIR/usr/share/icons/hicolor/32x32/apps" \
  "$STAGE_DIR/usr/share/icons/hicolor/128x128/apps" \
  "$STAGE_DIR/usr/share/icons/hicolor/256x256/apps" \
  "$STAGE_DIR/usr/share/icons/hicolor/512x512/apps"

install -m 755 "$BIN_PATH" "$STAGE_DIR/usr/bin/$PKG_NAME"
install -m 644 "$TAURI_DIR/icons/32x32.png" "$STAGE_DIR/usr/share/icons/hicolor/32x32/apps/$PKG_NAME.png"
install -m 644 "$TAURI_DIR/icons/128x128.png" "$STAGE_DIR/usr/share/icons/hicolor/128x128/apps/$PKG_NAME.png"
install -m 644 "$TAURI_DIR/icons/128x128@2x.png" "$STAGE_DIR/usr/share/icons/hicolor/256x256/apps/$PKG_NAME.png"
install -m 644 "$TAURI_DIR/icons/icon.png" "$STAGE_DIR/usr/share/icons/hicolor/512x512/apps/$PKG_NAME.png"

cat > "$STAGE_DIR/usr/share/applications/$PKG_NAME.desktop" <<'EOF'
[Desktop Entry]
Name=Daily Outline
Comment=Local-first daily journal outliner with Work/Life spaces
Exec=daily-outline
Icon=daily-outline
Terminal=false
Type=Application
Categories=Office;Utility;
StartupWMClass=daily-outline
Actions=QuickCapture;

[Desktop Action QuickCapture]
Name=Quick capture
Name[zh_CN]=随手记
Exec=daily-outline --quick-capture
EOF
chmod 644 "$STAGE_DIR/usr/share/applications/$PKG_NAME.desktop"

INSTALLED_KB="$(du -sk "$STAGE_DIR/usr" | awk '{print $1}')"
cat > "$STAGE_DIR/DEBIAN/control" <<EOF
Package: $PKG_NAME
Version: $VERSION
Section: utils
Priority: optional
Architecture: $ARCH
Installed-Size: $INSTALLED_KB
Depends: libwebkit2gtk-4.1-0, libgtk-3-0, libayatana-appindicator3-1 | libappindicator3-1
Maintainer: tqs <tqs@tqs.homes>
Description: Daily Outline — Local-first daily journal outliner
 Minimalist daily outliner with Work/Life dual spaces, IndexedDB offline cache,
 and incremental cloud sync.
EOF

mkdir -p "$REPO_DIR/release"
OUT_DEB="$REPO_DIR/release/${PKG_NAME}_${VERSION}_${ARCH}.deb"
dpkg-deb --root-owner-group --build "$STAGE_DIR" "$OUT_DEB"
ls -lh "$OUT_DEB"
