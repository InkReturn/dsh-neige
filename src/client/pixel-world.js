/**
 * 像素皇宫（御书房·首辅）/ 像素公司（总经办·秘书）实时伴随舞台 + 方案 A 原地原生会话内阁条：
 * 1. 纯客户端实时投影真实 snapshot.runs / tasks / stackOrder，零额外 Token；
 * 2. 7 种职责身份自动识别（现代岗位 × 古代官职），脚下高清两行名牌（职责徽章 + 任务标题），头顶实时动作气泡；
 * 3. 75/15/10 常用度比例：顶部薄中枢、动态伸缩汇报区（零待办自动收窄让位）、主角并发工位区、底边 10% 低频设施条；
 * 4. 三档自适应（收起 32px 胶囊 / 伴随 186px / 全景 300px）+ 自由拖拽调高，收起态停止 Canvas 绘制零开销。
 */

NeigeClient.WORKER_ROLES = [
  { key: 'frontend', mod: '前端开发', emp: '工部·营造郎', color: '#3b82f6', kw: ['前端', '页面', '样式', 'css', 'ui', '按钮', '布局', '侧栏', '图标', 'react', 'vue', '组件', '面板'] },
  { key: 'design',   mod: 'UI 设计师', emp: '尚衣局·画师', color: '#a855f7', kw: ['设计', '视觉', '海报', '原型', '画', '配色', '美工', 'logo', '图标'] },
  { key: 'arch',     mod: '架构师',   emp: '翰林院·学士', color: '#6366f1', kw: ['架构', '方案', '评审', '协议', '重构', '隔离', '权限', '拆分', '策略'] },
  { key: 'qa',       mod: '测试运维', emp: '刑部·提刑官', color: '#10b981', kw: ['测试', '单测', '回归', '排查', 'bug', '报错', '部署', '运维', '热重载', '验收', '核验'] },
  { key: 'research', mod: '调研分析', emp: '锦衣卫·探马', color: '#0ea5e9', kw: ['调研', '盘点', '竞品', '分析', '梳理', '对比', '查一下', '文档'] },
  { key: 'biz',      mod: '商务运营', emp: '鸿胪寺·主簿', color: '#eab308', kw: ['报价', '合同', '供应商', '商务', '运营', '回访', '采购', '客户', '外包'] },
  { key: 'backend',  mod: '后端开发', emp: '户部·度支郎', color: '#e07a5f', kw: ['后端', '接口', 'api', '数据库', '支付', '回调', '登录', '服务', '中转', '容灾', '构建'] },
];

/**
 * 根据任务规则名、标签、标题与描述自动识别职责身份（零额外 Token）。
 * @param {object|null} task 任务实体。
 * @param {object|null} run 最新执行记录。
 * @returns {{key:string,mod:string,emp:string,color:string}} 匹配的职责身份对象。
 */
NeigeClient.detectWorkerRole = function detectWorkerRole(task, run) {
  const hay = [
    run?.requestedModel?.ruleName || '',
    Array.isArray(task?.tags) ? task.tags.join(' ') : '',
    task?.title || '',
    task?.desc || '',
  ].join(' ').toLowerCase();
  for (const r of NeigeClient.WORKER_ROLES) {
    if (r.kw.some((k) => hay.includes(k))) return r;
  }
  if (!task?.workspaceId && !task?.cwd && !run?.cwd) return NeigeClient.WORKER_ROLES[5];
  return NeigeClient.WORKER_ROLES[6];
};

/**
 * 提取当前任务/Run 处于展示态的活跃像素演员列表（仅未归档且非已结案任务，结案后自动挥手退场）。
 * @param {object|null} snapshot 最新账本快照。
 * @returns {{actors:Array<object>,laterCount:number,externalCount:number,maxConcurrent:number}} 演员与低频设施计数。
 */
