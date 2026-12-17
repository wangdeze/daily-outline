import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Cloud, Download, Sparkles, X } from 'lucide-react';

interface WelcomeModalProps {
  open: boolean;
  onStartBlank: () => void;
  onConnectSync: () => void;
  onOpenDownloads?: () => void;
}

interface GuideSlide {
  id: string;
  title: string;
  description: string;
  renderIllustration: () => React.ReactNode;
}

const SLIDES: GuideSlide[] = [
  {
    id: 'outline',
    title: '顶层一键勾选，次级自由记进展',
    description:
      '只有最高级条目带单击勾选框（按 Ctrl+. 可切为纯圆点分组）；按 Tab 缩进后永远是干净圆点，适合随手记进度、纪要、多行提示词与 [命名链接](url)。',
    renderIllustration: () => (
      <svg
        viewBox="0 0 460 210"
        className="guide-svg"
        role="img"
        aria-label="大纲与顶层勾选示意图"
      >
        <rect
          x="12"
          y="10"
          width="436"
          height="190"
          rx="14"
          className="g-card"
        />
        {/* Header */}
        <text x="32" y="40" className="g-title">
          12月10日
        </text>
        <text x="108" y="40" className="g-muted">
          2026 · 周四
        </text>
        <rect x="182" y="26" width="38" height="18" rx="9" className="g-accent-soft" />
        <text x="191" y="39" className="g-accent-text">
          今天
        </text>
        <line x1="30" y1="54" x2="430" y2="54" className="g-divider" />

        {/* Row 1: checked top-level task */}
        <rect x="32" y="68" width="16" height="16" rx="4" className="g-accent-fill" />
        <path
          d="M36 76 L39 79 L44 73"
          fill="none"
          stroke="#fff"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x="58" y="81" className="g-done-text">
          早晨整理今日核心 Todo
        </text>

        {/* Row 2: open top-level task + children */}
        <rect x="32" y="100" width="16" height="16" rx="4" className="g-checkbox" />
        <text x="58" y="113" className="g-text">
          排查模块回归并验证修复方案
        </text>
        <rect x="242" y="100" width="44" height="17" rx="5" className="g-accent-soft" />
        <text x="249" y="112" className="g-accent-text">
          #核心
        </text>

        {/* Indent guide + child notes */}
        <line x1="40" y1="122" x2="40" y2="156" className="g-guide" />
        <circle cx="62" cy="133" r="2.8" className="g-dot" />
        <text x="74" y="137" className="g-subtext">
          已复现对照数据，参看
        </text>
        <text x="206" y="137" className="g-link">
          分析文档 ↗
        </text>
        <circle cx="62" cy="154" r="2.8" className="g-dot" />
        <text x="74" y="158" className="g-subtext">
          Tab 缩进为纯圆点，Shift+Enter 可行内换行写提示词
        </text>

        {/* Row 3: top-level note */}
        <circle cx="40" cy="180" r="3" className="g-dot" />
        <text x="58" y="184" className="g-text">
          明天计划
        </text>
        <text x="122" y="184" className="g-muted">
          （Ctrl+. 可把顶层切为圆点分组）
        </text>
      </svg>
    ),
  },
  {
    id: 'spaces',
    title: '工作与生活双空间物理隔离',
    description:
      '顶栏一键或 Alt+1 / Alt+2 秒切「工作」与「生活」，日历、搜索、标签与导出目录完全隔离，专注当下、互不污染。',
    renderIllustration: () => (
      <svg
        viewBox="0 0 460 210"
        className="guide-svg"
        role="img"
        aria-label="工作与生活双空间隔离示意图"
      >
        {/* Topbar mock */}
        <rect x="12" y="10" width="436" height="40" rx="11" className="g-card" />
        <rect x="26" y="19" width="22" height="22" rx="6" className="g-accent-fill" />
        <path
          d="M32 30 L36 34 L42 26"
          fill="none"
          stroke="#fff"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="60" y="18" width="110" height="24" rx="8" className="g-subtle" />
        <rect x="63" y="20" width="52" height="20" rx="6" className="g-card" />
        <text x="77" y="34" className="g-accent-text">
          工作
        </text>
        <text x="131" y="34" className="g-muted">
          生活
        </text>
        <text x="342" y="34" className="g-muted">
          Alt+1 / Alt+2
        </text>

        {/* Left Work Card */}
        <rect x="12" y="64" width="210" height="134" rx="12" className="g-card-accent" />
        <text x="28" y="88" className="g-title-sm">
          工作空间 · work/
        </text>
        <rect x="28" y="102" width="14" height="14" rx="3.5" className="g-checkbox" />
        <text x="50" y="113" className="g-subtext">
          核心模块方案评审
        </text>
        <rect x="28" y="128" width="14" height="14" rx="3.5" className="g-accent-fill" />
        <path
          d="M31.5 135 L34 137.5 L38.5 132.5"
          fill="none"
          stroke="#fff"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x="50" y="139" className="g-done-text">
          整理月度阶段总结
        </text>
        <text x="28" y="176" className="g-muted">
          公司屏幕仅展示工作流
        </text>

        {/* Right Life Card */}
        <rect x="238" y="64" width="210" height="134" rx="12" className="g-card" />
        <text x="254" y="88" className="g-title-sm">
          生活空间 · life/
        </text>
        <rect x="254" y="102" width="14" height="14" rx="3.5" className="g-checkbox" />
        <text x="276" y="113" className="g-subtext">
          晚上散步 30 分钟
        </text>
        <circle cx="261" cy="135" r="2.8" className="g-dot" />
        <text x="276" y="139" className="g-subtext">
          周末采购清单与读书摘录
        </text>
        <text x="254" y="176" className="g-muted">
          私人记录与月历独立保存
        </text>
      </svg>
    ),
  },
  {
    id: 'sync',
    title: '本地离线完备，按需同步与导入导出',
    description:
      '新设备打开即空白，绝不产生示例脏数据。无后端也可长期离线本地使用；点击顶栏状态点可随时登录同步、导入 Logseq 过往日志或导出 Markdown 备份。',
    renderIllustration: () => (
      <svg
        viewBox="0 0 460 210"
        className="guide-svg"
        role="img"
        aria-label="本地缓存、云端同步与导入导出示意图"
      >
        {/* Local client */}
        <rect x="16" y="42" width="132" height="122" rx="12" className="g-card-accent" />
        <text x="36" y="72" className="g-title-sm">
          三端本地库
        </text>
        <text x="32" y="96" className="g-subtext">
          Ubuntu · Android · Win
        </text>
        <rect x="32" y="112" width="100" height="22" rx="6" className="g-accent-soft" />
        <text x="44" y="127" className="g-accent-text">
          IndexedDB 离线
        </text>
        <text x="38" y="152" className="g-muted">
          重启不丢记录
        </text>

        {/* Arrow 1 */}
        <line x1="154" y1="103" x2="188" y2="103" className="g-arrow" />
        <polygon points="188,99 196,103 188,107" className="g-accent-fill" />

        {/* Cloud sync */}
        <rect x="200" y="42" width="116" height="122" rx="12" className="g-card" />
        <text x="220" y="72" className="g-title-sm">
          块级合并
        </text>
        <text x="215" y="96" className="g-subtext">
          弱网自动队列
        </text>
        <text x="215" y="118" className="g-subtext">
          Ctrl+S 立即同步
        </text>
        <text x="215" y="144" className="g-muted">
          冲突保留副本
        </text>

        {/* Arrow 2 */}
        <line x1="322" y1="103" x2="344" y2="103" className="g-arrow" />
        <polygon points="344,99 352,103 344,107" className="g-accent-fill" />

        {/* Import/Export */}
        <rect x="356" y="42" width="90" height="122" rx="12" className="g-card" />
        <text x="370" y="72" className="g-title-sm">
          导入导出
        </text>
        <text x="368" y="98" className="g-subtext">
          Logseq ZIP
        </text>
        <text x="368" y="120" className="g-subtext">
          MD / JSON
        </text>
        <text x="368" y="144" className="g-muted">
          纯文本可控
        </text>
      </svg>
    ),
  },
];

