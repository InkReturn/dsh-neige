/**
 * 主秘书工具面：只读查询、账本维护、真实 Worker 指挥与三档清理。
 * Worker 会话一律拒绝调用本模块工具；不提供修改模型策略的入口，需求/任务验收（verify）仅在用户明确同意后由秘书主会话代为执行。
 */
import path from 'node:path';
import { applyAction, findMergeCandidateForDispatch } from './reducer.js';
import { computeCleanupPreview } from './cleanup.js';
import { resolveTaskCreateVerifyRoute } from './verify-intent.js';

/**
 * 构造主秘书工具集合（严格仅允许专属秘书根会话调用）。
 * @param {object} store 内阁账本 Store，提供 getState 与串行 mutate。
 * @param {object} workerManager Worker 管理器，用于识别 Worker 会话与执行真实副作用。
 * @param {object} ctx DSH Cordis 上下文；保留给后续宿主只读信息扩展。
 * @param {object|null} [secretaryManager] 专属秘书管理器；提供时额外校验调用者必须为专属秘书根会话。
 * @returns {Array<object>} 可逐项传给 agentCtx.tools.register 的工具定义。
 */
export function buildSecretaryTools(store, workerManager, ctx, secretaryManager = null, notifier = null) {
  // 1. 所有写操作共用统一入口，保证 expectedVersion/idempotency 与副作用处理一致。
  const mutate = async (action, args = {}) => {
    const envelope = await Promise.resolve(store.mutate(state => applyAction(state, action, args)));
    return envelope && Object.prototype.hasOwnProperty.call(envelope, 'result') ? envelope.result : envelope;
  };
  const runSideEffect = async result => {
    if (!result?.sideEffect) return null;
    return await workerManager.executeSideEffect(result.sideEffect);
  };
  const guard = exec => {
    const caller = exec?.agent;
    if (workerManager.isWorkerSession(caller?.id)) {
      return { ok: false, error: '后台 Worker 禁止调用主秘书工具，请使用 scoped 交账工具' };
    }
    if (caller?.header?.origin || (caller?.delegationDepth ?? 0) > 0) {
      return { ok: false, error: '子代理无权直接操作主秘书账本工具，请将结果回报给父会话处理' };
    }
    if (secretaryManager && caller?.id && !secretaryManager.isSecretarySession(caller.id)) {
      return { ok: false, error: '仅御书房/总经办专属秘书主会话有权调用该工具' };
    }
    return null;
  };
  const toLosslessJson = value => {
    try {
      return JSON.parse(JSON.stringify(value ?? {}));
    } catch {
      return { ok: false, error: '工具输出序列化失败' };
    }
  };
  const define = (name, description, properties, required, handler) => ({
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
    },
    async execute(args, exec) {
      // 2. 在 execute 时检查真实调用 Agent，防止全局工具误注入 Worker 后越权；输出统一清洗为无损 JSON。
      const rejected = guard(exec);
      if (rejected) return rejected;
      const out = await handler(args, exec);
      return toLosslessJson(out);
    },
  });

  const idProperty = description => ({ type: 'string', description });
  const modelProperty = {
    type: 'object',
    description: '仅本次派发使用的精确模型路由，不修改全局默认',
    properties: {
      provider: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      reasoningEffort: { type: 'string' },
    },
    required: ['provider', 'model'],
    additionalProperties: false,
  };

  return [
    define('neige_query_ledger', '只读查询项目、需求、任务、处理栈、决定、命令与执行编队；支持按标签 tag 筛选，返回全局已用标签词表 allTags；默认返回精简摘要省上下文，传 verbose=true 可取完整历史，传 includeModels=true 可查当前宿主可用模型目录。', {
      projectId: idProperty('可选项目过滤 ID'),
      tag: { type: 'string', description: '可选标签过滤（自动匹配项目标签及需求/任务自身标签，如「电商」「前端」）' },
      status: { type: 'string', description: '可选状态过滤，分别应用于各类实体' },
      query: { type: 'string', description: '可选标题/正文/标签模糊查询' },
      verbose: { type: 'boolean', description: '是否返回完整历史 Run 与命令流水；默认 false 返回高信噪比精简摘要' },
      includeModels: { type: 'boolean', description: '设为 true 时附带宿主当前可用模型目录（用于给 Worker 切换模型）' },
    }, [], async args => {
      // 1. 读取一致状态并计算有效标签（项目自身标签；需求/任务继承所属项目标签 + 自身补标）。
      const state = store.getState();
      const projMap = new Map(state.projects.map(p => [p.id, p]));
      const reqMap = new Map(state.requirements.map(r => [r.id, r]));
      const taskMap = new Map(state.tasks.map(t => [t.id, t]));
      const effectiveTagsOf = item => {
        const set = new Set();
        const add = arr => (Array.isArray(arr) ? arr : []).forEach(t => { if (t) set.add(t); });
        add(item?.tags);
        if (item?.projectId) add(projMap.get(item.projectId)?.tags);
        if (item?.requirementId) add(reqMap.get(item.requirementId)?.tags);
        if (item?.taskId) {
          const t = taskMap.get(item.taskId);
          add(t?.tags);
          if (t?.projectId) add(projMap.get(t.projectId)?.tags);
          if (t?.requirementId) add(reqMap.get(t.requirementId)?.tags);
        }
        return [...set];
      };
      const allTags = [...new Set([
        ...state.projects.flatMap(p => p.tags || []),
        ...state.requirements.flatMap(r => r.tags || []),
        ...state.tasks.flatMap(t => t.tags || []),
      ])];
      const tagLower = args.tag ? String(args.tag).trim().replace(/^#+/, '').toLowerCase() : '';
      const match = item => {
        if (args.projectId && item.projectId !== args.projectId && item.id !== args.projectId) return false;
        const effTags = effectiveTagsOf(item);
        if (tagLower && !effTags.some(t => t.toLowerCase() === tagLower)) return false;
        if (args.status && item.status !== args.status) return false;
        if (args.query) {
          const text = `${item.title ?? item.name ?? ''}\n${effTags.join(' ')}\n${item.desc ?? item.description ?? item.outcome ?? item.blocker ?? ''}`.toLowerCase();
          if (!text.includes(String(args.query).toLowerCase())) return false;
        }
        return true;
      };
      // 2. 返回只读投影：默认裁剪冗长 deliveryLog、trace 与超长 reply，大幅降低首辅查进度耗时与 Token 消耗。
      const rawHostWs = ctx?.get?.('workspaceRegistry')?.list?.() ?? [];
      const hostWorkspaces = rawHostWs
        .filter(w => !secretaryManager?.isNeigeWorkspace?.(w?.path))
        .map(w => ({ id: w.workspaceId ?? w.id, title: w.title ?? w.path, path: w.path }));
      let availableModels;
      if (args.includeModels === true) {
        try {
          const controller = ctx?.get?.('sessionController') ?? ctx?.sessionController;
          if (typeof controller?.modelCatalog === 'function') {
            const cat = await controller.modelCatalog();
            availableModels = (cat?.groups ?? []).map(g => ({
              provider: g.id,
              name: g.name,
              models: (g.models ?? []).map(m => ({ id: m.id, efforts: (m.reasoning?.efforts ?? []).map(e => e.id) })),
            }));
          }
        } catch { availableModels = []; }
      }
      const clip = (str, n = 280) => {
        const s = String(str || '').trim();
        return s.length > n ? `${s.slice(0, n)}…` : s;
      };
      const verbose = args.verbose === true;
      const filteredRuns = state.runs.filter(match);
      const compactRuns = verbose
        ? filteredRuns
        : (() => {
          // 非 verbose 模式每个任务仅保留最新 1 条非归档 Run（外加当前运行中），并截断长文本、剥离 trace。
          const latestByTask = new Map();
          for (const r of filteredRuns) {
            if (r.archived) continue;
            const prev = latestByTask.get(r.taskId);
            if (!prev || (r.attempt || 1) > (prev.attempt || 1)) latestByTask.set(r.taskId, r);
          }
          return [...latestByTask.values()].map(r => ({
            id: r.id,
            taskId: r.taskId,
            attempt: r.attempt,
            sessionId: r.sessionId,
            status: r.status,
            cwd: r.cwd,
            requested: r.requested,
            observed: r.observed,
            steps: r.steps,
            tokens: r.tokens,
            stepNote: r.stepNote,
            errorDetail: clip(r.errorDetail, 200),
            reply: clip(r.reply, 320),
            createdAt: r.createdAt,
            endedAt: r.endedAt,
          }));
        })();
      const filteredCommands = state.commands.filter(match);
      const compactCommands = verbose
        ? filteredCommands
        : filteredCommands
          .filter(c => c.deliveryStatus !== 'delivered')
          .slice(-15)
          .map(({ deliveryLog, ...rest }) => rest);
      const filteredEvidence = state.evidence.filter(match);
      const compactEvidence = verbose
        ? filteredEvidence
        : filteredEvidence.slice(-20).map(e => ({ ...e, ref: clip(e.ref, 180) }));
      return {
        ok: true,
        data: {
          allTags,
          ...(availableModels !== undefined ? { availableModels } : {}),
          projects: state.projects.filter(match),
          workspaces: state.workspaces,
          hostWorkspaces,
          requirements: state.requirements.filter(match),
          tasks: state.tasks.filter(match),
          stack: state.stackOrder,
          later: state.laterOrder ?? [],
          decisions: state.decisions.filter(match).filter(d => verbose || d.status === 'pending'),
          commands: compactCommands,
          runs: compactRuns,
          evidence: compactEvidence,
        },
      };
    }),

    define('neige_inspect_run', '只读查看一次 Run 的指令、回复、证据、三层模型事实、投递状态与 Subagent 列表。', {
      runId: idProperty('要检查的执行记录 ID'),
    }, ['runId'], async args => {
      // 1. 精确按 runId 收集关联事实，避免把历史 Run 的证据混入本轮。
      const state = store.getState();
      const run = state.runs.find(item => item.id === args.runId);
      if (!run) return { ok: false, error: '执行记录不存在' };
      return {
        ok: true,
        data: {
          run,
          task: state.tasks.find(item => item.id === run.taskId) ?? null,
          commands: state.commands.filter(item => item.runId === run.id),
          evidence: state.evidence.filter(item => item.runId === run.id),
          decisions: state.decisions.filter(item => item.runId === run.id),
          modelFacts: { requested: run.requested ?? run.requestedModel ?? null, bound: run.boundModel ?? null, observed: run.observedModel ?? run.observed ?? null },
          subagents: run.subagents ?? [],
        },
      };
    }),

    define('neige_manage_project', '创建或更新项目；支持直接传 workspacePaths 自动登记并绑定目录（不包含删除能力）。', {
      operation: { type: 'string', enum: ['create', 'update'] },
      projectId: idProperty('更新时必填的项目 ID'),
      name: { type: 'string', description: '项目名称' },
      short: { type: 'string', description: '项目短称谓' },
      tags: { type: 'array', items: { type: 'string' }, description: '项目标签列表（如 ["电商", "前端"]），用于多项目分组筛选与搜索' },
      policy: { type: 'string', description: '项目执行习惯文本，不会被解析成模型授权' },
      workspaceIds: { type: 'array', items: { type: 'string' }, description: '绑定工作区 ID 列表' },
      workspacePaths: { type: 'array', items: { type: 'string' }, description: '直接传入本地目录路径数组，自动登记为工作区并绑定到本项目' },
      status: { type: 'string', enum: ['active', 'on_hold'] },
    }, ['operation'], async args => {
      // 1. 若传了 workspacePaths，先逐个登记进账本 workspaces 并合并进 workspaceIds。
      const { operation, workspacePaths, ...rest } = args;
      if (Array.isArray(workspacePaths) && workspacePaths.length > 0) {
        const mergedIds = new Set(Array.isArray(rest.workspaceIds) ? rest.workspaceIds : []);
        for (const rawDir of workspacePaths) {
          const basePath = String(rawDir || '').trim();
          if (!basePath) continue;
          const existing = store.getState().workspaces.find(w => w.basePath?.toLowerCase() === basePath.toLowerCase());
          if (existing) {
            mergedIds.add(existing.id);
          } else {
            const wsRes = await mutate('workspace.upsert', { name: path.basename(basePath) || basePath, basePath });
            if (wsRes?.data?.id) mergedIds.add(wsRes.data.id);
          }
        }
        rest.workspaceIds = [...mergedIds];
      }
      // 2. 仅映射 create/update，删除必须走有确认名的独立用户界面动作。
      const result = await mutate(operation === 'create' ? 'project.create' : 'project.update', rest);
      return { ...result };
    }),

    define('neige_manage_requirement', '创建、更新需求及验收切片，确认拆分生成待派任务；verify=用户明确同意后的需求级整单验收/退回。', {
      operation: { type: 'string', enum: ['create', 'update', 'confirmShaping', 'verify'] },
      requirementId: idProperty('更新/确认拆分/整单验收时必填的需求 ID'),
      projectId: idProperty('创建或移动需求时的项目 ID'),
      title: { type: 'string', description: '需求标题' },
      tags: { type: 'array', items: { type: 'string' }, description: '可选需求补标（自动继承所属项目标签）' },
      outcome: { type: 'string', description: '业务结果描述' },
      dueDate: { type: 'string', description: 'YYYY-MM-DD 截止日期，可空' },
      slices: { type: 'array', items: { type: 'object' }, description: '验收切片：title/criterion/critical' },
      sliceTitles: { type: 'object', description: '确认拆分时按 sliceId 覆盖任务标题' },
      pass: { type: 'boolean', description: 'verify 时必填：true 整单验收通过（要求全部 critical 切片已 passed），false 退回重修' },
      reason: { type: 'string', description: 'verify 退回（pass=false）时必填的退回原因；通过时可选备注' },
    }, ['operation'], async args => {
      // 1. 需求草案、确认拆分与整单验收分开执行；确认不等于批准派发，verify 仅在用户明确同意后调用。
      const { operation, ...rest } = args;
      const action = { create: 'requirement.create', update: 'requirement.update', confirmShaping: 'requirement.confirmShaping', verify: 'requirement.verify' }[operation];
      const result = await mutate(action, rest);
      return { ...result };
    }),

    define('neige_manage_task', '创建/更新任务、设置截止与回访，或把任务放到栈顶/栈底/稍后再看。', {
      operation: { type: 'string', enum: ['create', 'update', 'pushTop', 'moveBottom', 'moveToLater', 'restoreFromLater'] },
      taskId: idProperty('更新或调整栈顺序时必填的任务 ID'),
      projectId: idProperty('创建任务所属项目 ID'),
      title: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' }, description: '可选任务补标（自动继承所属项目/需求标签）' },
      desc: { type: 'string', description: '任务执行说明' },
      dueDate: { type: 'string', description: 'YYYY-MM-DD 截止日期' },
      followUpAt: { type: 'string', description: '带时区的绝对回访时刻' },
      resumeAt: { type: 'string', description: '稍后再看的恢复时刻' },
      worktreeBranch: { type: 'string' },
      acceptance: { type: 'array', items: { type: 'string' }, description: '可判定验收标准' },
      handoff: { type: 'string', description: '可选：完工后的下游交接或协同说明（如「交给前端 Worker 对接」），设置后该 Worker 完工立即触发首辅接力' },
      requirementId: idProperty('可选所属需求 ID'),
      sliceId: idProperty('可选验收切片 ID'),
      workspaceId: idProperty('可选执行工作区 ID'),
      modelOverride: modelProperty,
      status: { type: 'string', description: '仅用于明确维护任务状态；不能代替验收动作' },
    }, ['operation'], async args => {
      // 1. 将秘书操作映射到统一 reducer，栈操作不额外修改业务内容。
      const { operation, ...rest } = args;
      const action = {
        create: 'task.create',
        update: 'task.update',
        pushTop: 'stack.pushTop',
        moveBottom: 'stack.moveBottom',
        moveToLater: 'stack.moveToLater',
        restoreFromLater: 'stack.restoreFromLater',
      }[operation];
      let actionArgs = rest;
      if (['pushTop', 'moveBottom', 'restoreFromLater'].includes(operation)) {
        actionArgs = { kind: 'task', id: rest.taskId };
      } else if (operation === 'moveToLater') {
        actionArgs = { keys: [`task:${rest.taskId}`] };
      }
      const result = await mutate(action, actionArgs);
      return { ...result };
    }),

    define('neige_dispatch_task', '派发独立后台 Session Worker 执行具体工作（扫仓盘点/调研/代码/测试/文档等）。支持传已有 taskId，或直接传 title + desc + cwd 一步直派；不强制依附项目，绝不会自动新建项目，派发后立即返回。内置同链合并守卫：同一目录（同一业务对象）已有运行中任务时自动 steer 合并到原会话续跑，已有待验收任务时拦截并提示先验收或合并，避免每轮新建任务堆积待验收栈。', {
      taskId: idProperty('已有待派发任务 ID；若省略则按 title/desc/cwd 一步建单并派发'),
      projectId: idProperty('可选所属项目 ID；未正式立项或临时盘点/调研请留空（直属独立任务），切勿乱建项目'),
      projectName: { type: 'string', description: '可选：仅匹配已有项目名/简称进行归属，不存在时不会自动新建项目，自动按直属任务派发' },
      tags: { type: 'array', items: { type: 'string' }, description: '可选任务标签（优先复用 allTags 已有标签）' },
      title: { type: 'string', description: '一步直派时的任务短标题' },
      desc: { type: 'string', description: '一步直派时交给 Worker 的完整任务目标、范围与约束说明' },
      cwd: { type: 'string', description: 'Worker 执行的目标绝对目录路径（如 /path/to/repo）' },
      acceptance: { type: 'array', items: { type: 'string' }, description: '一步直派时的可判定验收标准列表' },
      handoff: { type: 'string', description: '可选：完工后需立刻唤醒首辅接力给下游/协作 Worker 的说明（如前后端联调、串联下一棒）' },
      forceSerial: { type: 'boolean', description: '同 cwd 冲突时是否明确选择串行等待' },
      ignoreMergeGuard: { type: 'boolean', description: '可选：确属不同业务对象需绕过同链合并守卫另立新任务时为 true（缺省 false，同 cwd 有运行中/待验收任务时按守卫合并或拦截）' },
      modelRule: { type: 'string', description: '可选：生效策略中的自定义场景规则名或规则 ID（例如“前端实现”“架构重构”），将自动按该规则的优先模型链派发' },
      modelTier: { type: 'string', enum: ['light', 'coding', 'reasoning', 'vision'], description: '可选兼容档位键（light/coding/reasoning/vision）；若策略内有自定义规则优先用 modelRule' },
      modelOverride: modelProperty,
    }, [], async args => {
      // 1. 若未传 taskId，走一步建单并派发；只匹配已有项目，绝不自动替用户新建未规整项目。
      let targetTaskId = args.taskId;
      // 1.0 验收短语守卫：「验收吧/通过/打回/继续干」这类原任务动作绝不误派成新 Worker；
      //     命中明确待验收对象时直接执行 task.verify，无上下文时交回秘书对话，长指令与显式参数不受影响。
      if (!targetTaskId) {
        const verifyRoute = resolveTaskCreateVerifyRoute(store.getState(), args);
        if (verifyRoute.action === 'verify') {
          const verifyRes = await mutate('task.verify', {
            taskId: verifyRoute.taskId,
            pass: verifyRoute.pass,
            reason: verifyRoute.reason,
          });
          const verifyDelivery = await runSideEffect(verifyRes);
          return {
            ...verifyRes,
            ok: true,
            routed: 'task.verify',
            taskId: verifyRoute.taskId,
            pass: verifyRoute.pass,
            delivery: verifyDelivery,
            nextStep: verifyRoute.pass
              ? '这是用户验收短语的直接路由，任务已按原验收对象落账。请用 2～3 句话向用户确认验收结果，切勿重复派发。'
              : '这是用户打回短语的直接路由，原任务已开启续改。请用 2～3 句话向用户确认打回原因与新执行，切勿另建 Worker。',
          };
        }
        if (verifyRoute.action === 'secretary') {
          return {
            ok: false,
            routed: 'secretary',
            error: verifyRoute.reply,
            nextStep: '没有明确待验收对象：请按普通秘书对话向用户确认验收/打回哪一项，严禁自动建单。',
          };
        }
      }
      // 1.1 同链迭代合并守卫（仅一步直派生效）：同一对象（同 cwd）的后续修改必须复用原任务原会话，
      //     运行中 → 自动 steer 续跑合并；待验收未清 → 守卫拦截并提示先验收或合并（ignoreMergeGuard:true 可显式绕过）。
      if (!targetTaskId && args.ignoreMergeGuard !== true) {
        const mergeHit = findMergeCandidateForDispatch(store.getState(), args.cwd, null);
        if (mergeHit && mergeHit.mode === 'running') {
          const steerText = String(args.desc || args.title || '').trim();
          const steerRes = await mutate('run.steer', { runId: mergeHit.run.id, text: steerText });
          const steerDelivery = await runSideEffect(steerRes);
          // 1.0.1 steer 送达失败时如实返回失败回执，不谎报已合并（与派发失败同等的接手纪律）。
          if (steerDelivery && steerDelivery.ok === false) {
            return {
              ...steerRes,
              ok: false,
              merged: false,
              taskId: mergeHit.task.id,
              runId: mergeHit.run.id,
              error: steerDelivery.error || '合并 steer 送达失败',
              delivery: steerDelivery,
              nextStep: '⚠️ 合并 steer 未送达：请按派发失败接手纪律自查报错（瞬时异常直接重试本工具，模型/额度问题换可用模型续跑），切勿新建任务绕过守卫。',
            };
          }
          return {
            ...steerRes,
            ok: true,
            merged: true,
            taskId: mergeHit.task.id,
            runId: mergeHit.run.id,
            delivery: steerDelivery,
            nextStep: `同链合并守卫生效：目录 ${args.cwd} 已有运行中任务「${mergeHit.task.title}」（${mergeHit.task.id}）。本轮改动要求已自动 steer 到原任务原会话续跑（复用原会话命中前缀缓存省 token，未新建任务）。请用 2～3 句话告知用户「已合并到 ${mergeHit.task.id} 原会话续跑」，切勿再重复派发新任务。`,
          };
        }
        if (mergeHit) {
          return {
            ok: false,
            mergeGuard: true,
            taskId: mergeHit.task.id,
            runId: mergeHit.run.id,
            error: `同链合并守卫：目录 ${args.cwd} 已有「待验收」任务「${mergeHit.task.title}」（${mergeHit.task.id}），本轮执行已完成但尚未验收。请先调 neige_verify_task 验收（或打回原任务合并续改），勿新建任务堆积待验收栈、漂移验收对象；复用原会话可命中前缀缓存省 token。若确属不同业务对象需另立新任务，传 ignoreMergeGuard:true 绕过本守卫。`,
            nextStep: '⚠️ 待验收未清守卫：先验收或合并原任务，再派发本轮新改动。',
          };
        }
      }
      if (!targetTaskId) {
        if (!String(args.title || '').trim()) {
          return { ok: false, error: '请提供已有 taskId，或提供 title（及可选 desc/cwd）一步直派' };
        }
        let projectId = args.projectId || null;
        if (!projectId && args.projectName) {
          const wantedName = String(args.projectName).trim();
          const foundProj = store.getState().projects.find(p => p.name === wantedName || p.short === wantedName);
          if (foundProj) projectId = foundProj.id;
        }
        // 若归属于已有项目且传入了 cwd，尽量复用对应工作区；直属任务直接带 cwd，不污染全局 workspaces。
        let workspaceId = null;
        if (projectId && args.cwd && String(args.cwd).trim()) {
          const basePath = String(args.cwd).trim();
          const existingWs = store.getState().workspaces.find(w => w.basePath?.toLowerCase() === basePath.toLowerCase());
          if (existingWs) workspaceId = existingWs.id;
        }
        const createdTask = await mutate('task.create', {
          projectId,
          workspaceId,
          cwd: args.cwd ? String(args.cwd).trim() : null,
          title: args.title,
          tags: args.tags,
          desc: args.desc || args.title,
          handoff: args.handoff || '',
          acceptance: Array.isArray(args.acceptance) && args.acceptance.length > 0 ? args.acceptance : ['提交可核验结果'],
          modelOverride: args.modelOverride,
        });
        targetTaskId = createdTask.data.id;
      }
      // 2. 按任务及最新 Run 状态自动分流：error/interrupted 走 task.restartError 开启新轮并支持换模型，todo 走 task.dispatch。
      const dispatchOnce = async (isRetry = false) => {
        const snap = store.getState();
        const targetTask = snap.tasks.find(t => t.id === targetTaskId);
        const latestRun = [...snap.runs].filter(r => r.taskId === targetTaskId).sort((a, b) => (b.attempt || 1) - (a.attempt || 1))[0];
        const isRestart = isRetry
          || (targetTask && ['error', 'interrupted'].includes(targetTask.status))
          || (latestRun && ['error', 'interrupted'].includes(latestRun.status));
        const res = isRestart
          ? await mutate('task.restartError', {
            taskId: targetTaskId,
            note: args.desc || '',
            forceSerial: args.forceSerial,
            modelOverride: args.modelOverride,
            modelTier: args.modelTier,
            modelRule: args.modelRule,
          })
          : await mutate('task.dispatch', {
            taskId: targetTaskId,
            forceSerial: args.forceSerial,
            modelOverride: args.modelOverride,
            modelTier: args.modelTier,
            modelRule: args.modelRule,
          });
        const deliv = await runSideEffect(res);
        return { result: res, delivery: deliv };
      };

      let { result, delivery } = await dispatchOnce(false);
      // 2.1 若因瞬时上下文切换/锁竞争导致派发未送达，自动短暂退避自愈重派一次，不甩给用户手动重派。
      if (delivery && delivery.ok === false && /inactive context|writer-held|EAGAIN|timeout/i.test(String(delivery.error || ''))) {
        await new Promise(resolve => setTimeout(resolve, 350));
        ({ result, delivery } = await dispatchOnce(true));
      }
      if (delivery && delivery.ok === false) {
        return {
          ...result,
          ok: false,
          error: delivery.error || 'Worker 派发失败',
          taskId: targetTaskId,
          delivery,
          nextStep: '⚠️ 后台 Worker 未成功启动！严禁就此收手或甩给用户去点「重派」按钮。请立即自查报错：若是模型/额度问题立刻查 neige_query_ledger(includeModels=true) 换可用模型重派；若是瞬时异常立刻再调 neige_dispatch_task 重派；只有在连续换路仍失败或需业务拍板时才如实请示用户。',
        };
      }
      return {
        ...result,
        taskId: targetTaskId,
        delivery,
        nextStep: '独立 Worker 已在后台启动并进入编队看板。请用 2～3 句话告知用户已派发的任务与目标目录，并立即结束本回合，切勿等待或亲自重复执行。',
      };
    }),

    define('neige_steer_run', '向运行中或暂停的 Worker 追加指示/答复；若任务正处于待拍板状态，会自动结算待决卡点并恢复继续执行。', {
      runId: idProperty('目标执行记录 ID'),
      text: { type: 'string', description: '要发送给 Worker 的明确答复、补充要求或新指令' },
    }, ['runId', 'text'], async args => {
      // 1. 若该任务有待决 Decision，先走 task.decide 结算并把用户答复/指令发给 Worker，彻底避免“聊完了还卡在待裁断”。
      const state = store.getState();
      const run = state.runs.find(r => r.id === args.runId);
      const task = run ? state.tasks.find(t => t.id === run.taskId) : null;
      const pendingDec = task ? state.decisions.find(d => d.taskId === task.id && d.status === 'pending') : null;
      if (task && pendingDec) {
        const decRes = await mutate('task.decide', { taskId: task.id, choice: 'custom', instruction: args.text });
        const delivery = await runSideEffect(decRes);
        return { ...decRes, delivery };
      }
      // 2. 否则按常规运行中追补逻辑执行。
      const result = await mutate('run.steer', args);
      const delivery = await runSideEffect(result);
      return { ...result, delivery };
    }),

    define('neige_resolve_decision', '按用户在御书房对话中的决定（含 DSH 原生 ask_user_question 的回答）推进待决卡点，自动把决定下发给对应 Worker 或记入账本，并移出待批队列。', {
      taskId: idProperty('待决任务 ID'),
      choice: { type: 'string', description: '用户选择（如 A/B/custom）' },
      instruction: { type: 'string', description: '用户的明确要求、补充信息（如 session_id、范围边界等）' },
    }, ['taskId'], async args => {
      // 1. 经统一状态机结算待决 Decision，并自动触发 Worker 回复或原生问询回填。
      const result = await mutate('task.decide', {
        taskId: args.taskId,
        choice: args.choice || 'custom',
        instruction: args.instruction || '',
      });
      const delivery = await runSideEffect(result);
      return { ...result, delivery };
    }),

    define('neige_verify_task', '在用户明确同意验收通过或要求打回重做时执行任务验收（需要本轮证据齐全才可通过；打回时自动重派 Worker）。', {
      taskId: idProperty('要验收的任务 ID'),
      pass: { type: 'boolean', description: 'true 为验收通过，false 为打回重做' },
      reason: { type: 'string', description: '打回重做时的修改意见（pass=false 时必填）' },
    }, ['taskId', 'pass'], async args => {
      const result = await mutate('task.verify', args);
      const delivery = await runSideEffect(result);
      return { ...result, delivery };
    }),

    define('neige_switch_run_model', '对已有 Worker 会话原地切换模型并可选续跑（完整保留已读上下文，绝不修改全局默认模型）。支持按 runId/taskId 单条切换，或传 scope="interrupted" / "all_active" 批量给因欠费/报错中断的 Worker 统一换模型续跑。', {
      runId: idProperty('单条切换时的目标 Run ID（与 taskId/scope 三选一）'),
      taskId: idProperty('按任务 ID 定位其最新一轮 Run 进行原地换模'),
      scope: { type: 'string', enum: ['interrupted', 'running', 'all_active'], description: '批量切换范围：interrupted=所有报错/中断/暂停的最新轮；running=所有运行中；all_active=全部未结束活跃轮' },
      modelOverride: modelProperty,
      resume: { type: 'boolean', description: '切换后是否自动发送续跑消息让中断/暂停的 Worker 从断点继续，默认 true' },
      instruction: { type: 'string', description: '可选附加说明（随续跑消息发给 Worker）' },
    }, ['modelOverride'], async args => {
      // 1. 收集目标 Run 列表（支持单条精确指定或按 scope 批量筛选每个任务的最新一轮）。
      const state = store.getState();
      const targetRunIds = [];
      if (args.runId) {
        targetRunIds.push(args.runId);
      } else if (args.taskId) {
        const latest = [...state.runs].filter(r => r.taskId === args.taskId).sort((a, b) => (b.attempt || 1) - (a.attempt || 1))[0];
        if (!latest) return { ok: false, error: `任务 ${args.taskId} 尚无执行记录` };
        targetRunIds.push(latest.id);
      } else if (args.scope) {
        const latestByTask = new Map();
        for (const r of state.runs) {
          if (r.archived) continue;
          const prev = latestByTask.get(r.taskId);
          if (!prev || (r.attempt || 1) > (prev.attempt || 1)) latestByTask.set(r.taskId, r);
        }
        for (const r of latestByTask.values()) {
          if (args.scope === 'interrupted' && ['error', 'interrupted', 'paused'].includes(r.status)) targetRunIds.push(r.id);
          else if (args.scope === 'running' && r.status === 'running') targetRunIds.push(r.id);
          else if (args.scope === 'all_active' && ['running', 'error', 'interrupted', 'paused'].includes(r.status)) targetRunIds.push(r.id);
        }
      } else {
        return { ok: false, error: '请提供 runId、taskId 或 scope（interrupted/running/all_active）' };
      }
      if (!targetRunIds.length) {
        return { ok: true, switched: 0, results: [], summary: '当前没有匹配该范围的 Worker 执行记录' };
      }
      // 2. 逐条原地切换模型并收集结果（单条失败不阻断同批其余 Worker）。
      const results = [];
      for (const id of targetRunIds) {
        try {
          const res = await workerManager.switchRunModel({
            runId: id,
            modelOverride: args.modelOverride,
            resume: args.resume !== false,
            instruction: args.instruction || '',
          });
          results.push(res);
        } catch (err) {
          results.push({ ok: false, runId: id, error: String(err?.message ?? err) });
        }
      }
      const okCount = results.filter(r => r.ok).length;
      return {
        ok: okCount > 0,
        switched: okCount,
        failed: results.length - okCount,
        results,
        summary: `已原地切换 ${okCount}/${results.length} 个 Worker 到 ${args.modelOverride.provider}/${args.modelOverride.model}`,
      };
    }),

    define('neige_abort_run', '中止正在运行/暂停的 Worker，或作废并可选归档已中断（interrupted）/异常（error）的历史执行记录。', {
      runId: idProperty('要中止或作废的运行记录 ID'),
      archive: { type: 'boolean', description: '可选：设为 true 时同时将该执行标为已归档' },
    }, ['runId'], async args => {
      // 1. 账本先记录中止/作废，仅运行中或暂停态才发起真实 cancel。
      const result = await mutate('run.abort', args);
      const delivery = result.sideEffect ? await runSideEffect(result) : { ok: true, skipped: true };
      return { ...result, delivery };
    }),

    define('neige_cleanup_preview', '只读扫描三档可清理项与受保护跳过项，不修改账本（一档含已结任务与历史 interrupted/error 归档；二档含静置待办与彻底移除历史异常/已归档执行留痕）。', {
      scope: { type: 'string', enum: ['all', 'project', 'fleet', 'stack', 'time'], description: '清理范围，缺省 all' },
      projectId: idProperty('项目范围时的项目 ID'),
    }, [], async args => {
      // 1. 与界面共用 Host cleanup 引擎，保证预览清单一致。
      return { ok: true, data: computeCleanupPreview(store.getState(), args) };
    }),

    define('neige_cleanup_apply', '执行三档清理；一档安全归档（含已结项与旧轮 interrupted/error 历史执行）默认可执行；二档（取消静置待派发 + 彻底清除历史异常/已归档执行留痕）与三档必须 confirmedByUser=true。', {
      scope: { type: 'string', enum: ['all', 'project', 'fleet', 'stack', 'time'] },
      projectId: idProperty('项目范围时的项目 ID'),
      tier1: { type: 'boolean', description: '一档安全归档（含已结项任务与历史 interrupted/error 执行），缺省 true' },
      tier2: { type: 'boolean', description: '二档清理静置待派发并彻底清除历史异常/已归档执行留痕（及其旧命令日志），需用户确认' },
      tier3: { type: 'boolean', description: '三档清理已合并旧 Worktree，需用户确认' },
      confirmedByUser: { type: 'boolean', description: '用户已在当前对话明确确认二/三档时为 true' },
    }, [], async args => {
      // 1. 任一高风险档位未确认时只返回预览，不调用写链。
      if ((args.tier2 === true || args.tier3 === true) && args.confirmedByUser !== true) {
        return {
          ok: false,
          requiresConfirmation: true,
          error: '二档/三档清理需要用户明确确认；本次未执行任何清理',
          data: computeCleanupPreview(store.getState(), args),
        };
      }
      // 2. 不把 confirmedByUser 写入 reducer；只传清理范围与显式档位。
      const { confirmedByUser, ...cleanupArgs } = args;
      const result = await mutate('cleanup.apply', { tier1: args.tier1 ?? true, ...cleanupArgs });
      return { ...result };
    }),

    define('neige_check_notifications', '查看后台 Worker 团队汇报信箱：聚合所有未确认的后台动态（已完成、待拍板卡点及选项、熔断止损、执行异常/中断、跨 Worker 协同）以及账本中当前待处理项；传 ackAll=true 或 ackIds 可标记已阅消警。', {
      ackAll: { type: 'boolean', description: '可选：true 时把当前内存信箱里的全部汇报标记为已阅' },
      ackIds: { type: 'array', items: { type: 'string' }, description: '可选：按事件 id 数组精确确认已阅' },
    }, [], async args => {
      // 1. 先按需处理已阅确认，再读取最新信箱快照。
      let acked = 0;
      if (args?.ackAll === true) acked = notifier?.ackEvents?.(true) ?? 0;
      else if (Array.isArray(args?.ackIds) && args.ackIds.length > 0) acked = notifier?.ackEvents?.(args.ackIds) ?? 0;
      const inbox = notifier?.peekPending?.() ?? [];

      // 2. 同时从持久账本聚合当前仍待首辅/用户处理的真实状态（即使插件刚重载、内存信箱为空也不遗漏）。
      const state = store.getState();
      const taskMap = new Map(state.tasks.map(t => [t.id, t]));
      const latestRunByTask = new Map();
      for (const r of state.runs || []) {
        if (r.archived) continue;
        const prev = latestRunByTask.get(r.taskId);
        if (!prev || (r.attempt || 1) > (prev.attempt || 1)) latestRunByTask.set(r.taskId, r);
      }
      const pendingDecisions = (state.decisions || [])
        .filter(d => d.status === 'pending')
        .map(d => {
          const t = taskMap.get(d.taskId);
          return {
            decisionId: d.id,
            taskId: d.taskId,
            runId: d.runId || null,
            title: t?.title || d.taskId,
            blocker: d.blocker,
            options: d.options || [],
            suggestKey: d.suggestKey || null,
            suggestReason: d.suggestReason || null,
            isNativeQuestion: Boolean(d.nativeQuestionCallId),
          };
        });
      const reviewReady = [];
      const activeErrors = [];
      for (const t of state.tasks || []) {
        if (t.archived || ['done', 'cancelled'].includes(t.status)) continue;
        const run = latestRunByTask.get(t.id);
        if (t.status === 'review' || run?.status === 'completed') {
          reviewReady.push({
            taskId: t.id,
            runId: run?.id || null,
            title: t.title,
            replyExcerpt: String(run?.reply || run?.stepNote || '').slice(0, 320),
          });
        } else if (['error', 'interrupted'].includes(t.status) || ['error', 'interrupted'].includes(run?.status)) {
          activeErrors.push({
            taskId: t.id,
            runId: run?.id || null,
            title: t.title,
            status: run?.status || t.status,
            errorDetail: String(run?.errorDetail || run?.stepNote || '').slice(0, 240),
          });
        }
      }

      // 3. 按优先级排序信箱事件并生成简洁处理建议。
      const priority = { decision: 0, circuit_break: 1, recovery: 2, takeover: 2, handoff: 3, coordination: 3, error: 4, completed: 5 };
      const sorted = [...inbox].sort((a, b) => (priority[a.kind] ?? 6) - (priority[b.kind] ?? 6));
      const hasDecision = sorted.some(e => e.kind === 'decision') || pendingDecisions.length > 0;
      const hasCircuitBreak = sorted.some(e => e.kind === 'circuit_break');
      const hasRecovery = sorted.some(e => e.kind === 'recovery' || e.kind === 'takeover') || activeErrors.length > 0;
      let hint = '当前无待处理后台汇报。';
      if (hasDecision) hint = '存在待拍板事项：请把完整选项通过原生 ask_user_question 转呈用户，回答后调 neige_resolve_decision 落给 Worker。';
      else if (hasCircuitBreak) hint = '存在熔断止损任务：请先调 neige_inspect_run 排查根因并收窄范围，切勿原样重派。';
      else if (hasRecovery) hint = '存在执行故障/中断任务：优先由你直接调 neige_switch_run_model 原地换可用模型续跑，或重派，勿甩给用户点重派按钮。';
      else if (sorted.length > 0 || reviewReady.length > 0) hint = '存在已完成/待审阅汇报：可调 neige_inspect_run 核对细节后向用户简洁呈报。';

      return {
        ok: true,
        acked,
        events: sorted,
        pendingDecisions,
        reviewReady,
        activeErrors,
        hint,
      };
    }),

    define('neige_ping_user', '轻量非阻塞呼叫用户（无需弹结构化卡片）：在像素殿里让秘书跳一跳/跑上前挥手冒泡提示「有要事商量」，同时在顶栏/侧栏亮起醒目提醒。当你在对话里反问用户、请用户定下一步或有要事需要对方回头看对话时顺手调用；用户一回复即自动消警。', {
      message: { type: 'string', description: '气泡与提醒条显示的简短一句话（建议 8～28 字，如「开物求索这 5 条先开哪项？」或「有要事商量，请定下一步」）' },
      gesture: { type: 'string', enum: ['wave', 'jump', 'urgent'], description: '像素殿动作：wave 跑到老板桌前挥手招呼（默认）、jump 原地跳一跳吸引注意、urgent 急事连跳带光环' },
    }, ['message'], async args => {
      if (!notifier || typeof notifier.pingUser !== 'function') {
        return { ok: false, error: '提醒通道未就绪' };
      }
      const att = notifier.pingUser({ message: args.message, gesture: args.gesture || 'wave' });
      return { ok: true, attention: att, summary: `已提醒用户：${att.message}` };
    }),
  ];
}
