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
    tabFleet: '办差',
    tabProjects: '项目',
    tabTime: '时限',
    summaryPending: '待批',
    summaryRunning: '办差',
    cleanupTitle: '清案归档',
    settingsTitle: '御书房规制',
    railTitle: '待批案头',
    railSearch: '搜索案头事项…',
    railEmpty: '案头清净，暂无待批事项',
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
    secretary: '幕僚长',
    tabChat: '对话',
    tabFleet: '编队',
    tabProjects: '项目',
    tabTime: '日程',
    summaryPending: '待办',
    summaryRunning: '运行',
    cleanupTitle: '归档与清理',
    settingsTitle: '总经办设置',
    railTitle: '待办栈',
    railSearch: '搜索待办栈…',
    railEmpty: '当前无待办事项',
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
    secretarySessionId: readCachedSecretaryId(),
    secretaryLoading: false,
    secretaryError: null,
  };
  let eventSource = null;
  let reconnectTimer = null;
  let started = false;
  let ensureInflight = null;
  let toastTimer = null;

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
    if (data?.secretary && 'sessionId' in data.secretary) {
      const serverSid = data.secretary.sessionId || null;
      if (serverSid !== state.secretarySessionId) {
        patch.secretarySessionId = serverSid;
        writeCachedSecretaryId(serverSid);
      }
    }
    setState(patch);
  }

  function clearCachedSecretary() {
    writeCachedSecretaryId(null);
    setState({ secretarySessionId: null, secretaryError: null });
  }

  function connectEvents() {
    if (eventSource || typeof EventSource === 'undefined') return;
    try {
      const es = new EventSource('/api/neige/events');
      eventSource = es;
      es.addEventListener('snapshot', (ev) => {
        try { applySnapshot(JSON.parse(ev.data)); } catch { /* 忽略畸形帧 */ }
      });
      es.onerror = () => {
        try { es.close(); } catch { /* 忽略 */ }
        if (eventSource === es) eventSource = null;
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          void fetchSnapshot().then(applySnapshot).catch(() => {});
          connectEvents();
        }, 2500);
      };
    } catch { /* 离线兜底 */ }
  }

  async function start() {
    if (started) return;
    started = true;
    setState({ loading: true, error: null });
    try {
      applySnapshot(await fetchSnapshot());
    } catch (err) {
      setState({ loading: false, error: String(err?.message || err) });
    } finally {
      connectEvents();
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

  function openEditor(spec) { setState({ modalState: { kind: 'editor', spec } }); }
  function openCleanup(spec) { setState({ modalState: { kind: 'cleanup', spec } }); }
  function openSettings() { setState({ modalState: { kind: 'settings' } }); }
  function closeModal() { setState({ modalState: null }); }
  function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function getState() { return state; }

  return {
    subscribe, getState, start, refresh, act, ensureSecretary, clearCachedSecretary, officeName,
    toast: showToast, openEditor, openCleanup, openSettings, closeModal,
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
    toast: NeigeClient.store.toast,
    openEditor: NeigeClient.store.openEditor,
    openCleanup: NeigeClient.store.openCleanup,
    openSettings: NeigeClient.store.openSettings,
    closeModal: NeigeClient.store.closeModal,
  };
};
