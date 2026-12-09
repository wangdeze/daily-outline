#!/usr/bin/env bash
# Installs Android SDK Command-line Tools (SDK 35 + Build-Tools 35) into ~/.local/android-toolchain
# Requires OpenJDK 21 (recommended: sudo apt-get install -y openjdk-21-jdk-headless)
set -euo pipefail

TOOLCHAIN_DIR="${ANDROID_TOOLCHAIN_DIR:-$HOME/.local/android-toolchain}"
SDK_DIR="$TOOLCHAIN_DIR/android-sdk"

mkdir -p "$TOOLCHAIN_DIR"

if ! command -v java >/dev/null 2>&1; then
  echo "JDK 21 not found. Install quickly via:" >&2
  echo "  sudo apt-get update && sudo apt-get install -y openjdk-21-jdk-headless" >&2
  exit 1
fi
java -version

if [ ! -x "$SDK_DIR/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "[1/2] Downloading Android SDK Command-line Tools..."
  TMP_CLI="/tmp/android-cmdline-tools.zip"
  curl -fSL --max-time 180 "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" -o "$TMP_CLI"
  mkdir -p "$SDK_DIR/cmdline-tools"
  rm -rf "$SDK_DIR/cmdline-tools/latest" "$SDK_DIR/cmdline-tools/cmdline-tools"
  python3 -m zipfile -e "$TMP_CLI" "$SDK_DIR/cmdline-tools"
  mv "$SDK_DIR/cmdline-tools/cmdline-tools" "$SDK_DIR/cmdline-tools/latest"
  chmod +x "$SDK_DIR/cmdline-tools/latest/bin/"*
  rm -f "$TMP_CLI"
fi

export ANDROID_HOME="$SDK_DIR"
export ANDROID_SDK_ROOT="$SDK_DIR"
export PATH="$SDK_DIR/cmdline-tools/latest/bin:$SDK_DIR/platform-tools:$PATH"

echo "[2/2] Accepting licenses & installing Android SDK 35 + Build-Tools 35..."
yes | sdkmanager --licenses >/dev/null 2>&1 || true
sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0"

echo "[OK] Android SDK ready at $SDK_DIR"
