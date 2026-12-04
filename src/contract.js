/**
 * 内阁插件（@local/dsh-neige）共享契约：状态枚举、称谓预设、API 路由与通用校验工具。
 * Host 与 Client 均遵循本契约，确保数据模型、动作名与状态语义单一真源。
 */

export const PLUGIN_ID = '@local/dsh-neige';
export const API_BASE = '/api/neige';

/** 任务状态集合。 */
export const TASK_STATUSES = [
  'todo',
  'running',
  'waiting_decision',
  'waiting_external',
  'candidate_acceptance',
  'review',
  'done',
  'error',
  'on_hold',
  'cancelled',
  'promoted',
  'interrupted',
];

/** 需求状态集合。 */
export const REQUIREMENT_STATUSES = [
  'shaping',
  'in_progress',
  'candidate_acceptance',
  'accepted',
  'on_hold',
  'cancelled',
];

/** 执行记录（Run）状态集合。 */
export const RUN_STATUSES = [
  'running',
  'paused',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'error',
];

/** 投递命令状态分层（严格对应 HOST-BOUNDARIES.md 第 6 节）。 */
export const DELIVERY_STATUSES = [
  'pending',
  'inbox_accepted',
  'claimed',
  'admitted',
  'delivered',
  'failed',
  'cancelled',
  'unknown',
];

/** 预置模型场景分流档位定义（键名稳定，供设置页与派发路由共用）。 */
export const MODEL_TIER_DEFS = [
  { key: 'light', label: '轻量扫仓 / 调研', hint: '只读盘点、文档检索、快速排查' },
  { key: 'coding', label: '常规开发 / 测试', hint: '编码实现、修 Bug、单测构建' },
  { key: 'reasoning', label: '深度方案 / 架构', hint: '复杂设计、多仓重构、疑难定位' },
  { key: 'vision', label: '视觉核验 / 截图', hint: '页面截图验收、多模态检查' },
];

/** 默认模型策略（全空时不覆盖宿主默认路由，保持向后兼容）。 */
export const DEFAULT_MODEL_POLICY = {
  workerDefault: null,
  tiers: { light: null, coding: null, reasoning: null, vision: null },
  fallbackChain: [],
  projectOverrides: {},
  guidanceText: '',
};

/** 默认 Worker 执行策略（与既有硬编码保护阈值完全一致）。 */
export const DEFAULT_WORKER_POLICY = {
  maxConcurrent: 4,
  maxStepsPerTurn: 120,
  singleToolRepeatLimit: 15,
  cycleToolRepeatRounds: 6,
  cwdConflictPolicy: 'block',
  recoveryPolicy: 'secretary',
  requireEvidenceForCode: true,
  allowSubagents: true,
  extraPrompt: '',
};

/**
 * 规范化单个结构化模型路由；无效输入返回 null。
 * @param {object|string|null|undefined} raw 原始模型路由（对象或 "provider/model" 字符串）。
 * @returns {{provider:string,model:string,effort?:string}|null} 清洗后的路由对象或 null。
 */
export function normalizeModelRoute(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const slash = trimmed.indexOf('/');
    if (slash <= 0 || slash >= trimmed.length - 1) return null;
    const provider = trimmed.slice(0, slash).trim();
    const model = trimmed.slice(slash + 1).trim();
    return provider && model ? { provider, model } : null;
  }
  if (typeof raw !== 'object') return null;
  const provider = String(raw.provider || '').trim();
  const model = String(raw.model || '').trim();
  if (!provider || !model) return null;
  const effort = String(raw.effort || raw.reasoningEffort || '').trim();
  return effort ? { provider, model, effort } : { provider, model };
}

/**
 * 规范化模型策略对象，保证缺失或旧版字段自动补齐且结构可序列化。
 * @param {object|null|undefined} raw 原始 modelPolicy 对象。
 * @returns {object} 规范化后的模型策略对象。
 */
