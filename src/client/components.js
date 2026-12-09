/**
 * 御书房 / 总经办 核心交互组件：
 * - SealIcon / ArchiveIcon / SettingsIcon（现代：小齿轮；朝堂：典章卷轴）/ CtxBar / P0Banner / Portal
 * - StackTopDock（挂 conversation.input.dock，仅专属秘书会话渲染，不遮挡输入框）
 * - StackRightRail（右侧常驻可拖拽待批案头/待办栈 + 底部留中暂放/稍后再看折叠区）
 * - EditorModal / CleanupModal / SettingsModal / Toast
 */

NeigeClient.Portal = function Portal({ children }) {
  if (ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined') {
    return ReactDOM.createPortal(children, document.body);
  }
  return children;
};

/**
 * 品牌矢量图标（纯 currentColor 线性 SVG，自动跟随 DSH 亮/暗主题与侧栏高亮色）：
 * - 朝堂（emperor）：极简重檐阁楼（御书房 / 内阁）
 * - 现代（chairman）：极简中枢指挥台（总经办）
 */
NeigeClient.SealIcon = function SealIcon({ persona, size = 18 }) {
  const activePersona = persona || NeigeClient.store?.getState?.()?.snapshot?.settings?.persona || 'emperor';
  const svgProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    style: { width: size, height: size, display: 'block', flex: 'none' },
  };
  if (activePersona === 'chairman') {
    return h('svg', svgProps,
      h('rect', { x: 3, y: 4, width: 18, height: 12, rx: 2.2 }),
      h('path', { d: 'M7 9.5h4' }),
      h('path', { d: 'M7 12.5h2.5' }),
      h('circle', { cx: 15.5, cy: 10.5, r: 2 }),
      h('path', { d: 'M9 20h6' }),
      h('path', { d: 'M12 16v4' }));
  }
  return h('svg', svgProps,
    h('path', { d: 'M4 10.5 12 4.5l8 6' }),
    h('path', { d: 'M6 10.5h12' }),
    h('path', { d: 'M7.5 10.5v7.5' }),
    h('path', { d: 'M12 10.5v7.5' }),
    h('path', { d: 'M16.5 10.5v7.5' }),
    h('path', { d: 'M4.5 18h15' }),
    h('path', { d: 'M3.5 20.5h17' }));
};

/** 左侧栏入口图标：实时订阅秘书提醒态，有反问/待定夺时亮呼吸红点，切在别的 DSH 会话也能一眼看到。 */
NeigeClient.SidebarSealBadge = function SidebarSealBadge({ size = 18 }) {
  const { snapshot } = NeigeClient.useNeige();
  const persona = snapshot?.settings?.persona || 'emperor';
  const hasAttn = Boolean(snapshot?.secretary?.attention);
  return h('span', { className: 'ng-sidebar-icon-wrap', style: { position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } },
    h(NeigeClient.SealIcon, { persona, size }),
    hasAttn ? h('span', {
      className: 'ng-sidebar-attn-dot',
      title: snapshot.secretary.attention.message || '秘书有事商量',
      'aria-label': '秘书有待回复提醒',
    }) : null);
};

/** 归档清案图标（简洁线性收纳匣 SVG，替代原始 emoji）。 */
NeigeClient.ArchiveIcon = function ArchiveIcon({ size = 15 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block', flex: 'none' } },
    h('rect', { x: 3, y: 4, width: 18, height: 4, rx: 1 }),
    h('path', { d: 'M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8' }),
    h('path', { d: 'M10 12h4' }));
};

/**
 * 规制 / 设置图标：
 * - 现代公司（chairman）：精致小齿轮
 * - 朝堂（emperor）：古典典章卷轴（寓意规制、典章）
 */
NeigeClient.SettingsIcon = function SettingsIcon({ persona = 'emperor', size = 15 }) {
  if (persona === 'chairman') {
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block', flex: 'none' } },
      h('circle', { cx: 12, cy: 12, r: 3 }),
      h('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }));
  }
  // 朝堂风：古典典章卷轴（轴头 + 展开卷面 + 典制横纹）
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block', flex: 'none' } },
    h('path', { d: 'M8 21h10a2 2 0 0 0 2-2v-1H10v1a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v1H9' }),
    h('path', { d: 'M18 6v12' }),
    h('path', { d: 'M10 10h5' }),
    h('path', { d: 'M10 14h5' }));
};

NeigeClient.CtxBar = function CtxBar({ segs, pct }) {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  const widths = Array.isArray(segs) && segs.length === 4 ? segs : [safePct * 0.28, safePct * 0.18, safePct * 0.34, safePct * 0.2];
  const colors = [
    'var(--dsw-alias-chart-system)',
    'var(--dsw-alias-chart-tools)',
    'var(--dsw-alias-chart-messages)',
    'var(--dsw-alias-state-success-primary)',
  ];
  return h('span', { className: 'ng-ctx', title: `上下文占用 ${safePct.toFixed(1)}%` },
    h('span', { className: 'ng-ctx-bar' },
      widths.map((w, i) => h('span', { key: i, style: { width: `${Math.min(100, Math.max(0, Number(w) || 0))}%`, background: colors[i] } }))),
    h('span', { className: 'ng-ctx-pct' }, `${safePct.toFixed(1)}%`));
};

/** 通用实体查找辅助函数。 */
NeigeClient.helpers = {
  personaOf(snapshot) { return snapshot?.settings?.persona === 'chairman' ? 'chairman' : 'emperor'; },
  projectOf(snapshot, id) { return (snapshot?.projects || []).find((p) => p.id === id); },
  taskOf(snapshot, id) { return (snapshot?.tasks || []).find((t) => t.id === id); },
  reqOf(snapshot, id) { return (snapshot?.requirements || []).find((r) => r.id === id); },
  latestRunOf(snapshot, taskId) { return [...(snapshot?.runs || []).filter((r) => r.taskId === taskId)].reverse()[0]; },
  pendingDecisionOf(snapshot, taskId) { return (snapshot?.decisions || []).find((d) => d.taskId === taskId && d.status === 'pending'); },
  failedCommandOf(snapshot, taskId) { return [...(snapshot?.commands || [])].reverse().find((c) => c.taskId === taskId && c.deliveryStatus === 'failed'); },
  evidenceOf(snapshot, taskId, runId) { return (snapshot?.evidence || []).filter((e) => e.taskId === taskId && e.runId === runId); },
  stackItem(snapshot, ref) {
    const key = `${ref.kind}:${ref.id}`;
    const meta = snapshot?.stackMetaByKey?.[key] || {};
    const entity = ref.kind === 'requirement' ? NeigeClient.helpers.reqOf(snapshot, ref.id) : NeigeClient.helpers.taskOf(snapshot, ref.id);
    return { ref, key, entity, ...meta, title: meta.title || entity?.title || '待处理事项', projectId: meta.projectId || entity?.projectId };
  },
  /** 全局已用标签词表（项目 + 需求 + 任务去重）。 */
  allTagsOf(snapshot) {
    if (!snapshot) return [];
    const set = new Set();
    const add = (arr) => (Array.isArray(arr) ? arr : []).forEach((t) => { if (t) set.add(t); });
    (snapshot.projects || []).forEach((p) => add(p.tags));
    (snapshot.requirements || []).forEach((r) => add(r.tags));
    (snapshot.tasks || []).forEach((t) => add(t.tags));
    return [...set];
  },
  /** 计算实体有效标签（项目自身；需求/任务自动继承所属项目/需求标签 + 自身补标）。 */
  effectiveTagsOf(snapshot, entity, kind = 'task') {
    const set = new Set();
    const add = (arr) => (Array.isArray(arr) ? arr : []).forEach((t) => { if (t) set.add(t); });
    if (!entity) return [];
    if (kind === 'project') {
      add(entity.tags);
      return [...set];
    }
    const proj = NeigeClient.helpers.projectOf(snapshot, entity.projectId);
    add(proj?.tags);
    if (kind === 'task' && entity.requirementId) {
      add(NeigeClient.helpers.reqOf(snapshot, entity.requirementId)?.tags);
    }
    add(entity.tags);
    return [...set];
  },
  /** 判断实体有效标签是否包含所有选中的筛选标签（多标签交集）。 */
  matchesTags(effTags, selectedTags) {
    if (!selectedTags || selectedTags.length === 0) return true;
    return selectedTags.every((t) => effTags.includes(t));
  },
  getUiWorkspace(ctx) {
    if (NeigeClient._uiWorkspace) return NeigeClient._uiWorkspace;
    try { return ctx?.get?.('uiWorkspace') ?? ctx?.uiWorkspace ?? null; } catch { return null; }
  },
  /**
   * 跳转到 DSH 原生对话页打开指定会话或子代理对话。
   * @param {object} ctx DSH 客户端上下文。
   * @param {string|{parentSessionId:string,childSessionId:string,mode:'one-shot'|'continuable'|'unknown'}} sessionTarget 会话 ID 或子代理直连地址对象。
   */
  openNativeSession(ctx, sessionTarget) {
    if (!sessionTarget) return;
    const uiWs = NeigeClient.helpers.getUiWorkspace(ctx);
    if (uiWs && typeof uiWs.openSession === 'function') {
      try {
        uiWs.openSession(sessionTarget);
        return;
      } catch (err) {
        NeigeClient.store.toast(`打开会话失败：${err?.message || err}`);
        return;
      }
    }
    NeigeClient.store.toast('当前界面暂无法直接跳转该会话，请从左侧工作区打开');
  },
};

