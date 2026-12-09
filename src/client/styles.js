/**
 * 御书房 / 总经办（@local/dsh-neige）样式表：
 * - 普通工作台界面严格遵循 @deepseek-ai/dsh-client-ui-theme 契约，全部消费 --dsw-alias-* / --dsw-specific-* / --dsw-elevation-*，自动跟随亮暗与第三方皮肤；
 * - 独立「像素殿 / 像素厅」Canvas HUD 与局部二次皮肤预设（data-px-theme）使用与像素画布色温对齐的独立调色板，仅作用于 .ng-iso-* 与 .ng-px-dock 局部子树；
 * - 胶囊/圆点配 corner-shape: round 适配全局 superellipse(1.5)，不覆写全局滚动条。
 */
NeigeClient.CSS = `
.ng-root {
  --ng-bg: var(--dsw-alias-bg-base);
  --ng-sidebar: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1));
  --ng-surface: var(--dsw-alias-bg-layer-1);
  --ng-surface-2: var(--dsw-alias-bg-layer-2);
  --ng-card: var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-1));
  --ng-card-hover: var(--dsw-alias-card-fill-hover, var(--dsw-alias-bg-layer-2));
  --ng-hover: var(--dsw-alias-interactive-bg-hover);
  --ng-active: var(--dsw-alias-interactive-bg-active);
  --ng-line: var(--dsw-alias-border-l1);
  --ng-line-2: var(--dsw-alias-border-l2);
  --ng-line-3: var(--dsw-alias-border-l3, var(--dsw-alias-border-l2));
  --ng-text: var(--dsw-alias-label-primary);
  --ng-muted: var(--dsw-alias-label-secondary);
  --ng-tertiary: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  --ng-accent: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
  --ng-accent-soft: color-mix(in srgb, var(--ng-accent) 12%, transparent);
  --ng-accent-border: color-mix(in srgb, var(--ng-accent) 36%, var(--ng-line-2));
  --ng-primary-fill: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary));
  --ng-primary-hover: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary));
  --ng-primary-text: var(--dsw-alias-label-primary-foreground);
  --ng-on-color: var(--dsw-alias-label-on-color);
  --ng-idle: var(--dsw-alias-state-idle-primary);
  --ng-ok: var(--dsw-alias-state-success-primary);
  --ng-warn: var(--dsw-alias-state-warn-primary);
  --ng-err: var(--dsw-alias-state-error-primary);
  --ng-radius-xs: var(--dsw-radius-xs, 4px);
  --ng-radius-sm: var(--dsw-radius-sm, 8px);
  --ng-radius-md: var(--dsw-radius-md, 12px);
  --ng-radius-lg: var(--dsw-radius-lg, 16px);
  color: var(--ng-text);
  font-family: var(--dsw-font-family);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
  min-width: 0;
}
.ng-root *, .ng-root *::before, .ng-root *::after { box-sizing: border-box; }
.ng-root button, .ng-root input, .ng-root textarea, .ng-root select { font: inherit; color: inherit; }
.ng-root button { cursor: pointer; }
.ng-root button:disabled { opacity: .42; cursor: not-allowed; }

/* 主工作台外壳 */
.ng-shell {
  height: 100%; width: 100%; min-height: 0; min-width: 0;
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--ng-bg);
}
.ng-topbar {
  height: 48px; flex: none; display: flex; align-items: center; gap: 10px;
  padding: 0 18px; border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line-2);
  background: var(--ng-bg);
}
.ng-brand { display: flex; align-items: center; gap: 8px; flex: none; padding-right: 6px; }
.ng-brand-name { font-size: 14px; font-weight: 600; letter-spacing: .01em; white-space: nowrap; }
.ng-tabs { display: flex; align-items: center; gap: 4px; height: 100%; }
.ng-tab {
  position: relative; height: 30px; padding: 0 11px; background: transparent; border: 0;
  border-radius: 15px; corner-shape: round; color: var(--ng-tertiary);
  display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; white-space: nowrap;
  transition: color var(--ds-transition-duration-fast, .1s), background var(--ds-transition-duration-fast, .1s);
}
.ng-tab:hover { color: var(--ng-text); background: var(--ng-hover); }
.ng-tab.active { color: var(--ng-text); background: var(--ng-active); font-weight: 600; }
.ng-tab-cnt {
  font: 500 11px/1 var(--ds-font-family-code); font-variant-numeric: tabular-nums;
  padding: 2px 6px; border-radius: 999px; corner-shape: round;
  background: var(--ng-hover); color: var(--ng-muted);
}
.ng-tab-cnt.err { background: color-mix(in srgb, var(--ng-err) 15%, transparent); color: var(--ng-err); }
.ng-tab-cnt.warn { background: color-mix(in srgb, var(--ng-warn) 18%, transparent); color: var(--ng-warn); }
@keyframes ng-attn-breathe {
  0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ng-warn) 45%, transparent); transform: scale(1); }
  50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--ng-warn) 0%, transparent); transform: scale(1.04); }
}
.ng-attn-pulse { animation: ng-attn-breathe 1.8s ease-in-out infinite; font-weight: 600; }
.ng-sidebar-attn-dot {
  position: absolute; top: -2px; right: -3px; width: 8px; height: 8px; border-radius: 50%;
  background: var(--dsw-alias-state-error-primary, #e5484d);
  box-shadow: 0 0 0 2px var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1, #18181b));
  animation: ng-attn-breathe 1.6s ease-in-out infinite;
}
.ng-top-right { margin-left: auto; display: flex; align-items: center; gap: 6px; }
.ng-summary { font-size: 12px; color: var(--ng-tertiary); white-space: nowrap; font-variant-numeric: tabular-nums; margin-right: 6px; }
.ng-icon-btn {
  width: 30px; height: 30px; display: grid; place-items: center; padding: 0;
  border: 0; border-radius: var(--ng-radius-sm);
  background: transparent; color: var(--ng-muted);
  transition: background var(--ds-transition-duration-fast, .1s), color var(--ds-transition-duration-fast, .1s);
}
.ng-icon-btn:hover { background: var(--ng-hover); color: var(--ng-text); }

.ng-body-grid {
  flex: 1; min-height: 0; min-width: 0; position: relative;
  display: flex; flex-direction: row; overflow: hidden;
}
.ng-stage {
  flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; position: relative;
  background: var(--ng-bg);
}
.ng-chat-host {
  flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; overflow: hidden;
}
.ng-chat-host[data-hidden="true"] { display: none; }
.ng-view-scroll {
  flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable;
  padding: 20px 26px 36px;
}

/* 通用排版与工具类 */
.ng-stack { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.ng-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.ng-grow { flex: 1; min-width: 0; }
.ng-muted { color: var(--ng-muted); font-size: 12px; }
.ng-err-text { color: var(--ng-err); }
.ng-mono { font-family: var(--ds-font-family-code); font-variant-numeric: tabular-nums; }
.ng-truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ng-code {
  font: 11.5px/1.45 var(--ds-font-family-code); padding: 1px 6px; border-radius: var(--ng-radius-xs);
  background: var(--dsw-alias-markdown-inline-code, var(--ng-surface-2));
  color: var(--ng-muted);
}

/* 工具条与表单控件（对齐原生输入材质） */
.ng-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.ng-toolbar-left, .ng-toolbar-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.ng-input, .ng-select, .ng-textarea {
  border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-sm);
  background: var(--dsw-specific-input-major, var(--ng-surface)); color: var(--ng-text);
  padding: 5px 10px; min-height: 32px; font-size: 12.5px; max-width: 100%; outline: none;
  transition: border-color var(--ds-transition-duration-fast, .1s), box-shadow var(--ds-transition-duration-fast, .1s);
}
.ng-input::placeholder, .ng-textarea::placeholder { color: var(--ng-tertiary); }
.ng-input:hover, .ng-select:hover, .ng-textarea:hover { border-color: var(--ng-line-3); }
.ng-input:focus, .ng-select:focus, .ng-textarea:focus {
  border-color: var(--ng-accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ng-accent) 18%, transparent);
}
.ng-input-sm { min-height: 28px; padding: 4px 9px; font-size: 12px; }
.ng-textarea { width: 100%; min-height: 78px; resize: vertical; line-height: 1.6; }

/* 按钮体系（严格采用 DSH 原生主/次/幽灵色配对，确保亮/暗及任意皮肤高对比度） */
.ng-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-sm);
  background: var(--dsw-alias-button-floating-fill, var(--ng-surface)); color: var(--ng-text);
  padding: 0 12px; height: 32px; font-size: 12.5px; font-weight: 500; white-space: nowrap;
  transition: background var(--ds-transition-duration-fast, .1s), border-color var(--ds-transition-duration-fast, .1s);
}
.ng-btn:hover:not(:disabled) { background: var(--dsw-alias-button-floating-hover, var(--ng-hover)); border-color: var(--ng-line-3); }
.ng-btn.primary {
  border-color: transparent;
  background: var(--ng-primary-fill);
  color: var(--ng-primary-text);
  font-weight: 500;
}
.ng-btn.primary:hover:not(:disabled) { background: var(--ng-primary-hover); }
.ng-btn.danger {
  border-color: color-mix(in srgb, var(--ng-err) 35%, transparent);
  color: var(--ng-err);
  background: var(--dsw-alias-interactive-bg-hover-danger, color-mix(in srgb, var(--ng-err) 8%, transparent));
}
.ng-btn.danger:hover:not(:disabled) { background: color-mix(in srgb, var(--ng-err) 16%, transparent); }
.ng-btn.ghost { border-color: transparent; background: transparent; color: var(--ng-muted); }
.ng-btn.ghost:hover:not(:disabled) { background: var(--ng-hover); color: var(--ng-text); }
.ng-btn.sm { height: 28px; padding: 0 10px; font-size: 12px; border-radius: var(--ng-radius-sm); }
.ng-link {
  background: none; border: 0; padding: 3px 6px; border-radius: var(--ng-radius-xs);
  color: var(--ng-muted); font-size: 12px; white-space: nowrap;
  transition: color var(--ds-transition-duration-fast, .1s), background var(--ds-transition-duration-fast, .1s);
}
.ng-link:hover { color: var(--ng-text); background: var(--ng-hover); }

/* 筛选胶囊与状态标签（配 corner-shape: round 防止 superellipse 压扁） */
.ng-pill {
  display: inline-flex; align-items: center; gap: 4px; height: 28px;
  border: 0; border-radius: 14px; corner-shape: round;
  background: transparent; color: var(--ng-tertiary);
  padding: 0 11px; font-size: 12.5px; font-weight: 500; white-space: nowrap;
  transition: background var(--ds-transition-duration-fast, .1s), color var(--ds-transition-duration-fast, .1s);
}
button.ng-pill:hover { background: var(--ng-hover); color: var(--ng-text); }
.ng-pill.active { background: var(--ng-active); color: var(--ng-text); font-weight: 600; }
.ng-tag {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: 999px; corner-shape: round;
  font-size: 11px; font-weight: 500; white-space: nowrap;
  background: var(--ng-hover); color: var(--ng-muted);
}
.ng-tag.error { color: var(--ng-err); background: color-mix(in srgb, var(--ng-err) 14%, transparent); }
.ng-tag.warn { color: var(--ng-warn); background: color-mix(in srgb, var(--ng-warn) 15%, transparent); }
.ng-tag.run, .ng-tag.ok { color: var(--ng-ok); background: color-mix(in srgb, var(--ng-ok) 14%, transparent); }
.ng-tag.review { color: var(--ng-accent); background: var(--ng-accent-soft); }
.ng-proj-chip {
  font-size: 11px; color: var(--ng-muted);
  background: var(--ng-hover);
  padding: 1px 7px; border-radius: var(--ng-radius-xs); white-space: nowrap;
}
.ng-tag-filter-bar { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ng-tag-filter { height: 24px; padding: 0 9px; font-size: 11.5px; }
.ng-tag-editor { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ng-tag-pill {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 2px 7px; border-radius: var(--ng-radius-xs);
  background: var(--ng-hover); color: var(--ng-text); font-size: 11.5px;
}
.ng-tag-x {
  background: none; border: 0; padding: 0 2px; color: var(--ng-tertiary);
  font-size: 13px; line-height: 1;
}
.ng-tag-x:hover { color: var(--ng-err); }
.ng-tag-add {
  background: none; border: 1px dashed var(--ng-line-2); border-radius: var(--ng-radius-xs);
  padding: 1px 8px; font-size: 11.5px; color: var(--ng-muted);
  transition: border-color var(--ds-transition-duration-fast, .1s), color var(--ds-transition-duration-fast, .1s);
}
.ng-tag-add:hover { border-color: var(--ng-accent); color: var(--ng-text); }
.ng-tag-pop { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ng-tag-suggest { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; width: 100%; margin-top: 2px; }
.ng-tag-pick {
  background: var(--ng-hover); border: 0; border-radius: var(--ng-radius-xs);
  padding: 2px 7px; font-size: 11px; color: var(--ng-muted);
}
.ng-tag-pick:hover { background: var(--ng-active); color: var(--ng-text); }
.ng-badge {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 18px; height: 18px; padding: 0 6px; border-radius: 999px; corner-shape: round;
  background: var(--ng-hover); color: var(--ng-muted);
  font: 500 11px/1 var(--ds-font-family-code); font-variant-numeric: tabular-nums;
}
.ng-badge.err { background: color-mix(in srgb, var(--ng-err) 16%, transparent); color: var(--ng-err); }

/* 卡片与空态（消费官方 --dsw-alias-card-fill 与 0.5px 柔和边界） */
.ng-card {
  border: 1px solid var(--ng-line); border-radius: var(--ng-radius-md);
  background: var(--ng-card); min-width: 0; overflow: hidden;
}
.ng-card-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 14px 18px; border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line);
}
.ng-empty { padding: 36px 18px; text-align: center; color: var(--ng-tertiary); font-size: 13px; }
.ng-empty-box {
  padding: 44px 24px; text-align: center; border: 1px dashed var(--ng-line-2);
  border-radius: var(--ng-radius-md); background: transparent;
  display: flex; flex-direction: column; align-items: center; gap: 12px;
}

/* 状态灯与 4 段上下文进度条 */
.ng-dot { width: 7px; height: 7px; border-radius: 50%; corner-shape: round; flex: none; background: var(--ng-idle); }
.ng-dot.run { background: var(--ng-ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ng-ok) 18%, transparent); }
.ng-dot.error { background: var(--ng-err); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ng-err) 18%, transparent); }
.ng-dot.warn { background: var(--ng-warn); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ng-warn) 18%, transparent); }
.ng-dot.ok { background: var(--ng-accent); }
.ng-ctx { display: inline-flex; align-items: center; gap: 6px; min-width: 102px; }
.ng-ctx-bar { flex: 1; height: 4px; min-width: 60px; border-radius: 999px; corner-shape: round; background: var(--ng-hover); display: flex; overflow: hidden; }
.ng-ctx-pct { font: 500 11px/1 var(--ds-font-family-code); font-variant-numeric: tabular-nums; color: var(--ng-muted); }
.ng-metric-pill {
  padding: 2px 7px; border-radius: var(--ng-radius-xs);
  background: var(--ng-hover);
  font: 11px/1.45 var(--ds-font-family-code); font-variant-numeric: tabular-nums; color: var(--ng-muted);
}

/* P0 横幅与批量换模条 */
.ng-p0 {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 8px 18px; flex: none;
  background: color-mix(in srgb, var(--ng-err) 12%, var(--ng-bg));
  border-bottom: 1px solid color-mix(in srgb, var(--ng-err) 30%, transparent);
  color: var(--ng-err); font-size: 12.5px;
}
.ng-attn-bar {
  display: flex; align-items: center; gap: 10px; flex-wrap: nowrap;
  padding: 7px 18px; flex: none;
  background: color-mix(in srgb, var(--ng-warn) 11%, var(--ng-bg));
  border-bottom: 1px solid color-mix(in srgb, var(--ng-warn) 32%, transparent);
  color: var(--ng-text); font-size: 12.5px;
}
.ng-attn-bar.urgent {
  background: color-mix(in srgb, var(--ng-err) 10%, var(--ng-bg));
  border-bottom-color: color-mix(in srgb, var(--ng-err) 30%, transparent);
}
.ng-attn-dot {
  width: 8px; height: 8px; border-radius: 50%; flex: none;
  background: var(--ng-warn);
  animation: ng-attn-breathe 1.5s ease-in-out infinite;
}
.ng-attn-bar.urgent .ng-attn-dot { background: var(--ng-err); }
.ng-switch-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 10px 14px; border: 1px solid color-mix(in srgb, var(--ng-warn) 40%, var(--ng-line));
  border-radius: var(--ng-radius-md); background: color-mix(in srgb, var(--ng-warn) 8%, var(--ng-card));
}
.ng-scard-detail {
  margin: 6px 0 7px 20px; padding: 8px 10px; border-radius: var(--ng-radius-sm);
  background: var(--ng-bg); border: 1px solid var(--ng-line); font-size: 12px; line-height: 1.5;
}

/* 右侧常驻栏（与 DSH 原生侧栏共用 --dsw-specific-sidebar-fill） */
.ng-rail {
  width: 332px; flex: none;
  display: flex; flex-direction: column; height: 100%; min-height: 0;
  border-left: var(--dsh-hairline-width, 1px) solid var(--ng-line-2);
  background: var(--ng-sidebar);
}
.ng-rail-head { display: flex; align-items: center; gap: 7px; padding: 12px 14px 8px; }
.ng-rail-tabs {
  display: grid; grid-template-columns: 1fr 1fr; gap: 4px;
  padding: 0 12px 8px;
}
.ng-rail-tab {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 30px; padding: 0 8px; border: 1px solid transparent; border-radius: var(--ng-radius-sm);
  background: transparent; color: var(--ng-muted); font-size: 12.5px; font-weight: 500;
  transition: background var(--ds-transition-duration-fast, .1s), color var(--ds-transition-duration-fast, .1s), border-color var(--ds-transition-duration-fast, .1s);
}
.ng-rail-tab:hover { background: var(--ng-hover); color: var(--ng-text); }
.ng-rail-tab.active {
  background: var(--ng-card); border-color: var(--ng-line-2); color: var(--ng-text); font-weight: 600;
}
.ng-rail-filters { display: grid; grid-template-columns: 1fr 94px; gap: 6px; padding: 0 12px 6px; }
.ng-rail-filters.single { grid-template-columns: 1fr; }
.ng-rail-search { padding: 0 12px 10px; border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line); }
.ng-rail-search .ng-input { width: 100%; }
.ng-anchor {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 7px 12px; background: var(--ng-accent-soft); border-bottom: 1px solid var(--ng-line);
  font-size: 11.5px; color: var(--ng-accent);
}
.ng-batch {
  display: flex; align-items: center; gap: 8px; padding: 7px 12px;
  background: var(--ng-hover); border-bottom: 1px solid var(--ng-line); font-size: 12px;
}
.ng-rail-scroll { flex: 1; min-height: 0; overflow: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.ng-scard {
  border: 1px solid var(--ng-line); border-radius: var(--ng-radius-md);
  background: var(--ng-card); padding: 10px 11px;
  transition: background var(--ds-transition-duration-fast, .1s), border-color var(--ds-transition-duration-fast, .1s), opacity .14s;
}
.ng-scard:hover { background: var(--ng-card-hover); border-color: var(--ng-line-2); }
.ng-scard.top { border-color: var(--ng-accent-border); background: var(--ng-accent-soft); }
.ng-scard.dragging { opacity: .45; }
.ng-scard.drag-over { border-top: 2px solid var(--ng-accent); }
.ng-scard-r1 { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ng-drag { cursor: grab; color: var(--ng-tertiary); font-size: 11px; user-select: none; }
.ng-scard-idx { font: 600 11px/1 var(--ds-font-family-code); color: var(--ng-accent); white-space: nowrap; }
.ng-scard-title { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 500; cursor: pointer; background: none; border: 0; padding: 0; text-align: left; }
.ng-scard-title:hover { text-decoration: underline; text-underline-offset: 2px; }
.ng-scard-r2 { font-size: 11.5px; color: var(--ng-muted); margin: 3px 0 6px 20px; }
.ng-scard-r3 { display: flex; align-items: center; gap: 5px; margin-left: 20px; flex-wrap: wrap; }
.ng-scard-ops { margin-left: auto; display: flex; gap: 6px; opacity: .88; transition: opacity var(--ds-transition-duration-fast, .1s); }
.ng-scard:hover .ng-scard-ops { opacity: 1; }
.ng-later { flex: none; border-top: var(--dsh-hairline-width, 1px) solid var(--ng-line); background: var(--ng-sidebar); }
.ng-later-head {
  width: 100%; display: flex; align-items: center; gap: 7px; padding: 11px 14px;
  background: none; border: 0; font-size: 12px; font-weight: 500; text-align: left; color: var(--ng-muted);
}
.ng-later-head:hover { color: var(--ng-text); background: var(--ng-hover); }
.ng-later-list { max-height: 180px; overflow: auto; border-top: var(--dsh-hairline-width, 1px) solid var(--ng-line); background: var(--ng-bg); }
.ng-later-row { display: flex; align-items: center; gap: 6px; padding: 8px 12px; border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line); font-size: 12px; }
.ng-later-row:last-child { border-bottom: 0; }

/* 办差 / 编队视图 */
.ng-fleet-list { display: flex; flex-direction: column; gap: 10px; }
.ng-run {
  border: 1px solid var(--ng-line); border-radius: var(--ng-radius-md);
  background: var(--ng-card); overflow: hidden;
  transition: background var(--ds-transition-duration-fast, .1s), border-color var(--ds-transition-duration-fast, .1s);
}
.ng-run:hover { border-color: var(--ng-line-2); }
.ng-run.is-err { border-color: color-mix(in srgb, var(--ng-err) 45%, var(--ng-line)); }
.ng-run-row { display: flex; align-items: flex-start; gap: 12px; padding: 14px 18px; cursor: pointer; min-width: 0; }
.ng-run-row:hover { background: var(--ng-card-hover); }
.ng-run-row .ng-dot { margin-top: 7px; }
.ng-run-main { flex: 1; min-width: 0; }
.ng-run-tline { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.ng-run-preview {
  margin-top: 6px; font-size: 12.5px; color: var(--ng-muted); line-height: 1.58;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  overflow-wrap: anywhere;
}
.ng-run-mline { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; margin-top: 8px; font-size: 11px; }
.ng-run-ops { display: flex; align-items: center; gap: 6px; flex: none; margin-top: 1px; }
.ng-run-detail {
  border-top: var(--dsh-hairline-width, 1px) solid var(--ng-line);
  padding: 15px 18px; background: var(--ng-bg); display: flex; flex-direction: column; gap: 12px;
}
.ng-topo-split { display: grid; grid-template-columns: minmax(255px, 1fr) minmax(0, 1.3fr); gap: 14px; align-items: start; }
.ng-topo-panel { padding: 13px; border: 1px solid var(--ng-line); border-radius: var(--ng-radius-md); background: var(--ng-card); }
.ng-topo-legend { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 11px; color: var(--ng-muted); margin-bottom: 10px; }
.ng-legend-dots { display: flex; align-items: center; gap: 8px; }
.ng-legend-dots i { display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-right: 3px; }
.ng-topo-root { display: flex; justify-content: center; }
.ng-node {
  width: 100%; text-align: left; padding: 10px 12px; border: 1px solid var(--ng-line);
  border-radius: var(--ng-radius-sm); background: var(--ng-surface);
  display: flex; flex-direction: column; gap: 4px;
}
.ng-node.root { max-width: 310px; border-color: var(--ng-accent-border); }
.ng-node.child { border-left: 3px solid var(--node-accent, var(--ng-accent)); }
.ng-node.selected { border-color: var(--ng-accent); background: var(--ng-accent-soft); }
.ng-node-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
.ng-node-badge { padding: 1px 6px; border-radius: 999px; corner-shape: round; background: var(--ng-accent); color: var(--ng-on-color); font-size: 10px; font-weight: 600; }
.ng-node-code { padding: 1px 6px; border-radius: 999px; corner-shape: round; color: var(--ng-on-color); font-size: 10px; font-weight: 600; }
.ng-node-metrics { display: flex; justify-content: space-between; gap: 6px; font: 11px/1.35 var(--ds-font-family-code); color: var(--ng-muted); }
.ng-connector { width: 1.5px; height: 14px; background: var(--ng-line-2); margin: 0 auto; }
.ng-children { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 8px; padding-top: 8px; border-top: 1px solid var(--ng-line); }
.ng-inspector { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.ng-insp-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 10px 13px; border: 1px solid var(--ng-line); border-radius: var(--ng-radius-sm); background: var(--ng-card);
}
.ng-dbox { padding: 11px 14px; border: 1px solid var(--ng-line); border-radius: var(--ng-radius-sm); background: var(--ng-card); }
.ng-dh { font-size: 11px; font-weight: 600; color: var(--ng-tertiary); margin-bottom: 5px; }
.ng-dc { font-size: 12.5px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 360px; overflow: auto; }
.ng-hist-runs { border-top: var(--dsh-hairline-width, 1px) solid var(--ng-line); padding: 10px 18px; background: var(--ng-bg); display: flex; flex-direction: column; gap: 7px; }
.ng-hist-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }

/* 项目视图（原生侧栏列表风格：无边框轻列表 + 疏朗详情区） */
.ng-proj-grid { display: grid; grid-template-columns: 224px minmax(0, 1fr); gap: 20px; align-items: start; }
.ng-proj-list { display: flex; flex-direction: column; gap: 3px; }
.ng-proj-item {
  width: 100%; text-align: left; padding: 9px 12px;
  border: 0; border-radius: var(--ng-radius-sm);
  background: transparent;
  transition: background var(--ds-transition-duration-fast, .1s);
}
.ng-proj-item:hover { background: var(--ng-hover); }
.ng-proj-item.active { background: var(--dsw-specific-sidebar-nav-item-active, var(--ng-active)); }
.ng-proj-name { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-weight: 500; font-size: 13px; }
.ng-proj-item.active .ng-proj-name { font-weight: 600; }
.ng-proj-stats { display: flex; gap: 10px; margin-top: 3px; font-size: 11.5px; color: var(--ng-tertiary); font-variant-numeric: tabular-nums; }
.ng-ws-strip { display: flex; gap: 8px; flex-wrap: wrap; }
.ng-ws-chip {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 10px; border: 1px solid var(--ng-line); border-radius: var(--ng-radius-sm);
  background: var(--ng-card); font-size: 12px; color: var(--ng-muted);
}
.ng-slices { display: flex; gap: 6px; flex-wrap: wrap; padding: 10px 18px; border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line); }
.ng-slice { padding: 2px 8px; border-radius: 999px; corner-shape: round; border: 1px solid var(--ng-line-2); font-size: 11px; color: var(--ng-muted); }
.ng-slice.ok { border-color: color-mix(in srgb, var(--ng-ok) 45%, transparent); color: var(--ng-ok); }
.ng-biz-row {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px;
  padding: 14px 18px; border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line);
}
.ng-biz-row:last-child { border-bottom: 0; }
.ng-biz-desc {
  margin-top: 4px; font-size: 12.5px; color: var(--ng-muted); line-height: 1.58;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  overflow-wrap: anywhere;
}
.ng-date-btn { padding: 2px 8px; border: 1px dashed var(--ng-line-2); border-radius: var(--ng-radius-xs); background: transparent; font: 11.5px var(--ds-font-family-code); color: var(--ng-accent); }

/* DSH 设置页与直达设置弹窗共用配置区（遵循 --dsw-alias-settings-card-*） */
.ng-settings { display: flex; flex-direction: column; gap: 14px; max-width: 680px; padding: 4px 0 24px; }
.ng-settings.compact { max-width: none; padding: 0; gap: 12px; }
.ng-set-card {
  border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-md);
  background: var(--dsw-alias-settings-card-fill, var(--ng-card));
  padding: 15px 18px; display: flex; flex-direction: column; gap: 10px;
}
.ng-set-title { font-size: 13.5px; font-weight: 600; margin: 0; }
.ng-persona-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.ng-persona-opt {
  text-align: left; padding: 12px 14px; border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-sm);
  background: var(--ng-bg); display: flex; flex-direction: column; gap: 4px;
  transition: border-color var(--ds-transition-duration-fast, .1s), background var(--ds-transition-duration-fast, .1s);
}
.ng-persona-opt:hover { background: var(--ng-hover); }
.ng-persona-opt.active { border-color: var(--dsw-alias-border-selected, var(--ng-accent)); background: var(--ng-accent-soft); }
.ng-policy-grid { display: flex; flex-direction: column; gap: 6px; }
.ng-policy-row { display: flex; align-items: center; gap: 8px; }
.ng-policy-lbl { width: 120px; flex: none; font-size: 12px; color: var(--ng-muted); }
.ng-chain-list { display: flex; flex-direction: column; gap: 5px; margin-bottom: 6px; }
.ng-chain-item {
  display: flex; align-items: center; gap: 6px; padding: 5px 8px; flex-wrap: wrap;
  border: 1px solid var(--ng-line); border-radius: var(--ng-radius-xs); background: var(--ng-bg); font-size: 12px;
}
/* 策略库卡片与自定义规则编辑器 */
.ng-strat-list { display: flex; flex-direction: column; gap: 8px; }
.ng-strat-card {
  border: 1px solid var(--ng-line); border-radius: var(--ng-radius-sm);
  background: var(--ng-bg); padding: 11px 13px; display: flex; flex-direction: column; gap: 7px;
  transition: border-color var(--ds-transition-duration-fast, .1s);
}
.ng-strat-card.default { border-color: var(--ng-accent-border); background: color-mix(in srgb, var(--ng-accent-soft) 35%, var(--ng-bg)); }
.ng-strat-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ng-strat-chips { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ng-rule-card {
  border: 1px solid var(--ng-line); border-radius: var(--ng-radius-sm);
  background: var(--ng-bg); padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
}
.ng-rule-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
/* 可搜索 + Provider 分组模型选择器 */
.ng-mpick { position: relative; width: 100%; }
.ng-mpick-trigger {
  width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 10px; border: 1px dashed var(--ng-line-2); border-radius: var(--ng-radius-xs);
  background: var(--ng-bg); font-size: 12px; color: var(--ng-muted); text-align: left;
}
.ng-mpick-trigger:hover { border-color: var(--ng-accent); color: var(--ng-text); background: var(--ng-hover); }
.ng-mpick-panel {
  margin-top: 6px; border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-sm);
  background: var(--ng-surface); box-shadow: var(--dsw-shadow-lv2);
  padding: 8px; display: flex; flex-direction: column; gap: 6px;
}
.ng-mpick-groups { max-height: 230px; overflow: auto; display: flex; flex-direction: column; gap: 6px; padding-right: 2px; }
.ng-mpick-group-hd {
  font-size: 11px; font-weight: 600; color: var(--ng-tertiary);
  padding: 3px 6px; display: flex; justify-content: space-between; align-items: center;
  border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line);
}
.ng-mpick-opt {
  width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 8px; border: 0; border-radius: var(--ng-radius-xs); background: transparent;
  font-size: 12px; text-align: left; color: var(--ng-text);
}
.ng-mpick-opt:hover { background: var(--ng-hover); }
.ng-mpick-opt.picked { background: var(--ng-accent-soft); color: var(--ng-accent); font-weight: 500; }
.ng-proj-strat-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 8px; padding-top: 8px; border-top: var(--dsh-hairline-width, 1px) solid var(--ng-line);
  font-size: 12px;
}

/* 弹窗与 Toast（遵循官方遮罩 --dsw-alias-bg-mask-3 不模糊背景，Toast 用 --dsw-alias-toast-*） */
.ng-backdrop {
  position: fixed; inset: 0; z-index: 1200; pointer-events: auto;
  background: var(--dsw-alias-bg-mask-3, rgba(0, 0, 0, .48));
  display: grid; place-items: center; padding: 16px;
}
.ng-modal {
  width: min(580px, 100%); max-height: 88vh; overflow: auto; pointer-events: auto;
  border: 0; border-radius: var(--ng-radius-lg);
  background: var(--ng-surface);
  box-shadow: var(--dsw-elevation-prominent, var(--dsw-shadow-lv3));
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
.ng-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 15px 20px; border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line); }
.ng-modal-body { padding: 16px 20px; display: flex; flex-direction: column; gap: 12px; }
.ng-modal-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px; border-top: var(--dsh-hairline-width, 1px) solid var(--ng-line); }
.ng-field { display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; }
.ng-field > span { font-size: 12px; font-weight: 500; color: var(--ng-muted); }
.ng-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.ng-protect { padding: 10px 12px; border-radius: var(--ng-radius-sm); background: var(--ng-hover); font-size: 12px; color: var(--ng-muted); }
.ng-clean-opt {
  display: flex; align-items: flex-start; gap: 10px; padding: 11px 13px;
  border: 1px solid var(--ng-line); border-radius: var(--ng-radius-sm); background: var(--ng-card); cursor: pointer;
}
.ng-clean-opt:hover { background: var(--ng-card-hover); border-color: var(--ng-line-2); }
.ng-clean-opt input { margin-top: 3px; accent-color: var(--ng-accent); }
.ng-ws-picker { border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-sm); max-height: 170px; overflow: auto; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
.ng-ws-pick-row { display: flex; align-items: flex-start; gap: 8px; padding: 5px 7px; border-radius: var(--ng-radius-xs); cursor: pointer; font-size: 12px; }
.ng-ws-pick-row:hover { background: var(--ng-hover); }
.ng-toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 1300;
  padding: 8px 16px; border-radius: 999px; corner-shape: round;
  background: var(--dsw-alias-toast-bg); color: var(--dsw-alias-toast-label);
  font-size: 12.5px; box-shadow: var(--dsw-shadow-lv2); pointer-events: none;
}
/* 兜底：即使上游误把空内容挂上来，也不允许渲染出一个透明文字的灰色胶囊 */
.ng-toast:empty { display: none; }

/* 内阁右侧停靠多标签文件预览栏（与左侧对话并排分栏，支持拖拽调宽 / 全屏 / 100% 满高 iframe） */
.ng-prev-dock {
  position: relative; flex: none; height: 100%; min-height: 0; min-width: 360px; max-width: 82%;
  display: flex; flex-direction: column; overflow: hidden;
  border-left: var(--dsh-hairline-width, 1px) solid var(--ng-line-2);
  background: var(--ng-bg);
}
.ng-prev-dock.fullscreen {
  position: absolute; inset: 0; width: 100% !important; max-width: none; z-index: 40; border-left: 0;
}
.ng-prev-dock.is-resizing .ng-prev-iframe { pointer-events: none; }
.ng-prev-resizer {
  position: absolute; top: 0; bottom: 0; left: -3px; width: 7px; z-index: 6;
  cursor: col-resize; background: transparent; transition: background .15s;
}
.ng-prev-resizer:hover, .ng-prev-dock.is-resizing .ng-prev-resizer {
  background: color-mix(in srgb, var(--ng-accent) 45%, transparent);
}
.ng-prev-tabbar {
  height: 38px; flex: none; display: flex; align-items: center; gap: 6px; padding: 0 8px 0 6px;
  background: var(--ng-sidebar);
  border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line-2);
}
.ng-prev-tabs {
  flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; gap: 4px;
  overflow-x: auto; scrollbar-width: none;
}
.ng-prev-tabs::-webkit-scrollbar { display: none; }
.ng-prev-tab {
  height: 28px; max-width: 210px; flex: none; display: inline-flex; align-items: center; gap: 5px;
  padding: 0 6px 0 10px; border-radius: var(--ng-radius-sm); cursor: pointer;
  color: var(--ng-muted); background: transparent; border: 1px solid transparent;
  font-size: 12px; font-weight: 500; user-select: none;
  transition: background var(--ds-transition-duration-fast, .1s), color var(--ds-transition-duration-fast, .1s);
}
.ng-prev-tab:hover { background: var(--ng-hover); color: var(--ng-text); }
.ng-prev-tab.active {
  background: var(--ng-bg); color: var(--ng-text); font-weight: 600;
  border-color: var(--ng-line-2); box-shadow: 0 1px 2px rgba(0, 0, 0, .08);
}
.ng-prev-tab-name { max-width: 165px; }
.ng-prev-tab-x {
  width: 18px; height: 18px; display: grid; place-items: center; padding: 0; border: 0;
  border-radius: var(--ng-radius-xs); background: transparent; color: var(--ng-tertiary); font-size: 13px; line-height: 1;
}
.ng-prev-tab-x:hover { background: var(--ng-hover); color: var(--ng-text); }
.ng-prev-actions { display: flex; align-items: center; gap: 3px; flex: none; }
.ng-icon-btn.sm { width: 26px; height: 26px; font-size: 13px; text-decoration: none; }
.ng-prev-pathbar {
  height: 28px; flex: none; display: flex; align-items: center; gap: 8px; padding: 0 12px;
  background: var(--ng-surface);
  border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line);
}
.ng-prev-path {
  flex: 1; min-width: 0; text-align: left; background: none; border: 0; padding: 0;
  font-size: 11px; color: var(--ng-muted); cursor: pointer;
}
.ng-prev-path:hover { color: var(--ng-text); }
.ng-prev-line-badge {
  flex: none; padding: 1px 6px; border-radius: var(--ng-radius-xs);
  background: var(--ng-accent-soft); color: var(--ng-accent); font-size: 10.5px; font-weight: 600;
}
.ng-prev-body {
  flex: 1; min-height: 0; min-width: 0; position: relative;
  display: flex; flex-direction: column; overflow: hidden; background: var(--ng-bg);
}
.ng-prev-iframe {
  flex: 1; width: 100%; height: 100%; min-height: 0; border: 0; background: #ffffff; display: block;
}
.ng-prev-img-wrap {
  flex: 1; min-height: 0; overflow: auto; display: grid; place-items: center; padding: 20px; background: var(--ng-surface);
}
.ng-prev-img {
  max-width: 100%; max-height: 100%; object-fit: contain; border-radius: var(--ng-radius-sm); box-shadow: var(--dsw-shadow-lv1);
}
.ng-prev-code-wrap {
  flex: 1; min-height: 0; overflow: auto; padding: 12px 0; font-family: var(--ds-font-family-code); font-size: 12.5px; line-height: 1.55;
}
.ng-prev-code { margin: 0; }
.ng-prev-line { display: flex; padding: 0 16px; }
.ng-prev-line.hit { background: color-mix(in srgb, var(--ng-accent) 18%, transparent); }
.ng-prev-ln {
  width: 48px; flex: none; text-align: right; padding-right: 14px; user-select: none; color: var(--ng-muted);
}
.ng-prev-lt { white-space: pre-wrap; word-break: break-word; flex: 1; }
.ng-prev-state {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
  padding: 24px; color: var(--ng-muted); font-size: 13px; text-align: center;
}
.ng-prev-state.err { color: var(--ng-err); }
.ng-seg {
  display: inline-flex; border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-xs); overflow: hidden; background: var(--ng-bg);
}
.ng-seg button {
  height: 24px; padding: 0 9px; border: 0; background: transparent; color: var(--ng-muted); font-size: 11.5px; cursor: pointer;
}
.ng-seg button.active { background: var(--ng-active); color: var(--ng-text); font-weight: 600; }

/* 沉浸式 2.5D 等距「像素厅 / 像素殿」专页 + 右侧停靠内阁面板 */
.ng-stage.is-pixel-immersive {
  position: relative; overflow: hidden;
}
.ng-iso-world {
  position: absolute; inset: 0; overflow: hidden; user-select: none;
}
.ng-iso-canvas {
  position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: grab;
}
.ng-iso-canvas:active { cursor: grabbing; }
.ng-iso-subcnt {
  padding: 0 5px; border-radius: 999px; font-size: 10px; font-weight: 700;
  background: rgba(76, 194, 255, 0.22); color: #7dd3fc;
}
/* 子代理迷你名牌：贴在子代理脚下，明确「低一级」的身份与实时状态 */
.ng-iso-subtag {
  position: absolute; transform: translate(-50%, 0); pointer-events: none; z-index: 3;
  padding: 1px 6px; border-radius: 999px; corner-shape: round;
  background: rgba(12, 16, 26, 0.88); border: 1px solid rgba(76, 194, 255, 0.42);
  color: #cfe9ff; font-size: 9.5px; font-weight: 600; line-height: 1.35; white-space: nowrap;
  max-width: 84px; overflow: hidden; text-overflow: ellipsis;
}
.ng-iso-subtag::before {
  content: ''; display: inline-block; width: 5px; height: 5px; border-radius: 50%;
  margin-right: 4px; vertical-align: 1px; background: #4cc2ff;
}
.ng-iso-subtag.done { border-color: rgba(82, 196, 140, 0.5); color: #c6f0dc; }
.ng-iso-subtag.done::before { background: #52c48c; }
.ng-iso-subtag.idle { border-color: rgba(154, 163, 178, 0.4); color: #b6bfcc; }
.ng-iso-subtag.idle::before { background: #9aa3b2; }
.ng-iso-subtag.selected {
  z-index: 9; border-color: #f2b45a; background: rgba(34, 24, 16, 0.95); color: #ffe4a8;
  box-shadow: 0 0 0 2px rgba(242, 180, 90, 0.34), 0 4px 12px rgba(0, 0, 0, 0.52);
}
.ng-iso-hud {
  position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 4;
}
.ng-iso-tag {
  position: absolute; transform: translate(-50%, 0); pointer-events: auto; cursor: pointer;
  display: flex; flex-direction: column; align-items: center; z-index: 4;
  transition: transform .15s;
}
.ng-iso-tag:not([data-placed="1"]), .ng-iso-bub:not([data-placed="1"]) { visibility: hidden; }
.ng-iso-tag:hover { transform: translate(-50%, -2px); z-index: 10; }
.ng-iso-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 8px 2px 6px; border-radius: 999px; corner-shape: round;
  background: rgba(14, 15, 20, 0.84); border: 1px solid rgba(255, 220, 165, 0.26);
  backdrop-filter: blur(8px); box-shadow: 0 3px 10px rgba(0, 0, 0, 0.5);
  font-size: 11px; white-space: nowrap;
}
.ng-iso-tag.selected .ng-iso-chip {
  border-color: #f2b45a; background: rgba(34, 24, 16, 0.94);
  box-shadow: 0 0 0 2px rgba(242, 180, 90, 0.34), 0 4px 14px rgba(0, 0, 0, 0.55);
}
.ng-iso-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.ng-iso-role { color: #f2b45a; font-size: 10.5px; font-weight: 700; }
.ng-iso-badge { font-size: 10px; line-height: 1; flex: none; }
.ng-iso-title { color: #f8fafc; font-weight: 600; max-width: 120px; overflow: hidden; text-overflow: ellipsis; }
/* 缩放 < 88% 时隐藏冗长角色文字（保留圆点角色色与状态徽标），把空间全留给任务标题，确保多列满编清晰可辨且永不压字 */
.ng-iso-hud.is-compact .ng-iso-chip { padding: 1px 6px 1px 5px; gap: 4px; font-size: 10.5px; }
.ng-iso-hud.is-compact .ng-iso-role { display: none; }
.ng-iso-hud.is-compact .ng-iso-title { max-width: 112px; }
.ng-iso-hud.is-compact .ng-iso-subcnt { padding: 0 4px; font-size: 9.5px; }
.ng-iso-hud.is-tight .ng-iso-chip { padding: 1px 5px; gap: 3px; font-size: 10px; }
.ng-iso-hud.is-tight .ng-iso-title { max-width: 88px; }
.ng-iso-bub {
  position: absolute; transform: translate(-50%, -100%);
  padding: 3px 9px; border-radius: 9px; max-width: 175px; overflow: hidden; text-overflow: ellipsis;
  background: rgba(18, 20, 28, 0.92); border: 1px solid rgba(255, 210, 140, 0.4);
  color: #f8fafc; font-size: 11px; font-weight: 500; white-space: nowrap;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5); pointer-events: none; z-index: 9;
}
.ng-iso-bub.err { border-color: #ef5b5b; color: #ffd4d1; }
.ng-iso-bub.warn { border-color: #fbbf24; color: #fef0c7; }
.ng-iso-bub.sec-call {
  pointer-events: auto; cursor: pointer; max-width: 220px; z-index: 13;
  border-color: #fbbf24; background: rgba(34, 24, 12, 0.96); color: #fef3c7;
  font-weight: 600; box-shadow: 0 0 0 2px rgba(251, 191, 36, 0.25), 0 8px 22px rgba(0, 0, 0, 0.6);
}
.ng-iso-bub.sec-call.urgent {
  border-color: #ef5b5b; background: rgba(42, 16, 18, 0.96); color: #ffe4e2;
  box-shadow: 0 0 0 2px rgba(239, 91, 91, 0.30), 0 8px 22px rgba(0, 0, 0, 0.6);
}
.ng-iso-bub.sec-chatter {
  max-width: 195px; z-index: 11;
  border-color: rgba(242, 180, 90, 0.55); background: rgba(20, 22, 32, 0.92); color: #f8eedc;
}
.ng-iso-bub.sec-think {
  max-width: 195px; z-index: 12;
  border-color: rgba(102, 204, 255, 0.68); background: rgba(14, 24, 38, 0.94); color: #dff3ff;
  box-shadow: 0 4px 14px rgba(56, 189, 248, 0.24);
}
.ng-iso-skin-pop {
  position: absolute; top: 52px; right: 14px; z-index: 23; width: 288px;
  padding: 10px 12px; border-radius: 14px; display: flex; flex-direction: column; gap: 8px;
  background: rgba(16, 20, 30, 0.95); border: 1px solid rgba(255, 205, 130, 0.34);
  backdrop-filter: blur(16px); box-shadow: 0 14px 36px rgba(0, 0, 0, 0.58);
}
.ng-iso-skin-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; }
.ng-iso-skin-card {
  display: flex; flex-direction: column; align-items: center; gap: 5px;
  padding: 8px 6px 7px; border-radius: 10px;
  background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.12);
  color: #e8e1d5; cursor: pointer; text-align: center;
  transition: background .12s ease, border-color .12s ease, transform .12s ease;
}
.ng-iso-skin-card:hover { background: rgba(255, 255, 255, 0.10); border-color: rgba(255, 210, 140, 0.42); transform: translateY(-1px); }
.ng-iso-skin-card.active {
  background: rgba(242, 180, 90, 0.18); border-color: #f2b45a; color: #ffd996;
  box-shadow: 0 0 0 1px rgba(242, 180, 90, 0.32);
}
.ng-iso-skin-thumb {
  width: 56px; height: 56px; border-radius: 8px; background-color: rgba(255, 255, 255, 0.06);
  background-repeat: no-repeat; background-size: 400% 300%; background-position: 0% 0%;
  image-rendering: pixelated;
}
.ng-iso-skin-name { font-size: 11.5px; font-weight: 600; line-height: 1.25; white-space: nowrap; }
.ng-iso-bub[data-iso="sec-bub"]:not([data-active="1"]) { display: none; }
.ng-iso-proptip {
  position: absolute; transform: translate(-50%, -100%); z-index: 15;
  padding: 4px 10px; border-radius: 8px; pointer-events: none;
  background: rgba(16, 19, 28, 0.94); border: 1px solid #f2b45a;
  color: #f2b45a; font-size: 11.5px; font-weight: 600; white-space: nowrap;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.52);
}
.ng-iso-proptip[data-align="left"] { transform: translate(0, -100%); }
.ng-iso-proptip[data-align="right"] { transform: translate(-100%, -100%); }
.ng-iso-proptip[data-place="below"] { transform: translate(-50%, 0); }
.ng-iso-proptip[data-align="left"][data-place="below"] { transform: translate(0, 0); }
.ng-iso-proptip[data-align="right"][data-place="below"] { transform: translate(-100%, 0); }
.ng-iso-proptip.is-sub {
  max-width: 320px; min-width: 180px; padding: 7px 11px; white-space: normal;
  display: flex; flex-direction: column; gap: 4px; text-align: left;
  border-color: rgba(102, 204, 255, 0.65); background: rgba(14, 20, 32, 0.96);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);
}
.ng-iso-tip-head { font-size: 11.5px; font-weight: 700; color: #7dd3fc; line-height: 1.35; }
.ng-iso-tip-task {
  font-size: 12px; font-weight: 500; color: #f4f7fb; line-height: 1.45;
  word-break: break-word;
}
.ng-iso-tip-meta {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 10.5px; font-weight: 500; color: #94a3b8;
  padding-top: 2px; border-top: 1px solid rgba(148, 163, 184, 0.16);
}
.ng-iso-tip-cta { flex: none; color: #f2b45a; font-weight: 600; }
.ng-iso-toast {
  position: absolute; left: 50%; top: 56px; transform: translateX(-50%); z-index: 25;
  padding: 5px 14px; border-radius: 999px; corner-shape: round;
  background: rgba(16, 19, 28, 0.92); border: 1px solid #f2b45a; color: #f2b45a;
  font-size: 12px; font-weight: 600; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); pointer-events: none;
}

.ng-iso-topbar {
  position: absolute; top: 12px; left: 14px; right: 14px; z-index: 14;
  display: flex; align-items: center; justify-content: space-between; gap: 10px; pointer-events: none;
}
.ng-iso-pillbar {
  pointer-events: auto; display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 8px; border-radius: 999px; corner-shape: round; flex: 0 1 auto; max-width: 100%; overflow-x: auto; scrollbar-width: none;
  background: rgba(15, 19, 28, 0.78); border: 1px solid rgba(255, 205, 130, 0.28);
  backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
}
.ng-iso-pillbar::-webkit-scrollbar { display: none; }
.ng-iso-pbtn {
  height: 24px; padding: 0 9px; border-radius: 999px; corner-shape: round; border: 1px solid transparent;
  background: transparent; color: #e8e1d5 !important; font-size: 11.5px; font-weight: 500; white-space: nowrap; flex: none;
}
.ng-iso-pbtn:hover { color: #ffffff !important; background: rgba(255, 255, 255, 0.12); }
.ng-iso-pbtn.active { background: rgba(242, 180, 90, 0.22); border-color: rgba(242, 180, 90, 0.48); color: #ffd084 !important; font-weight: 600; }
.ng-iso-pbtn:focus-visible { outline: 2px solid #f2b45a; outline-offset: 1px; }
.ng-iso-stat {
  display: inline-flex; align-items: center; height: 24px; padding: 0 9px; border-radius: 999px; corner-shape: round;
  font-size: 11.5px; font-weight: 600; white-space: nowrap; flex: none;
  color: #c9d2e0; background: rgba(255, 255, 255, 0.06); font-variant-numeric: tabular-nums;
}
.ng-iso-stat.err { color: #ffb4b0; background: rgba(239, 91, 91, 0.20); }
.ng-iso-stat.warn { color: #fde3a8; background: rgba(251, 191, 36, 0.18); }
.ng-iso-tag:focus-visible .ng-iso-chip { outline: 2px solid #f2b45a; outline-offset: 2px; }

.ng-iso-theme-pop {
  position: absolute; top: 52px; right: 14px; z-index: 22;
  padding: 10px 12px; border-radius: 14px; display: flex; flex-direction: column; gap: 8px;
  background: rgba(16, 20, 30, 0.94); border: 1px solid rgba(255, 205, 130, 0.34);
  backdrop-filter: blur(16px); box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55);
}
.ng-px-theme-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ng-px-lbl { font-size: 11px; font-weight: 600; color: #b5a694; margin-right: 2px; }
.ng-px-color-pick {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px;
  border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.18); background: rgba(255, 255, 255, 0.05);
  font-size: 11px; color: #c7bfb4; cursor: pointer;
}
.ng-px-color-pick input[type="color"] { width: 16px; height: 16px; padding: 0; border: 0; background: transparent; cursor: pointer; }

/* 右侧停靠内阁面板（dock）：固定在视口右缘撑满高度，主界面被 padding-right 推开，二者并列绝不覆盖。
   局部 --dsw-* 二次皮肤隔离，绝不污染普通对话 Tab。 */
.ng-px-dock {
  position: fixed; top: 0; right: 0; bottom: 0; z-index: 30;
  display: flex; flex-direction: column; overflow: hidden;
  min-width: 320px; max-width: 55vw;
  background: var(--dsw-alias-bg-base, var(--ng-bg));
  color: var(--dsw-alias-label-primary, var(--ng-text));
  border-left: 1px solid var(--dsw-alias-border-l2, rgba(255, 205, 130, 0.32));
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.28);
}
.ng-px-dock[data-hidden="true"] { display: none; }
/* 拖宽过程中禁用内部指针命中，避免 iframe / 输入框抢走 mousemove */
.ng-px-dock.is-resizing { user-select: none; }
.ng-px-dock.is-resizing .ng-chat-host, .ng-px-dock.is-resizing .ng-worker-host { pointer-events: none; }

/* 左缘竖向分隔条：7px 热区跨在边界上，hover / 拖拽时高亮 */
.ng-px-dock-resizer {
  position: absolute; top: 0; bottom: 0; left: -3px; width: 7px; z-index: 6;
  cursor: col-resize; background: transparent; touch-action: none;
  transition: background .15s;
}
.ng-px-dock-resizer:hover, .ng-px-dock.is-resizing .ng-px-dock-resizer {
  background: color-mix(in srgb, var(--ng-accent, #eab95c) 45%, transparent);
}

/* 面板标题栏：只展示名称与当前宽度 + 收起按钮，不再承担拖动职责 */
.ng-px-dock-head {
  flex: none; display: flex; align-items: center; gap: 6px; padding: 5px 8px;
  user-select: none;
  background: color-mix(in srgb, var(--ng-accent, #eab95c) 12%, transparent);
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(255, 205, 130, 0.16));
}
.ng-px-chat-hname { flex: none; font-size: 11.5px; font-weight: 700; letter-spacing: .03em; }
.ng-px-chat-hsize {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font: 10.5px/1 var(--ds-font-family-code); color: var(--dsw-alias-label-tertiary, var(--ng-muted));
  opacity: .75;
}
.ng-px-chat-hbtns { flex: none; display: flex; align-items: center; gap: 2px; }
.ng-px-chat-hbtn {
  width: 20px; height: 20px; padding: 0; display: grid; place-items: center;
  border: 1px solid transparent; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-secondary, var(--ng-muted)); font-size: 12px; line-height: 1; cursor: pointer;
}
.ng-px-chat-hbtn:hover {
  background: color-mix(in srgb, var(--ng-accent, #eab95c) 18%, transparent);
  border-color: var(--dsw-alias-border-l2, rgba(255, 205, 130, 0.32));
  color: var(--dsw-alias-label-primary, var(--ng-text));
}

/* 收起态：贴右边缘的小 icon，不遮挡舞台内容主体 */
.ng-px-launcher {
  position: absolute; right: 10px; top: 50%; transform: translateY(-50%); z-index: 18;
  width: 52px; height: 52px; display: grid; place-items: center;
  border-radius: 16px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, rgba(255, 205, 130, 0.32));
  background: color-mix(in srgb, var(--dsw-alias-bg-base, var(--ng-bg)) 82%, transparent);
  backdrop-filter: blur(14px) saturate(1.15); -webkit-backdrop-filter: blur(14px) saturate(1.15);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
  transition: transform .16s ease, box-shadow .16s ease;
}
.ng-px-launcher:hover { transform: translateY(-50%) scale(1.06); box-shadow: 0 14px 32px rgba(0, 0, 0, 0.55); }
.ng-px-launcher-badge {
  position: absolute; top: -4px; right: -4px; min-width: 17px; height: 17px; padding: 0 4px;
  display: grid; place-items: center; border-radius: 999px;
  background: #d9533f; color: #fff9f0; font-size: 10px; font-weight: 700; line-height: 1;
  box-shadow: 0 0 0 2px rgba(0, 0, 0, .35);
}
.ng-px-dock[data-px-theme="palace-dark"] {
  --dsw-alias-bg-base: #17120f;
  --dsw-alias-bg-layer-1: #221a14;
  --dsw-alias-bg-layer-2: #2d2219;
  --dsw-alias-bg-overlay: #271e17;
  --dsw-specific-input-major: #211913;
  --dsw-alias-card-fill: #241b15;
  --dsw-alias-border-l1: rgba(234, 185, 92, 0.16);
  --dsw-alias-border-l2: rgba(234, 185, 92, 0.32);
  --dsw-alias-label-primary: #f5ebd9;
  --dsw-alias-label-secondary: #bfa98b;
  --dsw-alias-label-tertiary: #8d785d;
  --dsw-alias-brand-primary: #d9533f;
  --dsw-alias-state-business-primary: #eab95c;
  --ng-bg: #17120f; --ng-surface: #221a14; --ng-card: #241b15;
  --ng-line: rgba(234, 185, 92, 0.16); --ng-line-2: rgba(234, 185, 92, 0.32);
  --ng-text: #f5ebd9; --ng-muted: #bfa98b; --ng-accent: #eab95c;
}
.ng-px-dock[data-px-theme="cyber-office"] {
  --dsw-alias-bg-base: #0e1420;
  --dsw-alias-bg-layer-1: #161f30;
  --dsw-alias-bg-layer-2: #1e2a40;
  --dsw-alias-bg-overlay: #182336;
  --dsw-specific-input-major: #141d2d;
  --dsw-alias-card-fill: #162133;
  --dsw-alias-border-l1: rgba(242, 180, 90, 0.16);
  --dsw-alias-border-l2: rgba(242, 180, 90, 0.30);
  --dsw-alias-label-primary: #f3efe8;
  --dsw-alias-label-secondary: #a8b3c7;
  --dsw-alias-label-tertiary: #738099;
  --dsw-alias-brand-primary: #f2b45a;
  --dsw-alias-state-business-primary: #4cc2ff;
  --ng-bg: #0e1420; --ng-surface: #161f30; --ng-card: #162133;
  --ng-line: rgba(242, 180, 90, 0.16); --ng-line-2: rgba(242, 180, 90, 0.30);
  --ng-text: #f3efe8; --ng-muted: #a8b3c7; --ng-accent: #f2b45a;
}
.ng-px-dock[data-px-theme="parchment-light"] {
  --dsw-alias-bg-base: #f6efe2;
  --dsw-alias-bg-layer-1: #efe4d0;
  --dsw-alias-bg-layer-2: #e5d7be;
  --dsw-alias-bg-overlay: #f4ebd9;
  --dsw-specific-input-major: #fbf6ec;
  --dsw-alias-card-fill: #f0e5d1;
  --dsw-alias-border-l1: rgba(120, 82, 42, 0.16);
  --dsw-alias-border-l2: rgba(120, 82, 42, 0.32);
  --dsw-alias-label-primary: #2c2118;
  --dsw-alias-label-secondary: #69533d;
  --dsw-alias-label-tertiary: #8c745a;
  --dsw-alias-brand-primary: #b93829;
  --dsw-alias-state-business-primary: #b93829;
  --dsw-alias-button-primary-fill: #b93829;
  --dsw-alias-label-primary-foreground: #fff9f0;
  --ng-bg: #f6efe2; --ng-surface: #efe4d0; --ng-card: #f0e5d1;
  --ng-line: rgba(120, 82, 42, 0.16); --ng-line-2: rgba(120, 82, 42, 0.32);
  --ng-text: #2c2118; --ng-muted: #69533d; --ng-accent: #b93829;
}
.ng-px-dock[data-px-frame="pixel"] {
  border-radius: 4px; border-width: 2px;
  --dsw-radius-xs: 2px; --dsw-radius-sm: 2px; --dsw-radius-md: 4px; --dsw-radius-lg: 4px;
}

.ng-pw-rdot {
  font-family: var(--ds-font-family-code); font-size: 10px; padding: 0 4px; border-radius: 3px;
  background: rgba(255,255,255,.07); color: #9aa3b2;
}
.ng-pw-rdot.on { color: #52c48c; background: rgba(71,184,129,.18); }
.ng-pw-rdot.down { color: #ef5b5b; text-decoration: line-through; background: rgba(239,91,91,.18); }
.ng-pw-role-chip { padding: 1px 7px; border-radius: 5px; font-size: 11px; font-weight: 700; color: #fff; flex: none; }
.ng-pw-role-chip.is-sub { background: #2563eb; }
.ng-wk-subbtn {
  display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left;
  padding: 4px 7px; border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: var(--ng-text); cursor: pointer; font-size: 11.5px;
  transition: background .12s ease, border-color .12s ease;
}
.ng-wk-subbtn:hover { background: var(--ng-hover); border-color: var(--ng-line-2); }
.ng-wk-subbtn.active {
  background: color-mix(in srgb, var(--ng-accent) 16%, transparent);
  border-color: color-mix(in srgb, var(--ng-accent) 48%, transparent);
}
.ng-wk-subbtn-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.ng-wk-subbtn-task { font-size: 10.5px; color: var(--ng-muted); }
.ng-pw-relay-inline { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; }
.ng-wk-strip {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 5px 12px; min-height: 36px;
  background: color-mix(in srgb, var(--ng-accent) 14%, var(--ng-surface));
  border-bottom: 1px solid color-mix(in srgb, var(--ng-accent) 36%, var(--ng-line-2));
  font-size: 12px;
}
.ng-wk-strip-left, .ng-wk-strip-right { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; min-width: 0; }
.ng-wk-extras {
  flex: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(168px, 1fr)); gap: 10px;
  padding: 10px 12px; background: var(--ng-surface);
  border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line-2);
}
.ng-wk-exbox {
  padding: 8px 10px; border-radius: var(--ng-radius-sm); background: var(--ng-card);
  border: 1px solid var(--ng-line); display: flex; flex-direction: column; gap: 4px; font-size: 11.5px;
}
.ng-wk-exk { font-size: 10.5px; font-weight: 600; color: var(--ng-muted); }
.ng-worker-host {
  flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; overflow: hidden;
}

/* 响应式窄屏 */
@media (max-width: 1020px) {
  .ng-body-grid { grid-template-columns: minmax(0, 1fr) 292px; }
  .ng-summary { display: none; }
  .ng-topo-split, .ng-proj-grid { grid-template-columns: 1fr; }
}
@media (max-width: 780px) {
  .ng-body-grid { display: flex; flex-direction: column; overflow: auto; }
  .ng-rail { border-left: 0; border-top: var(--dsh-hairline-width, 1px) solid var(--ng-line-2); min-height: 360px; height: auto; }
  .ng-dock-opts, .ng-grid2, .ng-persona-grid { grid-template-columns: 1fr; }
  .ng-biz-row { flex-direction: column; align-items: flex-start; }
}

/* ===================== 质感层（仅视觉，不改信息架构与交互逻辑） ===================== */
.ng-root {
  --ng-ease: cubic-bezier(.2, .7, .3, 1);
  --ng-shadow-1: 0 1px 2px color-mix(in srgb, #000 12%, transparent);
  --ng-shadow-2: 0 6px 18px -6px color-mix(in srgb, #000 28%, transparent);
  --ng-shadow-3: 0 18px 42px -14px color-mix(in srgb, #000 46%, transparent);
  --ng-hi: inset 0 1px 0 color-mix(in srgb, #fff 7%, transparent);
}
/* 统一的卡片材质：细边 + 顶缘高光 + 一级投影，hover 抬升，按压回落 */
.ng-card, .ng-scard, .ng-run, .ng-node, .ng-dbox, .ng-topo-panel, .ng-insp-head,
.ng-set-card, .ng-strat-card, .ng-rule-card, .ng-wk-exbox, .ng-ws-chip, .ng-clean-opt {
  box-shadow: var(--ng-shadow-1), var(--ng-hi);
}
.ng-scard, .ng-run, .ng-node, .ng-clean-opt, .ng-wk-exbox {
  transition: background var(--ds-transition-duration-fast, .12s) var(--ng-ease),
    border-color var(--ds-transition-duration-fast, .12s) var(--ng-ease),
    box-shadow .16s var(--ng-ease), transform .16s var(--ng-ease), opacity .14s;
}
.ng-scard:hover, .ng-run:hover, .ng-node:hover, .ng-wk-exbox:hover {
  transform: translateY(-1px);
  box-shadow: var(--ng-shadow-2), var(--ng-hi);
  border-color: var(--ng-line-3);
}
.ng-scard:active, .ng-run-row:active, .ng-node:active, .ng-wk-subbtn:active { transform: translateY(0) scale(.995); }
.ng-scard.top { box-shadow: var(--ng-shadow-2), inset 3px 0 0 var(--ng-accent); }
/* 状态色语义：左侧色条一眼区分 运行 / 待批 / 异常 / 警告 */
.ng-scard:has(.ng-dot.error), .ng-run:has(.ng-dot.error), .ng-node:has(.ng-dot.error) { box-shadow: var(--ng-shadow-1), inset 3px 0 0 var(--ng-err); }
.ng-scard:has(.ng-dot.warn), .ng-run:has(.ng-dot.warn), .ng-node:has(.ng-dot.warn) { box-shadow: var(--ng-shadow-1), inset 3px 0 0 var(--ng-warn); }
.ng-scard:has(.ng-dot.run), .ng-run:has(.ng-dot.run), .ng-node:has(.ng-dot.run) { box-shadow: var(--ng-shadow-1), inset 3px 0 0 var(--ng-ok); }
.ng-scard:has(.ng-tag.review), .ng-run:has(.ng-tag.review) { box-shadow: var(--ng-shadow-1), inset 3px 0 0 var(--ng-accent); }

/* 排版：中文行高放松、数字等宽、小标题字距拉开 */
.ng-root { text-rendering: optimizeLegibility; }
.ng-dc, .ng-run-preview, .ng-biz-desc, .ng-scard-r2 { line-height: 1.68; }
.ng-dh, .ng-wk-exk, .ng-mpick-group-hd { letter-spacing: .06em; }
.ng-brand-name, .ng-set-title { letter-spacing: .02em; }
.ng-summary, .ng-tab-cnt, .ng-badge, .ng-metric-pill, .ng-ctx-pct, .ng-scard-idx,
.ng-prev-ln, .ng-date-btn, .ng-proj-stats, .ng-run-mline, .ng-px-chat-hsize {
  font-variant-numeric: tabular-nums;
}
.ng-card-head { font-weight: 600; }
.ng-view-scroll { padding: 22px 28px 40px; }

/* 按钮按压与键盘焦点可见性 */
.ng-root button:active:not(:disabled) { transform: translateY(.5px) scale(.985); }
.ng-root button { transition: background var(--ds-transition-duration-fast, .1s) var(--ng-ease), color var(--ds-transition-duration-fast, .1s) var(--ng-ease), border-color var(--ds-transition-duration-fast, .1s) var(--ng-ease), transform .1s var(--ng-ease), box-shadow .14s var(--ng-ease); }
.ng-root :focus-visible { outline: 2px solid var(--ng-accent); outline-offset: 2px; }
.ng-input:focus-visible, .ng-select:focus-visible, .ng-textarea:focus-visible { outline: none; }

/* 细滚动条：轨道透明、拇指圆角、hover 提亮 */
.ng-view-scroll, .ng-rail-scroll, .ng-later-list, .ng-prev-code-wrap, .ng-prev-img-wrap, .ng-modal, .ng-dc, .ng-mpick-groups {
  scrollbar-width: thin;
  scrollbar-color: var(--ng-line-3) transparent;
}
.ng-view-scroll::-webkit-scrollbar, .ng-rail-scroll::-webkit-scrollbar, .ng-later-list::-webkit-scrollbar,
.ng-prev-code-wrap::-webkit-scrollbar, .ng-modal::-webkit-scrollbar, .ng-dc::-webkit-scrollbar, .ng-mpick-groups::-webkit-scrollbar { width: 8px; height: 8px; }
.ng-view-scroll::-webkit-scrollbar-thumb, .ng-rail-scroll::-webkit-scrollbar-thumb, .ng-later-list::-webkit-scrollbar-thumb,
.ng-prev-code-wrap::-webkit-scrollbar-thumb, .ng-modal::-webkit-scrollbar-thumb, .ng-dc::-webkit-scrollbar-thumb, .ng-mpick-groups::-webkit-scrollbar-thumb {
  border-radius: 999px; background: var(--ng-line-3); border: 2px solid transparent; background-clip: padding-box;
}
.ng-view-scroll::-webkit-scrollbar-thumb:hover, .ng-rail-scroll::-webkit-scrollbar-thumb:hover, .ng-modal::-webkit-scrollbar-thumb:hover,
.ng-prev-code-wrap::-webkit-scrollbar-thumb:hover, .ng-dc::-webkit-scrollbar-thumb:hover, .ng-mpick-groups::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--ng-accent) 55%, var(--ng-line-3)); background-clip: padding-box;
}

/* 空态友好化：虚线框更轻、留白更足、说明文字降噪 */
.ng-empty-box {
  padding: 52px 28px; gap: 14px; border-color: color-mix(in srgb, var(--ng-line-2) 70%, transparent);
  background: radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, var(--ng-accent) 6%, transparent), transparent 70%);
}
.ng-empty-box .ng-muted, .ng-empty { line-height: 1.7; }
.ng-empty { padding: 40px 18px; }

/* Toast / 弹层质感（保留 :empty 兜底，避免灰胶囊回归） */
.ng-toast {
  padding: 9px 18px; font-weight: 500;
  border: 1px solid color-mix(in srgb, var(--ng-accent) 42%, transparent);
  box-shadow: var(--ng-shadow-3), 0 0 0 4px color-mix(in srgb, var(--ng-accent) 10%, transparent);
  animation: ng-toast-in .2s var(--ng-ease);
}
@keyframes ng-toast-in { from { opacity: 0; transform: translate(-50%, 10px); } to { opacity: 1; transform: translate(-50%, 0); } }
.ng-modal { border: 1px solid var(--ng-line-2); box-shadow: var(--ng-shadow-3); animation: ng-modal-in .18s var(--ng-ease); }
@keyframes ng-modal-in { from { opacity: 0; transform: translateY(8px) scale(.985); } to { opacity: 1; transform: none; } }
.ng-modal-head { font-weight: 600; }

/* 像素殿 dock 面板：头部渐变、分隔条发光、卡片层次与像素 HUD 一致 */
.ng-px-dock {
  box-shadow: -1px 0 0 var(--ng-line-2), -18px 0 44px -20px color-mix(in srgb, #000 55%, transparent);
}
.ng-px-dock-head {
  padding: 7px 8px 7px 12px; gap: 8px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--ng-accent, #eab95c) 20%, transparent), color-mix(in srgb, var(--ng-accent, #eab95c) 8%, transparent));
}
.ng-px-chat-hname { font-size: 12px; letter-spacing: .08em; }
.ng-px-chat-hbtn { border-radius: 7px; transition: background .12s var(--ng-ease), color .12s var(--ng-ease), border-color .12s var(--ng-ease); }
.ng-px-dock-resizer { transition: background .15s var(--ng-ease), box-shadow .15s var(--ng-ease); }
.ng-px-dock-resizer:hover, .ng-px-dock.is-resizing .ng-px-dock-resizer {
  box-shadow: 0 0 12px color-mix(in srgb, var(--ng-accent, #eab95c) 55%, transparent);
}
.ng-px-launcher { border-radius: 18px; box-shadow: var(--ng-shadow-3), var(--ng-hi); }
.ng-px-launcher:active { transform: translateY(-50%) scale(.96); }
.ng-wk-strip {
  padding: 7px 12px; min-height: 40px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--ng-accent) 18%, var(--ng-surface)), color-mix(in srgb, var(--ng-accent) 9%, var(--ng-surface)));
}
.ng-wk-exbox { border-radius: var(--ng-radius-md); }
.ng-wk-subbtn { border-radius: 8px; }
.ng-wk-subbtn-row > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.ng-wk-subbtn.active { box-shadow: inset 2px 0 0 var(--ng-accent); }
.ng-iso-chip, .ng-iso-bub, .ng-iso-proptip, .ng-iso-toast { box-shadow: 0 6px 18px -4px rgba(0, 0, 0, .55); }
.ng-iso-chip { transition: border-color .14s var(--ng-ease), box-shadow .14s var(--ng-ease); }
.ng-iso-tag { transition: transform .16s var(--ng-ease); }

/* 动效兜底：用户要求减少动效时全部收敛为瞬时 */
@media (prefers-reduced-motion: reduce) {
  .ng-root, .ng-root *, .ng-root *::before, .ng-root *::after {
    animation-duration: .001ms !important; animation-iteration-count: 1 !important;
    transition-duration: .001ms !important; scroll-behavior: auto !important;
  }
  .ng-attn-pulse, .ng-attn-dot, .ng-sidebar-attn-dot { animation: none !important; }
  .ng-scard:hover, .ng-run:hover, .ng-node:hover, .ng-wk-exbox:hover { transform: none; }
}
`;
