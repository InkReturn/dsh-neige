/**
 * 内阁独立 Session Worker 运行时：模型预检、受限工具、原生问询收编、投递证据与实时遥测。
 * 所有业务事实均经 ledger store 写链入账；本模块不把工具调用意图伪装成执行结果。
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
  recordChange,
  recordWorkerDecision,
  recordWorkerEvidence,
  recordWorkerProgress,
  recordWorkerScopeExceeded,
  updateCommandDelivery,
  reconcileRunningRuns,
} from './reducer.js';
import {
  MODEL_TIER_DEFS,
  normalizeModelPolicy,
  normalizeWorkerPolicy,
  normalizeRouteChain,
  resolveEffectiveStrategy,
  mergeEffectiveWorkerPolicy,
} from './contract.js';

const WORKER_PROMPT = `你是后台独立执行 Worker，只在当前指派任务的授权范围内工作。
- 仅专注完成本任务及其目标，不直接管理全局项目账本。
- 若发现当前会话缺少完成任务所必需的基础工具（如文件读取、检索或终端命令），**严禁用桌面自动化（cua_driver_native）反复开窗口截图变通硬凑**，请立即调用 neige_request_decision 如实上报工具缺失并暂停回合。
- 需要人类拍板业务方向时调用 neige_request_decision 提交选项，该工具成功后当前回合暂停。
- 需要与其它后台 Worker 协同（如前后端接口对齐、请求首辅转发信息给协作 Worker）时，调用 neige_report_progress 并设 notifyChief=true 说明协同诉求。
- 涉及改代码/跑测试时可用 neige_submit_evidence 附关键命令证据；只读盘点、调研或文档梳理任务直接输出清晰结论即可自然收工，无需为凑格式反复交证。
- 发现超出任务授权边界时调用 neige_report_scope_exceeded。
- 若派生下级子代理协作，子代理无权直接交账，须由你核验后再统一汇报。`;

const DEFAULT_MAX_STEPS_PER_TURN = 120;
const SINGLE_TOOL_REPEAT_LIMIT = 15;
const CYCLE_TOOL_REPEAT_ROUNDS = 6;

/**
 * 从 DSH turn/end 的 reason 对象安全提取可读错误信息，避免出现 "[object Object]"。
 * @param {object|undefined|null} reason turn/end 事件中的 reason 字段。
 * @returns {string} 可读错误摘要文本。
 */
function formatTurnEndError(reason) {
  // 1. 优先读取结构化 error.message 与 code，再兜底顶层 message 与 JSON 序列化。
  if (!reason) return 'Worker 回合执行异常';
  const err = reason.error;
  if (typeof err === 'string' && err.trim()) return err.trim();
  if (err && typeof err === 'object') {
    const msg = typeof err.message === 'string' && err.message.trim() ? err.message.trim() : '';
    const code = typeof err.code === 'string' && err.code.trim() ? err.code.trim() : '';
    if (msg && code && !msg.includes(code)) return `[${code}] ${msg}`;
    if (msg) return msg;
    try { return JSON.stringify(err).slice(0, 300); } catch { /* 兜底 */ }
  }
  if (typeof reason.message === 'string' && reason.message.trim()) return reason.message.trim();
  return reason.kind === 'aborted' ? 'Worker 回合被中止' : 'Worker 回合执行异常';
}

/**
 * 检测当前回合工具调用序列是否陷入机械死循环（单一工具连续重复，或 2~3 工具周期连续重复）。
 * @param {string[]} recentTools 当前回合按时间顺序记录的近期工具名列表。
 * @param {{singleToolRepeatLimit?:number,cycleToolRepeatRounds?:number}} [limits] 可选策略阈值覆盖。
 * @returns {string|null} 命中疑似跑飞时返回可读软提醒文案；正常返回 null。
 */
function detectToolLoop(recentTools, limits = {}) {
  const singleLimit = Number.isFinite(Number(limits.singleToolRepeatLimit)) ? Number(limits.singleToolRepeatLimit) : SINGLE_TOOL_REPEAT_LIMIT;
  const cycleRounds = Number.isFinite(Number(limits.cycleToolRepeatRounds)) ? Number(limits.cycleToolRepeatRounds) : CYCLE_TOOL_REPEAT_ROUNDS;
  const n = recentTools.length;
  // 1. 检测单一工具连续重复 >= singleLimit 次（如同一工具无休止失败重试）。
  if (n >= singleLimit) {
    const tail = recentTools.slice(-singleLimit);
    if (tail.every(name => name === tail[0])) {
      return `疑似跑飞提醒：连续重复调用 ${tail[0]} 达 ${singleLimit} 次（仅记录 warning，不中止回合）`;
    }
  }
  // 2. 检测长度 2~3 的固定工具序列连续重复 >= cycleRounds 轮（如 launch_app -> get_window_state -> kill_app）。
  for (const period of [2, 3]) {
    const windowSize = period * cycleRounds;
    if (n < windowSize) continue;
    const tail = recentTools.slice(-windowSize);
    const pattern = tail.slice(0, period);
    // 排除周期内部全相同（已由规则 1 处理）且忽略常见只读交替组合（read/grep/glob）。
    const isReadOnlyNormal = pattern.every(name => ['read', 'grep', 'glob', 'edit'].includes(name));
    if (isReadOnlyNormal) continue;
    let matched = true;
    for (let i = period; i < windowSize; i += 1) {
      if (tail[i] !== pattern[i % period]) { matched = false; break; }
    }
    if (matched) {
      return `疑似跑飞提醒：连续 ${cycleRounds} 轮重复执行「${pattern.join(' → ')}」（仅记录 warning，不中止回合）`;
    }
  }
  return null;
}

/**
 * 判断 Worker 报错文案是否属于可按规则顺序自动切另一中转/模型顶上的额度或通道故障。
 * @param {string} errText 错误摘要文本。
 * @returns {boolean} 命中限流、额度/余额不足、欠费、无可用渠道或上游通道故障返回 true。
 */
function isQuotaOrTransientModelError(errText) {
  return /429|402|403|500|502|503|504|quota|rate\s*limit|too\s*many\s*requests|balance|billing|credit|exhausted|insufficient|no\s*available\s*channel|upstream|overloaded|bad\s*gateway|service\s*unavailable|ECONNRESET|ETIMEDOUT|fetch\s*failed|额度|余额不足|欠费|配额|次数已用完|限流|无可用渠道|渠道不可用|通道|服务不可用|负载/i.test(String(errText || ''));
}

let cachedInstallModelSelection = undefined;
/**
 * 尽力从宿主已安装的 @deepseek-ai/dsh-agent 加载 installModelSelection（纯本地单测无该包时安全回退为 null）。
 * @returns {Promise<Function|null>} installModelSelection 函数或 null。
 */
async function loadInstallModelSelection() {
  if (cachedInstallModelSelection !== undefined) return cachedInstallModelSelection;
  try {
    const mod = await import('@deepseek-ai/dsh-agent');
    cachedInstallModelSelection = typeof mod?.installModelSelection === 'function' ? mod.installModelSelection : null;
  } catch {
    cachedInstallModelSelection = null;
  }
  return cachedInstallModelSelection;
}

/**
 * 从 Session 消息正文中提取纯文本。
 * @param {unknown} content 消息正文，可为字符串或内容块数组。
 * @returns {string} 拼接后的文本；无文本块时返回空串。
 */
function textOf(content) {
  // 1. 字符串消息直接返回，块消息只拼接 text 类型内容。
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => part?.type === 'text').map(part => part.text ?? '').join('');
}

/**
 * 构造可贯穿 inbox、Turn 与 Session 事件的用户消息。
 * @param {string} text 交给 Worker 的指令正文。
 * @param {string} [id] 可选稳定消息 ID，缺省生成 UUID。
 * @returns {object} DSH user 消息，id 用于全链路投递取证。
 */
function makeWorkerMessage(text, id = randomUUID()) {
  // 1. 固定 role/source，避免被识别成 Worker 自主输出。
  return { role: 'user', id, content: [{ type: 'text', text }], source: { kind: 'user' } };
}

/**
 * 把模型覆盖配置归一化为 DSH agentOptions 所需字段。
 * @param {object|null|undefined} value 对话或任务级模型覆盖，effort 与 reasoningEffort 均可输入。
 * @param {string} source 配置来源说明，用于 Run 三层事实审计。
 * @returns {{provider:string,model:string,reasoningEffort?:string,source:string}|null} 规范化配置；无有效路由时返回 null。
 */
function normalizeModel(value, source) {
  // 1. 拒绝空路由，保留模型 ID 原始大小写。
  if (!value?.provider || !value?.model) return null;
  // 2. 仅整理字段名，不做别名替换或全局默认写入；缺失 effort 时不写入 undefined 字段。
  const effort = value.reasoningEffort ?? value.effort;
  return {
    provider: String(value.provider),
    model: String(value.model),
    ...(effort ? { reasoningEffort: String(effort) } : {}),
    source,
  };
}

/**
 * 将用户拍板选择转换成原生 AskUserQuestionAnswer。
 * @param {Array<object>} questions 原生问题列表，答案必须逐 id 对应。
 * @param {string} choice 主会话选项 key（A/B/custom）或明确选项文本。
 * @param {string} [instruction] 拍板附加限制；custom 时作为自由文本答案。
 * @returns {{answers:Array<{id:string,selected:string[],custom?:string}>}} 可原路 resolve 的结构化答案。
 */
function buildNativeAnswer(questions, choice, instruction = '') {
  // 1. 每个问题都必须有一个答案项，避免原生服务以 BAD_ANSWER 拒绝。
  return {
    answers: questions.map((question, index) => {
      const options = Array.isArray(question.options) ? question.options : [];
      const optionIndex = choice === 'A' ? 0 : choice === 'B' ? 1 : -1;
      const direct = options.find(option => option.label === choice || option.key === choice);
      const selected = choice === 'custom'
        ? []
        : [direct?.label ?? options[optionIndex]?.label ?? choice].filter(Boolean);
      // 2. 多问题时把选择应用到全部问题；附加说明只写在首项，保持语义清楚。
      const answer = { id: question.id ?? `question-${index + 1}`, selected };
      if (instruction || choice === 'custom') answer.custom = instruction || choice;
      return answer;
    }),
  };
}

/**
 * 创建内阁 Worker 管理器。
 * @param {object} ctx DSH Cordis 上下文，提供 agents/llm/sessions/subagents/tokenMeter 等宿主服务。
 * @param {object} store 内阁账本 Store，提供 getState/mutate/getSnapshot/subscribe。
 * @returns {object} Worker 派发、原生问题回填、启动对账、快照增强与销毁方法集合。
 */
