# Daily Outline 三端独立客户端与云端同步升级方案

> 文档生成时间：2026-12-09  
> 当前代码基线：`git@github.com:wangdeze/daily-outline.git`（`main` @ `b7ce512`）  
> 目标：在保持极简大纲交互的前提下，将当前单机原型升级为 **Win / Ubuntu / Android 三端独立客户端 + 弱网离线缓存与云端合并 + `Work / Life` 双空间隔离 + `myaliyun` 网关 ↔ 家庭服务器核心主库** 的个人长期自用系统。

---

## 一、已确定的产品原则与设计共识

1. **极简大纲交互（不走回头路）**
   * **仅最高级条目（`depth === 0`）带单击勾选框**，单击直接切换 Done（可选按 `Ctrl + .` 切为纯圆点分组，例如晚上的「明天计划」）。
   * **次一级及以下（`depth >= 1`）永远是干净圆点**，无勾选框、无状态统计、无时间戳徽章，适合随时缩进记进展、会议纪要、多行提示词（`Shift + Enter` 换行）。
   * **保留迷你月历与轻 `#标签` 筛选**，不加进度条、不加完成率/节律统计、不强制“晚间顺延到明天”流程。
2. **工作与生活区分：双空间隔离（方案 1）**
   * 顶栏极简二段切换：`工作 | 生活`（桌面端快捷键 `Alt + 1` / `Alt + 2`）。
   * 数据与日历完全物理隔离，公司电脑默认停留在 `工作` 空间不暴露私人内容；后续做月度工作复盘（含 AI 读取汇总）直接读取 `work/` 目录零污染。
3. **三端独立客户端**
   * 共享同一套 **Vite + React + TypeScript** 核心前端代码（含大纲编辑器、双空间、迷你月历、IndexedDB 本地库与同步引擎）。
   * **Android 端**：采用 **Capacitor** 打包为独立 `.apk`（方案 2）。
   * **Windows / Ubuntu 端**：推荐采用 **Tauri v2** 打包轻量原生桌面客户端（备选 Electron）。
4. **弱网/离线可用 + 云端无损合并**
   * 三端全部 **Local-First**：启动 0 延迟读写本地 IndexedDB，断网照常记录与勾选；恢复网络后通过**块级增量同步（Block-Level Sync）**与家庭服务器合并，杜绝“整文件覆盖写丢另一端改动”。

---

## 二、基础设施现状与整体部署拓扑

### 2.1 `myaliyun` 实测状态（2026-12-09）
* **SSH 别名**：`myaliyun`（`iZj6ca6d2aev8gngz3tnmnZ`）
* **系统**：Ubuntu 24.04.5 LTS
* **资源**：2 核 CPU / **1.6 GiB 内存**（已用 ~749 MiB，可用 ~863 MiB，无 Swap）/ 40 GiB 系统盘（剩余 34 GiB）
* **现有服务**：
  * `nginx/1.24.0 (Ubuntu)`（已配置 `tqs.homes` 系列子域名与 HTTPS，如 `https://attendance.tqs.homes/` 已验证连通）
  * `127.0.0.1:8000`（eventernote gunicorn）
  * `127.0.0.1:8001`（seiyougacya uvicorn）
* **当前隧道状态**：尚未安装/运行 frp、WireGuard 或 Tailscale。

> **架构判断**：`myaliyun` 剩余内存仅 ~860 MiB，不适合承载重型数据库或大内存应用，但作为 **Nginx HTTPS 入口 + 内核态隧道转发网关** 几乎零开销；核心服务、SQLite 主库与 Markdown 持久化全部放在**家庭服务器**最稳妥。

### 2.2 目标部署拓扑图

