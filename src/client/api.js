/**
 * Client 共享状态中心与双风格用词词典：
 * - 单例快照 + 单一 SSE 长连接 + 统一动作提交
 * - 专属秘书会话 ensure / reset
 * - 朝堂（御书房）与现代公司（总经办）两套精炼自然的界面文案
 */
NeigeClient.COPY = {
  emperor: {
    office: '御书房',
    secretary: '首辅',
    tabChat: '议事',
    tabPixel: '像素殿',
    tabFleet: '办差',
    tabProjects: '项目',
    tabTime: '时限',
    summaryPending: '待批',
    summaryRunning: '办差',
    cleanupTitle: '清案归档',
    settingsTitle: '御书房规制',
    railTitle: '待批案头',
    railTabPending: '待批',
    railTabBacklog: '待开办',
    railSearch: '搜索案头事项…',
    railBacklogSearch: '搜索待开办差事…',
    railEmpty: '案头清净，暂无待批事项（可歇息）',
    railBacklogEmpty: '暂无待开办差事',
    discussTodo: '呈首辅商议',
    discussNext: '商议下一项',
    directDispatch: '直派',
    attentionQuestion: '待圣裁',
    attentionPing: '有事启奏',
    topBadge: '案头 #1',
    laterTitle: '留中暂放',
    laterEmpty: '暂无留中事项',
    laterAction: '留中暂放',
    batchLater: '移入留中',
    restoreAction: '提回案头',
    pushTop: '呈上案头',
    pushTopShort: '置顶',
    moveBottomShort: '压底',
    ctxToggle: '首辅参阅',
    confirmShaping: '准此拆分',
    verifyReqPass: '准予结案',
    verifyReqReject: '驳回重修',
    verifyTaskPass: '准予通过',
    verifyTaskReject: '驳回重办',
    confirmReject: '确认驳回',
    decideVerb: '朱批',
    ledgerOnlyTag: '仅记账',
    customDecide: '下达朱批',
    restartError: '重派办差',
    retryCmd: '重发指令',
    supplyEvidence: '补录核验证据',
    dispatch: '派发办差',
    fleetEmpty: '暂无办差记录',
    fleetClean: '归档已结',
    projectsEmpty: '尚未立项',
    protectRunning: '办差中',
    protectStack: '案头待批',
    typeLabels: { all: '全部类别', error: '异常', decision: '待批示', review: '待核验', shaping: '待定案' },
    connecting: '正在接通御书房首辅…',
  },
  chairman: {
    office: '总经办',
    secretary: '秘书',
    tabChat: '对话',
    tabPixel: '像素厅',
    tabFleet: '编队',
    tabProjects: '项目',
    tabTime: '日程',
    summaryPending: '待办',
    summaryRunning: '运行',
    cleanupTitle: '归档与清理',
    settingsTitle: '总经办设置',
    railTitle: '待办栈',
    railTabPending: '待处理',
    railTabBacklog: '待开工',
    railSearch: '搜索待办栈…',
    railBacklogSearch: '搜索待开工任务…',
    railEmpty: '当前无待处理项（可安心休息）',
    railBacklogEmpty: '暂无待开工任务',
    discussTodo: '交秘书聊',
    discussNext: '聊下一项',
    directDispatch: '直派',
    attentionQuestion: '待定夺',
    attentionPing: '有事商量',
    topBadge: '栈顶 #1',
    laterTitle: '稍后再看',
    laterEmpty: '暂无暂放项',
    laterAction: '稍后再看',
    batchLater: '移入稍后再看',
    restoreAction: '移回栈顶',
    pushTop: '置顶处理',
    pushTopShort: '置顶',
    moveBottomShort: '置底',
    ctxToggle: '秘书上下文',
    confirmShaping: '确认拆分',
    verifyReqPass: '整单通过',
    verifyReqReject: '退回修改',
    verifyTaskPass: '验收通过',
    verifyTaskReject: '打回重做',
    confirmReject: '确认退回',
    decideVerb: '采用',
    ledgerOnlyTag: '仅记录',
    customDecide: '发送决定',
    restartError: '重新执行',
    retryCmd: '重试发送',
    supplyEvidence: '补录人工证据',
    dispatch: '派发执行',
    fleetEmpty: '暂无执行记录',
    fleetClean: '归档已结束',
    projectsEmpty: '暂无项目',
    protectRunning: '运行中',
    protectStack: '栈内待办',
    typeLabels: { all: '全部类型', error: '异常', decision: '待拍板', review: '待验收', shaping: '待拆分' },
    connecting: '正在连接总经办秘书会话…',
  },
};

