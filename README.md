# Daily Outline

极简、Local-First 的多端个人日志大纲（Ubuntu / Android / Web / 后续 Windows），支持 `工作 / 生活` 双空间隔离、离线 IndexedDB 缓存、块级云端增量同步与家庭服务器干净 Markdown 自动导出。

## 仓库结构

```text
daily-outline/
├── apps/
│   ├── web/        # 核心前端（Vite + React + TS + IndexedDB + SyncEngine + 移动端适配）
│   ├── desktop/    # Tauri v2 桌面壳（Ubuntu .deb，后续支持 Windows .msi）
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

# 构建 Ubuntu 桌面端 (.deb -> release/)
npm run build:deb

# 构建 Android 客户端 (.apk -> release/)
bash scripts/install-android-toolchain.sh   # 首次免 sudo 安装 JDK 21 + Android SDK 35
npm run build:apk                           # 产出 release/daily-outline-debug.apk
```

## 核心快捷键

- `Alt + 1` / `Alt + 2`：切换 `工作` / `生活` 空间
- `Ctrl + S`：立即保存并同步至家庭服务器
- 单击顶层勾选框 / `Ctrl + Enter`：切换完成状态（仅 `depth === 0` 带勾选框）
- `Ctrl + .`：顶层条目在勾选框与普通圆点间切换
- `Tab` / `Shift + Tab`：缩进为子级圆点 / 升级（手机端使用软键盘上方快捷条）
- `Shift + Enter`：行内换行
- `Alt + ↑` / `Alt + ↓`：同级上下移动
