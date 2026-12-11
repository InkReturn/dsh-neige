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
  /** 该轮 Run 的宿主会话是否已被清理（服务端会按 sessionPersistence 校验后标注）。 */
  const isSessionDead = (run) => Boolean(run && run.sessionAvailable === false && run.sessionId && !run.simulated);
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
                isSessionDead(head) ? h('span', { className: 'ng-tag', title: `会话 ${head.sessionId} 已从宿主清理` }, '会话已清理') : null,
                isSessionDead(head)
                  ? h('button', { className: 'ng-btn primary sm', onClick: () => void act('task.restartError', { taskId: parent.id }).catch(() => {}) }, L.restartError)
                  : (head.sessionId && !head.simulated ? h('button', { className: 'ng-btn sm', onClick: () => H.openNativeSession(ctx, head.sessionId) }, '进会话 ↗') : null),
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
                        sa.label && sa.label !== sa.name
                          ? h('div', { className: 'ng-muted ng-truncate', style: { fontSize: 11 }, title: sa.label }, sa.label)
                          : null,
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
                      isSessionDead(activeSub || head)
                        ? h('span', { className: 'ng-tag' }, '会话已清理')
                        : (!head.simulated && (activeSub ? (NeigeClient.buildSubagentSessionTarget?.(activeSub, head) || activeSub.sessionId) : head.sessionId)
                          ? h('button', {
                            className: 'ng-btn sm',
                            onClick: () => H.openNativeSession(
                              ctx,
                              activeSub
                                ? (NeigeClient.buildSubagentSessionTarget?.(activeSub, head) || activeSub.sessionId)
                                : head.sessionId,
                            ),
                          }, '进会话 ↗')
                          : null)),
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
                    head.sessionId
                      ? h(React.Fragment, null, ' · 会话：', h('span', { className: 'ng-code' }, head.sessionId),
                        isSessionDead(head) ? h('span', { className: 'ng-err-text' }, '（已清理）') : null)
                      : null)),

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
                old.sessionId && !old.simulated
                  ? (isSessionDead(old)
                    ? h('span', { className: 'ng-tag' }, '会话已清理')
                    : h('button', { className: 'ng-link', onClick: () => H.openNativeSession(ctx, old.sessionId) }, '旧会话 ↗'))
                  : null))) : null);
        })));
};