export function normalizeModelPolicy(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const tiers = {};
  for (const def of MODEL_TIER_DEFS) {
    tiers[def.key] = normalizeModelRoute(src.tiers?.[def.key]);
  }
  const seen = new Set();
  const fallbackChain = [];
  for (const item of Array.isArray(src.fallbackChain) ? src.fallbackChain : []) {
    const route = normalizeModelRoute(item);
    if (!route) continue;
    const key = `${route.provider}/${route.model}/${route.effort || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fallbackChain.push(route);
  }
  const projectOverrides = {};
  if (src.projectOverrides && typeof src.projectOverrides === 'object') {
    for (const [projId, val] of Object.entries(src.projectOverrides)) {
      const id = String(projId || '').trim();
      const route = normalizeModelRoute(val);
      if (id && route) projectOverrides[id] = route;
    }
  }
  return {
    workerDefault: normalizeModelRoute(src.workerDefault),
    tiers,
    fallbackChain,
    projectOverrides,
    guidanceText: String(src.guidanceText || '').trim().slice(0, 1200),
  };
}

/**
 * 规范化 Worker 执行策略对象，约束各数值边界与枚举取值。
 * @param {object|null|undefined} raw 原始 workerPolicy 对象。
 * @returns {object} 规范化后的 Worker 策略对象。
 */
export function normalizeWorkerPolicy(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const clampInt = (val, fallback, min, max) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  const cwdConflictPolicy = ['block', 'serial', 'worktree_hint'].includes(src.cwdConflictPolicy)
    ? src.cwdConflictPolicy
    : DEFAULT_WORKER_POLICY.cwdConflictPolicy;
  const recoveryPolicy = ['auto_fallback', 'secretary', 'pause'].includes(src.recoveryPolicy)
    ? src.recoveryPolicy
    : DEFAULT_WORKER_POLICY.recoveryPolicy;
  return {
    maxConcurrent: clampInt(src.maxConcurrent, DEFAULT_WORKER_POLICY.maxConcurrent, 1, 20),
    maxStepsPerTurn: clampInt(src.maxStepsPerTurn, DEFAULT_WORKER_POLICY.maxStepsPerTurn, 10, 500),
    singleToolRepeatLimit: clampInt(src.singleToolRepeatLimit, DEFAULT_WORKER_POLICY.singleToolRepeatLimit, 5, 100),
    cycleToolRepeatRounds: clampInt(src.cycleToolRepeatRounds, DEFAULT_WORKER_POLICY.cycleToolRepeatRounds, 3, 30),
    cwdConflictPolicy,
    recoveryPolicy,
    requireEvidenceForCode: src.requireEvidenceForCode !== false,
    allowSubagents: src.allowSubagents !== false,
    extraPrompt: String(src.extraPrompt || '').trim().slice(0, 2000),
  };
}

/** 内置称谓与氛围预设（只改称谓与主题主色，绝不改变状态机与权限边界）。 */
export const PERSONA_PRESETS = {
  emperor: {
    id: 'emperor',
    label: '朝堂',
    orgName: '内阁',
    officeName: '御书房',
    secretaryName: '首辅',
    sealText: '阁',
    decideVerb: '准',
  },
  chairman: {
    id: 'chairman',
    label: '现代',
    orgName: '总经办',
    officeName: '总经办',
    secretaryName: '幕僚长',
    sealText: '总',
    decideVerb: '采用',
  },
};

/** 业务状态中文文案映射（状态/错误/时间一律精确直白，不玩黑话）。 */
export const TASK_STATUS_LABELS = {
  waiting_decision: '待定夺',
  error: '执行异常',
  interrupted: '运行中断',
  review: '待验收',
  candidate_acceptance: '待补证据',
  running: '运行中',
  waiting_external: '等外部回复',
  todo: '待派发',
  done: '已完成',
  on_hold: '已搁置',
  cancelled: '已取消',
  promoted: '已转正式需求',
};

export const REQUIREMENT_STATUS_LABELS = {
  shaping: '待确认拆分',
  in_progress: '推进中',
  candidate_acceptance: '待整单验收',
  accepted: '已验收',
  on_hold: '已搁置',
  cancelled: '已取消',
};

export const RUN_STATUS_LABELS = {
  running: '运行中',
  error: '执行异常',
  interrupted: '运行中断',
  paused: '等待指令',
  completed: '已完成',
  failed: '已打回',
  cancelled: '已中止',
};

/** HTTP API 动作清单（POST /api/neige/action）。 */
export const API_ACTIONS = [
  'project.create',
  'project.update',
  'project.delete',
  'workspace.upsert',
  'requirement.create',
  'requirement.update',
  'requirement.confirmShaping',
  'requirement.verify',
  'task.create',
  'task.update',
  'task.delete',
  'task.dispatch',
  'task.decide',
  'task.verify',
  'task.supplyEvidence',
  'task.promote',
  'task.restartError',
  'command.retry',
  'run.steer',
  'run.abort',
  'stack.pushTop',
  'stack.reorder',
  'stack.moveBottom',
  'stack.moveToLater',
  'stack.restoreFromLater',
  'time.updateDates',
  'cleanup.preview',
  'cleanup.apply',
  'p0.trigger',
  'p0.dismiss',
  'settings.update',
  'demo.seed',
  'demo.clear',
];

/**
 * 格式化本地日期字符串（YYYY-MM-DD）。
 * @param {Date} [date] 可选日期对象，默认当前时刻。
 * @returns {string} 本地日历日期字符串。
 */
export function localDateIso(date = new Date()) {
  // 1. 提取本地年月日并补零，避免 UTC 偏移导致日期错一天。
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 计算两个 YYYY-MM-DD 日期之间的整天差值（target - base）。
 * @param {string|null|undefined} targetIso 目标日期 YYYY-MM-DD。
 * @param {string} [baseIso] 基准今日日期，缺省取当前本地日期。
 * @returns {number|null} 整天差值；任一日期为空或非法时返回 null。
 */
export function dayDiffIso(targetIso, baseIso = localDateIso()) {
  // 1. 校验输入格式是否符合 YYYY-MM-DD。
  if (!targetIso || typeof targetIso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(targetIso)) return null;
  if (!baseIso || typeof baseIso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(baseIso)) return null;
  // 2. 用本地午夜构造日期求整数天差。
  const [ty, tm, td] = targetIso.split('-').map(Number);
  const [by, bm, bd] = baseIso.split('-').map(Number);
  return Math.round((new Date(ty, tm - 1, td).getTime() - new Date(by, bm - 1, bd).getTime()) / 86_400_000);
}
