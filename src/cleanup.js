/**
 * 内阁三档清理引擎：preview 只读扫描 + apply 显式执行，运行中 Worker 与处理栈待办硬保护。
 * 一档安全归档（可逆）、二档静置待派发（默认不执行）、三档已合并旧 worktree 引用（默认不执行）。
 * 本模块只改内存账本，不做任何 Git/文件系统操作；worktree 清理仅移除账本内的引用登记。
 */

/**
 * 按 ID 查找任务实体（内部辅助）。
 * @param {object} state 账本状态对象。
 * @param {string} id 任务唯一 ID。
 * @returns {object|undefined} 命中的任务；不存在时 undefined。
 */
function taskOf(state, id) {
  return state.tasks.find(t => t.id === id);
}

/**
 * 按栈引用取业务实体（内部辅助，task / requirement 两类）。
 * @param {object} state 账本状态对象。
 * @param {{kind:string,id:string}} ref 栈内对象引用。
 * @returns {object|null} 对应实体；类型未知或不存在时 null。
 */
function entityOf(state, ref) {
  if (ref?.kind === 'requirement') return state.requirements.find(r => r.id === ref.id) || null;
  if (ref?.kind === 'task') return taskOf(state, ref.id) || null;
  return null;
}

/**
 * 扫描指定范围的可清理项与受保护跳过项（对应 neige_cleanup_preview，只读不改账本）。
 * @param {object} state 账本状态对象。
 * @param {object} [opts] 清理作用域：scope 'all'|'project'|'fleet'|'stack'|'time'（缺省 'all'）；
 *   projectId 指定项目 ID（'all' 或缺省表示全局）。
 * @returns {{scope:string,projectId:string|null,tier1Tasks:object[],tier1Reqs:object[],tier1Runs:object[],
 *   tier1Events:object[],tier2StaleTodos:object[],tier2PurgeRuns:object[],tier3Worktrees:object[],protectedRunning:number,protectedStack:number}}
 *   三档可清理清单与受保护统计（运行中 Worker 数、处理栈待办数）。
 */
