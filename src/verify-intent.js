/**
 * 验收短语意图路由（防误建 Worker）：
 * 1. 只对「验收吧 / 通过 / 可以了 / 打回 / 继续干」这类独立短句做意图识别，绝不按普通正文里的关键词全局拦截；
 * 2. 存在明确待验收对象（任务 review 且最新 Run completed）时路由到统一状态机 task.verify；
 * 3. 无待验收上下文时按普通秘书对话处理，由调用方回话，严禁自动建任务；
 * 4. 明确「派一个 Worker 做验收」这类直派表述不属于本路由，仍走正常 task.create / neige_dispatch_task。
 */

/** 可判定为“验收通过”的完整短句集合（先做空白与末尾标点归一化后整句匹配）。 */
const VERIFY_PASS_PHRASES = new Set([
  '验收吧',
  '验收',
  '验收通过',
  '通过',
  '通过吧',
  '通过了',
  '可以了',
  '可以验收了',
  '同意验收',
  '准予通过',
]);

/** 可判定为“验收打回 / 继续完善”的完整短句集合；这些短语绝不能被误判为通过。 */
const VERIFY_REJECT_PHRASES = new Set([
  '打回',
  '打回吧',
  '打回重做',
  '不通过',
  '驳回',
  '重做',
  '继续干',
  '继续改',
  '继续完善',
]);

/**
 * 归一化待识别文本：合并空白并剥离首尾常见中文/英文标点，保证「验收吧！」与「验收吧」同义。
 * @param {string} raw 用户输入或任务标题/描述原文。
 * @returns {string} 归一化后的整句文本；空输入返回空串。
 */
