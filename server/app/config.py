from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_ALLOWED_ORIGINS = [
    "https://outline.tqs.homes",
    "http://localhost:5178",
    "http://127.0.0.1:5178",
    "http://localhost",
    "https://localhost",
    "capacitor://localhost",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
]


def load_dotenv_file(env_path: Path) -> None:
    """Minimal .env loader (does not override already-set environment variables)."""
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    db_path: Path
    admin_password_hash: str
    allowed_origins: list[str]
    env_name: str


def load_settings(data_dir_override: Path | None = None) -> Settings:
    env_file = os.environ.get("DAILY_OUTLINE_ENV_FILE")
    if env_file:
        load_dotenv_file(Path(env_file))

    raw_data_dir = (
        str(data_dir_override)
        if data_dir_override is not None
        else os.environ.get("DAILY_OUTLINE_DATA_DIR", ".dev-data")
    )
    data_dir = Path(raw_data_dir).expanduser().resolve()

    # Also auto-load {data_dir}/.env if present
    load_dotenv_file(data_dir / ".env")

    db_path = data_dir / "outline.db"
    admin_password_hash = os.environ.get("ADMIN_PASSWORD_HASH", "").strip()

    extra_origins = os.environ.get("ALLOWED_ORIGINS", "").strip()
    if extra_origins:
        origins = [o.strip() for o in extra_origins.split(",") if o.strip()]
    else:
        origins = list(DEFAULT_ALLOWED_ORIGINS)

    env_name = os.environ.get("DAILY_OUTLINE_ENV", "dev").strip()

    return Settings(
        data_dir=data_dir,
        db_path=db_path,
        admin_password_hash=admin_password_hash,
        allowed_origins=origins,
        env_name=env_name,
    )