export function computeCleanupPreview(state, opts = { scope: 'all' }) {
  // 1. 解析项目过滤条件（'all' 视为全局），并计算每个任务的最新一轮 Run。
  const pid = opts.projectId && opts.projectId !== 'all' ? opts.projectId : null;
  const matchProject = p => !pid || p === pid;
  const latestRunIdByTask = new Map();
  (state.runs || []).forEach((r, idx) => {
    const prev = latestRunIdByTask.get(r.taskId);
    const rank = (Number(r.attempt) || 1) * 100000 + idx;
    if (!prev || rank > prev.rank) latestRunIdByTask.set(r.taskId, { id: r.id, rank });
  });
  const isLatestRun = r => latestRunIdByTask.get(r.taskId)?.id === r.id;

  // 2. 一档（安全清屏归档）：已结/已取消任务、已验收需求、已结/归档任务的全部非运行中 Run（含 interrupted/error）
  //    及已被新轮取代的历史中断/异常 Run、已读事件。处理栈与稍后再看内条目硬保护，运行中 Run 永不入清单。
  const stackKeys = new Set((state.stackOrder || []).map(ref => `${ref.kind}:${ref.id}`));
  const laterKeys = new Set((state.laterOrder || []).map(ref => `${ref.kind}:${ref.id}`));
  const inStackOrLater = (kind, id) => stackKeys.has(`${kind}:${id}`) || laterKeys.has(`${kind}:${id}`);
  const tier1Tasks = state.tasks.filter(t =>
    matchProject(t.projectId) && !t.archived && ['done', 'cancelled'].includes(t.status) && !inStackOrLater('task', t.id));
  const tier1Reqs = state.requirements.filter(r =>
    matchProject(r.projectId) && !r.archived && r.status === 'accepted' && !inStackOrLater('requirement', r.id));
  const tier1Runs = state.runs.filter(r => {
    if (r.archived || ['running', 'paused'].includes(r.status)) return false;
    const parent = taskOf(state, r.taskId);
    if (!parent) return !pid;
    if (!matchProject(parent.projectId)) return false;
    const parentClosed = parent.archived || ['done', 'cancelled', 'promoted'].includes(parent.status);
    if (parentClosed) return ['completed', 'failed', 'cancelled', 'interrupted', 'error'].includes(r.status);
    // 活跃任务已被更新轮次覆盖的旧轮中断/异常/取消留痕也可在一档安全归档。
    return !isLatestRun(r) && ['interrupted', 'error', 'cancelled'].includes(r.status);
  });
  const tier1Events = state.events.filter(e => e.read);

  // 3. 二档（清理废弃项，需显式确认）：
  //    - tier2StaleTodos：静置 >= 5 天的未派发 todo（栈内/稍后再看硬保护）；
  //    - tier2PurgeRuns：彻底移除已归档或已失效的历史 interrupted/error/cancelled 执行留痕（运行中与栈内最新轮硬保护）。
  const tier2StaleTodos = state.tasks.filter(t =>
    matchProject(t.projectId) && !t.archived && t.status === 'todo' && (t.ageDays ?? 0) >= 5 && !inStackOrLater('task', t.id));
  const tier2PurgeRuns = state.runs.filter(r => {
    if (['running', 'paused'].includes(r.status)) return false;
    const parent = taskOf(state, r.taskId);
    if (parent && !matchProject(parent.projectId)) return false;
    if (!parent && pid) return false;
    if (r.archived) return true;
    if (!['interrupted', 'error', 'cancelled'].includes(r.status)) return false;
    if (!parent || parent.archived || ['done', 'cancelled', 'promoted'].includes(parent.status)) return true;
    if (!isLatestRun(r)) return true;
    return !inStackOrLater('task', parent.id);
  });

  // 4. 三档（执行残留，默认不勾选）：已合并的旧 Git Worktree 账本引用；仍被活跃 Run 占用的分支硬保护。
  const activeBranches = new Set(
    state.runs.filter(r => ['running', 'paused'].includes(r.status)).map(r => {
      const parent = taskOf(state, r.taskId);
      return parent ? `${parent.workspaceId}:${parent.worktreeBranch}` : null;
    }).filter(Boolean),
  );
  const tier3Worktrees = [];
  state.projects.filter(p => matchProject(p.id)).forEach(p => {
    (p.workspaceIds || []).forEach(wsId => {
      const ws = state.workspaces.find(w => w.id === wsId);
      (ws?.mergedWorktrees || []).forEach(branch => {
        if (activeBranches.has(`${ws.id}:${branch}`)) return;
        tier3Worktrees.push({ projectId: p.id, workspaceId: ws.id, workspaceName: ws.name, branch });
      });
    });
  });
  // 5. 受保护跳过项统计：正在运行的 Worker 与处理栈内待处理项，绝不误伤。
  const protectedRunning = state.runs.filter(r => {
    const parent = taskOf(state, r.taskId);
    return parent && matchProject(parent.projectId) && r.status === 'running';
  }).length;
  const protectedStack = (state.stackOrder || []).filter(ref => matchProject(entityOf(state, ref)?.projectId)).length;
  return {
    scope: opts.scope || 'all',
    projectId: pid,
    tier1Tasks,
    tier1Reqs,
    tier1Runs,
    tier1Events,
    tier2StaleTodos,
    tier2PurgeRuns,
    tier3Worktrees,
    protectedRunning,
    protectedStack,
  };
}

/**
 * 执行选定档位的清理动作（对应 neige_cleanup_apply；二三档必须显式传 true 才执行）。
 * @param {object} state 账本状态对象（原地修改：archived 标记 / cancelled 状态 / 彻底移除废弃执行留痕 / worktree 引用移除）。
 * @param {object} [opts] 参数：scope/projectId 同 preview；tier1 布尔（一档归档）；
 *   tier2 布尔（二档取消静置 todo 并彻底清除历史异常/已归档执行留痕，缺省 false）；tier3 布尔（三档移除已合并 worktree 引用，缺省 false）。
 * @returns {{summary:string,stats:{archivedTasks:number,archivedRequirements:number,archivedRuns:number,
 *   removedEvents:number,cancelledTodos:number,purgedRuns:number,removedWorktrees:number,protectedRunning:number,protectedStack:number}}}
 *   summary 为可直接汇报给用户的中文回执；stats 为精确计数。
 */
