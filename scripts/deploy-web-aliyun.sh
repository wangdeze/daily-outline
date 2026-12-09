#!/usr/bin/env bash
# One-click build & deploy static Web/PWA frontend from tqs-fortress to myaliyun
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REMOTE_HOST="${ALIYUN_SSH_HOST:-myaliyun}"
REMOTE_DIR="${ALIYUN_WEB_DIR:-/var/www/outline.tqs.homes}"

if [ -d "$HOME/.nvm/versions/node/v22.23.2/bin" ]; then
  export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"
fi

echo "[1/2] Building apps/web (node $(node -v))..."
cd "$REPO_DIR"
npm run build

echo "[2/2] Syncing apps/web/dist/ -> ${REMOTE_HOST}:${REMOTE_DIR}/ ..."
rsync -avz --delete "$REPO_DIR/apps/web/dist/" "${REMOTE_HOST}:${REMOTE_DIR}/"

echo "[OK] Web frontend deployed to https://outline.tqs.homes/"