/** 2. 项目视图（双栏手动可编辑账本：支持直属独立任务、自由多标签组合筛选、行内快捷打标）。 */
NeigeClient.ProjectsView = function ProjectsView({ ctx, onSwitchToChat }) {
  const { snapshot, busy, act, openEditor, openCleanup, openSettings } = NeigeClient.useNeige();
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
          h('span', { className: `ng-tag ${cls}` }, NG_TASK_STATUS[t.status] || t.status)),
        h('div', { style: { marginTop: 4 } },
          h(NeigeClient.QuickTagBar, {
            tags: t.tags || [],
            allTags,
            disabled: busy,
            onChange: (nextTags) => void act('task.update', { taskId: t.id, tags: nextTags }).catch(() => {}),
          })),
        t.desc ? h('div', { className: 'ng-biz-desc', title: t.desc }, t.desc) : null,
        (t.dueDate || t.followUpAt || t.worktreeBranch || t.cwd) ? h('div', { className: 'ng-muted', style: { marginTop: 4, fontSize: 11 } },
          [t.cwd ? `目录 ${t.cwd}` : '', t.dueDate ? `截止 ${t.dueDate}` : '', t.followUpAt ? `回访 ${String(t.followUpAt).slice(0, 16).replace('T', ' ')}` : '', t.worktreeBranch ? `分支 ${t.worktreeBranch}` : ''].filter(Boolean).join(' · ')) : null),
      h('div', { className: 'ng-row', style: { flex: 'none', marginTop: 1 } },
        h('button', { className: 'ng-link', onClick: () => openEditor({ kind: 'task', id: t.id }) }, '编辑'),
        t.status === 'todo' ? h(React.Fragment, null,
          h('button', {
            className: 'ng-btn primary sm',
            disabled: busy,
            onClick: () => {
              void act('secretary.takeover', {
                kind: 'task',
                taskId: t.id,
                mode: 'discuss_todo',
                reason: '用户从项目页点选该待开工任务，请先简述范围、目录/分支与模型建议并请用户确认后再派发',
              }).catch(() => {});
              onSwitchToChat?.();
            },
          }, L.discussTodo),
          h('button', {
            className: 'ng-link',
            disabled: busy,
            title: '跳过秘书确认，直接派发给 Worker',
            onClick: () => void act('task.dispatch', { taskId: t.id }).catch(() => {}),
          }, L.directDispatch)) : null,
        t.status === 'running' && run?.sessionId && !run.simulated ? h('button', { className: 'ng-btn sm', onClick: () => H.openNativeSession(ctx, run.sessionId) }, '进会话 ↗') : null,
        !['done', 'cancelled', 'running', 'todo'].includes(t.status) ? h('button', { className: `ng-btn sm${inStack ? '' : ' primary'}`, disabled: busy, onClick: () => { void act('stack.pushTop', { kind: 'task', id: t.id }).catch(() => {}); onSwitchToChat?.(); } }, L.pushTop) : null));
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
              sel.policy ? h('div', { className: 'ng-muted', style: { marginTop: 6 } }, sel.policy) : null,
              (() => {
                const mp = snapshot?.settings?.modelPolicy || {};
                const strats = Array.isArray(mp.strategies) ? mp.strategies : [];
                const boundId = sel.strategyId || mp.projectBindings?.[sel.id] || '';
                const defStrat = strats.find((s) => s.id === mp.defaultStrategyId) || null;
                const activeStrat = strats.find((s) => s.id === boundId) || defStrat;
                return h('div', { className: 'ng-proj-strat-bar' },
                  h('span', { className: 'ng-muted' }, '模型策略：'),
                  h('select', {
                    className: 'ng-select',
                    style: { maxWidth: 240 },
                    value: boundId,
                    disabled: busy,
                    onChange: (e) => void act('project.update', { projectId: sel.id, strategyId: e.target.value || null }, { skipVersion: true }).catch(() => {}),
                  },
                    h('option', { value: '' }, defStrat ? `跟随全局默认（${defStrat.name}）` : '跟随全局默认（未配置）'),
                    strats.map((s) => h('option', { key: s.id, value: s.id }, `${s.name}${s.mode === 'fixed' ? ' · 固定' : ` · ${(s.rules || []).length}条规则`}`))),
                  boundId
                    ? h('span', { className: 'ng-tag run' }, '项目专属')
                    : (activeStrat ? h('span', { className: 'ng-tag' }, '继承全局') : null),
                  h('button', { type: 'button', className: 'ng-link', onClick: () => openSettings() }, '管理策略'));
              })()),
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
              h('div', { style: { marginTop: 5 } },
                h(NeigeClient.QuickTagBar, {
                  tags: req.tags || [],
                  allTags,
                  disabled: busy,
                  onChange: (nextTags) => void act('requirement.update', { requirementId: req.id, tags: nextTags }).catch(() => {}),
                })),
              h('div', { className: 'ng-muted', style: { marginTop: 4 } }, `${req.outcome || ''}${req.dueDate ? ` · 截止 ${req.dueDate}` : ''}`)),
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
    snapshot, secretarySessionId, secretarySessionRef, secretaryBusy, secretaryLoading, secretaryError,
    previewTabs, previewOpen, togglePreviewDock, closePreviewDock,
    act, refresh, ensureSecretary, retrySecretary, openCleanup, openSettings,
  } = NeigeClient.useNeige();
  const [view, setView] = useState('chat');
  const [selectedActorKey, setSelectedActorKey] = useState(null);
  const [selectedSubId, setSelectedSubId] = useState(null);
  const [workerSessionRef, setWorkerSessionRef] = useState(null);
  const [workerError, setWorkerError] = useState(null);
  const [workerRetrySeq, setWorkerRetrySeq] = useState(0);
  const [pixelPrefs, setPixelPrefs] = useState(() => NeigeClient.loadPixelPrefs());
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try { return typeof localStorage !== 'undefined' && localStorage.getItem('neige:railCollapsed:v1') === '1'; } catch { return false; }
  });

  const updatePixelPrefs = (next) => {
    setPixelPrefs(next);
    NeigeClient.savePixelPrefs(next);
  };

  const toggleRail = () => {
    // 若右侧预览栏正打开，点待办栈按钮时自动收起预览并展开待办栈，避免双右栏挤压对话区。
    if (previewOpen && (previewTabs || []).length > 0) {
      closePreviewDock();
      if (railCollapsed) {
        setRailCollapsed(false);
        try { if (typeof localStorage !== 'undefined') localStorage.setItem('neige:railCollapsed:v1', '0'); } catch { /* 忽略 */ }
      }
      return;
    }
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
  // 秘书错误既可能是字符串（ensure 失败）也可能是 {code,message}（retain 分级失败），统一渲染。
  const secErrorText = typeof secretaryError === 'string' ? secretaryError : (secretaryError?.message || '');
  const secErrorCode = secretaryError && typeof secretaryError === 'object' ? String(secretaryError.code || '') : '';

  // 1. 面板挂载才开启快照/SSE 推流，面板卸载即暂停（不在未打开内阁时后台空转长连接）。
  useEffect(() => {
    void NeigeClient.store.start();
    return () => NeigeClient.store.deactivate();
  }, []);

  // 1.1 进入主面板时若尚无秘书会话 ID，自动 ensure 专属秘书会话；
  //    实际 sessions.retain 生命周期由 NeigeClient.store 在插件级常驻保活，切出再切进零重载秒开。
  useEffect(() => {
    if (!secretarySessionId && !secretaryLoading && !secretaryError) {
      void ensureSecretary(false).catch(() => {});
    }
  }, [secretarySessionId, secretaryLoading, secretaryError]);

  const sessionRef = secretarySessionRef;

  // 2.1 方案 A：根据点击选中的像素 Worker 或其下级子代理，按需 retain 真实原生会话（子代理走 SubagentAddress），切回主秘书时自动释放。
  const pixelActors = useMemo(() => NeigeClient.derivePixelActors(snapshot).actors, [snapshot]);
  const selectedActor = useMemo(
    () => (selectedActorKey ? pixelActors.find((a) => a.key === selectedActorKey) || null : null),
    [selectedActorKey, pixelActors],
  );
  const selectedSub = useMemo(() => {
    if (!selectedActor || !selectedSubId) return null;
    const pool = selectedActor.allSubs || selectedActor.subs || [];
    return pool.find((s) => s.id === selectedSubId) || null;
  }, [selectedActor, selectedSubId]);
  const selectedSubKey = selectedActor && selectedSub ? `${selectedActor.key}:${selectedSub.id}` : null;
  const activeSessionTarget = useMemo(() => {
    if (selectedSub) {
      const built = NeigeClient.buildSubagentSessionTarget
        ? NeigeClient.buildSubagentSessionTarget(selectedSub, selectedActor?.run)
        : null;
      if (built) return built;
      // 缺少父会话信息时向宿主目录反查 SubagentAddress，避免直接传裸 sessionId 触发 retain unknown session。
      const sid = selectedSub.sessionId;
      if (!sid || selectedSub.mode === 'external' || selectedSub.simulated) return null;
      return sessions?.subagentAddress?.(sid) || sid;
    }
    return selectedActor && !selectedActor.simulated ? selectedActor.sessionId : null;
  }, [selectedActor, selectedSub, sessions]);
  const workerSid = typeof activeSessionTarget === 'string'
    ? activeSessionTarget
    : (activeSessionTarget?.childSessionId || null);
  const activeSessionKey = typeof activeSessionTarget === 'string'
    ? `wk:${activeSessionTarget}`
    : (activeSessionTarget ? `sub:${activeSessionTarget.parentSessionId}:${activeSessionTarget.childSessionId}:${activeSessionTarget.mode}` : null);
  /** 该 Worker / 子代理对应的会话是否已被宿主清理（服务端 sessionAvailable=false 时不再盲目挂载）。 */
  const activeWorkerRun = selectedActor?.run || null;
  const activeSessionMissing = activeWorkerRun?.sessionAvailable === false
    || (selectedSub && selectedSub.sessionAvailable === false);

  useEffect(() => {
    if (selectedActorKey && !selectedActor) {
      setSelectedActorKey(null);
      setSelectedSubId(null);
    } else if (selectedSubId && selectedActor && !selectedSub) {
      setSelectedSubId(null);
    }
  }, [selectedActorKey, selectedActor, selectedSubId, selectedSub]);

  useEffect(() => {
    if (!activeSessionKey || !activeSessionTarget || activeSessionMissing || !sessions || typeof sessions.retain !== 'function') {
      setWorkerSessionRef(null);
      setWorkerError(null);
      return undefined;
    }
    const ac = new AbortController();
    let cancelled = false;
    let ref = null;
    setWorkerSessionRef(null);
    setWorkerError(null);
    try {
      ref = sessions.retain(activeSessionTarget, { source: 'neigeWorkerInspect', signal: ac.signal });
    } catch (err) {
      setWorkerError({ code: String(err?.code || 'session/retain-failed'), message: String(err?.message || err) });
      return undefined;
    }
    // 只有 ref.ready 成功后才挂载原生会话；失败则显示真实错误码，绝不渲染空白对话。
    Promise.resolve(ref.ready).then(() => {
      if (cancelled || ac.signal.aborted) return;
      setWorkerSessionRef(ref);
    }).catch((err) => {
      if (cancelled || ac.signal.aborted) return;
      setWorkerSessionRef(null);
      setWorkerError({ code: String(err?.code || 'session/open-failed'), message: String(err?.message || err) });
    });
    return () => {
      cancelled = true;
      ac.abort();
      try { ref?.release?.(); } catch { /* 忽略释放异常 */ }
    };
  }, [activeSessionKey, activeSessionTarget, activeSessionMissing, sessions, workerRetrySeq]);

  // 2.2 Esc 快捷键分层返回：正在查看子代理时先退回上级 Worker，在 Worker 时退回主秘书会话（不干扰弹窗）。
  useEffect(() => {
    if (!selectedActorKey) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !NeigeClient.store.getState()?.modalState) {
        if (selectedSubId) setSelectedSubId(null);
        else setSelectedActorKey(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedActorKey, selectedSubId]);

  const m = snapshot?.metrics || {};
  const fleetBadge = m.errorCount > 0 ? `异常 ${m.errorCount}` : (m.runningCount > 0 ? String(m.runningCount) : null);
  const timeBadge = (m.overdueCount || 0) + (m.followUpCount || 0);
  const secAttention = snapshot?.secretary?.attention || null;
  const pixelEnabled = snapshot?.settings?.pixelWorld !== false;
  const isPixelView = view === 'pixel' && pixelEnabled;
  const isChatOrPixel = view === 'chat' || isPixelView;
  const activeWorkerInPixel = isPixelView ? selectedActor : null;
  const { themeId: pixelChatThemeId, customVars: pixelChatVars } = isPixelView
    ? NeigeClient.resolvePixelChatTheme(pixelPrefs, persona)
    : { themeId: 'host', customVars: {} };

  useEffect(() => {
    if (view === 'pixel' && !pixelEnabled) setView('chat');
  }, [view, pixelEnabled]);

  // 秘书有待定夺/反问提醒时同步浏览器标签页前缀，消警自动恢复。
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const base = document.title.replace(/^\[(?:待定夺|待圣裁|有事商量|有事启奏)\]\s*/, '');
    if (secAttention) {
      const prefix = secAttention.kind === 'question' ? L.attentionQuestion : L.attentionPing;
      document.title = `[${prefix}] ${base}`;
    } else if (document.title !== base) {
      document.title = base;
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.title = document.title.replace(/^\[(?:待定夺|待圣裁|有事商量|有事启奏)\]\s*/, '');
      }
    };
  }, [secAttention?.id, secAttention?.kind, L.attentionQuestion, L.attentionPing]);

  // ===== 像素殿右侧停靠面板（dock）：与主界面并列推挤，绝不覆盖内容；左缘分隔条拖宽，宽度与开合持久化 =====
  const prefsRef = useRef(pixelPrefs);
  prefsRef.current = pixelPrefs;
  const stageRef = useRef(null);
  const dockDragRef = useRef(null);
  const liveDockWRef = useRef(null);
  const dockHostRef = useRef(null);
  const [viewportW, setViewportW] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const [liveDockW, setLiveDockW] = useState(null);
  const [dockResizing, setDockResizing] = useState(false);
  const pixelChatOpen = pixelPrefs.chatOpen === true;
  // 1. 生效宽度：拖拽中的临时值优先，否则用记忆值；统一按当前视口钳到 [320px, 55vw]。
  const dockWidth = NeigeClient.normalizeDockWidth(liveDockW ?? pixelPrefs.dockW, viewportW);
  const dockActive = isPixelView && pixelChatOpen;
  liveDockWRef.current = liveDockW;

  /**
   * 切换停靠面板开合：展开时把主界面推开，收起时还原布局只留贴边 icon。
   * @param {boolean} open true 展开右侧停靠面板，false 收起为贴边 icon。
   * @returns {void}
   */
  const setChatOpen = (open) => updatePixelPrefs({ ...prefsRef.current, chatOpen: Boolean(open) });

  /**
   * 分隔条按下开始拖宽：记录起点与基准宽度，挂全局 move/up 监听，松手才落盘。
   * @param {MouseEvent} e 面板左缘分隔条上的鼠标按下事件（仅响应左键）。
   * @returns {void}
   */
  const startDockResize = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dockDragRef.current = { startX: e.clientX, baseW: dockWidth };
    setDockResizing(true);
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    const onMove = (ev) => {
      const d = dockDragRef.current;
      if (!d) return;
      // 向左拖变宽、向右拖变窄；每帧只更新内存态，避免高频写 localStorage。
      setLiveDockW(NeigeClient.normalizeDockWidth(d.baseW + (d.startX - ev.clientX), window.innerWidth));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = prevSelect;
      const d = dockDragRef.current;
      const finalW = d ? NeigeClient.normalizeDockWidth(liveDockWRef.current ?? d.baseW, window.innerWidth) : null;
      dockDragRef.current = null;
      setLiveDockW(null);
      setDockResizing(false);
      if (finalW != null) updatePixelPrefs({ ...prefsRef.current, dockW: finalW });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // 2. 视口尺寸变化时重算宽度上限，保证窗口 resize 后面板不超过 55vw。
  useEffect(() => {
    const sync = () => setViewportW(window.innerWidth);
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);

  // 3. dock 推挤：展开时给承载本面板的 DSH 主区容器加 padding-right，把主界面整体推开让位；
  //    面板自身 position:fixed 贴视口右缘撑满高度，与主界面并列，绝不覆盖任何内容。
  //    宿主选取规则：从插件根节点向上找第一个「宽度撑满视口」的祖先（即 DSH main 区），
  //    这样左侧全局导航栏不受影响；找不到时退回插件根节点自身。
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof document === 'undefined') return undefined;
    const pickHost = () => {
      const root = stage.closest('.ng-root') || stage;
      const vw = window.innerWidth;
      let node = root.parentElement;
      while (node && node !== document.body) {
        const r = node.getBoundingClientRect();
        // 宽度接近视口宽 = 已不含左侧全局导航的主内容列；再往上就会把导航一起挤走。
        if (r.width >= vw - 2 && r.height > 0) return node;
        node = node.parentElement;
      }
      return root;
    };
    // 复用上一次选中的宿主，避免 padding 生效后宽度变小导致重新向上误选到含导航的祖先。
    const host = (dockHostRef.current && dockHostRef.current.isConnected) ? dockHostRef.current : pickHost();
    dockHostRef.current = host;
    const prevPadding = host.style.paddingRight;
    const prevBoxSizing = host.style.boxSizing;
    if (dockActive) {
      host.style.boxSizing = 'border-box';
      host.style.paddingRight = `${dockWidth}px`;
      host.dataset.ngDockPush = '1';
    }
    return () => {
      host.style.paddingRight = prevPadding;
      host.style.boxSizing = prevBoxSizing;
      delete host.dataset.ngDockPush;
    };
  }, [dockActive, dockWidth, viewportW]);

  // 4. 卸载/切走视图时彻底还原宿主内联样式，避免残留 padding 把主界面永久挤窄。
  useEffect(() => () => {
    const host = dockHostRef.current;
    if (!host) return;
    host.style.paddingRight = '';
    host.style.boxSizing = '';
    delete host.dataset.ngDockPush;
    dockHostRef.current = null;
  }, []);

  // 收起态 icon 的角标：有反问/奏报优先提示，其次异常数。
  const launcherBadge = secAttention
    ? (secAttention.kind === 'question' ? '问' : '报')
    : (m.errorCount > 0 ? String(m.errorCount) : null);

  const stageClass = isPixelView ? 'ng-stage is-pixel-immersive' : 'ng-stage';
  const showAttentionBanner = Boolean(secAttention) && (view !== 'chat' && !(isPixelView && !activeWorkerInPixel));
  const jumpToSecretary = () => {
    setSelectedSubId(null);
    setSelectedActorKey(null);
    if (view !== 'chat' && !isPixelView) setView('chat');
  };

  return h('div', { className: 'ng-root ng-shell', 'data-ng-persona': persona },
    h('header', { className: 'ng-topbar' },
      h('div', { className: 'ng-brand' },
        h(NeigeClient.SealIcon, { persona, size: 20 }),
        h('span', { className: 'ng-brand-name' }, L.office)),
      h('nav', { className: 'ng-tabs', 'aria-label': '工作台视图' },
        h('button', { className: `ng-tab${view === 'chat' ? ' active' : ''}`, onClick: () => switchView('chat') },
          L.tabChat,
          secAttention ? h('span', {
            className: `ng-tab-cnt ng-attn-pulse${secAttention.kind === 'question' || secAttention.gesture === 'urgent' ? ' err' : ' warn'}`,
            title: secAttention.message,
          }, secAttention.kind === 'question' ? L.attentionQuestion : L.attentionPing) : null),
        pixelEnabled ? h('button', { className: `ng-tab${isPixelView ? ' active' : ''}`, onClick: () => switchView('pixel') },
          L.tabPixel,
          pixelActors.length > 0 ? h('span', { className: `ng-tab-cnt${m.errorCount > 0 ? ' err' : ''}` }, pixelActors.length) : null) : null,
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
        (previewTabs || []).length > 0 ? h('button', {
          className: `ng-btn sm${previewOpen ? ' primary' : ' ghost'}`,
          title: previewOpen ? '收起右侧预览栏' : '展开右侧预览栏',
          onClick: togglePreviewDock,
        }, `预览 ${previewTabs.length}`) : null,
        h('button', {
          className: 'ng-icon-btn',
          title: (railCollapsed || (previewOpen && (previewTabs || []).length > 0)) ? `展开${L.railTitle}` : `收起${L.railTitle}`,
          'aria-label': (railCollapsed || (previewOpen && (previewTabs || []).length > 0)) ? `展开${L.railTitle}` : `收起${L.railTitle}`,
          onClick: toggleRail,
        }, (railCollapsed || (previewOpen && (previewTabs || []).length > 0)) ? '⇤' : '⇥'),
        h('button', { className: 'ng-icon-btn', title: L.cleanupTitle, 'aria-label': L.cleanupTitle, onClick: () => openCleanup({ scope: 'all' }) },
          h(NeigeClient.ArchiveIcon, { size: 15 })),
        h('button', { className: 'ng-icon-btn', title: L.settingsTitle, 'aria-label': L.settingsTitle, onClick: () => openSettings() },
          h(NeigeClient.SettingsIcon, { persona, size: 15 })))),

    h(NeigeClient.P0Banner, { snapshot, act }),
    h(NeigeClient.AttentionBanner, { snapshot, act, visible: showAttentionBanner, onGoChat: jumpToSecretary }),

    h('div', { className: 'ng-body-grid' },
      h('section', { className: stageClass, ref: stageRef },
        // 收起态：舞台右缘只留一枚贴边 icon，点它展开 dock 面板；有奏报只冒角标，不自动弹出。
        isPixelView && !pixelChatOpen ? h('button', {
          type: 'button',
          className: 'ng-px-launcher',
          title: `${L.secretary} · 点击展开右侧停靠面板`,
          'aria-label': `展开${L.secretary}对话面板`,
          onClick: () => setChatOpen(true),
        },
          h(NeigeClient.SealIcon, { persona, size: 28 }),
          launcherBadge ? h('span', { className: 'ng-px-launcher-badge' }, launcherBadge) : null) : null,

        // 独立「像素厅 / 像素殿」专页：主区铺满 2.5D 等距活世界，右侧 dock 面板并列推挤，互不覆盖。
        isPixelView ? h(NeigeClient.PixelWorldStage, {
          snapshot,
          persona,
          secretaryBusy,
          prefs: pixelPrefs,
          onChangePrefs: updatePixelPrefs,
          selectedKey: selectedActorKey,
          selectedSubKey,
          onSelectMain: () => {
            setSelectedSubId(null);
            setSelectedActorKey(null);
            if (secAttention && secAttention.kind !== 'question') {
              void act('secretary.ackAttention', {}, { silent: true, skipVersion: true }).catch(() => {});
            }
          },
          onSelectActor: (actor) => {
            setSelectedSubId(null);
            setSelectedActorKey(actor.key);
          },
          onSelectSubagent: (subHit) => {
            if (!subHit?.parentKey || !subHit?.id) return;
            setSelectedActorKey(subHit.parentKey);
            setSelectedSubId(subHit.id);
          },
          onOpenSettings: () => openSettings(),
          onOpenCleanup: () => openCleanup({ scope: 'all' }),
        }) : null,

        // 原生对话容器：普通「对话」页 100% 铺满；像素殿页作为右侧 dock 面板，与主界面并列推挤。
        h('div', {
          className: isPixelView ? `ng-px-dock${dockResizing ? ' is-resizing' : ''}` : 'ng-chat-host',
          'data-hidden': (!isChatOrPixel || (isPixelView && !pixelChatOpen)) ? 'true' : 'false',
          'data-px-theme': isPixelView ? pixelChatThemeId : undefined,
          'data-px-frame': isPixelView ? pixelPrefs.frame : undefined,
          style: isPixelView ? { ...pixelChatVars, width: `${dockWidth}px` } : undefined,
        },
          // 左缘竖向分隔条：按住左右拖动改面板宽度（min 320 / max 55vw），hover 高亮。
          isPixelView ? h('div', {
            className: 'ng-px-dock-resizer',
            role: 'separator',
            'aria-orientation': 'vertical',
            'aria-label': '拖动调整内阁面板宽度',
            title: '拖动调整面板宽度',
            onMouseDown: startDockResize,
          }) : null,

          // 面板标题栏：显示当前宽度，右侧仅保留收起按钮（dock 形态不再自由拖动/缩放/半透明）。
          isPixelView ? h('div', { className: 'ng-px-dock-head' },
            h('span', { className: 'ng-px-chat-hname' }, L.secretary),
            h('span', { className: 'ng-px-chat-hsize' }, `${dockWidth}px`),
            h('span', { className: 'ng-px-chat-hbtns' },
              h('button', {
                type: 'button',
                className: 'ng-px-chat-hbtn',
                title: '收起为贴边图标（主界面还原满宽）',
                onClick: () => setChatOpen(false),
              }, '—'))) : null,

          h('div', { className: 'ng-chat-host', 'data-hidden': Boolean(activeWorkerInPixel) ? 'true' : 'false' },
            sessionRef && typeof SessionProvider === 'function' && typeof renderSlot === 'function'
              // 秘书会话也按 sessionId 加 key：换会话（reset/重建）时强制重挂，与 Worker 路径保持一致。
              ? h('div', { className: 'ng-chat-host', key: secretarySessionId || 'secretary' },
                h(SessionProvider, { session: sessionRef }, renderSlot('neige.conversation', {})))
              : h('div', { className: 'ng-empty-box', style: { margin: 'auto' } },
                secretaryError
                  ? h(React.Fragment, null,
                    h('span', { className: 'ng-err-text' }, `会话初始化失败：${secErrorText}`),
                    secErrorCode ? h('span', { className: 'ng-muted ng-mono' }, secErrorCode) : null,
                    h('button', { className: 'ng-btn primary sm', onClick: () => retrySecretary() }, '重试'))
                  : h('span', { className: 'ng-muted' }, L.connecting))),

          // 方案 A：点中 Worker 或下级子代理小人后，在 dock 面板内原地切换为内阁状态条 + 完整 DSH 原生会话
          activeWorkerInPixel ? h('div', { className: 'ng-worker-host' },
            h(NeigeClient.WorkerInlineStrip, {
              snapshot,
              actor: activeWorkerInPixel,
              subagent: selectedSub,
              persona,
              ctx,
              onBackToSecretary: () => { setSelectedSubId(null); setSelectedActorKey(null); },
              onBackToWorker: () => setSelectedSubId(null),
              onSelectSubagent: (sub) => setSelectedSubId(sub?.id || null),
            }),
            workerSessionRef && typeof SessionProvider === 'function' && typeof renderSlot === 'function'
              ? h('div', { className: 'ng-chat-host', key: activeSessionKey || workerSid },
                h(SessionProvider, { session: workerSessionRef }, renderSlot('neige.worker.conversation', {})))
              : h('div', { className: 'ng-view-scroll' },
                h('div', { className: 'ng-card', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
                  activeSessionMissing
                    ? h(React.Fragment, null,
                      h('div', { className: 'ng-err-text' }, '会话已清理'),
                      h('div', { className: 'ng-muted' }, '该 Worker 的原始会话已从宿主机删除，无法再查看历史对话；可直接重新派发继续这项工作。'),
                      h('button', {
                        className: 'ng-btn primary sm',
                        onClick: () => {
                          const taskId = activeWorkerInPixel.taskId || activeWorkerInPixel.run?.taskId;
                          if (taskId) void act('task.restartError', { taskId }).catch(() => {});
                        },
                      }, L.restartError))
                    : h(React.Fragment, null,
                      workerError
                        ? h(React.Fragment, null,
                          h('div', { className: 'ng-err-text' }, `会话挂载失败：${workerError.message}`),
                          h('div', { className: 'ng-muted ng-mono' }, workerError.code),
                          h('button', { className: 'ng-btn primary sm', onClick: () => setWorkerRetrySeq((n) => n + 1) }, '重试'))
                        : h('div', { className: 'ng-muted' }, selectedSub
                          ? (activeWorkerInPixel.simulated
                            ? '演示模拟子代理（无真实后端会话）；在真实派发的子代理上点击即可直接嵌入完整 DSH 原生会话。'
                            : (selectedSub.mode === 'external'
                              ? '该子代理为外部执行器，无本地可挂载会话。'
                              : '该子代理尚未建立本地会话或正在初始化连接…'))
                          : (activeWorkerInPixel.simulated
                            ? '演示模拟任务（无真实后端会话）；在真实派发任务上点击小人即可直接嵌入完整 DSH 原生会话与输入框。'
                            : '该任务尚未建立原生会话或正在初始化连接…'))),
                  (selectedSub ? (selectedSub.prompt || selectedSub.label) : activeWorkerInPixel.run?.prompt)
                    ? h('div', { className: 'ng-dbox' },
                      h('div', { className: 'ng-dh' }, selectedSub ? '子代理任务' : '派单指令'),
                      h('div', { className: 'ng-dc' }, selectedSub ? (selectedSub.prompt || selectedSub.label) : activeWorkerInPixel.run.prompt))
                    : null,
                  (selectedSub ? selectedSub.reply : activeWorkerInPixel.run?.reply)
                    ? h('div', { className: 'ng-dbox' },
                      h('div', { className: 'ng-dh' }, '最新进展'),
                      h('div', { className: 'ng-dc' }, selectedSub ? selectedSub.reply : activeWorkerInPixel.run.reply))
                    : null))) : null),

        view === 'fleet' ? h('div', { className: 'ng-view-scroll' }, h(NeigeClient.FleetView, { ctx, onSwitchToChat: () => setView('chat') })) : null,
        view === 'projects' ? h('div', { className: 'ng-view-scroll' }, h(NeigeClient.ProjectsView, { ctx, onSwitchToChat: () => setView('chat') })) : null,
        view === 'time' ? h('div', { className: 'ng-view-scroll' }, h(NeigeClient.TimeView, { onSwitchToChat: () => setView('chat') })) : null),

      (previewOpen && (previewTabs || []).length > 0)
        ? h(NeigeClient.PreviewDockPanel, null)
        : (railCollapsed ? null : h(NeigeClient.StackRightRail, { ctx, onCollapse: toggleRail, onSwitchToChat: jumpToSecretary }))));
};

