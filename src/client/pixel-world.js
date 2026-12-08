/**
 * 像素殿 / 像素厅 React 壳与交互控制组件：
 * - WorkerInlineStrip：像素殿浮窗内选中 Worker 后的 36px 极薄内阁状态条与详情折叠区
 * - PixelWorldStage：单点镜头适配（消除切停靠方向/首帧缩放闪跳）、拖拽缩放与实体同步、
 *   名牌渲染（紧凑档优先展示任务标题，清晰可辨），物理与画布绘制交由 pixel-renderer.js，
 *   布局与稳定席位分配交由 pixel-layout.js。
 */

/**
 * 选中 Worker 或其下级子代理后在浮窗顶部展示的内阁状态条与可折叠详情区。
 * @param {object} props 组件属性：snapshot/actor/subagent/persona/ctx/onBackToSecretary/onBackToWorker/onSelectSubagent。
 * @returns {React.ReactElement|null}
 */
NeigeClient.WorkerInlineStrip = function WorkerInlineStrip({
  snapshot,
  actor,
  subagent = null,
  persona,
  ctx,
  onBackToSecretary,
  onBackToWorker,
  onSelectSubagent,
}) {
  const [extrasOpen, setExtrasOpen] = useState(false);
  const L = NeigeClient.copy(persona);
  const H = NeigeClient.helpers;
  if (!actor) return null;

  // 1. 区分当前正在查看的是父 Worker 还是某个下级子代理，计算展示元数据与全屏会话目标。
  const { task, run, role } = actor;
  const roleName = persona === 'emperor' ? role.emp : role.mod;
  const chain = actor.fallbackChain || [];
  const curModelText = run?.observed || run?.bound || (typeof run?.requested === 'string' ? run.requested : '') || '默认路由';
  const curKey = run?.boundModel?.provider && run?.boundModel?.model
    ? `${run.boundModel.provider}/${run.boundModel.model}`
    : (run?.requestedModel?.provider && run?.requestedModel?.model ? `${run.requestedModel.provider}/${run.requestedModel.model}` : '');
  const activeChainIdx = chain.findIndex((r) => `${r.provider}/${r.model}` === curKey);
  const subs = Array.isArray(actor.allSubs) && actor.allSubs.length > 0
    ? actor.allSubs
    : (Array.isArray(actor.subs) && actor.subs.length > 0
      ? actor.subs
      : (Array.isArray(run?.subagents) ? run.subagents : []));
  const evList = (snapshot?.evidence || []).filter((e) => e.taskId === task?.id && (!run?.id || e.runId === run.id));
  const extrasCount = subs.length + evList.length;
  const fmtSubStatus = NeigeClient.formatSubagentStatus || ((s) => s || '运行中');
  const fullTarget = subagent
    ? (NeigeClient.buildSubagentSessionTarget ? NeigeClient.buildSubagentSessionTarget(subagent, run) : null)
    : (run?.sessionId && !run?.simulated ? run.sessionId : null);
  const subTaskText = subagent
    ? (subagent.taskText || subagent.label || subagent.prompt || '').replace(/\s+/g, ' ').trim()
    : '';

  return h(React.Fragment, null,
    h('div', { className: 'ng-wk-strip' },
      h('div', { className: 'ng-wk-strip-left' },
        subagent
          ? h(React.Fragment, null,
            h('button', {
              type: 'button',
              className: 'ng-btn primary sm',
              onClick: onBackToWorker,
              title: `返回上级 ${roleName} 对话（快捷键 Esc）`,
            }, '← 上级 (Esc)'),
            h('button', {
              type: 'button',
              className: 'ng-btn ghost sm',
              onClick: onBackToSecretary,
              title: `直接返回${L.secretary}主会话`,
            }, L.secretary),
            h('span', { className: 'ng-pw-role-chip is-sub' }, '子代理'),
            h('strong', { className: 'ng-truncate', style: { fontSize: 12.5, maxWidth: 110 }, title: subagent.name || '' }, subagent.name || 'subagent'),
            h('span', { className: 'ng-metric-pill' }, fmtSubStatus(subagent.status)),
            subTaskText
              ? h('span', { className: 'ng-muted ng-truncate', style: { maxWidth: 190, fontSize: 11.5 }, title: subTaskText }, subTaskText)
              : null)
          : h(React.Fragment, null,
            h('button', {
              type: 'button',
              className: 'ng-btn primary sm',
              onClick: onBackToSecretary,
              title: `返回${L.secretary}主会话（快捷键 Esc）`,
            }, `← 返回${L.secretary} (Esc)`),
            h('span', { className: 'ng-pw-role-chip', style: { background: role.color } }, roleName),
            h('strong', { className: 'ng-truncate', style: { fontSize: 12.5, maxWidth: 200 }, title: task?.title || '' }, task?.title || ''),
            chain.length > 0
              ? h('span', { className: 'ng-pw-relay-inline', title: chain.map((r, i) => `#${i + 1} ${r.provider}/${r.model}`).join(' → ') },
                '⚡',
                chain.map((r, i) => {
                  const isDown = activeChainIdx >= 0 && i < activeChainIdx;
                  const isOn = i === activeChainIdx || (activeChainIdx < 0 && i === 0);
                  return h('span', { key: `${r.provider}/${r.model}/${i}`, className: `ng-pw-rdot${isDown ? ' down' : isOn ? ' on' : ''}` }, `#${i + 1} ${r.provider}`);
                }))
              : h('span', { className: 'ng-metric-pill ng-mono' }, curModelText))),
      h('div', { className: 'ng-wk-strip-right' },
        h('button', {
          type: 'button',
          className: 'ng-btn sm',
          onClick: () => setExtrasOpen((v) => !v),
        }, `详情${extrasCount > 0 ? ` (${extrasCount})` : ''} ${extrasOpen ? '▴' : '▾'}`),
        fullTarget
          ? h('button', {
            type: 'button',
            className: 'ng-btn ghost sm',
            onClick: () => H.openNativeSession(ctx, fullTarget),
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
          ? subs.map((s) => {
            const sTask = (s.taskText || s.label || s.prompt || '').replace(/\s+/g, ' ').trim();
            const isCurSub = Boolean(subagent && subagent.id === s.id);
            return h('button', {
              key: s.id || s.name,
              type: 'button',
              className: `ng-wk-subbtn${isCurSub ? ' active' : ''}`,
              title: sTask ? `${s.name}：${sTask}` : (s.name || 'subagent'),
              onClick: () => onSelectSubagent?.(s),
            },
              h('div', { className: 'ng-wk-subbtn-row' },
                h('strong', { className: 'ng-truncate' }, s.name || 'subagent'),
                h('span', { className: 'ng-muted', style: { flex: 'none' } }, fmtSubStatus(s.status))),
              sTask ? h('div', { className: 'ng-wk-subbtn-task ng-truncate' }, sTask) : null);
          })
          : h('div', { className: 'ng-muted' }, '当前未派生下级子代理')),
      h('div', { className: 'ng-wk-exbox' },
        h('div', { className: 'ng-wk-exk' }, `本轮验收证据 (${evList.length})`),
        evList.length > 0
          ? evList.map((e) => h('div', { key: e.id, className: 'ng-mono', style: { fontSize: 11, color: 'var(--ng-ok)' } }, `✓ ${e.criterion}：${e.title}`))
          : h('div', { className: 'ng-muted' }, '尚未提交本轮验收证据'))) : null);
};

/**
 * 君臣/老板主视角·满屏 3/4 俯视真多帧像素大平层组件。
 * @param {object} props 组件属性：snapshot/persona/prefs/onChangePrefs/selectedKey/onSelectMain/onSelectActor/onOpenSettings/onOpenCleanup。
 * @returns {React.ReactElement}
 */
NeigeClient.PixelWorldStage = function PixelWorldStage({
  snapshot,
  persona,
  secretaryBusy = false,
  prefs,
  onChangePrefs,
  selectedKey,
  selectedSubKey = null,
  onSelectMain,
  onSelectActor,
  onSelectSubagent,
  onOpenSettings,
  onOpenCleanup,
}) {
  const [styleOpen, setStyleOpen] = useState(false);
  const [skinOpen, setSkinOpen] = useState(false);
  const [hoveredTip, setHoveredTip] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const [zoomPct, setZoomPct] = useState(100);
  const canvasRef = useRef(null);
  const hudRef = useRef(null);
  const toastTimerRef = useRef(null);
  const showLocalToast = (msg) => {
    setToastMsg(msg);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(''), 2000);
  };

  // 1. 加载主角色表（4×8）+ 扩展工种变体表（4×4）+ 秘书专属全动作表（4×3，支持换装）+ 猫专属全动作表（4×3）+ 家具/瓦片。
  //    遵循「单角色单表原则」：秘书全部 12 帧与猫全部 12 帧各自同表一次绘制，杜绝动作切换时跨表变脸。
  const assetVer = NeigeClient.PIXEL_ASSET_VER || 'v10';
  const basePrefix = persona === 'emperor' ? 'emperor' : 'modern';
  const activeSkin = NeigeClient.resolveSecretarySkin
    ? NeigeClient.resolveSecretarySkin(prefs?.secretarySkin, persona)
    : { id: 'default', label: persona === 'emperor' ? '默认首辅' : '默认秘书', file: `${basePrefix}-secretary-full.png` };
  const charSheet = NeigeClient.spriteSheetLoader.get(`/api/neige/assets/pixel/${basePrefix}-chars-anim.png?v=${assetVer}`);
  const extraCharSheet = NeigeClient.spriteSheetLoader.get(`/api/neige/assets/pixel/${basePrefix}-chars-extra.png?v=${assetVer}`);
  const secFullSheet = NeigeClient.spriteSheetLoader.get(`/api/neige/assets/pixel/${activeSkin.file}?v=${assetVer}`);
  const catFullSheet = NeigeClient.spriteSheetLoader.get(`/api/neige/assets/pixel/${basePrefix}-cat-full.png?v=${assetVer}`);
  const propSheet = NeigeClient.spriteSheetLoader.get(`/api/neige/assets/pixel/${basePrefix}-props.png?v=${assetVer}`);
  const tileSheet = NeigeClient.spriteSheetLoader.get(`/api/neige/assets/pixel/${basePrefix}-tiles.jpg?v=${assetVer}`);
  const attention = snapshot?.secretary?.attention || null;

  const derived = useMemo(() => NeigeClient.derivePixelActors(snapshot), [snapshot]);

  // 2. 自由区尺寸（画布扣除对话浮窗后的真实可用宽高）与稳定席位联合计算大殿布局：
  //    把 computeRequiredPods + buildAudienceFloorplan + allocateSeats 放在同一次计算里，
  //    确保去红毯奏报的任务仍保留固定工位，彻底消灭动态缩表叠罗汉。
  const [freeArea, setFreeArea] = useState({ w: 900, h: 800 });
  const seatStateRef = useRef({ seatMap: new Map(), homePod: new Map() });
  const layoutState = useMemo(() => {
    const requiredPods = NeigeClient.computeRequiredPods(derived.actors, seatStateRef.current.homePod);
    const floorPlan = NeigeClient.buildAudienceFloorplan(requiredPods, derived.maxConcurrent, freeArea.w, freeArea.h);
    const alloc = NeigeClient.allocateSeats(
      derived.actors,
      floorPlan.pods.length,
      floorPlan.reportSpots.length,
      seatStateRef.current.seatMap,
      seatStateRef.current.homePod,
    );
    seatStateRef.current = { seatMap: alloc.seatMap, homePod: alloc.homePod };
    return { floor: floorPlan, alloc };
  }, [derived.actors, derived.maxConcurrent, freeArea.w, freeArea.h]);
  const { floor, alloc } = layoutState;

  const simRef = useRef({
    lastTime: 0,
    elapsed: 0,
    trauma: 0,
    cam: { x: 0, y: 0, zoom: 1, tx: 0, ty: 0, tzoom: 1, initialized: false, userControlled: false },
    drag: { active: false, moved: false, startX: 0, startY: 0, camStartX: 0, camStartY: 0 },
    entities: new Map(),
    sec: { x: 0, y: 0, waypoints: [], walkDist: 0, faceLeft: false, sx: 0, sy: 0, init: false, mode: 'idle', modeTimer: 0, idleTimer: 10, hop: 0, hopCooldown: 0, chatter: '', targetKey: null },
    cat: { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, walkDist: 0, state: 'idle', stateTimer: 3.0, sleeping: false, hop: 0, faceLeft: false, sx: 0, sy: 0, init: false },
    beams: [],
    particles: [],
    ambientTimer: 0,
    hoveredPropId: null,
    propRects: [],
    subRects: new Map(),
    podAnims: new Map(),
    subAnims: new Map(),
    seenPodCount: -1,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
    insetsDirty: true,
    fitDirty: true,
    hudMeasureDirty: true,
    viewW: 960,
    viewH: 640,
  });

  const latestRef = useRef({ derived, floor, persona, selectedKey, selectedSubKey, prefs, attention, secretaryBusy, charSheet, extraCharSheet, secFullSheet, catFullSheet, propSheet, tileSheet });
  latestRef.current = { derived, floor, persona, selectedKey, selectedSubKey, prefs, attention, secretaryBusy, charSheet, extraCharSheet, secFullSheet, catFullSheet, propSheet, tileSheet };

  // 3. 镜头与浮窗测量纯函数（单点在 rAF 中先测 insets 再算 fit，避免旧 insets 触发闪跳）。
  const computeFitCamera = (f, vw, vh, ins) => {
    const padX = 12;
    const top = 0;
    const bot = (ins?.bottom ?? 0) + 6;
    const availW = Math.max(360, vw - (ins?.left ?? 0) - (ins?.right ?? 0) - padX * 2);
    const availH = Math.max(240, vh - top - bot);
    const hallH = Math.max(1, f.southY - f.wallTopY);
    const fitZoom = Math.max(0.38, Math.min(1.65, Math.min(availW / f.worldW, availH / hallH)));
    const centerScreenX = (ins?.left ?? 0) + padX + availW * 0.5;
    const bottomScreenY = vh - bot;
    return {
      zoom: fitZoom,
      x: f.worldW * 0.5 - (centerScreenX - vw * 0.5) / fitZoom,
      y: f.southY - (bottomScreenY - vh * 0.5) / fitZoom,
    };
  };

  const measureInsets = () => {
    const canvas = canvasRef.current;
    const base = { top: 0, right: 0, bottom: 0, left: 0 };
    if (!canvas) return base;
    const host = canvas.closest?.('.ng-stage') || canvas.parentElement;
    const float = host?.querySelector?.('.ng-px-chat-float');
    if (!float) return base;
    const cr = canvas.getBoundingClientRect();
    const fr = float.getBoundingClientRect();
    if (fr.width < 8 || fr.height < 8) return base;
    const overlapX = Math.min(fr.right, cr.right) - Math.max(fr.left, cr.left);
    const overlapY = Math.min(fr.bottom, cr.bottom) - Math.max(fr.top, cr.top);
    if (overlapX <= 0 || overlapY <= 0) return base;
    const isBottom = float.classList.contains('dock-bottom');
    const isSide = float.classList.contains('dock-side');
    if (isBottom) return { ...base, bottom: Math.max(0, cr.bottom - fr.top) + 10 };
    if (isSide) {
      const safeRight = Math.min(Math.max(0, cr.right - fr.left), Math.round(cr.width * 0.45));
      const safeLeft = Math.min(Math.max(0, fr.right - cr.left), Math.round(cr.width * 0.45));
      if (fr.left - cr.left >= cr.right - fr.right) return { ...base, right: safeRight + 10 };
      return { ...base, left: safeLeft + 10 };
    }
    if (fr.width / Math.max(1, cr.width) > 0.55 && fr.height / Math.max(1, cr.height) < 0.62) {
      return { ...base, bottom: Math.max(0, cr.bottom - fr.top) + 10 };
    }
    return { ...base, right: Math.min(Math.max(0, cr.right - fr.left), Math.round(cr.width * 0.45)) + 10 };
  };

  const computeFreeArea = (vw, vh, ins) => {
    const w = Math.max(360, vw - (ins?.left ?? 0) - (ins?.right ?? 0) - 24);
    const h = Math.max(240, vh - (ins?.bottom ?? 0) - 6);
    return { w: Math.round(w / 24) * 24, h: Math.round(h / 24) * 24 };
  };

  const clampCameraTarget = (st, f) => {
    const z = st.cam.tzoom;
    const ins = st.insets || { top: 0, right: 0, bottom: 0, left: 0 };
    const padX = Math.max(90, (st.viewW * 0.25) / z);
    const minX = -padX + st.viewW * 0.5 / z;
    const maxX = f.worldW + padX - st.viewW * 0.5 / z;
    const availW = Math.max(360, st.viewW - (ins.left || 0) - (ins.right || 0) - 24);
    const centerScreenX = (ins.left || 0) + 12 + availW * 0.5;
    const defaultCenterX = f.worldW * 0.5 - (centerScreenX - st.viewW * 0.5) / z;
    st.cam.tx = minX <= maxX ? Math.max(minX, Math.min(maxX, st.cam.tx)) : defaultCenterX;

    // 南侧硬贴底锚定（用户居下御览：缩小或拖拽时，御案底沿永不上漂、下面永不延展空地板，多余视野全部向上延展）。
    const bot = (ins.bottom || 0) + 6;
    const bottomScreenY = st.viewH - bot;
    const southAnchorCamY = f.southY - (bottomScreenY - st.viewH * 0.5) / z;
    const northAnchorCamY = f.wallTopY + (st.viewH * 0.5) / z;
    if (northAnchorCamY <= southAnchorCamY) {
      st.cam.ty = Math.max(northAnchorCamY, Math.min(southAnchorCamY, st.cam.ty));
    } else {
      st.cam.ty = southAnchorCamY;
    }
  };

  const syncZoomPct = (z) => {
    const pct = Math.round(z * 100);
    if (simRef.current.lastZoomPct !== pct) {
      simRef.current.lastZoomPct = pct;
      setZoomPct(pct);
    }
  };

  const resetCamera = () => {
    const st = simRef.current;
    st.cam.userControlled = false;
    st.insetsDirty = true;
    st.fitDirty = true;
    const ins = measureInsets();
    st.insets = ins;
    const fa = computeFreeArea(st.viewW, st.viewH, ins);
    if (fa.w !== st.freeW || fa.h !== st.freeH) {
      st.freeW = fa.w;
      st.freeH = fa.h;
      setFreeArea(fa);
    }
    const fit = computeFitCamera(latestRef.current.floor, st.viewW, st.viewH, ins);
    st.cam.tx = fit.x;
    st.cam.ty = fit.y;
    st.cam.tzoom = fit.zoom;
    st.lastFitW = st.viewW;
    st.lastFitH = st.viewH;
    syncZoomPct(fit.zoom);
  };

  const focusActorOnCamera = (key) => {
    const st = simRef.current;
    const ent = key ? st.entities.get(key) : st.sec;
    if (!ent) return;
    const targetZoom = Math.max(st.cam.tzoom, 1.0);
    const ins = st.insets || { top: 0, right: 0, bottom: 0, left: 0 };
    const availW = Math.max(320, st.viewW - ins.left - ins.right);
    const availH = Math.max(220, st.viewH - 48 - ins.bottom);
    const centerScreenX = ins.left + availW * 0.5;
    const centerScreenY = 48 + availH * 0.5;
    st.cam.tx = ent.x - (centerScreenX - st.viewW * 0.5) / targetZoom;
    st.cam.ty = ent.y - (centerScreenY - st.viewH * 0.5) / targetZoom;
    st.cam.tzoom = targetZoom;
    st.cam.userControlled = true;
    clampCameraTarget(st, latestRef.current.floor);
    syncZoomPct(targetZoom);
  };

  // 布局、浮窗方向或框体变化时仅打脏标记，交由下一帧 rAF 先量真实 insets 再统一算镜头（杜绝旧 insets 导致的缩放闪跳）。
  useEffect(() => {
    const st = simRef.current;
    st.insetsDirty = true;
    st.fitDirty = true;
  }, [prefs?.dock, prefs?.frame, floor.worldW, floor.wallTopY, floor.southY]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return undefined;
    const host = canvas.closest?.('.ng-stage') || canvas.parentElement;
    const float = host?.querySelector?.('.ng-px-chat-float') || null;
    const mark = () => {
      simRef.current.insetsDirty = true;
      simRef.current.fitDirty = true;
    };
    const ro = new ResizeObserver(mark);
    ro.observe(canvas);
    if (float) ro.observe(float);
    window.addEventListener('resize', mark);
    return () => { ro.disconnect(); window.removeEventListener('resize', mark); };
  }, [prefs?.dock]);

  // 4. 同步账本演员到上方工位 Pod 与下方御前汇报毯。
  useEffect(() => {
    const st = simRef.current;
    const { actors } = derived;
    const liveKeys = new Set(actors.map((a) => a.key));
    const isInitial = st.entities.size === 0 && st.elapsed < 0.4;
    // 首屏自由区初测落定或窗口缩放导致列数/大殿宽度变更时，直接将已就座人物贴合新工位坐标，避免全员横穿大厅重走。
    const layoutReshaped = (st.lastColsPerRow !== undefined && (st.lastColsPerRow !== floor.colsPerRow || st.lastWorldW !== floor.worldW))
      || st.elapsed < 0.6;
    st.lastColsPerRow = floor.colsPerRow;
    st.lastWorldW = floor.worldW;
    st.hudMeasureDirty = true;

    if (!st.sec.init) {
      st.sec.x = floor.secHome.x;
      st.sec.y = floor.secHome.y;
      st.sec.init = true;
    } else if (layoutReshaped) {
      st.sec.x = floor.secHome.x;
      st.sec.y = floor.secHome.y;
      st.sec.waypoints = [];
    }
    if (!st.cat.init || layoutReshaped) {
      st.cat.x = floor.catHome.x;
      st.cat.y = floor.catHome.y;
      st.cat.tx = floor.catHome.x;
      st.cat.ty = floor.catHome.y;
      st.cat.init = true;
    }

    const buildCorridorWaypoints = (fx, fy, tx, ty, aisleY) => {
      if (Math.hypot(tx - fx, ty - fy) < 16) return [[tx, ty]];
      const midY = aisleY ?? floor.laneY;
      return [[fx, midY], [tx, midY], [tx, ty]];
    };

    const upsertEntity = (a, tx, ty, aisleY, podIdx, slotKind, slot) => {
      const existing = st.entities.get(a.key);
      const isEmpPersona = persona === 'emperor';
      if (!existing) {
        const sx = isInitial ? tx : floor.doorPos.x;
        const sy = isInitial ? ty : floor.doorPos.y;
        st.entities.set(a.key, {
          x: sx,
          y: sy,
          waypoints: isInitial ? [] : buildCorridorWaypoints(sx, sy, tx, ty, aisleY),
          walkDist: 0,
          leaving: false,
          faceLeft: false,
          glow: isInitial ? 0 : 0.9,
          spawnFade: isInitial ? 1 : 0,
          waitGate: isInitial ? 0 : 0.35,
          phase: Math.random() * 6.28,
          // 在 Worker 首次入场时锁死外观变体（sheet + row + base 兜底行），避免后续快照刷新或状态/动作切换时中途变脸。
          lockedSprite: {
            sheet: a.spriteSheet === 'extra' ? 'extra' : 'base',
            row: a.spriteRow ?? a.role?.spriteIdx ?? 2,
            fallbackBaseRow: a.fallbackBaseRow ?? a.role?.spriteIdx ?? 2,
          },
          lastModel: a.modelLabel,
          lastStageState: a.stageState,
          actor: a,
          podIdx,
          slotKind,
          slot,
          sx: 0,
          sy: 0,
        });
        if (!isInitial) {
          // 1. Worker 入场传送星尘效果
          for (let i = 0; i < 10; i++) {
            const ang = (Math.PI * 2 * i) / 10;
            st.particles.push({
              kind: 'spark',
              x: sx + Math.cos(ang) * 16,
              y: sy - 28,
              vx: Math.cos(ang) * 52,
              vy: Math.sin(ang) * 24 - 32,
              life: 0.6, maxLife: 0.6,
              color: isEmpPersona ? '#f2b45a' : '#4cc2ff',
            });
          }
          // 2. 秘书直接前往目标工位前迎候（不再绕远路追大门），到位后伸手引导入座再交代要点
          if (st.sec.mode !== 'attention') {
            st.sec.mode = 'escort';
            st.sec.modeTimer = 6.0;
            st.sec.targetKey = a.key;
            st.sec.chatter = isEmpPersona ? '工位已备，请大人入座' : '工位备好了，这边请';
            const escortX = Math.min(floor.worldW - 60, tx + 66);
            const escortY = (aisleY ?? floor.laneY) - 6;
            const curDist = Math.hypot(st.sec.x - escortX, st.sec.y - escortY);
            if (curDist <= 14) {
              st.sec.waypoints = [];
            } else if (Math.abs(st.sec.y - escortY) < 40) {
              st.sec.waypoints = [[escortX, escortY]];
            } else {
              const transitY = Math.abs(st.sec.y - floor.laneY) < Math.abs(st.sec.y - escortY) ? floor.laneY : escortY;
              st.sec.waypoints = [
                [st.sec.x, transitY],
                [escortX, transitY],
                [escortX, escortY],
              ];
            }
          }
          if (slotKind === 'pod' && podIdx >= 0) {
            st.podAnims.set(podIdx, { p: 0, burstDone: false });
          }
        }
      } else {
        if (existing.lastModel && a.modelLabel && existing.lastModel !== a.modelLabel) {
          st.beams.push({ x: floor.relayX || (floor.worldW - 150), y: floor.wallBottomY + 10, key: a.key });
        }
        const prevStage = existing.lastStageState || existing.actor?.stageState;
        const enteredReport = prevStage === 'working' && a.stageState !== 'working';
        const lastWp = existing.waypoints.length > 0 ? existing.waypoints[existing.waypoints.length - 1] : [existing.x, existing.y];
        if (Math.hypot(lastWp[0] - tx, lastWp[1] - ty) > 12) {
          if (layoutReshaped && existing.slotKind === slotKind && existing.slot === slot) {
            existing.x = tx;
            existing.y = ty;
            existing.waypoints = [];
          } else {
            existing.waypoints = buildCorridorWaypoints(existing.x, existing.y, tx, ty, aisleY);
          }
        }
        // 3. 当 Worker 从干活切入汇报（review/waiting_decision/error），秘书主动迎上去先沟通再引荐给用户！
        if (enteredReport && slotKind === 'report' && st.sec.mode !== 'attention') {
          st.sec.mode = 'meet_report';
          st.sec.modeTimer = 2.6;
          st.sec.targetKey = a.key;
          st.sec.chatter = isEmpPersona ? '容臣先核对奏报详情' : '先跟我同步一下进度';
          const sideOff = tx > floor.centerX ? -66 : 66;
          const meetX = Math.max(60, Math.min(floor.worldW - 60, tx + sideOff));
          const meetY = ty + 4;
          st.sec.waypoints = [[meetX, meetY]];
        }
        existing.leaving = false;
        existing.lastModel = a.modelLabel;
        existing.lastStageState = a.stageState;
        existing.actor = a;
        existing.podIdx = podIdx;
        existing.slotKind = slotKind;
        existing.slot = slot;
      }

      const subList = Array.isArray(a.subs) ? a.subs : [];
      const liveSubKeys = new Set();
      subList.forEach((sub) => {
        const sk = `${a.key}:${sub.id}`;
        liveSubKeys.add(sk);
        if (!st.subAnims.has(sk)) {
          st.subAnims.set(sk, { p: isInitial ? 1 : 0, burstDone: isInitial });
        }
      });
      for (const sk of [...st.subAnims.keys()]) {
        if (sk.startsWith(`${a.key}:`) && !liveSubKeys.has(sk)) {
          st.subAnims.delete(sk);
        }
      }
    };

    if (st.seenPodCount < 0) {
      for (const p of floor.pods) st.podAnims.set(p.idx, { p: 1, burstDone: true });
    } else {
      for (const p of floor.pods) {
        if (!st.podAnims.has(p.idx)) st.podAnims.set(p.idx, { p: 0, burstDone: false });
      }
      for (const idx of [...st.podAnims.keys()]) {
        if (idx >= floor.pods.length) st.podAnims.delete(idx);
      }
    }
    st.seenPodCount = floor.pods.length;

    alloc.assignments.forEach((as) => {
      const a = actors[as.index];
      if (!a) return;
      if (as.kind === 'report') {
        const spot = floor.reportSpots[as.slot];
        if (spot) upsertEntity(a, spot.x, spot.y, floor.laneY, -1, 'report', as.slot);
        return;
      }
      const pod = floor.pods[as.slot];
      if (pod) upsertEntity(a, pod.x, pod.seatY, pod.aisleY, pod.idx, 'pod', as.slot);
    });

    for (const [k, ent] of st.entities.entries()) {
      if (!liveKeys.has(k) && !ent.leaving) {
        ent.leaving = true;
        ent.waypoints = buildCorridorWaypoints(ent.x, ent.y, floor.doorPos.x, floor.doorPos.y, floor.laneY);
        for (let i = 0; i < 14; i++) {
          const ang = (Math.PI * 2 * i) / 14;
          st.particles.push({ kind: 'spark', x: ent.x, y: ent.y - 42, vx: Math.cos(ang) * 95, vy: Math.sin(ang) * 95 - 45, life: 0.85, maxLife: 0.85, color: '#f2b45a' });
        }
      }
    }
  }, [derived, floor, alloc]);

  // 5. 60fps 动画主循环（单点测量 insets + 拟合镜头 + 委托 renderPixelWorldFrame 绘制）。
  useEffect(() => {
    let rafId = 0;
    const frame = (ts) => {
      const canvas = canvasRef.current;
      const st = simRef.current;
      const dt = st.lastTime ? Math.min(0.05, (ts - st.lastTime) / 1000) : 0.016;
      st.lastTime = ts;
      st.elapsed += dt;
      if (st.trauma > 0) st.trauma = Math.max(0, st.trauma - 1.4 * dt);

      if (canvas && !document.hidden) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const vw = Math.max(320, Math.round(rect.width));
        const vh = Math.max(240, Math.round(rect.height));
        st.viewW = vw;
        st.viewH = vh;
        if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
          canvas.width = Math.round(vw * dpr);
          canvas.height = Math.round(vh * dpr);
        }

        const latest = latestRef.current;
        const f = latest.floor;
        st.frameNo = (st.frameNo || 0) + 1;
        const viewChanged = vw !== st.lastFitW || vh !== st.lastFitH;
        let insChanged = false;
        if (st.frameNo % 12 === 1 || st.insetsDirty || st.fitDirty || viewChanged) {
          st.insetsDirty = false;
          const next = measureInsets();
          const prev = st.insets;
          insChanged = Math.abs(next.top - prev.top) + Math.abs(next.right - prev.right) + Math.abs(next.bottom - prev.bottom) + Math.abs(next.left - prev.left) > 2;
          if (insChanged) st.insets = next;

          const fa = computeFreeArea(vw, vh, st.insets);
          if (fa.w !== st.freeW || fa.h !== st.freeH) {
            st.freeW = fa.w;
            st.freeH = fa.h;
            st.fitDirty = true;
            setFreeArea(fa);
          }

          if (!st.cam.userControlled && (insChanged || viewChanged || st.fitDirty || !st.cam.initialized)) {
            const fit = computeFitCamera(f, vw, vh, st.insets);
            st.cam.tx = fit.x;
            st.cam.ty = fit.y;
            st.cam.tzoom = fit.zoom;
            if (!st.cam.initialized) {
              st.cam.x = fit.x;
              st.cam.y = fit.y;
              st.cam.zoom = fit.zoom;
              st.cam.initialized = true;
            }
            st.fitDirty = false;
            st.lastFitW = vw;
            st.lastFitH = vh;
            syncZoomPct(fit.zoom);
          }
        }

        const smoothT = st.drag.active ? 1 : (1 - Math.exp(-9 * dt));
        st.cam.x += (st.cam.tx - st.cam.x) * smoothT;
        st.cam.y += (st.cam.ty - st.cam.y) * smoothT;
        st.cam.zoom += (st.cam.tzoom - st.cam.zoom) * smoothT;

        const shakeAmp = st.trauma * st.trauma * 7;
        const shakeX = shakeAmp > 0.05 ? shakeAmp * Math.sin(st.elapsed * 42) : 0;
        const shakeY = shakeAmp > 0.05 ? shakeAmp * Math.cos(st.elapsed * 53) : 0;

        NeigeClient.renderPixelWorldFrame({
          canvas,
          hud: hudRef.current,
          st,
          latest,
          dt,
          vw,
          vh,
          dpr,
          shakeX,
          shakeY,
        });
      }
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(toastTimerRef.current);
      // 组件卸载时彻底清空手动插入的 .ng-iso-subtag 缓存节点。
      const actorsCache = simRef.current?.hudNodes?.actors;
      if (actorsCache) {
        for (const pair of actorsCache.values()) {
          if (pair?.subs) {
            for (const n of pair.subs.values()) n.remove();
            pair.subs.clear();
          }
        }
        actorsCache.clear();
      }
    };
  }, []);

  // 6. 光标中心滚轮缩放：
  //    默认直接铺满全窗口（用户居底、北墙贴顶）；工位放得下时不允许继续往小缩成蚂蚁，
  //    最小缩放下限动态跟随当前全殿铺满所需 fit.zoom（工位增多放不下时自动放开缩放并向上延展）。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const st = simRef.current;
      const curFloor = latestRef.current.floor;
      const fit = computeFitCamera(curFloor, st.viewW, st.viewH, st.insets);
      const minZ = fit.zoom;
      const maxZ = Math.max(1.90, minZ * 1.6);
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const oldZ = st.cam.tzoom;
      const nextZ = Math.max(minZ, Math.min(maxZ, oldZ * factor));
      if (Math.abs(nextZ - oldZ) < 0.001) return;
      if (nextZ <= minZ + 0.005) {
        st.cam.tx = fit.x;
        st.cam.ty = fit.y;
        st.cam.tzoom = minZ;
        st.cam.userControlled = false;
        syncZoomPct(minZ);
        return;
      }
      const worldX = (mx - st.viewW * 0.5) / oldZ + st.cam.tx;
      const worldY = (my - st.viewH * 0.5) / oldZ + st.cam.ty;
      st.cam.tzoom = nextZ;
      st.cam.tx = worldX - (mx - st.viewW * 0.5) / nextZ;
      st.cam.ty = worldY - (my - st.viewH * 0.5) / nextZ;
      st.cam.userControlled = true;
      clampCameraTarget(st, curFloor);
      syncZoomPct(nextZ);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const handleMouseDown = (e) => {
    if (e.button !== 0) return;
    const st = simRef.current;
    st.drag = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      camStartX: st.cam.tx,
      camStartY: st.cam.ty,
    };
  };

  useEffect(() => {
    const end = () => { simRef.current.drag.active = false; };
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
    return () => { window.removeEventListener('mouseup', end); window.removeEventListener('blur', end); };
  }, []);

  const findSubAt = (st, mx, my) => {
    const z = st.cam.zoom;
    for (const list of st.subRects.values()) {
      for (const s of list) {
        if (Math.hypot(s.sx - mx, (s.sy - 26 * z) - my) < 30 * z) return s;
      }
    }
    return null;
  };

  /**
   * 计算不会超出画布视口左右与顶部边缘的 Tooltip 锚点位置与对齐方向。
   * @param {number} rawX 实体在画布内的期望 X 像素坐标。
   * @param {number} rawY 实体头顶期望 Y 像素坐标。
   * @param {number} fallbackBelowY 当顶部空间不足时改放实体下方的 Y 像素坐标。
   * @param {number} viewW 画布当前视口宽度（px）。
   * @returns {{x:number,y:number,align:'left'|'center'|'right',place:'above'|'below'}} 钳制后的锚点配置。
   */
  const placeHoveredTip = (rawX, rawY, fallbackBelowY, viewW) => {
    const safeW = Math.max(320, viewW || 960);
    const edgeMargin = 180;
    let align = 'center';
    let x = rawX;
    if (rawX < edgeMargin) {
      align = 'left';
      x = Math.max(12, rawX - 24);
    } else if (rawX > safeW - edgeMargin) {
      align = 'right';
      x = Math.min(safeW - 12, rawX + 24);
    }
    const place = rawY < 96 ? 'below' : 'above';
    const y = place === 'below' ? fallbackBelowY : rawY;
    return { x, y, align, place };
  };

  const handleMouseMove = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const st = simRef.current;
    if (st.drag.active) {
      const dx = e.clientX - st.drag.startX;
      const dy = e.clientY - st.drag.startY;
      if (Math.hypot(dx, dy) > 4) {
        st.drag.moved = true;
        st.cam.userControlled = true;
        st.cam.tx = st.drag.camStartX - dx / st.cam.zoom;
        st.cam.ty = st.drag.camStartY - dy / st.cam.zoom;
        clampCameraTarget(st, latestRef.current.floor);
      }
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const subHit = findSubAt(st, mx, my);
    if (subHit) {
      canvas.style.cursor = 'pointer';
      if (st.hoveredPropId !== `sub:${subHit.id}`) {
        st.hoveredPropId = `sub:${subHit.id}`;
        const fmtSubStatus = NeigeClient.formatSubagentStatus || ((v) => v || '运行中');
        const fullTask = (subHit.taskText || subHit.label || subHit.prompt || '').replace(/\s+/g, ' ').trim();
        const taskLine = fullTask.length > 120 ? `${fullTask.slice(0, 120)}…` : fullTask;
        const canOpenChat = Boolean(subHit.sessionId && !subHit.simulated && subHit.mode !== 'external');
        const pos = placeHoveredTip(subHit.sx, subHit.sy - 56 * st.cam.zoom, subHit.sy + 26, st.viewW || rect.width);
        setHoveredTip({
          kind: 'sub',
          title: `${subHit.name} · ${fmtSubStatus(subHit.status)}（${subHit.roleName} 的下属）`,
          task: taskLine || `隶属「${subHit.parentTitle}」`,
          parentTitle: fullTask ? subHit.parentTitle : '',
          hint: canOpenChat ? '点击进入对话' : (subHit.simulated ? '点击查看详情' : '外部子代理 · 无本地会话'),
          ...pos,
        });
      }
      return;
    }
    for (const a of derived.actors) {
      const ent = st.entities.get(a.key);
      if (!ent || ent.leaving) continue;
      if (Math.hypot(ent.sx - mx, (ent.sy - 44 * st.cam.zoom) - my) < 52 * st.cam.zoom) {
        canvas.style.cursor = 'pointer';
        if (st.hoveredPropId !== `actor:${a.key}`) { st.hoveredPropId = `actor:${a.key}`; setHoveredTip(null); }
        return;
      }
    }
    const overSecOrCat = Math.hypot(st.sec.sx - mx, (st.sec.sy - 44 * st.cam.zoom) - my) < 48 * st.cam.zoom
      || Math.hypot(st.cat.sx - mx, (st.cat.sy - 26 * st.cam.zoom) - my) < 38 * st.cam.zoom;
    const hit = st.propRects.find((p) => mx >= p.x && mx <= p.x + p.w && my >= p.y && my <= p.y + p.h) || null;
    canvas.style.cursor = (hit || overSecOrCat) ? 'pointer' : '';
    const nextHoverId = hit ? hit.id : null;
    if (nextHoverId !== st.hoveredPropId) {
      st.hoveredPropId = nextHoverId;
      if (hit) {
        const pos = placeHoveredTip(hit.x + hit.w / 2, hit.y - 6, hit.y + hit.h + 10, st.viewW || rect.width);
        setHoveredTip({ text: hit.tip, ...pos });
      } else {
        setHoveredTip(null);
      }
    }
  };

  const handleMouseUp = (e) => {
    const st = simRef.current;
    const wasDrag = st.drag.moved;
    st.drag.active = false;
    st.drag.moved = false;
    if (wasDrag) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (Math.hypot(st.cat.sx - mx, (st.cat.sy - 26 * st.cam.zoom) - my) < 38 * st.cam.zoom) {
      st.cat.hop = 1.0;
      st.cat.sleeping = false;
      st.cat.sleepTimer = 2.5;
      for (let i = 0; i < 5; i++) {
        st.particles.push({
          kind: 'text', text: '♥',
          x: st.cat.x + (Math.random() - 0.5) * 32, y: st.cat.y - 44,
          vx: (Math.random() - 0.5) * 26, vy: -36 - Math.random() * 18,
          life: 1.0, maxLife: 1.0, color: '#ff7b9c',
        });
      }
      showLocalToast(persona === 'emperor' ? '🐱 御猫醒来蹭了蹭龙袍：喵~' : '🐱 办公室橘猫开心得冒爱心~');
      return;
    }
    if (Math.hypot(st.sec.sx - mx, (st.sec.sy - 44 * st.cam.zoom) - my) < 48 * st.cam.zoom) {
      onSelectMain?.();
      return;
    }
    const subHit = findSubAt(st, mx, my);
    if (subHit) {
      for (let i = 0; i < 6; i++) {
        st.particles.push({
          kind: 'text', text: persona === 'emperor' ? '✦' : '⚡',
          x: subHit.x + (Math.random() - 0.5) * 24, y: subHit.y - 46,
          vx: (Math.random() - 0.5) * 20, vy: -30 - Math.random() * 14,
          life: 0.9, maxLife: 0.9, color: persona === 'emperor' ? '#f3cc73' : '#7dd3fc',
        });
      }
      if (onSelectSubagent) {
        onSelectSubagent(subHit);
        if (subHit.mode === 'external') {
          showLocalToast(`${subHit.name} 为外部子代理，暂无本地可交互会话`);
        }
      } else {
        const fmtSubStatus = NeigeClient.formatSubagentStatus || ((v) => v || '运行中');
        showLocalToast(`${subHit.name}（${fmtSubStatus(subHit.status)}）· ${subHit.taskText || `隶属「${subHit.parentTitle}」`}`);
      }
      return;
    }
    for (const a of derived.actors) {
      const ent = st.entities.get(a.key);
      if (!ent || ent.leaving) continue;
      if (Math.hypot(ent.sx - mx, (ent.sy - 44 * st.cam.zoom) - my) < 52 * st.cam.zoom) {
        onSelectActor?.(a);
        return;
      }
    }
    const hit = st.propRects.find((p) => mx >= p.x && mx <= p.x + p.w && my >= p.y && my <= p.y + p.h);
    if (hit) {
      if (hit.id === 'relay') onOpenSettings?.();
      else if (hit.id === 'archive') onOpenCleanup?.();
      else if (hit.id === 'coffee') {
        for (const ent of st.entities.values()) {
          st.particles.push({ kind: 'text', text: persona === 'emperor' ? '🍵' : '☕', x: ent.x, y: ent.y - 68, vx: 0, vy: -24, life: 1.2, maxLife: 1.2, color: '#fff' });
        }
        showLocalToast(persona === 'emperor' ? '🍵 已给全殿赐御茶提神！' : '☕ 已给全员续杯冰美式！');
      } else {
        showLocalToast(hit.tip);
      }
    }
  };

  const L = NeigeClient.copy(persona);
  const isEmp = persona === 'emperor';
  const { actors } = derived;
  const errCount = actors.filter((a) => a.stageState === 'error').length;
  const reportCount = actors.filter((a) => a.stageState === 'waiting_decision' || a.stageState === 'review').length;
  const patchPrefs = (patch) => onChangePrefs?.({ ...prefs, ...patch });
  const timePalettes = NeigeClient.TIME_PALETTES || [];
  const tmLabel = (timePalettes[prefs.timeOfDay || 0] || timePalettes[0] || { label: '🌙 深夜暖灯' }).label;

  const selectSecretarySkin = (skinId) => {
    const resolved = NeigeClient.resolveSecretarySkin
      ? NeigeClient.resolveSecretarySkin(skinId, persona)
      : { id: skinId, label: skinId };
    patchPrefs({ secretarySkin: resolved.id });
    setSkinOpen(false);
    const st = simRef.current;
    st.sec.hop = 0.9;
    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI * 2 * i) / 10;
      st.particles.push({
        kind: 'spark',
        x: st.sec.x + Math.cos(ang) * 18,
        y: st.sec.y - 44,
        vx: Math.cos(ang) * 56,
        vy: Math.sin(ang) * 24 - 36,
        life: 0.65, maxLife: 0.65,
        color: resolved.id === 'whale' ? '#60a5fa' : '#f2b45a',
      });
    }
    showLocalToast(`已切换秘书形象：${resolved.label}`);
  };

  return h('div', { className: 'ng-iso-world' },
    h('canvas', {
      ref: canvasRef,
      className: 'ng-iso-canvas',
      onMouseDown: handleMouseDown,
      onMouseMove: handleMouseMove,
      onMouseUp: handleMouseUp,
      onMouseLeave: () => {
        simRef.current.drag.active = false;
        simRef.current.hoveredPropId = null;
        if (canvasRef.current) canvasRef.current.style.cursor = '';
        setHoveredTip(null);
      },
    }),

    h('div', { ref: hudRef, className: 'ng-iso-hud' },
      h('div', {
        'data-iso': 'sec',
        className: `ng-iso-tag${!selectedKey ? ' selected' : ''}`,
        role: 'button',
        tabIndex: 0,
        title: `回到${L.secretary}主会话`,
        onClick: () => { onSelectMain?.(); focusActorOnCamera(null); },
        onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectMain?.(); focusActorOnCamera(null); } },
      },
        h('div', { className: 'ng-iso-chip' },
          h('span', { className: 'ng-iso-dot', style: { background: isEmp ? '#d9533f' : '#3b82f6' } }),
          h('span', { className: 'ng-iso-title' }, L.secretary))),
      h('div', {
        'data-iso': 'sec-bub',
        'data-active': attention?.message ? '1' : '0',
        className: attention
          ? `ng-iso-bub sec-call${attention.kind === 'question' || attention.gesture === 'urgent' ? ' urgent' : ''}`
          : 'ng-iso-bub sec-chatter',
        title: `点击回到${L.secretary}对话`,
        onClick: () => { onSelectMain?.(); focusActorOnCamera(null); },
      }, attention?.message || ''),
      actors.map((a) => {
        const roleName = isEmp ? a.role.emp : a.role.mod;
        const badge = a.stageState === 'error' ? '💥' : a.stageState === 'waiting_decision' ? '❗' : a.stageState === 'review' ? '✅' : '';
        const bubCls = a.stageState === 'error' ? ' err' : a.stageState === 'waiting_decision' ? ' warn' : '';
        const pick = () => { onSelectActor?.(a); focusActorOnCamera(a.key); };
        return h(React.Fragment, { key: a.key },
          h('div', {
            'data-iso-actor': a.key,
            className: `ng-iso-tag${selectedKey === a.key ? ' selected' : ''}`,
            role: 'button',
            tabIndex: 0,
            title: `${roleName} · ${a.shortTitle}${a.subCount > 0 ? ` (+${a.subCount}子代理)` : ''}（点击切入原生会话）`,
            onClick: pick,
            onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } },
          },
            h('div', { className: 'ng-iso-chip' },
              h('span', { className: 'ng-iso-dot', style: { background: a.role.color } }),
              h('span', { className: 'ng-iso-role' }, roleName),
              badge ? h('span', { className: 'ng-iso-badge', 'aria-hidden': true }, badge) : null,
              h('span', { className: 'ng-iso-title' }, a.title),
              a.subCount > 0 ? h('span', { className: 'ng-iso-subcnt', title: `${a.subCount} 个下属子代理` }, `+${a.subCount}`) : null)),
          a.stepNote ? h('div', {
            'data-iso-bub': a.key,
            className: `ng-iso-bub${bubCls}`,
          }, a.stepNote) : null);
      })),

    hoveredTip ? h('div', {
      className: `ng-iso-proptip${hoveredTip.kind === 'sub' ? ' is-sub' : ''}`,
      'data-align': hoveredTip.align || 'center',
      'data-place': hoveredTip.place || 'above',
      style: { left: hoveredTip.x, top: hoveredTip.y },
    }, hoveredTip.kind === 'sub'
      ? h(React.Fragment, null,
        h('div', { className: 'ng-iso-tip-head' }, hoveredTip.title),
        h('div', { className: 'ng-iso-tip-task' }, hoveredTip.task),
        h('div', { className: 'ng-iso-tip-meta' },
          hoveredTip.parentTitle ? h('span', { className: 'ng-truncate' }, `隶属：${hoveredTip.parentTitle}`) : null,
          hoveredTip.hint ? h('span', { className: 'ng-iso-tip-cta' }, hoveredTip.hint) : null))
      : hoveredTip.text) : null,

    toastMsg ? h('div', { className: 'ng-iso-toast' }, toastMsg) : null,

    h('div', { className: 'ng-iso-topbar' },
      h('div', { className: 'ng-iso-pillbar' },
        h('button', {
          type: 'button',
          className: `ng-iso-pbtn${!selectedKey ? ' active' : ''}`,
          onClick: () => { onSelectMain?.(); focusActorOnCamera(null); },
        }, `${L.secretary}主会话`),
        h('span', { className: 'ng-iso-stat' }, `在岗 ${actors.length}`),
        errCount > 0 ? h('span', { className: 'ng-iso-stat err' }, `异常 ${errCount}`) : null,
        reportCount > 0 ? h('span', { className: 'ng-iso-stat warn' }, `待你定夺 ${reportCount}`) : null),

      h('div', { className: 'ng-iso-pillbar' },
        h('button', {
          type: 'button',
          className: 'ng-iso-pbtn',
          title: '默认铺满全窗口（御案贴底）；滚轮可放大细看，点此复位铺满',
          onClick: resetCamera,
        }, `满屏 ${zoomPct}%`),
        h('button', {
          type: 'button',
          className: 'ng-iso-pbtn',
          onClick: () => patchPrefs({ timeOfDay: ((prefs.timeOfDay || 0) + 1) % 3 }),
        }, tmLabel),
        h('button', {
          type: 'button',
          className: `ng-iso-pbtn${prefs.dock === 'bottom' ? ' active' : ''}`,
          onClick: () => patchPrefs({ dock: 'bottom' }),
        }, '底浮御览'),
        h('button', {
          type: 'button',
          className: `ng-iso-pbtn${prefs.dock === 'side' ? ' active' : ''}`,
          onClick: () => patchPrefs({ dock: 'side' }),
        }, '右浮书案'),
        h('button', {
          type: 'button',
          className: `ng-iso-pbtn${skinOpen ? ' active' : ''}`,
          title: `当前秘书形象：${activeSkin.label}（点击切换）`,
          onClick: () => { setSkinOpen((v) => !v); setStyleOpen(false); },
        }, `换秘书 · ${activeSkin.label}`),
        h('button', {
          type: 'button',
          className: `ng-iso-pbtn${styleOpen ? ' active' : ''}`,
          onClick: () => { setStyleOpen((v) => !v); setSkinOpen(false); },
        }, '调主题'))),

    skinOpen ? h('div', { className: 'ng-iso-skin-pop' },
      h('div', { className: 'ng-px-theme-row', style: { justifyContent: 'space-between' } },
        h('span', { className: 'ng-px-lbl' }, '选择秘书形象'),
        h('button', { type: 'button', className: 'ng-link', onClick: () => setSkinOpen(false) }, '✕')),
      h('div', { className: 'ng-iso-skin-grid' },
        (NeigeClient.SECRETARY_SKINS || []).map((sk) => {
          const info = NeigeClient.resolveSecretarySkin(sk.id, persona);
          const isCur = activeSkin.id === sk.id;
          return h('button', {
            key: sk.id,
            type: 'button',
            className: `ng-iso-skin-card${isCur ? ' active' : ''}`,
            title: info.desc,
            onClick: () => selectSecretarySkin(sk.id),
          },
            h('div', {
              className: 'ng-iso-skin-thumb',
              style: { backgroundImage: `url(/api/neige/assets/pixel/${info.file}?v=${assetVer})` },
            }),
            h('span', { className: 'ng-iso-skin-name' }, info.label));
        }))) : null,

    styleOpen ? h('div', { className: 'ng-iso-theme-pop' },
      h('div', { className: 'ng-px-theme-row' },
        h('span', { className: 'ng-px-lbl' }, '对话皮肤'),
        NeigeClient.PIXEL_THEME_PRESETS.map((p) =>
          h('button', {
            key: p.id,
            type: 'button',
            className: `ng-iso-pbtn${prefs.theme === p.id ? ' active' : ''}`,
            title: p.desc,
            onClick: () => patchPrefs({ theme: p.id, customBg: '', customAccent: '' }),
          }, p.label))),
      h('div', { className: 'ng-px-theme-row' },
        h('span', { className: 'ng-px-lbl' }, '框体'),
        h('button', { type: 'button', className: `ng-iso-pbtn${prefs.frame === 'modern' ? ' active' : ''}`, onClick: () => patchPrefs({ frame: 'modern' }) }, '柔和玻璃'),
        h('button', { type: 'button', className: `ng-iso-pbtn${prefs.frame === 'pixel' ? ' active' : ''}`, onClick: () => patchPrefs({ frame: 'pixel' }) }, '像素硬边'),
        h('label', { className: 'ng-px-color-pick' },
          '底色',
          h('input', { type: 'color', value: prefs.customBg || (isEmp ? '#17120f' : '#0f1623'), onChange: (e) => patchPrefs({ customBg: e.target.value }) })),
        h('label', { className: 'ng-px-color-pick' },
          '强调',
          h('input', { type: 'color', value: prefs.customAccent || (isEmp ? '#d9533f' : '#3b82f6'), onChange: (e) => patchPrefs({ customAccent: e.target.value }) })),
        (prefs.customBg || prefs.customAccent)
          ? h('button', { type: 'button', className: 'ng-link', onClick: () => patchPrefs({ customBg: '', customAccent: '' }) }, '还原')
          : null)) : null);
};
