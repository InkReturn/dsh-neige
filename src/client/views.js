/**
 * 御书房 / 总经办 主工作台与四大视图：
 * - NeigeMainPage：单顶栏（[朱印图标] 御书房/总经办 | 议事/对话 | 办差/编队 | 项目 | 时限/日程 | 计数 | 归档图标 | 规制卷轴/小齿轮图标）
 *                  + 下方固定双栏（左主区：嵌入式 DSH 原生专属秘书对话 / 三视图；右栏：常驻 360px 待批案头/待办栈）
 * - FleetView / ProjectsView / TimeView：高数量筛选、硬指标 + 局部拓扑图联动、手动编辑与置顶
 * - SettingsSection：同时复用在顶栏设置弹窗与 DSH 原生设置页（settings.section）
 */

const NG_TASK_STATUS = {
  waiting_decision: '待拍板', error: '执行异常', interrupted: '运行中断',
  review: '待验收', candidate_acceptance: '待补证据', running: '运行中',
  waiting_external: '等外部回复', todo: '待派发', done: '已完成',
  on_hold: '已搁置', cancelled: '已取消', promoted: '已转需求',
};
const NG_REQ_STATUS = { shaping: '待拆分', in_progress: '推进中', candidate_acceptance: '待整单验收', accepted: '已验收', on_hold: '已搁置', cancelled: '已取消' };
const NG_RUN_STATUS = { running: '运行中', error: '异常', interrupted: '已中断', paused: '待指令', completed: '已完成', failed: '已打回', cancelled: '已中止' };
const NG_RUN_CLS = { running: 'run', error: 'error', interrupted: 'error', paused: 'warn', completed: 'ok', failed: 'error', cancelled: '' };

function ngModelLabel(val) {
  if (!val) return '默认路由';
  if (typeof val === 'string') return val;
  return [val.provider, val.model].filter(Boolean).join('/') + (val.reasoningEffort || val.effort ? ` (${val.reasoningEffort || val.effort})` : '');
}

function ngDayDiff(isoDay, todayIso) {
  if (!isoDay || !todayIso) return null;
  const [y, m, d] = isoDay.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = todayIso.slice(0, 10).split('-').map(Number);
  return Math.round((new Date(y, m - 1, d) - new Date(ty, tm - 1, td)) / 86400000);
}

function ngFormatTokens(val) {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'string') return val === '0k' ? '' : val;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M tok`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k tok`;
  return `${n} tok`;
}