export const WelcomeModal: React.FC<WelcomeModalProps> = ({
  open,
  onStartBlank,
  onConnectSync,
  onOpenDownloads,
}) => {
  const [step, setStep] = useState(0);

  if (!open) return null;

  const slide = SLIDES[step];

  return (
    <div className="modal-backdrop" onClick={onStartBlank}>
      <div
        className="modal-card welcome-modal"
        role="dialog"
        aria-modal="true"
        aria-label="欢迎使用 Daily Outline"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <Sparkles size={16} />
            <h3><span>快速上手 </span>Daily Outline</h3>
          </div>
          {onOpenDownloads && (
            <button
              className="welcome-download"
              type="button"
              onClick={onOpenDownloads}
              aria-haspopup="dialog"
              aria-label="下载客户端"
            >
              <Download size={14} /> 下载
            </button>
          )}
          <button
            type="button"
            className="modal-close-btn"
            onClick={onStartBlank}
            aria-label="关闭引导"
          >
            <X size={15} />
          </button>
        </div>

        <div className="welcome-body">
          <div className="welcome-illustration">{slide.renderIllustration()}</div>

          <div className="welcome-copy">
            <h4>{slide.title}</h4>
            <p>{slide.description}</p>
          </div>

          <div className="welcome-pager">
            <button
              type="button"
              className="pager-btn"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              disabled={step === 0}
              aria-label="上一页"
            >
              <ChevronLeft size={14} />
            </button>

            <div className="pager-dots" role="tablist" aria-label="引导步骤">
              {SLIDES.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === step}
                  className={`pager-dot ${idx === step ? 'active' : ''}`}
                  onClick={() => setStep(idx)}
                  aria-label={item.title}
                />
              ))}
            </div>

            <button
              type="button"
              className="pager-btn"
              onClick={() => setStep((s) => Math.min(SLIDES.length - 1, s + 1))}
              disabled={step === SLIDES.length - 1}
              aria-label="下一页"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        <div className="modal-actions welcome-actions">
          <button type="button" className="btn-secondary" onClick={onConnectSync}>
            <Cloud size={14} />
            <span>连接云端同步</span>
          </button>
          <button type="button" className="btn-primary" onClick={onStartBlank}>
            直接开始（空白日志）
          </button>
        </div>
      </div>
    </div>
  );
};