/**
 * 可搜索 + Provider 分组的模型链选择器：
 * - 支持按模型名 / 模型 ID / Provider 实时过滤
 * - 展示当前有序模型链，支持每条模型独立选思考强度（按宿主元数据）、上移与移除
 */
NeigeClient.ModelChainEditor = function ModelChainEditor({
  models = [],
  modelGroups = [],
  single = false,
  placeholder = '+ 搜索并添加模型…',
  onChange,
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const catalogByKey = useMemo(() => {
    const map = new Map();
    for (const g of modelGroups) {
      for (const m of g.models) map.set(`${g.id}::${m.id}`, { ...m, provider: g.id, providerName: g.name });
    }
    return map;
  }, [modelGroups]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = [];
    for (const g of modelGroups) {
      const pHay = `${g.id} ${g.name}`.toLowerCase();
      const matched = g.models.filter((m) => {
        if (!q) return true;
        return pHay.includes(q) || m.id.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q);
      });
      if (matched.length > 0) out.push({ ...g, models: matched });
    }
    return out;
  }, [modelGroups, search]);

  const pickedSet = useMemo(() => new Set((models || []).map((r) => `${r.provider}::${r.model}`)), [models]);

  const toggleModel = (provider, modelId) => {
    const key = `${provider}::${modelId}`;
    if (single) {
      onChange(pickedSet.has(key) ? [] : [{ provider, model: modelId }]);
      setOpen(false);
      return;
    }
    if (pickedSet.has(key)) {
      onChange((models || []).filter((r) => `${r.provider}::${r.model}` !== key));
    } else {
      onChange([...(models || []), { provider, model: modelId }]);
    }
  };

  const setEffort = (idx, effort) => {
    const next = (models || []).map((r, i) => {
      if (i !== idx) return r;
      const copy = { provider: r.provider, model: r.model };
      if (effort) copy.effort = effort;
      return copy;
    });
    onChange(next);
  };

  const moveUp = (idx) => {
    if (idx <= 0) return;
    const next = [...(models || [])];
    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    onChange(next);
  };

  const moveDown = (idx) => {
    if (idx >= (models || []).length - 1) return;
    const next = [...(models || [])];
    [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
    onChange(next);
  };

  const removeAt = (idx) => {
    onChange((models || []).filter((_, i) => i !== idx));
  };

  return h('div', { className: 'ng-mpick' },
    (models || []).length > 0 ? h('div', { className: 'ng-chain-list' },
      models.map((item, idx) => {
        const meta = catalogByKey.get(`${item.provider}::${item.model}`);
        const efforts = Array.isArray(meta?.efforts) && meta.efforts.length > 0 ? meta.efforts : ['low', 'medium', 'high', 'max'];
        return h('div', { key: `${item.provider}/${item.model}/${idx}`, className: 'ng-chain-item' },
          !single ? h('span', { className: `ng-tag${idx === 0 ? ' run' : ''}`, style: { flex: 'none' } }, idx === 0 ? '#1 首选' : `#${idx + 1} 备选`) : null,
          h('span', { className: 'ng-mono ng-grow ng-truncate', title: `${item.provider}/${item.model}` },
            meta ? `${meta.providerName} / ${meta.name}` : `${item.provider}/${item.model}`),
          h('select', {
            className: 'ng-select',
            style: { width: 90, flex: 'none', padding: '2px 6px', fontSize: 11.5 },
            value: item.effort || '',
            onChange: (e) => setEffort(idx, e.target.value),
            'aria-label': '思考强度',
          },
            h('option', { value: '' }, '默认强度'),
            efforts.map((ef) => h('option', { key: ef, value: ef }, ef))),
          !single && idx > 0 ? h('button', { type: 'button', className: 'ng-link', onClick: () => moveUp(idx) }, '上移') : null,
          !single && idx < models.length - 1 ? h('button', { type: 'button', className: 'ng-link', onClick: () => moveDown(idx) }, '下移') : null,
          h('button', { type: 'button', className: 'ng-link', onClick: () => removeAt(idx) }, '移除'));
      })) : null,

    h('button', {
      type: 'button',
      className: 'ng-mpick-trigger',
      onClick: () => setOpen((v) => !v),
    },
      h('span', null, open ? '收起模型列表' : placeholder),
      h('span', { className: 'ng-muted' }, open ? '▴' : '▾')),

    open ? h('div', { className: 'ng-mpick-panel' },
      h('div', { className: 'ng-row', style: { gap: 6 } },
        h('input', {
          className: 'ng-input ng-input-sm ng-grow',
          value: search,
          autoFocus: true,
          onChange: (e) => setSearch(e.target.value),
          placeholder: '搜索模型名称、ID 或 Provider…',
        }),
        search ? h('button', { type: 'button', className: 'ng-link', onClick: () => setSearch('') }, '清空') : null,
        h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: () => setOpen(false) }, '完成')),
      h('div', { className: 'ng-mpick-groups' },
        filteredGroups.length > 0 ? filteredGroups.map((g) => h('div', { key: g.id },
          h('div', { className: 'ng-mpick-group-hd' },
            h('span', null, g.name),
            h('span', null, `${g.models.length}`)),
          g.models.map((m) => {
            const key = `${g.id}::${m.id}`;
            const isPicked = pickedSet.has(key);
            const orderIdx = isPicked ? (models || []).findIndex((r) => `${r.provider}::${r.model}` === key) + 1 : 0;
            return h('button', {
              key,
              type: 'button',
              className: `ng-mpick-opt${isPicked ? ' picked' : ''}`,
              onClick: () => toggleModel(g.id, m.id),
            },
              h('span', { className: 'ng-truncate' }, m.name || m.id),
              h('span', { className: 'ng-mono', style: { fontSize: 11, color: 'var(--ng-tertiary)' } },
                isPicked ? (single ? '✓ 已选' : `✓ #${orderIdx}`) : m.id));
          })))
          : h('div', { className: 'ng-empty', style: { padding: '14px' } }, modelGroups.length === 0 ? '宿主暂无可用模型目录' : '无匹配模型'))) : null);
};