```text
┌─────────────────────────────────────────────────────────────────────┐
│                        三端独立客户端（同一套 React 前端）               │
│   Windows (Tauri)        Ubuntu (Tauri)         Android (Capacitor) │
│   └─ IndexedDB 本地完整镜像 + Outbox 离线队列（弱网/断网照常编辑）     │
└─────────────────────────────────┬───────────────────────────────────┘
                                  │ HTTPS (https://outline.tqs.homes/api/sync)
                                  │ Authorization: Bearer <token>
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│               阿里云服务器 myaliyun (2C / 1.6G / tqs.homes)           │
│   Nginx (443 TLS 终结) ──▶ 反代至隧道内网地址 (如 10.66.0.2:8787)      │
│   WireGuard / frps (仅监听私密隧道，零业务落盘，内存占用 < 15MB)       │
└─────────────────────────────────┬───────────────────────────────────┘
                                  │ 加密私密隧道（家庭服务器主动向外建连）
                                  │ 家庭网络无需公网 IP，不对外暴露任何端口
                                  ▼
┌─────────────────────────────────────────────────────────────────────┐
│                      私有家庭服务器（核心真相源）                      │
│   daily-outline-server (Python FastAPI 或 Go，单进程 ~30MB 内存)      │
│     ├── SQLite (outline.db)：块级结构化主库 + 同步游标 + 冲突处理       │
│     └── Markdown 镜像导出器（每次同步自动刷盘）                        │
│           ├── /data/daily-outline/work/YYYY-MM-DD.md                │
│           └── /data/daily-outline/life/YYYY-MM-DD.md                │
│     └── Cron 定时任务：每日自动 git commit 本地历史快照 / 异地备份     │
└─────────────────────────────────────────────────────────────────────┘
```

### 2.3 `myaliyun` ↔ 家庭服务器隧道选型建议
* **首选：WireGuard**
  * 内核级实现，对 `myaliyun` 几乎 **0 内存消耗**，延迟极低、断线自动重连（配置 `PersistentKeepalive = 25` 穿透家庭 NAT）。
  * 固定分配私网地址：例如 `myaliyun = 10.66.0.1/24`，`家庭服务器 = 10.66.0.2/24`。
  * 家庭服务器上的同步后端仅监听 `10.66.0.2:8787`，家庭防火墙只允许来自 `10.66.0.1` 的 `8787` 访问，彻底做到“仅有限暴露给 `myaliyun`”。
* **备选：frp（`frps` 在 `myaliyun`，`frpc` 在家庭服务器）**
  * 若家庭网络 UDP 限速/丢包严重，可选 `frp` 走 TCP + TLS 双向认证，将家庭服务的 `127.0.0.1:8787` 映射到 `myaliyun` 的 `127.0.0.1:8787`（注意 `frps` 的 `proxy_bind_addr` 绑定 `127.0.0.1`，绝不绑定 `0.0.0.0`）。

---

## 三、核心数据模型与 `Work / Life` 双空间设计

### 3.1 为什么底层主库用 SQLite + 自动导出 Markdown？
* **同步阶段必须用结构化块（SQLite）**：支持原子事务、单块粒度合并、软删除墓碑、增量游标查询（`WHERE server_rev > ?`），彻底解决弱网冲突。
* **消费阶段保留纯文本 Markdown**：每次某 `(space, date)` 发生同步写入后，服务端在后台事务末尾将该天的树重新渲染为标准 Markdown 覆盖写入磁盘：
  * `data/work/2026-12-09.md`
  * `data/life/2026-12-09.md`
* 这样既享受数据库级同步的可靠性，又保留了纯文本可读性（方便直接交给 AI 做月度总结或 Git 备份）。

### 3.2 服务端 SQLite 表结构设计