NeigeClient.P0Banner = function P0Banner({ snapshot, act }) {
  if (!snapshot?.p0Banner) return null;
  const persona = NeigeClient.helpers.personaOf(snapshot);
  const L = NeigeClient.copy(persona);
  const p0Dec = (snapshot.decisions || []).find((d) => d.status === 'pending' && d.severity === 'P0');
  return h('div', { className: 'ng-p0', role: 'alert' },
    h('strong', null, 'P0'),
    h('span', { className: 'ng-grow' }, snapshot.p0Banner),
    p0Dec ? h('button', {
      className: 'ng-btn danger sm',
      onClick: async () => {
        try {
          await act('stack.pushTop', { kind: 'task', id: p0Dec.taskId });
          await act('p0.dismiss', {}, { silent: true });
        } catch { /* Toast 已提示 */ }
      },
    }, L.pushTop) : null,
    h('button', { className: 'ng-btn ghost sm', onClick: () => void act('p0.dismiss', {}).catch(() => {}) }, '知道了'));
};

/** 秘书反问 / 待定夺全局吸顶提醒条（切在项目/编队/日程页或查看某 Worker 时一眼可见，一键跳回对话并消警）。 */
NeigeClient.AttentionBanner = function AttentionBanner({ snapshot, act, visible, onGoChat }) {
  const att = snapshot?.secretary?.attention;
  if (!att || !visible) return null;
  const persona = NeigeClient.helpers.personaOf(snapshot);
  const L = NeigeClient.copy(persona);
  const isUrgent = att.kind === 'question' || att.gesture === 'urgent';
  const badge = att.kind === 'question' ? L.attentionQuestion : L.attentionPing;
  const ack = () => void act('secretary.ackAttention', {}, { silent: true, skipVersion: true }).catch(() => {});
  return h('div', { className: `ng-attn-bar${isUrgent ? ' urgent' : ''}`, role: 'status' },
    h('span', { className: 'ng-attn-dot', 'aria-hidden': true }),
    h('span', { className: `ng-tag ${isUrgent ? 'error' : 'warn'}` }, `${L.secretary} · ${badge}`),
    h('span', { className: 'ng-grow ng-truncate', title: att.message }, att.message),
    h('button', {
      type: 'button',
      className: 'ng-btn primary sm',
      onClick: () => {
        if (att.kind !== 'question') ack();
        onGoChat?.();
      },
    }, '去回复 →'),
    att.kind !== 'question' ? h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: ack }, '知道了') : null);
};

/** 行内快捷打标组件：展示已有标签（点 × 移出）+ 点「＋ 标签」就地复用已有标签或回车新建。 */
NeigeClient.QuickTagBar = function QuickTagBar({ tags = [], allTags = [], disabled = false, onChange, emptyHint = '＋ 标签' }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');

  const addTag = (raw) => {
    const list = String(raw || '').split(/[,，、;\s]+/).map((s) => s.trim().replace(/^#+/, '')).filter(Boolean);
    if (!list.length) return;
    const next = [...new Set([...tags, ...list])];
    onChange(next);
    setDraft('');
  };
  const removeTag = (tag) => onChange(tags.filter((t) => t !== tag));
  const suggestions = allTags.filter((t) => !tags.includes(t) && (!draft.trim() || t.toLowerCase().includes(draft.trim().toLowerCase())));

  return h('div', { className: 'ng-tag-editor', onClick: (e) => e.stopPropagation() },
    tags.map((tag) => h('span', { key: tag, className: 'ng-tag-pill' },
      `#${tag}`,
      h('button', { type: 'button', className: 'ng-tag-x', disabled, title: `移除 #${tag}`, onClick: () => removeTag(tag) }, '×'))),
    open
      ? h('div', { className: 'ng-tag-pop' },
        h('input', {
          className: 'ng-input ng-input-sm',
          style: { width: 130 },
          autoFocus: true,
          value: draft,
          placeholder: '输入标签后回车',
          onChange: (e) => setDraft(e.target.value),
          onKeyDown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addTag(draft); }
            if (e.key === 'Escape') { setOpen(false); setDraft(''); }
          },
        }),
        h('button', { type: 'button', className: 'ng-btn primary sm', disabled: disabled || !draft.trim(), onClick: () => addTag(draft) }, '加'),
        h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: () => { setOpen(false); setDraft(''); } }, '完成'),
        suggestions.length > 0 ? h('div', { className: 'ng-tag-suggest' },
          suggestions.slice(0, 10).map((t) => h('button', { key: t, type: 'button', className: 'ng-tag-pick', onClick: () => addTag(t) }, `+ #${t}`))) : null)
      : h('button', { type: 'button', className: 'ng-tag-add', disabled, onClick: () => setOpen(true) }, emptyHint));
};

/** 多标签组合筛选条（点击切换选中/取消，多选取交集）。 */
NeigeClient.TagFilterBar = function TagFilterBar({ allTags = [], selected = [], onToggle, onClear }) {
  if (!allTags.length) return null;
  return h('div', { className: 'ng-tag-filter-bar' },
    allTags.map((tag) => {
      const on = selected.includes(tag);
      return h('button', {
        key: tag,
        type: 'button',
        className: `ng-pill ng-tag-filter${on ? ' active' : ''}`,
        onClick: () => onToggle(tag),
      }, `#${tag}`);
    }),
    selected.length > 0 ? h('button', { type: 'button', className: 'ng-link', onClick: onClear }, '清空标签') : null);
};