NeigeClient.derivePixelActors = function derivePixelActors(snapshot) {
  if (!snapshot) return { actors: [], laterCount: 0, externalCount: 0, maxConcurrent: 4 };
  const tasks = snapshot.tasks || [];
  const runs = snapshot.runs || [];
  const latestRunByTask = new Map();
  for (const r of runs) {
    if (r.archived) continue;
    const prev = latestRunByTask.get(r.taskId);
    if (!prev || (r.attempt || 1) > (prev.attempt || 1)) latestRunByTask.set(r.taskId, r);
  }

  const stackTaskIds = new Set((snapshot.stackOrder || []).filter((ref) => ref.kind === 'task').map((ref) => ref.id));
  const actors = [];
  for (const t of tasks) {
    if (t.archived || ['done', 'cancelled', 'promoted'].includes(t.status)) continue;
    const run = latestRunByTask.get(t.id) || null;
    const isWorking = t.status === 'running' || (run && ['running', 'paused'].includes(run.status) && !['waiting_decision', 'error', 'interrupted', 'review', 'candidate_acceptance'].includes(t.status));
    const isReporting = ['error', 'interrupted', 'waiting_decision', 'review', 'candidate_acceptance'].includes(t.status)
      || (run && ['error', 'interrupted'].includes(run.status))
      || stackTaskIds.has(t.id);
    if (!isWorking && !isReporting) continue;

    let stageState = 'working';
    if (t.status === 'error' || t.status === 'interrupted' || (run && ['error', 'interrupted'].includes(run.status))) {
      stageState = 'error';
    } else if (t.status === 'waiting_decision') {
      stageState = 'waiting_decision';
    } else if (t.status === 'review' || t.status === 'candidate_acceptance') {
      stageState = 'review';
    }

    const role = NeigeClient.detectWorkerRole(t, run);
    const proj = (snapshot.projects || []).find((p) => p.id === t.projectId);
    const shortTitle = proj ? `${proj.short || proj.name}·${t.title}` : t.title;
    const modelLabel = run?.observed || run?.bound || run?.requested || '';
    const bubble = stageState === 'error'
      ? (run?.errorDetail ? run.errorDetail.slice(0, 18) : '执行异常！')
      : stageState === 'waiting_decision'
        ? '请拍板定夺！'
        : stageState === 'review'
          ? (t.status === 'candidate_acceptance' ? '待补证据' : '完工待验收')
          : (run?.stepNote ? String(run.stepNote).replace(/^调用工具：/, '🔧 ').slice(0, 18) : '执行中…');

    actors.push({
      key: run?.id || `task:${t.id}`,
      runId: run?.id || null,
      taskId: t.id,
      sessionId: run?.sessionId || null,
      simulated: Boolean(run?.simulated),
      role,
      title: t.title,
      shortTitle,
      stageState,
      modelLabel: typeof modelLabel === 'string' ? modelLabel : '',
      stepNote: bubble,
      steps: Number(run?.steps) || 0,
      ctxPct: Number(run?.contextPct) || 0,
      subCount: Array.isArray(run?.subagents) ? run.subagents.length : 0,
      fallbackChain: Array.isArray(run?.fallbackChain) ? run.fallbackChain : [],
      triedRoutes: Array.isArray(run?._autoFallbackTried) ? run._autoFallbackTried : [],
      task: t,
      run,
    });
  }

  // 汇报区按关注优先级排序：异常 > 待拍板 > 待验收；工位区按步数活跃度排布，最多展示 9 人保持画布清爽。
  const reportW = (s) => (s === 'error' ? 0 : s === 'waiting_decision' ? 1 : 2);
  actors.sort((a, b) => {
    const aRep = a.stageState !== 'working';
    const bRep = b.stageState !== 'working';
    if (aRep !== bRep) return aRep ? -1 : 1;
    if (aRep) return reportW(a.stageState) - reportW(b.stageState);
    return (b.steps || 0) - (a.steps || 0);
  });

  const externalCount = tasks.filter((t) => !t.archived && t.status === 'waiting_external').length;
  const maxConcurrent = snapshot?.settings?.workerPolicy?.maxConcurrent ?? 4;
  return {
    actors: actors.slice(0, 9),
    laterCount: (snapshot.laterOrder || []).length,
    externalCount,
    maxConcurrent,
  };
};

/**
 * 方案 A 专属：36px 极薄内阁状态条 + 可折叠扩展区（顺位容灾链 / 下级子代理 / 本轮验收证据）。
 * 平时扩展区收起，下方 95% 面积让给 DSH 原生 conversation.content。
 */
