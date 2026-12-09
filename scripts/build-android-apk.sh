#!/usr/bin/env bash
# Build Android .apk (Capacitor) on tqs-fortress
# Usage: bash scripts/build-android-apk.sh [debug|release]
set -euo pipefail

MODE="${1:-debug}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
TOOLCHAIN_DIR="${ANDROID_TOOLCHAIN_DIR:-$HOME/.local/android-toolchain}"

if [ -d "$HOME/.nvm/versions/node/v22.23.2/bin" ]; then
  export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"
fi

if [ -d "$TOOLCHAIN_DIR/jdk-21/bin" ]; then
  export JAVA_HOME="$TOOLCHAIN_DIR/jdk-21"
  export PATH="$JAVA_HOME/bin:$PATH"
fi

if [ -d "$TOOLCHAIN_DIR/android-sdk" ]; then
  export ANDROID_HOME="$TOOLCHAIN_DIR/android-sdk"
  export ANDROID_SDK_ROOT="$TOOLCHAIN_DIR/android-sdk"
  export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
fi

if ! command -v java >/dev/null 2>&1 || [ -z "${ANDROID_HOME:-}" ]; then
  echo "Android toolchain not found. Run: bash scripts/install-android-toolchain.sh" >&2
  exit 1
fi

echo "[1/4] Building shared web frontend..."
cd "$REPO_DIR"
npm run build

echo "[2/4] Syncing Capacitor Android project..."
cd "$REPO_DIR/apps/android"
if [ ! -d node_modules ]; then
  npm install --legacy-peer-deps --registry=https://registry.npmmirror.com --no-audit --no-fund
fi
if [ ! -d android ]; then
  npx cap add android
fi
npx cap sync android
python3 "$REPO_DIR/scripts/generate-icons.py"

echo "[3/4] Compiling APK ($MODE)..."
cd "$REPO_DIR/apps/android/android"
chmod +x gradlew
if [ "$MODE" = "release" ]; then
  ./gradlew assembleRelease
  APK_SRC="$(find app/build/outputs/apk/release -name '*.apk' | head -n 1)"
else
  ./gradlew assembleDebug
  APK_SRC="$(find app/build/outputs/apk/debug -name '*.apk' | head -n 1)"
fi

echo "[4/4] Copying APK to release/..."
mkdir -p "$REPO_DIR/release"
OUT_NAME="daily-outline-${MODE}.apk"
cp -f "$APK_SRC" "$REPO_DIR/release/$OUT_NAME"
ls -lh "$REPO_DIR/release/$OUT_NAME"
