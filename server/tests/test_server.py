from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.db import get_connection
from app.main import create_app


def make_client(tmp_path: Path, password: str = "secret123") -> tuple[TestClient, Path]:
    settings = Settings(
        data_dir=tmp_path,
        db_path=tmp_path / "outline.db",
        admin_password_hash=hash_password(password),
        allowed_origins=["http://localhost:5178"],
        env_name="test",
    )
    app = create_app(settings)
    return TestClient(app), tmp_path


def test_health_and_auth_flow(tmp_path: Path) -> None:
    client, data_dir = make_client(tmp_path)

    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True

    # Unauthorized sync rejected
    r_unauth = client.post("/api/sync", json={"deviceId": "d1", "sinceRev": 0, "changes": []})
    assert r_unauth.status_code == 401

    # Wrong password rejected
    r_bad = client.post(
        "/api/auth/login", json={"password": "wrong", "deviceName": "Laptop"}
    )
    assert r_bad.status_code == 401

    # Valid login issues bearer token
    r_ok = client.post(
        "/api/auth/login", json={"password": "secret123", "deviceName": "Ubuntu-Work"}
    )
    assert r_ok.status_code == 200
    token = r_ok.json()["token"]
    device_id = r_ok.json()["deviceId"]

    # Token works on /api/sync
    r_sync = client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {token}"},
        json={"deviceId": device_id, "sinceRev": 0, "changes": []},
    )
    assert r_sync.status_code == 200

    # Revoking token blocks further access
    conn = get_connection(data_dir / "outline.db")
    conn.execute("UPDATE device_tokens SET revoked_at = 1 WHERE id = ?", (device_id,))
    conn.close()

    r_revoked = client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {token}"},
        json={"deviceId": device_id, "sinceRev": 0, "changes": []},
    )
    assert r_revoked.status_code == 401


def test_sync_push_pull_invariant_and_clean_markdown_export(tmp_path: Path) -> None:
    client, data_dir = make_client(tmp_path)
    token = client.post(
        "/api/auth/login", json={"password": "secret123", "deviceName": "PC-1"}
    ).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Push work + life blocks, including a nested block that mistakenly claims kind='task' & done=True
    r1 = client.post(
        "/api/sync",
        headers=headers,
        json={
            "deviceId": "pc1",
            "sinceRev": 0,
            "changes": [
                {
                    "id": "b1",
                    "space": "work",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "task",
                    "done": True,
                    "collapsed": True,
                    "content": "完成同步后端 #架构",
                    "updatedAt": 1000,
                    "deletedAt": None,
                    "baseRev": 0,
                },
                {
                    "id": "b2",
                    "space": "work",
                    "dateKey": "2026-12-09",
                    "parentId": "b1",
                    "sortKey": "a0",
                    "kind": "task",
                    "done": True,
                    "collapsed": False,
                    "content": "第一行纪要\n第二行纪要",
                    "updatedAt": 1001,
                    "deletedAt": None,
                    "baseRev": 0,
                },
                {
                    "id": "l1",
                    "space": "life",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "note",
                    "done": False,
                    "collapsed": False,
                    "content": "晚上散步",
                    "updatedAt": 1002,
                    "deletedAt": None,
                    "baseRev": 0,
                },
            ],
        },
    )
    assert r1.status_code == 200
    data1 = r1.json()
    assert data1["currentRev"] == 3
    assert set(data1["acceptedIds"]) == {"b1", "b2", "l1"}

    # Check exported clean Markdown files (no <!-- collapsed=1 -->!)
    work_md = (data_dir / "work" / "2026-12-09.md").read_text(encoding="utf-8")
    assert work_md == (
        "# 2026-12-09\n\n"
        "- [x] 完成同步后端 #架构\n"
        "  - 第一行纪要\n"
        "    第二行纪要\n"
    )
    assert "<!--" not in work_md

    life_md = (data_dir / "life" / "2026-12-09.md").read_text(encoding="utf-8")
    assert life_md == "# 2026-12-09\n\n- 晚上散步\n"

    # Second device pulls from sinceRev=0 and sees normalized invariant on b2
    r2 = client.post(
        "/api/sync",
        headers=headers,
        json={"deviceId": "phone1", "sinceRev": 0, "changes": []},
    )
    remote = {b["id"]: b for b in r2.json()["remoteChanges"]}
    assert remote["b2"]["kind"] == "note"
    assert remote["b2"]["done"] is False

    # Soft-deleting the only life block removes the empty Markdown file
    r_del = client.post(
        "/api/sync",
        headers=headers,
        json={
            "deviceId": "pc1",
            "sinceRev": 3,
            "changes": [
                {
                    "id": "l1",
                    "space": "life",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "note",
                    "done": False,
                    "collapsed": False,
                    "content": "晚上散步",
                    "updatedAt": 2000,
                    "deletedAt": 2000,
                    "baseRev": 3,
                }
            ],
        },
    )
    assert r_del.status_code == 200
    assert not (data_dir / "life" / "2026-12-09.md").exists()