NeigeClient.WorkerInlineStrip = function WorkerInlineStrip({
  snapshot,
  actor,
  persona,
  ctx,
  onBackToSecretary,
}) {
  const [extrasOpen, setExtrasOpen] = useState(false);
  const L = NeigeClient.copy(persona);
  const H = NeigeClient.helpers;
  if (!actor) return null;

  const { task, run, role } = actor;
  const roleName = persona === 'emperor' ? role.emp : role.mod;
  const chain = actor.fallbackChain || [];
  const curModelText = run?.observed || run?.bound || (typeof run?.requested === 'string' ? run.requested : '') || '默认路由';
  const curKey = run?.boundModel?.provider && run?.boundModel?.model
    ? `${run.boundModel.provider}/${run.boundModel.model}`
    : (run?.requestedModel?.provider && run?.requestedModel?.model ? `${run.requestedModel.provider}/${run.requestedModel.model}` : '');
  const activeChainIdx = chain.findIndex((r) => `${r.provider}/${r.model}` === curKey);
  const subs = Array.isArray(run?.subagents) ? run.subagents : [];
  const evList = (snapshot?.evidence || []).filter((e) => e.taskId === task?.id && (!run?.id || e.runId === run.id));
  const extrasCount = subs.length + evList.length;

  return h(React.Fragment, null,
    h('div', { className: 'ng-wk-strip' },
      h('div', { className: 'ng-wk-strip-left' },
        h('button', {
          type: 'button',
          className: 'ng-btn primary sm',
          onClick: onBackToSecretary,
          title: `返回${L.secretary}主会话（快捷键 Esc）`,
        }, `← 返回${L.secretary} (Esc)`),
        h('span', { className: 'ng-pw-role-chip', style: { background: role.color } }, roleName),
        h('strong', { className: 'ng-truncate', style: { fontSize: 12.5, maxWidth: 260 }, title: task?.title || '' }, task?.title || ''),
        chain.length > 0
          ? h('span', { className: 'ng-pw-relay-inline', title: chain.map((r, i) => `#${i + 1} ${r.provider}/${r.model}`).join(' → ') },
            '⚡',
            chain.map((r, i) => {
              const isDown = activeChainIdx >= 0 && i < activeChainIdx;
              const isOn = i === activeChainIdx || (activeChainIdx < 0 && i === 0);
              return h('span', { key: `${r.provider}/${r.model}/${i}`, className: `ng-pw-rdot${isDown ? ' down' : isOn ? ' on' : ''}` }, `#${i + 1} ${r.provider}`);
            }))
          : h('span', { className: 'ng-metric-pill ng-mono' }, curModelText)),
      h('div', { className: 'ng-wk-strip-right' },
        h('button', {
          type: 'button',
          className: 'ng-btn sm',
          onClick: () => setExtrasOpen((v) => !v),
        }, `详情与证据${extrasCount > 0 ? ` (${extrasCount})` : ''} ${extrasOpen ? '▴' : '▾'}`),
        run?.sessionId && !run?.simulated
          ? h('button', {
            type: 'button',
            className: 'ng-btn ghost sm',
            onClick: () => H.openNativeSession(ctx, run.sessionId),
          }, '全屏 ↗')
          : null)),

    extrasOpen ? h('div', { className: 'ng-wk-extras' },
      h('div', { className: 'ng-wk-exbox' },
        h('div', { className: 'ng-wk-exk' }, '路由顺位与目录'),
        h('div', { className: 'ng-mono', style: { fontSize: 11 } },
          chain.length > 0
            ? chain.map((r, i) => `${i === activeChainIdx ? '● ' : ''}#${i + 1} ${r.provider}/${r.model}`).join(' → ')
            : curModelText),
        h('div', { className: 'ng-muted' }, `目录：${run?.cwd || task?.cwd || '默认中转区'}${task?.worktreeBranch ? ` (${task.worktreeBranch})` : ''}`)),
      h('div', { className: 'ng-wk-exbox' },
        h('div', { className: 'ng-wk-exk' }, `下级子代理 (${subs.length})`),
        subs.length > 0
          ? subs.map((s) => h('div', { key: s.id || s.name, style: { fontSize: 11.5 } },
            h('strong', null, `${s.code || ''} ${s.name || 'subagent'}`),
            ' · ',
            h('span', { className: 'ng-muted' }, s.status || 'running')))
          : h('div', { className: 'ng-muted' }, '当前未派生下级子代理')),
      h('div', { className: 'ng-wk-exbox' },
        h('div', { className: 'ng-wk-exk' }, `本轮验收证据 (${evList.length})`),
        evList.length > 0
          ? evList.map((e) => h('div', { key: e.id, className: 'ng-mono', style: { fontSize: 11, color: 'var(--ng-ok)' } }, `✓ ${e.criterion}：${e.title}`))
          : h('div', { className: 'ng-muted' }, '尚未提交本轮验收证据'))) : null);
};

/**
 * 对话页顶部三档自适应像素伴随舞台（收起胶囊 32px / 伴随 186px / 全景 300px + 拖拽调高）。
 */
