/**
 * 内阁秘书有界上下文注入生成器：三层结构（栈顶唯一全量展开 + 处理栈/编队实时摘要 + 每项目 1 行薄摘要）。
 * 硬截断总字符数 <= 3600（约 1200 tokens），绝不塞历史任务与 subagent 全文；
 * 让首辅在收到「进度如何」或后台通知时无需吞整本账本即可秒级精准汇报。
 */

import { syncStack, stackMeta } from './reducer.js';
import { MODEL_TIER_DEFS, normalizeModelPolicy, normalizeWorkerPolicy } from './contract.js';

/** 上下文总字符预算上限（硬约束，超出即截断）。 */
const CONTEXT_CHAR_BUDGET = 3600;

/**
 * 按 ID 查找项目实体（内部辅助）。
 * @param {object} state 账本状态对象。
 * @param {string|null} id 项目唯一 ID。
 * @returns {object|undefined} 命中的项目；不存在时 undefined。
 */
function projectOf(state, id) {
  return state.projects.find(p => p.id === id);
}

/**
 * 按栈引用取业务实体（内部辅助）。
 * @param {object} state 账本状态对象。
 * @param {{kind:string,id:string}} ref 栈内对象引用。
 * @returns {object|null} 对应实体；不存在时 null。
 */
function entityOf(state, ref) {
  if (ref?.kind === 'requirement') return state.requirements.find(r => r.id === ref.id) || null;
  if (ref?.kind === 'task') return state.tasks.find(t => t.id === ref.id) || null;
  return null;
}

/**
 * 按任务收集每个任务的最新一轮非归档 Run，避免历史旧轮干扰编队与项目计数。
 * @param {object} state 账本状态对象。
 * @returns {Map<string, object>} taskId → 最新 Run 映射。
 */
function latestRunMap(state) {
  const map = new Map();
  for (const r of state.runs || []) {
    if (r.archived) continue;
    const prev = map.get(r.taskId);
    if (!prev || (r.attempt || 1) > (prev.attempt || 1)) map.set(r.taskId, r);
  }
  return map;
}

/**
 * 将长文本压缩为单行定长摘要。
 * @param {string} raw 原始正文。
 * @param {number} maxLen 最大字符长度。
 * @returns {string} 单行摘要。
 */
