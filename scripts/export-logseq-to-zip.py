#!/usr/bin/env python3
"""
Export journal pages from a locally running Logseq 2.0 (DB or MD) HTTP API
into a clean Markdown ZIP archive ready to import into Daily Outline.

Usage:
  python3 scripts/export-logseq-to-zip.py
  python3 scripts/export-logseq-to-zip.py --from 2026-10-01 --space work --out ~/Downloads/logseq-work.zip
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any


def discover_logseq_token() -> str | None:
    env_token = os.environ.get("LOGSEQ_API_TOKEN", "").strip()
    if env_token:
        return env_token

    candidates = [
        Path.home() / ".config" / "Logseq" / "configs.edn",
        Path.home() / "Library" / "Application Support" / "Logseq" / "configs.edn",
    ]
    for cfg in candidates:
        if not cfg.is_file():
            continue
        text = cfg.read_text(encoding="utf-8", errors="ignore")
        match = re.search(r':value\s+"([^"]+)"', text)
        if match:
            return match.group(1)
    return None


def call_logseq_api(api_url: str, token: str, method: str, args: list[Any] | None = None) -> Any:
    payload = json.dumps({"method": method, "args": args or []}).encode("utf-8")
    req = urllib.request.Request(
        api_url,
        data=payload,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def journal_day_to_iso(day_int: int) -> str:
    s = str(day_int)
    if len(s) != 8 or not s.isdigit():
        raise ValueError(f"Unexpected journal-day value: {day_int}")
    return f"{s[0:4]}-{s[4:6]}-{s[6:8]}"


def serialize_block_tree(blocks: list[dict[str, Any]], depth: int, out: list[str]) -> None:
    indent = "  " * depth
    for block in blocks:
        raw_text = (block.get("content") or block.get("title") or "").replace("\r\n", "\n").strip()
        children = block.get("children") or []

        if not raw_text and not children:
            continue

        # Clean empty lines inside a single block while preserving multiline prompts/tables
        lines = [line.rstrip() for line in raw_text.split("\n")]
        while lines and not lines[0].strip():
            lines.pop(0)
        while lines and not lines[-1].strip():
            lines.pop()

        if lines:
            out.append(f"{indent}- {lines[0]}")
            for extra in lines[1:]:
                out.append(f"{indent}  {extra}")
        elif children:
            # Structural container block with no text -> flatten children to current depth
            serialize_block_tree(children, depth, out)
            continue

        if children:
            serialize_block_tree(children, depth + 1, out)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Export Logseq journals via local HTTP API into a Daily Outline ZIP archive."
    )
    parser.add_argument(
        "--url",
        default="http://127.0.0.1:12315/api",
        help="Logseq HTTP API endpoint (default: http://127.0.0.1:12315/api)",
    )
    parser.add_argument(
        "--token",
        default=None,
        help="Logseq API bearer token (auto-detected from ~/.config/Logseq/configs.edn if omitted)",
    )
    parser.add_argument(
        "--from",
        dest="date_from",
        default=None,
        help="Start date inclusive (YYYY-MM-DD)",
    )
    parser.add_argument(
        "--to",
        dest="date_to",
        default=None,
        help="End date inclusive (YYYY-MM-DD)",
    )
    parser.add_argument(
        "--space",
        choices=["work", "life"],
        default=None,
        help="Optional prefix folder inside ZIP (work/ or life/) for auto-space import",
    )
    parser.add_argument(
        "--out",
        default="logseq-journals-export.zip",
        help="Output ZIP file path (default: ./logseq-journals-export.zip)",
    )

    args = parser.parse_args()
    token = args.token or discover_logseq_token()
    if not token:
        print(
            "Error: Could not find Logseq API token. Pass --token <TOKEN> or enable HTTP API in Logseq.",
            file=sys.stderr,
        )
        return 1

    try:
        graph = call_logseq_api(args.url, token, "logseq.App.getCurrentGraph")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(
            f"Error: Cannot reach Logseq HTTP API at {args.url} ({exc}).\n"
            "Make sure Logseq is open and HTTP API server is enabled.",
            file=sys.stderr,
        )
        return 1

    query = """
    [:find (pull ?p [:block/title :block/name :block/uuid :block/journal-day])
     :where
     [?p :block/journal-day ?d]]
    """
    rows = call_logseq_api(args.url, token, "logseq.DB.datascriptQuery", [query]) or []
    pages = [row[0] for row in rows if row and isinstance(row[0], dict) and row[0].get("journal-day")]
    pages.sort(key=lambda p: int(p["journal-day"]))

    out_path = Path(args.out).expanduser().resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    exported_days = 0
    total_lines = 0
    first_date: str | None = None
    last_date: str | None = None

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for page in pages:
            date_key = journal_day_to_iso(int(page["journal-day"]))
            if args.date_from and date_key < args.date_from:
                continue
            if args.date_to and date_key > args.date_to:
                continue

            uuid = page.get("uuid")
            if not uuid:
                continue
            tree = call_logseq_api(args.url, token, "logseq.Editor.getPageBlocksTree", [uuid]) or []
            body_lines: list[str] = []
            serialize_block_tree(tree, 0, body_lines)
            if not body_lines:
                continue

            md_content = f"# {date_key}\n\n" + "\n".join(body_lines) + "\n"
            entry_name = f"{args.space}/{date_key}.md" if args.space else f"{date_key}.md"
            zf.writestr(entry_name, md_content.encode("utf-8"))

            exported_days += 1
            total_lines += len(body_lines)
            if first_date is None:
                first_date = date_key
            last_date = date_key

    graph_name = (graph or {}).get("name", "unknown") if isinstance(graph, dict) else "unknown"
    print(f"Graph: {graph_name}")
    print(f"Exported {exported_days} journal day(s) ({total_lines} lines) -> {out_path}")
    if first_date and last_date:
        print(f"Date range: {first_date} .. {last_date}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