NeigeClient.PixelWorldDock = function PixelWorldDock({
  snapshot,
  persona,
  selectedKey,
  onSelectMain,
  onSelectActor,
  onOpenSettings,
  onOpenCleanup,
}) {
  const MODE_KEY = 'neige:pixelDockMode:v1';
  const HEIGHT_KEY = 'neige:pixelDockHeight:v1';
  const [dockMode, setDockModeState] = useState(() => {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(MODE_KEY) : null;
      return ['mini', 'companion', 'full'].includes(saved) ? saved : 'companion';
    } catch { return 'companion'; }
  });
  const [customHeight, setCustomHeight] = useState(() => {
    try {
      const saved = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(HEIGHT_KEY) : 0);
      return Number.isFinite(saved) && saved >= 120 && saved <= 380 ? saved : null;
    } catch { return null; }
  });
  const [dragging, setDragging] = useState(false);

  const canvasRef = useRef(null);
  const hudRef = useRef(null);
  const viewportRef = useRef(null);
  const animStateRef = useRef({
    tick: 0,
    entities: new Map(), // key -> { x, y, tx, ty, leaving, glow, lastModel, actor }
    couriers: [],
    particles: [],
    sec: { x: 284, y: 26, tx: 284, ty: 26, state: 'idle' },
    relayFlash: 0,
  });

  const derived = useMemo(() => NeigeClient.derivePixelActors(snapshot), [snapshot]);
  const latestRef = useRef({ derived, persona, selectedKey });
  latestRef.current = { derived, persona, selectedKey };

  const setDockMode = (mode) => {
    setDockModeState(mode);
    setCustomHeight(null);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MODE_KEY, mode);
        localStorage.removeItem(HEIGHT_KEY);
      }
    } catch { /* 忽略 */ }
  };

  // 将最新真实账本演员增量同步到物理位置表（新任务从底边窄门入场、换模触发快马、消失挥手退场）。
  useEffect(() => {
    const st = animStateRef.current;
    const { actors } = derived;
    const liveKeys = new Set(actors.map((a) => a.key));

    // 1. 计算汇报区与工位区动态布局坐标（75/15/10 比例，零待办汇报区自动收窄让位）。
    const reporters = actors.filter((a) => a.stageState !== 'working');
    const workers = actors.filter((a) => a.stageState === 'working');
    const hasRep = reporters.length > 0 || Boolean(snapshot?.p0Banner);
    const repStart = 34;
    const repEnd = hasRep ? 90 : 48;
    const workStart = hasRep ? 94 : 52;
    const workEnd = 190;

    const targetPos = new Map();
    reporters.forEach((a, i) => {
      const sp = Math.min(118, 430 / Math.max(1, reporters.length));
      targetPos.set(a.key, {
        tx: 260 - ((reporters.length - 1) * sp) / 2 + i * sp,
        ty: (repStart + repEnd) / 2 + 4,
      });
    });
    const cols = workers.length <= 3 ? Math.max(1, workers.length) : 3;
    const rows = workers.length <= 3 ? 1 : 2;
    const workH = workEnd - workStart;
    workers.forEach((a, i) => {
      const r = Math.floor(i / cols);
      const cIdx = i % cols;
      const rowCount = r === rows - 1 ? workers.length - r * cols : cols;
      const sp = Math.min(155, 440 / Math.max(1, rowCount));
      targetPos.set(a.key, {
        tx: 260 - ((rowCount - 1) * sp) / 2 + cIdx * sp,
        ty: rows === 1 ? workStart + workH * 0.54 : workStart + workH * (r === 0 ? 0.30 : 0.76),
      });
    });

    // 2. 更新或新生成实体；模型变化时从底边机房/驿站派出快马/电光。
    const isInitialMount = st.entities.size === 0 && st.tick < 10;
    for (const a of actors) {
      const pos = targetPos.get(a.key) || { tx: 260, ty: 128 };
      const existing = st.entities.get(a.key);
      if (!existing) {
        st.entities.set(a.key, {
          x: isInitialMount ? pos.tx : 42,
          y: isInitialMount ? pos.ty : 196,
          tx: pos.tx,
          ty: pos.ty,
          leaving: false,
          glow: 0,
          lastModel: a.modelLabel,
          actor: a,
        });
        if (!isInitialMount) {
          st.sec.state = 'greet';
          st.sec.tx = Math.max(66, pos.tx - 16);
          st.sec.ty = Math.max(46, pos.ty - 6);
        }
      } else {
        if (existing.lastModel && a.modelLabel && existing.lastModel !== a.modelLabel) {
          st.relayFlash = 90;
          st.couriers.push({ x: 250, y: 204, key: a.key, label: persona === 'emperor' ? '🐎 换驿顶上' : '⚡ 切流顶上' });
        }
        existing.tx = pos.tx;
        existing.ty = pos.ty;
        existing.leaving = false;
        existing.lastModel = a.modelLabel;
        existing.actor = a;
      }
    }

    // 3. 已结案/移除的实体走向底边窄门挥手退场并撒花。
    for (const [k, ent] of st.entities.entries()) {
      if (!liveKeys.has(k) && !ent.leaving) {
        ent.leaving = true;
        ent.tx = 42;
        ent.ty = 198;
        for (let i = 0; i < 10; i++) {
          const ang = (Math.PI * 2 * i) / 10;
          st.particles.push({ x: ent.x, y: ent.y - 8, vx: Math.cos(ang) * 1.1, vy: Math.sin(ang) * 1.1 - 0.5, life: 28, color: '#eab95c' });
        }
      }
    }
  }, [derived, snapshot?.p0Banner, persona]);

  // 仅在非收起模式运行轻量化 60fps Canvas 动画（收起时完全停绘，零 CPU 开销）。
  useEffect(() => {
    if (dockMode === 'mini') return undefined;
    let rafId = 0;
    const mv = (ent, spd) => {
      const dx = ent.tx - ent.x;
      const dy = ent.ty - ent.y;
      const d = Math.hypot(dx, dy);
      if (d <= spd) { ent.x = ent.tx; ent.y = ent.ty; return true; }
      ent.x += (dx / d) * spd;
      ent.y += (dy / d) * spd;
      return false;
    };

    const drawPerson = (c, x, y, o, isEmp, t) => {
      const px = (pxX, pxY, w, hh, col) => { c.fillStyle = col; c.fillRect(Math.round(pxX), Math.round(pxY), Math.round(w), Math.round(hh)); };
      const step = o.moving ? (Math.floor(t / 6) % 2) : 0;
      const work = o.state === 'working' ? (Math.floor(t / 10) % 2) : 0;
      const shake = o.state === 'error' ? ((Math.floor(t / 3) % 2) * 2 - 1) : 0;
      const rx = Math.round(x + shake);
      const ry = Math.round(y - step);

      if (o.selected) {
        c.strokeStyle = isEmp ? '#eab95c' : '#38bdf8';
        c.lineWidth = 1.5;
        c.strokeRect(rx - 9, ry - 18, 18, 22);
      }
      if (o.glow > 0) {
        c.fillStyle = 'rgba(86, 182, 230, 0.3)';
        c.fillRect(rx - 11, ry - 20, 22, 24);
      }
      c.fillStyle = 'rgba(0,0,0,0.35)';
      c.fillRect(rx - 5, y + 2, 10, 2.5);
      px(rx - 3.5, ry + 1, 2.5, 2.5, '#171311');
      px(rx + 1, ry + 1, 2.5, 2.5, '#171311');

      const by = ry - 7;
      px(rx - 4.5, by, 9, 8, o.color);
      px(rx - 1, by + 1.5, 2, 4.5, isEmp ? '#f2c96b' : '#e2e8f0');
      px(rx - 6.5, by + 1 + work, 2, 4.5, o.color);
      px(rx + 4.5, by + 1 - work, 2, 4.5, o.color);

      const hy = by - 8;
      px(rx - 4.5, hy, 9, 8, '#f7d6b5');
      if (o.state === 'error') {
        px(rx - 2.5, hy + 3, 2, 2, '#ef5b5b');
        px(rx + 0.8, hy + 3, 2, 2, '#ef5b5b');
      } else {
        px(rx - 2.5, hy + 3.5, 1.6, 1.6, '#1a1816');
        px(rx + 1, hy + 3.5, 1.6, 1.6, '#1a1816');
        px(rx - 3.5, hy + 5.5, 1.3, 1.3, '#f39b92');
        px(rx + 2.2, hy + 5.5, 1.3, 1.3, '#f39b92');
      }

      if (isEmp) {
        if (o.roleKey === 'boss') { px(rx - 5.5, hy - 3, 11, 3, '#e6b85c'); px(rx - 1.5, hy - 5, 3, 2.5, '#ef5b5b'); }
        else if (o.roleKey === 'sec') { px(rx - 4.5, hy - 2.5, 9, 3, '#b83227'); px(rx - 8, hy - 1, 16, 1.8, '#e6b85c'); }
        else { px(rx - 4.5, hy - 2.5, 9, 3, '#1f1b18'); px(rx - 7.5, hy - 1, 15, 1.6, '#1f1b18'); }
      } else {
        px(rx - 4.5, hy - 2, 9, 2.5, o.roleKey === 'design' ? '#c084fc' : o.roleKey === 'sec' ? '#60a5fa' : '#334155');
      }

      if (o.state === 'error') {
        const sy = (t % 14) * 0.35;
        px(rx - 2, hy - 7 - sy, 4, 3, 'rgba(239,91,91,0.9)');
      } else if (o.state === 'waiting_decision') {
        const b = Math.floor(t / 12) % 2;
        px(rx - 1, hy - 10 - b, 2.5, 5, '#fbbf24');
        px(rx - 1, hy - 4 - b, 2.5, 2, '#fbbf24');
      }

      if (o.subs > 0 && o.state === 'working') {
        for (let si = 0; si < Math.min(2, o.subs); si++) {
          const sx = rx + (si === 0 ? 13 : -13);
          const sy = y - (Math.floor(t / 11 + si) % 2);
          px(sx - 2.5, sy - 4, 5, 4.5, '#56b6e6');
          px(sx - 2.5, sy - 8, 5, 4, '#f7d6b5');
          px(sx - 1.5, sy - 6.5, 1, 1, '#111');
          px(sx + 0.5, sy - 6.5, 1, 1, '#111');
        }
      }
    };

    const frame = () => {
      const canvas = canvasRef.current;
      if (canvas && !document.hidden) {
        const c = canvas.getContext('2d');
        if (c) {
          c.imageSmoothingEnabled = false;
          const st = animStateRef.current;
          st.tick += 1;
          if (st.relayFlash > 0) st.relayFlash -= 1;

          const { derived: curDerived, persona: curPersona, selectedKey: curSel } = latestRef.current;
          const isEmp = curPersona === 'emperor';
          const px = (x, y, w, hh, col) => { c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(hh)); };

          // 物理推进：秘书迎新 / 快马顶上 / 退场销毁 / 粒子
          if (st.sec.state === 'greet') {
            if (mv(st.sec, 2.2)) { st.sec.state = 'return'; st.sec.tx = 284; st.sec.ty = 26; }
          } else if (st.sec.state === 'return') {
            if (mv(st.sec, 2.0)) st.sec.state = 'idle';
          }
          for (let i = st.couriers.length - 1; i >= 0; i--) {
            const cr = st.couriers[i];
            const ent = st.entities.get(cr.key);
            if (!ent) { st.couriers.splice(i, 1); continue; }
            const dx = ent.x - cr.x;
            const dy = ent.y - cr.y;
            const d = Math.hypot(dx, dy);
            if (d <= 3.5) { ent.glow = 70; st.couriers.splice(i, 1); }
            else { cr.x += (dx / d) * 3.4; cr.y += (dy / d) * 3.4; }
          }
          for (const [k, ent] of st.entities.entries()) {
            if (ent.glow > 0) ent.glow -= 1;
            const arrived = mv(ent, ent.leaving ? 2.0 : 1.6);
            if (ent.leaving && arrived) st.entities.delete(k);
          }
          for (let i = st.particles.length - 1; i >= 0; i--) {
            const p = st.particles[i];
            p.x += p.vx; p.y += p.vy; p.vy += 0.04; p.life -= 1;
            if (p.life <= 0) st.particles.splice(i, 1);
          }

          // 计算动态区域
          const liveList = [...st.entities.values()];
          const reps = liveList.filter((e) => !e.leaving && e.actor.stageState !== 'working');
          const hasRep = reps.length > 0;
          const topEnd = 34;
          const repStart = 34;
          const repEnd = hasRep ? 90 : 48;
          const workStart = hasRep ? 94 : 52;
          const bottomStart = 194;

          // 绘制背景与 75/15/10 空间
          px(0, 0, 520, 220, isEmp ? '#251e18' : '#111824');
          for (let y = topEnd; y < bottomStart; y += 16) {
            for (let x = 0; x < 520; x += 20) {
              px(x + ((y / 16) % 2) * 10, y, 19, 15, isEmp ? '#2b231c' : '#151e2d');
            }
          }
          // 1. 顶部 15% 中枢窄带
          px(0, 0, 520, topEnd, isEmp ? '#4f1b17' : '#0f1726');
          px(0, topEnd - 2, 520, 2, isEmp ? '#d9a441' : '#38bdf8');
          if (isEmp) {
            for (let x = 6; x < 514; x += 14) px(x, 0, 10, 4, '#e6b85c');
            px(208, 11, 64, 16, '#6e281d');
            px(210, 12, 60, 3, '#e6b85c');
          } else {
            px(206, 11, 68, 16, '#1e293b');
            px(228, 14, 22, 6, '#38bdf8');
          }
          // 2. 动态汇报区
          if (hasRep) {
            px(10, repStart + 2, 500, repEnd - repStart - 4, isEmp ? 'rgba(184,53,42,0.22)' : 'rgba(59,130,246,0.14)');
            c.strokeStyle = isEmp ? 'rgba(234,185,92,0.42)' : 'rgba(56,189,248,0.42)';
            c.lineWidth = 1;
            c.strokeRect(10.5, repStart + 2.5, 499, repEnd - repStart - 5);
          } else {
            px(10, repStart + 3, 500, repEnd - repStart - 6, 'rgba(255,255,255,0.025)');
          }
          // 3. 主工位区桌子
          const deskWorkers = liveList.filter((e) => !e.leaving && e.actor.stageState === 'working');
          if (deskWorkers.length === 0) {
            [130, 260, 390].forEach((dx) => {
              c.strokeStyle = 'rgba(255,255,255,0.08)';
              c.strokeRect(dx - 24.5, workStart + 32.5, 49, 18);
            });
          } else {
            deskWorkers.forEach((ent) => {
              const dx = ent.tx;
              const dy = ent.ty - 11;
              px(dx - 24, dy - 7, 48, 16, isEmp ? '#5a3621' : '#263244');
              px(dx - 22, dy - 5, 44, 12, isEmp ? '#78482d' : '#334155');
              if (!isEmp) {
                px(dx - 9, dy - 4, 18, 8, '#0f172a');
                px(dx - 8, dy - 3, 16, 6, ent.actor.role.color);
                px(dx - 6, dy - 1 + (Math.floor(st.tick / 9) % 2), 9, 1.5, '#fff');
              } else {
                px(dx - 11, dy - 3, 13, 7, '#f5e8cc');
                px(dx + 6, dy - 2, 5, 5, ent.actor.role.color);
              }
            });
          }
          // 4. 底边 10% 低频设施带
          px(0, bottomStart, 520, 26, isEmp ? '#1b1511' : '#0c121c');
          px(0, bottomStart, 520, 1, isEmp ? 'rgba(234,185,92,0.22)' : 'rgba(56,189,248,0.2)');
          const doorActive = liveList.some((e) => e.leaving || Math.hypot(e.tx - e.x, e.ty - e.y) > 8);
          px(28, bottomStart + 2, 26, 22, doorActive ? '#1e3a2f' : '#221c18');
          px(30, bottomStart + 4, 22, 18, doorActive ? '#47b881' : '#3a3029');
          if (st.relayFlash > 0) px(175, bottomStart + 2, 165, 22, 'rgba(86,182,230,0.22)');

          // 5. 人物绘制
          drawPerson(c, 236, 26, { roleKey: 'boss', color: isEmp ? '#d9a441' : '#475569', moving: false, state: 'idle' }, isEmp, st.tick);
          drawPerson(c, st.sec.x, st.sec.y, {
            roleKey: 'sec', color: isEmp ? '#b83227' : '#2563eb',
            moving: st.sec.state !== 'idle', state: 'idle', selected: !curSel,
          }, isEmp, st.tick);

          liveList.sort((a, b) => a.y - b.y).forEach((ent) => {
            const moving = Math.hypot(ent.tx - ent.x, ent.ty - ent.y) > 1.2;
            drawPerson(c, ent.x, ent.y, {
              roleKey: ent.actor.role.key,
              color: ent.actor.role.color,
              moving,
              state: ent.leaving ? 'idle' : ent.actor.stageState,
              selected: curSel === ent.actor.key,
              subs: ent.actor.subCount,
              glow: ent.glow,
            }, isEmp, st.tick);
          });

          st.couriers.forEach((cr) => {
            px(cr.x - 5, cr.y - 4, 10, 6, isEmp ? '#c97a3d' : '#38bdf8');
            px(cr.x - 2, cr.y - 8, 5, 4, '#ffe082');
          });
          st.particles.forEach((p) => {
            c.globalAlpha = Math.max(0, p.life / 30);
            px(p.x, p.y, 2.5, 2.5, p.color);
          });
          c.globalAlpha = 1;

          // 同步 DOM 名牌和气泡坐标（仅移动已有 DOM 节点，轻量不重建）
          const hud = hudRef.current;
          if (hud) {
            const secEl = hud.querySelector('[data-pw="sec"]');
            if (secEl) {
              secEl.style.left = `${(st.sec.x / 520) * 100}%`;
              secEl.style.top = `${((st.sec.y + 3) / 220) * 100}%`;
            }
            for (const a of curDerived.actors) {
              const ent = st.entities.get(a.key);
              if (!ent) continue;
              const node = hud.querySelector(`[data-pw-actor="${CSS.escape(a.key)}"]`);
              if (node) {
                node.style.left = `${(ent.x / 520) * 100}%`;
                node.style.top = `${((ent.y + 3) / 220) * 100}%`;
              }
              const bub = hud.querySelector(`[data-pw-bub="${CSS.escape(a.key)}"]`);
              if (bub) {
                bub.style.left = `${(ent.x / 520) * 100}%`;
                bub.style.top = `${((ent.y - 21) / 220) * 100}%`;
              }
            }
          }
        }
      }
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [dockMode]);

  // 拖拽分隔条自由调高并持久化
  const startResize = (e) => {
    const vp = viewportRef.current;
    if (!vp) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = vp.getBoundingClientRect().height;
    setDragging(true);
    let lastH = startH;
    const onMove = (ev) => {
      lastH = Math.round(Math.max(120, Math.min(380, startH + (ev.clientY - startY))));
      setCustomHeight(lastH);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(HEIGHT_KEY, String(lastH)); } catch { /* 忽略 */ }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleCanvasClick = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * 520;
    const my = ((e.clientY - rect.top) / rect.height) * 220;
    const st = animStateRef.current;
    if (Math.hypot(st.sec.x - mx, st.sec.y - my) < 22) {
      onSelectMain?.();
      return;
    }
    let best = null;
    let bestD = 26;
    for (const a of derived.actors) {
      const ent = st.entities.get(a.key);
      if (!ent || ent.leaving) continue;
      const d = Math.hypot(ent.x - mx, (ent.y - 6) - my);
      if (d < bestD) { bestD = d; best = a; }
    }
    if (best) onSelectActor?.(best);
  };

  const L = NeigeClient.copy(persona);
  const isEmp = persona === 'emperor';
  const { actors, laterCount, externalCount, maxConcurrent } = derived;
  const reporters = actors.filter((a) => a.stageState !== 'working');
  const workingCount = actors.filter((a) => a.stageState === 'working').length;
  const hasRep = reporters.length > 0 || Boolean(snapshot?.p0Banner);
  const workStartPct = ((hasRep ? 94 : 52) / 220) * 100;
  const selActor = actors.find((a) => a.key === selectedKey) || actors[0] || null;
  const selChain = selActor?.fallbackChain || [];

  return h('div', { className: `ng-pw-dock mode-${dockMode}${dragging ? ' dragging' : ''}` },
    h('div', { className: 'ng-pw-bar' },
      h('div', { className: 'ng-pw-roster' },
        h('button', {
          type: 'button',
          className: `ng-pw-mpill${!selectedKey ? ' active' : ''}`,
          onClick: onSelectMain,
        },
          h('span', { className: 'ng-pw-mdot' }),
          `${L.secretary}主会话`),
        actors.map((a) => {
          const dotCls = a.stageState === 'error' ? ' err' : a.stageState !== 'working' ? ' warn' : '';
          const roleName = isEmp ? a.role.emp : a.role.mod;
          return h('button', {
            key: a.key,
            type: 'button',
            className: `ng-pw-mpill${selectedKey === a.key ? ' active' : ''}`,
            title: `${roleName} · ${a.title}`,
            onClick: () => onSelectActor?.(a),
          },
            h('span', { className: `ng-pw-mdot${dotCls}` }),
            `${roleName}·${a.title.slice(0, 7)}`);
        })),
      h('div', { className: 'ng-pw-bar-right' },
        h('div', { className: 'ng-pw-seg', role: 'group', 'aria-label': '像素世界显示模式' },
          [['mini', '收起'], ['companion', '伴随'], ['full', '全景']].map(([m, lbl]) =>
            h('button', {
              key: m,
              type: 'button',
              className: dockMode === m ? 'active' : '',
              onClick: () => setDockMode(m),
            }, lbl)))),
    ),

    dockMode !== 'mini' ? h('div', {
      ref: viewportRef,
      className: 'ng-pw-viewport',
      style: customHeight ? { height: customHeight } : undefined,
    },
      h('canvas', {
        ref: canvasRef,
        className: 'ng-pw-canvas',
        width: 520,
        height: 220,
        onClick: handleCanvasClick,
      }),
      h('div', { ref: hudRef, className: 'ng-pw-hud' },
        h('div', { className: 'ng-pw-plaque', style: { left: `${(110 / 520) * 100}%`, top: `${(17 / 220) * 100}%` } }, isEmp ? '御 书 房' : '总 经 办'),
        h('div', {
          className: `ng-pw-zone${hasRep ? ' alert' : ''}`,
          style: { left: 10, top: `${(36 / 220) * 100}%` },
        }, `${isEmp ? '殿前奏报区' : '汇报台'}${reporters.length > 0 ? ` (${reporters.length}人)` : ' · 空闲让位'}`),
        h('div', {
          className: 'ng-pw-zone',
          style: { left: 10, top: `${workStartPct}%` },
        }, `${isEmp ? '六部办差堂' : '并发工位'} (${workingCount}/${maxConcurrent})`),

        h('div', { className: 'ng-pw-actor', style: { left: `${(236 / 520) * 100}%`, top: `${(29 / 220) * 100}%`, pointerEvents: 'none' } },
          h('div', { className: 'ng-pw-name' }, isEmp ? '陛下' : '老板')),
        h('div', {
          'data-pw': 'sec',
          className: `ng-pw-actor${!selectedKey ? ' selected' : ''}`,
          style: { left: `${(284 / 520) * 100}%`, top: `${(29 / 220) * 100}%` },
          onClick: onSelectMain,
        }, h('div', { className: 'ng-pw-name' }, L.secretary)),

        actors.map((a) => {
          const roleName = isEmp ? a.role.emp : a.role.mod;
          const badge = a.stageState === 'error' ? ' 💥' : a.stageState === 'waiting_decision' ? ' ❗' : a.stageState === 'review' ? ' ✅' : '';
          const bubTone = a.stageState === 'error' ? ' err' : a.stageState === 'waiting_decision' ? ' warn' : '';
          return h(React.Fragment, { key: a.key },
            h('div', {
              'data-pw-actor': a.key,
              className: `ng-pw-actor${selectedKey === a.key ? ' selected' : ''}`,
              title: `${roleName} · ${a.title}（点击原地打开原生会话）`,
              style: { left: '50%', top: '58%' },
              onClick: () => onSelectActor?.(a),
            },
              h('div', { className: 'ng-pw-role', style: { background: a.role.color } }, `${roleName}${badge}`),
              h('div', { className: 'ng-pw-name' }, a.shortTitle)),
            a.stepNote ? h('div', {
              'data-pw-bub': a.key,
              className: `ng-pw-bub${bubTone}`,
              style: { left: '50%', top: '46%' },
            }, a.stepNote) : null);
        }),

        h('div', { className: 'ng-pw-bottom' },
          h('div', { className: 'ng-pw-fac-group' },
            h('span', { className: 'ng-pw-fac', title: '派新活进门入座，结案挥手出门退场' }, `🚪 ${isEmp ? '宫门' : '电梯门'}`),
            h('button', {
              type: 'button',
              className: 'ng-pw-fac',
              title: '点击管理模型策略与多中转顺位链',
              onClick: onOpenSettings,
            },
              `⚡ ${isEmp ? '驿站' : '机房'}`,
              selChain.length > 0
                ? selChain.slice(0, 3).map((r, i) => h('span', { key: `${r.provider}/${i}`, className: `ng-pw-rdot${i === 0 ? ' on' : ''}` }, `#${i + 1}`))
                : h('span', { className: 'ng-pw-rdot' }, '策略'))),
          h('div', { className: 'ng-pw-fac-group' },
            h('span', { className: `ng-pw-fac${laterCount > 0 ? ' lit' : ''}` }, `⏳ ${L.laterTitle} ${laterCount}`),
            h('span', { className: `ng-pw-fac${externalCount > 0 ? ' lit' : ''}` }, `📬 外联 ${externalCount}`),
            h('button', { type: 'button', className: 'ng-pw-fac', onClick: onOpenCleanup }, `🗄️ ${L.cleanupTitle}`))))) : null,

    dockMode !== 'mini' ? h('div', {
      className: 'ng-pw-resizer',
      title: '上下拖动自由调节像素舞台高度',
      onMouseDown: startResize,
    }) : null);
};
