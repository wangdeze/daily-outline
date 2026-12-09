# Daily Outline

极简、Local-First 的三端个人日志大纲（Windows / Ubuntu / Android），支持 `工作 / 生活` 双空间隔离、离线 IndexedDB 缓存与块级云端增量同步。

## 仓库结构

```text
daily-outline/
├── apps/
│   ├── web/        # 核心前端（Vite + React + TS + IndexedDB + SyncEngine）
│   ├── desktop/    # (Phase 4) Tauri v2 桌面壳（Windows / Ubuntu）
│   └── android/    # (Phase 3) Capacitor Android 壳
├── server/         # (Phase 2) 家庭服务器同步后端（FastAPI + SQLite + Markdown 导出）
└── docs/
    └── architecture.md
```

## 快速启动（开发）

需要 Node.js 22+（在 `tqs-fortress` 上位于 `~/.nvm/versions/node/v22.23.2/bin`）：

```bash
npm run dev      # 启动本地前端 (http://localhost:5178)
npm test         # 运行单元测试 (Vitest + fake-indexeddb)
npm run build    # 类型检查并构建 apps/web/dist
```

## 核心快捷键

- `Alt + 1` / `Alt + 2`：切换 `工作` / `生活` 空间
- 单击顶层勾选框 / `Ctrl + Enter`：切换完成状态（仅 `depth === 0` 带勾选框）
- `Ctrl + .`：顶层条目在勾选框与普通圆点间切换
- `Tab` / `Shift + Tab`：缩进为子级圆点 / 升级
- `Shift + Enter`：行内换行
- `Alt + ↑` / `Alt + ↓`：同级上下移动
