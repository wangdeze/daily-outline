#!/usr/bin/env bash
# One-click deploy both isolated prod backend (tqs-fortress) and Web frontend (myaliyun)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "=== [1/3] Deploying isolated backend to /home/tqs/apps/daily-outline/server ==="
bash "$REPO_DIR/server/scripts/deploy-prod.sh"

echo "=== [2/3] Restarting daily-outline.service (requires sudo) ==="
sudo systemctl restart daily-outline.service
sudo systemctl is-active daily-outline.service

echo "=== [3/3] Building & deploying Web frontend to myaliyun ==="
bash "$REPO_DIR/scripts/deploy-web-aliyun.sh"

echo "=== Verifying public health endpoint ==="
curl -sS --max-time 8 https://outline.tqs.homes/api/health || true
echo
