#!/usr/bin/env python3
"""Generates clean forest-green rounded-square checkmark PNG icons (zero dependencies)."""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    chunk = chunk_type + data
    return struct.pack("!I", len(data)) + chunk + struct.pack("!I", zlib.crc32(chunk) & 0xFFFFFFFF)


def _dist_segment(px: float, py: float, x1: float, y1: float, x2: float, y2: float) -> float:
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def _rounded_rect_sdf(x: float, y: float, half: float, r: float) -> float:
    qx = abs(x) - (half - r)
    qy = abs(y) - (half - r)
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r


def render_icon_png(size: int, out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bg_r, bg_g, bg_b = 47, 111, 94  # #2f6f5e forest green
    raw = bytearray()
    aa = 1.2 / size

    for py in range(size):
        raw.append(0)  # filter type None
        ny = (py + 0.5) / size * 2.0 - 1.0  # [-1, 1]
        for px in range(size):
            nx = (px + 0.5) / size * 2.0 - 1.0
            # Outer rounded square
            d_outer = _rounded_rect_sdf(nx, ny, 0.90, 0.28)
            alpha_outer = max(0.0, min(1.0, 0.5 - d_outer / (2.0 * aa)))
            if alpha_outer <= 0.0:
                raw.extend((0, 0, 0, 0))
                continue

            # Inner subtle white rounded square frame
            d_box = abs(_rounded_rect_sdf(nx, ny, 0.50, 0.14)) - 0.065
            # Checkmark inside
            d_chk1 = _dist_segment(nx, ny, -0.25, 0.02, -0.05, 0.22) - 0.072
            d_chk2 = _dist_segment(nx, ny, -0.05, 0.22, 0.28, -0.18) - 0.072
            d_fg = min(d_box, d_chk1, d_chk2)

            fg_cov = max(0.0, min(1.0, 0.5 - d_fg / (2.0 * aa)))
            r = int(round(bg_r * (1.0 - fg_cov) + 255 * fg_cov))
            g = int(round(bg_g * (1.0 - fg_cov) + 255 * fg_cov))
            b = int(round(bg_b * (1.0 - fg_cov) + 255 * fg_cov))
            a = int(round(alpha_outer * 255))
            raw.extend((r, g, b, a))

    ihdr = struct.pack("!IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + _png_chunk(b"IEND", b"")
    )
    out_path.write_bytes(png)


def main() -> None:
    repo = Path(__file__).resolve().parent.parent
    tauri_icons = repo / "apps" / "desktop" / "src-tauri" / "icons"
    for name, sz in [
        ("32x32.png", 32),
        ("128x128.png", 128),
        ("128x128@2x.png", 256),
        ("icon.png", 512),
    ]:
        render_icon_png(sz, tauri_icons / name)

    # Also update Android launcher icons if android project exists
    android_res = repo / "apps" / "android" / "android" / "app" / "src" / "main" / "res"
    if android_res.is_dir():
        for folder, sz in [
            ("mipmap-mdpi", 48),
            ("mipmap-hdpi", 72),
            ("mipmap-xhdpi", 96),
            ("mipmap-xxhdpi", 144),
            ("mipmap-xxxhdpi", 192),
        ]:
            d = android_res / folder
            if d.is_dir():
                render_icon_png(sz, d / "ic_launcher.png")
                render_icon_png(sz, d / "ic_launcher_round.png")
                render_icon_png(sz, d / "ic_launcher_foreground.png")

    print("Icons generated successfully.")


if __name__ == "__main__":
    main()
