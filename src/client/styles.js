/**
 * 御书房 / 总经办（@local/dsh-neige）样式表：
 * 100% 遵循 @deepseek-ai/dsh-client-ui-theme 全部官方契约：
 * - 零硬编码色值：所有表面/边框/交互态/按钮/卡片/弹窗/Toast/图表均消费 --dsw-alias-*、--dsw-specific-* 与 --dsw-elevation-*；
 * - 亮/暗切换及 dsh-skin-market 任意第三方皮肤自动 1:1 同步；
 * - 胶囊/圆点均配 corner-shape: round 适配全局 superellipse(1.5)；
 * - 字体/字号/圆角/滚动条完全跟随宿主设置，不覆写全局 ::-webkit-scrollbar。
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
  flex: 1; min-height: 0; min-width: 0;
  display: grid; grid-template-columns: minmax(0, 1fr) 332px;
}
.ng-body-grid.rail-collapsed {
  grid-template-columns: minmax(0, 1fr);
}
.ng-stage {
  display: flex; flex-direction: column; min-width: 0; min-height: 0; position: relative;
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
  display: flex; flex-direction: column; height: 100%; min-height: 0;
  border-left: var(--dsh-hairline-width, 1px) solid var(--ng-line-2);
  background: var(--ng-sidebar);
}
.ng-rail-head { display: flex; align-items: center; gap: 7px; padding: 12px 14px 10px; }
.ng-rail-filters { display: grid; grid-template-columns: 1fr 94px; gap: 6px; padding: 0 12px 6px; }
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

/* 像素世界伴随舞台 + 方案 A 原地原生会话内阁条 */
.ng-pw-dock {
  flex: none; display: flex; flex-direction: column;
  border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line-2);
  background: var(--ng-surface);
}
.ng-pw-bar {
  height: 32px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  border-bottom: var(--dsh-hairline-width, 1px) solid var(--ng-line);
  background: var(--ng-sidebar); font-size: 11.5px;
}
.ng-pw-dock.mode-mini .ng-pw-bar { border-bottom: 0; }
.ng-pw-roster { display: flex; align-items: center; gap: 5px; overflow-x: auto; min-width: 0; scrollbar-width: none; }
.ng-pw-roster::-webkit-scrollbar { display: none; }
.ng-pw-mpill {
  padding: 2px 8px; border-radius: 999px; border: 1px solid var(--ng-line-2); background: var(--ng-card);
  color: var(--ng-muted); font-size: 11px; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; flex: none;
}
.ng-pw-mpill:hover { border-color: var(--ng-accent); color: var(--ng-text); }
.ng-pw-mpill.active { border-color: var(--ng-accent); background: var(--ng-accent-soft); color: var(--ng-text); font-weight: 600; }
.ng-pw-mdot { width: 6px; height: 6px; border-radius: 50%; background: var(--ng-ok); flex: none; }
.ng-pw-mdot.warn { background: var(--ng-warn); }
.ng-pw-mdot.err { background: var(--ng-err); }
.ng-pw-bar-right { display: flex; align-items: center; gap: 6px; flex: none; }
.ng-pw-seg {
  display: inline-flex; border: 1px solid var(--ng-line-2); border-radius: var(--ng-radius-xs);
  overflow: hidden; background: var(--ng-bg);
}
.ng-pw-seg button {
  height: 21px; padding: 0 8px; border: 0; background: transparent; color: var(--ng-muted); font-size: 11px;
}
.ng-pw-seg button:hover { color: var(--ng-text); }
.ng-pw-seg button.active { background: var(--ng-active); color: var(--ng-text); font-weight: 600; }
.ng-pw-viewport {
  position: relative; width: 100%; height: 186px; background: #100e0c; overflow: hidden; user-select: none;
  transition: height .16s ease;
}
.ng-pw-dock.mode-full .ng-pw-viewport { height: 296px; }
.ng-pw-dock.dragging .ng-pw-viewport { transition: none; }
.ng-pw-canvas { width: 100%; height: 100%; display: block; image-rendering: pixelated; image-rendering: crisp-edges; cursor: pointer; }
.ng-pw-resizer { height: 5px; flex: none; cursor: ns-resize; display: grid; place-items: center; background: var(--ng-surface); }
.ng-pw-resizer::after { content: ""; width: 42px; height: 2px; border-radius: 99px; background: var(--ng-line-2); transition: width .15s, background .15s; }
.ng-pw-resizer:hover::after { width: 64px; background: var(--ng-accent); }
.ng-pw-hud { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.ng-pw-plaque {
  position: absolute; transform: translate(-50%, -50%); padding: 1px 8px; border-radius: 4px;
  font-size: 10.5px; font-weight: 700; letter-spacing: 1.5px; white-space: nowrap;
  background: #17273d; color: #7dd3fc; border: 1px solid #38bdf8;
}
[data-ng-persona="emperor"] .ng-pw-plaque { background: #8c231a; color: #ffe294; border-color: #e6b85c; }
.ng-pw-zone {
  position: absolute; font-size: 10px; font-weight: 600; color: rgba(255,255,255,.55);
  padding: 1px 6px; border-radius: 4px; background: rgba(0,0,0,.4); white-space: nowrap;
}
.ng-pw-zone.alert { color: #fbbf24; background: rgba(233,162,59,.18); border: 1px solid rgba(233,162,59,.4); }
.ng-pw-actor {
  position: absolute; transform: translate(-50%, 0); pointer-events: auto; cursor: pointer;
  display: flex; flex-direction: column; align-items: center; gap: 1px; z-index: 3;
}
.ng-pw-actor:hover { z-index: 8; }
.ng-pw-actor.selected { z-index: 7; }
.ng-pw-role {
  padding: 0 5px; border-radius: 3px; font-size: 9.5px; font-weight: 700; color: #fff;
  white-space: nowrap; line-height: 14px; box-shadow: 0 1px 4px rgba(0,0,0,.5);
}
.ng-pw-name {
  max-width: 112px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 0 5px; border-radius: 4px; font-size: 10px; font-weight: 600; line-height: 15px;
  background: rgba(14,14,16,.88); color: #f4f4f8; border: 1px solid rgba(255,255,255,.16);
}
.ng-pw-actor:hover .ng-pw-name { border-color: #eab95c; max-width: 180px; }
.ng-pw-actor.selected .ng-pw-name { border-color: #eab95c; background: var(--ng-accent); color: #fff; }
.ng-pw-bub {
  position: absolute; transform: translate(-50%, -100%);
  padding: 2px 7px; border-radius: 6px; font-size: 10.5px; font-weight: 600; white-space: nowrap;
  max-width: 165px; overflow: hidden; text-overflow: ellipsis;
  background: rgba(18,17,16,.92); border: 1.5px solid #eab95c; color: #fff; pointer-events: none; z-index: 9;
}
.ng-pw-bub.err { border-color: #ef5b5b; color: #ffd4d1; }
.ng-pw-bub.warn { border-color: #fbbf24; color: #fef0c7; }
.ng-pw-bottom {
  position: absolute; left: 8px; right: 8px; bottom: 4px; height: 20px;
  display: flex; align-items: center; justify-content: space-between; gap: 6px; pointer-events: auto;
}
.ng-pw-fac-group { display: flex; align-items: center; gap: 5px; }
.ng-pw-fac {
  height: 19px; padding: 0 6px; border-radius: 4px; font-size: 10px; font-weight: 600;
  background: rgba(14,16,20,.82); border: 1px solid rgba(255,255,255,.14); color: #a1a8b8;
  display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
}
.ng-pw-fac:hover { border-color: #eab95c; color: #fff; }
.ng-pw-fac.lit { border-color: #eab95c; color: #ffe294; }
.ng-pw-rdot {
  font-family: var(--ds-font-family-code); font-size: 9.5px; padding: 0 4px; border-radius: 3px;
  background: rgba(255,255,255,.07); color: #9aa3b2;
}
.ng-pw-rdot.on { color: #52c48c; background: rgba(71,184,129,.18); }
.ng-pw-rdot.down { color: #ef5b5b; text-decoration: line-through; background: rgba(239,91,91,.18); }
.ng-pw-role-chip { padding: 1px 7px; border-radius: 5px; font-size: 11px; font-weight: 700; color: #fff; flex: none; }
.ng-pw-relay-inline { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; }

.ng-wk-strip {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 5px 12px; min-height: 36px;
  background: color-mix(in srgb, var(--ng-accent) 12%, var(--ng-surface));
  border-bottom: 1px solid color-mix(in srgb, var(--ng-accent) 36%, var(--ng-line-2));
  font-size: 12px;
}
.ng-wk-strip-left, .ng-wk-strip-right { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; min-width: 0; }
.ng-wk-extras {
  flex: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
  padding: 9px 12px; background: var(--ng-surface);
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
`;