```sql
-- 1. 核心块表（Work / Life 共表，通过 space 严格隔离）
CREATE TABLE blocks (
  id           TEXT PRIMARY KEY,               -- 客户端生成 ULID/UUID
  space        TEXT NOT NULL CHECK (space IN ('work', 'life')),
  date_key     TEXT NOT NULL,                  -- 'YYYY-MM-DD'
  parent_id    TEXT,                           -- NULL 表示顶层(depth=0)；非 NULL 表示嵌套子级
  sort_key     TEXT NOT NULL,                  -- 分数索引字符串 (Fractional Indexing)，决定同级顺序
  kind         TEXT NOT NULL CHECK (kind IN ('task', 'note')),
  done         INTEGER NOT NULL DEFAULT 0,     -- 仅 parent_id IS NULL 且 kind='task' 有效
  collapsed    INTEGER NOT NULL DEFAULT 0,
  content      TEXT NOT NULL DEFAULT '',
  updated_at   INTEGER NOT NULL,               -- 客户端/服务端校正后的毫秒时间戳
  deleted_at   INTEGER,                        -- 非 NULL 表示软删除墓碑（tombstone）
  server_rev   INTEGER NOT NULL                -- 全局单调递增同步版本号，用于增量 pull
);

CREATE INDEX idx_blocks_space_date ON blocks(space, date_key);
CREATE INDEX idx_blocks_server_rev ON blocks(server_rev);

-- 2. 全局单调递增版本计数器
CREATE TABLE sync_meta (
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO sync_meta(key, value) VALUES ('current_rev', 0);

-- 3. 设备与 Token 表（支持按设备独立吊销，丢手机时可一键踢下线）
CREATE TABLE device_tokens (
  id           TEXT PRIMARY KEY,
  device_name  TEXT NOT NULL,                  -- e.g. "Ubuntu-Work", "Win-Home", "Pixel-Android"
  token_hash   TEXT NOT NULL UNIQUE,           -- SHA-256(token)
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at   INTEGER
);
```

### 3.3 层次不变量（延续当前极简规则）
服务端和客户端同时强制约束：
* 若 `parent_id IS NOT NULL`（即次一级及以下），强制 `kind = 'note'`、`done = 0`。
* 仅 `parent_id IS NULL`（最高级）允许 `kind = 'task'` 与 `done = 1`。
* 同级排序采用 **Fractional Indexing**（如 npm 包 `fractional-indexing` 或 30 行自实现）：
  * 初始顺序 `"a0"`, `"a1"`, `"a2"`；
  * 在 `"a0"` 和 `"a1"` 中间插入新行生成 `"a0V"`；
  * 两端离线各自在不同位置插入新行，合并后顺序天然不冲突。

---

## 四、弱网本地缓存与云端块级合并协议（核心）

### 4.1 三端统一的本地存储（IndexedDB）
替换当前的 `localStorage` + Vite 中间件，三端前端统一使用 **IndexedDB**（推荐用轻量库 `idb` 或 `dexie`）作为本地唯一读写库：

1. `blocks` 表：镜像服务端结构，额外存一个 `baseRev`（上次与服务端同步成功时的 `server_rev`）。
2. `outbox` 表：按 `blockId` 去重保存本地尚未推送成功的待同步记录（`{ blockId, baseRev, patch, clientUpdatedAt }`）。
3. `kv` 表：保存 `lastServerRev`、`currentSpace`（`'work' | 'life'`）、`serverUrl`（默认 `https://outline.tqs.homes`）、`deviceId`、已登录 Token（Android/桌面端优先存原生安全存储）。

**编辑体验保证**：
* 用户输入任何字符、勾选方框、`Tab` 缩进 → **立即更新内存 React 状态 + 写入 IndexedDB `blocks` 与 `outbox`**（0ms 网络依赖）。
* 后台同步器防抖 `1.5s` 发起一次 `POST /api/sync`；若当前离线或弱网超时，**不弹打扰框**，仅顶栏小圆点显示柔和的「待同步（离线缓存中）」，等网络恢复自动续传。

### 4.2 单接口增量同步协议：`POST /api/sync`

一次 HTTP 往返同时完成 **Push 本地脏块 + Pull 远端增量**，非常适合弱网与移动网络：

