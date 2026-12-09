/**
 * 内阁统一状态机（reducer）：处理栈同步、验收证据门控、33 个 API 动作与 Host 观测回写。
 * 本模块只操作内存账本对象，不做任何持久化与网络调用；落盘由 ledger.js 的串行写链负责。
 */

import {
  TASK_STATUSES,
  DELIVERY_STATUSES,
  PERSONA_PRESETS,
  API_ACTIONS,
  localDateIso,
  dayDiffIso,
  normalizeModelPolicy,
  normalizeWorkerPolicy,
} from './contract.js';
import { computeCleanupPreview, applyCleanup } from './cleanup.js';

// =========================================================================
// 基础查询辅助（内部使用，不导出）
// =========================================================================

/**
 * 按 ID 查找项目实体。
 * @param {object} state 账本状态对象（含 projects 数组）。
 * @param {string} id 项目唯一 ID。
 * @returns {object|undefined} 命中的项目实体；不存在时返回 undefined。
 */
function findProject(state, id) {
  return state.projects.find(item => item.id === id);
}

/**
 * 按 ID 查找任务实体。
 * @param {object} state 账本状态对象（含 tasks 数组）。
 * @param {string} id 任务唯一 ID。
 * @returns {object|undefined} 命中的任务实体；不存在时返回 undefined。
 */
function findTask(state, id) {
  return state.tasks.find(item => item.id === id);
}

/**
 * 按 ID 查找需求实体。
 * @param {object} state 账本状态对象（含 requirements 数组）。
 * @param {string} id 需求唯一 ID。
 * @returns {object|undefined} 命中的需求实体；不存在时返回 undefined。
 */
function findRequirement(state, id) {
  return state.requirements.find(item => item.id === id);
}

/**
 * 按栈引用取业务实体（task / requirement 两类）。
 * @param {object} state 账本状态对象。
 * @param {{kind:string,id:string}|null} ref 栈内对象引用；kind 为 'task' 或 'requirement'。
 * @returns {object|null} 对应实体；引用为空或类型未知时返回 null。
 */
function entityOf(state, ref) {
  if (!ref) return null;
  if (ref.kind === 'requirement') return findRequirement(state, ref.id) || null;
  if (ref.kind === 'task') return findTask(state, ref.id) || null;
  return null;
}

/**
 * 获取任务的全部执行记录（按写入顺序）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @returns {Array<object>} 该任务的 Run 列表（可能为空数组）。
 */
function runsFor(state, taskId) {
  return state.runs.filter(item => item.taskId === taskId);
}

/**
 * 获取任务最近一次执行记录（数组末尾即最新写入）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @returns {object|undefined} 最新 Run；从未执行过时返回 undefined。
 */
function latestRunFor(state, taskId) {
  const list = runsFor(state, taskId);
  return list[list.length - 1];
}

/**
 * 获取任务的活跃执行记录（running 或 paused，取最新一条）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @returns {object|undefined} 活跃 Run；无活跃执行时返回 undefined。
 */
function activeRunFor(state, taskId) {
  const list = runsFor(state, taskId);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].status === 'running' || list[i].status === 'paused') return list[i];
  }
  return undefined;
}

/**
 * 获取任务首个未决 Decision（status='pending'）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @returns {object|undefined} 待定夺记录；没有时返回 undefined。
 */
function decisionFor(state, taskId) {
  return state.decisions.find(item => item.taskId === taskId && item.status === 'pending');
}

/**
 * 获取任务当前最新轮次中投递失败的命令（已启动新轮或已终结的历史失败命令不再干扰当前状态）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @returns {object|undefined} 当前轮次内的 failed 命令；没有时返回 undefined。
 */
function failedCommandFor(state, taskId) {
  const latestRun = latestRunFor(state, taskId);
  for (let i = state.commands.length - 1; i >= 0; i -= 1) {
    const cmd = state.commands[i];
    if (cmd.taskId !== taskId) continue;
    if (latestRun && cmd.runId && cmd.runId !== latestRun.id) continue;
    if (cmd.deliveryStatus === 'failed') return cmd;
    if (cmd.deliveryStatus === 'delivered') return undefined;
  }
  return undefined;
}

/**
 * 将指定任务下历史旧轮未决的 failed 命令与非原生异常 Decision 标为 superseded，消除幽灵红点。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @param {string|null} [keepRunId] 可选保留的当前 Run ID（不传则清理全部非原生旧卡）。
 * @returns {void}
 */
function supersedeStaleTaskBlockers(state, taskId, keepRunId = null) {
  for (const cmd of state.commands) {
    if (cmd.taskId === taskId && cmd.deliveryStatus === 'failed' && (!keepRunId || cmd.runId !== keepRunId)) {
      cmd.deliveryStatus = 'cancelled';
    }
  }
  for (const dec of state.decisions) {
    if (
      dec.taskId === taskId
      && dec.status === 'pending'
      && !dec.nativeQuestionCallId
      && !dec.ledgerOnly
      && (!keepRunId || dec.runId !== keepRunId)
    ) {
      dec.status = 'superseded';
      dec.decidedAt = new Date().toISOString();
    }
  }
}

/**
 * 获取任务最近一条待投递（pending）命令，用于派发幂等防重。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @returns {object|undefined} pending 命令；没有时返回 undefined。
 */
function pendingCommandFor(state, taskId) {
  for (let i = state.commands.length - 1; i >= 0; i -= 1) {
    const cmd = state.commands[i];
    if (cmd.taskId === taskId && cmd.deliveryStatus === 'pending') return cmd;
  }
  return undefined;
}

/**
 * 获取指定任务在指定 Run 下的证据（严格隔离历史打回证据）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @param {string|undefined} runId 执行记录 ID；缺省取最近一次 Run。
 * @returns {Array<object>} 本轮证据列表（可能为空数组）。
 */
function evidenceFor(state, taskId, runId) {
  const rid = runId ?? latestRunFor(state, taskId)?.id;
  return state.evidence.filter(item => item.taskId === taskId && item.runId === rid);
}

/**
 * 解析任务派发时的执行目录 cwd（非 Git 商务任务返回 null）。
 * @param {object} state 账本状态对象。
 * @param {object} taskEntity 任务实体（需 workspaceId / worktreeBranch 字段）。
 * @returns {string|null} 工作区 basePath + worktree 路径；无工作区时为 null。
 */
function resolveCwd(state, taskEntity) {
  // 1. 任务自带显式目录时直接使用（支持盘点/调研等一步直派场景）。
  if (typeof taskEntity.cwd === 'string' && taskEntity.cwd.trim()) {
    return taskEntity.cwd.trim();
  }
  // 2. 任务未绑定工作区（纯商务/外部事项）时不产生目录。
  const ws = state.workspaces.find(w => w.id === taskEntity.workspaceId);
  if (!ws) return null;
  // 3. 明确指定 worktree 分支或工作区默认分支时拼接 worktree 路径，否则直接使用工作区根目录。
  const branch = taskEntity.worktreeBranch || ws.defaultWorktree;
  return branch ? `${ws.basePath}/.agents/worktrees/${branch}` : ws.basePath;
}

/**
 * 归一化执行目录用于同链合并比较（反斜杠统一、去尾斜杠、大小写不敏感，贴合 Windows 语义）。
 * @param {string|null} cwd 待归一化的执行目录绝对路径；空串/null 视为无目录。
 * @returns {string|null} 归一化后的目录串；无有效目录时返回 null。
 */
