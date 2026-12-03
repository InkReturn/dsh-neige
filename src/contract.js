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