**Request**
```json
{
  "deviceId": "dev_android_01",
  "sinceRev": 142,
  "changes": [
    {
      "id": "01J...",
      "space": "work",
      "dateKey": "2026-12-09",
      "parentId": null,
      "sortKey": "a1",
      "kind": "task",
      "done": true,
      "collapsed": false,
      "content": "排查核心回归指标",
      "updatedAt": 1796818200000,
      "deletedAt": null,
      "baseRev": 140
    }
  ]
}
```

**Response**
```json
{
  "ok": true,
  "currentRev": 146,
  "acceptedIds": ["01J..."],
  "conflicts": [
    {
      "originalBlockId": "01J...",
      "conflictCopyId": "01K..."
    }
  ],
  "remoteChanges": [
    {
      "id": "01K...",
      "space": "work",
      "dateKey": "2026-12-09",
      "parentId": "01J...",
      "sortKey": "z0",
      "kind": "note",
      "done": false,
      "collapsed": false,
      "content": "[同步冲突副本 · Ubuntu-Work] 排查核心回归指标（含补充说明）",
      "updatedAt": 1796818195000,
      "deletedAt": null,
      "serverRev": 146
    }
  ]
}
```

### 4.3 服务端合并规则（确定性 + 零丢字）

服务端在单个 SQLite 事务中逐条处理 `changes`：

| 场景 | 判断条件 | 合并策略 |
| :--- | :--- | :--- |
| **新增块** | 服务端不存在该 `id` | 直接插入，分配新的 `server_rev = ++current_rev` |
| **正常更新（无并发冲突）** | `incoming.baseRev >= existing.server_rev` | 直接更新，分配新的 `server_rev` |
| **不同字段/相同内容并发修改** | `baseRev < existing.server_rev` 但 `content` 相同（例如一端改文字、一端仅勾了 `done` 或改了 `collapsed`） | 字段级融合：保留最新文字 + 合并 `done`（以最新 `updated_at` 为准），不产生冲突副本 |
| **同一块正文并发冲突** | `baseRev < existing.server_rev` 且 `incoming.content !== existing.content` | **不丢任何一端文字**：按 `updated_at` 较新的一方保留为主块 `content`，将较旧一方的文本自动创建为一条子级 `note` 块（`parent_id = block.id`，前缀 `[同步冲突副本]`），并下发给两端让用户顺手清理 |
| **删除 vs 修改冲突** | 一端离线删除（`deletedAt != null`），另一端离线修改了内容 | 若修改时间晚于删除时间，复活该块保留内容；否则保留软删除（墓碑保留至少 90 天后再清理） |

### 4.4 同步触发时机
1. App 启动完成本地首屏渲染后立即触发一次。
2. 本地编辑写入 `outbox` 后防抖 `1.5s` 触发。
3. 浏览器/App 切回前台（`visibilitychange` / Capacitor `appStateChange`）立即触发。
4. 网络状态从离线变为在线（`window.online` / Capacitor `Network` 插件）立即触发。
5. 前台活跃状态下每 `60s` 低频兜底拉取一次。
6. 顶栏状态点支持**点击手动立即同步**，同时查看「待同步条数 / 上次同步时间」。

---

## 五、鉴权、安全与 `myaliyun` Nginx 配置方案

### 5.1 鉴权设计
* 不直接复用浏览器 Basic Auth（对独立 App 与移动端持久化体验差），改用轻量化 **Bearer Token**：
  * 家庭服务器 `.env` 配置一个主登录口令（`ADMIN_PASSWORD_HASH`）。
  * 新设备首次打开客户端时，输入服务器地址（默认预填 `https://outline.tqs.homes`）、设备名（如 `Ubuntu-公司` / `Android`）与主口令，调用 `POST /api/auth/login` 签发该设备专属的长效高熵随机 Token（存入 `device_tokens` 哈希表）。
  * 客户端将其存入安全存储（Android 用 Capacitor Preferences/SecureStorage，Tauri 用系统 Keyring 或受保护本地文件），后续所有请求携带 `Authorization: Bearer <token>`。
  * 万一某台设备丢失，在家庭服务器删掉或标记 `revoked_at` 即可单端吊销，不影响其他设备。