function ngFormatDuration(run) {
  if (run?.duration && run.duration !== '0m 00s') return run.duration;
  if (!run?.createdAt) return '';
  const start = Date.parse(run.createdAt);
  if (!Number.isFinite(start)) return '';
  const sec = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

/** 1. 办差 / 编队视图（按任务最新一轮精准统计 + 精简 4 档筛选 + 一键原地换模续跑 + 多标签筛选）。 */
NeigeClient.FleetView = function FleetView({ ctx, onSwitchToChat }) {
  const { snapshot, busy, act, openCleanup } = NeigeClient.useNeige();
  const [statusFilter, setStatusFilter] = useState('active');
  const [projFilter, setProjFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState([]);
  const [query, setQuery] = useState('');
  const [expandedRuns, setExpandedRuns] = useState({});
  const [selectedNode, setSelectedNode] = useState({});
  const [expandedHistory, setExpandedHistory] = useState({});
  const [steerDrafts, setSteerDrafts] = useState({});
  const [switchModelKey, setSwitchModelKey] = useState('');

  const H = NeigeClient.helpers;
  const persona = H.personaOf(snapshot);
  const L = NeigeClient.copy(persona);
  const allTags = useMemo(() => H.allTagsOf(snapshot), [snapshot]);
  const toggleTag = (tag) => setTagFilter((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));

  // 解析宿主可用模型选项（provider + model），供一键原地换模续跑使用。
  const modelOptions = useMemo(() => {
    const raw = Array.isArray(snapshot?.modelCatalog) ? snapshot.modelCatalog : [];
    const list = [];
    for (const g of raw) {
      const provider = g?.id || g?.provider || (typeof g === 'string' ? g : '');
      const models = Array.isArray(g?.models) ? g.models : [];
      for (const m of models) {
        const modelId = typeof m === 'string' ? m : (m?.id || m?.model || '');
        if (!provider || !modelId) continue;
        list.push({
          key: `${provider}::${modelId}`,
          provider,
          model: modelId,
          label: `${g.name || provider} / ${m?.name || modelId}`,
        });
      }
    }
    return list;
  }, [snapshot?.modelCatalog]);

  const selectedModelOpt = useMemo(
    () => modelOptions.find((m) => m.key === switchModelKey) || modelOptions[0] || null,
    [modelOptions, switchModelKey],
  );

  const runSwitchModel = (payload) => {
    if (!selectedModelOpt) return;
    void act('run.switchModel', {
      ...payload,
      modelOverride: { provider: selectedModelOpt.provider, model: selectedModelOpt.model },
      resume: true,
    }, { skipVersion: true }).catch(() => {});
  };

  const grouped = useMemo(() => {
    if (!snapshot) return { rows: [], counts: {} };
    // 1. 先按 taskId 归组，每个任务只取最新一轮作为当前态（历史旧轮绝不虚增顶部活跃/异常计数）。
    const map = new Map();
    (snapshot.runs || []).forEach((r) => {
      if (!map.has(r.taskId)) map.set(r.taskId, []);
      map.get(r.taskId).push(r);
    });

    const taskGroups = [];
    map.forEach((group, taskId) => {
      const parent = H.taskOf(snapshot, taskId);
      if (!parent) return;
      if (projFilter === '__direct__' && parent.projectId) return;
      if (projFilter !== 'all' && projFilter !== '__direct__' && parent.projectId !== projFilter) return;
      const effTags = H.effectiveTagsOf(snapshot, parent, 'task');
      if (!H.matchesTags(effTags, tagFilter)) return;
      const sorted = [...group].sort((a, b) => (b.attempt || 1) - (a.attempt || 1));
      const head = sorted[0];
      taskGroups.push({ parent, head, history: sorted.slice(1), effTags });
    });

    // 2. 顶部筛选计数严格对应“当前任务最新一轮”的真实状态。
    const nonArch = taskGroups.filter(({ head }) => !head.archived);
    const counts = {
      active: nonArch.filter(({ head }) => ['running', 'error', 'interrupted', 'paused'].includes(head.status)).length,
      error: nonArch.filter(({ head }) => ['error', 'interrupted'].includes(head.status)).length,
      completed: nonArch.filter(({ head }) => ['completed', 'failed', 'cancelled'].includes(head.status)).length,
      all: taskGroups.length,
    };

    const q = query.trim().toLowerCase();
    const rows = taskGroups.filter(({ parent, head, effTags }) => {
      if (statusFilter === 'active') {
        if (head.archived || !['running', 'error', 'interrupted', 'paused'].includes(head.status)) return false;
      } else if (statusFilter === 'error') {
        if (head.archived || !['error', 'interrupted'].includes(head.status)) return false;
      } else if (statusFilter === 'completed') {
        if (head.archived || !['completed', 'failed', 'cancelled'].includes(head.status)) return false;
      }
      if (q) {
        const hay = `${parent.title} ${effTags.join(' ')} ${head.sessionId || ''} ${ngModelLabel(head.observed || head.requested)} ${head.stepNote || ''} ${head.reply || ''} ${(head.subagents || []).map((s) => s.name).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const weight = (s) => (s === 'error' || s === 'interrupted' ? 0 : s === 'running' ? 1 : s === 'paused' ? 2 : 3);
    rows.sort((a, b) => weight(a.head.status) - weight(b.head.status));
    return { rows, counts };
  }, [snapshot, statusFilter, projFilter, tagFilter, query]);

  if (!snapshot) return h('div', { className: 'ng-empty' }, '加载中…');
  const { rows, counts } = grouped;
  const pills = [
    ['active', `进行中 (${counts.active || 0})`],
    ['error', `异常 (${counts.error || 0})`],
    ['completed', `已结束 (${counts.completed || 0})`],
    ['all', `全部 (${counts.all || 0})`],
  ];

  return h('div', { className: 'ng-stack' },
    h('div', { className: 'ng-toolbar' },
      h('div', { className: 'ng-toolbar-left' },
        pills.map(([k, label]) => h('button', {
          key: k,
          className: `ng-pill${statusFilter === k ? ' active' : ''}`,
          style: k === 'error' && counts.error > 0 ? { borderColor: 'var(--ng-err)', color: 'var(--ng-err)' } : undefined,
          onClick: () => setStatusFilter(k),
        }, label))),
      h('div', { className: 'ng-toolbar-right' },
        h('select', { className: 'ng-select', value: projFilter, onChange: (e) => setProjFilter(e.target.value), 'aria-label': '项目筛选' },
          h('option', { value: 'all' }, '全部项目'),
          h('option', { value: '__direct__' }, '直属任务'),
          (snapshot.projects || []).map((p) => h('option', { key: p.id, value: p.id }, p.short || p.name))),
        h('input', { className: 'ng-input', style: { width: 170 }, value: query, onChange: (e) => setQuery(e.target.value), placeholder: '搜任务 / #标签 / 模型…' }),
        h('button', { className: 'ng-btn sm', onClick: () => openCleanup({ scope: 'fleet', projectId: projFilter === '__direct__' ? 'all' : projFilter }) },
          h(NeigeClient.ArchiveIcon, { size: 13 }), L.fleetClean))),

    h(NeigeClient.TagFilterBar, { allTags, selected: tagFilter, onToggle: toggleTag, onClear: () => setTagFilter([]) }),

    (modelOptions.length > 0 && (counts.error > 0 || counts.active > 0)) ? h('div', { className: 'ng-switch-bar' },
      h('span', { className: 'ng-muted' }, '原地换模（保留上下文）：'),
      h('select', {
        className: 'ng-select ng-grow',
        style: { maxWidth: 320 },
        value: selectedModelOpt?.key || '',
        onChange: (e) => setSwitchModelKey(e.target.value),
        'aria-label': '选择替换模型',
      }, modelOptions.map((m) => h('option', { key: m.key, value: m.key }, m.label))),
      counts.error > 0 ? h('button', {
        className: 'ng-btn primary sm',
        disabled: busy || !selectedModelOpt,
        onClick: () => runSwitchModel({ scope: 'interrupted' }),
      }, `一键换模续跑中断 (${counts.error})`) : null,
      counts.active > 0 ? h('button', {
        className: 'ng-btn sm',
        disabled: busy || !selectedModelOpt,
        onClick: () => runSwitchModel({ scope: 'all_active' }),
      }, `全部进行中切模 (${counts.active})`) : null) : null,

    rows.length === 0
      ? h('div', { className: 'ng-empty-box' }, h('span', { className: 'ng-muted' }, L.fleetEmpty))
      : h('div', { className: 'ng-fleet-list' },
        rows.map(({ parent, head, history, effTags }) => {
          const isOpen = !!expandedRuns[head.id];
          const showHist = !!expandedHistory[parent.id];
          const proj = H.projectOf(snapshot, parent.projectId);
          const subs = head.subagents || [];
          const selId = selectedNode[head.id] || 'root';
          const activeSub = selId === 'root' ? null : subs.find((s) => s.id === selId);
          const inspected = activeSub || head;
          const runCls = NG_RUN_CLS[head.status] || '';
          const tokStr = ngFormatTokens(head.tokens);
          const durStr = ngFormatDuration(head);
          const previewLine = head.errorDetail || head.reply || head.stepNote || '';

          return h('article', { key: head.id, className: `ng-run${runCls === 'error' ? ' is-err' : ''}` },
            h('div', { className: 'ng-run-row', onClick: () => setExpandedRuns((p) => ({ ...p, [head.id]: !p[head.id] })) },
              h('span', { className: `ng-dot ${runCls}` }),
              h('div', { className: 'ng-run-main' },
                h('div', { className: 'ng-run-tline' },
                  h('span', { className: 'ng-proj-chip' }, proj ? (proj.short || proj.name) : '直属'),
                  h('strong', { style: { fontSize: 13.5 } }, parent.title),
                  h('span', { className: `ng-tag ${runCls}` }, NG_RUN_STATUS[head.status] || head.status),
                  (effTags || []).slice(0, 3).map((tag) => h('span', { key: tag, className: 'ng-proj-chip' }, `#${tag}`)),
                  head.attempt > 1 ? h('span', { className: 'ng-muted' }, `第 ${head.attempt} 轮`) : null,
                  head.archived ? h('span', { className: 'ng-tag' }, '已归档') : null),
                previewLine ? h('div', { className: `ng-run-preview${runCls === 'error' ? ' ng-err-text' : ''}` }, previewLine) : null,
                h('div', { className: 'ng-run-mline' },
                  h('span', { className: 'ng-metric-pill' }, ngModelLabel(head.observed || head.bound || head.requested)),
                  tokStr ? h('span', { className: 'ng-metric-pill' }, tokStr) : null,
                  head.steps > 0 ? h('span', { className: 'ng-metric-pill' }, `${head.steps} 步`) : null,
                  head.contextPct > 0 ? h(NeigeClient.CtxBar, { segs: head.ctxSegs, pct: head.contextPct }) : null,
                  subs.length > 0 ? h('span', { className: 'ng-badge' }, `+${subs.length} 子代理`) : null,
                  durStr ? h('span', { className: 'ng-muted ng-mono' }, durStr) : null)),
              h('div', { className: 'ng-run-ops', onClick: (e) => e.stopPropagation() },
                history.length > 0 ? h('button', { className: 'ng-link', onClick: () => setExpandedHistory((p) => ({ ...p, [parent.id]: !p[parent.id] })) }, `历史 ${history.length} 轮 ${showHist ? '▴' : '▾'}`) : null,
                head.sessionId && !head.simulated ? h('button', { className: 'ng-btn sm', onClick: () => H.openNativeSession(ctx, head.sessionId) }, '进会话 ↗') : null,
                h('button', { className: 'ng-btn sm', onClick: () => setExpandedRuns((p) => ({ ...p, [head.id]: !p[head.id] })) }, isOpen ? '收起' : '详情'))),

            isOpen ? h('div', { className: 'ng-run-detail' },
              // 无子代理时直接全宽展示完整内容，避免两栏硬挤；有子代理时再展示拓扑网络联动。
              subs.length > 0
                ? h('div', { className: 'ng-topo-split' },
                  h('div', { className: 'ng-topo-panel' },
                    h('div', { className: 'ng-topo-legend' },
                      h('span', null, '执行拓扑'),
                      h('span', { className: 'ng-legend-dots' },
                        h('span', null, h('i', { style: { background: 'var(--dsw-alias-chart-system)' } }), '系统'),
                        h('span', null, h('i', { style: { background: 'var(--dsw-alias-chart-tools)' } }), '工具'),
                        h('span', null, h('i', { style: { background: 'var(--dsw-alias-chart-messages)' } }), '消息'),
                        h('span', null, h('i', { style: { background: 'var(--dsw-alias-state-success-primary)' } }), '结果'))),
                    h('div', { className: 'ng-topo-root' },
                      h('button', {
                        className: `ng-node root${selId === 'root' ? ' selected' : ''}`,
                        onClick: () => setSelectedNode((p) => ({ ...p, [head.id]: 'root' })),
                      },
                        h('div', { className: 'ng-node-head' },
                          h('span', { className: 'ng-node-badge' }, '主执行'),
                          h('span', { className: `ng-tag ${runCls}` }, NG_RUN_STATUS[head.status] || head.status)),
                        h('div', { className: 'ng-muted ng-mono ng-truncate' }, ngModelLabel(head.observed || head.bound || head.requested)),
                        h('div', { className: 'ng-node-metrics' },
                          h('span', null, tokStr || '—'),
                          h('span', null, `${durStr || '—'} · ${head.steps || 0} 步`)),
                        h(NeigeClient.CtxBar, { segs: head.ctxSegs, pct: head.contextPct || 0 }))),
                    h('div', { className: 'ng-connector' }),
                    h('div', { className: 'ng-children' },
                      subs.map((sa, idx) => h('button', {
                        key: sa.id || idx,
                        className: `ng-node child${selId === sa.id ? ' selected' : ''}`,
                        style: { '--node-accent': sa.color || '#47b881' },
                        onClick: () => setSelectedNode((p) => ({ ...p, [head.id]: sa.id })),
                      },
                        h('div', { className: 'ng-node-head' },
                          h('span', { className: 'ng-node-code', style: { background: sa.color || '#47b881' } }, sa.code || `A${idx + 1}`),
                          h('strong', { className: 'ng-truncate' }, sa.name || 'subagent'),
                          h('span', { className: `ng-tag ${NG_RUN_CLS[sa.status] || ''}` }, NG_RUN_STATUS[sa.status] || sa.status || '—')),
                        h('div', { className: 'ng-muted ng-mono ng-truncate' }, sa.model || '—'),
                        h('div', { className: 'ng-node-metrics' },
                          h('span', null, ngFormatTokens(sa.tokens) || '—'),
                          h('span', null, `${sa.steps || 0} 步`)),
                        h(NeigeClient.CtxBar, { segs: sa.ctxSegs, pct: sa.contextPct || 0 }))))),
                  h('div', { className: 'ng-inspector' },
                    h('div', { className: 'ng-insp-head' },
                      h('div', { className: 'ng-grow' },
                        h('strong', null, activeSub ? `${activeSub.code || 'SUB'} · ${activeSub.name}` : parent.title),
                        h('div', { className: 'ng-muted ng-mono' }, `${activeSub ? (activeSub.model || '—') : ngModelLabel(head.observed || head.bound || head.requested)}${ngFormatTokens(inspected.tokens) ? ` · ${ngFormatTokens(inspected.tokens)}` : ''}`)),
                      !head.simulated && (activeSub?.sessionId || head.sessionId)
                        ? h('button', { className: 'ng-btn sm', onClick: () => H.openNativeSession(ctx, activeSub?.sessionId || head.sessionId) }, '进会话 ↗')
                        : null),
                    h('div', { className: 'ng-dbox' }, h('div', { className: 'ng-dh' }, '任务指令'), h('div', { className: 'ng-dc' }, inspected.prompt || '—')),
                    h('div', { className: 'ng-dbox' }, h('div', { className: 'ng-dh' }, '最新回执'), h('div', { className: `ng-dc${inspected.status === 'error' ? ' ng-err-text' : ''}` }, inspected.reply || inspected.errorDetail || '等待回执…'))))
                : h('div', { className: 'ng-inspector' },
                  h('div', { className: 'ng-dbox' }, h('div', { className: 'ng-dh' }, '任务指令'), h('div', { className: 'ng-dc' }, head.prompt || '—')),
                  h('div', { className: 'ng-dbox' }, h('div', { className: 'ng-dh' }, '最新回执'), h('div', { className: `ng-dc${head.status === 'error' ? ' ng-err-text' : ''}` }, head.reply || head.errorDetail || head.stepNote || '等待回执…')),
                  Array.isArray(head.trace) && head.trace.length > 0
                    ? h('div', { className: 'ng-dbox' },
                      h('div', { className: 'ng-dh' }, '近期步骤'),
                      h('div', { className: 'ng-stack', style: { gap: 3, fontSize: 11.5, color: 'var(--ng-muted)' } },
                        head.trace.slice(-8).map((line, i) => h('div', { key: i }, typeof line === 'string' ? `· ${line}` : `· ${line.type || ''} ${line.name || line.reason || line.text || ''}`))))
                    : null,
                  h('div', { className: 'ng-muted' },
                    '目标目录：', h('span', { className: 'ng-code' }, head.cwd || '无代码仓'),
                    head.sessionId ? h(React.Fragment, null, ' · 会话：', h('span', { className: 'ng-code' }, head.sessionId)) : null)),

              h('div', { className: 'ng-row' },
                head.status === 'running' ? h(React.Fragment, null,
                  h('input', {
                    className: 'ng-input ng-input-sm ng-grow',
                    value: steerDrafts[head.id] || '',
                    onChange: (e) => setSteerDrafts((p) => ({ ...p, [head.id]: e.target.value })),
                    placeholder: '向运行中会话追加指示…',
                  }),
                  h('button', {
                    className: 'ng-btn primary sm',
                    disabled: busy || !(steerDrafts[head.id] || '').trim(),
                    onClick: () => { void act('run.steer', { runId: head.id, text: steerDrafts[head.id] }).catch(() => {}); setSteerDrafts((p) => ({ ...p, [head.id]: '' })); },
                  }, '追加指示'),
                  h('button', { className: 'ng-btn danger sm', disabled: busy, onClick: () => void act('run.abort', { runId: head.id }).catch(() => {}) }, '中止')) : null,
                ['error', 'interrupted', 'paused'].includes(head.status) ? h(React.Fragment, null,
                  selectedModelOpt ? h('button', {
                    className: 'ng-btn primary sm',
                    disabled: busy,
                    onClick: () => runSwitchModel({ runId: head.id }),
                  }, `换模续跑 (${selectedModelOpt.model})`) : null,
                  h('button', { className: 'ng-btn sm', disabled: busy, onClick: () => void act('task.restartError', { taskId: parent.id }).catch(() => {}) }, L.restartError),
                  h('button', { className: 'ng-btn danger sm', disabled: busy, onClick: () => void act('run.abort', { runId: head.id, archive: true }).catch(() => {}) }, '作废归档'),
                  h('button', { className: 'ng-btn ghost sm', onClick: () => { void act('stack.pushTop', { kind: 'task', id: parent.id }).catch(() => {}); onSwitchToChat?.(); } }, L.pushTop)) : null,
                head.status === 'running' && selectedModelOpt ? h('button', {
                  className: 'ng-btn sm',
                  disabled: busy,
                  onClick: () => runSwitchModel({ runId: head.id }),
                }, `切模 (${selectedModelOpt.model})`) : null)) : null,

            showHist ? h('div', { className: 'ng-hist-runs' },
              history.map((old) => h('div', { key: old.id, className: 'ng-hist-row' },
                h('span', { className: 'ng-mono' }, `第 ${old.attempt || 1} 轮`),
                h('span', { className: `ng-tag ${NG_RUN_CLS[old.status] || ''}` }, NG_RUN_STATUS[old.status] || old.status),
                h('span', { className: 'ng-metric-pill' }, ngModelLabel(old.observed || old.requested)),
                h('span', { className: 'ng-muted ng-grow ng-truncate' }, old.errorDetail || old.stepNote || ''),
                old.sessionId && !old.simulated ? h('button', { className: 'ng-link', onClick: () => H.openNativeSession(ctx, old.sessionId) }, '旧会话 ↗') : null))) : null);
        })));
};

