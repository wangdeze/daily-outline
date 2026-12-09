from __future__ import annotations

import secrets
import sqlite3
import time
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from .db import get_current_rev, next_rev
from .markdown_export import export_day_to_disk


class IncomingBlock(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    space: Literal["work", "life"]
    dateKey: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    parentId: str | None = None
    sortKey: str = Field(min_length=1, max_length=128)
    kind: Literal["task", "note"]
    done: bool = False
    collapsed: bool = False
    content: str = ""
    updatedAt: int
    deletedAt: int | None = None
    baseRev: int = 0


class SyncRequest(BaseModel):
    deviceId: str = Field(min_length=1, max_length=128)
    sinceRev: int = Field(default=0, ge=0)
    changes: list[IncomingBlock] = Field(default_factory=list)


class ConflictInfo(BaseModel):
    originalBlockId: str
    conflictCopyId: str


class RemoteBlock(BaseModel):
    id: str
    space: Literal["work", "life"]
    dateKey: str
    parentId: str | None
    sortKey: str
    kind: Literal["task", "note"]
    done: bool
    collapsed: bool
    content: str
    updatedAt: int
    deletedAt: int | None
    serverRev: int


class SyncResponse(BaseModel):
    ok: bool = True
    currentRev: int
    acceptedIds: list[str]
    conflicts: list[ConflictInfo]
    remoteChanges: list[RemoteBlock]


def _normalize_invariant(inc: IncomingBlock) -> tuple[str, int]:
    """Enforces top-level-only checkbox invariant."""
    if inc.parentId is not None:
        return "note", 0
    if inc.kind != "task":
        return "note", 0
    return "task", 1 if inc.done else 0


def _row_to_remote(row: sqlite3.Row) -> RemoteBlock:
    return RemoteBlock(
        id=str(row["id"]),
        space=row["space"],
        dateKey=str(row["date_key"]),
        parentId=row["parent_id"],
        sortKey=str(row["sort_key"]),
        kind=row["kind"],
        done=bool(row["done"]),
        collapsed=bool(row["collapsed"]),
        content=str(row["content"]),
        updatedAt=int(row["updated_at"]),
        deletedAt=int(row["deleted_at"]) if row["deleted_at"] is not None else None,
        serverRev=int(row["server_rev"]),
    )


def process_sync(
    conn: sqlite3.Connection,
    data_dir: Path,
    payload: SyncRequest,
    device_name: str,
) -> SyncResponse:
    """
    Simple, deterministic block-level incremental sync:
    - Different blocks merge independently.
    - Same-block concurrent edit uses LWW by updatedAt, plus a minimal non-destructive
      [冲突副本] child note only when both sides concurrently changed `content` differently.
    """
    accepted_ids: list[str] = []
    cleanly_applied_ids: set[str] = set()
    conflicts: list[ConflictInfo] = []
    dirty_days: set[tuple[str, str]] = set()

    conn.execute("BEGIN IMMEDIATE")
    try:
        for inc in payload.changes:
            kind, done_int = _normalize_invariant(inc)
            collapsed_int = 1 if inc.collapsed else 0

            existing = conn.execute(
                "SELECT * FROM blocks WHERE id = ?", (inc.id,)
            ).fetchone()

            if existing is None:
                rev = next_rev(conn)
                conn.execute(
                    """
                    INSERT INTO blocks (
                        id, space, date_key, parent_id, sort_key,
                        kind, done, collapsed, content,
                        updated_at, deleted_at, server_rev, last_device_id
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        inc.id,
                        inc.space,
                        inc.dateKey,
                        inc.parentId,
                        inc.sortKey,
                        kind,
                        done_int,
                        collapsed_int,
                        inc.content,
                        inc.updatedAt,
                        inc.deletedAt,
                        rev,
                        payload.deviceId,
                    ),
                )
                accepted_ids.append(inc.id)
                cleanly_applied_ids.add(inc.id)
                dirty_days.add((inc.space, inc.dateKey))
                continue

            existing_rev = int(existing["server_rev"])
            existing_updated = int(existing["updated_at"])
            same_device = (
                bool(existing["last_device_id"])
                and str(existing["last_device_id"]) == payload.deviceId
            )

            # Normal fast-forward update (no concurrent modification, or same device editing sequentially)
            if inc.baseRev >= existing_rev or same_device:
                rev = next_rev(conn)
                dirty_days.add((str(existing["space"]), str(existing["date_key"])))
                conn.execute(
                    """
                    UPDATE blocks SET
                        space = ?, date_key = ?, parent_id = ?, sort_key = ?,
                        kind = ?, done = ?, collapsed = ?, content = ?,
                        updated_at = ?, deleted_at = ?, server_rev = ?, last_device_id = ?
                    WHERE id = ?
                    """,
                    (
                        inc.space,
                        inc.dateKey,
                        inc.parentId,
                        inc.sortKey,
                        kind,
                        done_int,
                        collapsed_int,
                        inc.content,
                        inc.updatedAt,
                        inc.deletedAt,
                        rev,
                        payload.deviceId,
                        inc.id,
                    ),
                )
                accepted_ids.append(inc.id)
                cleanly_applied_ids.add(inc.id)
                dirty_days.add((inc.space, inc.dateKey))
                continue

            # Concurrent modification (baseRev < existing_rev): LWW + minimal content safety net
            both_live = inc.deletedAt is None and existing["deleted_at"] is None
            content_diverged = both_live and (inc.content != str(existing["content"]))

            if inc.updatedAt >= existing_updated:
                older_content = str(existing["content"])
                rev = next_rev(conn)
                dirty_days.add((str(existing["space"]), str(existing["date_key"])))
                conn.execute(
                    """
                    UPDATE blocks SET
                        space = ?, date_key = ?, parent_id = ?, sort_key = ?,
                        kind = ?, done = ?, collapsed = ?, content = ?,
                        updated_at = ?, deleted_at = ?, server_rev = ?, last_device_id = ?
                    WHERE id = ?
                    """,
                    (
                        inc.space,
                        inc.dateKey,
                        inc.parentId,
                        inc.sortKey,
                        kind,
                        done_int,
                        collapsed_int,
                        inc.content,
                        inc.updatedAt,
                        inc.deletedAt,
                        rev,
                        payload.deviceId,
                        inc.id,
                    ),
                )
                dirty_days.add((inc.space, inc.dateKey))
                if content_diverged and older_content.strip():
                    copy_id = f"cfl_{int(time.time() * 1000):x}_{secrets.token_hex(4)}"
                    copy_rev = next_rev(conn)
                    conn.execute(
                        """
                        INSERT INTO blocks (
                            id, space, date_key, parent_id, sort_key,
                            kind, done, collapsed, content,
                            updated_at, deleted_at, server_rev, last_device_id
                        ) VALUES (?, ?, ?, ?, ?, 'note', 0, 0, ?, ?, NULL, ?, ?)
                        """,
                        (
                            copy_id,
                            inc.space,
                            inc.dateKey,
                            inc.id,
                            f"z{copy_rev:08x}",
                            f"[冲突副本] {older_content}",
                            existing_updated,
                            copy_rev,
                            str(existing["last_device_id"]),
                        ),
                    )
                    conflicts.append(
                        ConflictInfo(originalBlockId=inc.id, conflictCopyId=copy_id)
                    )
                accepted_ids.append(inc.id)
                if not content_diverged:
                    cleanly_applied_ids.add(inc.id)
            else:
                # Server version is newer -> keep server version; preserve incoming text as child note if diverged
                if content_diverged and inc.content.strip():
                    copy_id = f"cfl_{int(time.time() * 1000):x}_{secrets.token_hex(4)}"
                    copy_rev = next_rev(conn)
                    conn.execute(
                        """
                        INSERT INTO blocks (
                            id, space, date_key, parent_id, sort_key,
                            kind, done, collapsed, content,
                            updated_at, deleted_at, server_rev, last_device_id
                        ) VALUES (?, ?, ?, ?, ?, 'note', 0, 0, ?, ?, NULL, ?, ?)
                        """,
                        (
                            copy_id,
                            str(existing["space"]),
                            str(existing["date_key"]),
                            inc.id,
                            f"z{copy_rev:08x}",
                            f"[冲突副本 · {device_name}] {inc.content}",
                            inc.updatedAt,
                            copy_rev,
                            payload.deviceId,
                        ),
                    )
                    conflicts.append(
                        ConflictInfo(originalBlockId=inc.id, conflictCopyId=copy_id)
                    )
                    dirty_days.add((str(existing["space"]), str(existing["date_key"])))
                accepted_ids.append(inc.id)

        current_rev = get_current_rev(conn)

        rows = conn.execute(
            "SELECT * FROM blocks WHERE server_rev > ? ORDER BY server_rev ASC",
            (payload.sinceRev,),
        ).fetchall()

        remote_changes = [
            _row_to_remote(r)
            for r in rows
            if str(r["id"]) not in cleanly_applied_ids
        ]

        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise

    # Refresh clean Markdown files for every touched (space, date_key)
    for space, date_key in dirty_days:
        export_day_to_disk(conn, data_dir, space, date_key)

    return SyncResponse(
        ok=True,
        currentRev=current_rev,
        acceptedIds=accepted_ids,
        conflicts=conflicts,
        remoteChanges=remote_changes,
    )
