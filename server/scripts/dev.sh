#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_DIR="$(cd "$SERVER_DIR/.." && pwd)"
DEV_DATA_DIR="$REPO_DIR/.dev-data"
PIP_INDEX="https://pypi.tuna.tsinghua.edu.cn/simple"

mkdir -p "$DEV_DATA_DIR"

if [ ! -x "$SERVER_DIR/.venv/bin/pip" ]; then
  rm -rf "$SERVER_DIR/.venv"
  python3 -m venv --without-pip "$SERVER_DIR/.venv"
  if [ ! -s /tmp/get-pip.py ]; then
    curl -sSL --max-time 30 https://bootstrap.pypa.io/get-pip.py -o /tmp/get-pip.py
  fi
  "$SERVER_DIR/.venv/bin/python" /tmp/get-pip.py -i "$PIP_INDEX" -q
  "$SERVER_DIR/.venv/bin/pip" install -q -i "$PIP_INDEX" -r "$SERVER_DIR/requirements.txt"
fi

if [ ! -f "$DEV_DATA_DIR/.env" ]; then
  DEV_HASH="$("$SERVER_DIR/.venv/bin/python" "$SERVER_DIR/cli.py" hash-password --password devpass)"
  cat > "$DEV_DATA_DIR/.env" <<EOF
DAILY_OUTLINE_ENV=dev
ADMIN_PASSWORD_HASH=$DEV_HASH
EOF
  echo "[dev] Created $DEV_DATA_DIR/.env (default dev password: devpass)"
fi

export DAILY_OUTLINE_DATA_DIR="$DEV_DATA_DIR"
export DAILY_OUTLINE_ENV="dev"
cd "$SERVER_DIR"
exec "$SERVER_DIR/.venv/bin/uvicorn" app.main:app --host 127.0.0.1 --port 18787 --reload