export function createWorkerManager(ctx, store, options = {}) {
  const secretaryManager = options?.secretaryManager ?? null;
  const notifier = options?.notifier ?? null;
  const maxStepsPerTurn = Math.max(5, Number(options?.maxStepsPerTurn) || DEFAULT_MAX_STEPS_PER_TURN);
  const workerHandles = new Map();
  const workerDisposersByRunId = new Map();
  const workerSessionIds = new Set();
  const attachedWorkerAgents = new WeakSet();
  const pendingNativeQuestions = new Map();
  const ownedDisposers = new Set();
  const telemetryCache = new Map();
  const inflightTelemetry = new Set();
  const hotTelemetry = new Map();
  const telemetryListeners = new Set();
  const TELEMETRY_TTL_MS = 5000;
  let disposed = false;

  function emitTelemetryChange(runId, payload = null) {
    for (const fn of telemetryListeners) {
      try { fn(runId, payload); } catch { /* 忽略单个监听异常 */ }
    }
  }

  /**
   * 更新某 Run 的内存态热遥测（不触发账本写盘、不递增 version），并通知节流 SSE 广播器。
   * @param {string} runId 目标执行记录 ID。
   * @param {object} patch 热态补丁（steps/tokens/stepNote/reply/lastActive/observed/traceEntry）。
   * @returns {object} 更新后的热态条目。
   */
  function updateHotTelemetry(runId, patch = {}) {
    const cur = hotTelemetry.get(runId) ?? { trace: [], _seq: 0 };
    cur._seq = (cur._seq || 0) + 1;
    if (patch.steps !== undefined) cur.steps = patch.steps;
    if (patch.tokens !== undefined) cur.tokens = patch.tokens;
    if (patch.stepNote !== undefined) cur.stepNote = patch.stepNote;
    if (patch.reply !== undefined) cur.reply = patch.reply;
    if (patch.observed !== undefined) cur.observed = patch.observed;
    if (patch.lastActive !== undefined) cur.lastActive = patch.lastActive;
    if (patch.traceEntry) {
      cur.trace = [...(Array.isArray(cur.trace) ? cur.trace : []), {
        at: new Date().toISOString(),
        ...patch.traceEntry,
      }].slice(-12);
    }
    hotTelemetry.set(runId, cur);
    emitTelemetryChange(runId, cur);
    return cur;
  }

  /**
   * 在回合落盘结束后按版本号安全回收该 Run 的热遥测与遥测缓存（避免长跑内存只增不减）。
   * @param {string} runId 目标执行记录 ID。
   * @param {number|undefined} expectedSeq 落盘前捕获的热遥测序号，若有更新事件则跳过回收。
   * @returns {void}
   */
  function pruneRunTelemetryIfIdle(runId, expectedSeq) {
    const latestRun = store.getState()?.runs?.find(r => r.id === runId);
    if (latestRun && ['running', 'paused'].includes(latestRun.status)) return;
    const cur = hotTelemetry.get(runId);
    if (!cur || expectedSeq === undefined || cur._seq === expectedSeq) {
      hotTelemetry.delete(runId);
    }
    telemetryCache.delete(runId);
  }

  /** 注册内存热遥测变更订阅（供 SSE 节流推送消费）。 */
  function onTelemetryChange(listener) {
    telemetryListeners.add(listener);
    return () => { telemetryListeners.delete(listener); };
  }

  /** 原地向指定 Run 追加轨迹并保留最近 12 条（用于合并到同一次 mutate 中，减少写盘风暴）。 */
  function pushRunTrace(runObj, type, detail = {}) {
    if (!runObj) return;
    runObj.trace = [...(Array.isArray(runObj.trace) ? runObj.trace : []), {
      type,
      at: new Date().toISOString(),
      ...detail,
    }].slice(-12);
    runObj.lastActive = '刚刚';
  }

  // 1. 启动即恢复历史 Worker 会话身份，确保主秘书提示词不会注入这些会话。
  for (const run of store.getState()?.runs ?? []) {
    if (run.sessionId && !run.simulated) workerSessionIds.add(run.sessionId);
  }

  /**
   * 后台事件监听专用的安全写账入口：插件卸载期间静默跳过并吞掉 dispose 竞态错，绝不产生未捕获 Promise 拒绝。
   * @param {Function} mutation 接收当前 state 并原地应用 reducer 的函数。
   * @returns {Promise<any>} 成功返回结果，卸载或异常时安全返回 null。
   */
  function bgMutate(mutation) {
    if (disposed) return Promise.resolve(null);
    return mutate(mutation).catch(() => null);
  }

  /**
   * 通过账本串行写链执行一次 Host 观测回写。
   * @param {Function} mutation 接收当前 state 并原地应用 reducer 的函数。
   * @returns {Promise<any>} reducer 返回结果；Store 不可用或拒绝时向上抛错。
   */
  async function mutate(mutation) {
    // 1. 统一 Promise 包装，兼容同步内存 Store 与异步持久化 Store。
    const envelope = await Promise.resolve(store.mutate(mutation));
    return envelope && Object.prototype.hasOwnProperty.call(envelope, 'result') ? envelope.result : envelope;
  }

  /**
   * 向 Run 追加一条关键轨迹并保留最近 12 条。
   * @param {string} runId 目标执行记录 ID。
   * @param {string} type 轨迹节点类型，如 request/header 或 tool/call。
   * @param {object} [detail] 节点附加事实，不写入无关完整消息转储。
   * @returns {Promise<void>} 写入完成后 resolve。
   */
  async function appendTrace(runId, type, detail = {}) {
    // 1. 高频轨迹直接更新内存热遥测，不再为每条轨迹触发整本 433KB JSON 落盘。
    if (disposed) return;
    updateHotTelemetry(runId, {
      lastActive: '刚刚',
      traceEntry: { type, ...detail },
    });
  }

  /**
   * 记录异常并生成处理栈人工项，不让后台错误静默消失。
   * @param {string} taskId 出错任务 ID。
   * @param {string} runId 出错 Run ID。
   * @param {string} blocker 面向用户的异常摘要。
   * @param {string} eventKey 幂等键，防止同一 Turn 重复造卡。
   * @returns {Promise<void>} 异常入账后 resolve。
   */
  async function recordException(taskId, runId, blocker, eventKey) {
    // 1. 复用 Decision 入账通道（bgMutate 卸载安全），以 P1 错误事实进入处理栈尾。
    await bgMutate(state => recordWorkerDecision(state, {
      taskId,
      runId,
      blocker,
      severity: 'P1',
      preserveErrorStatus: true,
      eventKey,
      options: [
        { key: 'A', label: '原地换模或重试', cost: '保留原上下文', risk: '低' },
        { key: 'B', label: '暂不处理', cost: '保持中断', risk: '低' },
      ],
    }));
  }

  /**
   * 在命名策略中按显式规则键、旧版 modelTier 或任务关键词自上而下匹配自定义规则。
   * @param {object|null} strategy 当前生效的命名策略。
   * @param {object} task 任务实体（读取 title/desc 做关键词匹配）。
   * @param {string|null} modelRule 显式规则 ID 或名称。
   * @param {string|null} modelTier 兼容旧版场景档位键。
   * @returns {object|null} 命中的规则对象；无命中返回 null。
   */
  function matchStrategyRule(strategy, task, modelRule, modelTier) {
    if (!strategy || strategy.mode === 'fixed' || !Array.isArray(strategy.rules) || strategy.rules.length === 0) return null;
    const explicitKey = String(modelRule || modelTier || '').trim().toLowerCase();
    // 1. 显式传了 modelRule / modelTier 时优先按规则 id / 名称 / 关键词匹配。
    if (explicitKey) {
      const tierDef = MODEL_TIER_DEFS.find(d => d.key === explicitKey);
      const tierLabel = tierDef ? tierDef.label.toLowerCase() : '';
      const exact = strategy.rules.find(r => r.models?.length > 0 && (
        r.id.toLowerCase() === explicitKey
        || r.name.toLowerCase() === explicitKey
      ));
      if (exact) return exact;
      const fuzzy = strategy.rules.find(r => r.models?.length > 0 && (
        r.name.toLowerCase().includes(explicitKey)
        || (tierLabel && (r.name.toLowerCase().includes(tierLabel.split('/')[0].trim()) || tierLabel.includes(r.name.toLowerCase())))
        || (r.keywords || []).some(k => k.toLowerCase() === explicitKey)
      ));
      if (fuzzy) return fuzzy;
    }
    // 2. 未显式指定或未命中时，按任务标题与描述匹配规则关键词（自上而下第一条生效）。
    const hay = `${task?.title || ''} ${task?.desc || task?.description || ''}`.toLowerCase();
    if (hay.trim()) {
      for (const r of strategy.rules) {
        if (!r.models?.length || !Array.isArray(r.keywords) || r.keywords.length === 0) continue;
        if (r.keywords.some(k => k && hay.includes(k.toLowerCase()))) return r;
      }
    }
    return null;
  }

  /**
   * 解析本次 Worker 的精确模型路由与故障转移链，并做只读目录预检。
   * 优先级：对话临时指定 > 任务长期指定 > 生效策略命中规则 > 旧版档位 > 生效策略兜底链 > 旧版项目覆盖 > 旧版 Worker 默认 > 宿主全局默认。
   * @param {object} task 任务实体，提供 task.modelOverride / task.modelTier / task.modelRule。
   * @param {object|null} [project] 项目实体，提供 project.id / project.strategyId。
   * @param {object|null} [modelOverride] 主会话本次对话临时指定的 provider/model/effort。
   * @param {string|null} [modelTier] 可选旧版场景分流档位键（light/coding/reasoning/vision）。
   * @param {string|null} [modelRule] 可选自定义规则 ID 或名称。
   * @returns {Promise<{provider:string,model:string,reasoningEffort?:string,source:string,strategyId?:string,ruleName?:string,fallbackChain?:Array<object>,info?:object,warnings:string[]}|null>}
   *   规范化模型配置；无任何可用配置时返回 null，让宿主继承自身默认绑定。
   * @throws {Error} 目录明确拒绝该精确大小写路由或 effort 时抛错，绝不静默改写模型。
   */
  async function resolveWorkerModel(task, project = null, modelOverride = null, modelTier = null, modelRule = null) {
    // 1. 解析生效命名策略（项目专属绑定 > 全局默认策略）并匹配自定义规则。
    const mp = normalizeModelPolicy(store.getState()?.settings?.modelPolicy);
    const { strategy, source: stratSource } = resolveEffectiveStrategy(mp, project);
    const tierKey = String(modelTier || task?.modelTier || '').trim();
    const ruleKey = String(modelRule || task?.modelRule || '').trim();
    const matchedRule = matchStrategyRule(strategy, task, ruleKey, tierKey);
    const tierRoute = tierKey ? mp.tiers?.[tierKey] : null;
    const projectRoute = project?.id ? mp.projectOverrides?.[project.id] : null;
    const globalSelection = ctx.get('agentDefaultModel')?.currentSelection?.();

    const stratTag = strategy ? `${stratSource === 'project' ? '项目策略' : '全局策略'}:${strategy.name}` : '';
    const rulePrimary = matchedRule?.models?.[0] ?? null;
    const stratPrimary = strategy?.defaultModels?.[0] ?? null;

    let resolved = normalizeModel(modelOverride, '对话临时指定')
      ?? normalizeModel(task?.modelOverride, '任务长期指定')
      ?? normalizeModel(rulePrimary, `${stratTag}/${matchedRule?.name}`)
      ?? normalizeModel(tierRoute, `场景档位:${tierKey}`)
      ?? normalizeModel(stratPrimary, `${stratTag}${strategy?.mode === 'fixed' ? '/固定' : '/兜底'}`)
      ?? normalizeModel(projectRoute, `项目默认:${project?.short || project?.name || project?.id}`)
      ?? normalizeModel(mp.workerDefault, 'Worker默认策略')
      ?? normalizeModel(globalSelection, '全局默认');
    if (!resolved) return null;

    // 1.1 组装本次执行专属有序故障转移链：命中规则剩余模型 → 生效策略兜底模型链 → 全局兜底链。
    const mergedFallback = normalizeRouteChain([
      ...(matchedRule?.models || []),
      ...(strategy?.defaultModels || []),
      ...(mp.fallbackChain || []),
    ]);
    resolved = {
      ...resolved,
      ...(strategy ? { strategyId: strategy.id, strategyName: strategy.name } : {}),
      ...(matchedRule ? { ruleId: matchedRule.id, ruleName: matchedRule.name } : {}),
      fallbackChain: mergedFallback,
    };
    const warnings = [];
    const llm = ctx.get('llm');
    // 2. 仅在宿主提供只读目录解析能力时预检；禁止调用任何全局 selectModel。
    //    若路由来自策略规则/兜底链（非用户本次显式单点指定 modelOverride），当首选路由目录预检不可用时自动按规则顺序试下一个备选。
    const validateOneRoute = async (candidate) => {
      if (typeof llm?.resolveModelInfo !== 'function') return { ...candidate, info: undefined };
      const info = await llm.resolveModelInfo(candidate.provider, candidate.model);
      if (info?.provider && info.provider !== candidate.provider) {
        throw new Error(`模型 Provider 大小写或路由不匹配：请求 ${candidate.provider}，目录为 ${info.provider}`);
      }
      const catalogModelId = info?.id ?? info?.model;
      if (catalogModelId && catalogModelId !== candidate.model) {
        throw new Error(`模型 ID 大小写或路由不匹配：请求 ${candidate.model}，目录为 ${catalogModelId}`);
      }
      const rawEfforts = info?.reasoning?.efforts ?? info?.reasoningEfforts ?? info?.efforts ?? info?.supportedReasoningEfforts;
      const efforts = Array.isArray(rawEfforts) ? rawEfforts.map(e => (typeof e === 'string' ? e : e?.id)).filter(Boolean) : null;
      if (candidate.reasoningEffort && efforts && efforts.length > 0 && !efforts.includes(candidate.reasoningEffort)) {
        throw new Error(`模型 ${candidate.provider}/${candidate.model} 不支持思考强度 ${candidate.reasoningEffort}`);
      }
      return { ...candidate, info };
    };

    const allowPrecheckFallback = !modelOverride && mergedFallback.length > 1;
    if (typeof llm?.resolveModelInfo === 'function') {
      try {
        const checked = await validateOneRoute(resolved);
        resolved = { ...checked, warnings };
      } catch (firstErr) {
        if (!allowPrecheckFallback) throw firstErr;
        warnings.push(`首选 ${resolved.provider}/${resolved.model} 预检不可用（${String(firstErr?.message ?? firstErr)}），按规则顺序尝试备选`);
        let fallbackHit = null;
        for (const alt of mergedFallback) {
          if (alt.provider === resolved.provider && alt.model === resolved.model) continue;
          const altNorm = normalizeModel(alt, `${resolved.source}→顺位备选`);
          if (!altNorm) continue;
          try {
            fallbackHit = await validateOneRoute({
              ...altNorm,
              ...(strategy ? { strategyId: strategy.id, strategyName: strategy.name } : {}),
              ...(matchedRule ? { ruleId: matchedRule.id, ruleName: matchedRule.name } : {}),
              fallbackChain: mergedFallback,
            });
            warnings.push(`已自动顺位切换至备选 ${altNorm.provider}/${altNorm.model}`);
            break;
          } catch (altErr) {
            warnings.push(`备选 ${altNorm.provider}/${altNorm.model} 预检跳过（${String(altErr?.message ?? altErr)}）`);
          }
        }
        if (!fallbackHit) throw firstErr;
        resolved = { ...fallbackHit, warnings };
      }
    }
    // 3. 项目策略文本只作为审计说明保留，绝不自动扩权或修改模型池。
    if (project?.policy || project?.policyText) warnings.push('项目存在模型策略文本；本次仍按显式结构化路由派发');
    return { ...resolved, warnings };
  }

  /**
   * 将命令与真实 Worker 消息 ID 绑定，供后续事件严格关联。
   * @param {string} commandId 账本 WorkerCommand ID。
   * @param {string} messageId 本次 DSH 用户消息 ID。
   * @param {string} sessionId 目标 Worker Session ID。
   * @returns {Promise<void>} 绑定完成后 resolve。
   */
  async function bindCommandMessage(commandId, messageId, sessionId) {
    // 1. messageId 是 inserted/claimed/admitted 的唯一关联键，必须在 followup 前落账。
    await mutate(state => {
      const command = state.commands.find(item => item.id === commandId);
      if (command) {
        command.messageId = messageId;
        command.sessionId = sessionId;
      }
      const run = state.runs.find(item => item.id === command?.runId);
      if (run) run.sessionId = sessionId;
      return { ok: true };
    });
  }

  /**
   * 按消息 ID 与 Run 找到对应命令并推进投递证据阶段。
   * @param {string} runId 事件所属 Run ID。
   * @param {string|undefined} messageId 触发事件的 DSH 消息 ID。
   * @param {string} stage 可观测投递阶段。
   * @param {object} [detail] Turn、Session 或错误等附加事实。
   * @returns {Promise<boolean>} 找到并更新命令返回 true，否则 false。
   */
  async function advanceCommand(runId, messageId, stage, detail = {}) {
    // 1. 无 messageId 的事件不得猜测关联到最新命令；卸载期或已送达命令不再触发写账。
    if (!messageId || disposed) return false;
    const command = store.getState().commands.find(item => item.runId === runId && item.messageId === messageId);
    if (!command) return false;
    if (command.deliveryStatus === 'delivered' && stage === 'delivered') return false;
    // 2. 只按真实事件推进，followup 返回本身不产生任何成功阶段。
    const res = await bgMutate(state => updateCommandDelivery(state, command.id, stage, detail));
    return Boolean(res);
  }

  /**
   * 幂等向 Worker Agent 挂载交账工具、原生问询收编与事件观测（支持创建、恢复、热重载复用共走同一入口）。
   * @param {object} agentCtx Worker 专属 Cordis 上下文。
   * @param {object} agent DSH Agent 实例。
   * @param {object} task 关联任务实体。
   * @param {object} run 关联 Run 实体。
   * @param {Function|null} installModelSel 可选宿主 installModelSelection 挂载器。
   * @returns {void}
   */
  function attachWorkerSetup(agentCtx, agent, task, run, installModelSel = null) {
    if (!agent || !agentCtx || attachedWorkerAgents.has(agent)) return;
    attachedWorkerAgents.add(agent);
    const sessionId = agent.id;
    workerSessionIds.add(sessionId);
    const staged = new Map();
    const turnCommands = new Map();
    let turnSteps = 0;
    let recentTools = [];
    let circuitBreakReason = null;
    const agentDisposers = [];
    const track = (handle) => {
      if (typeof handle === 'function') agentDisposers.push(handle);
      else if (typeof handle?.dispose === 'function') agentDisposers.push(() => handle.dispose());
    };
    let workerCleaned = false;
    const cleanupWorker = () => {
      if (workerCleaned) return;
      workerCleaned = true;
      for (const fn of agentDisposers.splice(0).reverse()) {
        try { fn(); } catch { /* 忽略单个释放异常 */ }
      }
      staged.clear();
      turnCommands.clear();
      if (workerDisposersByRunId.get(run.id) === cleanupWorker) {
        workerDisposersByRunId.delete(run.id);
      }
      const curHandle = workerHandles.get(run.id);
      if (curHandle && curHandle.agent === agent && !curHandle.owned) {
        workerHandles.delete(run.id);
      }
      pruneRunTelemetryIfIdle(run.id);
    };
    workerDisposersByRunId.set(run.id, cleanupWorker);
    track(agentCtx.effect?.(() => cleanupWorker, 'neige:worker-scoped-runtime'));

    /** 软提醒去重键：同一提醒文案只记一条 trace，避免刷屏。 */
    let lastRunawayWarnKey = '';
    /**
     * 记录疑似跑飞软提醒：只写一条 warning trace 与热遥测，绝不中止 Worker 回合。
     * @param {string} reasonText 可读提醒文案，空串直接忽略。
     * @returns {void} 无返回值。
     */
    const warnRunawayRisk = (reasonText) => {
      // 1. 空文案或与上一条完全相同时跳过，避免同一提醒反复刷 trace。
      if (!reasonText || lastRunawayWarnKey === reasonText) return;
      lastRunawayWarnKey = reasonText;
      // 2. 只在热遥测与 trace 里记一条 warning，不影响回合继续执行。
      updateHotTelemetry(run.id, {
        stepNote: reasonText,
        lastActive: '刚刚',
        traceEntry: { type: 'host/runaway-warning', reason: reasonText },
      });
    };

    // 3.0 补装官方模型切换感知（确保原地换模后 Worker 能收到宿主标准 modelSwitchNotice）。
    if (typeof installModelSel === 'function' && typeof agent.model?.select !== 'function') {
      try { track(installModelSel(agentCtx)); } catch { /* 已安装或宿主结构差异时忽略 */ }
    }

    // 3.1 注册四种闭包绑定 taskId/runId 的 scoped 交账工具，仅限本 Worker 根会话调用（子代理与他会话一律拒绝）。
    const stagedResult = (name, payloadFactory) => ({
      name,
      async execute(args, exec) {
        if (exec?.agent?.id && exec.agent.id !== sessionId) {
          return { recorded: false, error: '仅直属主 Worker 可直接交账，子代理请将结果回报给父 Worker 汇总提交' };
        }
        staged.set(exec, { name, args, payload: payloadFactory(args, exec) });
        if (name === 'neige_request_decision' || name === 'neige_report_scope_exceeded') exec.concludeTurn?.();
        return { recorded: true };
      },
    });
    const registerToolSafe = (def) => {
      try { track(agentCtx.tools?.register?.(def)); } catch { /* 重载已存在同名工具时跳过 */ }
    };
    registerToolSafe({
      ...stagedResult('neige_request_decision', args => ({
        taskId: task.id,
        runId: run.id,
        blocker: args.blocker,
        options: args.options,
        suggestKey: args.suggestKey,
        suggestReason: args.suggestReason,
        evidence: args.evidence,
        severity: args.severity,
      })),
      description: '遇到需要人类拍板的卡点时提交结构化 Decision，并结束当前回合等待决定。',
      parameters: {
        type: 'object',
        properties: {
          blocker: { type: 'string', description: '需要人类决定的阻塞事实' },
          options: { type: 'array', items: { type: 'object' }, description: 'A/B 等可选方案' },
          suggestKey: { type: 'string', description: '建议选项 key' },
          suggestReason: { type: 'string', description: '建议理由' },
          evidence: { type: 'array', items: { type: 'string' }, description: '已掌握的事实摘要' },
          severity: { type: 'string', enum: ['P0', 'P1', 'P2'] },
        },
        required: ['blocker'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { recorded: { type: 'boolean' } }, required: ['recorded'], additionalProperties: true },
        render: () => [{ type: 'text', text: '待定夺请求已记录，本回合暂停等待人类决定。' }],
      },
    });
    registerToolSafe({
      ...stagedResult('neige_submit_evidence', args => ({
        taskId: task.id,
        runId: run.id,
        criterion: args.criterion,
        title: args.title,
        kind: args.kind,
        ref: [args.locator, args.detail].filter(Boolean).join('\n'),
      })),
      description: '可选：提交当前 Run 的可核验证据（改代码/跑测试场景适用）；只登记事实，不会把任务标为 done。',
      parameters: {
        type: 'object',
        properties: {
          criterion: { type: 'string', description: '对应验收标准' },
          title: { type: 'string', description: '证据短标题' },
          kind: { type: 'string', enum: ['test', 'screenshot', 'document', 'quote', 'manual_check', 'log'] },
          locator: { type: 'string', description: '命令、文件、URL 或日志定位信息' },
          detail: { type: 'string', description: '实际观察结果与关键输出' },
        },
        required: ['criterion', 'title', 'locator', 'detail'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { recorded: { type: 'boolean' } }, required: ['recorded'], additionalProperties: true },
        render: () => [{ type: 'text', text: '证据已提交；任务是否通过仍由人类验收。' }],
      },
    });
    registerToolSafe({
      ...stagedResult('neige_report_progress', args => ({
        runId: run.id,
        stepNote: args.stepNote,
        reply: args.summary,
        notifyChief: args.notifyChief === true,
      })),
      description: '报告实质执行进展；若需要与其它 Worker 协同或请首辅接力转交，传 notifyChief=true。',
      parameters: {
        type: 'object',
        properties: {
          stepNote: { type: 'string', description: '当前真实步骤' },
          summary: { type: 'string', description: '可选阶段总结或需要转发给协作 Worker 的信息' },
          notifyChief: { type: 'boolean', description: '设为 true 时立即通知首辅进行跨 Worker 协同或转交' },
        },
        required: ['stepNote'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { recorded: { type: 'boolean' } }, required: ['recorded'], additionalProperties: true },
        render: () => [{ type: 'text', text: '进展已记录。' }],
      },
    });
    registerToolSafe({
      ...stagedResult('neige_report_scope_exceeded', args => ({
        taskId: task.id,
        runId: run.id,
        detail: [args.reason, ...(args.suggestedSlices ?? [])].filter(Boolean).join('；建议拆分：'),
      })),
      description: '发现任务越界时上报原因与建议切片，并暂停等待人类决定。',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: '超出授权边界的具体原因' },
          suggestedSlices: { type: 'array', items: { type: 'string' }, description: '建议拆成的小任务' },
        },
        required: ['reason', 'suggestedSlices'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { recorded: { type: 'boolean' } }, required: ['recorded'], additionalProperties: true },
        render: () => [{ type: 'text', text: '越界情况已上报，本回合暂停。' }],
      },
    });

    // 3.2 工具最终结果成功后才入账，模型调用意图不能冒充已执行事实；关键卡点/协同实时通知首辅。
    track(agentCtx.on?.('tools/result', (exec, result) => {
      if (disposed) return;
      const entry = staged.get(exec);
      if (!entry) return;
      staged.delete(exec);
      if (result?.isError) return;
      const eventKey = exec.id ?? exec.callId ?? `${run.id}:${entry.name}:${randomUUID()}`;
      void bgMutate(state => {
        if (entry.name === 'neige_request_decision') {
          return recordWorkerDecision(state, { ...entry.payload, eventKey });
        }
        if (entry.name === 'neige_submit_evidence') {
          return recordWorkerEvidence(state, { ...entry.payload, eventKey });
        }
        if (entry.name === 'neige_report_progress') {
          return recordWorkerProgress(state, { ...entry.payload, lastActive: '刚刚' });
        }
        if (entry.name === 'neige_report_scope_exceeded') {
          const scoped = recordWorkerScopeExceeded(state, entry.payload);
          recordWorkerDecision(state, {
            taskId: task.id,
            runId: run.id,
            blocker: entry.args.reason,
            options: (entry.args.suggestedSlices ?? []).map((label, index) => ({ key: String.fromCharCode(65 + index), label, cost: '拆分为独立任务', risk: '低' })),
            severity: 'P1',
            eventKey: `${eventKey}:decision`,
          });
          return scoped;
        }
        return { ok: false };
      }).then(() => {
        if (disposed || !notifier) return;
        const latestTask = store.getState().tasks.find(t => t.id === task.id) || task;
        if (entry.name === 'neige_request_decision') {
          notifier.notify({ kind: 'decision', taskId: task.id, runId: run.id, title: latestTask.title, summary: entry.args?.blocker || '' });
        } else if (entry.name === 'neige_report_scope_exceeded') {
          notifier.notify({ kind: 'decision', taskId: task.id, runId: run.id, title: latestTask.title, summary: `越界上报：${entry.args?.reason || ''}` });
        } else if (entry.name === 'neige_report_progress' && entry.payload?.notifyChief) {
          notifier.notify({ kind: 'coordination', taskId: task.id, runId: run.id, title: latestTask.title, summary: entry.args?.summary || entry.args?.stepNote || '' });
        }
      });
    }));

    // 3.3 截获后台 Worker 的原生 ask_user_question，转为持久 Decision 并通知首辅请示用户。
    track(agentCtx.on?.('user-questions/request', async (request, next) => {
      const questions = Array.isArray(request?.questions) ? request.questions : [];
      if (!questions.length || disposed) return next();
      const callId = request.wait?.callId ?? request.callId ?? randomUUID();
      const options = questions.flatMap(question => (question.options ?? []).map((option, index) => ({
        key: option.key ?? String.fromCharCode(65 + index),
        label: option.label,
        cost: option.description ?? '',
        risk: '中',
      }))).slice(0, 4);
      let abortCleanup = () => {};
      const pendingPromise = new Promise((resolve, reject) => {
        pendingNativeQuestions.set(callId, {
          resolve,
          reject,
          agent,
          sessionId,
          taskId: task.id,
          runId: run.id,
          questions,
        });
        const onAbort = () => {
          pendingNativeQuestions.delete(callId);
          reject(request.signal?.reason ?? new Error('原生问询已中止'));
        };
        abortCleanup = () => request.signal?.removeEventListener?.('abort', onAbort);
        if (request.signal?.aborted) onAbort();
        else request.signal?.addEventListener?.('abort', onAbort, { once: true });
      });
      const blockerText = questions.map(item => item.question).join('\n');
      void mutate(state => {
        const result = recordWorkerDecision(state, {
          taskId: task.id,
          runId: run.id,
          blocker: blockerText,
          options,
          nativeQuestionCallId: callId,
          nativeSessionId: sessionId,
          eventKey: `native-question:${callId}`,
        });
        if (result.decision) result.decision.nativeQuestions = questions;
        return result;
      }).then(() => {
        if (!disposed) {
          const latestTask = store.getState().tasks.find(t => t.id === task.id) || task;
          notifier?.notify({ kind: 'decision', taskId: task.id, runId: run.id, title: latestTask.title, summary: blockerText });
        }
      }).catch(async error => {
        abortCleanup();
        const pending = pendingNativeQuestions.get(callId);
        pendingNativeQuestions.delete(callId);
        pending?.reject(error);
      });
      return await pendingPromise.finally(abortCleanup);
    }));

    // 3.4 高频 agent/status 仅写内存热遥测（零磁盘写盘）；inbox 投递证据严格按 messageId 推进。
    track(agentCtx.on?.('agent/status', payload => {
      if (disposed || payload.agent !== agent) return;
      updateHotTelemetry(run.id, {
        stepNote: `Worker 状态：${payload.status}`,
        lastActive: '刚刚',
      });
    }));
    for (const [eventName, stage] of [
      ['agent/inbox/inserted', 'inbox_accepted'],
      ['agent/inbox/claimed', 'claimed'],
      ['agent/inbox/discarded', 'cancelled'],
    ]) {
      track(agentCtx.on?.(eventName, payload => {
        if (disposed || payload.agent !== agent) return;
        const messageId = payload.message?.id;
        if (payload.turn !== undefined && messageId) turnCommands.set(payload.turn, messageId);
        void advanceCommand(run.id, messageId, stage, { sessionId, turn: payload.turn });
      }));
    }

    // 3.5 监听 Session 事件：高频步数/trace/回复走内存热遥测，仅在首帧绑定/送达/回合结束等关键节点落盘。
    track(agentCtx.on?.('session/event', (session, event) => {
      if (disposed || session !== agent.session) return;
      const data = event.data ?? {};
      if (event.type === 'turn/start') {
        turnSteps = 0;
        recentTools = [];
        circuitBreakReason = null;
        lastRunawayWarnKey = '';
        void appendTrace(run.id, 'turn/start', { turn: data.turn });
        return;
      }
      if (event.type === 'request/header') {
        const config = data.header?.config ?? {};
        const boundLabel = [config.provider, config.model].filter(Boolean).join('/');
        updateHotTelemetry(run.id, {
          lastActive: '刚刚',
          traceEntry: { type: 'request/header', provider: config.provider, model: config.model, effort: config.reasoningEffort, turn: data.turn },
        });
        const curRun = store.getState().runs.find(item => item.id === run.id);
        const needPersist = !curRun || curRun.bound !== boundLabel || curRun.boundModel?.model !== config.model || curRun.sessionId !== sessionId;
        if (needPersist) {
          void bgMutate(state => {
            const current = state.runs.find(item => item.id === run.id);
            if (current) {
              current.boundModel = {
                provider: config.provider,
                model: config.model,
                ...(config.reasoningEffort ? { effort: config.reasoningEffort } : {}),
              };
              if (boundLabel) current.bound = boundLabel;
              current.sessionId = sessionId;
              pushRunTrace(current, 'request/header', { provider: config.provider, model: config.model, effort: config.reasoningEffort, turn: data.turn });
            }
            return recordWorkerProgress(state, { runId: run.id, sessionId, lastActive: '刚刚' });
          });
        }
        return;
      }
      if (event.type === 'user/message') {
        if (data.id && data.turn !== undefined) turnCommands.set(data.turn, data.id);
        void advanceCommand(run.id, data.id, 'admitted', { sessionId, turn: data.turn });
        return;
      }
      if (event.type === 'assistant/message') {
        const source = data.message?.source ?? {};
        const usage = data.usage ?? data.message?.usage ?? {};
        const observed = [source.provider, source.model].filter(Boolean).join('/');
        const reply = textOf(data.message?.content);
        const messageId = turnCommands.get(data.turn);
        const curRun = store.getState().runs.find(item => item.id === run.id);
        const prevHot = hotTelemetry.get(run.id);
        const nextSteps = (prevHot?.steps ?? curRun?.steps ?? 0) + 1;
        const nextTokens = usage.totalTokens ?? usage.total ?? prevHot?.tokens ?? curRun?.tokens;
        const wpNow = normalizeWorkerPolicy(store.getState()?.settings?.workerPolicy);
        const stepLimit = options.maxStepsPerTurn ?? wpNow.maxStepsPerTurn ?? maxStepsPerTurn;
        turnSteps += 1;
        if (turnSteps >= stepLimit) {
          warnRunawayRisk(`单回合步数已达 ${turnSteps} 步（预警阈值 ${stepLimit}）：仅记录提醒，不中止回合，请自行判断是否收尾`);
        }
        updateHotTelemetry(run.id, {
          observed: observed || prevHot?.observed,
          reply: reply || prevHot?.reply,
          tokens: nextTokens,
          steps: nextSteps,
          lastActive: '刚刚',
          traceEntry: { type: 'assistant/message', turn: data.turn, model: observed, text: reply.slice(0, 160) },
        });
        const cmd = messageId ? store.getState().commands.find(item => item.runId === run.id && item.messageId === messageId) : null;
        const hasStaleFailedCmd = curRun?.status === 'running'
          && store.getState().commands.some(item => item.runId === run.id && ['failed', 'unknown'].includes(item.deliveryStatus) && item.messageId !== messageId);
        const needPersist = (cmd && cmd.deliveryStatus !== 'delivered') || hasStaleFailedCmd || (observed && observed !== curRun?.observedModel);
        if (needPersist) {
          void bgMutate(state => {
            const current = state.runs.find(item => item.id === run.id);
            if (current) {
              if (observed) {
                current.observedModel = observed;
                current.observed = observed;
              }
              pushRunTrace(current, 'assistant/message', { turn: data.turn, model: observed, text: reply.slice(0, 160) });
            }
            recordWorkerProgress(state, {
              runId: run.id,
              observed: observed || undefined,
              reply: reply || undefined,
              tokens: nextTokens,
              steps: nextSteps,
              lastActive: '刚刚',
            });
            if (messageId) {
              const liveCmd = state.commands.find(item => item.runId === run.id && item.messageId === messageId);
              if (liveCmd && liveCmd.deliveryStatus !== 'delivered') {
                updateCommandDelivery(state, liveCmd.id, 'delivered', { sessionId, turn: data.turn, evidence: 'assistant/message' });
              }
            }
            if (current?.status === 'running') {
              for (const stale of state.commands) {
                if (stale.runId === run.id && ['failed', 'unknown'].includes(stale.deliveryStatus) && stale.messageId !== messageId) {
                  stale.deliveryStatus = 'cancelled';
                }
              }
            }
            return { ok: true };
          });
        }
        return;
      }
      if (event.type === 'tool/call') {
        const messageId = turnCommands.get(data.turn);
        if (data.name) {
          const wpNow = normalizeWorkerPolicy(store.getState()?.settings?.workerPolicy);
          recentTools.push(String(data.name));
          const maxWindow = Math.max(36, wpNow.singleToolRepeatLimit + 4, wpNow.cycleToolRepeatRounds * 3 + 4);
          if (recentTools.length > maxWindow) recentTools = recentTools.slice(-maxWindow);
          const loopReason = detectToolLoop(recentTools, {
            singleToolRepeatLimit: wpNow.singleToolRepeatLimit,
            cycleToolRepeatRounds: wpNow.cycleToolRepeatRounds,
          });
          if (loopReason) warnRunawayRisk(loopReason);
        }
        updateHotTelemetry(run.id, {
          stepNote: `调用工具：${data.name || ''}`,
          lastActive: '刚刚',
          traceEntry: { type: 'tool/call', turn: data.turn, name: data.name },
        });
        const cmd = messageId ? store.getState().commands.find(item => item.runId === run.id && item.messageId === messageId) : null;
        const curRunForTool = store.getState().runs.find(item => item.id === run.id);
        const hasStaleFailedCmd = curRunForTool?.status === 'running'
          && store.getState().commands.some(item => item.runId === run.id && ['failed', 'unknown'].includes(item.deliveryStatus) && item.messageId !== messageId);
        if ((cmd && cmd.deliveryStatus !== 'delivered') || hasStaleFailedCmd) {
          void bgMutate(state => {
            const current = state.runs.find(item => item.id === run.id);
            pushRunTrace(current, 'tool/call', { turn: data.turn, name: data.name });
            const liveCmd = messageId ? state.commands.find(item => item.runId === run.id && item.messageId === messageId) : null;
            if (liveCmd && liveCmd.deliveryStatus !== 'delivered') {
              updateCommandDelivery(state, liveCmd.id, 'delivered', { sessionId, turn: data.turn, evidence: 'tool/call', tool: data.name });
            }
            if (current?.status === 'running') {
              for (const stale of state.commands) {
                if (stale.runId === run.id && ['failed', 'unknown'].includes(stale.deliveryStatus) && stale.messageId !== messageId) {
                  stale.deliveryStatus = 'cancelled';
                }
              }
            }
            return { ok: true };
          });
        }
        return;
      }
      if (event.type === 'tool/result') {
        if (data.message?.isError === true) {
          void appendTrace(run.id, 'tool/result', { turn: data.turn, isError: true });
        }
        return;
      }
      if (event.type === 'turn/end') {
        const reasonKind = data.reason?.kind;
        const hot = hotTelemetry.get(run.id);
        const hotSeq = hot?._seq;
        if (reasonKind === 'error' || reasonKind === 'aborted') {
          const messageId = turnCommands.get(data.turn);
          const stage = reasonKind === 'aborted' ? 'cancelled' : 'failed';
          const wasCircuitBreak = Boolean(circuitBreakReason);
          const errMsg = circuitBreakReason || formatTurnEndError(data.reason);
          circuitBreakReason = null;
          void bgMutate(state => {
            const current = state.runs.find(item => item.id === run.id);
            if (current && hot) {
              if (hot.steps !== undefined) current.steps = hot.steps;
              if (hot.tokens !== undefined) current.tokens = hot.tokens;
              if (hot.reply) current.reply = hot.reply;
              if (Array.isArray(hot.trace) && hot.trace.length) current.trace = hot.trace.slice(-12);
            }
            pushRunTrace(current, 'turn/end', { turn: data.turn, reason: reasonKind, ...(wasCircuitBreak ? { circuitBreak: true } : {}) });
            if (messageId) {
              const cmd = state.commands.find(item => item.runId === run.id && item.messageId === messageId);
              if (cmd && cmd.deliveryStatus !== stage) updateCommandDelivery(state, cmd.id, stage, { sessionId, turn: data.turn, reason: reasonKind });
            }
            if (current && !['completed', 'cancelled'].includes(current.status)) {
              current.status = reasonKind === 'aborted' && !wasCircuitBreak ? 'interrupted' : 'error';
              current.workerPresence = reasonKind === 'aborted' && !wasCircuitBreak ? 'unknown' : 'crashed';
              current.errorDetail = String(errMsg);
              current.stepNote = wasCircuitBreak
                ? '触发防跑飞熔断，已强制中止'
                : (reasonKind === 'aborted' ? '运行被中止，等待处理' : '运行异常，等待处理');
            }
            recordWorkerDecision(state, {
              taskId: task.id,
              runId: run.id,
              blocker: String(errMsg),
              severity: 'P1',
              preserveErrorStatus: true,
              eventKey: `turn-end:${run.id}:${data.turn}:${reasonKind}`,
              options: wasCircuitBreak
                ? [
                  { key: 'A', label: '检查工具/收窄范围后重派', cost: '排查根因再跑', risk: '低' },
                  { key: 'B', label: '暂停该任务', cost: '停止继续消耗', risk: '低' },
                ]
                : [
                  { key: 'A', label: '原地换模或重试', cost: '保留原上下文', risk: '低' },
                  { key: 'B', label: '暂不处理', cost: '保持中断', risk: '低' },
                ],
            });
            return { ok: true };
          }).then(async () => {
            if (disposed) return;
            pruneRunTelemetryIfIdle(run.id, hotSeq);
            const snapState = store.getState();
            const latestTask = snapState.tasks.find(t => t.id === task.id) || task;
            const latestRun = snapState.runs.find(r => r.id === run.id) || run;
            const latestProj = snapState.projects.find(p => p.id === latestTask?.projectId) || null;
            const mpNow = normalizeModelPolicy(snapState.settings?.modelPolicy);
            const { strategy: effStrat } = resolveEffectiveStrategy(mpNow, latestProj);
            const wpNow = mergeEffectiveWorkerPolicy(snapState.settings?.workerPolicy, effStrat);
            const effectiveFallbackChain = normalizeRouteChain([
              ...(Array.isArray(latestRun?.fallbackChain) ? latestRun.fallbackChain : []),
              ...(effStrat?.defaultModels || []),
              ...(mpNow.fallbackChain || []),
            ]);

            // 策略分支 1：只要未设为停在异常态(pause)，且命中规则/策略配置了有序备选模型链，遇到额度/限流/中转故障时优先按顺序自动切换下一中转顶上。
            const hasOrderedFallback = effectiveFallbackChain.length > 1
              || (effectiveFallbackChain.length === 1 && wpNow.recoveryPolicy === 'auto_fallback');
            const shouldTryAutoFallback = !wasCircuitBreak
              && wpNow.recoveryPolicy !== 'pause'
              && isQuotaOrTransientModelError(errMsg)
              && hasOrderedFallback;
            let triedSummary = '';
            if (shouldTryAutoFallback) {
              const curKey = `${latestRun?.boundModel?.provider || latestRun?.requestedModel?.provider || ''}/${latestRun?.boundModel?.model || latestRun?.requestedModel?.model || ''}`;
              const triedSet = new Set(Array.isArray(latestRun?._autoFallbackTried) ? latestRun._autoFallbackTried : []);
              if (curKey !== '/') triedSet.add(curKey);
              for (const nextRoute of effectiveFallbackChain) {
                const nextKey = `${nextRoute.provider}/${nextRoute.model}`;
                if (triedSet.has(nextKey)) continue;
                triedSet.add(nextKey);
                try {
                  await bgMutate(s => {
                    const r = s.runs.find(x => x.id === run.id);
                    if (r) r._autoFallbackTried = [...triedSet];
                    return { ok: true };
                  });
                  const sw = await switchRunModel({
                    runId: run.id,
                    modelOverride: nextRoute,
                    resume: true,
                    instruction: `上一模型遇到额度/中转异常（${String(errMsg).slice(0, 120)}），已按规则模型顺序自动切换至 ${nextKey} 顶上续跑。`,
                  });
                  if (sw?.ok !== false) {
                    await bgMutate(s => {
                      recordChange(s, `「${latestTask.title}」因额度/通道异常，已按规则顺序自动切换至 ${nextKey} 续跑`);
                      return { ok: true };
                    });
                    return;
                  }
                } catch { /* 该备选不可用时继续尝试规则链里的下一位 */ }
              }
              if (triedSet.size > 0) triedSummary = `（已按规则顺序尝试完 ${triedSet.size} 个候选：${[...triedSet].join(' → ')}）`;
            }

            // 策略分支 2：recoveryPolicy === 'pause' 时仅停留在错误态与待办栈，不自动唤醒首辅重排。
            if (!wasCircuitBreak && wpNow.recoveryPolicy === 'pause') return;

            // 策略分支 3：规则链全部耗尽或非通道类报错，交首辅研判接手（区分熔断止损 circuit_break 与执行故障 recovery）。
            notifier?.notify({
              kind: wasCircuitBreak ? 'circuit_break' : 'recovery',
              taskId: task.id,
              runId: run.id,
              title: latestTask.title,
              summary: `${String(errMsg)}${triedSummary}`,
            });
          });
        } else {
          // 正常回合结束：把内存热遥测落盘，若无挂起请示/原生问询则自动收口为 completed 并触发分情况通知。
          let didComplete = false;
          let finalReply = hot?.reply || '';
          void bgMutate(state => {
            const current = state.runs.find(item => item.id === run.id);
            const curTask = state.tasks.find(item => item.id === task.id);
            if (!current) return { ok: false };
            if (hot) {
              if (hot.steps !== undefined) current.steps = hot.steps;
              if (hot.tokens !== undefined) current.tokens = hot.tokens;
              if (hot.observed) { current.observed = hot.observed; current.observedModel = hot.observed; }
              if (hot.reply) current.reply = hot.reply;
              if (Array.isArray(hot.trace) && hot.trace.length) current.trace = hot.trace.slice(-12);
            }
            finalReply = current.reply || finalReply;
            pushRunTrace(current, 'turn/end', { turn: data.turn, reason: reasonKind ?? 'completed' });
            const hasPendingQuestion = [...pendingNativeQuestions.values()].some(q => q.runId === run.id)
              || state.decisions.some(d => d.taskId === task.id && d.runId === run.id && d.status === 'pending');
            if (!hasPendingQuestion && curTask?.status !== 'waiting_decision') {
              if (['running', 'paused'].includes(current.status)) {
                recordWorkerProgress(state, {
                  runId: run.id,
                  completed: true,
                  skipEvidenceGate: true,
                  stepNote: '本轮已完成，可审阅结论',
                  lastActive: '刚刚',
                });
                didComplete = true;
              } else if (current.status === 'completed' && !current.archived) {
                // 已完赛 Worker 后续又被续跑/唤醒执行新回合时，正常收尾同样主动汇报给首辅（不重开已结项任务状态）。
                current.endedAt = new Date().toISOString();
                current.stepNote = '后续回合已完成，可审阅最新结论';
                current.lastActive = '刚刚';
                didComplete = true;
              }
            }
            return { ok: true };
          }).then(() => {
            if (disposed) return;
            pruneRunTelemetryIfIdle(run.id, hotSeq);
            if (didComplete && notifier) {
              const latestTask = store.getState().tasks.find(t => t.id === task.id) || task;
              const hasHandoff = Boolean(latestTask?.handoff);
              notifier.notify({
                kind: hasHandoff ? 'handoff' : 'completed',
                taskId: task.id,
                runId: run.id,
                title: latestTask.title,
                summary: hasHandoff ? `需交接：${latestTask.handoff}｜结论：${finalReply}` : finalReply,
              });
            }
          });
        }
      }
    }));

    // 3.6 Worker 私有提示词：动态合并交账契约 + Worker 策略开关 + 用户自定义全局补充纪律。
    // 3.7 当策略禁止 Worker 派生下级子代理时，在工具过滤层硬拦截 subagent 相关工具。
    const readEffectiveWorkerPolicy = () => {
      const s = store.getState();
      const curTask = s?.tasks?.find(t => t.id === task.id) || task;
      const curProj = s?.projects?.find(p => p.id === curTask?.projectId) || null;
      const { strategy } = resolveEffectiveStrategy(s?.settings?.modelPolicy, curProj);
      return mergeEffectiveWorkerPolicy(s?.settings?.workerPolicy, strategy);
    };
    const WORKER_SUBAGENT_TOOLS = new Set(['subagent', 'subagent_fork', 'delegate_with_policy', 'workflow']);
    if (typeof agentCtx.on === 'function') {
      track(agentCtx.on('tools/filter', (list) => {
        if (!Array.isArray(list)) return list;
        const wp = readEffectiveWorkerPolicy();
        if (wp.allowSubagents) return list;
        return list.filter(t => !WORKER_SUBAGENT_TOOLS.has(t?.name));
      }));
      // 3.7.1 监听该 Worker 派生/结束下级子代理的实时生命周期事件：立即刷新子代理列表并推流到编队与像素殿。
      const onSubagentEdge = () => {
        if (disposed) return;
        telemetryCache.delete(run.id);
        void sampleRunTelemetry(run, { emitOnChange: true });
      };
      track(agentCtx.on('subagent/start', onSubagentEdge));
      track(agentCtx.on('subagent/end', onSubagentEdge));
    }
    try {
      track(agentCtx.systemPrompt?.section?.({
        name: 'neige:worker-contract',
        order: 1,
        text: () => {
          const wp = readEffectiveWorkerPolicy();
          const parts = [WORKER_PROMPT];
          if (!wp.allowSubagents) {
            parts.push('- **禁止派生下级子代理**：本次策略已关闭子代理委派，请勿调用 subagent / subagent_fork / delegate_with_policy / workflow，所有工作在当前 Worker 内直接完成。');
          }
          if (!wp.requireEvidenceForCode) {
            parts.push('- 本次策略已放宽代码证据提交要求，如实写清改动与验证结论即可，不强制逐条提交 neige_submit_evidence。');
          }
          if (wp.extraPrompt) {
            parts.push(`【全局 Worker 补充纪律（用户配置）】\n${wp.extraPrompt}`);
          }
          return parts.join('\n\n');
        },
        interpolate: false,
      }));
    } catch { /* 忽略重复 section */ }
  }

  /**
   * 创建或恢复一个独立 Session Worker，并安装同一套 scoped 交账契约。
   * @param {object} task 任务实体，提供标题、描述、验收与执行目录上下文。
   * @param {object} run 本次 Run，提供稳定 runId 与可选恢复 sessionId。
   * @param {object|null} modelConfig resolveWorkerModel 的精确路由结果。
   * @returns {Promise<{handle:object,sessionId:string,taskId:string,runId:string}>} 可复用 Worker 句柄。
   * @throws {Error} agents 服务不可用、创建或恢复失败时抛错。
   */
  async function ensureWorker(task, run, modelConfig) {
    // 1. 当前进程已有句柄直接复用，避免重复注册工具与监听。
    if (workerHandles.has(run.id)) return workerHandles.get(run.id);
    const agents = ctx.get('agents') ?? ctx.agents;
    if (!agents) throw new Error('DSH agents 服务不可用，无法创建真实 Worker');
    if (run.sessionId) workerSessionIds.add(run.sessionId);
    const installModelSel = await loadInstallModelSelection();

    // 2. 已存活实例直接复用并幂等补挂 setup（防止插件热重载后存活 Worker 丢失交账工具与监听）。
    const live = run.sessionId ? agents.get?.(run.sessionId) : null;
    if (live) {
      const liveAgent = live.agent ?? live;
      if (liveAgent?.ctx) attachWorkerSetup(liveAgent.ctx, liveAgent, task, run, installModelSel);
      const entry = { handle: live.handle ?? live, agent: liveAgent, sessionId: run.sessionId, taskId: task.id, runId: run.id, owned: false };
      workerHandles.set(run.id, entry);
      return entry;
    }

    // 3. create 与 resume 共用 setup：兜底走裸 agents.create/resume 时也尽力挂载宿主默认 agentPreset，防止缺 read/pwsh 工具。
    const setup = (agentCtx, agent) => {
      attachWorkerSetup(agentCtx, agent, task, run, installModelSel);
      const presets = ctx.get?.('agentPresets');
      if (presets && typeof presets.resolve === 'function' && typeof presets.mount === 'function') {
        return Promise.resolve(presets.resolve(undefined))
          .then(resolvedPreset => (resolvedPreset?.id ? presets.mount(agentCtx, resolvedPreset.id) : undefined))
          .catch(() => undefined);
      }
      return undefined;
    };

    const agentOptions = modelConfig ? {
      provider: modelConfig.provider,
      model: modelConfig.model,
      reasoningEffort: modelConfig.reasoningEffort,
    } : undefined;
    const ws = store.getState().workspaces?.find(w => w.id === task.workspaceId);
    const pickExistingDir = (...candidates) => {
      for (const dir of candidates) {
        if (typeof dir === 'string' && dir.trim()) {
          try { if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir; } catch { /* 继续尝试 */ }
        }
      }
      return process.cwd();
    };
    // 目标业务目录（传给 Worker 指令里去操作）；会话宿主目录也落在同一业务目录，
    // 这样 Worker 的 working_directory / read / glob / grep 默认就在正确的业务仓里，
    // 侧栏归属到对应业务工作区而非御书房中转区。无业务目录时回退首辅中转区。
    const targetCwd = run.cwd || task.cwd || ws?.basePath || null;
    const sessionHostCwd = targetCwd && fs.existsSync(targetCwd)
      ? targetCwd
      : (secretaryManager ? secretaryManager.ensureWorkspaceDir() : pickExistingDir(run.cwd, task.cwd, ws?.basePath));
    const controller = ctx.get?.('sessionController') ?? ctx.sessionController;
    const selection = modelConfig ? {
      provider: modelConfig.provider,
      model: modelConfig.model,
      ...(modelConfig.reasoningEffort ? { reasoningEffort: modelConfig.reasoningEffort } : {}),
    } : null;

    let handle = null;
    let agent = null;
    let sessionId = run.sessionId || null;
    let ownedByPlugin = true;

    // 4. 优先通过宿主持久 sessionController 创建/恢复 Worker：
    //    - 生命周期挂在宿主 sessionController 而非本插件 fiber，彻底消除插件热重载引起的
    //      "cannot create effect on inactive context" 与 Worker 被连带杀死问题；
    //    - 自动装配宿主默认 agentPreset 与 installModelSelection，确保 Worker 工具链与切模完整可用。
    //    - 纯本地单测无 sessionController 时无缝回退 agents.create / agents.resume。
    if (run.sessionId) {
      if (typeof controller?.resolveAgent === 'function') {
        const resolved = await controller.resolveAgent(run.sessionId);
        if (resolved?.agent) {
          agent = resolved.agent;
          handle = { agent };
          sessionId = agent.id ?? run.sessionId;
          ownedByPlugin = false;
          if (agent.ctx) attachWorkerSetup(agent.ctx, agent, task, run, installModelSel);
        }
      }
      if (!agent && typeof agents.resume === 'function') {
        handle = await agents.resume({ resumeSessionId: run.sessionId, agentOptions, setup });
        agent = handle.agent ?? handle;
        sessionId = agent.id ?? handle.sessionId ?? run.sessionId;
      }
    } else if (typeof controller?.create === 'function') {
      const requestedId = `session-${randomUUID()}`;
      workerSessionIds.add(requestedId);
      const created = await controller.create({ cwd: sessionHostCwd, sessionId: requestedId });
      sessionId = created?.sessionId || requestedId;
      workerSessionIds.add(sessionId);
      const liveCreated = agents.get?.(sessionId)
        ?? (typeof controller.resolveAgent === 'function' ? (await controller.resolveAgent(sessionId).catch(() => null))?.agent : null);
      agent = liveCreated?.agent ?? liveCreated ?? null;
      if (agent) {
        handle = { agent };
        ownedByPlugin = false;
        if (agent.ctx) attachWorkerSetup(agent.ctx, agent, task, run, installModelSel);
      }
    }

    if (!agent) {
      handle = await agents.create({
        sessionId: sessionId || randomUUID(),
        meta: { cwd: sessionHostCwd },
        agentOptions,
        setup,
      });
      agent = handle.agent ?? handle;
      sessionId = agent.id ?? handle.sessionId ?? sessionId;
      ownedByPlugin = true;
    }

    // 4.0 通过 sessionController 创建/恢复时，按本次模型覆盖调用会话级 agent.model.select（绝不改全局默认）。
    if (!ownedByPlugin && selection && typeof agent?.model?.select === 'function') {
      try { agent.model.select(selection); } catch { /* 宿主路由不支持显式切模时沿用默认 */ }
    }
    workerSessionIds.add(sessionId);
    // 4.1 归属到业务目录对应的工作区（有业务目录时），否则归入首辅专属工作区；打上易辨识标题。
    if (targetCwd && fs.existsSync(targetCwd)) {
      const registry = ctx.get?.('workspaceRegistry') ?? ctx.workspaceRegistry;
      if (registry && typeof registry.create === 'function') {
        try {
          const bizWs = await registry.create(targetCwd);
          if (bizWs && typeof bizWs.attachSession === 'function') await bizWs.attachSession(sessionId);
        } catch { /* 工作区注册失败不阻塞 Worker 创建 */ }
      }
    } else if (secretaryManager) {
      void secretaryManager.attachToDedicatedWorkspace(sessionId);
    }
    const proj = store.getState().projects.find(p => p.id === task.projectId);
    const prefix = proj ? `[${proj.short || proj.name}] ` : '';
    try { void controller?.rename?.({ sessionId, title: `${prefix}${task.title}` }); } catch { /* 忽略 */ }
    const entry = { handle, agent, sessionId, taskId: task.id, runId: run.id, targetCwd, owned: ownedByPlugin };
    workerHandles.set(run.id, entry);
    // 5. 创建成功只证明实例挂载；requested 与 sessionId 可先记录，投递状态仍保持 pending。
    await mutate(state => {
      const current = state.runs.find(item => item.id === run.id);
      if (current) {
        current.sessionId = sessionId;
        current.workerPresence = 'idle';
        if (modelConfig) {
          current.requested = `${modelConfig.provider}/${modelConfig.model}${modelConfig.reasoningEffort ? ` (${modelConfig.reasoningEffort})` : ''}`;
          current.requestedModel = {
            provider: modelConfig.provider,
            model: modelConfig.model,
            reasoningEffort: modelConfig.reasoningEffort,
            source: modelConfig.source,
            ...(modelConfig.strategyName ? { strategyName: modelConfig.strategyName } : {}),
            ...(modelConfig.ruleName ? { ruleName: modelConfig.ruleName } : {}),
          };
          if (Array.isArray(modelConfig.fallbackChain) && modelConfig.fallbackChain.length) {
            current.fallbackChain = modelConfig.fallbackChain;
          }
        }
        current.modelWarnings = modelConfig?.warnings ?? [];
      }
      return { ok: true };
    });
    return entry;
  }

  /**
   * 从 Run 的持久 Decision 中恢复原生问题内容，供 continued 问题构造答案。
   * @param {string} callId 原生工具调用 ID。
   * @returns {{decision:object,questions:Array<object>}|null} 决策与问题列表；不存在时返回 null。
   */
  function findNativeDecision(callId) {
    // 1. 优先取仍挂起的请求，其次从账本恢复 continued 请求。
    const pending = pendingNativeQuestions.get(callId);
    if (pending) return { decision: null, questions: pending.questions };
    const decision = store.getState().decisions.find(item => item.nativeQuestionCallId === callId);
    return decision ? { decision, questions: decision.nativeQuestions ?? [] } : null;
  }

  /**
   * 将主会话拍板结果原路回填给 Worker 原生 ask_user_question。
   * @param {object} input 回填参数：callId 原生调用 ID，choice 选项，instruction 附加限制。
   * @returns {Promise<{ok:boolean,continued?:boolean,answer?:object,error?:string}>} 实际回填结果，不伪造成功。
   */
  async function answerNativeQuestion({ callId, choice, instruction = '' }) {
    // 1. 找到原请求并构造逐问题结构化答案。
    const pending = pendingNativeQuestions.get(callId);
    const persisted = findNativeDecision(callId);
    const questions = pending?.questions ?? persisted?.questions ?? [];
    if (!questions.length) return { ok: false, error: '找不到可回填的原生问题或问题内容已丢失' };
    const answer = buildNativeAnswer(questions, choice, instruction);
    // 2. open 状态直接 resolve 原 Promise，Worker 在当前回合原地继续。
    if (pending) {
      pendingNativeQuestions.delete(callId);
      pending.resolve(answer);
      return { ok: true, continued: false, answer };
    }
    // 3. continued 状态交由 DSH userQuestions 服务 steer 回复，不能伪造 Promise 已恢复。
    const agents = ctx.get('agents') ?? ctx.agents;
    const sessionId = persisted?.decision?.nativeSessionId;
    const live = sessionId ? agents?.get?.(sessionId) : null;
    const agent = live?.agent ?? live;
    const service = ctx.get('userQuestions');
    if (!agent || typeof service?.answer !== 'function') {
      return { ok: false, error: '原生问题已转为 continued，但 Worker 实例或 userQuestions 服务不可用' };
    }
    const continued = service.answer(agent, callId, answer);
    return { ok: continued === true, continued: true, answer, ...(continued === true ? {} : { error: '该问题不在 continued 可回答集合中' }) };
  }

  /**
   * 执行 reducer 产生的 Worker 副作用。
   * @param {object} sideEffect worker.dispatch/sendCommand/answerQuestion/steer/abort 之一。
   * @returns {Promise<{ok:boolean,simulated?:boolean,type?:string,sessionId?:string,messageId?:string,error?:string}>}
   *   真实创建/投递仅返回已发起事实；模拟与失败均明确标注。
   */
  async function executeSideEffect(sideEffect) {
    // 1. 基础参数与模拟分支先处理，模拟回执绝不更新为真实 delivered。
    if (!sideEffect?.type) return { ok: false, error: '缺少 Worker 副作用类型' };
    const state = store.getState();
    const run = state.runs.find(item => item.id === sideEffect.runId);
    const task = state.tasks.find(item => item.id === (sideEffect.taskId ?? run?.taskId));
    if (sideEffect.type === 'worker.answerQuestion') return await answerNativeQuestion(sideEffect);
    const isDemoTask = run?.simulated === true || (state.settings?.demoMode === true && String(task?.id || '').startsWith('t-'));
    if (isDemoTask) {
      if (run) {
        const timer = setTimeout(() => {
          void mutate(current => {
            const targetRun = current.runs.find(item => item.id === run.id);
            if (targetRun) {
              targetRun.simulated = true;
              targetRun.sessionId = targetRun.sessionId || `sim-${run.id.slice(-4)}`;
              targetRun.observed = targetRun.observed || (typeof targetRun.requested === 'string' ? targetRun.requested : '模拟会话');
            }
            if (sideEffect.commandId) {
              return updateCommandDelivery(current, sideEffect.commandId, 'delivered', { simulated: true });
            }
            return { ok: true };
          }).catch(() => {});
        }, 240);
        timer.unref?.();
      }
      return { ok: true, simulated: true, type: sideEffect.type };
    }
    const agents = ctx.get('agents') ?? ctx.agents;
    if (!agents) {
      if (sideEffect.commandId) await mutate(current => updateCommandDelivery(current, sideEffect.commandId, 'failed', { error: 'agents 服务不可用' }));
      return { ok: false, type: sideEffect.type, error: 'DSH agents 服务不可用' };
    }

    try {
      // 2. dispatch/sendCommand 需要确保 Worker；steer/abort 优先复用活跃实例并补挂观测。
      let entry = run ? workerHandles.get(run.id) : null;
      if (!entry && run?.sessionId) {
        const live = agents.get?.(run.sessionId);
        if (live) {
          const liveAgent = live.agent ?? live;
          if (liveAgent?.ctx && task) {
            const installModelSel = await loadInstallModelSelection();
            attachWorkerSetup(liveAgent.ctx, liveAgent, task, run, installModelSel);
          }
          entry = { handle: live.handle ?? live, agent: liveAgent, sessionId: run.sessionId, taskId: task?.id, runId: run.id, owned: false };
          workerHandles.set(run.id, entry);
        }
      }
      if ((sideEffect.type === 'worker.dispatch' || sideEffect.type === 'worker.sendCommand') && run && task) {
        const project = state.projects.find(item => item.id === task.projectId);
        const modelConfig = await resolveWorkerModel(task, project, sideEffect.modelOverride, sideEffect.modelTier, sideEffect.modelRule);
        entry = await ensureWorker(task, run, modelConfig);
      }
      const agent = entry?.agent ?? entry?.handle?.agent ?? entry?.handle;
      if (!agent && sideEffect.type !== 'worker.answerQuestion') throw new Error('目标 Worker 不存在或尚未恢复');

      // 3. 分派具体 Host 操作；命令消息先绑定 ID 再发起，返回值本身不推进 delivered。
      if (sideEffect.type === 'worker.dispatch') {
        const ws = state.workspaces?.find(w => w.id === task.workspaceId);
        const workDir = entry.targetCwd || run.cwd || task.cwd || ws?.basePath || null;
        const text = [
          `任务：${task.title}`,
          workDir ? `目标业务目录：${workDir}（请直接在该目录下读取/操作，切勿把当前中转目录当业务仓库）` : '',
          task.desc ?? task.description ?? '',
          task.handoff ? `完工后下游交接/协同约定：${task.handoff}` : '',
          Array.isArray(task.acceptance) && task.acceptance.length ? `验收参考：\n${task.acceptance.map(item => `- ${item}`).join('\n')}` : '',
          '请在授权范围内执行；需人类拍板用 neige_request_decision，需跨 Worker 协同或转交用 neige_report_progress(notifyChief=true)；改代码/跑测试可附 neige_submit_evidence，盘点调研写清结论即可自然收工。',
        ].filter(Boolean).join('\n\n');
        const message = makeWorkerMessage(text);
        await bindCommandMessage(sideEffect.commandId, message.id, entry.sessionId);
        agent.followup(message);
        return { ok: true, type: sideEffect.type, sessionId: entry.sessionId, messageId: message.id };
      }
      if (sideEffect.type === 'worker.sendCommand') {
        const text = [`已拍板：${sideEffect.choice}`, sideEffect.instruction ? `附加限制：${sideEffect.instruction}` : '', '请按该决定继续当前任务，不得扩大授权。'].filter(Boolean).join('\n');
        const message = makeWorkerMessage(text);
        await bindCommandMessage(sideEffect.commandId, message.id, entry.sessionId);
        agent.followup(message);
        return { ok: true, type: sideEffect.type, sessionId: entry.sessionId, messageId: message.id };
      }
      if (sideEffect.type === 'worker.steer') {
        const message = makeWorkerMessage(sideEffect.text);
        agent.steer(message);
        return { ok: true, type: sideEffect.type, sessionId: entry.sessionId, messageId: message.id };
      }
      if (sideEffect.type === 'worker.abort') {
        agent.cancel({ kind: 'user' });
        telemetryCache.delete(run.id);
        return { ok: true, type: sideEffect.type, sessionId: entry.sessionId };
      }
      return { ok: false, type: sideEffect.type, error: `未知 Worker 副作用：${sideEffect.type}` };
    } catch (error) {
      // 4. 创建、预检或发送失败都进入可重试投递事实，不留下假运行，并通知首辅。
      const message = String(error?.message ?? error);
      if (sideEffect.commandId) {
        await bgMutate(current => updateCommandDelivery(current, sideEffect.commandId, 'failed', { error: message }));
      }
      if (run && task) {
        await recordException(task.id, run.id, `Worker 操作失败：${message}`, `side-effect:${sideEffect.type}:${sideEffect.commandId ?? run.id}`);
        notifier?.notify({ kind: 'recovery', taskId: task.id, runId: run.id, title: task.title, summary: message });
      }
      return { ok: false, type: sideEffect.type, error: message };
    }
  }

  /**
   * 将启动对账发现的活跃中断任务推送给首辅直接接手重排（过滤已结项或已归档任务，不麻烦用户手点重派）。
   * @param {string[]} interruptedRunIds reconcileOnStartup 返回的中断 Run ID 列表。
   * @returns {number} 实际通知首辅接手的任务条数。
   */
  function notifyInterruptedForRecovery(interruptedRunIds = []) {
    if (disposed || !notifier || !Array.isArray(interruptedRunIds) || interruptedRunIds.length === 0) return 0;
    const state = store.getState();
    let count = 0;
    for (const runId of interruptedRunIds) {
      const run = state.runs.find(r => r.id === runId);
      if (!run || run.simulated || run.archived) continue;
      const task = state.tasks.find(t => t.id === run.taskId);
      if (!task || task.archived || ['done', 'cancelled', 'promoted'].includes(task.status)) continue;
      notifier.notify({
        kind: 'recovery',
        taskId: task.id,
        runId: run.id,
        title: task.title,
        summary: 'DSH 重启/重载导致该活跃执行中断，请直接接手重新派发或切模续跑',
      });
      count += 1;
    }
    return count;
  }

  /**
   * DSH 启动或插件热重载后，对账账本 running Run 与真实存活 Session。
   * @returns {Promise<{ok:boolean,interrupted?:string[],liveSessionIds:string[]}>} 对账结果及真实存活 ID。
   */
  async function reconcileOnStartup() {
    // 1. 读取真实 agents 列表；服务不可用时使用空集合，不能假定历史 Run 仍存活。
    const agents = ctx.get('agents') ?? ctx.agents;
    const listed = agents?.list?.() ?? [];
    const liveSessionIds = listed.map(item => item.id ?? item.agent?.id ?? item.sessionId).filter(Boolean);
    const liveSet = new Set(liveSessionIds);
    // 2. 同时恢复历史 Worker 身份并交给 reducer 对账失联中断与已自然完工的 Run。
    for (const run of store.getState().runs) if (run.sessionId && !run.simulated) workerSessionIds.add(run.sessionId);
    const result = await mutate(state => reconcileRunningRuns(state, liveSessionIds));
    // 3. 对热重载后依然存活的 Worker 会话立即补挂工具与事件观测，防止热重载后失明。
    const installModelSel = await loadInstallModelSelection();
    const currentState = store.getState();
    for (const run of currentState.runs) {
      if (run.simulated || !run.sessionId || !['running', 'paused'].includes(run.status) || !liveSet.has(run.sessionId)) continue;
      const task = currentState.tasks.find(t => t.id === run.taskId);
      const live = agents?.get?.(run.sessionId);
      const liveAgent = live?.agent ?? live;
      if (task && liveAgent?.ctx) {
        attachWorkerSetup(liveAgent.ctx, liveAgent, task, run, installModelSel);
        workerHandles.set(run.id, { handle: live.handle ?? live, agent: liveAgent, sessionId: run.sessionId, taskId: task.id, runId: run.id, owned: false });
      }
    }
    return { ...result, liveSessionIds };
  }

  /**
   * 采样单个活跃 Worker 的真实上下文压力与下级子代理树，更新 telemetryCache；
   * 兼容 DSH 0.2.2 `SubagentDescendantListEntry`（无 status 字段，按 agents.get(id) 实时推导 running/done）。
   * @param {object} run 目标执行记录（需含 id 与 sessionId）。
   * @param {{emitOnChange?:boolean}} [opts] 是否在采样结果有变化时主动触发 SSE 广播。
   * @returns {Promise<object|null>} 最新遥测缓存条目或 null。
   */
  async function sampleRunTelemetry(run, opts = {}) {
    if (disposed || !run || run.simulated || !run.sessionId || run.archived) return null;
    if (inflightTelemetry.has(run.id)) return telemetryCache.get(run.id) ?? null;
    inflightTelemetry.add(run.id);
    const agents = ctx.get('agents') ?? ctx.agents;
    const sessions = ctx.get('sessions');
    const subagents = ctx.get('subagents');
    const tokenMeter = ctx.get('tokenMeter');
    const prevCache = telemetryCache.get(run.id);
    const now = Date.now();
    try {
      const live = agents?.get?.(run.sessionId);
      const agent = live?.agent ?? live;
      const session = sessions?.get?.(run.sessionId) ?? agent?.session;
      const nextCache = { at: now };
      if (session && typeof tokenMeter?.contextPressure === 'function') {
        const pressure = await tokenMeter.contextPressure(session);
        if (pressure) {
          const computedPct = Number(pressure.contextWindow) > 0
            ? (Number(pressure.pressureTokens) / Number(pressure.contextWindow)) * 100
            : undefined;
          const pct = pressure.percent ?? pressure.pct ?? pressure.contextPct ?? computedPct;
          if (pct !== undefined) nextCache.contextPct = pct;
          const segs = pressure.segments ?? pressure.segs;
          if (segs !== undefined) nextCache.ctxSegs = segs;
        }
      }
      if (typeof subagents?.listDescendants === 'function') {
        const descendants = await subagents.listDescendants(run.sessionId);
        const mapped = (descendants ?? [])
          .filter(item => item && item.kind !== 'diagnostic')
          .map(item => {
            const childSid = item.sessionId ?? item.agent?.id ?? item.id;
            const liveChildWrap = childSid ? agents?.get?.(childSid) : null;
            const liveChild = liveChildWrap?.agent ?? liveChildWrap;
            const explicitStatus = item.status ?? item.activity ?? item.agent?.status;
            const rawStatus = explicitStatus ?? (liveChild?.status === 'running' ? 'running' : 'done');
            const normStatus = rawStatus === 'inactive' || rawStatus === 'completed' ? 'done' : rawStatus;
            const displayName = item.path ?? item.name ?? item.label ?? item.agent?.name ?? childSid;
            const taskLabel = typeof item.label === 'string' && item.label.trim()
              ? item.label.trim()
              : (typeof item.description === 'string' && item.description.trim() ? item.description.trim() : '');
            const promptText = typeof item.prompt === 'string' && item.prompt.trim()
              ? item.prompt.trim()
              : taskLabel;
            const subMode = typeof item.mode === 'string' ? item.mode : 'continuable';
            return {
              id: item.id ?? childSid,
              code: item.code ?? item.path ?? item.name,
              color: item.color,
              name: displayName,
              label: taskLabel,
              sessionId: childSid,
              parentId: item.parentId ?? run.sessionId,
              mode: subMode,
              model: item.model ?? liveChild?.model ?? item.agent?.model,
              status: normStatus,
              tokens: item.tokens,
              steps: item.steps,
              contextPct: item.contextPct,
              prompt: promptText,
              reply: item.reply,
            };
          });
        nextCache.subagents = mapped;
      }
      telemetryCache.set(run.id, nextCache);
      if (opts.emitOnChange) {
        const prevSig = JSON.stringify({ p: prevCache?.contextPct, s: prevCache?.subagents });
        const nextSig = JSON.stringify({ p: nextCache.contextPct, s: nextCache.subagents });
        if (prevSig !== nextSig) emitTelemetryChange(run.id, nextCache);
      }
      return nextCache;
    } catch (error) {
      return { at: now, telemetryError: String(error?.message ?? error) };
    } finally {
      inflightTelemetry.delete(run.id);
    }
  }

  /**
   * 为账本快照补充内存热遥测与真实活跃 Worker 上下文压力 / Subagent 遥测（并行 + 5s 缓存，跳过历史已结束 Run）。
   * @param {object} snapshot store.getSnapshot 返回的基础快照。
   * @param {{cachedOnly?:boolean}} [opts] cachedOnly=true 时先立即回填缓存，缓存过期则异步后台刷新并在变更后推 SSE（不阻塞当前帧）。
   * @returns {Promise<object>} 增强快照；simulated Run 与历史 Run 原样保留。
   */
  async function enrichSnapshot(snapshot, opts = {}) {
    // 1. 浅拷贝快照与 Run，并叠加内存态热遥测（steps/tokens/stepNote/reply/trace），零写盘即可实时可见。
    const runs = (snapshot.runs ?? []).map(raw => {
      const run = { ...raw };
      const hot = hotTelemetry.get(run.id);
      if (hot && !run.archived) {
        if (hot.steps !== undefined) run.steps = Math.max(Number(run.steps) || 0, Number(hot.steps) || 0);
        if (hot.tokens !== undefined) run.tokens = hot.tokens;
        if (hot.stepNote && ['running', 'paused'].includes(run.status)) run.stepNote = hot.stepNote;
        if (hot.reply) run.reply = hot.reply;
        if (hot.observed) run.observed = hot.observed;
        if (hot.lastActive) run.lastActive = hot.lastActive;
        if (Array.isArray(hot.trace) && hot.trace.length) run.trace = hot.trace;
      }
      return run;
    });
    const enriched = { ...snapshot, runs };
    const now = Date.now();

    // 2. 仅对未归档的活跃（running/paused）真实 Run 采样遥测；并行拉取并按 5s TTL 缓存，彻底避免阻塞事件循环。
    await Promise.all(runs.map(async run => {
      if (run.simulated || !run.sessionId || run.archived) return;
      if (!['running', 'paused'].includes(run.status)) {
        telemetryCache.delete(run.id);
        return;
      }
      const cached = telemetryCache.get(run.id);
      const isFresh = Boolean(cached && now - cached.at < TELEMETRY_TTL_MS);
      if (cached) {
        if (cached.contextPct !== undefined) run.contextPct = cached.contextPct;
        if (cached.ctxSegs !== undefined) run.ctxSegs = cached.ctxSegs;
        if (cached.subagents !== undefined) run.subagents = cached.subagents;
      }
      if (isFresh) return;
      if (opts.cachedOnly) {
        // SSE/动作响应路径绝不阻塞，但对未采样或已过期的活跃 Run 发起非阻塞后台刷新，采回新子代理后自动推 SSE。
        void sampleRunTelemetry(run, { emitOnChange: true });
        return;
      }
      const sampled = await sampleRunTelemetry(run, { emitOnChange: false });
      if (sampled) {
        if (sampled.contextPct !== undefined) run.contextPct = sampled.contextPct;
        if (sampled.ctxSegs !== undefined) run.ctxSegs = sampled.ctxSegs;
        if (sampled.subagents !== undefined) run.subagents = sampled.subagents;
        if (sampled.telemetryError) run.telemetryError = sampled.telemetryError;
      }
    }));
    return enriched;
  }

  /**
   * 判断 Session 是否属于内阁托管 Worker。
   * @param {string|undefined|null} sessionId 待判断的 Agent/Session ID。
   * @returns {boolean} 属于当前或历史内阁 Worker 时返回 true。
   */
  function isWorkerSession(sessionId) {
    // 1. 先查内存集合，再查持久 Run，覆盖插件重载前的历史身份。
    if (!sessionId) return false;
    return workerSessionIds.has(sessionId)
      || (store.getState().runs ?? []).some(run => !run.simulated && run.sessionId === sessionId);
  }

  /**
   * 对已有 Worker 会话原地切换模型并可选续跑（完整保留已有上下文，绝不修改全局默认模型）。
   * @param {object} input 参数：runId 必填；modelOverride 必填 {provider,model,effort/reasoningEffort}；
   *   resume 布尔（默认 true，切换后自动唤醒中断/暂停的 Worker 从断点继续）；instruction 可选附加说明。
   * @returns {Promise<{ok:boolean,runId?:string,sessionId?:string,model?:string,resumed?:boolean,error?:string}>}
   */
  async function switchRunModel({ runId, modelOverride, resume = true, instruction = '' }) {
    // 1. 定位目标 Run 与任务，并对目标模型路由做严格只读预检。
    const state = store.getState();
    const run = state.runs.find(item => item.id === runId);
    if (!run) return { ok: false, runId, error: '执行记录不存在' };
    const task = state.tasks.find(item => item.id === run.taskId);
    if (!task) return { ok: false, runId, error: '关联任务不存在' };
    if (!modelOverride?.provider || !modelOverride?.model) {
      return { ok: false, runId, error: '请提供精确的 modelOverride（provider 与 model）' };
    }
    const project = state.projects.find(item => item.id === task.projectId) ?? null;
    const modelConfig = await resolveWorkerModel(task, project, modelOverride);
    const modelLabel = `${modelConfig.provider}/${modelConfig.model}${modelConfig.reasoningEffort ? ` (${modelConfig.reasoningEffort})` : ''}`;

    // 2. 模拟演示 Run 只更新账本记录，不触碰真实 agents。
    if (run.simulated) {
      await mutate(current => {
        const curRun = current.runs.find(item => item.id === runId);
        const curTask = current.tasks.find(item => item.id === task.id);
        if (curTask) curTask.modelOverride = { provider: modelConfig.provider, model: modelConfig.model, ...(modelConfig.reasoningEffort ? { effort: modelConfig.reasoningEffort } : {}) };
        if (curRun) {
          curRun.requested = modelLabel;
          curRun.requestedModel = { provider: modelConfig.provider, model: modelConfig.model, ...(modelConfig.reasoningEffort ? { reasoningEffort: modelConfig.reasoningEffort } : {}), source: '原地换模' };
          curRun.stepNote = `已切换模型为 ${modelLabel}`;
        }
        return { ok: true };
      });
      return { ok: true, runId, sessionId: run.sessionId, model: modelLabel, simulated: true, resumed: false };
    }

    // 3. 复用存活或按原 sessionId 恢复该 Worker，调用原生 agent.model.select 原地切换会话级模型（不动全局默认）。
    const entry = await ensureWorker(task, run, modelConfig);
    const agent = entry?.agent ?? entry?.handle?.agent ?? entry?.handle;
    if (!agent) return { ok: false, runId, error: '无法恢复目标 Worker 会话' };
    const selection = {
      provider: modelConfig.provider,
      model: modelConfig.model,
      ...(modelConfig.reasoningEffort ? { reasoningEffort: modelConfig.reasoningEffort } : {}),
    };
    if (typeof agent.model?.select === 'function') {
      agent.model.select(selection);
    }

    // 4. 在写链内基于最新状态更新任务/Run（不伪造 boundModel，仅清非原生、非纯账本的异常卡）。
    let wasStopped = false;
    let blockedByPending = false;
    await mutate(current => {
      const curRun = current.runs.find(item => item.id === runId);
      const curTask = current.tasks.find(item => item.id === task.id);
      wasStopped = Boolean(curRun && ['error', 'interrupted', 'paused'].includes(curRun.status));
      if (resume && curTask) {
        for (const dec of current.decisions || []) {
          if (dec.taskId === curTask.id && dec.runId === runId && dec.status === 'pending' && !dec.nativeQuestionCallId && !dec.ledgerOnly) {
            dec.status = 'decided';
            dec.choice = 'switch_model';
            dec.instruction = `已切换模型至 ${modelLabel} 续跑`;
            dec.decidedAt = new Date().toISOString();
          }
        }
        blockedByPending = (current.decisions || []).some(dec => dec.taskId === curTask.id && dec.status === 'pending');
      }
      if (curTask) {
        curTask.modelOverride = { provider: modelConfig.provider, model: modelConfig.model, ...(modelConfig.reasoningEffort ? { effort: modelConfig.reasoningEffort } : {}) };
        if (resume && !blockedByPending && ['error', 'interrupted', 'waiting_decision'].includes(curTask.status)) {
          curTask.status = 'running';
        }
      }
      if (curRun) {
        const prevMeta = curRun.requestedModel || {};
        curRun.sessionId = entry.sessionId;
        curRun.requested = modelLabel;
        curRun.requestedModel = {
          ...selection,
          source: '原地换模',
          ...(prevMeta.strategyName ? { strategyName: prevMeta.strategyName } : {}),
          ...(prevMeta.ruleName ? { ruleName: prevMeta.ruleName } : {}),
        };
        if (resume && wasStopped && !blockedByPending) {
          curRun.status = 'running';
          curRun.workerPresence = 'present';
          curRun.errorDetail = '';
        }
        curRun.stepNote = resume && !blockedByPending ? `已原地切换至 ${modelLabel} 并续跑` : `已原地切换至 ${modelLabel}（下步生效）`;
        pushRunTrace(curRun, 'model/switch', { provider: modelConfig.provider, model: modelConfig.model, effort: modelConfig.reasoningEffort, resumed: Boolean(resume && wasStopped && !blockedByPending) });
      }
      if (resume && curTask && !blockedByPending) {
        // 原地换模续跑已取代上一回合因额度/通道报错而标 failed 的旧命令，必须同步作废，
        // 否则 syncStack 会把已恢复运行的任务重新塞回待办栈并误显示「指令未送达」。
        for (const cmd of current.commands || []) {
          if (cmd.taskId === curTask.id && cmd.runId === runId && ['failed', 'unknown'].includes(cmd.deliveryStatus)) {
            cmd.deliveryStatus = 'cancelled';
            cmd.deliveryLog = cmd.deliveryLog || [];
            cmd.deliveryLog.push({ stage: 'cancelled', at: new Date().toISOString(), reason: 'superseded_by_switch_model', model: modelLabel });
          }
        }
        current.stackOrder = (current.stackOrder || []).filter(ref => !(ref.kind === 'task' && ref.id === curTask.id));
      }
      return { ok: true };
    });

    // 5. 若需要续跑且无残留待拍板事项：已中断/暂停的 Worker 发 followup 从断点继续；运行中的若有附加说明则 steer。
    let resumed = false;
    if (resume && !blockedByPending) {
      const text = [
        `模型已原地切换为 ${modelLabel}，历史上下文完整保留。`,
        instruction ? `附加说明：${instruction}` : '',
        '请直接从刚才的断点继续完成当前任务，不要重复已完成步骤。',
      ].filter(Boolean).join('\n');
      const msg = makeWorkerMessage(text);
      if (wasStopped || agent.status !== 'running') {
        agent.followup(msg);
        resumed = true;
      } else if (instruction) {
        agent.steer(msg);
        resumed = true;
      }
    }
    return {
      ok: true,
      runId,
      taskId: task.id,
      sessionId: entry.sessionId,
      model: modelLabel,
      resumed,
      ...(blockedByPending ? { reason: '仍有待拍板事项，已切换模型但暂未自动续跑' } : {}),
    };
  }

  /**
   * 销毁管理器并释放挂起问询、监听与 Worker 句柄。
   * @returns {Promise<void>} 所有清理动作完成后 resolve。
   */
  async function dispose() {
    // 1. 幂等标记并拒绝全部挂起原生问询，防止 Promise 永久悬挂。
    if (disposed) return;
    disposed = true;
    for (const [callId, pending] of pendingNativeQuestions) {
      pendingNativeQuestions.delete(callId);
      pending.reject(new Error(`内阁 Worker 管理器已卸载：${callId}`));
    }
    // 2. 清理按 Run 归属的 Worker 监听、额外 disposer、内存遥测缓存与自有 Worker 句柄（不误销毁热重载借用的存活句柄）。
    for (const cleanupOne of [...workerDisposersByRunId.values()]) {
      try { cleanupOne(); } catch { /* 卸载继续，不掩盖其余清理 */ }
    }
    workerDisposersByRunId.clear();
    for (const disposeOne of ownedDisposers) {
      try { await disposeOne(); } catch { /* 卸载继续，不掩盖其余清理 */ }
    }
    ownedDisposers.clear();
    for (const entry of workerHandles.values()) {
      if (entry.owned) {
        try { await entry.handle?.dispose?.(); } catch { /* 单个 Worker 销毁失败不阻塞插件卸载 */ }
      }
    }
    workerHandles.clear();
    hotTelemetry.clear();
    telemetryCache.clear();
    telemetryListeners.clear();
  }

  return {
    workerHandles,
    workerSessionIds,
    pendingNativeQuestions,
    resolveWorkerModel,
    ensureWorker,
    executeSideEffect,
    switchRunModel,
    answerNativeQuestion,
    reconcileOnStartup,
    notifyInterruptedForRecovery,
    enrichSnapshot,
    onTelemetryChange,
    isWorkerSession,
    dispose,
  };
}