/** 2. 项目视图（双栏手动可编辑账本：支持直属独立任务、自由多标签组合筛选、行内快捷打标）。 */
NeigeClient.ProjectsView = function ProjectsView({ ctx, onSwitchToChat }) {
  const { snapshot, busy, act, openEditor, openCleanup } = NeigeClient.useNeige();
  const [selProjId, setSelProjId] = useState(null);
  const [projQuery, setProjQuery] = useState('');
  const [tagFilter, setTagFilter] = useState([]);
  const [query, setQuery] = useState('');
  const [showArchive, setShowArchive] = useState(false);

  const H = NeigeClient.helpers;
  if (!snapshot) return h('div', { className: 'ng-empty' }, '加载中…');
  const persona = H.personaOf(snapshot);
  const L = NeigeClient.copy(persona);

  const allProjects = snapshot.projects || [];
  const allTags = H.allTagsOf(snapshot);
  const toggleTag = (tag) => setTagFilter((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));
  const pq = projQuery.trim().toLowerCase();
  const projects = allProjects.filter((p) => {
    if (!H.matchesTags(p.tags || [], tagFilter)) return false;
    if (pq && !`${p.name} ${p.short || ''} ${(p.tags || []).join(' ')}`.toLowerCase().includes(pq)) return false;
    return true;
  });
  const directTasksAll = (snapshot.tasks || []).filter((t) => !t.projectId && !t.archived);
  const directArchived = (snapshot.tasks || []).filter((t) => !t.projectId && t.archived);
  const isDirectSelected = selProjId === '__direct__' || (projects.length === 0 && directTasksAll.length > 0);
  const sel = isDirectSelected ? null : (projects.find((p) => p.id === selProjId) || projects[0] || null);
  const q = query.trim().toLowerCase();
  const matchQ = (str) => !q || String(str || '').toLowerCase().includes(q);
  const activeReqs = sel ? (snapshot.requirements || []).filter((r) => r.projectId === sel.id && !r.archived && matchQ(`${r.title} ${r.outcome} ${(r.tags || []).join(' ')}`)) : [];
  const activeQuick = isDirectSelected
    ? directTasksAll.filter((t) => H.matchesTags(H.effectiveTagsOf(snapshot, t, 'task'), tagFilter) && matchQ(`${t.title} ${t.desc} ${(t.tags || []).join(' ')}`))
    : (sel ? (snapshot.tasks || []).filter((t) => t.projectId === sel.id && !t.requirementId && !t.archived && matchQ(`${t.title} ${t.desc} ${(t.tags || []).join(' ')}`)) : []);
  const archivedTasks = isDirectSelected
    ? directArchived
    : (sel ? (snapshot.tasks || []).filter((t) => t.projectId === sel.id && t.archived) : []);
  const workspaces = sel ? (sel.workspaceIds || []).map((id) => (snapshot.workspaces || []).find((w) => w.id === id)).filter(Boolean) : [];

  const renderTaskRow = (t) => {
    const inStack = (snapshot.stackOrder || []).some((ref) => ref.kind === 'task' && ref.id === t.id);
    const run = H.latestRunOf(snapshot, t.id);
    const cls = t.status === 'error' || t.status === 'interrupted' ? 'error' : t.status === 'running' ? 'run' : t.status === 'review' ? 'review' : t.status === 'done' ? 'ok' : '';
    return h('div', { key: t.id, className: 'ng-biz-row' },
      h('div', { className: 'ng-grow' },
        h('div', { className: 'ng-row', style: { gap: 6 } },
          h('strong', { style: { fontSize: 13 } }, t.title),
          h('span', { className: `ng-tag ${cls}` }, NG_TASK_STATUS[t.status] || t.status),
          (t.tags || []).map((tag) => h('span', { key: tag, className: 'ng-proj-chip' }, `#${tag}`))),
        t.desc ? h('div', { className: 'ng-biz-desc', title: t.desc }, t.desc) : null,
        (t.dueDate || t.followUpAt || t.worktreeBranch || t.cwd) ? h('div', { className: 'ng-muted', style: { marginTop: 4, fontSize: 11 } },
          [t.cwd ? `目录 ${t.cwd}` : '', t.dueDate ? `截止 ${t.dueDate}` : '', t.followUpAt ? `回访 ${String(t.followUpAt).slice(0, 16).replace('T', ' ')}` : '', t.worktreeBranch ? `分支 ${t.worktreeBranch}` : ''].filter(Boolean).join(' · ')) : null),
      h('div', { className: 'ng-row', style: { flex: 'none', marginTop: 1 } },
        h('button', { className: 'ng-link', onClick: () => openEditor({ kind: 'task', id: t.id }) }, '编辑'),
        t.status === 'todo' ? h('button', { className: 'ng-btn sm', disabled: busy, onClick: () => void act('task.dispatch', { taskId: t.id }).catch(() => {}) }, L.dispatch) : null,
        t.status === 'running' && run?.sessionId && !run.simulated ? h('button', { className: 'ng-btn sm', onClick: () => H.openNativeSession(ctx, run.sessionId) }, '进会话 ↗') : null,
        !['done', 'cancelled', 'running'].includes(t.status) ? h('button', { className: `ng-btn sm${inStack ? '' : ' primary'}`, disabled: busy, onClick: () => { void act('stack.pushTop', { kind: 'task', id: t.id }).catch(() => {}); onSwitchToChat?.(); } }, L.pushTop) : null));
  };

  if (allProjects.length === 0 && directTasksAll.length === 0) {
    return h('div', { className: 'ng-empty-box' },
      h('strong', null, L.projectsEmpty),
      h('button', { className: 'ng-btn primary', onClick: () => openEditor({ kind: 'project' }) }, '＋ 新建项目'));
  }

  const directRunN = directTasksAll.filter((t) => t.status === 'running').length;
  const directStackN = (snapshot.stackOrder || []).filter((ref) => !H.stackItem(snapshot, ref).projectId).length;

  return h('div', { className: 'ng-proj-grid' },
    h('div', { className: 'ng-proj-list' },
      h('button', { className: 'ng-btn primary', style: { width: '100%', marginBottom: 6 }, onClick: () => openEditor({ kind: 'project' }) }, '＋ 新建项目'),
      h('input', { className: 'ng-input ng-input-sm', style: { width: '100%', marginBottom: 6 }, value: projQuery, onChange: (e) => setProjQuery(e.target.value), placeholder: '搜项目名或 #标签…' }),
      allTags.length > 0 ? h('div', { style: { marginBottom: 6 } },
        h(NeigeClient.TagFilterBar, { allTags, selected: tagFilter, onToggle: toggleTag, onClear: () => setTagFilter([]) })) : null,
      (directTasksAll.length > 0 || directArchived.length > 0) ? h('button', {
        className: `ng-proj-item${isDirectSelected ? ' active' : ''}`,
        onClick: () => { setSelProjId('__direct__'); setShowArchive(false); },
      },
        h('div', { className: 'ng-proj-name' }, h('span', null, '直属任务'), h('span', { className: 'ng-badge' }, directTasksAll.length)),
        h('div', { className: 'ng-proj-stats' },
          h('span', null, `${L.summaryPending} ${directStackN}`),
          h('span', null, `${L.summaryRunning} ${directRunN}`))) : null,
      projects.map((p) => {
        const projTasks = (snapshot.tasks || []).filter((t) => t.projectId === p.id && !t.archived);
        const stackN = (snapshot.stackOrder || []).filter((ref) => H.stackItem(snapshot, ref).projectId === p.id).length;
        const runN = projTasks.filter((t) => t.status === 'running').length;
        const errN = projTasks.filter((t) => ['error', 'interrupted'].includes(t.status)).length;
        return h('button', { key: p.id, className: `ng-proj-item${sel?.id === p.id ? ' active' : ''}`, onClick: () => { setSelProjId(p.id); setShowArchive(false); } },
          h('div', { className: 'ng-proj-name' }, h('span', { className: 'ng-truncate' }, p.name), p.status === 'on_hold' ? h('span', { className: 'ng-tag' }, '搁置') : null),
          (p.tags || []).length > 0 ? h('div', { className: 'ng-row', style: { gap: 4, marginTop: 4 } },
            (p.tags || []).map((tag) => h('span', { key: tag, className: 'ng-proj-chip' }, `#${tag}`))) : null,
          h('div', { className: 'ng-proj-stats' },
            h('span', null, `${L.summaryPending} ${stackN}`),
            h('span', null, `${L.summaryRunning} ${runN}`),
            errN > 0 ? h('span', { className: 'ng-err-text', style: { fontWeight: 600 } }, `异常 ${errN}`) : null));
      })),

    isDirectSelected ? h('div', { className: 'ng-stack' },
      h('div', { className: 'ng-card' },
        h('div', { className: 'ng-card-head' },
          h('div', { className: 'ng-grow' },
            h('strong', { style: { fontSize: 15 } }, '直属独立任务')),
          h('div', { className: 'ng-row' },
            h('button', { className: 'ng-btn primary sm', onClick: () => openEditor({ kind: 'task', projectId: '' }) }, '＋ 新建直属任务')))),
      h('div', { className: 'ng-row' },
        h('input', { className: 'ng-input', style: { width: 220 }, value: query, onChange: (e) => setQuery(e.target.value), placeholder: '搜索直属任务或 #标签…' }),
        h('button', { className: 'ng-link', onClick: () => setShowArchive((v) => !v) }, showArchive ? '隐藏已归档' : `已归档 (${archivedTasks.length})`)),
      h('div', { className: 'ng-card' },
        h('div', { className: 'ng-card-head' }, h('strong', null, `进行与待办 (${activeQuick.length})`)),
        activeQuick.length > 0 ? activeQuick.map(renderTaskRow) : h('div', { className: 'ng-empty' }, '暂无直属任务')),
      showArchive ? h('div', { className: 'ng-card' },
        h('div', { className: 'ng-card-head' }, h('strong', null, `已归档 (${archivedTasks.length})`)),
        archivedTasks.length > 0 ? archivedTasks.map(renderTaskRow) : h('div', { className: 'ng-empty' }, '暂无归档')) : null)
      : sel ? h('div', { className: 'ng-stack' },
        h('div', { className: 'ng-card' },
          h('div', { className: 'ng-card-head' },
            h('div', { className: 'ng-grow' },
              h('div', { className: 'ng-row', style: { gap: 6 } },
                h('strong', { style: { fontSize: 15 } }, sel.name),
                sel.status === 'on_hold' ? h('span', { className: 'ng-tag' }, '已搁置') : null),
              h('div', { style: { marginTop: 6 } },
                h(NeigeClient.QuickTagBar, {
                  tags: sel.tags || [],
                  allTags,
                  disabled: busy,
                  onChange: (nextTags) => void act('project.update', { projectId: sel.id, tags: nextTags }).catch(() => {}),
                })),
              sel.policy ? h('div', { className: 'ng-muted', style: { marginTop: 6 } }, sel.policy) : null),
            h('div', { className: 'ng-row' },
              h('button', { className: 'ng-btn sm', onClick: () => openEditor({ kind: 'project', id: sel.id }) }, '编辑项目'),
              h('button', { className: 'ng-btn sm', onClick: () => openEditor({ kind: 'requirement', projectId: sel.id }) }, '＋ 新建需求'),
              h('button', { className: 'ng-btn primary sm', onClick: () => openEditor({ kind: 'task', projectId: sel.id }) }, '＋ 新建任务'),
              h('button', { className: 'ng-btn sm', onClick: () => openCleanup({ scope: 'project', projectId: sel.id }) },
                h(NeigeClient.ArchiveIcon, { size: 13 }), '归档')))),

      h('div', { className: 'ng-row' },
        h('input', { className: 'ng-input', style: { width: 220 }, value: query, onChange: (e) => setQuery(e.target.value), placeholder: '搜索本项目需求或任务…' }),
        h('button', { className: 'ng-link', onClick: () => setShowArchive((v) => !v) }, showArchive ? '隐藏已归档' : `已归档 (${archivedTasks.length})`)),

      h('div', { className: 'ng-ws-strip' },
        workspaces.length > 0
          ? workspaces.map((ws) => h('div', { key: ws.id, className: 'ng-ws-chip' },
            h('strong', null, ws.name), ' ',
            h('span', { className: 'ng-code' }, ws.basePath),
            ws.defaultWorktree ? ` · 默认 ${ws.defaultWorktree}` : '',
            ws.mergedWorktrees?.length ? ` · 可清旧分支 ${ws.mergedWorktrees.length}` : ''))
          : h('div', { className: 'ng-ws-chip' }, '未绑定代码仓')),

      activeReqs.map((req) => {
        const children = (snapshot.tasks || []).filter((t) => t.requirementId === req.id && !t.archived);
        return h('div', { key: req.id, className: 'ng-card' },
          h('div', { className: 'ng-card-head' },
            h('div', { className: 'ng-grow' },
              h('div', { className: 'ng-row', style: { gap: 6 } },
                h('strong', null, `[需求] ${req.title}`),
                h('span', { className: `ng-tag ${req.status === 'accepted' ? 'ok' : req.status === 'shaping' ? 'warn' : 'run'}` }, NG_REQ_STATUS[req.status] || req.status)),
              h('div', { className: 'ng-muted', style: { marginTop: 2 } }, `${req.outcome || ''}${req.dueDate ? ` · 截止 ${req.dueDate}` : ''}`)),
            h('div', { className: 'ng-row' },
              h('button', { className: 'ng-link', onClick: () => openEditor({ kind: 'requirement', id: req.id }) }, '编辑'),
              h('button', { className: 'ng-link', onClick: () => openEditor({ kind: 'task', projectId: sel.id, requirementId: req.id }) }, '＋ 子任务'),
              ['shaping', 'candidate_acceptance'].includes(req.status) ? h('button', { className: 'ng-btn primary sm', onClick: () => { void act('stack.pushTop', { kind: 'requirement', id: req.id }).catch(() => {}); onSwitchToChat?.(); } }, L.pushTop) : null)),
          h('div', { className: 'ng-slices' },
            (req.slices || []).map((s) => h('span', { key: s.id, className: `ng-slice${s.status === 'passed' ? ' ok' : ''}` }, `${s.status === 'passed' ? '✓' : '·'} ${s.title}`))),
          children.length > 0 ? children.map(renderTaskRow) : h('div', { className: 'ng-empty', style: { padding: '12px' } }, '尚无子任务'));
      }),

      h('div', { className: 'ng-card' },
        h('div', { className: 'ng-card-head' }, h('strong', null, `独立任务 (${activeQuick.length})`)),
        activeQuick.length > 0 ? activeQuick.map(renderTaskRow) : h('div', { className: 'ng-empty' }, '暂无独立任务')),

      showArchive ? h('div', { className: 'ng-card' },
        h('div', { className: 'ng-card-head' }, h('strong', null, `已归档 (${archivedTasks.length})`)),
        archivedTasks.length > 0 ? archivedTasks.map(renderTaskRow) : h('div', { className: 'ng-empty' }, '暂无归档')) : null) : null);
};

