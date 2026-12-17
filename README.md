# Daily Outline

极简、Local-First 的多端个人日志大纲（Ubuntu / Windows / Android / Web），支持 `工作 / 生活` 双空间隔离、离线 IndexedDB 缓存、块级云端增量同步与家庭服务器干净 Markdown 自动导出。

## 仓库结构

```text
daily-outline/
├── apps/
│   ├── web/        # 核心前端（Vite + React + TS + IndexedDB + SyncEngine + 移动端适配）
│   ├── desktop/    # Tauri v2 桌面壳（Ubuntu .deb，Windows .exe）
│   └── android/    # Capacitor Android 壳（.apk）
├── server/         # 家庭服务器同步后端（FastAPI + SQLite WAL + Markdown 导出 + 部署脚本）
├── scripts/        # 构建与一键部署脚本
└── docs/
    └── architecture.md
```

## 常用命令（在 `tqs-fortress` 上）

```bash
# 前端开发 & 测试 & 构建（需要 Node 22+）
npm run dev
npm test
npm run build

# 后端本地开发（独立 .dev-data 与 18787 端口，不影响生产）
bash server/scripts/dev.sh

# 一键部署到生产（更新家庭服务器后端 + 重启服务 + 推送 Web 到 myaliyun）
npm run deploy:all
npm run deploy:web      # 仅推静态前端到 myaliyun
npm run deploy:downloads # 同时发布网页和三端安装包，回读核验 SHA-256

# 构建 Ubuntu 桌面端 (.deb -> release/)
npm run build:deb

# 构建 Android 客户端 (.apk -> release/)
bash scripts/install-android-toolchain.sh   # 首次免 sudo 安装 JDK 21 + Android SDK 35
npm run build:apk                           # 产出 release/daily-outline-debug.apk
```

## 网页下载客户端

在浏览器里点顶栏的「下载客户端」或首次引导右上角的「下载」。窄屏顶栏显示下载图标。无需登录，Windows、Ubuntu 和 Android 原生应用内隐藏此入口。

在 `tqs-fortress` 的仓库根目录运行 `npm run deploy:downloads`。脚本分别从桌面配置和 Android 的 build.gradle 读取版本，检查 `release/` 中以下三个文件的名称和文件头，生成下载清单，再通过同一次 rsync 将前端和安装包传到 `myaliyun`。缺包时在上传前中止。当前桌面端 1.2.0、Android 1.1.0 使用以下文件。

| 平台 | 文件 | 说明 |
| --- | --- | --- |
| Windows x64 | `Daily-Outline_1.2.0_x64-setup.exe` | 未签名安装版 |
| Ubuntu amd64 | `daily-outline_1.2.0_amd64.deb` | DEB 安装包 |
| Android | `daily-outline-1.1.0-debug.apk` | 调试版 |

文件与清单位于站点根目录的 `downloads/` 下，知道链接的人均可下载。网页打开下载窗口时读取同源 `/downloads/manifest.json` 并检查各安装包的响应类型与长度。脚本上传后通过 HTTPS 逐个回读首页、清单和安装包，校验 SHA-256。默认使用 `https://outline.tqs.homes`，自定义站点可设置 `ALIYUN_WEB_URL`。沿用现有静态站点，无需重启后端。

后续仅更新网页仍用 `npm run deploy:web`，它和 `deploy:all` 都会保留已上传的 `downloads/`。更新安装包时先备齐各端对应版本的三个文件再执行 `npm run deploy:downloads`。旧版本链接会保留，清单只列出本次版本。安装包不会写入前端构建目录或 Git。

## Windows x64 客户端

运行 `release/Daily-Outline_1.2.0_x64-setup.exe` 安装到当前用户。开始菜单提供 `Daily Outline` 和 `Daily Outline - 随手记`。已安装 WebView2 运行时的电脑也可以直接运行 `release/daily-outline_1.2.0_x64.exe`。两个入口使用同一 Windows 用户的本地数据库，移动 EXE 文件不会带走日志。

首次启动可以直接离线记录。要与其他设备同步，点顶栏同步点 → 连接服务器，核对地址并使用主口令登录。默认设备名为 `Win-Desktop`。应用运行时用 `Ctrl+Alt+N` 唤出随手记，退出后也可以从开始菜单的随手记入口启动。使用独立 EXE 时可给快捷方式的目标添加参数 `--quick-capture`。

在 Windows x64 上准备 Node.js 22.12+、Rust stable MSVC、Visual Studio 的 C++ 桌面开发工具和 Windows SDK、WebView2 运行时。在仓库根目录运行以下 PowerShell 命令。首次构建需要联网下载依赖和 NSIS 工具。

