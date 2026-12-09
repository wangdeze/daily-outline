from __future__ import annotations

import os
import sqlite3
from pathlib import Path
from typing import Any


def _row_sort_key(row: dict[str, Any]) -> tuple[str, str]:
    return (str(row["sort_key"]), str(row["id"]))


def render_day_markdown(date_key: str, live_rows: list[dict[str, Any]]) -> str:
    """Renders a single day's live blocks into clean, AI-friendly Markdown."""
    if not live_rows:
        return ""

    by_id: dict[str, dict[str, Any]] = {str(r["id"]): r for r in live_rows}
    children_map: dict[str, list[dict[str, Any]]] = {}
    roots: list[dict[str, Any]] = []

    for r in live_rows:
        pid = r["parent_id"]
        if pid is None or pid not in by_id or pid == r["id"]:
            roots.append(r)
        else:
            children_map.setdefault(str(pid), []).append(r)

    roots.sort(key=_row_sort_key)
    for children in children_map.values():
        children.sort(key=_row_sort_key)

    visited: set[str] = set()
    lines: list[str] = [f"# {date_key}", ""]

    def emit(row: dict[str, Any], depth: int) -> None:
        rid = str(row["id"])
        visited.add(rid)
        indent = "  " * depth
        is_top_task = depth == 0 and row["kind"] == "task"
        if is_top_task:
            prefix = "- [x] " if row["done"] else "- [ ] "
        else:
            prefix = "- "

        content_lines = str(row["content"]).split("\n")
        lines.append(f"{indent}{prefix}{content_lines[0]}")
        for cont in content_lines[1:]:
            lines.append(f"{indent}  {cont}")

        for child in children_map.get(rid, []):
            if str(child["id"]) not in visited:
                emit(child, depth + 1)

    for root in roots:
        if str(root["id"]) not in visited:
            emit(root, 0)

    # Cycle safety net
    remaining = sorted(
        (r for r in live_rows if str(r["id"]) not in visited), key=_row_sort_key
    )
    for r in remaining:
        if str(r["id"]) not in visited:
            emit(r, 0)

    return "\n".join(lines) + "\n"


def export_day_to_disk(
    conn: sqlite3.Connection, data_dir: Path, space: str, date_key: str
) -> Path | None:
    """Exports a single (space, date_key) day atomically to {data_dir}/{space}/{date_key}.md."""
    rows = conn.execute(
        """
        SELECT id, parent_id, sort_key, kind, done, content
        FROM blocks
        WHERE space = ? AND date_key = ? AND deleted_at IS NULL
        """,
        (space, date_key),
    ).fetchall()

    space_dir = data_dir / space
    target = space_dir / f"{date_key}.md"

    if not rows:
        if target.exists():
            target.unlink()
        return None

    space_dir.mkdir(parents=True, exist_ok=True)
    md = render_day_markdown(date_key, [dict(r) for r in rows])
    tmp = space_dir / f".{date_key}.md.tmp.{os.getpid()}"
    tmp.write_text(md, encoding="utf-8")
    os.replace(tmp, target)
    return target


def export_all_days(conn: sqlite3.Connection, data_dir: Path) -> int:
    pairs = conn.execute(
        "SELECT DISTINCT space, date_key FROM blocks WHERE deleted_at IS NULL"
    ).fetchall()
    count = 0
    for row in pairs:
        if export_day_to_disk(conn, data_dir, str(row["space"]), str(row["date_key"])):
            count += 1
    return count
