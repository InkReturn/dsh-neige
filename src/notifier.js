/**
 * 首辅分情况反向通知引擎：
 * - 首辅正有未回答的原生 ask_user_question：完全静默攒箱，绝不冲掉用户正在看的弹窗；
 * - 首辅正在任务中（agent.status === 'running'）：不打断不抢麦，经 agent.inject() 轻递纸条；
 * - 首辅空闲（agent.status !== 'running'）：5 秒防抖合批，经 agent.followup() 主动发 1 条精炼简报
 *   （可自动联动 dsh-notify-me 通知离开电脑/玩手机的用户）；
 * - 防刷屏双护栏：① 正常完赛若仍有其他 Worker 在跑则静默等待全批完赛（卡点/报错不等）；
 *   ② 上一条自动简报用户未回（未读态）时，普通完赛不再连发，仅紧急卡点/全批终结在冷却窗后才补报。
 */
import { randomUUID } from 'node:crypto';

const DEFAULT_DEBOUNCE_MS = 5000;
const DEFAULT_COOLDOWN_MS = 60_000;

/**
 * 创建首辅分情况反向通知调度器。
 * @param {object} ctx DSH Cordis 上下文（用于读取 agents 与 sessionProjections 服务）。
 * @param {object} store 内阁账本 Store（用于读取 settings.autoNotify 与当前活跃 Worker 数量）。
 * @param {object} secretaryManager 专属秘书管理器（提供当前首辅 sessionId）。
 * @param {object} [options] 可选调优参数：debounceMs 防抖毫秒（默认 5000），cooldownMs 未读紧急冷却毫秒（默认 60000）。
 * @returns {{notify:Function,markUserInteracted:Function,flushNow:Function,getState:Function,dispose:Function}}
 */
