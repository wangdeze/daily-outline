from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS blocks (
    id           TEXT PRIMARY KEY,
    space        TEXT NOT NULL CHECK (space IN ('work', 'life')),
    date_key     TEXT NOT NULL,
    parent_id    TEXT,
    sort_key     TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('task', 'note')),
    done         INTEGER NOT NULL DEFAULT 0,
    collapsed    INTEGER NOT NULL DEFAULT 0,
    content      TEXT NOT NULL DEFAULT '',
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    server_rev   INTEGER NOT NULL,
    last_device_id TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_blocks_space_date ON blocks(space, date_key);
CREATE INDEX IF NOT EXISTS idx_blocks_server_rev ON blocks(server_rev);

CREATE TABLE IF NOT EXISTS sync_meta (
    key   TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);

INSERT OR IGNORE INTO sync_meta(key, value) VALUES ('current_rev', 0);

CREATE TABLE IF NOT EXISTS device_tokens (
    id           TEXT PRIMARY KEY,
    device_name  TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    revoked_at   INTEGER
);
"""


def get_connection(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=10.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn


def init_db(db_path: Path) -> None:
    conn = get_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        cols = {
            str(row["name"])
            for row in conn.execute("PRAGMA table_info(blocks)").fetchall()
        }
        if "last_device_id" not in cols:
            conn.execute(
                "ALTER TABLE blocks ADD COLUMN last_device_id TEXT NOT NULL DEFAULT ''"
            )
    finally:
        conn.close()


def next_rev(conn: sqlite3.Connection) -> int:
    conn.execute(
        "UPDATE sync_meta SET value = value + 1 WHERE key = 'current_rev'"
    )
    row = conn.execute(
        "SELECT value FROM sync_meta WHERE key = 'current_rev'"
    ).fetchone()
    return int(row["value"])


def get_current_rev(conn: sqlite3.Connection) -> int:
    row = conn.execute(
        "SELECT value FROM sync_meta WHERE key = 'current_rev'"
    ).fetchone()
    return int(row["value"]) if row else 0
