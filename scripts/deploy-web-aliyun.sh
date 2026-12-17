#!/usr/bin/env bash
# One-click build & deploy static Web/PWA frontend from tqs-fortress to myaliyun
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REMOTE_HOST="${ALIYUN_SSH_HOST:-myaliyun}"
REMOTE_DIR="${ALIYUN_WEB_DIR:-/var/www/outline.tqs.homes}"
WEB_URL="${ALIYUN_WEB_URL:-https://outline.tqs.homes}"

if [ -d "$HOME/.nvm/versions/node/v22.23.2/bin" ]; then
  export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"
fi

cd "$REPO_DIR"
sources=("$REPO_DIR/apps/web/dist/")
# A Web-only update must never prune separately deployed installers.
filters=(--exclude=/downloads/)
if [[ "${1:-}" == --with-downloads ]]; then
  staging=$(mktemp -d)
  trap 'rm -rf -- "$staging"' EXIT
  node scripts/prepare-downloads.mjs "$staging/downloads"
  sources+=("$staging/downloads")
  filters=(--filter='P /downloads/***')
fi

echo "Building apps/web (node $(node -v))..."
npm run build

echo "Syncing to ${REMOTE_HOST}:${REMOTE_DIR}/ ..."
rsync -avz --chmod=D755,F644 --checksum --delay-updates --delete-delay "${filters[@]}" \
  "${sources[@]}" "${REMOTE_HOST}:${REMOTE_DIR}/"

if [[ "${1:-}" == --with-downloads ]]; then
  for file in apps/web/dist/index.html "$staging"/downloads/*; do
    path="downloads/${file##*/}"
    if [[ "$file" == apps/web/dist/index.html ]]; then path=index.html; fi
    expected=$(sha256sum "$file" | cut -d ' ' -f 1)
    actual=$(curl -fsS --max-time 90 -H 'Cache-Control: no-cache' "${WEB_URL%/}/$path" | sha256sum | cut -d ' ' -f 1)
    if [[ "$actual" != "$expected" ]]; then
      echo "SHA-256 mismatch for $path. Check the remote file and Nginx configuration." >&2
      exit 1
    fi
    echo "[OK] $path  $actual"
  done
fi
echo "[OK] Web frontend deployed to ${WEB_URL%/}/"