/** 3. 时限 / 日程视图（支持多标签组合筛选、直属任务、行内点日期直接手改）。 */
NeigeClient.TimeView = function TimeView({ onSwitchToChat }) {
  const { snapshot, busy, act, openEditor, openCleanup } = NeigeClient.useNeige();
  const [risk, setRisk] = useState('all');
  const [projFilter, setProjFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState([]);
  const [editingKey, setEditingKey] = useState(null);
  const [draftDue, setDraftDue] = useState('');
  const [draftFollow, setDraftFollow] = useState('');

  const H = NeigeClient.helpers;
  if (!snapshot) return h('div', { className: 'ng-empty' }, '加载中…');
  const persona = H.personaOf(snapshot);
  const L = NeigeClient.copy(persona);
  const allTags = H.allTagsOf(snapshot);
  const toggleTag = (tag) => setTagFilter((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));

  const inProj = (pid) => (projFilter === 'all' ? true : projFilter === '__direct__' ? !pid : pid === projFilter);
  const activeTasks = (snapshot.tasks || []).filter((t) => !t.archived && !['done', 'cancelled'].includes(t.status) && inProj(t.projectId) && H.matchesTags(H.effectiveTagsOf(snapshot, t, 'task'), tagFilter));
  const activeReqs = (snapshot.requirements || []).filter((r) => !r.archived && r.status !== 'accepted' && inProj(r.projectId) && H.matchesTags(H.effectiveTagsOf(snapshot, r, 'requirement'), tagFilter));
  const allItems = [
    ...activeTasks.map((t) => ({ kind: 'task', entity: t, projectId: t.projectId, dueDate: t.dueDate, followUpAt: t.followUpAt })),
    ...activeReqs.map((r) => ({ kind: 'requirement', entity: r, projectId: r.projectId, dueDate: r.dueDate, followUpAt: null })),
  ];
  const overdue = allItems.filter((x) => { const d = ngDayDiff(x.dueDate, snapshot.today); return d !== null && d < 0; });
  const week = allItems.filter((x) => { const d = ngDayDiff(x.dueDate, snapshot.today); return d !== null && d >= 0 && d <= 7; });
  const followUps = allItems.filter((x) => Boolean(x.followUpAt));
  const staleProjects = (snapshot.projects || []).filter((p) => inProj(p.id) && p.status === 'active' && (p.ageDays || 0) >= 4 && H.matchesTags(p.tags || [], tagFilter));

  let sections = [
    ['overdue', '已逾期', overdue],
    ['follow', '外部回访', followUps],
    ['week', '近 7 天截止', week],
    ['stale', '静默项目（≥4 天无推进）', staleProjects.map((p) => ({ kind: 'project', entity: p }))],
  ];
  if (risk === 'deadline') sections = sections.filter(([k]) => ['overdue', 'week'].includes(k));
  if (risk === 'follow') sections = sections.filter(([k]) => k === 'follow');
  if (risk === 'stale') sections = sections.filter(([k]) => k === 'stale');

  return h('div', { className: 'ng-stack' },
    h('div', { className: 'ng-toolbar' },
      h('div', { className: 'ng-toolbar-left' },
        [['all', '全部'], ['deadline', `逾期 / 临期 (${overdue.length + week.length})`], ['follow', `外部回访 (${followUps.length})`], ['stale', `静默项目 (${staleProjects.length})`]].map(([k, label]) =>
          h('button', { key: k, className: `ng-pill${risk === k ? ' active' : ''}`, onClick: () => setRisk(k) }, label))),
      h('div', { className: 'ng-toolbar-right' },
        h('select', { className: 'ng-select', value: projFilter, onChange: (e) => setProjFilter(e.target.value), 'aria-label': '项目筛选' },
          h('option', { value: 'all' }, '全部项目'),
          h('option', { value: '__direct__' }, '直属任务'),
          (snapshot.projects || []).map((p) => h('option', { key: p.id, value: p.id }, p.name))),
        h('button', { className: 'ng-btn sm', onClick: () => openCleanup({ scope: 'time', projectId: projFilter === '__direct__' ? 'all' : projFilter }) },
          h(NeigeClient.ArchiveIcon, { size: 13 }), '归档旧项'))),

    h(NeigeClient.TagFilterBar, { allTags, selected: tagFilter, onToggle: toggleTag, onClear: () => setTagFilter([]) }),

    sections.map(([key, title, rows]) => h('div', { key, className: 'ng-card' },
      h('div', { className: 'ng-card-head' },
        h('strong', null, title),
        h('span', { className: 'ng-badge' }, rows.length)),
      rows.length === 0
        ? h('div', { className: 'ng-empty' }, '暂无此类事项')
        : rows.map((row) => {
          if (row.kind === 'project') {
            const p = row.entity;
            return h('div', { key: p.id, className: 'ng-biz-row' },
              h('div', { className: 'ng-grow' },
                h('strong', null, p.name),
                h('div', { className: 'ng-muted' }, `静默 ${p.ageDays} 天${p.policy ? ` · ${p.policy}` : ''}`)),
              h('button', { className: 'ng-btn sm', onClick: () => openEditor({ kind: 'project', id: p.id }) }, '编辑 / 搁置'));
          }
          const e = row.entity;
          const rkey = `${row.kind}:${e.id}`;
          const proj = H.projectOf(snapshot, e.projectId);
          const isEdit = editingKey === rkey;
          return h('div', { key: rkey, className: 'ng-biz-row' },
            h('div', { className: 'ng-grow' },
              h('div', { className: 'ng-row', style: { gap: 6 } },
                proj ? h('span', { className: 'ng-proj-chip' }, proj.short || proj.name) : null,
                h('strong', { style: { fontSize: 12.5 } }, `${row.kind === 'requirement' ? '[需求] ' : ''}${e.title}`)),
              h('div', { className: 'ng-row', style: { marginTop: 4 } },
                isEdit
                  ? h(React.Fragment, null,
                    h('input', { className: 'ng-input ng-input-sm', type: 'date', value: draftDue, onChange: (ev) => setDraftDue(ev.target.value) }),
                    row.kind === 'task' ? h('input', { className: 'ng-input ng-input-sm', style: { width: 160 }, value: draftFollow, placeholder: '回访时刻', onChange: (ev) => setDraftFollow(ev.target.value) }) : null,
                    h('button', { className: 'ng-btn primary sm', disabled: busy, onClick: async () => { await act('time.updateDates', { kind: row.kind, id: e.id, dueDate: draftDue || null, followUpAt: row.kind === 'task' ? (draftFollow.trim() || null) : undefined }); setEditingKey(null); } }, '保存'),
                    h('button', { className: 'ng-link', onClick: () => setEditingKey(null) }, '取消'))
                  : h('button', { className: 'ng-date-btn', onClick: () => { setEditingKey(rkey); setDraftDue(e.dueDate || ''); setDraftFollow(e.followUpAt || ''); } },
                    `${e.dueDate ? `截止 ${e.dueDate}` : '设截止日'}${e.followUpAt ? ` · 回访 ${String(e.followUpAt).slice(0, 16).replace('T', ' ')}` : ''} ✎`))),
            h('div', { className: 'ng-row', style: { flex: 'none' } },
              h('button', { className: 'ng-link', onClick: () => openEditor({ kind: row.kind, id: e.id }) }, '编辑'),
              h('button', { className: 'ng-btn primary sm', disabled: busy, onClick: () => { void act('stack.pushTop', { kind: row.kind, id: e.id }).catch(() => {}); onSwitchToChat?.(); } }, L.pushTop)));
        }))));
};

/** 4. 嵌入式官方会话壳（复用 DSH 原生 conversation.content 工厂）。 */
NeigeClient.FixedChatView = function FixedChatView(props) {
  return props.renderSlot('conversation.session', { view: 'chat' });
};

NeigeClient.SecretaryConversation = function SecretaryConversation({ renderFactorySlot }) {
  if (typeof renderFactorySlot !== 'function') {
    return h('div', { className: 'ng-empty' }, 'conversation.content 工厂不可用');
  }
  return renderFactorySlot(
    'conversation.content',
    { variant: 'embedded', phase: 'active', hero: false },
    { slots: { views: NeigeClient.FixedChatView } },
  );
};

/**
 * 5. 主工作台（挂 main key='neige-panel'）：
 *    顶栏：[朱印图标] 御书房/总经办 | 议事/对话 | 办差/编队 | 项目 | 时限/日程 | 计数 | 归档 | 典章卷轴/小齿轮
 *    下区：左主区（嵌入原生专属秘书对话 / 三视图） + 右栏常驻 360px 待批案头/待办栈
 */
NeigeClient.NeigeMainPage = function NeigeMainPage({ SessionProvider, renderSlot, ctx }) {
  const {
    snapshot, secretarySessionId, secretaryLoading, secretaryError,
    act, refresh, ensureSecretary, clearCachedSecretary, openCleanup, openSettings,
  } = NeigeClient.useNeige();
  const [view, setView] = useState('chat');
  const [sessionRef, setSessionRef] = useState(null);
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try { return typeof localStorage !== 'undefined' && localStorage.getItem('neige:railCollapsed:v1') === '1'; } catch { return false; }
  });
  const retainHealRef = React.useRef('');

  const toggleRail = () => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try { if (typeof localStorage !== 'undefined') localStorage.setItem('neige:railCollapsed:v1', next ? '1' : '0'); } catch { /* 忽略 */ }
      return next;
    });
  };

  const switchView = (next) => {
    setView(next);
    if (next !== 'chat') void refresh();
  };

  const H = NeigeClient.helpers;
  const persona = H.personaOf(snapshot);
  const L = NeigeClient.copy(persona);
  const sessions = ctx?.sessions || ctx?.get?.('sessions');

  // 1. 进入主面板时自动 ensure 专属秘书会话。
  useEffect(() => {
    if (!secretarySessionId && !secretaryLoading && !secretaryError) {
      void ensureSecretary(false).catch(() => {});
    }
  }, [secretarySessionId, secretaryLoading, secretaryError]);

  // 2. 通过 DSH 原生 sessions.retain 绑定该会话引用；缓存旧 sessionId 失效时自动清缓存并重连一次。
  useEffect(() => {
    if (!secretarySessionId || !sessions || typeof sessions.retain !== 'function') {
      setSessionRef(null);
      return;
    }
    const ac = new AbortController();
    let ref = null;
    const healStaleSession = () => {
      if (retainHealRef.current === secretarySessionId) return;
      retainHealRef.current = secretarySessionId;
      clearCachedSecretary();
      void ensureSecretary(false).catch(() => {});
    };
    try {
      ref = sessions.retain(secretarySessionId, { source: 'neigeWorkbench', signal: ac.signal });
      setSessionRef(ref);
      if (ref && typeof ref.ready?.catch === 'function') {
        ref.ready.catch(() => { if (!ac.signal.aborted) healStaleSession(); });
      }
    } catch {
      setSessionRef(null);
      healStaleSession();
    }
    return () => {
      ac.abort();
      try { ref?.release?.(); } catch { /* 忽略释放异常 */ }
    };
  }, [secretarySessionId, sessions]);

  const m = snapshot?.metrics || {};
  const fleetBadge = m.errorCount > 0 ? `异常 ${m.errorCount}` : (m.runningCount > 0 ? String(m.runningCount) : null);
  const timeBadge = (m.overdueCount || 0) + (m.followUpCount || 0);

  return h('div', { className: 'ng-root ng-shell', 'data-ng-persona': persona },
    h('header', { className: 'ng-topbar' },
      h('div', { className: 'ng-brand' },
        h(NeigeClient.SealIcon, { persona, size: 20 }),
        h('span', { className: 'ng-brand-name' }, L.office)),
      h('nav', { className: 'ng-tabs', 'aria-label': '工作台视图' },
        h('button', { className: `ng-tab${view === 'chat' ? ' active' : ''}`, onClick: () => switchView('chat') }, L.tabChat),
        h('button', { className: `ng-tab${view === 'fleet' ? ' active' : ''}`, onClick: () => switchView('fleet') },
          L.tabFleet,
          fleetBadge ? h('span', { className: `ng-tab-cnt${m.errorCount > 0 ? ' err' : ''}` }, fleetBadge) : null),
        h('button', { className: `ng-tab${view === 'projects' ? ' active' : ''}`, onClick: () => switchView('projects') },
          L.tabProjects,
          m.projectCount > 0 ? h('span', { className: 'ng-tab-cnt' }, m.projectCount) : null),
        h('button', { className: `ng-tab${view === 'time' ? ' active' : ''}`, onClick: () => switchView('time') },
          L.tabTime,
          timeBadge > 0 ? h('span', { className: 'ng-tab-cnt' }, timeBadge) : null)),
      h('div', { className: 'ng-top-right' },
        h('span', { className: 'ng-summary' }, `${L.summaryPending} ${m.stackCount || 0} · ${L.summaryRunning} ${m.runningCount || 0}${m.errorCount > 0 ? ` · 异常 ${m.errorCount}` : ''}`),
        h('button', {
          className: 'ng-icon-btn',
          title: railCollapsed ? `展开${L.railTitle}` : `收起${L.railTitle}`,
          'aria-label': railCollapsed ? `展开${L.railTitle}` : `收起${L.railTitle}`,
          onClick: toggleRail,
        }, railCollapsed ? '⇤' : '⇥'),
        h('button', { className: 'ng-icon-btn', title: L.cleanupTitle, 'aria-label': L.cleanupTitle, onClick: () => openCleanup({ scope: 'all' }) },
          h(NeigeClient.ArchiveIcon, { size: 15 })),
        h('button', { className: 'ng-icon-btn', title: L.settingsTitle, 'aria-label': L.settingsTitle, onClick: () => openSettings() },
          h(NeigeClient.SettingsIcon, { persona, size: 15 })))),

    h(NeigeClient.P0Banner, { snapshot, act }),

    h('div', { className: `ng-body-grid${railCollapsed ? ' rail-collapsed' : ''}` },
      h('section', { className: 'ng-stage' },
        h('div', { className: 'ng-chat-host', 'data-hidden': view !== 'chat' ? 'true' : 'false' },
          sessionRef && typeof SessionProvider === 'function' && typeof renderSlot === 'function'
            ? h(SessionProvider, { session: sessionRef }, renderSlot('neige.conversation', {}))
            : h('div', { className: 'ng-empty-box', style: { margin: 'auto' } },
              secretaryError
                ? h(React.Fragment, null,
                  h('span', { className: 'ng-err-text' }, `会话初始化失败：${secretaryError}`),
                  h('button', { className: 'ng-btn primary sm', onClick: () => void ensureSecretary(false).catch(() => {}) }, '重试'))
                : h('span', { className: 'ng-muted' }, L.connecting))),

        view === 'fleet' ? h('div', { className: 'ng-view-scroll' }, h(NeigeClient.FleetView, { ctx, onSwitchToChat: () => setView('chat') })) : null,
        view === 'projects' ? h('div', { className: 'ng-view-scroll' }, h(NeigeClient.ProjectsView, { ctx, onSwitchToChat: () => setView('chat') })) : null,
        view === 'time' ? h('div', { className: 'ng-view-scroll' }, h(NeigeClient.TimeView, { onSwitchToChat: () => setView('chat') })) : null),

      railCollapsed ? null : h(NeigeClient.StackRightRail, { ctx, onCollapse: toggleRail })));
};