function normalizeCwdForMerge(cwd) {
  const raw = String(cwd || '').trim();
  if (!raw) return null;
  return raw.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/**
 * 同链迭代合并守卫：按执行目录查找「运行中」或「待验收」的同链任务（同一 cwd 即同一业务对象）。
 * 供秘书一步直派前调用：命中运行中任务时应 steer 原任务原会话续跑，命中待验收任务时必须先验收或打回合并，
 * 避免每轮新建任务导致待验收栈堆积、验收对象漂移与上下文重读浪费 token。
 * @param {object} state 账本状态对象。
 * @param {string|null} cwd 本次派发目标执行目录；为空（纯商务/外部事项）时直接返回 null。
 * @param {string|null} [excludeTaskId] 需排除的任务 ID（对原任务本身再次派发时不把自己当作合并候选）。
 * @returns {{task:object,run:object,mode:'running'|'review'}|null} 命中的同链任务与最新 Run；无命中返回 null。
 */
export function findMergeCandidateForDispatch(state, cwd, excludeTaskId = null) {
  // 1. 归一化目标目录；无目录任务不做同链合并判断。
  const want = normalizeCwdForMerge(cwd);
  if (!want) return null;
  // 2. 按优先级扫描两种模式：运行中（可 steer 续跑）优先于待验收（须先清验收），同模式内取最新创建的任务。
  const modes = [
    { mode: 'running', taskStatuses: ['running'], runStatuses: ['running'] },
    { mode: 'review', taskStatuses: ['review', 'candidate_acceptance'], runStatuses: ['completed'] },
  ];
  for (const { mode, taskStatuses, runStatuses } of modes) {
    let hit = null;
    for (const t of state.tasks) {
      // 2.1 跳过归档任务、显式排除任务与任务状态不匹配者。
      if (t.archived || t.id === excludeTaskId || !taskStatuses.includes(t.status)) continue;
      // 2.2 执行目录不同则不属于同一业务对象（同链以目录为锚）。
      if (normalizeCwdForMerge(resolveCwd(state, t)) !== want) continue;
      // 2.3 校验最新 Run 状态与模式匹配，防止仅凭任务状态误判（如 completed Run 对应 review 任务）。
      const run = latestRunFor(state, t.id);
      if (!run || !runStatuses.includes(run.status)) continue;
      // 2.4 数组顺序即创建顺序，后写者覆盖前者，保证命中最新一条同链任务。
      hit = { task: t, run, mode };
    }
    if (hit) return hit;
  }
  return null;
}

/**
 * 从主处理栈移除某引用（不触碰稍后再看区）。
 * @param {object} state 账本状态对象。
 * @param {string} kind 引用类型 'task' 或 'requirement'。
 * @param {string} id 实体唯一 ID。
 * @returns {void} 原地修改 state.stackOrder。
 */
function removeFromStack(state, kind, id) {
  state.stackOrder = state.stackOrder.filter(ref => !(ref.kind === kind && ref.id === id));
}

/**
 * 生成带业务错误码的 Error（供 store 乐观锁与护栏统一识别）。
 * @param {string} code 机器可读错误码，如 'VERSION_CONFLICT' / 'CWD_CONFLICT'。
 * @param {string} message 面向用户的中文错误说明。
 * @returns {Error} 附带 code 属性的错误对象。
 */
function bizError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * 断言条件成立，否则抛出带 INVALID_ARGUMENT 码的业务错误。
 * @param {boolean} condition 校验条件；false 时抛错。
 * @param {string} message 中文错误说明（直接展示给用户）。
 * @returns {void} 校验通过时无返回。
 */
function ensure(condition, message) {
  if (!condition) throw bizError('INVALID_ARGUMENT', message);
}

// =========================================================================
// 导出：ID 与变更记录
// =========================================================================

/**
 * 生成账本内递增唯一 ID（同时推进 state.nextId）。
 * @param {object} state 账本状态对象（须含数字 nextId 计数器）。
 * @param {string} prefix 实体前缀，如 'task' / 'run' / 'cmd' / 'evt'。
 * @returns {string} 形如 `task-101` 的唯一 ID。
 */
export function uid(state, prefix) {
  // 1. 先自增计数器再拼接，保证同一次 mutate 内多个 ID 不重复。
  state.nextId += 1;
  return `${prefix}-${state.nextId}`;
}

/**
 * 记录一条变更事实：同时写入时间线事件与秘书感知的近期变动队列。
 * @param {object} state 账本状态对象。
 * @param {string} text 变更事实正文（简体中文，一句话）。
 * @returns {void} events 保留最近 80 条、recentChanges 保留最近 8 条，均新事在前。
 */
export function recordChange(state, text) {
  // 1. 写入时间线事件（未读），保留最近 80 条防膨胀。
  const time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  state.events.unshift({ id: uid(state, 'evt'), time, text, read: false });
  state.events = state.events.slice(0, 80);
  // 2. 写入秘书下一轮注入的「近期变动」，保留最近 8 条。
  state.recentChanges.unshift(`${time} ${text}`);
  state.recentChanges = state.recentChanges.slice(0, 8);
}

// =========================================================================
// 导出：处理栈资格判定 / 同步 / 元数据投影
// =========================================================================

/**
 * 判断对象当前是否应当留在「处理栈」中（需要人类处理）。
 * @param {object} state 账本状态对象。
 * @param {{kind:string,id:string}} ref 栈内对象引用。
 * @returns {boolean} true 表示仍需人工处理；已归档、已结项或运行中一律 false。
 */
export function isStackEligible(state, ref) {
  // 1. 读取实体并排除已归档对象。
  const entity = entityOf(state, ref);
  if (!entity || entity.archived) return false;
  // 2. 需求仅 shaping（待拆分）或 candidate_acceptance（待整单验收）需人工处理。
  if (ref.kind === 'requirement') return ['shaping', 'candidate_acceptance'].includes(entity.status);
  // 3. 终态任务（已完成/已取消/已升级）绝不因历史残留命令重新复活入栈。
  if (['done', 'cancelled', 'promoted'].includes(entity.status)) return false;
  // 4. 任务：待定夺/异常/中断/待验收/待补证，或当前轮存在失败/未知投递命令。
  const latestRun = latestRunFor(state, entity.id);
  return ['waiting_decision', 'error', 'interrupted', 'review', 'candidate_acceptance'].includes(entity.status)
    || Boolean(failedCommandFor(state, entity.id))
    || state.commands.some(cmd => cmd.taskId === entity.id && (!latestRun || cmd.runId === latestRun.id) && cmd.deliveryStatus === 'unknown');
}

/**
 * 同步处理栈：保留用户排好的顺序绝不重洗，剔除失效项，新出现的待办/异常自动压入栈尾。
 * @param {object} state 账本状态对象。
 * @returns {Array<{kind:string,id:string}>} 规范化后的真实栈顺序（即 state.stackOrder）。
 */
export function syncStack(state) {
  // 1. 先同步「稍后再看」折叠区：去重并只保留仍然有效的条目，避免已结项残留。
  const laterSeen = new Set();
  state.laterOrder = (state.laterOrder || []).filter(ref => {
    const key = `${ref.kind}:${ref.id}`;
    if (laterSeen.has(key) || !isStackEligible(state, ref)) return false;
    laterSeen.add(key);
    return true;
  });
  // 2. 保留现有主栈原顺序，跳过已放入「稍后再看」的条目，绝不重洗用户顺序。
  const seen = new Set(laterSeen);
  const next = [];
  (state.stackOrder || []).forEach(ref => {
    const key = `${ref.kind}:${ref.id}`;
    if (!seen.has(key) && isStackEligible(state, ref)) { seen.add(key); next.push(ref); }
  });
  // 3. 将账本中新产生的待办/异常自动压入栈尾（不插队，不打断当前栈顶）。
  state.tasks.forEach(item => {
    const key = `task:${item.id}`;
    if (!seen.has(key) && isStackEligible(state, { kind: 'task', id: item.id })) {
      seen.add(key);
      next.push({ kind: 'task', id: item.id });
    }
  });
  state.requirements.forEach(item => {
    const key = `requirement:${item.id}`;
    if (!seen.has(key) && isStackEligible(state, { kind: 'requirement', id: item.id })) {
      seen.add(key);
      next.push({ kind: 'requirement', id: item.id });
    }
  });
  state.stackOrder = next;
  return state.stackOrder;
}

/**
 * 返回栈内对象的分类、徽章与一句话原因（供右栏卡片与上下文注入复用）。
 * @param {object} state 账本状态对象。
 * @param {{kind:string,id:string}} ref 栈内对象引用。
 * @returns {{type:string,badge:string,badgeCls:string,reason:string,projectId:string,title:string,severity:string}} 投影元数据。
 */
export function stackMeta(state, ref) {
  // 1. 需求类元数据：shaping 标待拆分，其余标整单验收。
  if (ref.kind === 'requirement') {
    const req = findRequirement(state, ref.id);
    if (!req) return { type: 'missing', badge: '已删除', badgeCls: '', reason: '对象不存在', projectId: null, title: '(已删除)', severity: 'P2' };
    const isShaping = req.status === 'shaping';
    return {
      type: isShaping ? 'shaping' : 'review',
      badge: isShaping ? '待拆分' : '整单验收',
      badgeCls: isShaping ? 'warn' : 'review',
      reason: isShaping ? `${req.slices.length} 个验收项待确认` : `全部 ${req.slices.length} 个必过项已通过`,
      projectId: req.projectId,
      title: req.title,
      severity: 'P1',
    };
  }
  // 2. 任务类元数据：异常/失败命令优先标红，其次待补证、待验收、中断，最后待定夺。
  const item = findTask(state, ref.id);
  if (!item) return { type: 'missing', badge: '已删除', badgeCls: '', reason: '对象不存在', projectId: null, title: '(已删除)', severity: 'P2' };
  const failedCmd = failedCommandFor(state, item.id);
  const dec = decisionFor(state, item.id);
  if (failedCmd || item.status === 'error') {
    const run = latestRunFor(state, item.id);
    return {
      type: 'error',
      badge: failedCmd ? '指令未送达' : '执行异常',
      badgeCls: 'error',
      reason: failedCmd ? '上一条指令未送达，可原地重试' : (run?.stepNote || item.desc),
      projectId: item.projectId,
      title: item.title,
      severity: dec?.severity || 'P1',
    };
  }
  if (item.status === 'interrupted') {
    return { type: 'error', badge: '运行中断', badgeCls: 'error', reason: '会话已不在运行列表，需重新派发或改约', projectId: item.projectId, title: item.title, severity: 'P1' };
  }
  if (item.status === 'candidate_acceptance') {
    return { type: 'review', badge: '待补证据', badgeCls: 'error', reason: '声称完工但无本轮证据，已拦截', projectId: item.projectId, title: item.title, severity: 'P1' };
  }
  if (item.status === 'review') {
    return { type: 'review', badge: '待验收', badgeCls: 'review', reason: item.desc, projectId: item.projectId, title: item.title, severity: 'P2' };
  }
  // 3. 待定夺：拼装逾期/阻塞/回访等原因短语（最多 2 段）。
  const diff = dayDiffIso(item.dueDate, state.today);
  const reasonParts = [];
  if (dec?.severity === 'P0') reasonParts.push('P0 事故');
  if (diff !== null && diff < 0) reasonParts.push(`逾期 ${Math.abs(diff)} 天`);
  if (item.blocksCount > 0) reasonParts.push(`卡住 ${item.blocksCount} 件下游`);
  if (item.followUpAt) reasonParts.push('外部回访已到期');
  if (!reasonParts.length) reasonParts.push(dec?.blocker?.slice(0, 26) || item.desc);
  return {
    type: 'decision',
    badge: dec?.severity === 'P0' ? 'P0' : '待定夺',
    badgeCls: dec?.severity === 'P0' ? 'error' : 'warn',
    reason: reasonParts.slice(0, 2).join(' · '),
    projectId: item.projectId,
    title: item.title,
    severity: dec?.severity || 'P2',
  };
}

// =========================================================================
// 导出：验收证据门控
// =========================================================================

/**
 * 校验任务「最近一次 Run」的证据是否齐全（严禁旧 Run 证据抵扣新 Run）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 待验收任务唯一 ID。
 * @returns {{ok:boolean,reason:string,missing:string[]}} ok=可否验收；reason=中文原因；missing=缺失的验收标准原文列表。
 */
export function canAcceptTask(state, taskId) {
  // 1. 定位任务与最近一次 Run；只核对本轮证据。
  const item = findTask(state, taskId);
  if (!item) return { ok: false, reason: '任务不存在', missing: [] };
  const run = latestRunFor(state, taskId);
  const ev = evidenceFor(state, taskId, run?.id);
  // 2. 逐条比对验收标准与本轮证据的 criterion 精确匹配。
  const acceptance = item.acceptance || [];
  const missing = acceptance.filter(c => !ev.some(e => e.criterion === c));
  // 3. 未配置验收标准或仍有缺口一律拒绝，并给出可判定的中文原因。
  if (acceptance.length === 0) return { ok: false, reason: '未配置验收标准', missing: [] };
  if (!run) return { ok: false, reason: '尚无执行记录，无法验收', missing: [...acceptance] };
  return {
    ok: missing.length === 0,
    reason: missing.length ? `本轮执行还缺 ${missing.length} 条证据` : '',
    missing,
  };
}

// =========================================================================
// 内部：Run / 命令工厂
// =========================================================================

/**
 * 创建待投递 Run（status='paused'，绝不伪造 running；真实派发 simulated=false）。
 * @param {object} state 账本状态对象。
 * @param {object} taskEntity 目标任务实体。
 * @param {string|null} predecessorRunId 前次 Run ID（打回/重启时保留因果链）；首次执行为 null。
 * @param {object} [extra] 附加字段覆盖：prompt（下发提示词）、simulated（是否演示模拟）。
 * @returns {object} 新建并已 push 进 state.runs 的 Run 实体。
 */
function createPendingRun(state, taskEntity, predecessorRunId = null, extra = {}) {
  // 1. 解析执行目录与尝试次数（同任务第 N 次执行）。
  const cwd = resolveCwd(state, taskEntity);
  const attempt = runsFor(state, taskEntity.id).length + 1;
  // 2. 组装 Run：paused + workerPresence unknown，等待 Host 投递观测逐级回写。
  const run = {
    id: uid(state, 'run'),
    taskId: taskEntity.id,
    attempt,
    predecessorRunId,
    sessionId: null,
    status: 'paused',
    workerPresence: 'unknown',
    simulated: extra.simulated === true,
    archived: false,
    cwd,
    requested: extra.requested ?? taskEntity.modelOverride ?? null,
    observed: null,
    duration: '0m 00s',
    steps: 0,
    tokens: '0k',
    cost: '¥0',
    contextPct: 0,
    ctxSegs: [0, 0, 0, 0],
    lastActive: '刚刚',
    stepNote: '指令发送中，等待执行会话认领',
    prompt: extra.prompt ?? (taskEntity.desc || taskEntity.title),
    reply: '等待模型首轮响应…',
    trace: [],
    subagents: [],
    createdAt: new Date().toISOString(),
  };
  state.runs.push(run);
  return run;
}

/**
 * 创建待投递 WorkerCommand（deliveryStatus='pending'，attempt=1）。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 目标任务 ID。
 * @param {string} runId 绑定的 Run ID。
 * @param {string} kind 命令类别：'dispatch' | 'decision' | 'retry'。
 * @param {object} payload 命令载荷（choice / instruction 等业务参数）。
 * @returns {object} 新建并已 push 进 state.commands 的命令实体。
 */
function createCommand(state, taskId, runId, kind, payload) {
  // 1. 组装命令并登记创建时间，投递结果由 updateCommandDelivery 逐级回写。
  const command = {
    id: uid(state, 'cmd'),
    taskId,
    runId,
    kind,
    payload,
    deliveryStatus: 'pending',
    attempt: 1,
    createdAt: new Date().toISOString(),
  };
  state.commands.push(command);
  return command;
}

// =========================================================================
// 导出：统一动作入口 applyAction（33 个 API_ACTIONS）
// =========================================================================

/**
 * 统一状态机入口：按 contract.API_ACTIONS 分派 33 个业务动作，原地修改 state。
 * @param {object} state 账本状态对象（由 ledger store 在写链内传入副本）。
 * @param {string} action 动作名，必须是 API_ACTIONS 之一，如 'task.dispatch'。
 * @param {object} [args] 动作参数（各动作字段见下方分派表；缺省空对象）。
 * @returns {{ok:true,data:object,summary:string,sideEffect?:object}} 执行结果；
 *   data 为动作产物（实体或统计），summary 为中文回执，sideEffect 为需 Host 执行的 Worker 副作用描述。
 * @throws {Error} 参数非法（code='INVALID_ARGUMENT'）、对象不存在（code='NOT_FOUND'）、
 *   同 cwd 并发写冲突（code='CWD_CONFLICT'）等业务错误；抛出时调用方负责回滚内存。
 */
export function applyAction(state, action, args = {}) {
  // 1. 校验动作名在契约清单内，拒绝未知动作防止静默吞错。
  ensure(API_ACTIONS.includes(action), `未知动作：${action}`);
  // 2. 按动作族分派到对应处理器（每个处理器自带守卫与中文回执）。
  const handlers = {
    'project.create': actProjectCreate,
    'project.update': actProjectUpdate,
    'project.delete': actProjectDelete,
    'workspace.upsert': actWorkspaceUpsert,
    'requirement.create': actRequirementCreate,
    'requirement.update': actRequirementUpdate,
    'requirement.confirmShaping': actRequirementConfirmShaping,
    'requirement.verify': actRequirementVerify,
    'task.create': actTaskCreate,
    'task.update': actTaskUpdate,
    'task.delete': actTaskDelete,
    'task.dispatch': actTaskDispatch,
    'task.decide': actTaskDecide,
    'task.verify': actTaskVerify,
    'task.supplyEvidence': actTaskSupplyEvidence,
    'task.promote': actTaskPromote,
    'task.restartError': actTaskRestartError,
    'command.retry': actCommandRetry,
    'run.steer': actRunSteer,
    'run.abort': actRunAbort,
    'stack.pushTop': actStackPushTop,
    'stack.reorder': actStackReorder,
    'stack.moveBottom': actStackMoveBottom,
    'stack.moveToLater': actStackMoveToLater,
    'stack.restoreFromLater': actStackRestoreFromLater,
    'time.updateDates': actTimeUpdateDates,
    'cleanup.preview': actCleanupPreview,
    'cleanup.apply': actCleanupApply,
    'p0.trigger': actP0Trigger,
    'p0.dismiss': actP0Dismiss,
    'settings.update': actSettingsUpdate,
    'demo.seed': actDemoSeed,
    'demo.clear': actDemoClear,
  };
  return handlers[action](state, args);
}

// ---- 项目族 ----

/**
 * 规范化项目标签列表（支持数组或逗号/顿号/空格分隔字符串，自动去重）。
 * @param {unknown} raw 原始标签输入。
 * @returns {string[]} 去重后的非空标签数组。
 */
function normalizeTags(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(/[,，、;\s]+/) : []);
  return [...new Set(arr.map(x => String(x || '').trim().replace(/^#+/, '')).filter(Boolean))].slice(0, 16);
}

/**
 * 新建项目（手动登记，默认 active、无工作区）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：name 必填项目名；short 简称（缺省取名字前 3 字）；policy 长期规则；workspaceIds 绑定工作区 ID 数组；tags 标签数组。
 * @returns {{ok:true,data:object,summary:string}} data 为新建项目实体。
 */
function actProjectCreate(state, args) {
  // 1. 校验项目名非空且不重名。
  const name = String(args.name || '').trim();
  ensure(name, '请填写项目名称');
  ensure(!state.projects.some(p => p.name === name), `项目「${name}」已存在`);
  // 2. 组装项目实体并入账（如指定了 strategyId 则同步写入 modelPolicy.projectBindings）。
  const mp = normalizeModelPolicy(state.settings?.modelPolicy);
  let strategyId = null;
  if (args.strategyId !== undefined && args.strategyId !== null && String(args.strategyId).trim() !== '') {
    const sid = String(args.strategyId).trim();
    ensure(mp.strategies.some(s => s.id === sid), `绑定的模型策略不存在：${sid}`);
    strategyId = sid;
  }
  const proj = {
    id: uid(state, 'proj'),
    name,
    short: String(args.short || '').trim() || name.slice(0, 3),
    tags: normalizeTags(args.tags),
    workspaceIds: Array.isArray(args.workspaceIds) ? [...args.workspaceIds] : [],
    status: 'active',
    ageDays: 0,
    policy: String(args.policy || '').trim() || '新项目默认规则',
    strategyId,
  };
  state.projects.push(proj);
  if (strategyId) {
    mp.projectBindings[proj.id] = strategyId;
    state.settings.modelPolicy = mp;
  }
  recordChange(state, `新建项目「${name}」`);
  return { ok: true, data: proj, summary: `已新建项目「${name}」` };
}

/**
 * 编辑项目基础信息（名称/简称/标签/规则/状态/工作区绑定/专属模型策略绑定）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：projectId 必填；name/short/tags/policy/status/workspaceIds/strategyId 按需覆盖，status 仅 'active'|'on_hold'。
 * @returns {{ok:true,data:object,summary:string}} data 为更新后的项目实体。
 */
function actProjectUpdate(state, args) {
  // 1. 定位项目并校验状态枚举。
  const proj = findProject(state, args.projectId);
  ensure(proj, '项目不存在');
  if (args.status !== undefined) ensure(['active', 'on_hold'].includes(args.status), '项目状态只能是 active 或 on_hold');
  // 2. 逐字段覆盖（仅覆盖显式传入的字段）。
  if (args.name !== undefined) {
    const name = String(args.name).trim();
    ensure(name, '项目名不能为空');
    proj.name = name;
  }
  if (args.short !== undefined) proj.short = String(args.short).trim() || proj.name.slice(0, 3);
  if (args.tags !== undefined) proj.tags = normalizeTags(args.tags);
  if (args.policy !== undefined) proj.policy = String(args.policy);
  if (args.status !== undefined) proj.status = args.status;
  if (args.workspaceIds !== undefined) proj.workspaceIds = [...args.workspaceIds];
  if (args.strategyId !== undefined) {
    const mp = normalizeModelPolicy(state.settings?.modelPolicy);
    const sid = args.strategyId ? String(args.strategyId).trim() : '';
    if (sid) {
      ensure(mp.strategies.some(s => s.id === sid), `绑定的模型策略不存在：${sid}`);
      proj.strategyId = sid;
      mp.projectBindings[proj.id] = sid;
    } else {
      proj.strategyId = null;
      delete mp.projectBindings[proj.id];
    }
    state.settings.modelPolicy = mp;
  }
  recordChange(state, `编辑项目「${proj.name}」`);
  return { ok: true, data: proj, summary: `已更新项目「${proj.name}」` };
}

/**
 * 删除项目（必须 confirmName 与项目名逐字一致才执行，拒绝误删）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：projectId 必填；confirmName 必填且须等于项目当前 name。
 * @returns {{ok:true,data:object,summary:string}} data 含被删项目 ID 与级联清理计数。
 */
function actProjectDelete(state, args) {
  // 1. 定位项目并做防误删确认。
  const proj = findProject(state, args.projectId);
  ensure(proj, '项目不存在');
  ensure(args.confirmName === proj.name, '确认名称与项目名不一致，已拒绝删除');
  // 2. 级联移除该项目的需求/任务及其 Run、命令、证据、决策与栈引用。
  const taskIds = new Set(state.tasks.filter(t => t.projectId === proj.id).map(t => t.id));
  const reqIds = new Set(state.requirements.filter(r => r.projectId === proj.id).map(r => r.id));
  const runIds = new Set(state.runs.filter(r => taskIds.has(r.taskId)).map(r => r.id));
  state.tasks = state.tasks.filter(t => !taskIds.has(t.id));
  state.requirements = state.requirements.filter(r => !reqIds.has(r.id));
  state.runs = state.runs.filter(r => !runIds.has(r.id));
  state.commands = state.commands.filter(c => !taskIds.has(c.taskId));
  state.evidence = state.evidence.filter(e => !taskIds.has(e.taskId));
  state.decisions = state.decisions.filter(d => !taskIds.has(d.taskId));
  state.verifications = state.verifications.filter(v => !(v.targetType === 'task' ? taskIds.has(v.targetId) : reqIds.has(v.targetId)));
  const inProject = ref => (ref.kind === 'task' ? taskIds.has(ref.id) : reqIds.has(ref.id));
  state.stackOrder = state.stackOrder.filter(ref => !inProject(ref));
  state.laterOrder = state.laterOrder.filter(ref => !inProject(ref));
  state.projects = state.projects.filter(p => p.id !== proj.id);
  if (state.settings?.modelPolicy) {
    delete state.settings.modelPolicy.projectBindings?.[proj.id];
    delete state.settings.modelPolicy.projectOverrides?.[proj.id];
  }
  recordChange(state, `删除项目「${proj.name}」（级联清理 ${taskIds.size} 任务 / ${reqIds.size} 需求）`);
  return { ok: true, data: { projectId: proj.id, removedTasks: taskIds.size, removedRequirements: reqIds.size }, summary: `已删除项目「${proj.name}」及其全部关联记录` };
}

/**
 * 新建或更新工作区（按 id 命中则更新，否则按 basePath 去重后新建）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：id 可选（更新时必填）；name/basePath 必填（新建时）；defaultWorktree/worktrees/mergedWorktrees 可选。
 * @returns {{ok:true,data:object,summary:string}} data 为 upsert 后的工作区实体。
 */
function actWorkspaceUpsert(state, args) {
  // 1. 先按 id 找既有工作区；找不到再按 basePath 防重复登记。
  let ws = args.id ? state.workspaces.find(w => w.id === args.id) : null;
  if (!ws && args.basePath) ws = state.workspaces.find(w => w.basePath === args.basePath);
  // 2. 命中则覆盖传入字段；未命中则校验必填并新建。
  if (ws) {
    if (args.name !== undefined) ws.name = String(args.name);
    if (args.basePath !== undefined) ws.basePath = String(args.basePath);
    if (args.defaultWorktree !== undefined) ws.defaultWorktree = String(args.defaultWorktree);
    if (args.worktrees !== undefined) ws.worktrees = [...args.worktrees];
    if (args.mergedWorktrees !== undefined) ws.mergedWorktrees = [...args.mergedWorktrees];
    recordChange(state, `更新工作区「${ws.name}」`);
    return { ok: true, data: ws, summary: `已更新工作区「${ws.name}」` };
  }
  const name = String(args.name || '').trim();
  const basePath = String(args.basePath || '').trim();
  ensure(name && basePath, '新建工作区必须提供 name 与 basePath');
  ws = {
    id: args.id || uid(state, 'ws'),
    name,
    basePath,
    defaultWorktree: String(args.defaultWorktree || ''),
    worktrees: Array.isArray(args.worktrees) ? [...args.worktrees] : [''],
    mergedWorktrees: Array.isArray(args.mergedWorktrees) ? [...args.mergedWorktrees] : [],
  };
  state.workspaces.push(ws);
  recordChange(state, `登记工作区「${name}」(${basePath})`);
  return { ok: true, data: ws, summary: `已登记工作区「${name}」` };
}

// ---- 需求族 ----

/**
 * 新建需求（默认 shaping 待拆分，自动进入处理栈）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：projectId/title 必填；outcome 验收目标；dueDate 截止日 YYYY-MM-DD；
 *   slices 验收项数组 [{title,criterion,critical}]（缺省生成 1 条主交付项）。
 * @returns {{ok:true,data:object,summary:string}} data 为新建需求实体。
 */
function actRequirementCreate(state, args) {
  // 1. 校验项目存在与标题非空。
  const proj = findProject(state, args.projectId);
  ensure(proj, '所属项目不存在');
  const title = String(args.title || '').trim();
  ensure(title, '请填写需求标题');
  // 2. 规范化验收项：每条必须有可判定的 criterion，critical 缺省 true。
  const rawSlices = Array.isArray(args.slices) && args.slices.length ? args.slices : [{ title: '主交付项', criterion: '提交可核验结果', critical: true }];
  const slices = rawSlices.map(s => ({
    id: uid(state, 'slice'),
    title: String(s.title || '').trim() || '未命名验收项',
    criterion: String(s.criterion || '').trim() || '提交可核验证据',
    critical: s.critical !== false,
    status: 'pending',
  }));
  // 3. 组装需求实体入账（shaping 会被 syncStack 自动压入栈尾）。
  const req = {
    id: uid(state, 'req'),
    projectId: proj.id,
    title,
    tags: normalizeTags(args.tags),
    outcome: String(args.outcome || '').trim() || title,
    status: 'shaping',
    dueDate: args.dueDate || null,
    archived: false,
    version: 1,
    slices,
  };
  state.requirements.unshift(req);
  recordChange(state, `新建需求「${title}」（已进入处理栈待拆分）`);
  return { ok: true, data: req, summary: `已登记需求「${title}」，待确认拆分` };
}

/**
 * 编辑需求基础信息与验收项（不改状态机状态）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：requirementId 必填；title/outcome/dueDate/projectId 按需覆盖；
 *   slices 传入则整体替换验收项（保留同 id 项的已通过状态）。
 * @returns {{ok:true,data:object,summary:string}} data 为更新后的需求实体。
 */
function actRequirementUpdate(state, args) {
  // 1. 定位需求。
  const req = findRequirement(state, args.requirementId);
  ensure(req, '需求不存在');
  // 2. 覆盖显式传入的基础字段。
  if (args.title !== undefined) {
    const title = String(args.title).trim();
    ensure(title, '需求标题不能为空');
    req.title = title;
  }
  if (args.outcome !== undefined) req.outcome = String(args.outcome);
  if (args.tags !== undefined) req.tags = normalizeTags(args.tags);
  if (args.dueDate !== undefined) req.dueDate = args.dueDate || null;
  if (args.projectId !== undefined) {
    ensure(findProject(state, args.projectId), '目标项目不存在');
    req.projectId = args.projectId;
  }
  // 3. 替换验收项时保留同 id 项的 passed 状态，避免编辑抹掉已有验收事实。
  if (Array.isArray(args.slices)) {
    req.slices = args.slices.map(s => {
      const old = s.id ? req.slices.find(x => x.id === s.id) : null;
      return {
        id: old?.id || uid(state, 'slice'),
        title: String(s.title || '').trim() || old?.title || '未命名验收项',
        criterion: String(s.criterion || '').trim() || old?.criterion || '提交可核验证据',
        critical: s.critical !== undefined ? s.critical !== false : (old?.critical ?? true),
        status: old?.status || 'pending',
      };
    });
  }
  req.version += 1;
  recordChange(state, `编辑需求「${req.title}」`);
  return { ok: true, data: req, summary: `已更新需求「${req.title}」` };
}

/**
 * 确认需求拆分草案：按验收项生成 todo 子任务（不自动派发），需求转 in_progress 并弹出处理栈。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：requirementId 必填；sliceTitles 可选 {sliceId:title} 覆盖编辑后的标题。
 * @returns {{ok:true,data:object,summary:string}} data 含需求与生成的子任务数组。
 */
function actRequirementConfirmShaping(state, args) {
  // 1. 校验需求处于 shaping 状态。
  const req = findRequirement(state, args.requirementId);
  ensure(req, '需求不存在');
  ensure(req.status === 'shaping', '该需求当前不是待拆分状态');
  const proj = findProject(state, req.projectId);
  // 2. 逐验收项生成独立 todo 子任务（轮询分配项目工作区，分支名含需求与序号）。
  const created = [];
  req.slices.forEach((slice, idx) => {
    if (args.sliceTitles && args.sliceTitles[slice.id]) slice.title = String(args.sliceTitles[slice.id]).trim() || slice.title;
    const wsId = proj?.workspaceIds?.[idx % Math.max(1, proj.workspaceIds.length)] || null;
    const t = {
      id: uid(state, 'task'),
      projectId: req.projectId,
      requirementId: req.id,
      sliceId: slice.id,
      workspaceId: wsId,
      worktreeBranch: `req-${req.id}-${idx + 1}`,
      title: slice.title,
      tags: Array.isArray(req.tags) ? [...req.tags] : [],
      desc: slice.criterion,
      status: 'todo',
      dueDate: req.dueDate,
      followUpAt: null,
      waitMinutes: 0,
      ageDays: 0,
      blocksCount: 0,
      acceptance: [slice.criterion],
      archived: false,
      version: 1,
    };
    state.tasks.push(t);
    created.push(t);
  });
  // 3. 需求转进行中并弹出处理栈（子任务保持 todo，不自动派发）。
  req.status = 'in_progress';
  removeFromStack(state, 'requirement', req.id);
  recordChange(state, `确认需求拆分「${req.title}」，生成 ${created.length} 个待派子任务并弹出处理栈`);
  return { ok: true, data: { requirement: req, tasks: created }, summary: `拆分已确认，生成 ${created.length} 个待派子任务（未自动派发）` };
}

/**
 * 需求整单验收或退回重修（通过必须全部 critical 验收项 passed；退回必须带原因）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：requirementId 必填；pass 布尔必填；reason 退回原因（pass=false 时必填）。
 * @returns {{ok:true,data:object,summary:string}} data 含需求与 Verification 审计记录。
 */
function actRequirementVerify(state, args) {
  // 1. 定位需求并做双向守卫。
  const req = findRequirement(state, args.requirementId);
  ensure(req, '需求不存在');
  const pass = args.pass === true;
  if (pass) {
    const criticals = req.slices.filter(s => s.critical);
    ensure(criticals.length > 0 && criticals.every(s => s.status === 'passed'), '仍有必过验收项未通过，禁止整单验收');
  } else {
    ensure(String(args.reason || '').trim(), '退回重修必须填写原因');
  }
  // 2. 写入独立 Verification 审计。
  const ver = {
    id: uid(state, 'ver'),
    targetType: 'requirement',
    targetId: req.id,
    verdict: pass ? 'passed' : 'failed',
    verifiedAt: new Date().toISOString(),
    reason: String(args.reason || ''),
  };
  state.verifications.push(ver);
  // 3. 更新需求状态并弹出处理栈（退回转 in_progress 继续推进）。
  req.status = pass ? 'accepted' : 'in_progress';
  removeFromStack(state, 'requirement', req.id);
  const summary = pass ? `需求「${req.title}」整单验收通过` : `需求「${req.title}」已退回重修（${args.reason}）`;
  recordChange(state, `${summary}，已弹出处理栈`);
  return { ok: true, data: { requirement: req, verification: ver }, summary };
}

// ---- 任务族 ----

/**
 * 新建任务（默认 todo 待派发，不自动创建 Run；允许不依附项目，作为直属独立任务）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：title 必填；projectId 可选（空/null 为直属独立任务）；desc/tags/dueDate/followUpAt/worktreeBranch/acceptance/
 *   requirementId/sliceId/workspaceId/cwd/modelOverride 可选；acceptance 缺省 ['提交可核验结果']。
 * @returns {{ok:true,data:object,summary:string}} data 为新建任务实体。
 */
function actTaskCreate(state, args) {
  // 1. 校验标题；projectId 若显式传入则校验存在，留空表示直属独立任务。
  let proj = null;
  if (args.projectId !== undefined && args.projectId !== null && String(args.projectId).trim() !== '') {
    proj = findProject(state, args.projectId);
    ensure(proj, '所属项目不存在');
  }
  const title = String(args.title || '').trim();
  ensure(title, '请填写任务标题');
  // 2. 规范化验收标准（至少 1 条，保证后续验收门控可判定）。
  const acc = Array.isArray(args.acceptance) ? args.acceptance.map(x => String(x).trim()).filter(Boolean) : [];
  // 3. 组装任务实体入账。
  const t = {
    id: uid(state, 'task'),
    projectId: proj ? proj.id : null,
    requirementId: args.requirementId || null,
    sliceId: args.sliceId || null,
    workspaceId: args.workspaceId ?? (proj?.workspaceIds?.[0] || null),
    cwd: args.cwd ? String(args.cwd).trim() : null,
    worktreeBranch: String(args.worktreeBranch || '').trim(),
    title,
    tags: normalizeTags(args.tags),
    desc: String(args.desc || '').trim() || title,
    status: 'todo',
    dueDate: args.dueDate || null,
    followUpAt: args.followUpAt || null,
    waitMinutes: 0,
    ageDays: 0,
    blocksCount: 0,
    acceptance: acc.length ? acc : ['提交可核验结果'],
    handoff: args.handoff ? String(args.handoff).trim() : '',
    modelOverride: args.modelOverride || null,
    archived: false,
    version: 1,
  };
  state.tasks.unshift(t);
  recordChange(state, proj ? `新建任务「${title}」到「${proj.short}」` : `新建直属任务「${title}」`);
  return { ok: true, data: t, summary: `已登记任务「${title}」（待派发）` };
}

/**
 * 编辑任务基础信息（运行中任务的目录冻结，仅对后续执行生效）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填；title/desc/dueDate/followUpAt/worktreeBranch/acceptance/
 *   projectId/workspaceId/modelOverride/status 按需覆盖；status 仅允许契约内枚举。
 * @returns {{ok:true,data:object,summary:string}} data 为更新后的任务实体。
 */
function actTaskUpdate(state, args) {
  // 1. 定位任务。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  // 2. 覆盖显式传入字段；状态变更必须落在契约枚举内。
  if (args.title !== undefined) {
    const title = String(args.title).trim();
    ensure(title, '任务标题不能为空');
    t.title = title;
  }
  if (args.desc !== undefined) t.desc = String(args.desc);
  if (args.tags !== undefined) t.tags = normalizeTags(args.tags);
  if (args.dueDate !== undefined) t.dueDate = args.dueDate || null;
  if (args.followUpAt !== undefined) t.followUpAt = args.followUpAt || null;
  if (args.worktreeBranch !== undefined) t.worktreeBranch = String(args.worktreeBranch).trim();
  if (args.workspaceId !== undefined) t.workspaceId = args.workspaceId || null;
  if (args.handoff !== undefined) t.handoff = String(args.handoff || '').trim();
  if (args.modelOverride !== undefined) t.modelOverride = args.modelOverride || null;
  if (args.projectId !== undefined) {
    if (args.projectId === null || String(args.projectId).trim() === '') {
      t.projectId = null;
    } else {
      ensure(findProject(state, args.projectId), '目标项目不存在');
      t.projectId = args.projectId;
    }
  }
  if (Array.isArray(args.acceptance)) {
    const acc = args.acceptance.map(x => String(x).trim()).filter(Boolean);
    if (acc.length) t.acceptance = acc;
  }
  if (args.status !== undefined) {
    ensure(TASK_STATUSES.includes(args.status), `非法任务状态：${args.status}`);
    t.status = args.status;
    if (['done', 'cancelled'].includes(args.status)) {
      supersedeStaleTaskBlockers(state, t.id);
      removeFromStack(state, 'task', t.id);
      state.laterOrder = state.laterOrder.filter(ref => !(ref.kind === 'task' && ref.id === t.id));
    }
  }
  t.version += 1;
  recordChange(state, `编辑任务「${t.title}」`);
  return { ok: true, data: t, summary: `已更新任务「${t.title}」` };
}

/**
 * 删除任务（仅 todo / cancelled 可删，保护执行历史）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填。
 * @returns {{ok:true,data:object,summary:string}} data 含被删任务 ID。
 */
function actTaskDelete(state, args) {
  // 1. 定位任务并校验可删状态。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  ensure(['todo', 'cancelled'].includes(t.status), '仅待派发或已取消任务可删除');
  ensure(!activeRunFor(state, t.id), '存在活跃执行，禁止删除');
  // 2. 移除任务与其栈引用（历史 Run/证据保留审计，不随任务物理删除）。
  state.tasks = state.tasks.filter(x => x.id !== t.id);
  removeFromStack(state, 'task', t.id);
  state.laterOrder = state.laterOrder.filter(ref => !(ref.kind === 'task' && ref.id === t.id));
  recordChange(state, `删除任务「${t.title}」`);
  return { ok: true, data: { taskId: t.id }, summary: `已删除任务「${t.title}」` };
}

/**
 * 派发任务进入执行编队：幂等防重 + 同 cwd 并发写冲突护栏，创建 paused Run 与 dispatch 命令。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填；forceSerial 布尔（true 时允许同目录串行排队）；
 *   modelOverride 可选模型路由覆盖（provider/model 字符串）。
 * @returns {{ok:true,data:object,summary:string,sideEffect:object}} sideEffect.type='worker.dispatch'。
 * @throws {Error} code='CWD_CONFLICT'：其他 running Run 占用同一非空 cwd 且未传 forceSerial。
 */
function actTaskDispatch(state, args) {
  // 1. 校验任务存在、非空且处于待派发状态。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  ensure(String(t.title || '').trim(), '空任务禁止派发');
  ensure(t.status === 'todo', '该任务当前不是待派发状态');
  // 2. 幂等防重：已有活跃 Run 或发送中命令时拒绝重复派发。
  ensure(!activeRunFor(state, t.id), '已存在活跃执行，未重复派发');
  ensure(!pendingCommandFor(state, t.id), '已存在发送中指令，未重复派发');
  // 3. 并发上限护栏（依据 workerPolicy.maxConcurrent；仅统计非 simulated 真实活跃运行中的 Worker）。
  const wp = normalizeWorkerPolicy(state.settings?.workerPolicy);
  const runningRealCount = state.runs.filter(r => !r.archived && !r.simulated && r.status === 'running' && r.taskId !== t.id).length;
  if (runningRealCount >= wp.maxConcurrent && args.ignoreConcurrencyLimit !== true) {
    throw bizError('CONCURRENCY_LIMIT', `当前已有 ${runningRealCount} 个后台 Worker 运行中，达到并发上限（${wp.maxConcurrent}），请等待空闲或在设置中调高上限`);
  }
  // 4. 同 cwd 并发写冲突护栏：按 workerPolicy.cwdConflictPolicy 决定拦截 / 自动串行 / 提示开 Worktree。
  const cwd = resolveCwd(state, t);
  if (cwd && args.forceSerial !== true && wp.cwdConflictPolicy !== 'serial') {
    const occupied = state.runs.find(r => r.status === 'running' && r.cwd === cwd && r.taskId !== t.id);
    if (occupied) {
      const hint = wp.cwdConflictPolicy === 'worktree_hint'
        ? `目录 ${cwd} 正被运行中的执行占用；策略建议为当前任务创建独立 Git Worktree 后再派发，或传 forceSerial:true 串行排队`
        : `目录 ${cwd} 正被运行中的执行占用，请换独立 worktree 或传 forceSerial:true 串行排队`;
      throw bizError('CWD_CONFLICT', hint);
    }
  }
  // 5. 创建 paused Run（simulated=false）与 dispatch 命令，同时清理历史旧轮异常占位。
  const run = createPendingRun(state, t, latestRunFor(state, t.id)?.id || null, { requested: args.modelOverride ?? t.modelOverride ?? null });
  supersedeStaleTaskBlockers(state, t.id, run.id);
  const command = createCommand(state, t.id, run.id, 'dispatch', { instruction: '派发执行' });
  recordChange(state, `已派发「${t.title}」进入执行编队（等待投递）`);
  return {
    ok: true,
    data: { run, command },
    summary: `已派发「${t.title}」，指令发送中`,
    sideEffect: {
      type: 'worker.dispatch',
      taskId: t.id,
      runId: run.id,
      commandId: command.id,
      modelOverride: args.modelOverride ?? t.modelOverride ?? null,
      modelTier: args.modelTier || t.modelTier || null,
      modelRule: args.modelRule || t.modelRule || null,
    },
  };
}

/**
 * 对栈顶待定夺任务拍板：区分纯账本改约（不建 Worker）、原生问题回填与发往 Worker 三路。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填；choice 'A'|'B'|'custom'；instruction 附加要求；
 *   ledgerOnly 布尔（强制纯账本）；followUpAt 改约时间（外部回访 A 案时用）。
 * @returns {{ok:true,data:object,summary:string,sideEffect?:object}} 纯账本路无 sideEffect；
 *   原生问题路 sideEffect.type='worker.answerQuestion'；Worker 路 sideEffect.type='worker.sendCommand'。
 */
function actTaskDecide(state, args) {
  // 1. 校验任务与待定夺记录存在。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  const dec = decisionFor(state, t.id);
  ensure(dec, '该任务当前没有待定夺记录');
  const choice = String(args.choice || '').trim();
  ensure(choice, '请选择 A/B 或填写 custom 决定');
  const instruction = String(args.instruction || '').trim();
  // 2. 落账决策结果。
  dec.status = 'decided';
  dec.choice = choice;
  dec.instruction = instruction;
  dec.decidedAt = new Date().toISOString();
  // 3. 纯账本路：ledgerOnly 标记或外部回访改约，直接改账本并弹出栈顶，绝不创建 Worker。
  const externalReschedule = Boolean(t.followUpAt) && choice === 'A' && !activeRunFor(state, t.id);
  if (dec.ledgerOnly || args.ledgerOnly === true || externalReschedule) {
    if (externalReschedule || args.followUpAt) {
      t.status = 'waiting_external';
      t.followUpAt = args.followUpAt || t.followUpAt;
    } else {
      t.status = 'done';
    }
    removeFromStack(state, 'task', t.id);
    recordChange(state, `已确认「${t.title}」(${choice} 案 · 纯账本，未创建 Worker)，已弹出处理栈`);
    return { ok: true, data: { decision: dec, task: t }, summary: `已确认「${t.title}」（${choice} 案 · 仅记账本，未创建 Worker）` };
  }
  // 4. 原生问题回填路：Worker 曾调用 neige_request_decision，直接把答案送回原会话。
  if (dec.nativeQuestionCallId) {
    return {
      ok: true,
      data: { decision: dec, task: t },
      summary: `已选定 ${choice} 案，正在回填原生会话问题`,
      sideEffect: {
        type: 'worker.answerQuestion',
        taskId: t.id,
        runId: dec.runId,
        decisionId: dec.id,
        callId: dec.nativeQuestionCallId,
        sessionId: dec.nativeSessionId,
        choice,
        instruction,
      },
    };
  }
  // 5. Worker 执行路：绑定活跃 Run 或新建待投递 Run，创建 decision 命令等待送达。
  let run = activeRunFor(state, t.id);
  if (!run) run = createPendingRun(state, t, latestRunFor(state, t.id)?.id || null);
  const command = createCommand(state, t.id, run.id, 'decision', { choice, instruction });
  recordChange(state, `已选定「${t.title}」${choice} 案，正在发送给执行会话`);
  return {
    ok: true,
    data: { decision: dec, run, command },
    summary: `已选定 ${choice} 案${instruction ? `（${instruction}）` : ''}，指令发送中`,
    sideEffect: { type: 'worker.sendCommand', taskId: t.id, runId: run.id, commandId: command.id, choice, instruction },
  };
}

/**
 * 验收任务：通过强校验本轮证据并写 Verification；打回必须带原因并开启后继 Run。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填；pass 布尔必填；reason 打回原因（pass=false 时必填）。
 * @returns {{ok:true,data:object,summary:string,sideEffect?:object}} 打回路 sideEffect.type='worker.dispatch'。
 * @throws {Error} code='EVIDENCE_MISSING'：通过验收但本轮证据不齐（含 missing 明细）。
 */
function actTaskVerify(state, args) {
  // 1. 定位任务；通过前强校验最近一次 Run 的证据门控。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  const pass = args.pass === true;
  if (pass) {
    const gate = canAcceptTask(state, t.id);
    if (!gate.ok) {
      const err = bizError('EVIDENCE_MISSING', gate.reason);
      err.missing = gate.missing;
      throw err;
    }
  } else {
    ensure(String(args.reason || '').trim(), '打回必须填写原因');
  }
  const run = latestRunFor(state, t.id);
  // 2. 写入独立 Verification 审计（绑定本轮 runId）。
  const ver = {
    id: uid(state, 'ver'),
    targetType: 'task',
    targetId: t.id,
    runId: run?.id || null,
    verdict: pass ? 'passed' : 'failed',
    verifiedAt: new Date().toISOString(),
    reason: String(args.reason || ''),
  };
  state.verifications.push(ver);
  if (pass) {
    // 3. 通过：任务 done、Run completed、联动 slice 状态；若需求下全部切片均已通过则自动整单结案弹出处理栈，
    //    仅当全部必过项通过但仍有非必过切片未过时才进入 candidate_acceptance 待整单确认。
    t.status = 'done';
    if (run) run.status = 'completed';
    if (t.sliceId && t.requirementId) {
      const req = findRequirement(state, t.requirementId);
      const slice = req?.slices.find(s => s.id === t.sliceId);
      if (slice) slice.status = 'passed';
      if (req && req.slices.length > 0) {
        const allPassed = req.slices.every(s => s.status === 'passed');
        const criticals = req.slices.filter(s => s.critical);
        const allCriticalPassed = criticals.length > 0 && criticals.every(s => s.status === 'passed');
        if (allPassed) {
          req.status = 'accepted';
          removeFromStack(state, 'requirement', req.id);
          state.laterOrder = (state.laterOrder || []).filter(ref => !(ref.kind === 'requirement' && ref.id === req.id));
          state.verifications.push({
            id: uid(state, 'ver'),
            targetType: 'requirement',
            targetId: req.id,
            verdict: 'passed',
            verifiedAt: new Date().toISOString(),
            reason: '全部验收切片均已逐项通过，自动整单结案',
          });
          recordChange(state, `需求「${req.title}」全部切片已验收通过，自动整单结案`);
        } else if (allCriticalPassed) {
          req.status = 'candidate_acceptance';
        }
      }
    }
    removeFromStack(state, 'task', t.id);
    recordChange(state, `验收通过「${t.title}」，已弹出处理栈`);
    return { ok: true, data: { task: t, verification: ver }, summary: `验收通过：${t.title}` };
  }
  // 4. 打回：旧 Run 标 failed（保留历史），新建后继 Run + retry 命令并返回派发副作用。
  if (run) run.status = 'failed';
  const nextRun = createPendingRun(state, t, run?.id || null, { prompt: `打回重做：${args.reason}` });
  const command = createCommand(state, t.id, nextRun.id, 'retry', { instruction: String(args.reason) });
  recordChange(state, `已打回「${t.title}」并开启第 ${nextRun.attempt} 次执行`);
  return {
    ok: true,
    data: { task: t, verification: ver, run: nextRun, command },
    summary: `已打回「${t.title}」，第 ${nextRun.attempt} 次执行发送中`,
    sideEffect: { type: 'worker.dispatch', taskId: t.id, runId: nextRun.id, commandId: command.id },
  };
}

/**
 * 补交本轮证据（仅允许真实/标注来源的 Evidence，绑定 runId），齐备时待补证转待验收。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填；evidence 数组 [{criterion,title,kind,source,ref}]，
 *   source 必填（'worker'|'human'|'host' 等标注来源）；runId 可选（缺省绑定最近一次 Run）。
 * @returns {{ok:true,data:object,summary:string}} data 含新增证据数组与任务当前状态。
 */
function actTaskSupplyEvidence(state, args) {
  // 1. 校验任务与目标 Run 存在（证据必须挂在具体执行上）。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  const run = args.runId ? state.runs.find(r => r.id === args.runId && r.taskId === t.id) : latestRunFor(state, t.id);
  ensure(run, '尚无执行记录，证据必须绑定具体 Run');
  // 2. 逐条校验并写入证据：criterion/title/source 必填，拒绝无来源的凭空证据。
  const items = Array.isArray(args.evidence) ? args.evidence : [];
  ensure(items.length > 0, '请提供至少一条证据');
  const added = [];
  items.forEach(e => {
    const criterion = String(e.criterion || '').trim();
    const title = String(e.title || '').trim();
    const source = String(e.source || '').trim();
    ensure(criterion && title && source, '证据必须包含 criterion、title 与来源标注 source');
    if (state.evidence.some(x => x.taskId === t.id && x.runId === run.id && x.criterion === criterion)) return;
    const ev = {
      id: uid(state, 'ev'),
      taskId: t.id,
      runId: run.id,
      criterion,
      title,
      kind: String(e.kind || 'log'),
      source,
      ref: e.ref || null,
      createdAt: new Date().toISOString(),
    };
    state.evidence.push(ev);
    added.push(ev);
  });
  // 3. 待补证任务在本轮证据齐备时转 review（待验收），否则保持拦截。
  if (t.status === 'candidate_acceptance' && canAcceptTask(state, t.id).ok) {
    t.status = 'review';
    recordChange(state, `「${t.title}」已补齐本轮证据，转为待验收`);
    return { ok: true, data: { evidence: added, task: t }, summary: `已补交 ${added.length} 条证据，「${t.title}」转为待验收` };
  }
  recordChange(state, `「${t.title}」补交 ${added.length} 条证据`);
  return { ok: true, data: { evidence: added, task: t }, summary: `已补交 ${added.length} 条证据` };
}

/**
 * 把临时任务升级为正式需求：原任务转 promoted（不伪造 done），创建 shaping 需求压入处理栈。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填；title/outcome 可选（缺省沿用任务标题与描述）。
 * @returns {{ok:true,data:object,summary:string}} data 含原任务与新建需求。
 */
function actTaskPromote(state, args) {
  // 1. 定位任务并排除已结项。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  ensure(!['done', 'cancelled', 'promoted'].includes(t.status), '已结项或已升级任务不能再次升级');
  // 2. 原任务转 promoted，保留全部历史，不伪造完成。
  t.status = 'promoted';
  removeFromStack(state, 'task', t.id);
  // 3. 创建 shaping 需求（syncStack 会自动压入栈尾等待确认拆分）。
  const req = {
    id: uid(state, 'req'),
    projectId: t.projectId,
    title: String(args.title || '').trim() || t.title,
    outcome: String(args.outcome || '').trim() || t.desc || t.title,
    status: 'shaping',
    dueDate: t.dueDate,
    archived: false,
    version: 1,
    promotedFromTaskId: t.id,
    slices: (t.acceptance || []).map(c => ({ id: uid(state, 'slice'), title: c, criterion: c, critical: true, status: 'pending' })),
  };
  if (!req.slices.length) req.slices = [{ id: uid(state, 'slice'), title: '主交付项', criterion: '提交可核验结果', critical: true, status: 'pending' }];
  state.requirements.unshift(req);
  recordChange(state, `任务「${t.title}」已升级为正式需求「${req.title}」（待拆分入栈）`);
  return { ok: true, data: { task: t, requirement: req }, summary: `已升级为正式需求「${req.title}」，进入处理栈待拆分` };
}

/**
 * 对异常/中断任务开启新一轮执行：保留旧异常 Run，创建后继 Run + retry 命令。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：taskId 必填；note 可选补充要求（如加大内存上限）。
 * @returns {{ok:true,data:object,summary:string,sideEffect:object}} sideEffect.type='worker.dispatch'。
 */
function actTaskRestartError(state, args) {
  // 1. 校验任务或其最新执行处于异常/中断态且无活跃执行；同样执行同 cwd 并发写冲突护栏。
  const t = findTask(state, args.taskId);
  ensure(t, '任务不存在');
  const oldRun = latestRunFor(state, t.id);
  const canRestart = ['error', 'interrupted'].includes(t.status) || ['error', 'interrupted'].includes(oldRun?.status);
  ensure(canRestart, '仅异常或中断任务可重新执行');
  ensure(!activeRunFor(state, t.id), '已存在活跃执行，无需重启');
  const cwd = resolveCwd(state, t);
  if (cwd && args.forceSerial !== true) {
    const occupied = state.runs.find(r => r.status === 'running' && r.cwd === cwd && r.taskId !== t.id);
    if (occupied) {
      throw bizError('CWD_CONFLICT', `目录 ${cwd} 正被运行中的执行占用，请换独立 worktree 或传 forceSerial:true 串行排队`);
    }
  }
  // 2. 保留坏 Run 历史，新建后继 Run（prompt 附补充要求、沿用或覆盖模型路由）与 retry 命令。
  const note = String(args.note ?? args.extraNote ?? '').trim();
  const effectiveModel = args.modelOverride ?? t.modelOverride ?? null;
  if (args.modelOverride !== undefined) t.modelOverride = args.modelOverride || null;
  const newRun = createPendingRun(state, t, oldRun?.id || null, {
    prompt: `${t.desc || t.title}${note ? `；补充：${note}` : ''}`,
    requested: effectiveModel,
  });
  supersedeStaleTaskBlockers(state, t.id, newRun.id);
  const command = createCommand(state, t.id, newRun.id, 'retry', { instruction: note || '重新执行' });
  recordChange(state, `已为「${t.title}」创建第 ${newRun.attempt} 次执行并发送`);
  return {
    ok: true,
    data: { run: newRun, command },
    summary: `已创建第 ${newRun.attempt} 次执行，指令发送中`,
    sideEffect: {
      type: 'worker.dispatch',
      taskId: t.id,
      runId: newRun.id,
      commandId: command.id,
      modelOverride: effectiveModel,
      modelTier: args.modelTier || t.modelTier || null,
      modelRule: args.modelRule || t.modelRule || null,
    },
  };
}

/**
 * 原地重试失败命令：递增 attempt、重置 pending，绝不新建多余 Run。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：commandId 必填（须为 failed 状态命令）。
 * @returns {{ok:true,data:object,summary:string,sideEffect:object}} sideEffect.type='worker.sendCommand'。
 */
function actCommandRetry(state, args) {
  // 1. 定位失败命令（只有 failed 可重试，防止重复发送已送达指令）。
  const command = state.commands.find(c => c.id === args.commandId);
  ensure(command, '命令不存在');
  ensure(command.deliveryStatus === 'failed', '仅投递失败的命令可重试');
  // 2. 原地递增尝试次数并重置为待投递，Run 保持不变。
  command.attempt += 1;
  command.deliveryStatus = 'pending';
  command.lastAttemptAt = new Date().toISOString();
  recordChange(state, `正在重试发送命令（第 ${command.attempt} 次），未新建执行`);
  return {
    ok: true,
    data: { command },
    summary: `命令重试中（第 ${command.attempt} 次）`,
    sideEffect: { type: 'worker.sendCommand', taskId: command.taskId, runId: command.runId, commandId: command.id, choice: command.payload?.choice, instruction: command.payload?.instruction },
  };
}

/**
 * 向运行中的 Worker 追加要求（steer），只登记意图并返回 Host 副作用。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：runId 必填（须 running）；text 追加内容必填。
 * @returns {{ok:true,data:object,summary:string,sideEffect:object}} sideEffect.type='worker.steer'。
 */
function actRunSteer(state, args) {
  // 1. 校验 Run 处于 running 且追加内容非空。
  const run = state.runs.find(r => r.id === args.runId);
  ensure(run, '执行记录不存在');
  ensure(run.status === 'running', '只能向运行中的执行追加要求');
  const text = String(args.text || '').trim();
  ensure(text, '追加要求不能为空');
  // 2. 登记追加意图（真实送达由 Host steer 后观测回写）。
  run.stepNote = `收到追加要求：${text}`;
  run.lastActive = '刚刚';
  recordChange(state, `向执行 ${run.sessionId || run.id} 追加要求：${text}`);
  return { ok: true, data: { run }, summary: '已向运行中的会话发送追加要求', sideEffect: { type: 'worker.steer', runId: run.id, text } };
}

/**
 * 中止或作废执行记录：支持 running/paused（实时中止）及 interrupted/error（作废并可选归档）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：runId 必填；archive 可选布尔（true 时同步归档该 Run）。
 * @returns {{ok:true,data:object,summary:string,sideEffect?:object}} 仅运行中/暂停时返回 worker.abort 副作用。
 */
function actRunAbort(state, args) {
  // 1. 校验 Run 存在且处于可中止/作废态（已完成/已取消/已打回的终态不可重复中止）。
  const run = state.runs.find(r => r.id === args.runId);
  ensure(run, '执行记录不存在');
  ensure(['running', 'paused', 'interrupted', 'error'].includes(run.status), '只能中止运行中、暂停或异常/中断的执行');
  const wasLive = ['running', 'paused'].includes(run.status);
  // 2. 标 cancelled，清理本轮残留失败命令与非原生待定夺卡；已结任务或显式要求时同步归档。
  run.status = 'cancelled';
  run.stepNote = wasLive ? '人工中止本次执行' : '已作废该异常/中断记录';
  run.lastActive = '刚刚';
  const t = findTask(state, run.taskId);
  const parentClosed = !t || t.archived || ['done', 'cancelled', 'promoted'].includes(t.status);
  if (args.archive === true || parentClosed) run.archived = true;
  for (const cmd of state.commands) {
    if (cmd.runId === run.id && ['pending', 'failed', 'unknown'].includes(cmd.deliveryStatus)) {
      cmd.deliveryStatus = 'cancelled';
    }
  }
  for (const dec of state.decisions) {
    if (dec.runId === run.id && dec.status === 'pending' && !dec.nativeQuestionCallId && !dec.ledgerOnly) {
      dec.status = 'superseded';
      dec.decidedAt = new Date().toISOString();
    }
  }
  // 3. 若关联任务仍处于活跃/异常态，将其回退为待派发并移出处理栈（已结任务不动）。
  if (t && ['running', 'error', 'interrupted', 'waiting_decision'].includes(t.status)) {
    t.status = 'todo';
    removeFromStack(state, 'task', t.id);
  }
  recordChange(state, `${wasLive ? '已中止' : '已作废'}执行 ${run.sessionId || run.id}${parentClosed ? '（已归档）' : `（「${t?.title || run.taskId}」回退为待派发）`}`);
  return {
    ok: true,
    data: { run, task: t },
    summary: wasLive ? '已中止本次执行' : '已作废该异常记录',
    ...(wasLive ? { sideEffect: { type: 'worker.abort', runId: run.id } } : {}),
  };
}

// ---- 处理栈操作族 ----

/**
 * 将任意对象压到处理栈顶 #1（拖拽/置顶/项目页/时间页/编队页共用）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：kind 'task'|'requirement' 与 id 必填。
 * @returns {{ok:true,data:object,summary:string}} data 含最新 stackOrder。
 */
function actStackPushTop(state, args) {
  // 1. 校验对象存在并取消归档标记。
  const { kind, id } = args;
  ensure(['task', 'requirement'].includes(kind), 'kind 只能是 task 或 requirement');
  const entity = entityOf(state, { kind, id });
  ensure(entity, '对象不存在');
  entity.archived = false;
  // 2. todo 任务手动置顶时转 waiting_decision（进入待讨论态）。
  if (kind === 'task' && entity.status === 'todo') entity.status = 'waiting_decision';
  // 3. 从原位置（含稍后再看区）移出并插入栈顶索引 0。
  state.laterOrder = state.laterOrder.filter(ref => !(ref.kind === kind && ref.id === id));
  state.stackOrder = [{ kind, id }, ...state.stackOrder.filter(ref => !(ref.kind === kind && ref.id === id))];
  recordChange(state, `已将「${entity.title}」移到栈顶 #1`);
  return { ok: true, data: { stackOrder: state.stackOrder }, summary: `已放到栈顶：${entity.title}` };
}

/**
 * 按拖拽源/目标键重排处理栈顺序（splice 语义，与原型 drag-drop 一致）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：fromKey/toKey 必填，格式 'kind:id'。
 * @returns {{ok:true,data:object,summary:string}} data 含最新 stackOrder。
 */
function actStackReorder(state, args) {
  // 1. 查找源与目标在真实栈中的下标。
  const { fromKey, toKey } = args;
  ensure(fromKey && toKey, '请提供 fromKey 与 toKey');
  if (fromKey === toKey) return { ok: true, data: { stackOrder: state.stackOrder }, summary: '顺序未变化' };
  const fromIdx = state.stackOrder.findIndex(ref => `${ref.kind}:${ref.id}` === fromKey);
  const toIdx = state.stackOrder.findIndex(ref => `${ref.kind}:${ref.id}` === toKey);
  ensure(fromIdx >= 0 && toIdx >= 0, '拖拽源或目标不在处理栈中');
  // 2. 移动元素并记录顺序变动。
  const [moved] = state.stackOrder.splice(fromIdx, 1);
  state.stackOrder.splice(toIdx, 0, moved);
  const entity = entityOf(state, moved);
  recordChange(state, `拖动栈顺序：「${entity?.title || moved.id}」移至第 #${toIdx + 1} 位`);
  return { ok: true, data: { stackOrder: state.stackOrder }, summary: `已调整顺序：${entity?.title || moved.id} → #${toIdx + 1}` };
}

/**
 * 将某项移到处理栈尾（置底，不改变其他项相对顺序）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：kind/id 必填。
 * @returns {{ok:true,data:object,summary:string}} data 含最新 stackOrder。
 */
function actStackMoveBottom(state, args) {
  // 1. 校验目标当前在主栈中。
  const { kind, id } = args;
  const target = state.stackOrder.find(ref => ref.kind === kind && ref.id === id);
  ensure(target, '该对象不在处理栈中');
  // 2. 过滤目标并追加到末尾。
  state.stackOrder = [...state.stackOrder.filter(ref => !(ref.kind === kind && ref.id === id)), target];
  recordChange(state, `已将「${entityOf(state, target)?.title || id}」置底`);
  return { ok: true, data: { stackOrder: state.stackOrder }, summary: '已置底' };
}

/**
 * 将选中条目移入「稍后再看」折叠区（不凭空消失、不偷改外部回访时间）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：keys 必填，'kind:id' 字符串数组（支持批量）。
 * @returns {{ok:true,data:object,summary:string}} data 含移动计数与 laterOrder。
 */
function actStackMoveToLater(state, args) {
  // 1. 逐项从主栈移入稍后再看折叠区（去重，新移入者在前）。
  const keys = Array.isArray(args.keys) ? args.keys : [];
  ensure(keys.length > 0, '请提供要暂缓的条目 keys');
  let count = 0;
  keys.forEach(key => {
    const [kind, id] = String(key).split(':');
    if (!entityOf(state, { kind, id })) return;
    state.stackOrder = state.stackOrder.filter(r => !(r.kind === kind && r.id === id));
    if (!state.laterOrder.some(r => r.kind === kind && r.id === id)) state.laterOrder.unshift({ kind, id });
    count += 1;
  });
  // 2. 记录批量暂缓事实供秘书感知。
  if (count > 0) recordChange(state, `已将 ${count} 项移入「稍后再看」折叠区（共 ${state.laterOrder.length} 项）`);
  return { ok: true, data: { moved: count, laterOrder: state.laterOrder }, summary: `已移入「稍后再看 (${state.laterOrder.length})」` };
}

/**
 * 从「稍后再看」捞回条目到处理栈顶（随时可恢复，不丢事项）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：kind/id 必填（须当前在 laterOrder 中）。
 * @returns {{ok:true,data:object,summary:string}} data 含最新 stackOrder。
 */
function actStackRestoreFromLater(state, args) {
  // 1. 校验条目确实在稍后再看区。
  const { kind, id } = args;
  ensure(state.laterOrder.some(ref => ref.kind === kind && ref.id === id), '该对象不在「稍后再看」中');
  // 2. 移出折叠区并复用置顶逻辑插入栈顶。
  state.laterOrder = state.laterOrder.filter(ref => !(ref.kind === kind && ref.id === id));
  return actStackPushTop(state, { kind, id });
}

// ---- 时间 / 清理 / P0 / 设置 / 演示族 ----

/**
 * 手改任务或需求的截止/回访日期（时间页内联编辑）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：kind/id 必填；dueDate YYYY-MM-DD 或 null；followUpAt ISO 时间串或 null（仅任务）。
 * @returns {{ok:true,data:object,summary:string}} data 为更新后的实体。
 */
function actTimeUpdateDates(state, args) {
  // 1. 定位实体。
  const { kind, id } = args;
  const entity = entityOf(state, { kind, id });
  ensure(entity, '对象不存在');
  // 2. 覆盖日期字段（显式传 null 表示清除）。
  if (args.dueDate !== undefined) entity.dueDate = args.dueDate || null;
  if (kind === 'task' && args.followUpAt !== undefined) entity.followUpAt = args.followUpAt || null;
  recordChange(state, `手改「${entity.title}」时间：截止 ${entity.dueDate || '无'}${entity.followUpAt ? ` · 回访 ${entity.followUpAt}` : ''}`);
  return { ok: true, data: entity, summary: '时间已更新' };
}

/**
 * 三档清理预览（只读扫描，不改账本）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：scope 'all'|'project'|'fleet'|'stack'|'time'；projectId 可选。
 * @returns {{ok:true,data:object,summary:string}} data 为 computeCleanupPreview 的完整清单。
 */
function actCleanupPreview(state, args) {
  // 1. 委托清理引擎扫描（含受保护统计）。
  const preview = computeCleanupPreview(state, { scope: args.scope || 'all', projectId: args.projectId });
  const t1Count = preview.tier1Tasks.length + preview.tier1Reqs.length + preview.tier1Runs.length;
  const t2Count = preview.tier2StaleTodos.length + (preview.tier2PurgeRuns?.length || 0);
  return { ok: true, data: preview, summary: `扫描完成：一档 ${t1Count} 项可归档，二档 ${t2Count} 项、三档 ${preview.tier3Worktrees.length} 项待确认` };
}

/**
 * 执行选定档位的三档清理（一档默认安全，二三档必须显式勾选）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：scope/projectId 同预览；tier1/tier2/tier3 布尔开关。
 * @returns {{ok:true,data:object,summary:string}} data 含清理统计，summary 为中文回执。
 */
function actCleanupApply(state, args) {
  // 1. 委托清理引擎执行并取回回执。
  const result = applyCleanup(state, args);
  return { ok: true, data: result, summary: result.summary };
}

/**
 * 触发 P0 生产告警：登记事故任务与 P0 决策、压入栈顶并点亮全局横幅。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：projectId 必填；title/blocker 必填；taskId 可选（复用既有事故任务）；
 *   evidence 证据数组；options A/B 方案数组；suggestKey/suggestReason 建议。
 * @returns {{ok:true,data:object,summary:string}} data 含事故任务、决策与横幅文案。
 */
function actP0Trigger(state, args) {
  // 1. 校验项目与告警正文。
  const proj = findProject(state, args.projectId);
  ensure(proj, '所属项目不存在');
  const title = String(args.title || '').trim();
  const blocker = String(args.blocker || '').trim();
  ensure(title && blocker, 'P0 告警必须提供 title 与 blocker');
  // 2. 复用或新建事故任务（waiting_decision，blocksCount 默认 5）。
  let t = args.taskId ? findTask(state, args.taskId) : null;
  if (!t) {
    t = {
      id: uid(state, 'task'),
      projectId: proj.id,
      requirementId: null,
      sliceId: null,
      workspaceId: proj.workspaceIds[0] || null,
      worktreeBranch: 'hotfix-p0',
      title,
      desc: blocker,
      status: 'waiting_decision',
      dueDate: state.today,
      followUpAt: null,
      waitMinutes: 0,
      ageDays: 0,
      blocksCount: args.blocksCount ?? 5,
      acceptance: Array.isArray(args.acceptance) && args.acceptance.length ? args.acceptance : ['故障指标恢复正常'],
      archived: false,
      version: 1,
    };
    state.tasks.unshift(t);
  }
  // 3. 登记 P0 决策（若已有未决决策则不重复建）。
  let dec = decisionFor(state, t.id);
  if (!dec) {
    dec = {
      id: uid(state, 'dec'),
      taskId: t.id,
      type: 'p0',
      severity: 'P0',
      blocker,
      evidence: Array.isArray(args.evidence) ? args.evidence : [],
      options: Array.isArray(args.options) && args.options.length ? args.options : [
        { key: 'A', label: '立即止损（回滚/降级）', cost: '暂撤新功能', risk: '低' },
        { key: 'B', label: '继续观察排查', cost: '故障面可能扩大', risk: '高' },
      ],
      suggestKey: args.suggestKey || 'A',
      suggestReason: args.suggestReason || '先止损再排查',
      status: 'pending',
    };
    state.decisions.push(dec);
  }
  // 4. 压入栈顶并点亮 P0 横幅。
  state.laterOrder = state.laterOrder.filter(ref => !(ref.kind === 'task' && ref.id === t.id));
  state.stackOrder = [{ kind: 'task', id: t.id }, ...state.stackOrder.filter(ref => !(ref.kind === 'task' && ref.id === t.id))];
  state.p0Banner = `P0 告警：${proj.name} · ${title}（已入栈顶，可立即处理）`;
  recordChange(state, `P0 生产告警已触发并登记：${title}`);
  return { ok: true, data: { task: t, decision: dec, banner: state.p0Banner }, summary: `P0 已触发：${title}` };
}

/**
 * 关闭 P0 横幅（事故任务保留在处理栈内，不丢事项）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：无必填字段。
 * @returns {{ok:true,data:object,summary:string}} data 含清空后的横幅（null）。
 */
function actP0Dismiss(state, args) {
  // 1. 仅清横幅，不动处理栈与事故任务。
  state.p0Banner = null;
  recordChange(state, 'P0 横幅已关闭（事项保留在处理栈内）');
  return { ok: true, data: { p0Banner: null }, summary: 'P0 已保留在处理栈内' };
}

/**
 * 更新称谓预设、模型策略与 Worker 策略等设置（仅用户界面可写，不向 AI 暴露修改入口）。
 * @param {object} state 账本状态对象。
 * @param {object} args 参数：persona/workspacePath/autoNotify/demoMode/modelPolicy/workerPolicy 可选。
 * @returns {{ok:true,data:object,summary:string}} data 为更新后的 settings。
 */
function actSettingsUpdate(state, args) {
  // 1. 校验 persona 枚举。
  if (args.persona !== undefined) {
    ensure(PERSONA_PRESETS[args.persona], 'persona 只能是 emperor 或 chairman');
    state.settings.persona = args.persona;
  }
  // 2. 更新秘书中转工作区路径（空串表示恢复平台默认目录）。
  if (args.workspacePath !== undefined) {
    state.settings.workspacePath = String(args.workspacePath || '').trim();
  }
  // 3. 更新空闲自动反向通知开关与像素世界伴随舞台开关（均默认 true）。
  if (args.autoNotify !== undefined) state.settings.autoNotify = args.autoNotify !== false;
  if (args.pixelWorld !== undefined) state.settings.pixelWorld = args.pixelWorld !== false;
  // 4. 覆盖演示模式开关（仅供自动化测试）。
  if (args.demoMode !== undefined) state.settings.demoMode = args.demoMode === true;
  // 5. 更新模型策略与 Worker 执行策略（规范化校验，并同步回写各项目 strategyId 保证单一真源）。
  if (args.modelPolicy !== undefined) {
    const nextMp = normalizeModelPolicy(args.modelPolicy);
    state.settings.modelPolicy = nextMp;
    for (const p of state.projects || []) {
      p.strategyId = nextMp.projectBindings[p.id] || null;
    }
  }
  if (args.workerPolicy !== undefined) {
    state.settings.workerPolicy = normalizeWorkerPolicy(args.workerPolicy);
  }
  recordChange(state, `更新设置：${PERSONA_PRESETS[state.settings.persona].officeName}（${PERSONA_PRESETS[state.settings.persona].label}）`);
  return { ok: true, data: state.settings, summary: '设置已保存' };
}

/**
 * 载入高数量演示数据（7 项目 / 14 处理栈 / 16 Run / 12 Subagent，全部 simulated 标注）。
 * @param {object} state 账本状态对象（将被演示数据整体替换，保留 version 递增由 store 负责）。
 * @param {object} args 参数：无必填字段。
 * @returns {{ok:true,data:object,summary:string}} data 含演示规模统计。
 */
function actDemoSeed(state, args) {
  // 1. 延迟 require 避免循环依赖：ledger.js 依赖 reducer.js，此处动态 import 不可行，
  //    改为由调用方注入种子工厂（store 在 mutate 前挂到 state.__demoSeedFactory）。
  const factory = state.__demoSeedFactory;
  ensure(typeof factory === 'function', '演示种子工厂未注入（请经 ledger store 调用 demo.seed）');
  // 2. 用演示数据整体替换账本内容（保留 nextId 单调递增防 ID 回退）。
  const seed = factory();
  const keepNextId = Math.max(state.nextId || 0, seed.nextId || 0);
  Object.keys(state).forEach(k => { delete state[k]; });
  Object.assign(state, seed);
  state.nextId = keepNextId;
  state.today = localDateIso();
  syncStack(state);
  recordChange(state, '已载入演示数据：7 项目 / 14 处理栈 / 16 Run（全部本地模拟）');
  return { ok: true, data: { projects: state.projects.length, stack: state.stackOrder.length, runs: state.runs.length }, summary: '演示数据已载入（全部模拟，不触网）' };
}

/**
 * 清空为空账本（保留 nextId 单调递增，防止新旧 ID 冲突）。
 * @param {object} state 账本状态对象（将被空账本整体替换）。
 * @param {object} args 参数：无必填字段。
 * @returns {{ok:true,data:object,summary:string}} data 含清空后的规模（全 0）。
 */
function actDemoClear(state, args) {
  // 1. 同 demo.seed：由调用方注入空账本工厂，避免模块循环依赖。
  const factory = state.__emptyStateFactory;
  ensure(typeof factory === 'function', '空账本工厂未注入（请经 ledger store 调用 demo.clear）');
  // 2. 整体替换并保留计数器高位。
  const empty = factory();
  const keepNextId = Math.max(state.nextId || 0, empty.nextId || 0);
  Object.keys(state).forEach(k => { delete state[k]; });
  Object.assign(state, empty);
  state.nextId = keepNextId;
  state.today = localDateIso();
  recordChange(state, '账本已清空（演示数据已移除）');
  return { ok: true, data: { projects: 0, tasks: 0, runs: 0 }, summary: '已清空为空账本' };
}

// =========================================================================
// 导出：Host 观测回写（供 src/workers.js 调用，全部走 store.mutate 写链）
// =========================================================================

/**
 * 回写 Worker 结构化上报的待定夺请求（neige_request_decision 工具结果）。
 * @param {object} state 账本状态对象。
 * @param {object} payload 观测载荷：taskId/runId 必填；eventKey 幂等键（重复上报直接忽略）；
 *   blocker 卡点正文；options A/B 方案；suggestKey/suggestReason 建议；severity 'P0'|'P1'|'P2'；
 *   nativeQuestionCallId/nativeSessionId 原生问题回填坐标（可选）。
 * @returns {{ok:boolean,decision?:object,duplicate?:boolean}} 回写结果；eventKey 命中时 duplicate=true。
 */
export function recordWorkerDecision(state, payload) {
  // 1. eventKey 幂等防重：同一工具结果重复观测只落账一次。
  if (payload.eventKey && state.idempotencyKeys[`worker-decision:${payload.eventKey}`]) {
    return { ok: true, duplicate: true };
  }
  // 2. 校验任务与 Run 存在。
  const t = findTask(state, payload.taskId);
  if (!t) return { ok: false, reason: '任务不存在' };
  const run = state.runs.find(r => r.id === payload.runId);
  // 3. 登记决策并绑定原生问题坐标（若有），任务转 waiting_decision 自动入栈。
  const dec = {
    id: uid(state, 'dec'),
    taskId: t.id,
    runId: payload.runId || null,
    type: payload.severity === 'P0' ? 'p0' : 'decision',
    severity: payload.severity || 'P1',
    blocker: String(payload.blocker || ''),
    evidence: Array.isArray(payload.evidence) ? payload.evidence : [],
    options: Array.isArray(payload.options) ? payload.options : [],
    suggestKey: payload.suggestKey || null,
    suggestReason: payload.suggestReason || '',
    status: 'pending',
    nativeQuestionCallId: payload.nativeQuestionCallId || null,
    nativeSessionId: payload.nativeSessionId || null,
    createdAt: new Date().toISOString(),
  };
  state.decisions.push(dec);
  if (payload.preserveErrorStatus === true) {
    if (!['error', 'interrupted'].includes(t.status)) t.status = 'error';
  } else {
    t.status = 'waiting_decision';
    if (run && run.status === 'running') run.status = 'paused';
    if (run) run.stepNote = '已调用 neige_request_decision，暂停等待定夺';
  }
  if (payload.eventKey) state.idempotencyKeys[`worker-decision:${payload.eventKey}`] = { at: new Date().toISOString(), decisionId: dec.id };
  recordChange(state, `「${t.title}」上报待定夺：${dec.blocker.slice(0, 40)}`);
  return { ok: true, decision: dec };
}

/**
 * 回写 Worker 产出的真实证据（tool/result 或 turn 结束观测，严格绑定 runId）。
 * @param {object} state 账本状态对象。
 * @param {object} payload 观测载荷：taskId/runId/criterion/title 必填；kind 证据类型；
 *   source 来源标注（缺省 'worker'）；ref 外部引用（日志路径/截图 URL 等）；eventKey 幂等键。
 * @returns {{ok:boolean,evidence?:object,duplicate?:boolean}} 回写结果。
 */
export function recordWorkerEvidence(state, payload) {
  // 1. eventKey 幂等防重。
  if (payload.eventKey && state.idempotencyKeys[`worker-evidence:${payload.eventKey}`]) {
    return { ok: true, duplicate: true };
  }
  // 2. 校验任务/Run/证据三要素齐备。
  const t = findTask(state, payload.taskId);
  const run = state.runs.find(r => r.id === payload.runId);
  if (!t || !run) return { ok: false, reason: '任务或执行记录不存在' };
  const criterion = String(payload.criterion || '').trim();
  const title = String(payload.title || '').trim();
  if (!criterion || !title) return { ok: false, reason: '证据缺少 criterion 或 title' };
  // 3. 同轮同标准去重后写入证据。
  if (state.evidence.some(e => e.taskId === t.id && e.runId === run.id && e.criterion === criterion)) {
    return { ok: true, duplicate: true };
  }
  const ev = {
    id: uid(state, 'ev'),
    taskId: t.id,
    runId: run.id,
    criterion,
    title,
    kind: String(payload.kind || 'log'),
    source: String(payload.source || 'worker'),
    ref: payload.ref || null,
    createdAt: new Date().toISOString(),
  };
  state.evidence.push(ev);
  if (payload.eventKey) state.idempotencyKeys[`worker-evidence:${payload.eventKey}`] = { at: new Date().toISOString(), evidenceId: ev.id };
  recordChange(state, `「${t.title}」收到本轮证据：${title.slice(0, 40)}`);
  return { ok: true, evidence: ev };
}

/**
 * 回写 Worker 运行进展（步数/Token/费用/上下文占用/最新回复等遥测）。
 * @param {object} state 账本状态对象。
 * @param {object} payload 观测载荷：runId 必填；steps/tokens/cost/contextPct/ctxSegs/duration/
 *   stepNote/reply/lastActive/observed/sessionId/subagents 按需覆盖；completed 布尔（true 时收尾）。
 * @returns {{ok:boolean,run?:object}} 回写结果。
 */
export function recordWorkerProgress(state, payload) {
  // 1. 定位 Run。
  const run = state.runs.find(r => r.id === payload.runId);
  if (!run) return { ok: false, reason: '执行记录不存在' };
  // 2. 逐字段覆盖遥测（只覆盖显式传入字段，避免抹掉既有观测）。
  ['steps', 'tokens', 'cost', 'contextPct', 'duration', 'stepNote', 'reply', 'lastActive', 'observed', 'sessionId'].forEach(k => {
    if (payload[k] !== undefined) run[k] = payload[k];
  });
  if (Array.isArray(payload.ctxSegs)) run.ctxSegs = payload.ctxSegs;
  if (Array.isArray(payload.subagents)) run.subagents = payload.subagents;
  if (Array.isArray(payload.trace)) run.trace = payload.trace;
  // 3. Worker 声明完成或回合自然收尾：Run 转 completed，清理旧轮残留异常，任务推进到待验收/待补证。
  if (payload.completed === true && ['running', 'paused'].includes(run.status)) {
    run.status = 'completed';
    run.endedAt = new Date().toISOString();
    supersedeStaleTaskBlockers(state, run.taskId);
    const t = findTask(state, run.taskId);
    if (t && !['done', 'cancelled'].includes(t.status)) {
      if (payload.skipEvidenceGate === true) {
        t.status = 'review';
        recordChange(state, `「${t.title}」已完成本轮执行，可审阅结论`);
      } else {
        t.status = canAcceptTask(state, t.id).ok ? 'review' : 'candidate_acceptance';
        recordChange(state, `「${t.title}」执行完成，${t.status === 'review' ? '证据齐备待验收' : '证据不足已拦截待补证'}`);
      }
    }
  }
  return { ok: true, run };
}

/**
 * 回写 Worker 越界事件（写出 write_scopes 之外 / 触网 / 高危操作被拦截）。
 * @param {object} state 账本状态对象。
 * @param {object} payload 观测载荷：runId 必填；detail 越界详情；taskId 可选（缺省从 Run 反查）。
 * @returns {{ok:boolean,run?:object}} 回写结果；任务转 error 并自动压入处理栈。
 */
export function recordWorkerScopeExceeded(state, payload) {
  // 1. 定位 Run 与父任务。
  const run = state.runs.find(r => r.id === payload.runId);
  if (!run) return { ok: false, reason: '执行记录不存在' };
  const t = findTask(state, run.taskId);
  // 2. Run 标 error 并记录越界详情，任务转 error 由 syncStack 自动入栈。
  run.status = 'error';
  run.errorDetail = `越界拦截：${String(payload.detail || '超出授权范围')}`;
  run.stepNote = '越界操作已被 Host 拦截';
  if (t) t.status = 'error';
  recordChange(state, `「${t?.title || run.taskId}」越界被拦截：${String(payload.detail || '').slice(0, 40)}`);
  return { ok: true, run };
}

/**
 * 按可观测阶段更新命令投递状态（严格对应 HOST-BOUNDARIES 第 6 节证据分层）。
 * @param {object} state 账本状态对象。
 * @param {string} commandId 命令唯一 ID。
 * @param {string} stage 投递阶段：'inbox_accepted'|'claimed'|'admitted'|'delivered'|'failed'|'cancelled'。
 * @param {object} [detail] 阶段附加观测：sessionId/messageId/turn/error 等（原样存入 command.deliveryLog）。
 * @returns {{ok:boolean,command?:object}} 更新结果；delivered 时任务/Run 转 running 并弹出处理栈，
 *   failed 时标 error 并保留栈顶供原地重试。
 */
export function updateCommandDelivery(state, commandId, stage, detail = {}) {
  // 1. 校验命令与阶段枚举。
  const command = state.commands.find(c => c.id === commandId);
  if (!command) return { ok: false, reason: '命令不存在' };
  if (!DELIVERY_STATUSES.includes(stage) || stage === 'pending' || stage === 'unknown') {
    return { ok: false, reason: `非法投递阶段：${stage}` };
  }
  // 1.1 幂等防抖：同一条命令已 delivered 后，后续每步 tool/call 与 assistant/message 不得重复写日志或覆盖 waiting_decision/review 状态。
  if (command.deliveryStatus === 'delivered' && stage === 'delivered') {
    return { ok: true, command, duplicate: true };
  }
  // 2. 记录阶段流水（保留最近 12 条防膨胀）。
  command.deliveryStatus = stage;
  command.deliveryLog = command.deliveryLog || [];
  command.deliveryLog.push({ stage, at: new Date().toISOString(), ...detail });
  if (command.deliveryLog.length > 12) command.deliveryLog = command.deliveryLog.slice(-12);
  const t = findTask(state, command.taskId);
  const run = state.runs.find(r => r.id === command.runId);
  if (detail.sessionId && run) run.sessionId = detail.sessionId;
  // 2.1 终态/过期轮次守卫：已结项任务或已结束 Run 不被迟到投递事件覆盖回 running。
  if (t && ['done', 'cancelled', 'promoted'].includes(t.status)) {
    return { ok: true, command, ignored: 'terminal-task' };
  }
  if (run && ['completed', 'cancelled'].includes(run.status) && stage === 'delivered') {
    return { ok: true, command, ignored: 'terminal-run' };
  }
  // 3. delivered：指令真正进入模型对话表面，任务/Run 转 running，清理旧轮残留异常并弹出处理栈。
  if (stage === 'delivered') {
    if (run) {
      run.status = 'running';
      run.workerPresence = 'present';
      run.observed = run.observed || run.requested;
      run.stepNote = '已送达会话，正在按指令执行';
      run.lastActive = '刚刚';
      supersedeStaleTaskBlockers(state, command.taskId, run.id);
    }
    if (t) t.status = 'running';
    removeFromStack(state, 'task', command.taskId);
    recordChange(state, `指令已送达「${t?.title || command.taskId}」，已弹出处理栈并进入执行编队`);
    return { ok: true, command };
  }
  // 4. failed：标 error 并保留在栈顶（syncStack 会保持其资格），等待原地重试。
  if (stage === 'failed') {
    if (run) { run.status = 'error'; run.stepNote = '指令未送达，等待重试'; }
    if (t) t.status = 'error';
    recordChange(state, `投递失败：「${t?.title || command.taskId}」留在栈顶等待重试`);
    return { ok: true, command };
  }
  // 5. cancelled：命令作废，Run 回 paused 等待新指令。
  if (stage === 'cancelled') {
    if (run && run.status !== 'running') run.status = 'paused';
    recordChange(state, `命令 ${commandId} 已取消`);
    return { ok: true, command };
  }
  // 6. inbox_accepted / claimed / admitted：只推进证据分层，不越级承诺 running。
  if (run) run.stepNote = { inbox_accepted: '指令已进入 inbox', claimed: '指令已被 Turn 认领', admitted: '指令已进入模型对话表面' }[stage] || run.stepNote;
  return { ok: true, command };
}

/**
 * 启动对账：把会话已不存在的 running Run 标为 interrupted，任务转中断并自动压入处理栈尾。
 * @param {object} state 账本状态对象。
 * @param {Iterable<string>|Set<string>} liveSessionIds 当前 Host 存活会话 ID 集合。
 * @returns {{ok:true,interrupted:string[]}} 被标记中断的 Run ID 列表。
 */
export function reconcileRunningRuns(state, liveSessionIds) {
  // 1. 构造存活集合（兼容数组/Set）。
  const live = liveSessionIds instanceof Set ? liveSessionIds : new Set(liveSessionIds || []);
  const interrupted = [];
  const autoCompleted = [];
  // 2. 遍历非模拟活跃（running/paused）Run：存活运行中清理旧残留 failed 命令；失联则按尾帧订正 completed 或 interrupted。
  let cleanedStaleCommands = 0;
  state.runs.forEach(run => {
    if (run.simulated || !['running', 'paused'].includes(run.status)) return;
    const t = findTask(state, run.taskId);
    if (run.sessionId && live.has(run.sessionId)) {
      if (run.status === 'running' && t?.status === 'running' && (run.observed || (run.steps || 0) > 0)) {
        for (const cmd of state.commands || []) {
          if (cmd.runId === run.id && ['failed', 'unknown'].includes(cmd.deliveryStatus)) {
            cmd.deliveryStatus = 'cancelled';
            cleanedStaleCommands += 1;
          }
        }
      }
      return;
    }
    const lastTrace = Array.isArray(run.trace) && run.trace.length ? run.trace[run.trace.length - 1] : null;
    const alreadyDone = run.status === 'running' && lastTrace?.type === 'turn/end' && lastTrace?.reason === 'completed';
    if (alreadyDone) {
      run.status = 'completed';
      run.workerPresence = 'idle';
      run.stepNote = '启动对账：检测到该轮已正常完工';
      supersedeStaleTaskBlockers(state, run.taskId);
      if (t && t.status === 'running') t.status = 'review';
      autoCompleted.push(run.id);
      return;
    }
    run.status = 'interrupted';
    run.workerPresence = 'absent';
    run.stepNote = '启动对账：会话已不在运行列表';
    for (const cmd of state.commands) {
      if (cmd.runId === run.id && cmd.deliveryStatus === 'pending') cmd.deliveryStatus = 'failed';
    }
    if (t && ['running', 'todo'].includes(t.status)) t.status = 'interrupted';
    interrupted.push(run.id);
  });
  // 3. 同步处理栈并记录事实。
  if (interrupted.length || autoCompleted.length || cleanedStaleCommands > 0) {
    syncStack(state);
    if (autoCompleted.length) recordChange(state, `启动对账：${autoCompleted.length} 个已完工执行自动收口`);
    if (interrupted.length) recordChange(state, `启动对账：${interrupted.length} 个执行会话已失联，对应任务转中断并入栈`);
  }
  return { ok: true, interrupted, autoCompleted };
}