### 5.2 `myaliyun` Nginx 站点配置示例（`outline.tqs.homes`）
沿用 `myaliyun` 现有 Nginx + Certbot HTTPS 体系，新建 `/etc/nginx/sites-available/outline.tqs.homes`：

```nginx
server {
    listen 80;
    server_name outline.tqs.homes;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name outline.tqs.homes;

    # 使用 certbot --nginx -d outline.tqs.homes 自动签发
    ssl_certificate     /etc/letsencrypt/live/outline.tqs.homes/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/outline.tqs.homes/privkey.pem;

    add_header X-Content-Type-Options nosniff always;
    client_max_body_size 5m;

    # 仅转发 /api/ 到私密隧道后的家庭服务器（独立客户端自带静态前端，也可顺带托管 Web 兜底）
    location /api/ {
        proxy_pass http://10.66.0.2:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 5s;
        proxy_read_timeout 20s;
    }
}
```

> **CORS 说明**：Tauri（`tauri://localhost` / `http://tauri.localhost`）和 Capacitor（`https://localhost` / `capacitor://localhost`）发请求时会带特定 `Origin`，家庭服务器后端配置显式允许这几个原生壳 Origin 即可，无需放开 `*`。

---

## 六、三端独立客户端工程结构与适配要点

建议把现有 `daily-outline` 升级为清晰的 **Monorepo 单仓结构**（前端代码 100% 共享）：

```text
daily-outline/
├── apps/
│   ├── web/                # 当前 Vite + React + TS 核心前端（100% 共享 UI 与同步引擎）
│   ├── desktop/            # Tauri v2 壳（打包 Windows .msi/.exe 与 Ubuntu .deb/.AppImage）
│   └── android/            # Capacitor 壳（打包 Android .apk）
├── server/                 # 家庭服务器同步后端（FastAPI + SQLite + Markdown 导出器）
│   ├── app/
│   │   ├── main.py
│   │   ├── db.py
│   │   ├── sync.py         # 块级合并与冲突处理引擎
│   │   ├── markdown_export.py
│   │   └── auth.py
│   └── systemd/            # 家庭服务器守护进程配置 & 自动 git 备份脚本
└── docs/                   # 架构与同步协议文档
```

### 6.1 Android 端（Capacitor）专项适配清单
1. **解决手机没有 `Tab` / `Shift+Tab` 的核心痛点**：
   * 监听软键盘弹出（`visualViewport` / Capacitor Keyboard 插件），在输入法上方贴合一条 **36px 极简工具条**，仅放 4 个高频按钮：
     * `→ 缩进`（降为子级圆点）
     * `← 升级`（升回顶层勾选框）
     * `☑ / •`（仅顶层可用：切换勾选框与纯圆点）
     * `✓ 收起键盘`
2. **触控与小屏布局**：
   * 宽度 `< 900px` 时隐藏右侧边栏，顶栏加一个日历图标按钮，点击以底部抽屉（Bottom Sheet）形式弹出迷你月历与 `#标签`。
   * 顶层勾选框视觉保持 `18×18px`，但点击热区扩大到 `34×34px`（用透明 padding 实现），单手拇指误触率为零。
3. **构建与发版**：
   * 在 Ubuntu 装好 Android SDK / JDK 17 后，一条脚本即可完成：`npm run build && npx cap sync android && cd android && ./gradlew assembleRelease`，生成签名 APK 直接发到手机安装。

### 6.2 Windows / Ubuntu 端（Tauri v2）专项适配清单
* **为什么优先选 Tauri v2**：
  * 安装包约 5~10 MB（Electron 约 100+ MB），内存占用几十 MB，启动极快。
  * Ubuntu 可直接输出 `.deb` 安装包（`dpkg -i` 安装后自动维护标准 `/usr/share/applications/` 图标，彻底告别 AppImage 更新导致桌面图标失效的问题）。
  * Windows 可通过 GitHub Actions 免费构建 `.msi` / `.exe` 安装包（哪怕你在 Ubuntu 上开发，push tag 就能自动产出 Windows + Ubuntu 双端包！）。