/** 6. 规制 / 设置配置区（同时服务顶栏弹窗与 DSH 原生设置页 settings.section）。 */
NeigeClient.ModelRouteSelect = function ModelRouteSelect({ value, modelOptions, placeholder = '继承上级默认', onChange }) {
  const curKey = value?.provider && value?.model ? `${value.provider}::${value.model}` : '';
  return h('div', { className: 'ng-row', style: { gap: 6, flex: 1, minWidth: 0 } },
    h('select', {
      className: 'ng-select ng-grow',
      value: curKey,
      onChange: (e) => {
        const key = e.target.value;
        if (!key) { onChange(null); return; }
        const [provider, model] = key.split('::');
        onChange({ provider, model, ...(value?.effort ? { effort: value.effort } : {}) });
      },
    },
      h('option', { value: '' }, placeholder),
      curKey && !modelOptions.some((m) => m.key === curKey)
        ? h('option', { value: curKey }, `${value.provider} / ${value.model}（自定义）`)
        : null,
      modelOptions.map((m) => h('option', { key: m.key, value: m.key }, m.label))),
    curKey ? h('select', {
      className: 'ng-select',
      style: { width: 88, flex: 'none' },
      value: value?.effort || '',
      onChange: (e) => onChange({ provider: value.provider, model: value.model, ...(e.target.value ? { effort: e.target.value } : {}) }),
      'aria-label': '思考强度',
    },
      h('option', { value: '' }, '默认强度'),
      h('option', { value: 'low' }, 'low'),
      h('option', { value: 'medium' }, 'medium'),
      h('option', { value: 'high' }, 'high'),
      h('option', { value: 'max' }, 'max')) : null);
};

