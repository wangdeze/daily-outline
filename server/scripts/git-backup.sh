#!/usr/bin/env bash
# Daily snapshot commit for exported Markdown journals in /home/tqs/data/daily-outline
set -euo pipefail

DATA_DIR="${DAILY_OUTLINE_DATA_DIR:-/home/tqs/data/daily-outline}"
cd "$DATA_DIR"

if [ ! -d .git ]; then
  git init -q
  cat > .gitignore <<'EOF'
.env
*.db
*.db-shm
*.db-wal
EOF
fi

mkdir -p work life
git add work life .gitignore
if ! git diff --cached --quiet; then
  git commit -q -m "snapshot: $(date '+%Y-%m-%d %H:%M')"
fi