function normalizeIntentText(raw) {
  // 1. 只做空白折叠与首尾标点剥离，不改写正文内容，避免扩大关键词误伤范围。
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/^[。．,，、;；:：!！?？~～"'“”]+|[。．,，、;；:：!！?？~～"'“”]+$/g, '')
    .toLowerCase();
}

/**
 * 识别一段独立短句的验收/打回意图。
 * @param {string} raw 用户输入或任务标题/描述原文。
 * @returns {{action:'pass'|'reject'|'none',reason?:string}} pass=验收通过；reject=打回重做（reason 为默认打回原因）；none=非验收短句。
 */
export function detectVerifyIntent(raw) {
  // 1. 整句归一化后只查白名单，禁止 substring 模糊匹配。
  const normalized = normalizeIntentText(raw);
  if (!normalized) return { action: 'none' };
  // 2. 命中打回白名单时必须显式落到 verify(false)，并给出可审计的默认原因。
  if (VERIFY_REJECT_PHRASES.has(normalized)) {
    return {
      action: 'reject',
      reason: normalized === '继续干' || normalized === '继续改' || normalized === '继续完善'
        ? '用户要求继续完善，本轮暂不通过'
        : '用户明确要求打回重做',
    };
  }
  // 3. 命中通过白名单才路由 verify(true)；证据门控仍由 task.verify 统一强校验。
  if (VERIFY_PASS_PHRASES.has(normalized)) return { action: 'pass' };
  return { action: 'none' };
}

/**
 * 读取任务最新一轮非归档执行记录。
 * @param {object} state 账本状态对象。
 * @param {string} taskId 任务唯一 ID。
 * @returns {object|null} attempt 最大的最新 Run；无执行返回 null。
 */
function latestRunForTask(state, taskId) {
  // 1. 遍历该任务全部 Run，跳过归档记录并按 attempt 取最大值。
  let hit = null;
  for (const run of state.runs || []) {
    if (run.archived || run.taskId !== taskId) continue;
    if (!hit || (run.attempt || 1) > (hit.attempt || 1)) hit = run;
  }
  return hit;
}

/**
 * 汇总当前“确实完工待验收”的任务候选：任务状态 review 且最新 Run completed。
 * @param {object} state 账本状态对象。
 * @returns {Array<{task:object,run:object,finishedAt:number}>} 候选列表；finishedAt 为毫秒时间戳，缺失时用 0。
 */
function reviewCandidates(state) {
  // 1. 只认未归档、状态 review 的任务；candidate_acceptance 是待补证据，不属于可直接验收对象。
  const candidates = [];
  for (const task of state.tasks || []) {
    if (task.archived || task.status !== 'review') continue;
    const run = latestRunForTask(state, task.id);
    if (!run || run.status !== 'completed') continue;
    const finishedAt = Number(Date.parse(run.endedAt || run.createdAt || '')) || 0;
    candidates.push({ task, run, finishedAt });
  }
  return candidates;
}

/**
 * 基于账本上下文解析验收短句最终路由。
 * @param {object} state 账本状态对象。
 * @param {string} rawText 用户输入或拟建任务标题/描述。
 * @returns {{
 *   action:'verify'|'secretary'|'none',
 *   taskId?:string,
 *   pass?:boolean,
 *   reason?:string,
 *   reply?:string,
 *   candidates?:Array<object>,
 *   selection?:'only'|'latest'|'ambiguous',
 *   intent?:object,
 * }} verify=执行 task.verify；secretary=回话/转主秘书；none=正常建单派发。
 */
export function resolveVerifyRoute(state, rawText) {
  // 1. 只识别独立验收/打回短句；普通长句、带目标说明或“派 Worker”表述直接返回 none。
  const intent = detectVerifyIntent(rawText);
  if (intent.action === 'none') return { action: 'none', intent };
  // 2. 收集当前真实完工待验收候选；没有候选时按普通秘书对话处理，绝不自动建任务。
  const candidates = reviewCandidates(state);
  if (!candidates.length) {
    return {
      action: 'secretary',
      intent,
      selection: 'none',
      reply: intent.action === 'pass'
        ? '想验收通过哪一项？当前没有已完成待验收的任务，请告诉我任务名或先让 Worker 完工。'
        : '想打回哪一项？当前没有已完成待验收的任务，请告诉我任务名，我再执行打回。',
    };
  }
  // 3. 唯一候选直接路由；多候选时取最近完赛者，仅当最新完赛时间并列无法区分时才转秘书确认。
  let selected = candidates[0];
  let selection = 'only';
  if (candidates.length > 1) {
    const sorted = [...candidates].sort((a, b) => b.finishedAt - a.finishedAt);
    const [first, second] = sorted;
    if (second && first.finishedAt === second.finishedAt) {
      return {
        action: 'secretary',
        intent,
        selection: 'ambiguous',
        candidates,
        reply: '当前有多项几乎同时完工待验收，请告诉我要验收或打回哪一项（如任务名或编号），我再执行对应验收动作。',
      };
    }
    selected = first;
    selection = 'latest';
  }
  return {
    action: 'verify',
    taskId: selected.task.id,
    pass: intent.action === 'pass',
    reason: intent.reason,
    selection,
    intent,
    candidates,
  };
}

/**
 * 针对一步建单参数执行验收短语路由；显式项目/目录/模型等派发参数与正文长指令始终优先。
 * @param {object} state 账本状态对象。
 * @param {object} args task.create 或 neige_dispatch_task 参数（title/desc 及可选建单字段）。
 * @returns {object} verify/secretary/none 路由结果；none 表示继续正常建单派发。
 */
export function resolveTaskCreateVerifyRoute(state, args = {}) {
  // 1. 显式建单参数优先：带项目/目录/标签/模型/交接字段时保留用户当前指令，不被短语路由覆盖。
  if (
    args.projectId || args.workspaceId || args.requirementId || args.sliceId || args.cwd
    || (Array.isArray(args.tags) && args.tags.length > 0)
    || args.handoff || args.modelOverride || args.modelTier || args.modelRule || args.forceSerial === true
    || args.ignoreMergeGuard === true
  ) return { action: 'none' };
  // 2. 标题与描述必须同为验收/打回短句，避免“标题叫验收吧、正文另有明确任务”被误拦。
  const titleIntent = detectVerifyIntent(args.title);
  const descIntent = detectVerifyIntent(args.desc || args.title);
  if (titleIntent.action === 'none' || descIntent.action === 'none' || titleIntent.action !== descIntent.action) return { action: 'none' };
  return resolveVerifyRoute(state, args.title);
}