* **桌面增强体验（可选，保持克制）**：
  * 记住窗口大小位置、系统托盘常驻、自定义全局快捷键一键唤出/隐藏窗口。

---

## 七、分阶段落地路线图（推荐顺序）

为了每一步都能马上用起来、避免一口气铺太大摊子，建议拆成 **4 个独立可验收的 Phase**：

### Phase 1：前端升级双空间 + IndexedDB 本地库（约 1~2 晚）
* [ ] 引入 `space: 'work' | 'life'`，顶栏新增极简 `工作 | 生活` 切换与 `Alt+1/2` 快捷键。
* [ ] 把块树结构改为支持扁平化 `parentId + sortKey (Fractional Indexing)` 与软删除墓碑，保持现有交互手感 100% 不变。
* [ ] 接入本地 IndexedDB（`blocks` + `outbox` + `kv`），实现完全离线本地读写，并补充单元测试覆盖块级合并与排序逻辑。

### Phase 2：家庭服务器后端 + `myaliyun` 隧道联调（约 1~2 晚）
* [ ] 在家庭服务器实现同步后端（推荐 **Python FastAPI + SQLite**，与你 `myaliyun` 现有技术栈一致，或 Go 单文件），提供：
  * `POST /api/auth/login`
  * `POST /api/sync`
  * `GET /api/health`
* [ ] 实现每次同步后的 `data/{work,life}/YYYY-MM-DD.md` 自动刷盘导出 + 每日定时 `git commit` 备份脚本。
* [ ] 打通 `家庭服务器 ↔ myaliyun` 的 WireGuard（或 frp）私密隧道。
* [ ] 在 `myaliyun` 配置 `outline.tqs.homes` Nginx 反代与 Let's Encrypt HTTPS 证书，完成桌面浏览器跨公网同步验证 + 断网模拟冲突合并测试。

### Phase 3：Android 独立客户端（Capacitor）（约 1 晚）
* [ ] 补齐移动端响应式单栏布局、底部月历抽屉、软键盘上方极简辅助栏（缩进/升级/切换/收起）。
* [ ] 初始化 Capacitor Android 工程，接入 `Keyboard` / `Network` / `App` 插件。
* [ ] 打包 Release APK 装机实测：飞行模式记录 → 恢复 4G/Wi-Fi 自动同步 → 与电脑端并发编辑同一天验证无损合并。

### Phase 4：Windows & Ubuntu 独立桌面端（Tauri v2）（约 1 晚）
* [ ] 初始化 Tauri v2 壳，指向共享 `apps/web/dist`。
* [ ] Ubuntu 本地打包 `.deb` 安装体验。
* [ ] 配置 GitHub Actions 自动构建 Windows `.msi` 与 Ubuntu `.deb`（可选顺带自动打 Android APK），后续更新只需打一个 Git Tag。

---

## 八、回家开干前的快速确认清单

回家查看家庭服务器时，顺手确认这 4 项即可直接进入 Phase 1 & Phase 2：

1. **家庭服务器系统与架构**：OS 版本（如 Ubuntu / Debian / TrueNAS）、CPU 架构（x86_64 还是 ARM64）以及计划存放数据的绝对路径（例如 `/srv/daily-outline/data`）。
2. **隧道偏好**：优先试 **WireGuard**（需在阿里云安全组放行一个 UDP 端口如 `51820`）还是 **frp over TLS**（放行一个 TCP 端口）。
3. **DNS 解析**：在阿里云 DNS 为 `outline.tqs.homes` 添加一条 A 记录指向 `myaliyun` 公网 IP。
4. **后端语言确认**：确认家庭服务器后端用 **Python FastAPI**（开发最快、生态熟）还是 **Go**（零运行时依赖、单二进制）。