export function applyCleanup(state, opts = {}) {
  // 1. 重新扫描以确保数据实时准确（preview 与 apply 之间可能有并发变更）。
  const preview = computeCleanupPreview(state, opts);
  const parts = [];
  const stats = {
    archivedTasks: 0, archivedRequirements: 0, archivedRuns: 0, removedEvents: 0,
    cancelledTodos: 0, purgedRuns: 0, removedWorktrees: 0,
    protectedRunning: preview.protectedRunning, protectedStack: preview.protectedStack,
  };
  // 2. 一档：清屏归档（可逆，只打 archived 标记，不动账本历史正文）。
  if (opts.tier1) {
    preview.tier1Tasks.forEach(t => { t.archived = true; });
    preview.tier1Reqs.forEach(r => { r.archived = true; });
    preview.tier1Runs.forEach(r => { r.archived = true; });
    stats.archivedTasks = preview.tier1Tasks.length;
    stats.archivedRequirements = preview.tier1Reqs.length;
    stats.archivedRuns = preview.tier1Runs.length;
    if (opts.scope === 'all' || opts.scope === 'stack' || !opts.scope) {
      stats.removedEvents = preview.tier1Events.length;
      state.events = state.events.filter(e => !e.read);
    }
    const n = stats.archivedTasks + stats.archivedRequirements + stats.archivedRuns;
    if (n > 0 || stats.removedEvents > 0) {
      parts.push(`归档 ${stats.archivedTasks} 条已结任务、${stats.archivedRequirements} 个已结需求、${stats.archivedRuns} 条历史执行、清除 ${stats.removedEvents} 条已读事件`);
    }
  }
  // 3. 二档：取消长期静置待派发，并彻底清除历史中断/异常/已归档执行留痕及其关联旧命令（运行中与栈内硬保护）。
  if (opts.tier2) {
    if (preview.tier2StaleTodos.length) {
      preview.tier2StaleTodos.forEach(t => { t.status = 'cancelled'; t.archived = true; });
      stats.cancelledTodos = preview.tier2StaleTodos.length;
      parts.push(`清理 ${stats.cancelledTodos} 条静置 >= 5 天待派发`);
    }
    // 3.1 若同时勾选了一档，重新采集刚被一档归档的 Run，一并按二档请求彻底清除。
    const purgeList = opts.tier1 ? computeCleanupPreview(state, opts).tier2PurgeRuns : preview.tier2PurgeRuns;
    if (purgeList.length) {
      const purgeIds = new Set(purgeList.map(r => r.id));
      state.runs = state.runs.filter(r => !purgeIds.has(r.id));
      state.commands = (state.commands || []).filter(c => !c.runId || !purgeIds.has(c.runId));
      state.evidence = (state.evidence || []).filter(e => !e.runId || !purgeIds.has(e.runId));
      state.decisions = (state.decisions || []).filter(d => !d.runId || !purgeIds.has(d.runId) || d.status === 'pending');
      stats.purgedRuns = purgeList.length;
      parts.push(`彻底清除 ${stats.purgedRuns} 条历史异常/已归档执行留痕`);
    }
  }
  // 4. 三档：移除已合并孤立 worktree 的账本引用（显式勾选才执行；绝不触碰真实 Git 目录）。
  if (opts.tier3 && preview.tier3Worktrees.length) {
    preview.tier3Worktrees.forEach(wt => {
      const ws = state.workspaces.find(w => w.id === wt.workspaceId);
      if (ws) {
        ws.mergedWorktrees = (ws.mergedWorktrees || []).filter(b => b !== wt.branch);
        ws.worktrees = (ws.worktrees || []).filter(b => b !== wt.branch);
      }
    });
    stats.removedWorktrees = preview.tier3Worktrees.length;
    parts.push(`清理 ${stats.removedWorktrees} 个已合并旧 worktree 引用`);
  }
  // 5. 拼装中文回执：含作用域名、各档计数与受保护跳过统计。
  const proj = preview.projectId ? state.projects.find(p => p.id === preview.projectId) : null;
  const scopeName = proj ? `「${proj.name}」` : '全局';
  const summary = parts.length
    ? `已清理${scopeName}：${parts.join('；')}。受保护跳过：${stats.protectedRunning} 个运行中、${stats.protectedStack} 项待处理。`
    : `${scopeName}当前没有需要清理的条目（已保留 ${stats.protectedRunning} 个运行中与 ${stats.protectedStack} 项待处理）。`;
  return { summary, stats };
}