```powershell
npm.cmd ci --prefix apps/web
npm.cmd ci --prefix apps/desktop
npm.cmd test
npm.cmd run build:windows   # 安装程序和独立 EXE 均写入 release/
```

## 核心快捷键

- `Alt + 1` / `Alt + 2`：切换 `工作` / `生活` 空间
- `Ctrl + S`：立即保存并同步至家庭服务器
- 单击顶层勾选框 / `Ctrl + Enter`：切换完成状态（仅 `depth === 0` 带勾选框）
- `Ctrl + .`：顶层条目在勾选框与普通圆点间切换
- `Tab` / `Shift + Tab`：缩进为子级圆点 / 升级（手机端使用软键盘上方快捷条）
- `Shift + Enter`：行内换行
- `Alt + ↑` / `Alt + ↓`：同级上下移动

## 桌面托盘与关闭行为

Windows 和 Ubuntu 启动后会注册托盘。首次点击窗口 × 或按 `Alt+F4`，可选「隐藏到托盘」或「直接退出」，勾选「将本次选择设为默认」后下次自动执行。点顶栏同步点 → 关闭设置，或从托盘菜单进入关闭设置，可以改为每次询问、隐藏到托盘或直接退出。偏好只存在本机，工作与生活两个空间共用。

隐藏后仍可通过应用启动器、托盘菜单的「打开 Daily Outline」恢复原窗口。Windows 单击托盘图标也能恢复，右键可打开菜单。通过托盘菜单的「随手记」、已注册的 `Ctrl+Alt+N` 或 `daily-outline --quick-capture` 可以直接记录。Ubuntu 需要桌面环境支持 AppIndicator，检测不到托盘宿主时会改为最小化到任务栏。隐藏期间已授权的本机 API 仍会运行。

「直接退出」或托盘菜单「退出 Daily Outline」会结束进程并释放快捷键和本机接口。再次打开应用可恢复使用。升级前请先退出旧版本。

## 随手记与跨日

桌面端运行时，按 `Ctrl+Alt+N` 唤出随手记，回车写入当前空间的今天，`Shift+Enter` 换行。也可以从顶栏同步点进入。Ubuntu 使用 Wayland 或快捷键冲突时，在系统设置中把自定义快捷键绑定到 `daily-outline --quick-capture`。该命令也可以冷启动应用。

打开的页面会按本地时间在午夜、重新显示或恢复焦点时更新日期卡片。只有写入内容才会产生新的日志块。

## 本机只读 API

在桌面端切到要授权的空间，点顶栏同步点 → 本机 API → 开启接口 → 复制令牌。默认关闭。开启后，桌面应用运行期间仅监听 `127.0.0.1:18789`。授权固定到开启时的空间，切换视图不会扩大范围。关闭接口即撤销令牌，切到其他空间再开启可重新授权。

本机客户端通过 HTTP GET 直接读取此设备的 IndexedDB，包含已保存但尚未同步的修改。每个请求需携带 `Authorization: Bearer <令牌>`。示例使用临时环境变量 `DAILY_OUTLINE_TOKEN`。

```sh
curl -H "Authorization: Bearer $DAILY_OUTLINE_TOKEN" http://127.0.0.1:18789/v1/skills
curl -G -H "Authorization: Bearer $DAILY_OUTLINE_TOKEN" --data-urlencode 'q=#复盘' http://127.0.0.1:18789/v1/search
```

| 路径 | 用途与参数 |
| --- | --- |
| `/v1/skills` | 查询当前授权空间和可用接口 |
| `/v1/day` | 读取 `date` 指定的日期，默认今天 |
| `/v1/range` | 按必填的 `from` 和 `to` 读取日期区间，含首尾两天 |
| `/v1/tasks` | 列出顶层任务，可选 `done=false`（默认）、`true` 或 `all` 及日期范围 |
| `/v1/search` | 按必填的 `q` 搜索正文或标签，可选日期范围 |

日期采用 `YYYY-MM-DD`。四个查询接口均支持 `limit`（默认 50，最大 200）与 `offset`（默认 0）。响应含 `space`、`items`、`total` 和 `nextOffset`，最后一页的 `nextOffset` 为 `null`。结果按日期倒序、日内大纲顺序排列，保留父子关系，忽略已删除的块，内嵌图片数据以 `[image]` 代替。

## 表格与图片

在同一条目内粘贴 Markdown 表格，或使用 `![说明](https://example.org/image.png)`。退出编辑后可横向滚动表格、单击图片放大。可直接粘贴单张不超过 1 MiB 的栅格图片，图片会作为内嵌 Markdown 随日志同步。本地路径引用只展示文件名或路径。