/** 6. 规制 / 设置配置区（同时服务顶栏弹窗与 DSH 原生设置页 settings.section）。 */
NeigeClient.SettingsSection = function SettingsSection({ compact = false }) {
  const { snapshot, busy, act, ensureSecretary, secretaryLoading } = NeigeClient.useNeige();
  const [wsInput, setWsInput] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [mpDraft, setMpDraft] = useState(null);
  const [wpDraft, setWpDraft] = useState(null);
  const [editingStrat, setEditingStrat] = useState(null);
  const [stratQuery, setStratQuery] = useState('');
  const [ruleQuery, setRuleQuery] = useState('');
  const [projBindPick, setProjBindPick] = useState('');
  const [stratBindPick, setStratBindPick] = useState('');

  const H = NeigeClient.helpers;
  const persona = H.personaOf(snapshot);
  const secInfo = snapshot?.secretary || {};

  const modelGroups = useMemo(() => {
    const raw = Array.isArray(snapshot?.modelCatalog) ? snapshot.modelCatalog : [];
    const groups = [];
    for (const g of raw) {
      const provider = g?.id || g?.provider || (typeof g === 'string' ? g : '');
      const models = (Array.isArray(g?.models) ? g.models : [])
        .map((m) => (typeof m === 'string'
          ? { id: m, name: m, efforts: [] }
          : { id: m?.id || m?.model || '', name: m?.name || m?.id || m?.model || '', efforts: Array.isArray(m?.efforts) ? m.efforts : [] }))
        .filter((m) => m.id);
      if (provider && models.length > 0) groups.push({ id: provider, name: g?.name || provider, models });
    }
    return groups;
  }, [snapshot?.modelCatalog]);

  useEffect(() => {
    setWsInput(snapshot?.settings?.workspacePath || '');
  }, [snapshot?.settings?.workspacePath]);

  useEffect(() => {
    const mp = snapshot?.settings?.modelPolicy || {};
    setMpDraft({
      defaultStrategyId: mp.defaultStrategyId || null,
      strategies: Array.isArray(mp.strategies) ? mp.strategies.map((s) => ({
        ...s,
        defaultModels: Array.isArray(s.defaultModels) ? [...s.defaultModels] : [],
        rules: Array.isArray(s.rules) ? s.rules.map((r) => ({ ...r, keywords: [...(r.keywords || [])], models: [...(r.models || [])] })) : [],
        workerOverrides: {
          allowSubagents: s.workerOverrides?.allowSubagents ?? null,
          recoveryPolicy: s.workerOverrides?.recoveryPolicy ?? null,
          extraPrompt: s.workerOverrides?.extraPrompt || '',
        },
      })) : [],
      projectBindings: mp.projectBindings && typeof mp.projectBindings === 'object' ? { ...mp.projectBindings } : {},
      workerDefault: mp.workerDefault || null,
      tiers: { ...(mp.tiers || {}) },
      fallbackChain: Array.isArray(mp.fallbackChain) ? [...mp.fallbackChain] : [],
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
      recoveryPolicy: wp.recoveryPolicy || 'auto_fallback',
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

  const persistModelPolicy = (nextMp) => {
    setMpDraft(nextMp);
    void act('settings.update', { modelPolicy: nextMp }).catch(() => {});
  };

  const saveWorkerPolicy = () => {
    if (!wpDraft) return;
    void act('settings.update', { workerPolicy: wpDraft }).catch(() => {});
  };

  const startNewStrategy = (template = null) => {
    const id = `strat-${Date.now().toString(36)}`;
    setRuleQuery('');
    if (template === 'multi_scene') {
      setEditingStrat({
        isNew: true,
        id,
        name: '通用多场景分流策略',
        description: '按任务场景自动路由不同模型，规则内按顺序故障转移',
        mode: 'rules',
        defaultModels: [],
        rules: [
          { id: 'rule-light', name: '扫仓 / 调研 / 文档', keywordsText: '调研, 盘点, 梳理, 文档, 排查', models: [] },
          { id: 'rule-coding', name: '开发 / 修复 / 单测', keywordsText: '开发, 实现, 修复, 重构, 单测, bug', models: [] },
          { id: 'rule-arch', name: '深度方案 / 架构评审', keywordsText: '方案, 架构, 设计, 评审, 疑难', models: [] },
        ],
        guidanceText: '',
        workerOverrides: { allowSubagents: null, recoveryPolicy: null, extraPrompt: '' },
      });
      return;
    }
    setEditingStrat({
      isNew: true,
      id,
      name: '',
      description: '',
      mode: 'rules',
      defaultModels: [],
      rules: [],
      guidanceText: '',
      workerOverrides: { allowSubagents: null, recoveryPolicy: null, extraPrompt: '' },
    });
  };

  const openEditStrategy = (strat) => {
    setRuleQuery('');
    setEditingStrat({
      isNew: false,
      id: strat.id,
      name: strat.name || '',
      description: strat.description || '',
      mode: strat.mode === 'fixed' ? 'fixed' : 'rules',
      defaultModels: [...(strat.defaultModels || [])],
      rules: (strat.rules || []).map((r) => ({
        id: r.id,
        name: r.name || '',
        keywordsText: (r.keywords || []).join(', '),
        models: [...(r.models || [])],
      })),
      guidanceText: strat.guidanceText || '',
      workerOverrides: {
        allowSubagents: strat.workerOverrides?.allowSubagents ?? null,
        recoveryPolicy: strat.workerOverrides?.recoveryPolicy ?? null,
        extraPrompt: strat.workerOverrides?.extraPrompt || '',
      },
    });
  };

  const duplicateStrategy = (strat) => {
    if (!mpDraft) return;
    const copy = {
      ...strat,
      id: `strat-${Date.now().toString(36)}`,
      name: `${strat.name}（副本）`,
      defaultModels: [...(strat.defaultModels || [])],
      rules: (strat.rules || []).map((r, i) => ({ ...r, id: `${r.id || 'rule'}-${i + 1}`, keywords: [...(r.keywords || [])], models: [...(r.models || [])] })),
      workerOverrides: { ...(strat.workerOverrides || {}) },
    };
    persistModelPolicy({ ...mpDraft, strategies: [...mpDraft.strategies, copy] });
  };

  const deleteStrategy = (stratId) => {
    if (!mpDraft) return;
    const nextStrategies = mpDraft.strategies.filter((s) => s.id !== stratId);
    const nextBindings = { ...(mpDraft.projectBindings || {}) };
    Object.keys(nextBindings).forEach((pid) => { if (nextBindings[pid] === stratId) delete nextBindings[pid]; });
    const nextDefault = mpDraft.defaultStrategyId === stratId ? null : mpDraft.defaultStrategyId;
    persistModelPolicy({ ...mpDraft, strategies: nextStrategies, projectBindings: nextBindings, defaultStrategyId: nextDefault });
  };

  const saveEditingStrategy = () => {
    if (!mpDraft || !editingStrat) return;
    const cleanName = String(editingStrat.name || '').trim();
    if (!cleanName) return;
    const built = {
      id: editingStrat.id,
      name: cleanName,
      description: String(editingStrat.description || '').trim(),
      mode: editingStrat.mode === 'fixed' ? 'fixed' : 'rules',
      defaultModels: [...(editingStrat.defaultModels || [])],
      rules: (editingStrat.rules || []).map((r, i) => ({
        id: r.id || `rule-${i + 1}`,
        name: String(r.name || '').trim() || `规则 ${i + 1}`,
        keywords: String(r.keywordsText || '').split(/[,，、;\s]+/).map((k) => k.trim()).filter(Boolean),
        models: [...(r.models || [])],
      })),
      guidanceText: String(editingStrat.guidanceText || '').trim(),
      workerOverrides: {
        allowSubagents: editingStrat.workerOverrides?.allowSubagents ?? null,
        recoveryPolicy: editingStrat.workerOverrides?.recoveryPolicy || null,
        extraPrompt: String(editingStrat.workerOverrides?.extraPrompt || '').trim(),
      },
    };
    const exists = mpDraft.strategies.some((s) => s.id === built.id);
    const nextStrategies = exists
      ? mpDraft.strategies.map((s) => (s.id === built.id ? built : s))
      : [...mpDraft.strategies, built];
    const nextDefault = mpDraft.defaultStrategyId || (nextStrategies.length === 1 ? built.id : null);
    persistModelPolicy({ ...mpDraft, strategies: nextStrategies, defaultStrategyId: nextDefault });
    setEditingStrat(null);
  };

  const projects = snapshot?.projects || [];
  const strategies = mpDraft?.strategies || [];
  const sq = stratQuery.trim().toLowerCase();
  const visibleStrategies = strategies.filter((s) => {
    if (!sq) return true;
    const hay = `${s.name} ${s.description || ''} ${(s.rules || []).map((r) => `${r.name} ${(r.keywords || []).join(' ')} ${(r.models || []).map((m) => `${m.provider}/${m.model}`).join(' ')}`).join(' ')} ${(s.defaultModels || []).map((m) => `${m.provider}/${m.model}`).join(' ')}`.toLowerCase();
    return hay.includes(sq);
  });

  const rq = ruleQuery.trim().toLowerCase();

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
          h('span', { className: 'ng-muted' }, '总经办 · 秘书 · 拍板 / 栈顶 · 齿轮设置'))),
      h('label', { className: 'ng-row', style: { cursor: 'pointer', gap: 7, marginTop: 4 } },
        h('input', {
          type: 'checkbox',
          checked: snapshot?.settings?.pixelWorld !== false,
          disabled: busy,
          onChange: (e) => void act('settings.update', { pixelWorld: e.target.checked }).catch(() => {}),
        }),
        h('span', null, '启用独立「像素殿 / 像素厅」专页标签（1:1 像素沙盘 + 可二次调色的原生对话区）'))),

    mpDraft ? h('div', { className: 'ng-set-card' },
      editingStrat ? h(React.Fragment, null,
        h('div', { className: 'ng-row', style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
          h('div', { className: 'ng-row', style: { gap: 8 } },
            h('button', { type: 'button', className: 'ng-btn ghost sm', onClick: () => setEditingStrat(null) }, '← 返回策略库'),
            h('h3', { className: 'ng-set-title' }, editingStrat.isNew ? '新建模型策略' : `编辑策略：${editingStrat.name}`)),
          h('div', { className: 'ng-row', style: { gap: 6 } },
            h('button', { type: 'button', className: 'ng-btn sm', onClick: () => setEditingStrat(null) }, '取消'),
            h('button', {
              type: 'button',
              className: 'ng-btn primary sm',
              disabled: busy || !String(editingStrat.name || '').trim(),
              onClick: saveEditingStrategy,
            }, '保存策略'))),

        h('div', { className: 'ng-grid2' },
          h('label', { className: 'ng-field' },
            h('span', null, '策略名称 *'),
            h('input', {
              className: 'ng-input ng-input-sm',
              value: editingStrat.name,
              placeholder: '例如：日常开发策略 / 高精度架构策略 / 低成本扫仓',
              onChange: (e) => setEditingStrat((p) => ({ ...p, name: e.target.value })),
            })),
          h('label', { className: 'ng-field' },
            h('span', null, '路由模式'),
            h('select', {
              className: 'ng-select',
              value: editingStrat.mode,
              onChange: (e) => setEditingStrat((p) => ({ ...p, mode: e.target.value })),
            },
              h('option', { value: 'rules' }, '按自定义规则分流（支持关键词与规则名）'),
              h('option', { value: 'fixed' }, '固定模型链（全部任务走同一有序链）')))),

        h('label', { className: 'ng-field' },
          h('span', null, '策略说明（可选）'),
          h('input', {
            className: 'ng-input ng-input-sm',
            value: editingStrat.description,
            placeholder: '简述适用项目或成本/质量倾向',
            onChange: (e) => setEditingStrat((p) => ({ ...p, description: e.target.value })),
          })),

        editingStrat.mode === 'rules' ? h('div', { className: 'ng-field' },
          h('div', { className: 'ng-row', style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
            h('span', null, `自定义场景规则（${editingStrat.rules.length} 条 · 自上而下匹配，规则内模型按序优先/故障转移）`),
            h('div', { className: 'ng-row', style: { gap: 6 } },
              editingStrat.rules.length > 2 ? h('input', {
                className: 'ng-input ng-input-sm',
                style: { width: 150 },
                value: ruleQuery,
                onChange: (e) => setRuleQuery(e.target.value),
                placeholder: '搜索规则 / 关键词…',
              }) : null,
              h('button', {
                type: 'button',
                className: 'ng-btn sm',
                onClick: () => setEditingStrat((p) => ({
                  ...p,
                  rules: [...p.rules, { id: `rule-${Date.now().toString(36)}`, name: '', keywordsText: '', models: [] }],
                })),
              }, '＋ 添加规则'))),

          editingStrat.rules.length > 0 ? h('div', { className: 'ng-strat-list' },
            editingStrat.rules.map((rule, rIdx) => {
              if (rq) {
                const hay = `${rule.name} ${rule.keywordsText} ${(rule.models || []).map((m) => `${m.provider}/${m.model}`).join(' ')}`.toLowerCase();
                if (!hay.includes(rq)) return null;
              }
              return h('div', { key: rule.id || rIdx, className: 'ng-rule-card' },
                h('div', { className: 'ng-rule-head' },
                  h('span', { className: 'ng-scard-idx' }, `R${rIdx + 1}`),
                  h('input', {
                    className: 'ng-input ng-input-sm ng-grow',
                    value: rule.name,
                    placeholder: '规则/场景名，如：前端改造、架构评审、视觉验收',
                    onChange: (e) => setEditingStrat((p) => ({
                      ...p,
                      rules: p.rules.map((x, i) => (i === rIdx ? { ...x, name: e.target.value } : x)),
                    })),
                  }),
                  rIdx > 0 ? h('button', {
                    type: 'button', className: 'ng-link',
                    onClick: () => setEditingStrat((p) => {
                      const next = [...p.rules];
                      [next[rIdx - 1], next[rIdx]] = [next[rIdx], next[rIdx - 1]];
                      return { ...p, rules: next };
                    }),
                  }, '上移') : null,
                  h('button', {
                    type: 'button', className: 'ng-link',
                    onClick: () => setEditingStrat((p) => ({ ...p, rules: p.rules.filter((_, i) => i !== rIdx) })),
                  }, '删除')),
                h('input', {
                  className: 'ng-input ng-input-sm',
                  value: rule.keywordsText,
                  placeholder: '自动触发关键词（逗号或空格分隔），如：UI, 页面, CSS, 样式',
                  onChange: (e) => setEditingStrat((p) => ({
                    ...p,
                    rules: p.rules.map((x, i) => (i === rIdx ? { ...x, keywordsText: e.target.value } : x)),
                  })),
                }),
                h('div', { className: 'ng-row', style: { justifyContent: 'space-between', fontSize: 11.5 } },
                  h('span', { className: 'ng-muted' }, '模型顺位（#1 首选没额度/限流时自动切 #2、#3 另一中转顶上）'),
                  (rule.models || []).length >= 2
                    ? h('span', { className: 'ng-tag ok' }, `${rule.models.length} 级容灾`)
                    : ((rule.models || []).length === 1 ? h('span', { className: 'ng-tag warn' }, '单中转·建议加备选') : null)),
                h(NeigeClient.ModelChainEditor, {
                  models: rule.models,
                  modelGroups,
                  placeholder: '+ 搜索并按优先顺序添加首选与备选中转模型…',
                  onChange: (nextModels) => setEditingStrat((p) => ({
                    ...p,
                    rules: p.rules.map((x, i) => (i === rIdx ? { ...x, models: nextModels } : x)),
                  })),
                }));
            })) : h('div', { className: 'ng-empty', style: { padding: '12px' } }, '暂无自定义规则，点击「＋ 添加规则」创建，或仅配置下方兜底模型链')) : null,

        h('div', { className: 'ng-field' },
          h('span', null, editingStrat.mode === 'fixed' ? '固定模型链（按顺序主跑与故障转移）' : '兜底模型链（未命中规则时使用，并作为故障转移后备）'),
          h(NeigeClient.ModelChainEditor, {
            models: editingStrat.defaultModels,
            modelGroups,
            placeholder: '+ 搜索并添加兜底 / 备选模型…',
            onChange: (nextModels) => setEditingStrat((p) => ({ ...p, defaultModels: nextModels })),
          })),

        h('label', { className: 'ng-field' },
          h('span', null, '选型补充说明（注入秘书上下文）'),
          h('textarea', {
            className: 'ng-textarea',
            rows: 2,
            value: editingStrat.guidanceText,
            placeholder: '例如：同组模型互斥不并发；简单排查无需动用重模型',
            onChange: (e) => setEditingStrat((p) => ({ ...p, guidanceText: e.target.value })),
          })),

        h('div', { className: 'ng-field' },
          h('span', null, '本策略专属 Worker 覆盖（可选，留空继承全局 Worker 策略）'),
          h('div', { className: 'ng-grid2' },
            h('label', { className: 'ng-field' },
              h('span', null, '子代理派生'),
              h('select', {
                className: 'ng-select',
                value: editingStrat.workerOverrides?.allowSubagents === null ? '' : String(editingStrat.workerOverrides.allowSubagents),
                onChange: (e) => setEditingStrat((p) => ({
                  ...p,
                  workerOverrides: { ...(p.workerOverrides || {}), allowSubagents: e.target.value === '' ? null : e.target.value === 'true' },
                })),
              },
                h('option', { value: '' }, '继承全局设置'),
                h('option', { value: 'true' }, '允许派生子代理'),
                h('option', { value: 'false' }, '禁止派生子代理'))),
            h('label', { className: 'ng-field' },
              h('span', null, '限流 / 中断恢复'),
              h('select', {
                className: 'ng-select',
                value: editingStrat.workerOverrides?.recoveryPolicy || '',
                onChange: (e) => setEditingStrat((p) => ({
                  ...p,
                  workerOverrides: { ...(p.workerOverrides || {}), recoveryPolicy: e.target.value || null },
                })),
              },
                h('option', { value: '' }, '继承全局设置'),
                h('option', { value: 'auto_fallback' }, '先按策略模型链自动换模续跑'),
                h('option', { value: 'secretary' }, '交秘书接手重排'),
                h('option', { value: 'pause' }, '停在异常态等人工')))),
          h('input', {
            className: 'ng-input ng-input-sm',
            value: editingStrat.workerOverrides?.extraPrompt || '',
            placeholder: '本策略追加给 Worker 的专属纪律（可选，叠加在全局纪律后）',
            onChange: (e) => setEditingStrat((p) => ({
              ...p,
              workerOverrides: { ...(p.workerOverrides || {}), extraPrompt: e.target.value },
            })),
          })))
        : h(React.Fragment, null,
          h('div', { className: 'ng-row', style: { justifyContent: 'space-between', flexWrap: 'wrap' } },
            h('h3', { className: 'ng-set-title' }, `模型策略库（${strategies.length} 套 · 秘书只读）`),
            h('div', { className: 'ng-row', style: { gap: 6 } },
              strategies.length === 0 ? h('button', { type: 'button', className: 'ng-btn sm', onClick: () => startNewStrategy('multi_scene') }, '从模板新建') : null,
              h('button', { type: 'button', className: 'ng-btn primary sm', onClick: () => startNewStrategy() }, '＋ 新建策略'))),

          strategies.length > 0 ? h('input', {
            className: 'ng-input ng-input-sm',
            value: stratQuery,
            onChange: (e) => setStratQuery(e.target.value),
            placeholder: '搜索策略名、规则名、关键词或模型 ID…',
          }) : null,

          visibleStrategies.length > 0 ? h('div', { className: 'ng-strat-list' },
            visibleStrategies.map((s) => {
              const isDef = mpDraft.defaultStrategyId === s.id;
              const boundProjects = projects.filter((p) => (p.strategyId || mpDraft.projectBindings?.[p.id]) === s.id);
              return h('div', { key: s.id, className: `ng-strat-card${isDef ? ' default' : ''}` },
                h('div', { className: 'ng-strat-head' },
                  h('div', { className: 'ng-row', style: { gap: 6 } },
                    h('strong', null, s.name),
                    isDef ? h('span', { className: 'ng-tag run' }, '全局默认') : null,
                    h('span', { className: 'ng-tag' }, s.mode === 'fixed' ? '固定模型链' : `${(s.rules || []).length} 条规则`)),
                  h('div', { className: 'ng-row', style: { gap: 8 } },
                    !isDef ? h('button', {
                      type: 'button', className: 'ng-link', disabled: busy,
                      onClick: () => persistModelPolicy({ ...mpDraft, defaultStrategyId: s.id }),
                    }, '设为全局默认') : h('button', {
                      type: 'button', className: 'ng-link', disabled: busy,
                      onClick: () => persistModelPolicy({ ...mpDraft, defaultStrategyId: null }),
                    }, '取消默认'),
                    h('button', { type: 'button', className: 'ng-link', onClick: () => openEditStrategy(s) }, '编辑'),
                    h('button', { type: 'button', className: 'ng-link', disabled: busy, onClick: () => duplicateStrategy(s) }, '复制'),
                    h('button', { type: 'button', className: 'ng-link', disabled: busy, onClick: () => deleteStrategy(s.id) }, '删除'))),
                s.description ? h('div', { className: 'ng-muted' }, s.description) : null,
                h('div', { className: 'ng-strat-chips' },
                  (s.rules || []).map((r) => h('span', { key: r.id, className: 'ng-metric-pill' },
                    `${r.name}: ${(r.models || []).length > 0 ? r.models.map((m) => `${m.provider}/${m.model}`).join(' → ') : '未选模型'}`)),
                  (s.defaultModels || []).length > 0
                    ? h('span', { className: 'ng-metric-pill' }, `${s.mode === 'fixed' ? '固定顺位' : '兜底顺位'}: ${s.defaultModels.map((m) => `${m.provider}/${m.model}`).join(' → ')}`)
                    : null,
                  boundProjects.map((bp) => h('span', { key: bp.id, className: 'ng-proj-chip' }, `绑定:${bp.short || bp.name}`))));
            }))
            : h('div', { className: 'ng-empty', style: { padding: '14px' } },
              strategies.length === 0 ? '尚未创建策略；可点击「＋ 新建策略」或「从模板新建」组合自定义规则与模型链' : '未匹配到相关策略或规则'),

          projects.length > 0 && strategies.length > 0 ? h('div', { className: 'ng-field', style: { marginTop: 4 } },
            h('span', null, '特殊项目专属策略绑定（也可在「项目」视图直接切换）'),
            Object.keys(mpDraft.projectBindings || {}).length > 0 ? h('div', { className: 'ng-chain-list' },
              Object.entries(mpDraft.projectBindings).map(([pid, sid]) => {
                const proj = projects.find((x) => x.id === pid);
                const st = strategies.find((x) => x.id === sid);
                if (!proj || !st) return null;
                return h('div', { key: pid, className: 'ng-chain-item' },
                  h('span', { className: 'ng-proj-chip' }, proj.name),
                  h('span', { className: 'ng-muted' }, '→'),
                  h('span', { className: 'ng-grow' }, st.name),
                  h('button', {
                    type: 'button', className: 'ng-link', disabled: busy,
                    onClick: () => {
                      const next = { ...(mpDraft.projectBindings || {}) };
                      delete next[pid];
                      persistModelPolicy({ ...mpDraft, projectBindings: next });
                    },
                  }, '恢复继承默认'));
              })) : null,
            h('div', { className: 'ng-row', style: { gap: 6 } },
              h('select', { className: 'ng-select ng-grow', value: projBindPick, onChange: (e) => setProjBindPick(e.target.value) },
                h('option', { value: '' }, '选择特殊项目…'),
                projects.map((p) => h('option', { key: p.id, value: p.id }, p.name))),
              h('select', { className: 'ng-select ng-grow', value: stratBindPick, onChange: (e) => setStratBindPick(e.target.value) },
                h('option', { value: '' }, '选择绑定策略…'),
                strategies.map((s) => h('option', { key: s.id, value: s.id }, s.name))),
              h('button', {
                type: 'button',
                className: 'ng-btn sm',
                disabled: busy || !projBindPick || !stratBindPick,
                onClick: () => {
                  persistModelPolicy({
                    ...mpDraft,
                    projectBindings: { ...(mpDraft.projectBindings || {}), [projBindPick]: stratBindPick },
                  });
                  setProjBindPick('');
                  setStratBindPick('');
                },
              }, '绑定'))) : null)) : null,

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
          h('span', null, '单回合步数预警阈值 (10–500)'),
          h('input', {
            className: 'ng-input ng-input-sm', type: 'number', min: 10, max: 500,
            value: wpDraft.maxStepsPerTurn,
            onChange: (e) => setWpDraft((p) => ({ ...p, maxStepsPerTurn: Number(e.target.value) || 120 })),
          })),
        h('label', { className: 'ng-field' },
          h('span', null, '单工具连调预警阈值 (5–100)'),
          h('input', {
            className: 'ng-input ng-input-sm', type: 'number', min: 5, max: 100,
            value: wpDraft.singleToolRepeatLimit,
            onChange: (e) => setWpDraft((p) => ({ ...p, singleToolRepeatLimit: Number(e.target.value) || 15 })),
          })),
        h('label', { className: 'ng-field' },
          h('span', null, '周期工具重复预警轮次 (3–30)'),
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
          h('span', null, '限流 / 没额度恢复策略'),
          h('select', {
            className: 'ng-select',
            value: wpDraft.recoveryPolicy,
            onChange: (e) => setWpDraft((p) => ({ ...p, recoveryPolicy: e.target.value })),
          },
            h('option', { value: 'auto_fallback' }, '按规则顺位自动换中转顶上，全耗尽再交秘书（推荐）'),
            h('option', { value: 'secretary' }, '优先规则顺位顶上 / 无备选时交秘书重排'),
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
