from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
import time
from collections import defaultdict, deque

PBKDF2_ITERATIONS = 310_000


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
        return False
    try:
        iterations = int(parts[1])
    except ValueError:
        return False
    salt = parts[2]
    expected_hex = parts[3]
    dk = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations
    )
    return hmac.compare_digest(dk.hex(), expected_hex)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def issue_device_token(
    conn: sqlite3.Connection, device_name: str, device_id: str | None = None
) -> tuple[str, str]:
    now_ms = int(time.time() * 1000)
    token = f"do_{secrets.token_urlsafe(32)}"
    token_id = device_id or f"tok_{secrets.token_hex(8)}"
    t_hash = hash_token(token)

    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute(
            """
            INSERT INTO device_tokens (id, device_name, token_hash, created_at, last_seen_at, revoked_at)
            VALUES (?, ?, ?, ?, ?, NULL)
            ON CONFLICT(id) DO UPDATE SET
                device_name = excluded.device_name,
                token_hash = excluded.token_hash,
                last_seen_at = excluded.last_seen_at,
                revoked_at = NULL
            """,
            (token_id, device_name.strip()[:80], t_hash, now_ms, now_ms),
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise

    return token_id, token


def authenticate_bearer(conn: sqlite3.Connection, token: str) -> dict[str, str] | None:
    if not token:
        return None
    t_hash = hash_token(token)
    row = conn.execute(
        """
        SELECT id, device_name FROM device_tokens
        WHERE token_hash = ? AND revoked_at IS NULL
        """,
        (t_hash,),
    ).fetchone()
    if not row:
        return None
    now_ms = int(time.time() * 1000)
    conn.execute(
        "UPDATE device_tokens SET last_seen_at = ? WHERE id = ?",
        (now_ms, row["id"]),
    )
    return {"id": str(row["id"]), "device_name": str(row["device_name"])}


class LoginRateLimiter:
    """Simple sliding-window IP rate limiter (max 8 attempts / 60s)."""

    def __init__(self, max_attempts: int = 8, window_seconds: int = 60) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, client_ip: str) -> bool:
        now = time.monotonic()
        q = self._hits[client_ip]
        cutoff = now - self.window_seconds
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= self.max_attempts:
            return False
        q.append(now)
        return True