NeigeClient.copy = function copy(persona) {
  return persona === 'chairman' ? NeigeClient.COPY.chairman : NeigeClient.COPY.emperor;
};

NeigeClient.store = (() => {
  const SEC_CACHE_KEY = 'dsh-neige:secretarySessionId';
  const readCachedSecretaryId = () => {
    try { return window.localStorage?.getItem(SEC_CACHE_KEY) || null; } catch { return null; }
  };
  const writeCachedSecretaryId = (sid) => {
    try {
      if (sid) window.localStorage?.setItem(SEC_CACHE_KEY, sid);
      else window.localStorage?.removeItem(SEC_CACHE_KEY);
    } catch { /* 无痕模式忽略 */ }
  };

  const listeners = new Set();
  const state = {
    snapshot: null,
    loading: true,
    error: null,
    busy: false,
    toast: null,
    modalState: null,
    previewTabs: [],
    activePreviewId: null,
    previewOpen: false,
    previewFullscreen: false,
    secretarySessionId: readCachedSecretaryId(),
    secretarySessionRef: null,
    secretaryBusy: false,
    secretaryLoading: false,
    secretaryError: null,
  };
  let eventSource = null;
  let reconnectTimer = null;
  let started = false;
  let ensureInflight = null;
  let toastTimer = null;
  let hostSessions = null;
  let retainedSid = null;
  let retainedRef = null;
  let retainAbort = null;
  let sessionsListUnsub = null;
  let sessionSnapUnsub = null;
  let healedSid = '';

  function emit() {
    [...listeners].forEach((fn) => { try { fn(); } catch { /* 隔离单组件异常 */ } });
  }

  function setState(patch) {
    Object.assign(state, patch);
    emit();
  }

  function showToast(message) {
    if (!message) return;
    setState({ toast: String(message) });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setState({ toast: null }), 2800);
  }

  async function fetchSnapshot() {
    const res = await fetch('/api/neige/snapshot', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json.data;
  }

  function applySnapshot(data, opts = {}) {
    // 防止并发首屏/SSE 乱序：除非显式强制覆盖（如重置/清演示），忽略比当前版本更旧的快照。
    if (!opts.force && state.snapshot?.version && data?.version && data.version < state.snapshot.version) {
      return;
    }
    const patch = { snapshot: data, loading: false, error: null };
    let sidChanged = false;
    if (data?.secretary && 'sessionId' in data.secretary) {
      const serverSid = data.secretary.sessionId || null;
      if (serverSid !== state.secretarySessionId) {
        patch.secretarySessionId = serverSid;
        writeCachedSecretaryId(serverSid);
        sidChanged = true;
      }
    }
    setState(patch);
    if (sidChanged || !retainedRef) syncSecretaryRetention();
  }

  /** 同步推导主秘书当前是否正在思考/执行回合（综合 SessionFace.running、pendingSubmissions 与 sessions.list）。 */
  function syncSecretaryBusy() {
    let busyNow = false;
    try {
      const s = retainedRef?.binding?.session?.getSnapshot?.();
      if (s && (s.running || (Array.isArray(s.pendingSubmissions) && s.pendingSubmissions.length > 0))) {
        busyNow = true;
      }
    } catch { /* ref 尚未就绪或已释放时回退列表态 */ }
    if (!busyNow && state.secretarySessionId && hostSessions) {
      const row = hostSessions.list?.getSnapshot?.()?.byId?.[state.secretarySessionId];
      if (row?.running) busyNow = true;
    }
    if (busyNow !== state.secretaryBusy) {
      setState({ secretaryBusy: busyNow });
    }
  }

  function releaseSecretaryRetention() {
    if (sessionSnapUnsub) {
      try { sessionSnapUnsub(); } catch { /* 忽略 */ }
      sessionSnapUnsub = null;
    }
    if (retainAbort) {
      try { retainAbort.abort(); } catch { /* 忽略 */ }
      retainAbort = null;
    }
    if (retainedRef) {
      try { retainedRef.release?.(); } catch { /* 忽略 */ }
      retainedRef = null;
    }
    retainedSid = null;
    if (state.secretarySessionRef !== null || state.secretaryBusy) {
      setState({ secretarySessionRef: null, secretaryBusy: false });
    }
  }

  /**
   * 仅当确认 DSH 会话目录已拉取完毕仍无该 ID、或底层打开报错时，才清缓存并重连一次；
   * 目录尚在 pending 加载中绝不误判为失效，等 list 到达后自动触发 retain。
   */
  function healStaleSecretary(sid) {
    if (!sid || healedSid === sid) return;
    healedSid = sid;
    releaseSecretaryRetention();
    writeCachedSecretaryId(null);
    setState({ secretarySessionId: null, secretaryError: null });
    void ensureSecretary(false).catch(() => {});
  }

  /**
   * 插件级常驻保活秘书会话引用：
   * 1. 切出再切进总经办/御书房面板时不再 release/重拉历史，直接毫秒复用已保留的 SessionReference；
   * 2. 目录还在 pending 且尚未包含目标 sessionId 时先静候列表回调，避免把“目录未到”误判成“会话失效”。
   */
  function syncSecretaryRetention() {
    const sid = state.secretarySessionId;
    if (!sid || !hostSessions || typeof hostSessions.retain !== 'function') {
      if (retainedRef) releaseSecretaryRetention();
      return;
    }
    if (retainedRef && retainedSid === sid) return;
    const listSnap = hostSessions.list?.getSnapshot?.();
    const hasInList = Boolean(listSnap?.byId?.[sid]);
    const listReady = listSnap?.phase === 'ready';
    if (listSnap && !hasInList && !listReady) {
      // DSH 客户端会话目录仍在首屏拉取中，暂缓 retain，等 sessions.list 订阅通知后再挂载。
      return;
    }
    releaseSecretaryRetention();
    const ac = new AbortController();
    retainAbort = ac;
    try {
      const ref = hostSessions.retain(sid, { source: 'neigeWorkbench', signal: ac.signal });
      retainedSid = sid;
      retainedRef = ref;
      setState({ secretarySessionRef: ref });
      try {
        const sessFace = ref?.binding?.session;
        if (typeof sessFace?.subscribe === 'function') {
          sessionSnapUnsub = sessFace.subscribe(() => syncSecretaryBusy());
        }
      } catch { /* 忽略不支持 subscribe 的桩对象 */ }
      syncSecretaryBusy();
      if (ref && typeof ref.ready?.catch === 'function') {
        ref.ready.catch(() => {
          if (!ac.signal.aborted && retainedRef === ref) healStaleSecretary(sid);
        });
      }
    } catch {
      if (listReady) {
        healStaleSecretary(sid);
      }
    }
  }

  /** 绑定 DSH 客户端 sessions 服务并开启目录订阅与预热保活（由 entry.js 在插件生命周期内调用）。 */
  function attachSessions(sessionsSvc) {
    if (sessionsListUnsub) {
      try { sessionsListUnsub(); } catch { /* 忽略 */ }
      sessionsListUnsub = null;
    }
    hostSessions = sessionsSvc || null;
    if (!hostSessions) {
      releaseSecretaryRetention();
      return;
    }
    if (typeof hostSessions.list?.subscribe === 'function') {
      sessionsListUnsub = hostSessions.list.subscribe(() => {
        syncSecretaryRetention();
        syncSecretaryBusy();
      });
    }
    syncSecretaryRetention();
    syncSecretaryBusy();
  }

  function clearCachedSecretary() {
    releaseSecretaryRetention();
    writeCachedSecretaryId(null);
    setState({ secretarySessionId: null, secretaryError: null });
  }

  function connectEvents() {
    if (!started || eventSource || typeof EventSource === 'undefined') return;
    try {
      const es = new EventSource('/api/neige/events');
      eventSource = es;
      es.addEventListener('snapshot', (ev) => {
        if (!started) return;
        try { applySnapshot(JSON.parse(ev.data)); } catch { /* 忽略畸形帧 */ }
      });
      es.onerror = () => {
        try { es.close(); } catch { /* 忽略 */ }
        if (eventSource === es) eventSource = null;
        clearTimeout(reconnectTimer);
        if (!started) return;
        reconnectTimer = setTimeout(() => {
          if (!started) return;
          void fetchSnapshot().then(applySnapshot).catch(() => {});
          connectEvents();
        }, 2500);
      };
    } catch { /* 离线兜底 */ }
  }

  /**
   * 停止共享 store：关闭 SSE 长连接并清理重连/Toast 定时器（插件热重载卸载时调用，杜绝连接泄露）。
   * @returns {void}
   */
  function stop() {
    // 1. 置停机标志，阻止任何在途回调重新建连。
    started = false;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    clearTimeout(toastTimer);
    toastTimer = null;
    // 2. 主动关闭 EventSource、取消会话目录订阅并释放常驻秘书会话引用。
    if (eventSource) {
      try { eventSource.close(); } catch { /* 忽略关闭异常 */ }
      eventSource = null;
    }
    if (sessionsListUnsub) {
      try { sessionsListUnsub(); } catch { /* 忽略 */ }
      sessionsListUnsub = null;
    }
    hostSessions = null;
    releaseSecretaryRetention();
  }

  async function start() {
    if (started) return;
    started = true;
    setState({ loading: true, error: null });
    try {
      const snap = await fetchSnapshot();
      if (!started) return;
      applySnapshot(snap);
    } catch (err) {
      if (!started) return;
      setState({ loading: false, error: String(err?.message || err) });
    } finally {
      if (started) connectEvents();
    }
  }

  async function refresh() {
    setState({ loading: true, error: null });
    try {
      const data = await fetchSnapshot();
      applySnapshot(data);
      return data;
    } catch (err) {
      const msg = String(err?.message || err);
      setState({ loading: false, error: msg });
      showToast(msg);
      return null;
    }
  }

  /** 确保专属秘书会话已创建或恢复；reset=true 时新建会话。 */
  async function ensureSecretary(reset = false) {
    if (!reset && ensureInflight) return await ensureInflight;
    setState({ secretaryLoading: true, secretaryError: null });
    const job = (async () => {
      try {
        const res = await fetch('/api/neige/secretary/ensure', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reset: reset === true }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
        const sid = json.data?.sessionId || null;
        writeCachedSecretaryId(sid);
        if (json.snapshot) applySnapshot(json.snapshot);
        setState({ secretarySessionId: sid, secretaryLoading: false, secretaryError: null });
        if (sid && hostSessions && !hostSessions.list?.getSnapshot?.()?.byId?.[sid] && typeof hostSessions.refresh === 'function') {
          // 新建或刚恢复的秘书会话若尚未进客户端目录，主动拉一次 list 以便立即 retain。
          void Promise.resolve(hostSessions.refresh()).then(() => syncSecretaryRetention()).catch(() => {});
        } else {
          syncSecretaryRetention();
        }
        if (reset) showToast('已开启新的专属会话');
        return json.data;
      } catch (err) {
        const msg = String(err?.message || err);
        setState({ secretaryLoading: false, secretaryError: msg });
        showToast(msg);
        throw err;
      }
    })();
    ensureInflight = job;
    try { return await job; } finally { ensureInflight = null; }
  }

  async function act(action, args = {}, opts = {}) {
    setState({ busy: true, error: null });
    try {
      const res = await fetch('/api/neige/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          args,
          expectedVersion: opts.skipVersion ? undefined : state.snapshot?.version,
          idempotencyKey: opts.idempotencyKey || `${action}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409 && !opts._retried) {
        // 后台 Worker 写账导致乐观锁轻微错位时，自动拉最新快照后无感重试一次。
        await fetchSnapshot().then((d) => applySnapshot(d, { force: true })).catch(() => {});
        return await act(action, args, { ...opts, _retried: true });
      }
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.snapshot) applySnapshot(json.snapshot, { force: action === 'demo.clear' || action === 'demo.seed' });
      setState({ busy: false });
      if (json.summary && !opts.silent) showToast(json.summary);
      return json;
    } catch (err) {
      const msg = String(err?.message || err);
      setState({ busy: false, error: msg });
      showToast(msg);
      if (msg.includes('版本冲突')) void refresh();
      throw err;
    }
  }

  /** 返回当前风格对应的办公区标题（朝堂→御书房，现代→总经办）。 */
  function officeName() {
    return state.snapshot?.settings?.persona === 'chairman' ? '总经办' : '御书房';
  }

  /** 从资源地址推导默认显示文件名。 */
  function previewNameOf(address) {
    const clean = String(address || '').split(/[?#]/)[0];
    const seg = clean.slice(clean.lastIndexOf('/') + 1);
    try { return decodeURIComponent(seg) || '文件预览'; } catch { return seg || '文件预览'; }
  }

  /**
   * 在内阁右侧分栏打开（或激活已有）文件预览标签页。
   * @param {{address:string,line?:number}} spec 预览目标地址与可选行号。
   * @returns {void}
   */
  function openPreview(spec) {
    const address = String(spec?.address || '').trim();
    if (!address) return;
    const line = Number.isFinite(Number(spec?.line)) ? Number(spec.line) : null;
    const existing = state.previewTabs.find((t) => t.address === address);
    if (existing) {
      const nextTabs = state.previewTabs.map((t) => (t.id === existing.id
        ? { ...t, line, navSeq: (t.navSeq || 0) + 1 }
        : t));
      setState({ previewTabs: nextTabs, activePreviewId: existing.id, previewOpen: true });
      return;
    }
    const id = `pv:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`;
    const tab = { id, address, name: previewNameOf(address), line, reloadTick: 0, navSeq: 1 };
    setState({
      previewTabs: [...state.previewTabs, tab],
      activePreviewId: id,
      previewOpen: true,
    });
  }

  function selectPreviewTab(id) {
    if (!state.previewTabs.some((t) => t.id === id)) return;
    setState({ activePreviewId: id, previewOpen: true });
  }

  function closePreviewTab(id) {
    const idx = state.previewTabs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const nextTabs = state.previewTabs.filter((t) => t.id !== id);
    if (nextTabs.length === 0) {
      setState({ previewTabs: [], activePreviewId: null, previewOpen: false, previewFullscreen: false });
      return;
    }
    const nextActive = state.activePreviewId === id
      ? (nextTabs[Math.min(idx, nextTabs.length - 1)]?.id || nextTabs[0].id)
      : state.activePreviewId;
    setState({ previewTabs: nextTabs, activePreviewId: nextActive });
  }

  function closePreviewDock() {
    setState({ previewOpen: false, previewFullscreen: false });
  }

  function togglePreviewDock() {
    if (state.previewTabs.length === 0) return;
    if (state.previewOpen) setState({ previewOpen: false, previewFullscreen: false });
    else setState({ previewOpen: true, activePreviewId: state.activePreviewId || state.previewTabs[0].id });
  }

  function togglePreviewFullscreen() {
    if (!state.previewOpen) return;
    setState({ previewFullscreen: !state.previewFullscreen });
  }

  function reloadPreviewTab(id) {
    const targetId = id || state.activePreviewId;
    if (!targetId) return;
    const nextTabs = state.previewTabs.map((t) => (t.id === targetId
      ? { ...t, reloadTick: (t.reloadTick || 0) + 1 }
      : t));
    setState({ previewTabs: nextTabs });
  }

  function openEditor(spec) { setState({ modalState: { kind: 'editor', spec } }); }
  function openCleanup(spec) { setState({ modalState: { kind: 'cleanup', spec } }); }
  function openSettings() { setState({ modalState: { kind: 'settings' } }); }
  function closeModal() { setState({ modalState: null }); }
  function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function getState() { return state; }

  return {
    subscribe, getState, start, stop, refresh, act, ensureSecretary, clearCachedSecretary, attachSessions, officeName,
    toast: showToast, openEditor, openCleanup, openSettings, closeModal,
    openPreview, selectPreviewTab, closePreviewTab, closePreviewDock, togglePreviewDock, togglePreviewFullscreen, reloadPreviewTab,
  };
})();

NeigeClient.useNeige = function useNeige() {
  const [, tick] = useState(0);
  useEffect(() => {
    const unsub = NeigeClient.store.subscribe(() => tick((n) => n + 1));
    void NeigeClient.store.start();
    return unsub;
  }, []);
  const s = NeigeClient.store.getState();
  return {
    ...s,
    act: NeigeClient.store.act,
    refresh: NeigeClient.store.refresh,
    ensureSecretary: NeigeClient.store.ensureSecretary,
    clearCachedSecretary: NeigeClient.store.clearCachedSecretary,
    officeName: NeigeClient.store.officeName(),
    // 注意：toast 消息本身已在 ...s 展开中（字符串或 null），这里必须以 showToast 命名暴露动作，
    // 否则会覆盖状态 toast 为函数——函数恒为真值，会让 Toast 常驻渲染出空白的灰色胶囊。
    showToast: NeigeClient.store.toast,
    openEditor: NeigeClient.store.openEditor,
    openCleanup: NeigeClient.store.openCleanup,
    openSettings: NeigeClient.store.openSettings,
    closeModal: NeigeClient.store.closeModal,
    openPreview: NeigeClient.store.openPreview,
    selectPreviewTab: NeigeClient.store.selectPreviewTab,
    closePreviewTab: NeigeClient.store.closePreviewTab,
    closePreviewDock: NeigeClient.store.closePreviewDock,
    togglePreviewDock: NeigeClient.store.togglePreviewDock,
    togglePreviewFullscreen: NeigeClient.store.togglePreviewFullscreen,
    reloadPreviewTab: NeigeClient.store.reloadPreviewTab,
  };
};