function briefText(raw, maxLen = 90) {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

/**
 * 构建下一轮发送给秘书 LLM 的三层有界上下文文本。
 * @param {object} state 账本状态对象（会先执行 syncStack 规范化处理栈）。
 * @param {object} [opts] 可选参数：charBudget 数字（自定义字符上限，缺省 3600，不得超过 3600）；
 *   stackDirectoryLimit 数字（第 2 层目录条数，缺省 10）。
 * @returns {string} 结构化中文文本块，总长度硬保证 <= min(opts.charBudget, 3600)。
 */
export function buildSecretaryContext(state, opts = {}) {
  // 1. 同步处理栈并解析预算（自定义预算只能更紧，不能突破 3600 硬上限）。
  syncStack(state);
  const budget = Math.min(CONTEXT_CHAR_BUDGET, Math.max(200, Number(opts.charBudget) || CONTEXT_CHAR_BUDGET));
  const dirLimit = Math.max(1, Number(opts.stackDirectoryLimit) || 10);
  const latestByTask = latestRunMap(state);

  // 2. 第 1 层：栈顶 #1 完整卷宗（唯一展开项：状态/原因/项目规则/卡点建议/最近执行摘要）。
  const topRef = state.stackOrder[0];
  let layer1 = '【1. 当前栈顶 #1】处理栈已空，当前无待办阻塞。';
  if (topRef) {
    const entity = entityOf(state, topRef);
    const meta = stackMeta(state, topRef);
    const proj = projectOf(state, entity?.projectId);
    const dec = topRef.kind === 'task' ? state.decisions.find(d => d.taskId === entity?.id && d.status === 'pending') : null;
    const run = topRef.kind === 'task' ? latestByTask.get(entity?.id) : null;
    const effTags = [...new Set([...(proj?.tags || []), ...(entity?.tags || [])])];
    layer1 = [
      `【1. 当前栈顶 #1（唯一展开）】${topRef.kind === 'requirement' ? '[需求]' : '[任务]'} ${proj?.name || '直属任务'} · ${entity?.title || ''}${effTags.length ? ` [${effTags.join(', ')}]` : ''}`,
      `- 状态：${meta.badge} | 原因：${briefText(meta.reason, 120)}`,
      `- 项目规则：${proj?.policy || '无'}`,
      dec ? `- 卡点：${briefText(dec.blocker, 140)} | 建议：${dec.suggestKey || '无'} (${briefText(dec.suggestReason, 80)})` : '',
      run ? `- 最近执行：${run.id} / ${run.sessionId || '待分配'} (${run.status}, 模型 ${run.observed || run.requested || '未定'}) · ${briefText(run.reply || run.stepNote, 120)}` : '',
    ].filter(Boolean).join('\n');
  }

  // 3. 第 2 层：处理栈目录 + 后台编队实时摘要（刚完赛/运行中/异常）+ 近期变动。
  const directory = state.stackOrder.slice(0, dirLimit).map((ref, i) => {
    const m = stackMeta(state, ref);
    return `  #${i + 1} [${projectOf(state, m.projectId)?.short || '直属'}] ${m.title} (${m.badge})`;
  });
  if (state.stackOrder.length > dirLimit) directory.push(`  … 其余 ${state.stackOrder.length - dirLimit} 项已省略，按需调工具查询`);

  const fleetLines = [];
  const runningRuns = [];
  const completedRuns = [];
  const erroredRuns = [];
  for (const [taskId, run] of latestByTask.entries()) {
    const t = state.tasks.find(item => item.id === taskId && !item.archived);
    if (!t || ['done', 'cancelled'].includes(t.status)) continue;
    const tag = projectOf(state, t.projectId)?.short || '直属';
    if (run.status === 'running') {
      runningRuns.push(`  · [运行] [${tag}] ${t.title} (${run.observed || run.requested || '默认'}, ${run.steps || 0}步)`);
    } else if (run.status === 'completed') {
      completedRuns.push(`  · [已完赛] [${tag}] ${t.title}：${briefText(run.reply || run.stepNote, 90) || '已结束'}`);
    } else if (['error', 'interrupted'].includes(run.status)) {
      erroredRuns.push(`  · [${run.status === 'error' ? '异常' : '中断'}] [${tag}] ${t.title}：${briefText(run.errorDetail || run.stepNote, 80)}`);
    }
  }
  if (completedRuns.length) fleetLines.push('刚完赛待审阅：', ...completedRuns.slice(0, 5));
  if (erroredRuns.length) fleetLines.push('编队异常/中断：', ...erroredRuns.slice(0, 5));
  if (runningRuns.length) fleetLines.push(`正在后台运行（${runningRuns.length}）：`, ...runningRuns.slice(0, 6));

  const layer2 = [
    `【2. 处理栈顺序（共 ${state.stackOrder.length} 项）与编队实时态势】`,
    ...directory,
    ...fleetLines,
    '近期变动（秘书自动感知）：',
    ...state.recentChanges.slice(0, 5).map(c => `  · ${c}`),
  ].join('\n');

  // 4. 第 3 层：每项目 1 行薄摘要（按活跃任务统计，不被历史旧异常误报）+ 直属任务汇总行。
  const activeTasks = (state.tasks || []).filter(t => !t.archived && !['done', 'cancelled'].includes(t.status));
  const directStackN = state.stackOrder.filter(ref => !entityOf(state, ref)?.projectId).length;
  const directRunN = activeTasks.filter(t => !t.projectId && t.status === 'running').length;
  const directErrN = activeTasks.filter(t => !t.projectId && ['error', 'interrupted'].includes(t.status)).length;
  const layer3 = [
    '【3. 全局项目态势（每项目 1 行，详情按需调 neige_query_ledger / neige_inspect_run）】',
    ...(directStackN || directRunN || directErrN ? [`  · [直属独立任务]: 待我 ${directStackN} | 运行 ${directRunN} | 异常 ${directErrN}`] : []),
    ...state.projects.map(p => {
      const projTasks = activeTasks.filter(t => t.projectId === p.id);
      const stackN = state.stackOrder.filter(ref => entityOf(state, ref)?.projectId === p.id).length;
      const runN = projTasks.filter(t => t.status === 'running').length;
      const errN = projTasks.filter(t => ['error', 'interrupted'].includes(t.status)).length;
      const tagText = Array.isArray(p.tags) && p.tags.length ? ` [${p.tags.join(', ')}]` : '';
      return `  · ${p.name}${tagText}: 待我 ${stackN} | 运行 ${runN} | 异常 ${errN}${p.status === 'on_hold' ? ' [已搁置]' : ''}`;
    }),
  ].join('\n');

  // 4.5 第 4 层（可选紧凑策略摘要）：注入全局默认策略规则 + 项目专属绑定 + Worker 护栏，让秘书按策略分流派发。
  const mp = normalizeModelPolicy(state.settings?.modelPolicy);
  const wp = normalizeWorkerPolicy(state.settings?.workerPolicy);
  const fmtRoute = r => (r ? `${r.provider}/${r.model}${r.effort ? `(${r.effort})` : ''}` : '');
  const fmtStrat = (s) => {
    if (!s) return '';
    if (s.mode === 'fixed') return `${s.name}[固定顺位:${(s.defaultModels || []).map(fmtRoute).join(' > ') || '默认'}]`;
    const ruleText = (s.rules || []).slice(0, 6).map(r => `${r.name}=${(r.models || []).map(fmtRoute).join(' > ') || '未配'}`).join(' | ');
    const fbText = s.defaultModels?.length ? `兜底=${s.defaultModels.map(fmtRoute).join(' > ')}` : '';
    return `${s.name}(${[ruleText, fbText].filter(Boolean).join(' ; ') || '未配模型'})`;
  };
  const policyLines = [];
  const stratById = new Map((mp.strategies || []).map(s => [s.id, s]));
  const defStrat = mp.defaultStrategyId ? stratById.get(mp.defaultStrategyId) : null;
  if (defStrat) {
    policyLines.push(`  · 全局默认策略：${fmtStrat(defStrat)}`);
    if (defStrat.guidanceText) policyLines.push(`  · 策略选型说明：${briefText(defStrat.guidanceText, 200)}`);
  }
  const boundEntries = Object.entries(mp.projectBindings || {})
    .map(([pid, sid]) => {
      const p = projectOf(state, pid);
      const s = stratById.get(sid);
      return p && s ? `${p.short || p.name}→${fmtStrat(s)}` : '';
    })
    .filter(Boolean);
  if (boundEntries.length) policyLines.push(`  · 项目专属策略：${boundEntries.slice(0, 5).join(' ； ')}`);
  // 向下兼容旧版扁平字段展示。
  if (!defStrat) {
    if (mp.workerDefault) policyLines.push(`  · Worker 默认模型：${fmtRoute(mp.workerDefault)}`);
    const tierSummary = MODEL_TIER_DEFS
      .filter(d => mp.tiers?.[d.key])
      .map(d => `${d.key}=${fmtRoute(mp.tiers[d.key])}`);
    if (tierSummary.length) policyLines.push(`  · 场景档位（派发传 modelTier）：${tierSummary.join(' | ')}`);
    if (mp.fallbackChain.length) policyLines.push(`  · 故障转移链：${mp.fallbackChain.map(fmtRoute).join(' → ')}`);
    if (mp.guidanceText) policyLines.push(`  · 模型选型规则：${briefText(mp.guidanceText, 240)}`);
  }
  policyLines.push(`  · Worker 护栏：并发上限 ${wp.maxConcurrent} | 单回合上限 ${wp.maxStepsPerTurn} 步 | 目录冲突=${wp.cwdConflictPolicy} | 异常恢复=${wp.recoveryPolicy}${wp.allowSubagents ? '' : ' | 禁子代理'}`);
  const layer4 = `【4. 当前模型与 Worker 策略（用户配置，只读遵循）】\n${policyLines.join('\n')}`;

  // 5. 拼装并做硬截断：优先保第 1 层完整，超预算时从尾部截断并附省略标记。
  let text = `${layer1}\n\n${layer2}\n\n${layer3}\n\n${layer4}`;
  if (text.length > budget) {
    const marker = '\n…[上下文超预算已截断，详情调工具查询]';
    text = text.slice(0, budget - marker.length) + marker;
  }
  return text;
}