def test_concurrent_content_edit_preserves_older_text_as_child_note(tmp_path: Path) -> None:
    client, data_dir = make_client(tmp_path)
    token = client.post(
        "/api/auth/login", json={"password": "secret123", "deviceName": "Android"}
    ).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Initial block at rev 1
    client.post(
        "/api/sync",
        headers=headers,
        json={
            "deviceId": "devA",
            "sinceRev": 0,
            "changes": [
                {
                    "id": "x1",
                    "space": "work",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "task",
                    "done": False,
                    "collapsed": False,
                    "content": "原始任务",
                    "updatedAt": 1000,
                    "deletedAt": None,
                    "baseRev": 0,
                }
            ],
        },
    )

    # Device A updates to rev 2
    client.post(
        "/api/sync",
        headers=headers,
        json={
            "deviceId": "devA",
            "sinceRev": 1,
            "changes": [
                {
                    "id": "x1",
                    "space": "work",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "task",
                    "done": False,
                    "collapsed": False,
                    "content": "A端改后的版本",
                    "updatedAt": 2000,
                    "deletedAt": None,
                    "baseRev": 1,
                }
            ],
        },
    )

    # Device B offline with stale baseRev=1 pushes newer text
    r_cfl = client.post(
        "/api/sync",
        headers=headers,
        json={
            "deviceId": "devB",
            "sinceRev": 1,
            "changes": [
                {
                    "id": "x1",
                    "space": "work",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "task",
                    "done": False,
                    "collapsed": False,
                    "content": "B端更新的版本",
                    "updatedAt": 3000,
                    "deletedAt": None,
                    "baseRev": 1,
                }
            ],
        },
    )
    body = r_cfl.json()
    assert len(body["conflicts"]) == 1
    md = (data_dir / "work" / "2026-12-09.md").read_text(encoding="utf-8")
    assert "B端更新的版本" in md
    assert "[冲突副本] A端改后的版本" in md


def test_same_device_never_self_conflicts_even_with_stale_base_rev(tmp_path: Path) -> None:
    client, data_dir = make_client(tmp_path)
    token = client.post(
        "/api/auth/login", json={"password": "secret123", "deviceName": "Web"}
    ).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Push v1 from devA
    r1 = client.post(
        "/api/sync",
        headers=headers,
        json={
            "deviceId": "devA",
            "sinceRev": 0,
            "changes": [
                {
                    "id": "same1",
                    "space": "work",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "task",
                    "done": False,
                    "collapsed": False,
                    "content": "正在打字第一段",
                    "updatedAt": 1000,
                    "deletedAt": None,
                    "baseRev": 0,
                }
            ],
        },
    )
    assert r1.status_code == 200

    # Push v2 from the SAME devA with stale baseRev=0 -> must fast-forward with 0 conflicts
    r2 = client.post(
        "/api/sync",
        headers=headers,
        json={
            "deviceId": "devA",
            "sinceRev": 1,
            "changes": [
                {
                    "id": "same1",
                    "space": "work",
                    "dateKey": "2026-12-09",
                    "parentId": None,
                    "sortKey": "a0",
                    "kind": "task",
                    "done": False,
                    "collapsed": False,
                    "content": "正在打字第一段补充完整",
                    "updatedAt": 2000,
                    "deletedAt": None,
                    "baseRev": 0,
                }
            ],
        },
    )
    assert r2.status_code == 200
    assert r2.json()["conflicts"] == []
    md = (data_dir / "work" / "2026-12-09.md").read_text(encoding="utf-8")
    assert "正在打字第一段补充完整" in md
    assert "冲突副本" not in md