NeigeClient.SettingsSection = function SettingsSection({ compact = false }) {
  const { snapshot, busy, act, ensureSecretary, secretaryLoading } = NeigeClient.useNeige();
  const [wsInput, setWsInput] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [mpDraft, setMpDraft] = useState(null);
  const [wpDraft, setWpDraft] = useState(null);
  const [projPick, setProjPick] = useState('');

  const H = NeigeClient.helpers;
  const persona = H.personaOf(snapshot);
  const secInfo = snapshot?.secretary || {};

  const modelOptions = useMemo(() => {
    const raw = Array.isArray(snapshot?.modelCatalog) ? snapshot.modelCatalog : [];
    const list = [];
    for (const g of raw) {
      const provider = g?.id || g?.provider || (typeof g === 'string' ? g : '');
      const models = Array.isArray(g?.models) ? g.models : [];
      for (const m of models) {
        const modelId = typeof m === 'string' ? m : (m?.id || m?.model || '');
        if (!provider || !modelId) continue;
        list.push({
          key: `${provider}::${modelId}`,
          provider,
          model: modelId,
          label: `${g.name || provider} / ${m?.name || modelId}`,
        });
      }
    }
    return list;
  }, [snapshot?.modelCatalog]);

  useEffect(() => {
    setWsInput(snapshot?.settings?.workspacePath || '');
  }, [snapshot?.settings?.workspacePath]);

  useEffect(() => {
    const mp = snapshot?.settings?.modelPolicy || {};
    setMpDraft({
      workerDefault: mp.workerDefault || null,
      tiers: {
        light: mp.tiers?.light || null,
        coding: mp.tiers?.coding || null,
        reasoning: mp.tiers?.reasoning || null,
        vision: mp.tiers?.vision || null,
      },
      fallbackChain: Array.isArray(mp.fallbackChain) ? mp.fallbackChain : [],
      projectOverrides: mp.projectOverrides && typeof mp.projectOverrides === 'object' ? { ...mp.projectOverrides } : {},
      guidanceText: mp.guidanceText || '',
    });
  }, [snapshot?.settings?.modelPolicy]);

  useEffect(() => {
    const wp = snapshot?.settings?.workerPolicy || {};
    setWpDraft({
      maxConcurrent: wp.maxConcurrent ?? 4,
      maxStepsPerTurn: wp.maxStepsPerTurn ?? 120,
      singleToolRepeatLimit: wp.singleToolRepeatLimit ?? 15,
      cycleToolRepeatRounds: wp.cycleToolRepeatRounds ?? 6,
      cwdConflictPolicy: wp.cwdConflictPolicy || 'block',
      recoveryPolicy: wp.recoveryPolicy || 'secretary',
      requireEvidenceForCode: wp.requireEvidenceForCode !== false,
      allowSubagents: wp.allowSubagents !== false,
      extraPrompt: wp.extraPrompt || '',
    });
  }, [snapshot?.settings?.workerPolicy]);

  const pickDir = async () => {
    try {
      const uiWs = NeigeClient.helpers.getUiWorkspace(NeigeClient._ctx);
      if (uiWs && typeof uiWs.pickDirectory === 'function') {
        const picked = await uiWs.pickDirectory();
        if (picked) setWsInput(picked);
      }
    } catch { /* 取消选择 */ }
  };

  const saveModelPolicy = () => {
    if (!mpDraft) return;
    void act('settings.update', { modelPolicy: mpDraft }).catch(() => {});
  };
  const saveWorkerPolicy = () => {
    if (!wpDraft) return;
    void act('settings.update', { workerPolicy: wpDraft }).catch(() => {});
  };

  const tierDefs = [
    ['light', '轻量扫仓 / 调研'],
    ['coding', '常规开发 / 测试'],
    ['reasoning', '深度方案 / 架构'],
    ['vision', '视觉核验 / 截图'],
  ];
  const projects = snapshot?.projects || [];

  return h('div', { className: `ng-root ng-settings${compact ? ' compact' : ''}`, 'data-ng-persona': persona },
    h('div', { className: 'ng-set-card' },
      h('h3', { className: 'ng-set-title' }, '风格与称谓'),
      h('div', { className: 'ng-persona-grid' },
        h('button', {
          type: 'button',
          className: `ng-persona-opt${persona === 'emperor' ? ' active' : ''}`,
          disabled: busy,
          onClick: () => void act('settings.update', { persona: 'emperor' }).catch(() => {}),
        },
          h('strong', null, '朝堂 · 御书房'),
          h('span', { className: 'ng-muted' }, '御书房 · 首辅 · 议事 / 办差 · 卷轴规制')),
        h('button', {
          type: 'button',
          className: `ng-persona-opt${persona === 'chairman' ? ' active' : ''}`,
          disabled: busy,
          onClick: () => void act('settings.update', { persona: 'chairman' }).catch(() => {}),
        },
          h('strong', null, '现代公司 · 总经办'),
          h('span', { className: 'ng-muted' }, '总经办 · 幕僚长 · 拍板 / 栈顶 · 齿轮设置')))),

    mpDraft ? h('div', { className: 'ng-set-card' },
      h('div', { className: 'ng-row', style: { justifyContent: 'space-between' } },
        h('h3', { className: 'ng-set-title' }, '模型策略（只读于秘书·仅用户可改）'),
        h('button', { type: 'button', className: 'ng-btn primary sm', disabled: busy, onClick: saveModelPolicy }, '保存模型策略')),

      h('div', { className: 'ng-field' },
        h('span', null, 'Worker 默认模型（留空则沿用宿主全局默认）'),
        h(NeigeClient.ModelRouteSelect, {
          value: mpDraft.workerDefault,
          modelOptions,
          placeholder: '沿用宿主全局默认',
          onChange: (v) => setMpDraft((p) => ({ ...p, workerDefault: v })),
        })),

      h('div', { className: 'ng-field' },
        h('span', null, '场景分流档位（秘书派发时按任务类型自动匹配）'),
        h('div', { className: 'ng-policy-grid' },
          tierDefs.map(([key, label]) => h('div', { key, className: 'ng-policy-row' },
            h('span', { className: 'ng-policy-lbl' }, label),
            h(NeigeClient.ModelRouteSelect, {
              value: mpDraft.tiers?.[key] || null,
              modelOptions,
              placeholder: '未指定（走默认）',
              onChange: (v) => setMpDraft((p) => ({ ...p, tiers: { ...(p.tiers || {}), [key]: v } })),
            }))))),

      h('div', { className: 'ng-field' },
        h('span', null, `故障转移链（按顺序切换，当前 ${mpDraft.fallbackChain.length} 个）`),
        mpDraft.fallbackChain.length > 0 ? h('div', { className: 'ng-chain-list' },
          mpDraft.fallbackChain.map((item, idx) => h('div', { key: `${item.provider}/${item.model}/${idx}`, className: 'ng-chain-item' },
            h('span', { className: 'ng-scard-idx' }, `#${idx + 1}`),
            h('span', { className: 'ng-mono ng-grow' }, `${item.provider}/${item.model}${item.effort ? ` (${item.effort})` : ''}`),
            idx > 0 ? h('button', {
              type: 'button', className: 'ng-link',
              onClick: () => setMpDraft((p) => {
                const next = [...p.fallbackChain];
                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                return { ...p, fallbackChain: next };
              }),
            }, '上移') : null,
            h('button', {
              type: 'button', className: 'ng-link',
              onClick: () => setMpDraft((p) => ({ ...p, fallbackChain: p.fallbackChain.filter((_, i) => i !== idx) })),
            }, '移除')))) : null,
        h(NeigeClient.ModelRouteSelect, {
          value: null,
          modelOptions,
          placeholder: '+ 添加备选模型到转移链…',
          onChange: (v) => {
            if (!v) return;
            setMpDraft((p) => {
              const dup = p.fallbackChain.some((x) => x.provider === v.provider && x.model === v.model);
              return dup ? p : { ...p, fallbackChain: [...p.fallbackChain, v] };
            });
          },
        })),

      projects.length > 0 ? h('div', { className: 'ng-field' },
        h('span', null, '项目专属默认模型'),
        Object.keys(mpDraft.projectOverrides || {}).length > 0 ? h('div', { className: 'ng-chain-list' },
          Object.entries(mpDraft.projectOverrides).map(([pid, route]) => {
            const proj = projects.find((x) => x.id === pid);
            return h('div', { key: pid, className: 'ng-chain-item' },
              h('span', { className: 'ng-proj-chip' }, proj ? (proj.short || proj.name) : pid),
              h('span', { className: 'ng-mono ng-grow' }, `${route.provider}/${route.model}${route.effort ? ` (${route.effort})` : ''}`),
              h('button', {
                type: 'button', className: 'ng-link',
                onClick: () => setMpDraft((p) => {
                  const next = { ...(p.projectOverrides || {}) };
                  delete next[pid];
                  return { ...p, projectOverrides: next };
                }),
              }, '移除'));
          })) : null,
        h('div', { className: 'ng-row', style: { gap: 6 } },
          h('select', { className: 'ng-select', style: { width: 140, flex: 'none' }, value: projPick, onChange: (e) => setProjPick(e.target.value) },
            h('option', { value: '' }, '选择项目…'),
            projects.map((p) => h('option', { key: p.id, value: p.id }, p.name))),
          h(NeigeClient.ModelRouteSelect, {
            value: null,
            modelOptions,
            placeholder: '选择绑定模型…',
            onChange: (v) => {
              if (!projPick || !v) return;
              setMpDraft((p) => ({ ...p, projectOverrides: { ...(p.projectOverrides || {}), [projPick]: v } }));
            },
          }))) : null,

      h('label', { className: 'ng-field' },
        h('span', null, '模型选型补充规则（注入秘书上下文）'),
        h('textarea', {
          className: 'ng-textarea',
          rows: 2,
          value: mpDraft.guidanceText,
          placeholder: '例如：前端/文档优先轻量档位；多仓架构改动必须走深度档位',
          onChange: (e) => setMpDraft((p) => ({ ...p, guidanceText: e.target.value })),
        }))) : null,

    wpDraft ? h('div', { className: 'ng-set-card' },
      h('div', { className: 'ng-row', style: { justifyContent: 'space-between' } },
        h('h3', { className: 'ng-set-title' }, 'Worker 执行策略与护栏'),
        h('button', { type: 'button', className: 'ng-btn primary sm', disabled: busy, onClick: saveWorkerPolicy }, '保存执行策略')),

      h('div', { className: 'ng-grid2' },
        h('label', { className: 'ng-field' },
          h('span', null, '最大并发 Worker 数 (1–20)'),
          h('input', {
            className: 'ng-input ng-input-sm', type: 'number', min: 1, max: 20,
            value: wpDraft.maxConcurrent,
            onChange: (e) => setWpDraft((p) => ({ ...p, maxConcurrent: Number(e.target.value) || 4 })),
          })),
        h('label', { className: 'ng-field' },
          h('span', null, '单回合步数熔断上限 (10–500)'),
          h('input', {
            className: 'ng-input ng-input-sm', type: 'number', min: 10, max: 500,
            value: wpDraft.maxStepsPerTurn,
            onChange: (e) => setWpDraft((p) => ({ ...p, maxStepsPerTurn: Number(e.target.value) || 120 })),
          })),
        h('label', { className: 'ng-field' },
          h('span', null, '单工具连调熔断上限 (5–100)'),
          h('input', {
            className: 'ng-input ng-input-sm', type: 'number', min: 5, max: 100,
            value: wpDraft.singleToolRepeatLimit,
            onChange: (e) => setWpDraft((p) => ({ ...p, singleToolRepeatLimit: Number(e.target.value) || 15 })),
          })),
        h('label', { className: 'ng-field' },
          h('span', null, '周期工具死循环轮次 (3–30)'),
          h('input', {
            className: 'ng-input ng-input-sm', type: 'number', min: 3, max: 30,
            value: wpDraft.cycleToolRepeatRounds,
            onChange: (e) => setWpDraft((p) => ({ ...p, cycleToolRepeatRounds: Number(e.target.value) || 6 })),
          })),
        h('label', { className: 'ng-field' },
          h('span', null, '同目录并发写冲突策略'),
          h('select', {
            className: 'ng-select',
            value: wpDraft.cwdConflictPolicy,
            onChange: (e) => setWpDraft((p) => ({ ...p, cwdConflictPolicy: e.target.value })),
          },
            h('option', { value: 'block' }, '拦截并提示冲突'),
            h('option', { value: 'worktree_hint' }, '提示开独立 Worktree'),
            h('option', { value: 'serial' }, '自动放行同目录'))),
        h('label', { className: 'ng-field' },
          h('span', null, '限流 / 中断恢复策略'),
          h('select', {
            className: 'ng-select',
            value: wpDraft.recoveryPolicy,
            onChange: (e) => setWpDraft((p) => ({ ...p, recoveryPolicy: e.target.value })),
          },
            h('option', { value: 'secretary' }, '交秘书接手重排（推荐）'),
            h('option', { value: 'auto_fallback' }, '先按转移链自动换模续跑'),
            h('option', { value: 'pause' }, '停在异常态等人工')))),

      h('div', { className: 'ng-row', style: { gap: 16, flexWrap: 'wrap' } },
        h('label', { className: 'ng-row', style: { cursor: 'pointer', gap: 6 } },
          h('input', {
            type: 'checkbox', checked: wpDraft.allowSubagents !== false,
            onChange: (e) => setWpDraft((p) => ({ ...p, allowSubagents: e.target.checked })),
          }),
          h('span', null, '允许 Worker 派生下级子代理')),
        h('label', { className: 'ng-row', style: { cursor: 'pointer', gap: 6 } },
          h('input', {
            type: 'checkbox', checked: wpDraft.requireEvidenceForCode !== false,
            onChange: (e) => setWpDraft((p) => ({ ...p, requireEvidenceForCode: e.target.checked })),
          }),
          h('span', null, '代码改动类任务要求附验证证据'))),

      h('label', { className: 'ng-field' },
        h('span', null, '全局 Worker 补充纪律（自动注入所有 Worker）'),
        h('textarea', {
          className: 'ng-textarea',
          rows: 2,
          value: wpDraft.extraPrompt,
          placeholder: '例如：禁止主动 git push；grep 必须限定具体子目录',
          onChange: (e) => setWpDraft((p) => ({ ...p, extraPrompt: e.target.value })),
        }))) : null,

    h('div', { className: 'ng-set-card' },
      h('h3', { className: 'ng-set-title' }, '中转工作区'),
      h('div', { className: 'ng-muted' },
        '当前路径：',
        h('span', { className: 'ng-code' }, secInfo.workspacePath || '加载中…')),
      h('div', { className: 'ng-row' },
        h('input', {
          className: 'ng-input ng-grow ng-mono',
          value: wsInput,
          placeholder: secInfo.defaultWorkspacePath || '留空恢复默认目录',
          onChange: (e) => setWsInput(e.target.value),
        }),
        h('button', { type: 'button', className: 'ng-btn sm', onClick: pickDir }, '选择'),
        h('button', {
          type: 'button',
          className: 'ng-btn primary sm',
          disabled: busy,
          onClick: () => void act('settings.update', { workspacePath: wsInput.trim() }).catch(() => {}),
        }, '保存')),
      h('div', { className: 'ng-muted' }, '仅存放临时草稿（inbox/）与汇总（scratch/），独立于业务仓库与 ~/.dsh；改路径后重置会话生效。')),

    h('div', { className: 'ng-set-card' },
      h('h3', { className: 'ng-set-title' }, '后台进展反向通知'),
      h('div', { className: 'ng-row' },
        h('label', { className: 'ng-row ng-grow', style: { cursor: 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked: snapshot?.settings?.autoNotify !== false,
            disabled: busy,
            onChange: (e) => void act('settings.update', { autoNotify: e.target.checked }).catch(() => {}),
          }),
          h('span', null, '开启分情况自动通知（空闲合批简报 · 交接/协同接力 · 对话与弹窗时不打断）')))),

    h('div', { className: 'ng-set-card' },
      h('h3', { className: 'ng-set-title' }, '专属会话'),
      h('div', { className: 'ng-muted' },
        '会话：', h('span', { className: 'ng-code' }, secInfo.sessionId || '未初始化'),
        ' · 账本：', h('span', { className: 'ng-code' }, secInfo.ledgerPath || '—')),
      h('div', { className: 'ng-muted', style: { marginTop: 4 } },
        '重置会新建一条干净会话并自动归属到当前中转工作区；旧会话成果将由新首辅在首条消息中读取继承，账本不受影响。'),
      h('div', { className: 'ng-row' },
        confirmReset
          ? h(React.Fragment, null,
            h('button', {
              type: 'button',
              className: 'ng-btn danger sm',
              disabled: secretaryLoading,
              onClick: async () => { setConfirmReset(false); await ensureSecretary(true).catch(() => {}); },
            }, secretaryLoading ? '重置中…' : '确认重置并继承旧会话成果'),
            h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: () => setConfirmReset(false) }, '取消'))
          : h('button', { type: 'button', className: 'ng-btn sm', onClick: () => setConfirmReset(true) }, '重置专属会话（保留账本·继承成果）'))));
};
