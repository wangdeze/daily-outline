from __future__ import annotations

from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .auth import (
    LoginRateLimiter,
    authenticate_bearer,
    issue_device_token,
    verify_password,
)
from .config import Settings, load_settings
from .db import get_connection, get_current_rev, init_db
from .sync import SyncRequest, SyncResponse, process_sync


class LoginRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)
    deviceName: str = Field(min_length=1, max_length=80)
    deviceId: str | None = Field(default=None, max_length=128)


class LoginResponse(BaseModel):
    ok: bool = True
    deviceId: str
    deviceName: str
    token: str


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or load_settings()
    init_db(cfg.db_path)

    app = FastAPI(title="Daily Outline Sync Server", version="1.0.0")
    rate_limiter = LoginRateLimiter(max_attempts=8, window_seconds=60)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    def get_auth_device(authorization: str | None = Header(default=None)) -> dict[str, str]:
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Missing bearer token")
        token = authorization[7:].strip()
        conn = get_connection(cfg.db_path)
        try:
            device = authenticate_bearer(conn, token)
        finally:
            conn.close()
        if not device:
            raise HTTPException(status_code=401, detail="Invalid or revoked token")
        return device

    @app.get("/api/health")
    def health() -> dict[str, object]:
        conn = get_connection(cfg.db_path)
        try:
            rev = get_current_rev(conn)
        finally:
            conn.close()
        return {
            "ok": True,
            "env": cfg.env_name,
            "currentRev": rev,
        }

    @app.post("/api/auth/login", response_model=LoginResponse)
    def login(body: LoginRequest, request: Request) -> LoginResponse:
        client_ip = (
            request.headers.get("X-Real-IP")
            or (request.client.host if request.client else "unknown")
        )
        if not rate_limiter.allow(client_ip):
            raise HTTPException(status_code=429, detail="Too many login attempts")

        if not cfg.admin_password_hash:
            raise HTTPException(
                status_code=503,
                detail="Server master password is not configured",
            )

        if not verify_password(body.password, cfg.admin_password_hash):
            raise HTTPException(status_code=401, detail="Invalid password")

        conn = get_connection(cfg.db_path)
        try:
            device_id, token = issue_device_token(
                conn, body.deviceName, body.deviceId
            )
        finally:
            conn.close()

        return LoginResponse(
            ok=True,
            deviceId=device_id,
            deviceName=body.deviceName.strip()[:80],
            token=token,
        )

    @app.post("/api/sync", response_model=SyncResponse)
    def sync(
        body: SyncRequest,
        device: dict[str, str] = Depends(get_auth_device),
    ) -> SyncResponse:
        conn = get_connection(cfg.db_path)
        try:
            return process_sync(conn, cfg.data_dir, body, device["device_name"])
        finally:
            conn.close()

    return app


app = create_app()