/** 右侧栏：双 Tab「待处理（紧急/拍板/验收）」与「待开工（todo 队列，先交秘书聊再派）」；切回待处理或收起即休息边界。 */
NeigeClient.StackRightRail = function StackRightRail({ ctx, onCollapse, onSwitchToChat }) {
  const { snapshot, loading, error, busy, act, refresh, openCleanup } = NeigeClient.useNeige();
  const [railTab, setRailTab] = useState('pending'); // 'pending' | 'backlog'
  const [projFilter, setProjFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState([]);
  const [query, setQuery] = useState('');
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [expandedKey, setExpandedKey] = useState(null);
  const [showLater, setShowLater] = useState(false);
  const [dragKey, setDragKey] = useState(null);
  const [overKey, setOverKey] = useState(null);

  const H = NeigeClient.helpers;
  const persona = H.personaOf(snapshot);
  const L = NeigeClient.copy(persona);
  const allTags = useMemo(() => H.allTagsOf(snapshot), [snapshot]);
  const toggleTag = (tag) => setTagFilter((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));

  const indexed = useMemo(() => (snapshot?.stackOrder || []).map((ref, idx) => ({ ...H.stackItem(snapshot, ref), idx })), [snapshot]);
  const allBacklog = useMemo(() => (snapshot?.tasks || []).filter((t) => !t.archived && t.status === 'todo'), [snapshot]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return indexed.filter((row) => {
      if (projFilter === '__direct__' && row.projectId) return false;
      if (projFilter !== 'all' && projFilter !== '__direct__' && row.projectId !== projFilter) return false;
      if (typeFilter !== 'all' && row.type !== typeFilter) return false;
      const effTags = H.effectiveTagsOf(snapshot, row.entity, row.ref.kind);
      if (!H.matchesTags(effTags, tagFilter)) return false;
      if (q && !`${row.title} ${row.reason || ''} ${H.projectOf(snapshot, row.projectId)?.name || ''} ${effTags.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [indexed, projFilter, typeFilter, tagFilter, query, snapshot]);
  const filteredBacklog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allBacklog.filter((t) => {
      if (projFilter === '__direct__' && t.projectId) return false;
      if (projFilter !== 'all' && projFilter !== '__direct__' && t.projectId !== projFilter) return false;
      const effTags = H.effectiveTagsOf(snapshot, t, 'task');
      if (!H.matchesTags(effTags, tagFilter)) return false;
      if (q && !`${t.title} ${t.desc || ''} ${H.projectOf(snapshot, t.projectId)?.name || ''} ${effTags.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allBacklog, projFilter, tagFilter, query, snapshot]);

  const toggleSelect = (key) => setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const runAct = (action, args) => void act(action, args).catch(() => {});
  const discussTodoTask = (task) => {
    runAct('secretary.takeover', {
      kind: 'task',
      taskId: task.id,
      mode: 'discuss_todo',
      reason: '用户从待开工队列点选此项，请先简述范围、目录/分支与模型建议并请用户确认后再派发',
    });
    onSwitchToChat?.();
  };

  if (loading && !snapshot) return h('div', { className: 'ng-root ng-rail' }, h('div', { className: 'ng-empty' }, '加载中…'));
  if (error && !snapshot) return h('div', { className: 'ng-root ng-rail' }, h('div', { className: 'ng-empty ng-err-text' }, error));

  const isBacklogTab = railTab === 'backlog';
  const topRow = indexed[0];
  const nextBacklog = filteredBacklog[0] || allBacklog[0] || null;
  const topHidden = !isBacklogTab && topRow && !filtered.some((r) => r.key === topRow.key);
  const laterRefs = snapshot?.laterOrder || [];
  const baseListForProjCount = isBacklogTab ? allBacklog : indexed;

  return h('section', { className: 'ng-root ng-rail', 'data-ng-persona': persona, 'aria-label': L.railTitle },
    h('div', { className: 'ng-rail-head' },
      h('strong', { style: { fontSize: 13 } }, L.railTitle),
      snapshot?.metrics?.errorCount > 0 ? h('span', { className: 'ng-badge err' }, `异常 ${snapshot.metrics.errorCount}`) : null,
      h('div', { className: 'ng-row', style: { marginLeft: 'auto', gap: 4 } },
        !isBacklogTab && topRow ? h('button', {
          className: 'ng-btn primary sm',
          disabled: busy,
          title: `请${L.secretary}在对话中带我推进 #1：${topRow.title}`,
          onClick: () => {
            runAct('secretary.takeover', {
              kind: topRow.ref.kind,
              ...(topRow.ref.kind === 'requirement' ? { requirementId: topRow.ref.id } : { taskId: topRow.ref.id }),
              mode: 'advance',
              reason: topRow.reason || '',
            });
            onSwitchToChat?.();
          },
        }, '推进 #1') : null,
        isBacklogTab && indexed.length === 0 && nextBacklog ? h('button', {
          className: 'ng-btn primary sm',
          disabled: busy,
          title: `待处理已清零，请${L.secretary}先聊下一项：${nextBacklog.title}`,
          onClick: () => discussTodoTask(nextBacklog),
        }, L.discussNext) : null,
        h('button', { className: 'ng-icon-btn', style: { width: 25, height: 25, border: 0 }, title: L.cleanupTitle, 'aria-label': L.cleanupTitle, onClick: () => openCleanup({ scope: 'stack' }) }, h(NeigeClient.ArchiveIcon, { size: 14 })),
        h('button', { className: 'ng-btn ghost sm', disabled: busy, onClick: () => void refresh() }, '刷新'),
        onCollapse ? h('button', { className: 'ng-icon-btn', style: { width: 24, height: 24 }, title: '收起右侧栏', 'aria-label': '收起右侧栏', onClick: onCollapse }, '⇥') : null)),

    h('div', { className: 'ng-rail-tabs', role: 'tablist', 'aria-label': '右侧队列切换' },
      h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': !isBacklogTab,
        className: `ng-rail-tab${!isBacklogTab ? ' active' : ''}`,
        onClick: () => setRailTab('pending'),
      },
        h('span', null, L.railTabPending),
        h('span', { className: `ng-badge${snapshot?.metrics?.errorCount > 0 ? ' err' : ''}` }, indexed.length)),
      h('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': isBacklogTab,
        className: `ng-rail-tab${isBacklogTab ? ' active' : ''}`,
        onClick: () => setRailTab('backlog'),
      },
        h('span', null, L.railTabBacklog),
        h('span', { className: 'ng-badge' }, allBacklog.length))),

    h('div', { className: `ng-rail-filters${isBacklogTab ? ' single' : ''}` },
      h('select', { className: 'ng-select', value: projFilter, onChange: (e) => setProjFilter(e.target.value), 'aria-label': '按项目筛选' },
        h('option', { value: 'all' }, `全部项目 (${baseListForProjCount.length})`),
        h('option', { value: '__direct__' }, `直属任务 (${baseListForProjCount.filter((r) => !r.projectId).length})`),
        (snapshot?.projects || []).map((p) => {
          const cnt = baseListForProjCount.filter((r) => r.projectId === p.id).length;
          return h('option', { key: p.id, value: p.id }, `${p.short || p.name} (${cnt})`);
        })),
      !isBacklogTab ? h('select', { className: 'ng-select', value: typeFilter, onChange: (e) => setTypeFilter(e.target.value), 'aria-label': '按类型筛选' },
        h('option', { value: 'all' }, L.typeLabels.all),
        h('option', { value: 'error' }, L.typeLabels.error),
        h('option', { value: 'decision' }, L.typeLabels.decision),
        h('option', { value: 'review' }, L.typeLabels.review),
        h('option', { value: 'shaping' }, L.typeLabels.shaping)) : null),

    h('div', { className: 'ng-rail-search' },
      h('input', { className: 'ng-input ng-input-sm', value: query, onChange: (e) => setQuery(e.target.value), placeholder: isBacklogTab ? L.railBacklogSearch : L.railSearch }),
      allTags.length > 0 ? h('div', { style: { marginTop: 6 } },
        h(NeigeClient.TagFilterBar, { allTags, selected: tagFilter, onToggle: toggleTag, onClear: () => setTagFilter([]) })) : null),

    topHidden ? h('div', { className: 'ng-anchor' },
      h('span', { className: 'ng-truncate' }, `${L.topBadge}：${topRow.title}`),
      h('button', { className: 'ng-link', onClick: () => { setProjFilter('all'); setTypeFilter('all'); setTagFilter([]); setQuery(''); } }, '查看全部')) : null,

    !isBacklogTab && selectedKeys.length > 0 ? h('div', { className: 'ng-batch' },
      h('span', null, `已选 ${selectedKeys.length} 项`),
      h('button', { className: 'ng-btn sm', disabled: busy, onClick: () => { runAct('stack.moveToLater', { keys: selectedKeys }); setSelectedKeys([]); } }, L.batchLater),
      h('button', { className: 'ng-link', onClick: () => setSelectedKeys([]) }, '取消')) : null,

    h('div', { className: 'ng-rail-scroll' },
      isBacklogTab
        ? (filteredBacklog.length > 0
          ? filteredBacklog.map((t, idx) => {
            const proj = H.projectOf(snapshot, t.projectId);
            const effTags = H.effectiveTagsOf(snapshot, t, 'task');
            const isOpen = expandedKey === `todo:${t.id}`;
            return h('article', { key: t.id, className: `ng-scard${idx === 0 && indexed.length === 0 ? ' top' : ''}` },
              h('div', { className: 'ng-scard-r1' },
                h('span', { className: 'ng-scard-idx' }, `#${idx + 1}`),
                h('button', {
                  className: 'ng-scard-title ng-truncate',
                  title: '展开查看详情',
                  onClick: () => setExpandedKey((k) => (k === `todo:${t.id}` ? null : `todo:${t.id}`)),
                }, t.title)),
              t.desc ? h('div', { className: 'ng-scard-r2 ng-truncate', style: { marginLeft: 0 } }, t.desc) : null,
              isOpen ? h('div', { className: 'ng-scard-detail', style: { marginLeft: 0 } },
                h('div', { className: 'ng-muted', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, t.desc || '暂无详细说明'),
                t.worktreeBranch ? h('div', { className: 'ng-muted', style: { marginTop: 4 } }, `分支：${t.worktreeBranch}`) : null,
                h('div', { className: 'ng-row', style: { gap: 5, marginTop: 6 } },
                  h('button', { className: 'ng-btn primary sm', disabled: busy, onClick: () => discussTodoTask(t) }, L.discussTodo),
                  h('button', { className: 'ng-btn ghost sm', disabled: busy, onClick: () => runAct('task.dispatch', { taskId: t.id }) }, L.directDispatch))) : null,
              h('div', { className: 'ng-scard-r3', style: { marginLeft: 0, marginTop: 6 } },
                h('span', { className: 'ng-proj-chip' }, proj ? (proj.short || proj.name) : '直属'),
                effTags.slice(0, 2).map((tag) => h('span', { key: tag, className: 'ng-proj-chip' }, `#${tag}`)),
                h('span', { className: 'ng-scard-ops' },
                  h('button', { className: 'ng-btn primary sm', style: { height: 22, padding: '0 8px', fontSize: 11.5 }, disabled: busy, onClick: () => discussTodoTask(t) }, L.discussTodo),
                  h('button', { className: 'ng-link', disabled: busy, title: '跳过秘书直接派发 Worker', onClick: () => runAct('task.dispatch', { taskId: t.id }) }, L.directDispatch))));
          })
          : h('div', { className: 'ng-empty' }, allBacklog.length === 0 ? L.railBacklogEmpty : `当前筛选 0 项 · 全部 ${allBacklog.length} 项`))
        : (filtered.length > 0
          ? filtered.map((row) => {
          const isTop = row.idx === 0;
          const isOpen = expandedKey === row.key;
          const proj = H.projectOf(snapshot, row.projectId);
          const isReq = row.ref.kind === 'requirement';
          const isReqShaping = isReq && row.entity?.status === 'shaping';
          const isReqAccept = isReq && row.entity?.status === 'candidate_acceptance';
          const reqSlices = isReq && Array.isArray(row.entity?.slices) ? row.entity.slices : [];
          const run = !isReq ? H.latestRunOf(snapshot, row.ref.id) : null;
          const dec = !isReq ? H.pendingDecisionOf(snapshot, row.ref.id) : null;
          const failedCmd = !isReq ? H.failedCommandOf(snapshot, row.ref.id) : null;
          const canRestart = !isReq && ['error', 'interrupted'].includes(row.entity?.status);
          const canComplete = !isReq && ['review', 'candidate_acceptance', 'waiting_decision'].includes(row.entity?.status);
          const advanceThis = () => {
            runAct('secretary.takeover', {
              kind: row.ref.kind,
              ...(isReq ? { requirementId: row.ref.id } : { taskId: row.ref.id }),
              mode: canRestart || failedCmd ? 'takeover' : 'advance',
              reason: dec?.blocker || run?.errorDetail || run?.stepNote || row.reason || '',
            });
            onSwitchToChat?.();
          };
          const detailText = isReq
            ? [
              row.entity?.outcome || '',
              reqSlices.length ? `验收切片（${reqSlices.filter((s) => s.status === 'passed').length}/${reqSlices.length} 已通过）：\n${reqSlices.map((s) => `${s.status === 'passed' ? '✓' : '○'} ${s.title}`).join('\n')}` : '',
            ].filter(Boolean).join('\n\n') || '暂无更多详情'
            : (dec?.blocker || run?.reply?.slice(0, 220) || run?.errorDetail || run?.stepNote || row.entity?.desc || '暂无更多详情');
          return h('article', {
            key: row.key,
            className: `ng-scard${isTop ? ' top' : ''}${dragKey === row.key ? ' dragging' : ''}${overKey === row.key ? ' drag-over' : ''}`,
            draggable: true,
            onDragStart: (e) => { setDragKey(row.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', row.key); },
            onDragEnd: () => { setDragKey(null); setOverKey(null); },
            onDragOver: (e) => { if (dragKey && dragKey !== row.key) { e.preventDefault(); setOverKey(row.key); } },
            onDrop: (e) => { e.preventDefault(); if (dragKey && dragKey !== row.key) runAct('stack.reorder', { fromKey: dragKey, toKey: row.key }); setDragKey(null); setOverKey(null); },
          },
            h('div', { className: 'ng-scard-r1' },
              h('span', { className: 'ng-drag', title: '拖拽调整顺序' }, '⋮⋮'),
              h('input', { type: 'checkbox', checked: selectedKeys.includes(row.key), onChange: () => toggleSelect(row.key), 'aria-label': `勾选 ${row.title}` }),
              h('span', { className: 'ng-scard-idx' }, isTop ? '#1' : `#${row.idx + 1}`),
              h('button', {
                className: 'ng-scard-title ng-truncate',
                title: '展开查看摘要与操作',
                onClick: () => setExpandedKey((k) => (k === row.key ? null : row.key)),
              }, row.title)),
            h('div', { className: 'ng-scard-r2 ng-truncate' }, row.reason || '待处理'),
            isOpen ? h('div', { className: 'ng-scard-detail' },
              h('div', { className: 'ng-muted', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, detailText),
              h('div', { className: 'ng-row', style: { gap: 5, marginTop: 6 } },
                isReqAccept ? h('button', { className: 'ng-btn primary sm', disabled: busy, onClick: () => runAct('requirement.verify', { requirementId: row.ref.id, pass: true }) }, L.verifyReqPass) : null,
                isReqShaping ? h('button', { className: 'ng-btn primary sm', disabled: busy, onClick: () => runAct('requirement.confirmShaping', { requirementId: row.ref.id }) }, L.confirmShaping) : null,
                h('button', { className: `ng-btn${!isReqAccept && !isReqShaping && !canComplete ? ' primary' : ''} sm`, disabled: busy, onClick: advanceThis }, canRestart || failedCmd ? `交${L.secretary}接手` : `请${L.secretary}推进`),
                failedCmd ? h('button', { className: 'ng-btn sm', disabled: busy, onClick: () => runAct('command.retry', { commandId: failedCmd.id }) }, '重发指令') : null,
                canRestart ? h('button', { className: 'ng-btn sm', disabled: busy, onClick: () => runAct('task.restartError', { taskId: row.ref.id }) }, '重派') : null,
                canComplete ? h('button', { className: 'ng-btn primary sm', disabled: busy, onClick: () => runAct('task.update', { taskId: row.ref.id, status: 'done' }) }, '标完成') : null,
                run?.sessionId && !run.simulated ? h('button', { className: 'ng-btn sm', onClick: () => H.openNativeSession(ctx, run.sessionId) }, '进会话 ↗') : null,
                h('button', { className: 'ng-btn ghost sm', disabled: busy, onClick: () => runAct('stack.moveToLater', { keys: [row.key] }) }, '暂放'))) : null,
            h('div', { className: 'ng-scard-r3' },
              h('span', { className: `ng-tag ${row.badgeCls || ''}` }, row.badge || '待处理'),
              h('span', { className: 'ng-proj-chip' }, proj ? (proj.short || proj.name) : '直属'),
              h('span', { className: 'ng-scard-ops' },
                run?.sessionId && !run.simulated ? h('button', { className: 'ng-link', onClick: () => H.openNativeSession(ctx, run.sessionId) }, '会话↗') : null,
                isReqAccept ? h('button', { className: 'ng-link', disabled: busy, onClick: () => runAct('requirement.verify', { requirementId: row.ref.id, pass: true }) }, L.verifyReqPass) : null,
                isReqShaping ? h('button', { className: 'ng-link', disabled: busy, onClick: () => runAct('requirement.confirmShaping', { requirementId: row.ref.id }) }, L.confirmShaping) : null,
                h('button', { className: 'ng-link', disabled: busy, onClick: advanceThis }, canRestart || failedCmd ? `交${L.secretary}` : '推进'),
                canComplete ? h('button', { className: 'ng-link', disabled: busy, onClick: () => runAct('task.update', { taskId: row.ref.id, status: 'done' }) }, '完成') : null,
                h('button', { className: 'ng-link', disabled: busy, onClick: () => runAct('stack.moveToLater', { keys: [row.key] }) }, '暂放'))));
        })
          : h('div', { className: 'ng-empty' },
            indexed.length === 0
              ? h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 } },
                h('span', null, L.railEmpty),
                allBacklog.length > 0 ? h('button', {
                  type: 'button',
                  className: 'ng-btn sm',
                  onClick: () => setRailTab('backlog'),
                }, `查看${L.railTabBacklog} (${allBacklog.length}) →`) : null)
              : `当前筛选 0 项 · 全部 ${indexed.length} 项`))),

    !isBacklogTab ? h('div', { className: 'ng-later' },
      h('button', { className: 'ng-later-head', onClick: () => setShowLater((v) => !v) },
        h('span', null, L.laterTitle),
        h('span', { className: 'ng-badge' }, laterRefs.length),
        h('span', { className: 'ng-muted', style: { marginLeft: 'auto' } }, showLater ? '收起 ▾' : '展开 ▴')),
      showLater ? h('div', { className: 'ng-later-list' },
        laterRefs.length > 0
          ? laterRefs.map((ref) => {
            const item = H.stackItem(snapshot, ref);
            const proj = H.projectOf(snapshot, item.projectId);
            return h('div', { key: item.key, className: 'ng-later-row' },
              proj ? h('span', { className: 'ng-proj-chip' }, proj.short || proj.name) : null,
              h('span', { className: 'ng-grow ng-truncate' }, item.title),
              h('button', { className: 'ng-link', disabled: busy, onClick: () => runAct('stack.restoreFromLater', { kind: ref.kind, id: ref.id }) }, L.restoreAction));
          })
          : h('div', { className: 'ng-empty', style: { padding: '12px' } }, L.laterEmpty)) : null) : null);
};

/** 统一手动编辑弹窗（项目 / 需求 / 任务，支持勾选 DSH 真实工作区）。 */
NeigeClient.EditorModal = function EditorModal() {
  const { snapshot, modalState, closeModal, act, busy } = NeigeClient.useNeige();
  const spec = modalState?.kind === 'editor' ? modalState.spec : null;
  const H = NeigeClient.helpers;
  const [form, setForm] = useState({});
  const [pickedWs, setPickedWs] = useState([]);

  useEffect(() => {
    if (!spec || !snapshot) return;
    if (spec.kind === 'project') {
      const p = spec.id ? H.projectOf(snapshot, spec.id) : null;
      const boundStratId = p ? (p.strategyId || snapshot?.settings?.modelPolicy?.projectBindings?.[p.id] || '') : '';
      setForm({
        name: p?.name || '',
        short: p?.short || '',
        tagsText: (p?.tags || []).join(', '),
        policy: p?.policy || '',
        status: p?.status || 'active',
        strategyId: boundStratId,
      });
      setPickedWs(p?.workspaceIds || []);
    } else if (spec.kind === 'requirement') {
      const r = spec.id ? H.reqOf(snapshot, spec.id) : null;
      setForm({
        projectId: r?.projectId || spec.projectId || snapshot.projects?.[0]?.id || '',
        title: r?.title || '',
        tagsText: (r?.tags || []).join(', '),
        outcome: r?.outcome || '',
        dueDate: r?.dueDate || '',
        slicesText: r ? (r.slices || []).map((s) => `${s.title} | ${s.criterion}`).join('\n') : '主交付验收项 | 提交可核验证据',
      });
    } else if (spec.kind === 'task') {
      const t = spec.id ? H.taskOf(snapshot, spec.id) : null;
      setForm({
        projectId: t ? (t.projectId || '') : (spec.projectId ?? ''),
        requirementId: t?.requirementId || spec.requirementId || '',
        title: t?.title || '',
        tagsText: (t?.tags || []).join(', '),
        desc: t?.desc || '',
        dueDate: t?.dueDate || '',
        followUpAt: t?.followUpAt || '',
        worktreeBranch: t?.worktreeBranch || '',
        acceptanceText: t ? (t.acceptance || []).join('\n') : '提交可核验结果',
      });
    }
  }, [spec]);

  if (!spec || !snapshot) return null;
  const persona = H.personaOf(snapshot);
  const hostWs = snapshot.hostWorkspaces || [];
  const toggleWs = (id) => setPickedWs((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const onSubmit = async (e) => {
    e.preventDefault();
    try {
      if (spec.kind === 'project') {
        for (const wsId of pickedWs) {
          const hw = hostWs.find((w) => (w.workspaceId || w.id) === wsId);
          if (hw && !(snapshot.workspaces || []).some((w) => w.id === wsId)) {
            await act('workspace.upsert', { id: wsId, name: hw.title || hw.path || wsId, basePath: hw.path || '' }, { silent: true, skipVersion: true });
          }
        }
        const tags = String(form.tagsText || '').split(/[,，、;\s]+/).map((s) => s.trim()).filter(Boolean);
        const args = {
          name: form.name,
          short: form.short,
          tags,
          policy: form.policy,
          status: form.status,
          workspaceIds: pickedWs,
          strategyId: form.strategyId || null,
        };
        if (spec.id) await act('project.update', { projectId: spec.id, ...args }, { skipVersion: true });
        else await act('project.create', args, { skipVersion: true });
      } else if (spec.kind === 'requirement') {
        const slices = String(form.slicesText || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
          const [title, criterion] = line.split('|').map((s) => s.trim());
          return { title, criterion: criterion || '提交可核验证据', critical: true };
        });
        const tags = String(form.tagsText || '').split(/[,，、;\s]+/).map((s) => s.trim().replace(/^#+/, '')).filter(Boolean);
        const args = { projectId: form.projectId, title: form.title, tags, outcome: form.outcome, dueDate: form.dueDate || null, slices };
        if (spec.id) await act('requirement.update', { requirementId: spec.id, ...args });
        else await act('requirement.create', args);
      } else if (spec.kind === 'task') {
        const acceptance = String(form.acceptanceText || '').split('\n').map((l) => l.trim()).filter(Boolean);
        const tags = String(form.tagsText || '').split(/[,，、;\s]+/).map((s) => s.trim().replace(/^#+/, '')).filter(Boolean);
        const args = {
          projectId: form.projectId || null,
          requirementId: form.requirementId || null,
          title: form.title,
          tags,
          desc: form.desc,
          dueDate: form.dueDate || null,
          followUpAt: form.followUpAt || null,
          worktreeBranch: form.worktreeBranch || '',
          acceptance,
        };
        if (spec.id) await act('task.update', { taskId: spec.id, ...args });
        else await act('task.create', args);
      }
      closeModal();
    } catch { /* Toast 已提示 */ }
  };

  const titleMap = { project: spec.id ? '编辑项目' : '新建项目', requirement: spec.id ? '编辑需求' : '新建需求', task: spec.id ? '编辑任务' : '新建任务' };
  const existingTask = spec.kind === 'task' && spec.id ? H.taskOf(snapshot, spec.id) : null;

  return h(NeigeClient.Portal, null,
    h('div', { className: 'ng-root ng-backdrop', 'data-ng-persona': persona, onMouseDown: (e) => { if (e.target === e.currentTarget) closeModal(); } },
      h('form', { className: 'ng-modal', onSubmit },
        h('div', { className: 'ng-modal-head' },
          h('strong', { style: { fontSize: 15 } }, titleMap[spec.kind]),
          h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: closeModal }, '✕')),
        h('div', { className: 'ng-modal-body' },
          spec.kind === 'project' ? h(React.Fragment, null,
            h('div', { className: 'ng-grid2' },
              h('label', { className: 'ng-field' }, h('span', null, '项目名称'), h('input', { className: 'ng-input', required: true, value: form.name || '', onChange: (e) => setForm((p) => ({ ...p, name: e.target.value })) })),
              h('label', { className: 'ng-field' }, h('span', null, '简称'), h('input', { className: 'ng-input', value: form.short || '', placeholder: '2～4 字', onChange: (e) => setForm((p) => ({ ...p, short: e.target.value })) }))),
            h('label', { className: 'ng-field' }, h('span', null, '标签（逗号或空格分隔）'), h('input', { className: 'ng-input', value: form.tagsText || '', placeholder: '例如：电商, 前端, 客户端', onChange: (e) => setForm((p) => ({ ...p, tagsText: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '项目规则与模型偏好'), h('textarea', { className: 'ng-textarea', value: form.policy || '', onChange: (e) => setForm((p) => ({ ...p, policy: e.target.value })) })),
            h('div', { className: 'ng-grid2' },
              h('label', { className: 'ng-field' }, h('span', null, '状态'),
                h('select', { className: 'ng-select', value: form.status || 'active', onChange: (e) => setForm((p) => ({ ...p, status: e.target.value })) },
                  h('option', { value: 'active' }, '活跃'),
                  h('option', { value: 'on_hold' }, '已搁置'))),
              h('label', { className: 'ng-field' }, h('span', null, '绑定模型策略'),
                h('select', { className: 'ng-select', value: form.strategyId || '', onChange: (e) => setForm((p) => ({ ...p, strategyId: e.target.value })) },
                  (() => {
                    const mp = snapshot?.settings?.modelPolicy || {};
                    const strats = Array.isArray(mp.strategies) ? mp.strategies : [];
                    const defStrat = strats.find((s) => s.id === mp.defaultStrategyId);
                    return [
                      h('option', { key: '__global__', value: '' }, defStrat ? `跟随全局默认（${defStrat.name}）` : '跟随全局默认'),
                      ...strats.map((s) => h('option', { key: s.id, value: s.id }, `${s.name}${s.mode === 'fixed' ? ' · 固定' : ` · ${(s.rules || []).length}条规则`}`)),
                    ];
                  })()))),
            hostWs.length > 0 ? h('div', { className: 'ng-field' },
              h('span', null, `绑定工作区（已选 ${pickedWs.length}）`),
              h('div', { className: 'ng-ws-picker' },
                hostWs.map((w) => {
                  const wid = w.workspaceId || w.id;
                  return h('label', { key: wid, className: 'ng-ws-pick-row' },
                    h('input', { type: 'checkbox', checked: pickedWs.includes(wid), onChange: () => toggleWs(wid) }),
                    h('div', null, h('div', { style: { fontWeight: 600 } }, w.title || wid), h('div', { className: 'ng-muted ng-mono' }, w.path || '')));
                }))) : null) : null,

          spec.kind === 'requirement' ? h(React.Fragment, null,
            h('label', { className: 'ng-field' }, h('span', null, '所属项目'),
              h('select', { className: 'ng-select', value: form.projectId || '', onChange: (e) => setForm((p) => ({ ...p, projectId: e.target.value })) },
                (snapshot.projects || []).map((p) => h('option', { key: p.id, value: p.id }, p.name)))),
            h('label', { className: 'ng-field' }, h('span', null, '需求标题'), h('input', { className: 'ng-input', required: true, value: form.title || '', onChange: (e) => setForm((p) => ({ ...p, title: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '补充标签（自动继承所属项目标签）'), h('input', { className: 'ng-input', value: form.tagsText || '', placeholder: '例如：客户端, 发版', onChange: (e) => setForm((p) => ({ ...p, tagsText: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '验收目标'), h('textarea', { className: 'ng-textarea', value: form.outcome || '', onChange: (e) => setForm((p) => ({ ...p, outcome: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '截止日期'), h('input', { className: 'ng-input', type: 'date', value: form.dueDate || '', onChange: (e) => setForm((p) => ({ ...p, dueDate: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '验收项（每行：标题 | 验收标准）'), h('textarea', { className: 'ng-textarea', value: form.slicesText || '', onChange: (e) => setForm((p) => ({ ...p, slicesText: e.target.value })) }))) : null,

          spec.kind === 'task' ? h(React.Fragment, null,
            h('label', { className: 'ng-field' }, h('span', null, '所属项目'),
              h('select', { className: 'ng-select', value: form.projectId || '', onChange: (e) => setForm((p) => ({ ...p, projectId: e.target.value })) },
                h('option', { value: '' }, '不归属项目（直属独立任务）'),
                (snapshot.projects || []).map((p) => h('option', { key: p.id, value: p.id }, p.name)))),
            h('label', { className: 'ng-field' }, h('span', null, '任务标题'), h('input', { className: 'ng-input', required: true, value: form.title || '', onChange: (e) => setForm((p) => ({ ...p, title: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '补充标签（自动继承所属项目标签）'), h('input', { className: 'ng-input', value: form.tagsText || '', placeholder: '例如：前端, 紧急', onChange: (e) => setForm((p) => ({ ...p, tagsText: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '详细说明'), h('textarea', { className: 'ng-textarea', value: form.desc || '', onChange: (e) => setForm((p) => ({ ...p, desc: e.target.value })) })),
            h('div', { className: 'ng-grid2' },
              h('label', { className: 'ng-field' }, h('span', null, '截止日期'), h('input', { className: 'ng-input', type: 'date', value: form.dueDate || '', onChange: (e) => setForm((p) => ({ ...p, dueDate: e.target.value })) })),
              h('label', { className: 'ng-field' }, h('span', null, '外部回访时刻'), h('input', { className: 'ng-input', value: form.followUpAt || '', placeholder: '2026-12-03T09:00', onChange: (e) => setForm((p) => ({ ...p, followUpAt: e.target.value })) }))),
            h('label', { className: 'ng-field' }, h('span', null, 'Worktree 分支'), h('input', { className: 'ng-input', value: form.worktreeBranch || '', placeholder: '非代码仓任务可留空', onChange: (e) => setForm((p) => ({ ...p, worktreeBranch: e.target.value })) })),
            h('label', { className: 'ng-field' }, h('span', null, '验收标准（每行一条）'), h('textarea', { className: 'ng-textarea', value: form.acceptanceText || '', onChange: (e) => setForm((p) => ({ ...p, acceptanceText: e.target.value })) }))) : null),
        h('div', { className: 'ng-modal-foot' },
          existingTask && ['todo', 'cancelled'].includes(existingTask.status)
            ? h('button', { type: 'button', className: 'ng-btn danger', style: { marginRight: 'auto' }, onClick: async () => { await act('task.delete', { taskId: existingTask.id }); closeModal(); } }, '删除任务')
            : null,
          h('button', { type: 'button', className: 'ng-btn', onClick: closeModal }, '取消'),
          h('button', { type: 'submit', className: 'ng-btn primary', disabled: busy }, busy ? '保存中…' : '保存')))));
};

/** 三档清理弹窗（一档默认勾选，二/三档默认不勾）。 */
NeigeClient.CleanupModal = function CleanupModal() {
  const { snapshot, modalState, closeModal, act, busy } = NeigeClient.useNeige();
  const spec = modalState?.kind === 'cleanup' ? modalState.spec : null;
  const [preview, setPreview] = useState(null);
  const [tier1, setTier1] = useState(true);
  const [tier2, setTier2] = useState(false);
  const [tier3, setTier3] = useState(false);

  useEffect(() => {
    if (!spec) return;
    setTier1(true); setTier2(false); setTier3(false); setPreview(null);
    void act('cleanup.preview', { scope: spec.scope || 'all', projectId: spec.projectId }, { silent: true, skipVersion: true })
      .then((res) => setPreview(res?.data || null))
      .catch(() => {});
  }, [spec]);

  if (!spec || !snapshot) return null;
  const H = NeigeClient.helpers;
  const persona = H.personaOf(snapshot);
  const L = NeigeClient.copy(persona);
  const proj = spec.projectId && spec.projectId !== 'all' ? H.projectOf(snapshot, spec.projectId) : null;

  const submit = async () => {
    try {
      await act('cleanup.apply', { scope: spec.scope || 'all', projectId: spec.projectId, tier1, tier2, tier3 });
      closeModal();
    } catch { /* Toast 已提示 */ }
  };

  return h(NeigeClient.Portal, null,
    h('div', { className: 'ng-root ng-backdrop', 'data-ng-persona': persona, onMouseDown: (e) => { if (e.target === e.currentTarget) closeModal(); } },
      h('div', { className: 'ng-modal' },
        h('div', { className: 'ng-modal-head' },
          h('div', { className: 'ng-row', style: { gap: 7 } },
            h(NeigeClient.ArchiveIcon, { size: 16 }),
            h('strong', { style: { fontSize: 15 } }, proj ? `${L.cleanupTitle} · ${proj.name}` : L.cleanupTitle)),
          h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: closeModal }, '✕')),
        h('div', { className: 'ng-modal-body' },
          h('div', { className: 'ng-protect' },
            '自动保护：',
            h('strong', null, preview?.protectedRunning ?? snapshot.metrics?.runningCount ?? 0),
            ` 项${L.protectRunning} · `,
            h('strong', null, preview?.protectedStack ?? snapshot.metrics?.stackCount ?? 0),
            ` 项${L.protectStack}`),
          h('label', { className: 'ng-clean-opt' },
            h('input', { type: 'checkbox', checked: tier1, onChange: (e) => setTier1(e.target.checked) }),
            h('div', null,
              h('strong', null, '一档：归档已结项与历史异常执行（可随时查阅）'),
              h('div', { className: 'ng-muted' }, preview
                ? `${preview.tier1Tasks?.length || 0} 项已结任务 · ${preview.tier1Reqs?.length || 0} 项已结需求 · ${preview.tier1Runs?.length || 0} 条历史/异常执行 · ${preview.tier1Events?.length || 0} 条旧日志`
                : '正在统计…'))),
          h('label', { className: 'ng-clean-opt' },
            h('input', { type: 'checkbox', checked: tier2, onChange: (e) => setTier2(e.target.checked) }),
            h('div', null,
              h('strong', null, '二档：取消长期静置待办 + 彻底清除历史异常/已归档执行留痕'),
              h('div', { className: 'ng-muted' }, preview
                ? `${preview.tier2StaleTodos?.length || 0} 项静置待办 · ${preview.tier2PurgeRuns?.length || 0} 条历史执行留痕`
                : '…'))),
          h('label', { className: 'ng-clean-opt' },
            h('input', { type: 'checkbox', checked: tier3, onChange: (e) => setTier3(e.target.checked) }),
            h('div', null,
              h('strong', null, '三档：移除已合并旧分支记录'),
              h('div', { className: 'ng-muted' }, preview ? `${preview.tier3Worktrees?.length || 0} 条` : '…')))),
        h('div', { className: 'ng-modal-foot' },
          h('button', { type: 'button', className: 'ng-btn', onClick: closeModal }, '取消'),
          h('button', { type: 'button', className: 'ng-btn primary', disabled: busy || (!tier1 && !tier2 && !tier3), onClick: submit }, busy ? '执行中…' : '执行清理')))));
};

/** 工作台直达规制/设置弹窗（与 DSH 原生设置页共用同一套 SettingsSection）。 */
NeigeClient.SettingsModal = function SettingsModal() {
  const { snapshot, modalState, closeModal } = NeigeClient.useNeige();
  if (modalState?.kind !== 'settings') return null;
  const persona = NeigeClient.helpers.personaOf(snapshot);
  const L = NeigeClient.copy(persona);

  return h(NeigeClient.Portal, null,
    h('div', { className: 'ng-root ng-backdrop', 'data-ng-persona': persona, onMouseDown: (e) => { if (e.target === e.currentTarget) closeModal(); } },
      h('div', { className: 'ng-modal', style: { width: 'min(780px, 94vw)' } },
        h('div', { className: 'ng-modal-head' },
          h('div', { className: 'ng-row', style: { gap: 7 } },
            h(NeigeClient.SettingsIcon, { persona, size: 16 }),
            h('strong', { style: { fontSize: 15 } }, L.settingsTitle)),
          h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: closeModal }, '✕')),
        h('div', { className: 'ng-modal-body' },
          h(NeigeClient.SettingsSection, { compact: true })))));
};

/**
 * 内阁右侧停靠多标签文件预览面板（对标 DSH 原生右侧栏：边看预览边在左侧对话）：
 * - 支持多文件标签页切换与独立关闭、左侧拖拽自由调宽（持久化宽度）、全屏展开；
 * - 支持 HTML 沙箱完整高度渲染与源码切换、图片自适应、PDF 内嵌、代码/文本行号定位滚动。
 */
NeigeClient.PreviewDockPanel = function PreviewDockPanel() {
  const {
    previewTabs, activePreviewId, previewOpen, previewFullscreen,
    selectPreviewTab, closePreviewTab, closePreviewDock, togglePreviewFullscreen, reloadPreviewTab, showToast,
  } = NeigeClient.useNeige();

  const [dockWidth, setDockWidth] = useState(() => {
    try {
      const saved = Number(typeof localStorage !== 'undefined' && localStorage.getItem('neige:previewWidth:v1'));
      if (Number.isFinite(saved) && saved >= 360 && saved <= 1400) return saved;
    } catch { /* 忽略 */ }
    return typeof window !== 'undefined' ? Math.max(460, Math.min(760, Math.round(window.innerWidth * 0.46))) : 620;
  });
  const [resizing, setResizing] = useState(false);
  const [metaByKey, setMetaByKey] = useState({});
  const [htmlModeById, setHtmlModeById] = useState({});
  const hitLineRef = useRef(null);

  const activeTab = useMemo(
    () => (previewTabs || []).find((t) => t.id === activePreviewId) || (previewTabs || [])[0] || null,
    [previewTabs, activePreviewId],
  );
  const fetchKey = activeTab ? `${activeTab.address}#${activeTab.reloadTick || 0}` : '';
  const entry = fetchKey ? metaByKey[fetchKey] : null;

  // 1. 按当前激活标签与刷新计数加载元数据/文本内容。
  useEffect(() => {
    if (!previewOpen || !activeTab || !fetchKey) return undefined;
    if (entry && (entry.loading || entry.data)) return undefined;
    let alive = true;
    setMetaByKey((prev) => ({ ...prev, [fetchKey]: { loading: true, data: null, error: null } }));
    fetch(`/api/neige/preview?mode=meta&address=${encodeURIComponent(activeTab.address)}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
        return json.data;
      })
      .then((data) => {
        if (!alive) return;
        setMetaByKey((prev) => ({ ...prev, [fetchKey]: { loading: false, data, error: null } }));
      })
      .catch((e) => {
        if (!alive) return;
        setMetaByKey((prev) => ({ ...prev, [fetchKey]: { loading: false, data: null, error: String(e?.message || e) } }));
      });
    return () => { alive = false; };
  }, [previewOpen, activeTab?.id, fetchKey]);

  // 2. 全屏状态下按 Esc 退出全屏（保留停靠预览不误关）。
  useEffect(() => {
    if (!previewOpen || !previewFullscreen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        togglePreviewFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewOpen, previewFullscreen, togglePreviewFullscreen]);

  // 3. 文本/代码带目标行号时自动居中滚动到对应行。
  useEffect(() => {
    if (!previewOpen || !activeTab?.line || !entry?.data?.isText) return;
    const el = hitLineRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'center' });
    }
  }, [previewOpen, activeTab?.id, activeTab?.line, activeTab?.navSeq, Boolean(entry?.data?.isText)]);

  if (!previewOpen || !activeTab) return null;

  const startResize = (e) => {
    if (previewFullscreen) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = dockWidth;
    const maxW = Math.max(460, Math.round((window.innerWidth || 1440) * 0.8));
    let latestW = startW;
    setResizing(true);
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    const onMove = (ev) => {
      latestW = Math.round(Math.max(360, Math.min(maxW, startW + (startX - ev.clientX))));
      setDockWidth(latestW);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = prevSelect;
      setResizing(false);
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('neige:previewWidth:v1', String(latestW)); } catch { /* 忽略 */ }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const meta = entry?.data || null;
  const loading = Boolean(entry?.loading || !entry);
  const err = entry?.error || null;
  const rawUrl = `/api/neige/preview?address=${encodeURIComponent(activeTab.address)}&_r=${activeTab.reloadTick || 0}`;
  const ext = (meta?.ext || activeTab.name.slice(activeTab.name.lastIndexOf('.')) || '').toLowerCase();
  const isHtml = ext === '.html' || ext === '.htm';
  const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext);
  const isPdf = ext === '.pdf';
  const htmlMode = htmlModeById[activeTab.id] || 'render';
  const targetLine = Number.isFinite(Number(activeTab.line)) ? Number(activeTab.line) : null;

  const copyPath = () => {
    const txt = meta?.absolutePath || activeTab.address;
    if (!txt) return;
    if (navigator?.clipboard?.writeText) {
      void navigator.clipboard.writeText(txt).then(() => showToast('已复制文件路径')).catch(() => {});
    }
  };

  const renderBody = () => {
    if (loading) return h('div', { className: 'ng-prev-state' }, '正在加载预览…');
    if (err) {
      return h('div', { className: 'ng-prev-state err' },
        h('div', null, `预览加载失败：${err}`),
        h('button', { type: 'button', className: 'ng-btn primary sm', onClick: () => reloadPreviewTab(activeTab.id) }, '重试'));
    }
    if (!meta) return null;
    if (isHtml && htmlMode === 'render') {
      return h('iframe', {
        key: `${rawUrl}:render`,
        className: 'ng-prev-iframe',
        src: rawUrl,
        sandbox: 'allow-scripts allow-forms allow-modals allow-popups',
        title: meta.name,
      });
    }
    if (isImage) {
      return h('div', { className: 'ng-prev-img-wrap' },
        h('img', { src: rawUrl, alt: meta.name, className: 'ng-prev-img' }));
    }
    if (isPdf) {
      return h('iframe', {
        key: `${rawUrl}:pdf`,
        className: 'ng-prev-iframe',
        src: rawUrl,
        title: meta.name,
      });
    }
    if (meta.isText && typeof meta.text === 'string') {
      const lines = meta.text.split(/\r?\n/);
      return h('div', { className: 'ng-prev-code-wrap' },
        h('pre', { className: 'ng-prev-code' },
          lines.map((lineText, idx) => {
            const ln = idx + 1;
            const isHit = targetLine === ln;
            return h('div', {
              key: ln,
              ref: isHit ? hitLineRef : undefined,
              className: `ng-prev-line${isHit ? ' hit' : ''}`,
            },
              h('span', { className: 'ng-prev-ln' }, ln),
              h('span', { className: 'ng-prev-lt' }, lineText || ' '));
          })));
    }
    return h('div', { className: 'ng-prev-state' },
      h('div', null, `该文件类型为二进制（${meta.mime}，${Math.round((meta.bytes || 0) / 1024)} KB），不支持内联文本预览。`),
      h('a', { className: 'ng-btn primary sm', href: rawUrl, target: '_blank', rel: 'noopener noreferrer' }, '新标签页打开 / 下载'));
  };

  return h('aside', {
    className: `ng-prev-dock${previewFullscreen ? ' fullscreen' : ''}${resizing ? ' is-resizing' : ''}`,
    style: previewFullscreen ? undefined : { width: dockWidth },
    'aria-label': '文件预览侧边栏',
  },
    !previewFullscreen ? h('div', {
      className: 'ng-prev-resizer',
      title: '左右拖动调节预览宽度',
      onMouseDown: startResize,
    }) : null,
    h('div', { className: 'ng-prev-tabbar' },
      h('div', { className: 'ng-prev-tabs', role: 'tablist' },
        previewTabs.map((tab) => {
          const isAct = tab.id === activeTab.id;
          return h('div', {
            key: tab.id,
            role: 'tab',
            'aria-selected': isAct,
            className: `ng-prev-tab${isAct ? ' active' : ''}`,
            title: tab.name,
            onClick: () => selectPreviewTab(tab.id),
            onMouseDown: (e) => { if (e.button === 1) { e.preventDefault(); closePreviewTab(tab.id); } },
          },
            h('span', { className: 'ng-prev-tab-name ng-truncate' }, tab.name),
            h('button', {
              type: 'button',
              className: 'ng-prev-tab-x',
              title: '关闭标签页',
              'aria-label': `关闭 ${tab.name}`,
              onClick: (e) => { e.stopPropagation(); closePreviewTab(tab.id); },
            }, '×'));
        })),
      h('div', { className: 'ng-prev-actions' },
        isHtml ? h('div', { className: 'ng-seg' },
          h('button', {
            type: 'button',
            className: htmlMode === 'render' ? 'active' : '',
            onClick: () => setHtmlModeById((p) => ({ ...p, [activeTab.id]: 'render' })),
          }, '预览'),
          h('button', {
            type: 'button',
            className: htmlMode === 'source' ? 'active' : '',
            onClick: () => setHtmlModeById((p) => ({ ...p, [activeTab.id]: 'source' })),
          }, '源码')) : null,
        h('button', { type: 'button', className: 'ng-icon-btn sm', title: '刷新预览', onClick: () => reloadPreviewTab(activeTab.id) }, '↻'),
        h('a', { className: 'ng-icon-btn sm', href: rawUrl, target: '_blank', rel: 'noopener noreferrer', title: '在新标签页打开' }, '↗'),
        h('button', {
          type: 'button',
          className: 'ng-icon-btn sm',
          title: previewFullscreen ? '退出全屏 (Esc)' : '全屏预览',
          onClick: togglePreviewFullscreen,
        }, previewFullscreen ? '⤡' : '⤢'),
        h('button', { type: 'button', className: 'ng-icon-btn sm', title: '收起预览栏', onClick: closePreviewDock }, '✕'))),
    meta?.absolutePath ? h('div', { className: 'ng-prev-pathbar' },
      h('button', {
        type: 'button',
        className: 'ng-prev-path ng-mono ng-truncate',
        title: `${meta.absolutePath}（点击复制路径）`,
        onClick: copyPath,
      }, meta.absolutePath),
      targetLine ? h('span', { className: 'ng-prev-line-badge ng-mono' }, `L${targetLine}`) : null) : null,
    h('div', { className: 'ng-prev-body' }, renderBody()));
};

NeigeClient.Toast = function Toast() {
  const { toast } = NeigeClient.useNeige();
  if (!toast) return null;
  return h(NeigeClient.Portal, null, h('div', { className: 'ng-root ng-toast', role: 'status' }, toast));
};
