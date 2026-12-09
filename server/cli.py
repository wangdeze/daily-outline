#!/usr/bin/env python3
"""Admin CLI for Daily Outline server (password hash, devices, full Markdown export)."""
from __future__ import annotations

import argparse
import getpass
import sys
import time
from pathlib import Path

from app.auth import hash_password
from app.config import load_settings
from app.db import get_connection, init_db
from app.markdown_export import export_all_days


def cmd_hash_password(args: argparse.Namespace) -> None:
    pw = args.password or getpass.getpass("Enter master password: ")
    if not pw:
        print("Password cannot be empty", file=sys.stderr)
        sys.exit(1)
    print(hash_password(pw))


def cmd_list_devices(args: argparse.Namespace) -> None:
    cfg = load_settings(Path(args.data_dir) if args.data_dir else None)
    init_db(cfg.db_path)
    conn = get_connection(cfg.db_path)
    try:
        rows = conn.execute(
            "SELECT id, device_name, created_at, last_seen_at, revoked_at FROM device_tokens ORDER BY created_at DESC"
        ).fetchall()
        if not rows:
            print("No registered devices.")
            return
        for r in rows:
            status = "REVOKED" if r["revoked_at"] else "ACTIVE"
            print(f"{r['id']}\t{status}\t{r['device_name']}\tlast_seen={r['last_seen_at']}")
    finally:
        conn.close()


def cmd_revoke_device(args: argparse.Namespace) -> None:
    cfg = load_settings(Path(args.data_dir) if args.data_dir else None)
    init_db(cfg.db_path)
    conn = get_connection(cfg.db_path)
    try:
        now_ms = int(time.time() * 1000)
        cur = conn.execute(
            "UPDATE device_tokens SET revoked_at = ? WHERE id = ?",
            (now_ms, args.device_id),
        )
        print(f"Revoked {cur.rowcount} device(s).")
    finally:
        conn.close()


def cmd_export_all(args: argparse.Namespace) -> None:
    cfg = load_settings(Path(args.data_dir) if args.data_dir else None)
    init_db(cfg.db_path)
    conn = get_connection(cfg.db_path)
    try:
        n = export_all_days(conn, cfg.data_dir)
        print(f"Exported {n} Markdown day file(s) into {cfg.data_dir}.")
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Daily Outline Server CLI")
    parser.add_argument("--data-dir", default=None, help="Override DATA_DIR")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_hash = sub.add_parser("hash-password", help="Generate ADMIN_PASSWORD_HASH")
    p_hash.add_argument("--password", default=None)
    p_hash.set_defaults(func=cmd_hash_password)

    p_list = sub.add_parser("list-devices", help="List registered devices")
    p_list.set_defaults(func=cmd_list_devices)

    p_rev = sub.add_parser("revoke-device", help="Revoke a device token by id")
    p_rev.add_argument("device_id")
    p_rev.set_defaults(func=cmd_revoke_device)

    p_exp = sub.add_parser("export-all", help="Re-export all Markdown files")
    p_exp.set_defaults(func=cmd_export_all)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
