/**
 * 首辅分情况反向通知引擎：
 * - 首辅正有未回答的原生 ask_user_question：静默攒箱并自动定时复检，绝不冲掉用户正在看的弹窗，弹窗结束后自动补推；
 * - 首辅正在任务中（agent.status === 'running'）：不打断不抢麦，经 agent.inject() 轻递纸条；
 * - 首辅空闲（agent.status !== 'running'）：5 秒防抖合批，经 agent.followup() 主动发 1 条精炼简报
 *   （不再因为仍有其他长耗时 Worker 在跑就死等扣押先完赛的汇报或待拍板请求）；
 * - 防刷屏与防丢双护栏：① 5 秒内连续完赛/上报自动合为 1 条；
 *   ② 未读冷却窗内普通完赛暂缓，并在冷却到期后自动重排定时器补发（绝不永久滞留）；
 *   ③ 真实人工交互只解除冷却并触发补发，绝不清空尚未送达的待报队列。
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
  // 秘书主动呼叫/反问提醒态（供像素殿跳/挥手演出与顶栏/侧栏提醒条共享），人工发消息或点消警后自动清零。
  let attention = null;
  const attentionListeners = new Set();

  function emitAttentionChange() {
    for (const fn of [...attentionListeners]) {
      try { fn(attention); } catch { /* 隔离单监听者异常 */ }
    }
  }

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
      discuss_todo: '商议开工',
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
   * 提取首辅当前挂起的原生 ask_user_question 首条问题摘要（若有）。
   * @param {object} agent 首辅 live Agent 实例。
   * @returns {{active:boolean,summary:string,count:number}} 开放问题状态与摘要。
   */
  function inspectOpenUserQuestion(agent) {
    try {
      const projections = ctx.get?.('sessionProjections');
      const view = projections?.get?.(agent?.session, 'userQuestions')
        ?? agent?.session?.projections?.get?.('userQuestions');
      const active = Array.isArray(view?.active) ? view.active : [];
      if (active.length === 0) return { active: false, summary: '', count: 0 };
      const first = active[0];
      const qList = Array.isArray(first?.questions) ? first.questions : [];
      const firstQ = qList[0];
      const text = String(firstQ?.question || firstQ?.header || first?.title || first?.prompt || '').replace(/\s+/g, ' ').trim();
      return {
        active: true,
        summary: text ? (text.length > 64 ? `${text.slice(0, 63)}…` : text) : '有待确认选项，请在对话中拍板',
        count: active.length,
      };
    } catch {
      return { active: false, summary: '', count: 0 };
    }
  }

  /**
   * 检查首辅当前是否正挂着未回答的原生 ask_user_question。
   * @param {object} agent 首辅 live Agent 实例。
   * @returns {boolean} 存在开放/待续问题时返回 true。
   */
  function hasOpenUserQuestion(agent) {
    return inspectOpenUserQuestion(agent).active;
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
      discuss_todo: '待开工任务·请先与用户商议确认后再派发',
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
    const hasDiscussTodo = events.some(ev => ev.kind === 'discuss_todo');
    const hasTakeoverOrRecovery = events.some(ev => ev.kind === 'recovery' || ev.kind === 'takeover');
    const hasCircuitBreak = events.some(ev => ev.kind === 'circuit_break');
    const hasCoordOrHandoff = events.some(ev => ev.kind === 'handoff' || ev.kind === 'coordination');
    const hasDecision = events.some(ev => ev.kind === 'decision');
    const instruction = hasDiscussTodo
      ? '用户点选了「待开工」任务请你先聊一聊再决定是否开工。请不要未经确认直接派发 Worker！请先简述该任务的目标范围、预计涉及目录/分支与建议模型（可调用 neige_query_ledger 查详情），并用简洁选项或 ask_user_question 请用户拍板确认是否现在派发、或先调整范围。'
      : hasAdvance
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
   * 为尚未送达的队列重排补发定时器，避免命中弹窗静默或未读冷却后事件永久滞留队列。
   * @param {number} delayMs 延迟毫秒数（至少 20ms）。
   * @returns {void}
   */
  function scheduleRetry(delayMs) {
    if (disposed || pendingEvents.length === 0) return;
    clearTimeout(debounceTimer);
    const wait = Math.max(20, Math.ceil(Number(delayMs) || debounceMs));
    debounceTimer = setTimeout(() => { try { flushNow(); } catch { /* 忽略通知异常 */ } }, wait);
    debounceTimer.unref?.();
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
    const hasExplicitTakeover = pendingEvents.some(ev => ev.kind === 'takeover' || ev.kind === 'advance' || ev.kind === 'discuss_todo');
    if (state?.settings?.autoNotify === false && !hasExplicitTakeover) {
      pendingEvents.length = 0;
      return { delivered: false, reason: 'disabled', count: 0 };
    }

    // 2. 获取首辅实时 Agent；未启动时保留在队列/上下文中，等用户进入御书房自动感知。
    const secId = secretaryManager?.getInfo?.()?.sessionId;
    const agents = ctx.get?.('agents') ?? ctx.agents;
    const live = secId ? agents?.get?.(secId) : null;
    const agent = live?.agent ?? live;
    if (!agent) return { delivered: false, reason: 'secretary-offline', count: pendingEvents.length };

    // 3. 情况 3：首辅正弹着原生 ask_user_question 等用户点选 → 绝对静默并定时复检，弹窗结束后自动补推。
    if (hasOpenUserQuestion(agent)) {
      scheduleRetry(Math.max(debounceMs, 2000));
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
      scheduleRetry(Math.max(debounceMs, 1500));
      return { delivered: false, reason: 'running-no-inject', count: pendingEvents.length };
    }

    // 5. 情况 1：首辅空闲（idle），不再因为仍有其他长耗时 Worker 在跑就死等扣押先完赛/待拍板汇报；
    //    仅保留未读冷却护栏防止短时连环刷屏，并在冷却到期后自动重排补推（交接/协同/故障接手/用户点选推进/待拍板优先跳过冷却）。
    const hasBypassCooldown = pendingEvents.some(ev => ['decision', 'handoff', 'coordination', 'recovery', 'circuit_break', 'takeover', 'advance', 'discuss_todo'].includes(ev.kind));
    if (unreadAutoBriefing && !hasBypassCooldown) {
      const elapsed = Date.now() - lastAutoNotifyAt;
      if (elapsed < cooldownMs) {
        scheduleRetry(cooldownMs - elapsed + 20);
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
    if (!hasExplicitTakeover) {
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
    const kind = event.kind === 'discuss_todo' ? 'discuss_todo' : (event.kind === 'advance' ? 'advance' : 'takeover');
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
   * 收到真实人工消息时解除未读熔断并自动消警；若队列中仍有尚未送达的积压汇报则自动安排补推（绝不丢弃未送达通知）。
   * @param {string} [messageId] 用户消息 ID；neige-notify- / neige-handoff- 前缀的系统自发消息不计为人工互动。
   * @returns {void}
   */
  function markUserInteracted(messageId = '') {
    const id = String(messageId || '');
    if (id.startsWith('neige-notify-') || id.startsWith('neige-handoff-')) return;
    unreadAutoBriefing = false;
    if (attention) {
      attention = null;
      emitAttentionChange();
    }
    if (!disposed && pendingEvents.length > 0) {
      scheduleRetry(Math.min(debounceMs, 500));
    }
  }

  /**
   * 秘书轻量主动呼叫用户（非阻塞，无需弹结构化卡片）：驱动像素殿秘书跳/挥手冒泡与顶栏/侧栏醒目提醒。
   * @param {{message:string,gesture?:'wave'|'jump'|'urgent',kind?:'ping'|'reply_needed'}} opts 提醒内容与演出动作。
   * @returns {{id:string,kind:string,message:string,gesture:string,at:number}} 生效中的提醒对象。
   */
  function pingUser(opts = {}) {
    const rawMsg = String(opts.message || '').replace(/\s+/g, ' ').trim();
    const message = rawMsg ? (rawMsg.length > 72 ? `${rawMsg.slice(0, 71)}…` : rawMsg) : '有要事商量，请看对话';
    const gesture = ['wave', 'jump', 'urgent'].includes(opts.gesture) ? opts.gesture : 'wave';
    const kind = opts.kind === 'reply_needed' ? 'reply_needed' : 'ping';
    attention = {
      id: `att-${randomUUID().slice(0, 8)}`,
      kind,
      message,
      gesture,
      at: Date.now(),
    };
    emitAttentionChange();
    return { ...attention };
  }

  /**
   * 清除当前秘书呼叫提醒（用户点击已读/回复或发出新消息时触发）。
   * @returns {boolean} 是否确实清除了已有提醒。
   */
  function clearAttention() {
    if (!attention) return false;
    attention = null;
    emitAttentionChange();
    return true;
  }

  /**
   * 读取当前应展示给前端的秘书提醒态：若首辅正挂着未答的原生 ask_user_question，优先合成 question 级强提醒。
   * @returns {{id:string,kind:'question'|'ping'|'reply_needed',message:string,gesture:'wave'|'jump'|'urgent',at:number,questionCount?:number}|null}
   */
  function getAttention() {
    const secId = secretaryManager?.getInfo?.()?.sessionId;
    const agents = ctx.get?.('agents') ?? ctx.agents;
    const live = secId ? agents?.get?.(secId) : null;
    const agent = live?.agent ?? live;
    const openQ = agent ? inspectOpenUserQuestion(agent) : { active: false, summary: '', count: 0 };
    if (openQ.active) {
      return {
        id: attention?.id || `q-${secId || 'sec'}`,
        kind: 'question',
        message: openQ.summary,
        gesture: 'urgent',
        at: attention?.at || Date.now(),
        questionCount: openQ.count,
      };
    }
    return attention ? { ...attention } : null;
  }

  /**
   * 订阅秘书提醒态变化（供 SSE 立即向前端推送）。
   * @param {Function} fn 回调函数。
   * @returns {Function} 退订函数。
   */
  function onAttentionChange(fn) {
    if (typeof fn !== 'function') return () => {};
    attentionListeners.add(fn);
    return () => { attentionListeners.delete(fn); };
  }

  /**
   * 主动通知前端刷新提醒快照（如首辅原生 ask_user_question 弹出/回合结束时触发）。
   * @returns {void}
   */
  function notifyAttentionSync() {
    emitAttentionChange();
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
    attention = null;
    attentionListeners.clear();
  }

  return {
    notify,
    onSecretaryReady,
    requestTakeover,
    markUserInteracted,
    pingUser,
    clearAttention,
    getAttention,
    onAttentionChange,
    notifyAttentionSync,
    flushNow,
    peekPending,
    ackEvents,
    getState: () => ({
      pendingCount: pendingEvents.length,
      inboxCount: inboxEvents.length,
      unreadAutoBriefing,
      lastAutoNotifyAt,
      attention: getAttention(),
    }),
    dispose,
  };
}
