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
  let mounted = false;
  let ensureInflight = null;
  let toastTimer = null;
  let hostSessions = null;
  let retainedSid = null;
  let retainedRef = null;
  let retainAbort = null;
  let sessionsListUnsub = null;
  let sessionSnapUnsub = null;
  /** 防重入闸门：宿主 retain() 会在返回前同步 publishRetention → list.set → 触发本函数重入。 */
  let retainSyncing = false;
  /** retain 在途占位：必须在调用 retain() 之前赋值，供重入的同 sid 调用提前返回。 */
  let pendingSid = null;
  let retryTimer = null;
  let retryAttempt = 0;
  let healAttempts = 0;
  let visibilityBound = false;
  let bootstrapInflight = null;

  /** 瞬时失败重试基数与上限（指数退避，成功即清零）。 */
  const RETRY_BASE_MS = 1200;
  const RETRY_MAX_MS = 30_000;
  const RETRY_MAX_ATTEMPTS = 6;
  /** 允许「清缓存重建」的确定性失效码；其余一律按瞬时故障处理，绝不销毁本地缓存。 */
  const STALE_SESSION_CODES = new Set(['session/not-found', 'subagent/not-found', 'session/archived']);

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

  /**
   * 把数组按 id 合并：up 内实体整体替换/追加，del 内 id 删除，原有顺序保留。
   * @param {Array<object>} prev 客户端现有实体数组。
   * @param {Array<object>} up 本次 upsert 的实体（按 id 覆盖）。
   * @param {Array<string|number>} del 本次删除的实体 id。
   * @returns {Array<object>} 合并后的新数组。
   */
  function mergeEntitiesById(prev, up, del) {
    const list = Array.isArray(prev) ? prev : [];
    const removed = new Set(del || []);
    const byId = new Map();
    for (const item of up || []) {
      if (item && item.id !== undefined) byId.set(item.id, item);
    }
    const out = [];
    const seen = new Set();
    // 1. 先按原顺序落位，命中 upsert 的用新实体替换，被删除的跳过。
    for (const item of list) {
      const id = item?.id;
      if (id === undefined) { out.push(item); continue; }
      if (removed.has(id)) continue;
      if (byId.has(id)) { out.push(byId.get(id)); seen.add(id); } else out.push(item);
    }
    // 2. 剩余的新实体按下发顺序追加（保持服务端数组口径）。
    for (const item of up || []) {
      if (!item || item.id === undefined || seen.has(item.id)) continue;
      out.push(item);
      seen.add(item.id);
    }
    return out;
  }

  /**
   * 应用服务端增量帧：只覆盖变化字段与被 upsert 的实体，避免整份 4.5MB 快照反复替换。
   * @param {{version?:number, set?:object, arr?:Array<{a:string,up:Array,del:Array}>, del?:Array<string>}} delta 增量帧。
   * @returns {void}
   */
  function applyDelta(delta) {
    if (!delta || !state.snapshot) return;
    if (delta.version && state.snapshot.version && delta.version < state.snapshot.version) return;
    const next = { ...state.snapshot };
    // 1. 版本号必须随增量推进，否则后续帧会被「更旧快照」守卫误挡。
    if (typeof delta.version === 'number') next.version = delta.version;
    // 2. 顶层键删除（极少发生）：保持与服务端一致。
    for (const key of delta.del || []) delete next[key];
    // 3. 顶层字段整体覆盖：版本、指标、设置、上下文预览等小对象。
    if (delta.set && Object.keys(delta.set).length > 0) Object.assign(next, delta.set);
    // 4. 实体数组按 id 合并（runs/tasks/commands/evidence/decisions…）。
    for (const group of delta.arr || []) {
      if (!group || !group.a) continue;
      next[group.a] = mergeEntitiesById(next[group.a], group.up, group.del);
    }
    setState({ snapshot: next, loading: false, error: null });
    if (!retainedRef) syncSecretaryRetention();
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

  /** 清理瞬时失败的重试定时器（成功或主人手动重试时调用）。 */
  function clearRetryTimer() {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  /**
   * 读取错误对象上的业务码：优先 DSH RemoteError.code，其次 details/data 里的同名码。
   * @param {unknown} err 任意异常对象。
   * @returns {string} 业务错误码；无码时返回空串。
   */
  function errorCodeOf(err) {
    return String(err?.code || err?.data?.code || err?.details?.code || '');
  }

  /**
   * 分级判定 retain 失败原因：
   * - stale：会话确实不存在或已归档，才允许清缓存重建；
   * - transient：writer 抢占、gateway、排队等瞬时故障，只显示错误并退避重试，绝不销毁缓存。
   * @param {unknown} err retain 同步抛错或 ref.ready 拒绝原因。
   * @returns {{kind:'stale'|'transient', code:string, message:string}} 分级结果。
   */
  function classifyRetainFailure(err) {
    const code = errorCodeOf(err);
    const message = String(err?.message || err || '会话不可用');
    if (STALE_SESSION_CODES.has(code)) return { kind: 'stale', code, message };
    // 1. 无码但语义明确指向「会话不存在/已被清理」时才按 stale 处理。
    if (!code && /unknown session|not found|已被清理|已不存在/i.test(message)) {
      return { kind: 'stale', code: 'session/not-found', message };
    }
    if (!code && /archived/i.test(message)) return { kind: 'stale', code: 'session/archived', message };
    // 2. 其余（含未识别异常）一律按瞬时故障处理，宁可提示重试也不误删用户的会话缓存。
    return { kind: 'transient', code: code || 'session/retain-failed', message };
  }

  /**
   * 按指数退避安排一次 retain 重试；达到上限后保留错误态与手动重试入口。
   * @param {string} sid 目标秘书会话 ID（仅用于日志语义，重试时重新读取当前状态）。
   * @param {{code:string,message:string}} reason 失败原因。
   * @returns {void}
   */
  function scheduleRetainRetry(sid, reason) {
    clearRetryTimer();
    retryAttempt += 1;
    if (retryAttempt > RETRY_MAX_ATTEMPTS) {
      setState({
        secretaryError: { code: reason.code, message: `${reason.message}（已重试 ${RETRY_MAX_ATTEMPTS} 次）`, retryable: true },
      });
      return;
    }
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * (2 ** (retryAttempt - 1)));
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (state.secretarySessionId !== sid) return;
      syncSecretaryRetention({ force: true });
    }, delay);
  }

  /**
   * 判定为确定性失效（会话不存在/已归档）后才清缓存并重建，最多尝试两次，避免死循环。
   * @param {string} sid 失效的会话 ID。
   * @param {{code:string,message:string}} reason 失败原因。
   * @returns {void}
   */
  function healStaleSecretary(sid, reason) {
    if (!sid) return;
    healAttempts += 1;
    releaseSecretaryRetention();
    // 1. 连续重建仍失败：保留错误态交给主人决定，绝不无限清缓存。
    if (healAttempts > 2) {
      setState({
        secretaryError: { code: reason?.code || 'session/not-found', message: `${reason?.message || '会话不存在'}（已重建 2 次仍失败）`, retryable: true },
      });
      return;
    }
    writeCachedSecretaryId(null);
    setState({ secretarySessionId: null, secretaryError: null });
    void ensureSecretary(false).catch(() => {});
  }

  /**
   * retain 失败的统一出口：确定性失效走 heal，瞬时故障只提示 + 退避重试。
   * @param {unknown} err 原始异常。
   * @param {string} sid 目标会话 ID。
   * @param {AbortController|null} ac 本次 retain 的取消器（已 abort 的失败直接忽略）。
   * @param {object} ctx 失败上下文：listReady 目录是否已就绪、ref 失败的引用。
   * @returns {void}
   */
  function handleRetainFailure(err, sid, ac, ctx = {}) {
    if (ac?.signal?.aborted) return;
    const reason = classifyRetainFailure(err);
    if (reason.kind === 'stale' && (ctx.listReady || reason.code === 'session/archived')) {
      healStaleSecretary(sid, reason);
      return;
    }
    // 1. 瞬时故障：释放本次引用但保留 localStorage 缓存与 secretarySessionId，界面给重试入口。
    releaseSecretaryRetention();
    setState({ secretaryError: { code: reason.code, message: reason.message, retryable: true } });
    scheduleRetainRetry(sid, reason);
  }

  /**
   * 插件级常驻保活秘书会话引用：
   * 1. 切出再切进总经办/御书房面板时不再 release/重拉历史，直接毫秒复用已保留的 SessionReference；
   * 2. 目录还在 pending 且尚未包含目标 sessionId 时先静候列表回调，避免把“目录未到”误判成“会话失效”；
   * 3. 防重入：retain() 返回前宿主会同步通知 list 订阅者，retainSyncing/pendingSid 必须提前占位。
   * @param {{force?:boolean}} [opts] force=true 时忽略「已持有同 sid 引用」的快速返回（重试用）。
   * @returns {void}
   */
  function syncSecretaryRetention(opts = {}) {
    // 1. 重入闸门：retain() 内部同步 publishRetention → list.set → 订阅回调再次进入本函数。
    if (retainSyncing) return;
    const sid = state.secretarySessionId;
    if (!sid || !hostSessions || typeof hostSessions.retain !== 'function') {
      if (retainedRef) releaseSecretaryRetention();
      return;
    }
    if (!opts.force && ((retainedRef && retainedSid === sid) || pendingSid === sid)) return;
    const listSnap = hostSessions.list?.getSnapshot?.();
    const hasInList = Boolean(listSnap?.byId?.[sid]);
    const listReady = listSnap?.phase === 'ready';
    if (listSnap && !hasInList && !listReady && !opts.force) {
      // DSH 客户端会话目录仍在首屏拉取中，暂缓 retain，等 sessions.list 订阅通知后再挂载。
      return;
    }
    retainSyncing = true;
    pendingSid = sid;
    let ac = null;
    try {
      // 2. 先释放旧引用（同 sid 的 pendingSid 占位不受影响），再在 retain() 之前完成所有可能触发重入的赋值。
      releaseSecretaryRetention();
      ac = new AbortController();
      retainAbort = ac;
      const ref = hostSessions.retain(sid, { source: 'neigeWorkbench', signal: ac.signal });
      retainedSid = sid;
      retainedRef = ref;
      setState({ secretarySessionRef: ref, secretaryError: null });
      try {
        const sessFace = ref?.binding?.session;
        if (typeof sessFace?.subscribe === 'function') {
          sessionSnapUnsub = sessFace.subscribe(() => syncSecretaryBusy());
        }
      } catch { /* 忽略不支持 subscribe 的桩对象 */ }
      syncSecretaryBusy();
      // 3. 引用就绪：清零退避计数；失败：按错误码分级处理。
      if (ref && typeof ref.ready?.then === 'function') {
        Promise.resolve(ref.ready).then(() => {
          if (ac.signal.aborted || retainedRef !== ref) return;
          retryAttempt = 0;
          healAttempts = 0;
          if (state.secretaryError) setState({ secretaryError: null });
        }).catch((err) => {
          if (ac.signal.aborted || retainedRef !== ref) return;
          handleRetainFailure(err, sid, ac, { listReady: true, ref });
        });
      }
    } catch (err) {
      handleRetainFailure(err, sid, ac, { listReady });
    } finally {
      pendingSid = null;
      retainSyncing = false;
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

  /**
   * 建立 SSE 长连接：服务端建连后只推增量（delta），全量由首屏 /snapshot（gzip）承担。
   * @returns {void}
   */
  function connectEvents() {
    if (!started || eventSource || typeof EventSource === 'undefined') return;
    try {
      const es = new EventSource('/api/neige/events?full=0');
      eventSource = es;
      es.addEventListener('snapshot', (ev) => {
        if (!started) return;
        try { applySnapshot(JSON.parse(ev.data)); } catch { /* 忽略畸形帧 */ }
      });
      es.addEventListener('delta', (ev) => {
        if (!started) return;
        try { applyDelta(JSON.parse(ev.data)); } catch { /* 忽略畸形帧 */ }
      });
      es.onerror = () => {
        try { es.close(); } catch { /* 忽略 */ }
        if (eventSource === es) eventSource = null;
        clearTimeout(reconnectTimer);
        if (!started) return;
        reconnectTimer = setTimeout(() => {
          if (!started) return;
          void fetchSnapshot().then((data) => applySnapshot(data, { force: true })).catch(() => {});
          connectEvents();
        }, 2500);
      };
    } catch { /* 离线兜底 */ }
  }

  /**
   * 暂停推流但保留本地快照：面板卸载或页面隐藏时调用，绝不后台空转长连接。
   * @returns {void}
   */
  function pauseStream() {
    started = false;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (eventSource) {
      try { eventSource.close(); } catch { /* 忽略关闭异常 */ }
      eventSource = null;
    }
  }

  /**
   * 绑定页面可见性：隐藏即暂停推流，恢复可见且面板仍挂载时自动续接。
   * @returns {void}
   */
  function bindVisibility() {
    if (visibilityBound || typeof document === 'undefined') return;
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) pauseStream();
      else if (mounted) void start();
    });
  }

  /**
   * 停止共享 store：关闭 SSE 长连接并清理重连/Toast/重试定时器（插件热重载卸载时调用，杜绝连接泄露）。
   * @returns {void}
   */
  function stop() {
    // 1. 置停机标志，阻止任何在途回调重新建连。
    mounted = false;
    pauseStream();
    clearTimeout(toastTimer);
    toastTimer = null;
    clearRetryTimer();
    // 2. 取消会话目录订阅并释放常驻秘书会话引用。
    if (sessionsListUnsub) {
      try { sessionsListUnsub(); } catch { /* 忽略 */ }
      sessionsListUnsub = null;
    }
    hostSessions = null;
    releaseSecretaryRetention();
  }

  /**
   * 面板卸载时调用：只暂停推流并标记未挂载，保留快照与会话引用，下次打开秒开。
   * @returns {void}
   */
  function deactivate() {
    mounted = false;
    pauseStream();
  }

  /**
   * 激活面板：面板挂载时调用；已有快照时直接续接推流，否则先拉首屏快照。
   * @returns {Promise<void>} 首屏快照就绪或失败后完成。
   */
  async function start() {
    mounted = true;
    bindVisibility();
    if (started) return;
    if (state.snapshot && !state.error) {
      started = true;
      connectEvents();
      return;
    }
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

  /**
   * 手动重试秘书会话挂载：清零退避计数，强制重新 retain；无会话 ID 时重新 ensure。
   * @returns {void}
   */
  function retrySecretary() {
    clearRetryTimer();
    retryAttempt = 0;
    healAttempts = 0;
    setState({ secretaryError: null });
    if (!state.secretarySessionId) {
      void ensureSecretary(false).catch(() => {});
      return;
    }
    syncSecretaryRetention({ force: true });
  }

  /**
   * 首屏快照的一次性拉取（不建立 SSE）：设置页/弹窗等非主面板组件也能读到账本，
   * 但长连接只在工作台面板挂载时才开启。
   * @returns {Promise<void>} 快照就绪或失败后完成。
   */
  async function ensureSnapshot() {
    if (state.snapshot || bootstrapInflight) return bootstrapInflight;
    bootstrapInflight = fetchSnapshot().then((data) => applySnapshot(data)).catch(() => {}).finally(() => {
      bootstrapInflight = null;
    });
    return bootstrapInflight;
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
        retryAttempt = 0;
        healAttempts = 0;
        setState({ secretarySessionId: sid, secretaryLoading: false, secretaryError: null });
        if (sid && hostSessions && !hostSessions.list?.getSnapshot?.()?.byId?.[sid] && typeof hostSessions.refresh === 'function') {
          // 新建或刚恢复的秘书会话若尚未进客户端目录，主动拉一次 list 以便立即 retain。
          void Promise.resolve(hostSessions.refresh()).then(() => syncSecretaryRetention({ force: true })).catch(() => {});
        } else {
          syncSecretaryRetention({ force: true });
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
    subscribe, getState, start, stop, deactivate, refresh, act, ensureSecretary, retrySecretary,
    ensureSnapshot, clearCachedSecretary, attachSessions, officeName,
    toast: showToast, openEditor, openCleanup, openSettings, closeModal,
    openPreview, selectPreviewTab, closePreviewTab, closePreviewDock, togglePreviewDock, togglePreviewFullscreen, reloadPreviewTab,
  };
})();

NeigeClient.useNeige = function useNeige() {
  const [, tick] = useState(0);
  useEffect(() => {
    const unsub = NeigeClient.store.subscribe(() => tick((n) => n + 1));
    // 只拉一次性首屏快照（不建 SSE）：设置页/弹窗等非主面板组件也可读到账本；
    // 实时推流由工作台面板挂载时开启、卸载/隐藏即暂停。
    void NeigeClient.store.ensureSnapshot();
    return unsub;
  }, []);
  const s = NeigeClient.store.getState();
  return {
    ...s,
    act: NeigeClient.store.act,
    refresh: NeigeClient.store.refresh,
    ensureSecretary: NeigeClient.store.ensureSecretary,
    retrySecretary: NeigeClient.store.retrySecretary,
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