export function createSecretaryNotifier(ctx, store, secretaryManager, options = {}) {
  const debounceMs = Math.max(10, Number(options.debounceMs) || DEFAULT_DEBOUNCE_MS);
  const cooldownMs = Math.max(100, Number(options.cooldownMs) || DEFAULT_COOLDOWN_MS);
  const pendingEvents = [];
  // 有界汇报信箱：保存最近未确认的后台 Worker 上报事件（即使已 flush 推送，仍可供 neige_check_notifications 工具查询与 ack）。
  const inboxEvents = [];
  const MAX_INBOX_EVENTS = 30;
  let debounceTimer = null;
  let unreadAutoBriefing = false;
  let lastAutoNotifyAt = 0;
  let disposed = false;

  /**
   * 构造非人类来源的 DSH 通知消息（与 DSH 原生 subagent/team 通知一致）：
   * - 使用 producer-owned `source.kind`（非 `user`），避免在聊天界面渲染成“用户发出的气泡”；
   * - `form: 'notice'` + `summary` 供 DSH Chat 在折叠态直接展示单行摘要，点击可展开正文；
   * - `kind: 'team-message'` 在 DSH `turn-trigger.ts` 中原生识别为团队消息通知卡片（折叠态+团队图标），
   *   而 `agent.inject()` 投递时渲染为「上下文注入」单行折叠条而非用户气泡。
   * @param {string} text 发送给首辅的简短事件汇总正文。
   * @param {Array<object>} [events] 本批事件（用于提取单行折叠 summary）。
   * @returns {object} DSH UserMessage 对象。
   */
  function makeNotifyMessage(text, events = []) {
    const first = events[0];
    const kindTag = {
      completed: '已完成',
      handoff: '待交接',
      coordination: '跨Worker协同',
      recovery: '故障待接手',
      circuit_break: '熔断止损',
      takeover: '用户转交',
      advance: '推进待办',
      decision: '待拍板',
      error: '执行异常',
    }[first?.kind] || '编队进展';
    const rawSummary = events.length > 1
      ? `后台编队 ${events.length} 项进展（含「${first?.title || first?.taskId || kindTag}」）`
      : `[${kindTag}] ${first?.title || first?.taskId || '后台编队通知'}`;
    const summary = rawSummary.length > 110 ? `${rawSummary.slice(0, 109)}…` : rawSummary;
    return {
      role: 'user',
      id: `neige-notify-${randomUUID()}`,
      content: [{ type: 'text', text }],
      source: {
        kind: 'team-message',
        form: 'notice',
        summary,
      },
    };
  }

  /**
   * 检查首辅当前是否正挂着未回答的原生 ask_user_question。
   * @param {object} agent 首辅 live Agent 实例。
   * @returns {boolean} 存在开放/待续问题时返回 true。
   */
  function hasOpenUserQuestion(agent) {
    try {
      const projections = ctx.get?.('sessionProjections');
      const view = projections?.get?.(agent.session, 'userQuestions')
        ?? agent.session?.projections?.get?.('userQuestions');
      return Array.isArray(view?.active) && view.active.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * 把待呈报队列压缩成简洁、低 Token 的结构化文本。
   * @param {Array<object>} events 本批待呈报事件列表。
   * @param {boolean} isInject 是否为任务中轻递纸条模式。
   * @returns {string} 发给首辅的文本正文。
   */
  function formatBatchText(events, isInject) {
    const kindLabel = {
      completed: '已完成',
      handoff: '已完赛·待交接下游',
      coordination: '请求跨Worker协同',
      recovery: '执行中断/故障·请直接接手重排',
      circuit_break: '触发防跑飞熔断·请先排查根因',
      takeover: '用户转交·请立即接手安排',
      advance: '用户点选推进·请立即引导解决并清栈',
      decision: '卡点待拍板',
      error: '异常/中断',
    };
    const lines = events.map(ev => {
      const tag = kindLabel[ev.kind] || ev.kind;
      const prefix = ev.entityKind === 'requirement' ? '[需求] ' : '';
      const idPart = ev.taskId ? ` (${ev.taskId}${ev.runId ? ` / ${ev.runId}` : ''})` : '';
      const brief = ev.summary ? `：${String(ev.summary).replace(/\s+/g, ' ').slice(0, 180)}` : '';
      return `- [${tag}] ${prefix}${ev.title || ev.taskId}${idPart}${brief}`;
    });
    if (isInject) {
      return `[后台编队动态（静默入箱，不打断当前话题；按需调 neige_check_notifications / neige_inspect_run 查详情）]\n${lines.join('\n')}`;
    }
    const hasAdvance = events.some(ev => ev.kind === 'advance');
    const hasTakeoverOrRecovery = events.some(ev => ev.kind === 'recovery' || ev.kind === 'takeover');
    const hasCircuitBreak = events.some(ev => ev.kind === 'circuit_break');
    const hasCoordOrHandoff = events.some(ev => ev.kind === 'handoff' || ev.kind === 'coordination');
    const hasDecision = events.some(ev => ev.kind === 'decision');
    const instruction = hasAdvance
      ? '用户从右侧待办栈主动点选推进此项。请立即在对话中带用户把这一项推进完结并移出待办栈：若是「待整单验收」需求，简述切片结果并用 ask_user_question 请用户确认调用 neige_manage_requirement(verify, pass=true)；若是「待拆分」需求，列出切片请用户确认 confirmShaping；若是「待验收/待拍板」任务，直接给出结论与选项。解决完本项后，若待办栈还有下一项，顺带提一句可继续推进。'
      : hasDecision
        ? '以上包含 Worker 抛出的待拍板问题，可调 neige_check_notifications 取完整选项。请在当前话题自然收口后用原生 ask_user_question 转呈用户，回答后调 neige_resolve_decision 落给 Worker；严禁替答、漏报或让用户自己进 Worker 会话。'
        : hasCircuitBreak
          ? '以上 Worker 触发了防跑飞熔断（工具缺失或重复死循环）。请先调 neige_inspect_run 排查根因并收窄范围后再决定重派，切勿原样盲目重派；需业务确认时再用 ask_user_question 请示用户。'
          : hasTakeoverOrRecovery
            ? '以上属于执行层中断/报错/额度不足或用户交办重排，请直接由你接手处理（优先调 neige_switch_run_model 原地换可用模型续跑，或调 neige_dispatch_task 重派），确认跑起来后再简短同步用户；严禁让用户自己去点「重派」按钮。'
            : hasCoordOrHandoff
              ? '若属于用户已授权的串联交接或跨 Worker 协同，直接调 neige_steer_run / neige_dispatch_task 接力并简短同步用户；超出原授权则用 ask_user_question 请示。'
              : '请按需调 neige_inspect_run 核对关键产物后，用 3～5 句话简洁汇报核心结论与下一步建议；若上方待办栈 #1 仍有待用户终签/拍板的事项，可在末尾顺带提醒一句，汇报完立即结束本回合。';
    return [
      '[后台编队来件]',
      ...lines,
      instruction,
    ].join('\n');
  }

  /**
   * 尝试按首辅当前状态分流投递已攒下的后台事件。
   * @returns {{delivered:boolean,mode?:string,reason?:string,count:number}} 本次尝试的结果。
   */
  function flushNow() {
    // 1. 清理定时器并校验开关与空队列。
    clearTimeout(debounceTimer);
    debounceTimer = null;
    if (disposed || pendingEvents.length === 0) return { delivered: false, reason: 'empty', count: 0 };
    const state = store.getState?.();
    if (state?.settings?.autoNotify === false) {
      pendingEvents.length = 0;
      return { delivered: false, reason: 'disabled', count: 0 };
    }

    // 2. 获取首辅实时 Agent；未启动时保留在队列/上下文中，等用户进入御书房自动感知。
    const secId = secretaryManager?.getInfo?.()?.sessionId;
    const agents = ctx.get?.('agents') ?? ctx.agents;
    const live = secId ? agents?.get?.(secId) : null;
    const agent = live?.agent ?? live;
    if (!agent) return { delivered: false, reason: 'secretary-offline', count: pendingEvents.length };

    // 3. 情况 3：首辅正弹着原生 ask_user_question 等用户点选 → 绝对静默，不冲掉弹窗。
    if (hasOpenUserQuestion(agent)) {
      return { delivered: false, reason: 'waiting-user-question', count: pendingEvents.length };
    }

    // 4. 情况 2：首辅正在任务中（running）→ 绝不抢麦另开回合，仅用 inject 轻递纸条（折叠态上下文行，不冒充用户气泡）。
    if (agent.status === 'running') {
      if (typeof agent.inject === 'function') {
        const batch = pendingEvents.splice(0);
        for (const ev of batch) {
          const inBox = inboxEvents.find(item => item.id === ev.id);
          if (inBox) inBox.delivered = true;
        }
        agent.inject(makeNotifyMessage(formatBatchText(batch, true), batch));
        return { delivered: true, mode: 'inject', count: batch.length };
      }
      return { delivered: false, reason: 'running-no-inject', count: pendingEvents.length };
    }

    // 5. 情况 1：首辅空闲（idle），判断是否满足唤醒条件（防骚扰 + 未读冷却护栏；交接/协同/故障接手/用户主动推进不等全批）。
    //    decision（Worker 提问）尊重用户节奏：不跳过冷却、不抢麦，等用户处理完当前事项后再呈报。
    const hasImmediate = pendingEvents.some(ev => ['error', 'recovery', 'circuit_break', 'takeover', 'advance', 'handoff', 'coordination'].includes(ev.kind));
    const hasAutoHandle = pendingEvents.some(ev => ['handoff', 'coordination', 'recovery', 'circuit_break', 'takeover', 'advance'].includes(ev.kind));
    const hasTakeover = pendingEvents.some(ev => ev.kind === 'takeover' || ev.kind === 'advance');
    const stillRunning = (state?.runs || []).some(r => !r.simulated && !r.archived && r.status === 'running');
    if (!hasImmediate && stillRunning) {
      // 仍有同批 Worker 在跑且无卡点/报错/交接，静默等全批跑完再统一汇报。
      return { delivered: false, reason: 'batch-still-running', count: pendingEvents.length };
    }
    if (unreadAutoBriefing && !hasAutoHandle) {
      const elapsed = Date.now() - lastAutoNotifyAt;
      if (elapsed < cooldownMs) {
        return { delivered: false, reason: 'unread-cooldown', count: pendingEvents.length };
      }
    }

    // 6. 唤醒首辅发出 1 条精炼合批简报或自主接手调度（会自然联动 DSH 通知提醒离开电脑的用户）。
    if (typeof agent.followup !== 'function') {
      return { delivered: false, reason: 'no-followup', count: pendingEvents.length };
    }
    const batch = pendingEvents.splice(0);
    for (const ev of batch) {
      const inBox = inboxEvents.find(item => item.id === ev.id);
      if (inBox) inBox.delivered = true;
    }
    agent.followup(makeNotifyMessage(formatBatchText(batch, false), batch));
    if (!hasTakeover) {
      unreadAutoBriefing = true;
      lastAutoNotifyAt = Date.now();
    }
    return { delivered: true, mode: 'followup', count: batch.length };
  }

  /**
   * 登记一条后台 Worker 关键事件，按防抖窗口合并后决定是否通知首辅。
   * @param {{kind:'completed'|'handoff'|'coordination'|'recovery'|'circuit_break'|'takeover'|'decision'|'error',taskId:string,runId?:string,title?:string,summary?:string}} event 事件载荷。
   * @returns {void}
   */
  function notify(event) {
    // 1. 卸载或关闭自动通知时直接跳过（用户主动点击「交首辅接手」takeover 不受 autoNotify 关闭限制）。
    if (disposed || !event?.kind) return;
    if (event.kind !== 'takeover' && store.getState?.()?.settings?.autoNotify === false) return;
    // 2. 按 taskId+kind 去重覆盖，同步写入待投递队列与持久汇报信箱（供工具查询与确认）。
    const entry = {
      id: `ev-${randomUUID().slice(0, 8)}`,
      kind: event.kind,
      taskId: event.taskId,
      runId: event.runId || null,
      title: event.title || event.taskId,
      summary: event.summary || '',
      at: Date.now(),
      delivered: false,
    };
    const idx = pendingEvents.findIndex(item => item.taskId === event.taskId && item.kind === event.kind);
    if (idx >= 0) pendingEvents[idx] = entry;
    else pendingEvents.push(entry);
    const boxIdx = inboxEvents.findIndex(item => item.taskId === event.taskId && item.kind === event.kind);
    if (boxIdx >= 0) inboxEvents[boxIdx] = { ...entry };
    else {
      inboxEvents.push({ ...entry });
      if (inboxEvents.length > MAX_INBOX_EVENTS) inboxEvents.splice(0, inboxEvents.length - MAX_INBOX_EVENTS);
    }
    // 3. 启动或重置防抖计时器（5 秒内同批多事件合为 1 条）。
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { try { flushNow(); } catch { /* 忽略通知异常 */ } }, debounceMs);
    debounceTimer.unref?.();
  }

  /**
   * 首辅会话刚上线或重载补挂完成时调用：若队列中已有重启对账攒下的待接手事项，延迟短暂窗口后自动交付首辅。
   * @returns {void}
   */
  function onSecretaryReady() {
    if (disposed || pendingEvents.length === 0 || debounceTimer) return;
    debounceTimer = setTimeout(() => { try { flushNow(); } catch { /* 忽略通知异常 */ } }, Math.min(debounceMs, 1500));
    debounceTimer.unref?.();
  }

  /**
   * 由用户在界面显式点击「交首辅接手」或「推进」：立即把指定任务/需求推给首辅处理（不受防抖与未读冷却阻拦）。
   * @param {{taskId:string,runId?:string|null,kind?:'takeover'|'advance',entityKind?:'task'|'requirement',title?:string,summary?:string}} event 转交事项载荷。
   * @returns {{delivered:boolean,mode?:string,reason?:string,count:number}} 投递结果。
   */
  function requestTakeover(event) {
    if (disposed || !event?.taskId) return { delivered: false, reason: 'invalid', count: 0 };
    unreadAutoBriefing = false;
    const kind = event.kind === 'advance' ? 'advance' : 'takeover';
    const entry = {
      id: `ev-${randomUUID().slice(0, 8)}`,
      kind,
      entityKind: event.entityKind === 'requirement' ? 'requirement' : 'task',
      taskId: event.taskId,
      runId: event.runId || null,
      title: event.title || event.taskId,
      summary: event.summary || (kind === 'advance' ? '用户点选推进此项待办' : '请直接接手重新安排或推进此事项'),
      at: Date.now(),
      delivered: false,
    };
    pendingEvents.push(entry);
    inboxEvents.push({ ...entry });
    if (inboxEvents.length > MAX_INBOX_EVENTS) inboxEvents.splice(0, inboxEvents.length - MAX_INBOX_EVENTS);
    return flushNow();
  }

  /**
   * 收到真实人工消息时解除未读熔断并清空已过时待报项，恢复正常主动呈报节奏。
   * @param {string} [messageId] 用户消息 ID；neige-notify- 前缀的系统自发消息不计为人工互动。
   * @returns {void}
   */
  function markUserInteracted(messageId = '') {
    if (String(messageId).startsWith('neige-notify-')) return;
    unreadAutoBriefing = false;
    pendingEvents.length = 0;
  }

  /**
   * 只读读取汇报信箱中所有未确认的后台事件（含已推送但尚未 ack 的条目），供 neige_check_notifications 工具调用。
   * @returns {Array<object>} 当前未确认事件副本。
   */
  function peekPending() {
    return inboxEvents.map(ev => ({ ...ev }));
  }

  /**
   * 确认已阅指定事件（或清空整个汇报信箱），供首辅处理完后台汇报后显式消警。
   * @param {string[]|true} [ids] 要确认的事件 ID 列表；传 true 时清空全部已阅项。
   * @returns {number} 本次确认并移出信箱的事件条数。
   */
  function ackEvents(ids = true) {
    if (ids === true) {
      const n = inboxEvents.length;
      inboxEvents.length = 0;
      pendingEvents.length = 0;
      return n;
    }
    if (!Array.isArray(ids) || ids.length === 0) return 0;
    const idSet = new Set(ids.map(String));
    const before = inboxEvents.length;
    for (let i = inboxEvents.length - 1; i >= 0; i -= 1) {
      if (idSet.has(inboxEvents[i].id)) inboxEvents.splice(i, 1);
    }
    for (let i = pendingEvents.length - 1; i >= 0; i -= 1) {
      if (idSet.has(pendingEvents[i].id)) pendingEvents.splice(i, 1);
    }
    return before - inboxEvents.length;
  }

  /**
   * 卸载调度器并清理未触发的定时器。
   * @returns {void}
   */
  function dispose() {
    disposed = true;
    clearTimeout(debounceTimer);
    debounceTimer = null;
    pendingEvents.length = 0;
    inboxEvents.length = 0;
  }

  return {
    notify,
    onSecretaryReady,
    requestTakeover,
    markUserInteracted,
    flushNow,
    peekPending,
    ackEvents,
    getState: () => ({
      pendingCount: pendingEvents.length,
      inboxCount: inboxEvents.length,
      unreadAutoBriefing,
      lastAutoNotifyAt,
    }),
    dispose,
  };
}
