#!/usr/bin/env bash
# Deploy server/ from dev repo into isolated production directory (/home/tqs/apps/daily-outline/server)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_SERVER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PROD_APP_DIR="${PROD_APP_DIR:-/home/tqs/apps/daily-outline/server}"
PROD_DATA_DIR="${PROD_DATA_DIR:-/home/tqs/data/daily-outline}"
PIP_INDEX="https://pypi.tuna.tsinghua.edu.cn/simple"

mkdir -p "$PROD_APP_DIR" "$PROD_DATA_DIR"

rsync -a --delete \
  --exclude '.venv' \
  --exclude '__pycache__' \
  --exclude '.pytest_cache' \
  --exclude 'tests' \
  "$SRC_SERVER_DIR/" "$PROD_APP_DIR/"

if [ ! -x "$PROD_APP_DIR/.venv/bin/pip" ]; then
  rm -rf "$PROD_APP_DIR/.venv"
  python3 -m venv --without-pip "$PROD_APP_DIR/.venv"
  if [ ! -s /tmp/get-pip.py ]; then
    curl -sSL --max-time 30 https://bootstrap.pypa.io/get-pip.py -o /tmp/get-pip.py
  fi
  "$PROD_APP_DIR/.venv/bin/python" /tmp/get-pip.py -i "$PIP_INDEX" -q
fi

"$PROD_APP_DIR/.venv/bin/pip" install -q -i "$PIP_INDEX" -r "$PROD_APP_DIR/requirements.txt"

echo "[deploy-prod] Synced isolated server to $PROD_APP_DIR"
echo "[deploy-prod] Prod data dir: $PROD_DATA_DIR"

if [ ! -f "$PROD_DATA_DIR/.env" ]; then
  echo "[deploy-prod] NOTE: $PROD_DATA_DIR/.env does not exist yet."
  echo "  Generate master password hash via:"
  echo "  $PROD_APP_DIR/.venv/bin/python $PROD_APP_DIR/cli.py hash-password"
fi

if systemctl list-unit-files daily-outline.service 2>/dev/null | grep -q daily-outline.service; then
  echo "[deploy-prod] Run 'sudo systemctl restart daily-outline.service' to reload production service."
fi
