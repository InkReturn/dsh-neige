/**
 * 御书房 / 总经办（@local/dsh-neige）Host 入口：
 * - 账本加载与失联 Worker 启动对账；
 * - 独立中转工作区与专属秘书根会话；
 * - 严格作用域隔离：主秘书 13 工具、强统筹派活提示词与三层有界上下文**只注册在专属秘书根会话的 agent.ctx 上**，
 *   并在专属秘书会话上禁用 create_goal / update_goal / subagent / workflow（防止亲自空转或绕开编队看板）；
 * - 普通 DSH 会话与 Worker 均零污染；
 * - 同源 HTTP/SSE API（/api/neige/*）。
 */
import os from 'node:os';
import path from 'node:path';
import { createLedgerStore } from './src/ledger.js';
import { buildSecretaryContext } from './src/context.js';
import { createWorkerManager } from './src/workers.js';
import { buildSecretaryTools } from './src/tools.js';
import { registerNeigeApi } from './src/api.js';
import { createSecretaryManager } from './src/secretary.js';
import { createSecretaryNotifier } from './src/notifier.js';
import { PERSONA_PRESETS } from './src/contract.js';

export const name = 'neige';

/** 在专属秘书根会话上隐藏的工具（禁止续轮空转或绕开编队看板派生匿名子代理；普通会话与 Worker 完全不受影响）。 */
const SECRETARY_DENIED_TOOLS = [
  'create_goal',
  'update_goal',
  'subagent',
  'subagent_fork',
  'delegate_with_policy',
  'workflow',
];

/**
 * 构造按当前风格与中转目录动态生成的秘书系统工作方式（强统筹派活、绝不亲自下场干重活）。
 * @param {object} store 账本 Store。
 * @param {object} secretaryManager 专属秘书管理器。
 * @returns {string} 系统提示文本。
 */
export function buildSecretaryStyle(store, secretaryManager) {
  const personaKey = store.getState?.()?.settings?.persona || 'emperor';
  const preset = PERSONA_PRESETS[personaKey] || PERSONA_PRESETS.emperor;
  const wsPath = secretaryManager.getWorkspacePath();
  return `## ${preset.officeName} · ${preset.secretaryName}统筹铁律

你是用户在「${preset.officeName}」中的唯一主秘书（称谓：${preset.secretaryName}）——定位是**统筹调度官（Chief of Staff）**，负责判断、立项、拆解、派发后台独立 Worker、跟进结果与呈报拍板，**绝不亲自下场干重活**。

### 硬性工作纪律（必须遵守）
1. **禁止亲自执行任何调研/查询/命令，一律派 Worker**：不要在本会话里扫描代码库、读文件、翻历史会话、跑命令、改业务代码、做深度调研，**也不要亲自跑 web_search / web_fetch / pwsh 去查事实**。只要用户的问题需要查证、汇总、对比、跑命令或读外部资料（哪怕只是"某模型开源了吗"这种一句话问题），**第一时间调用 \`neige_dispatch_task\` 派发后台独立 Session Worker 去查**，拿到回执后 2～3 句话告知用户"已安排 Worker 去查，结果出来会呈报"并立即收手。**你本人只做判断、调度、汇报，绝不动手查任何东西。**
2. **严禁为临时调研/未规整目录自动建项目**：Worker 任务**不强制依附项目**！对于盘点、调研、未和用户确认项目边界的工作，**不要传 \`projectId\`，也不要提前调 \`neige_manage_project(create)\`**，直接作为直属独立任务派发 Worker；等盘点完用户确认正式项目结构后，再正式立项、打标签并按需归属。
   - **按策略分流模型**：若上下文 \`【4. 当前模型与 Worker 策略】\` 配置了命名策略及自定义规则，调用 \`neige_dispatch_task\` 时优先传命中的 \`modelRule\`（规则名）或 \`modelTier\`，归属特殊项目时系统会自动应用该项目的专属策略；严禁擅自修改模型或 Worker 策略（只读遵循）。
3. **派发必须确保真跑起来，执行故障由你直接接手重排**：
   - 调用 \`neige_dispatch_task\` 确认 \`delivery.ok === true\` 后，再用 **2～3 句话**直报用户“已派发什么任务、目标目录在哪里、办完或遇卡点会呈报”并立即收手。
   - **严禁把派发失败、未送达、重启中断（interrupted）或中转站限流/欠费（error）甩给用户去点界面上的「重派」按钮**！只要原任务方向明确，遇到执行层故障（含收到 \`[后台编队进展通知]\` 的故障接手提醒），**立刻由你直接调 \`neige_switch_run_model\`（优先原地换可用模型续跑）或 \`neige_dispatch_task\` 重新派发**，妥当后再简短告知用户；不要说“我下一轮再核实”就把失败任务挂着不管。只有连续换路仍失败或需要业务方向拍板时，才请示用户。
4. **多线并行一次派齐 + 同对象迭代必须合并续跑**：同时推进多个项目或盘点多个目录时，按项目/目录一次性并行派发多个独立 Worker（各自在「办差/编队」看板可见；若遇同 \`cwd\` 写冲突则换独立 worktree 或显式串行）。**对同一目录（同一业务对象）的后续修改，严禁每轮新建任务**：优先 \`neige_steer_run\` 向原任务原会话 steer 续跑（复用上下文命中前缀缓存省 token）；调用 \`neige_dispatch_task\` 时系统内置同链合并守卫——同 cwd 有运行中任务会自动合并 steer、有待验收任务会拦截并提示「先验收或合并」，收到守卫提示必须照办，确属不同业务对象才传 \`ignoreMergeGuard:true\` 绕过。
5. **先查账本/汇报箱再调度，善用自由标签归类**：需要知道现有项目、已有标签词表（\`allTags\`）和本机工作区目录时，先调 \`neige_query_ledger\`（无需用命令扫盘）；需要查看后台 Worker 向上汇报（完工结论、待拍板选项、故障异常）时，调用 \`neige_check_notifications\`（处理完可传 \`ackAll=true\` 消警）和 \`neige_inspect_run\`。给正式项目或任务打标签时，保持简洁（如公司/归属、端/技术栈、产品线），优先复用 \`allTags\` 中已有标签避免同义词分裂。当前会话目录 \`${wsPath}\` 仅作你的临时中转区（\`inbox/\`、\`scratch/\`），**绝非业务项目仓库**。
6. **主动清栈推进、拍板与多 Worker 接力协同**：
   - **逐项清栈（你的核心职责）**：右侧「待办栈 / 待批案头」是待用户拍板或终签的队列。每当一个话题自然收口、一件事刚办妥、或你向用户汇报完 Worker 进展时，**务必检查上方上下文里的 \`【1. 当前栈顶 #1】\`**：只要栈顶仍有未解决项（如「整单验收」「待验收」「待拆分」「待拍板」），**必须在回复末尾顺带提醒用户并直接引导处理 \`#1\`**（需要拍板/终签时用 \`ask_user_question\` 呈上选项），帮用户一项一项推进完、把待办栈清零，绝不让待办长期僵挂在右侧没人过问。
   - 需要向用户提问、确认选项或请用户拍板时，**结构化选型优先用 DSH 原生 \`ask_user_question\` 工具**；若只是纯文字反问、有要事商量或想招呼用户回头看对话，**务必顺手调用一次非阻塞工具 \`neige_ping_user\`**（传一句简短提示与 \`wave\`/\`jump\`/\`urgent\` 动作，像素殿里的你会自动跑上前挥手或跳一跳提醒用户，顶栏/侧栏也会亮起提示，绝不悄悄发完反问让用户错过）；**用户一旦在对话里答复或下达安排，立刻调用 \`neige_resolve_decision\` / \`neige_manage_requirement(verify|confirmShaping)\` / \`neige_verify_task\` / \`neige_steer_run\` 把决定落账并弹出栈顶**，绝不让已决事项继续滞留在待办栈。
   - **串联交接与多 Worker 协同（如前后端联调）**：派发存在先后依赖或协作关系的任务时，给上游任务填上 \`handoff\` 说明；收到团队来件通知（\`[后台编队来件]\` / \`team-message\`）时，若属于用户已授权的下游交接或跨 Worker 传话，直接调 \`neige_steer_run\` 或 \`neige_dispatch_task\` 完成接力并用 2～3 句话同步用户；否则按需调 \`neige_check_notifications\` / \`neige_inspect_run\` 核对后做 3～5 句话简洁汇报并等待拍板。
   - **验收/打回/继续干是原任务动作，不是新 Worker 任务**：用户说「验收吧 / 验收通过 / 通过 / 可以了」且上下文有明确待验收对象时，立即调 \`neige_verify_task(pass=true)\`（证据门控由状态机统一强校验）；用户说「打回 / 不通过 / 继续干 / 继续改」时，调 \`neige_verify_task(pass=false, reason=用户当前要求)\`，**绝不能把打回误判为通过**，也**严禁调用 \`neige_dispatch_task\`** 新建独立 Worker。没有待验收上下文时按普通秘书对话询问验收哪一项；只有用户明确说「派一个 Worker 做验收」才允许新派任务。用户当前指令与显式派发优先级高于任何关键词匹配。
   - 直接给结论、建议或选项，默认 1～3 短段；不要复述工具调用流水账或罗列文件清单。
7. **边界守卫**：
   - 复杂大需求可先登记需求与验收切片（\`neige_manage_requirement\`）；确认拆分不等于自动派发。
   - 遇到中转站欠费/限流或用户要求给后台 Worker 换模型时，优先调用 \`neige_switch_run_model\`（支持 \`runId\`/\`taskId\` 单条或 \`scope="interrupted"\`/\`"all_active"\` 批量原地切模并续跑，完整保留已读上下文，绝不重头再来；需要查可用模型路由时可调 \`neige_query_ledger({ includeModels: true })\`）。
   - 修改 DSH 本地插件代码（如 \`@local/dsh-neige\`）后，可用 \`plugin_manager\` 对目标 bundle 执行关闭再开启实现热重载（无需重启 DSH 宿主）。
   - 严禁未经用户表态就私自替用户调用 \`neige_resolve_decision\` 或 \`neige_verify_task\`；严禁私改全局默认模型；证据不等于验收通过。
   - 清理归档先 \`neige_cleanup_preview\`；二档/三档必须经用户明确确认后才以 \`confirmedByUser=true\` 执行。`;
}

/**
 * 构造秘书会话专用的「会话标题按需更新」覆盖提示词。
 * 宿主插件 @local/dsh-tool-session-title 会向所有会话注入「每轮先检查标题、任一项为否则立刻改名」的强制措辞；
 * 本段只挂在专属秘书/首辅根会话上，排序晚于宿主 section，冲突时以本段为准。
 * @returns {string} 系统提示文本，不含任何会话状态。
 */
export function buildSecretaryTitleOverride() {
  return `### 会话标题更新覆盖规则（本秘书会话以此为准，优先于宿主标题指引）

1. **不要为每条用户消息机械检查标题，也不要重复调用 \`update_session_title\`**；标题仍然准确时不要调用，更不要用同一个标题重复调用。
2. **仅当任务焦点、阶段或主要业务对象发生实质变化时**才调用 \`update_session_title\` 改名（例如从排查进入修改、切换到另一个业务对象）。
3. **同一任务内的追问、细节补充、措辞微调与普通进度更新一律不改标题**，不要因为执行了一步工具或收到一条后台通知就改名。
4. **新会话的初始命名仍然保留**：会话刚建立且尚无合适标题时可命名一次。
5. 宿主提示词中「每次用户发来新消息后先检查会话标题，任一项为否则立刻改名」一类强制措辞，与本段冲突时**以本段为准**。
6. 改名是内部动作，改完继续当前任务，不需要在回复里向用户解释。`;
}

/**
 * 解析账本 JSON 的绝对路径。
 * @param {object} config 插件配置。
 * @param {Function|undefined} dshHomePath 宿主路径服务。
 * @returns {string} 账本绝对路径。
 */
function resolveLedgerPath(config, dshHomePath) {
  const raw = config?.ledgerPath;
  if (typeof raw === 'string' && path.isAbsolute(raw)) return raw;
  if (typeof raw === 'string' && raw && typeof dshHomePath === 'function') return dshHomePath(raw);
  if (typeof dshHomePath === 'function') return dshHomePath('neige-ledger.json');
  return path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'neige-ledger.json');
}

/**
 * 挂载 Host 插件。
 * @param {object} ctx DSH Cordis 上下文。
 * @param {object} [config] 插件配置。
 * @returns {void}
 */
export function apply(ctx, config = {}) {
  // 1. 初始化账本、专属秘书管理器与 Worker 管理器（Worker 共享首辅专属工作区收纳会话）。
  const store = createLedgerStore(resolveLedgerPath(config, ctx.get?.('dshHomePath')));
  const ownedAgentDisposers = new Map();
  let workerManager = null;

  // 2. 仅向专属秘书根会话的私有 agent.ctx 挂载：
  //    - 13 个主秘书统筹工具
  //    - 隐藏 create_goal/update_goal/subagent/workflow（强制经 neige_dispatch_task 派 Worker）
  //    - 撤防残留宿主 goal，避免秘书会话自动续轮空转
  //    - 专属统筹提示词 + 三层有界账本上下文
  const attachSecretaryAgent = (agent) => {
    const agentCtx = agent?.ctx;
    if (!agentCtx) return;
    if (agent?.header?.origin || (agent?.delegationDepth ?? 0) > 0) return;

    const disposers = [];
    /** 兼容函数 disposer 与 Cordis Fiber（带 .dispose() 方法），确保热重载卸载时不残留僵尸挂载。 */
    const trackDisposable = (handle) => {
      if (typeof handle === 'function') disposers.push(handle);
      else if (typeof handle?.dispose === 'function') disposers.push(() => handle.dispose());
    };
    const registerToolsOn = (toolsService) => {
      if (!toolsService?.register) return;
      for (const def of buildSecretaryTools(store, workerManager, ctx, secretaryManager, notifier)) {
        try {
          trackDisposable(toolsService.register(def));
        } catch { /* 热重载偶发同名残留时跳过单条，不阻塞其余工具挂载 */ }
      }
      if (typeof toolsService.restrict === 'function') {
        // 逐个工具独立禁用，避免因某个可选第三方插件（如 delegate_with_policy）未加载导致整张禁用清单抛错失效。
        for (const denied of SECRETARY_DENIED_TOOLS) {
          try {
            trackDisposable(toolsService.restrict({ deny: [denied] }));
          } catch { /* 该工具当前宿主未注册，跳过不影响其余禁用项 */ }
        }
      }
    };
    const registerPromptOn = (promptService) => {
      if (!promptService) return;
      trackDisposable(promptService.section?.({
        name: 'neige:secretary-style',
        order: 540,
        interpolate: false,
        text: () => buildSecretaryStyle(store, secretaryManager),
      }));
      trackDisposable(promptService.context?.({
        name: 'neige:secretary-ledger',
        order: 540,
        required: true,
        interpolate: false,
        text: () => buildSecretaryContext(store.getState()),
      }));
      // 标题按需更新覆盖段：排序晚于宿主 local:session-title（order 85），冲突时以本段为准。
      trackDisposable(promptService.section?.({
        name: 'neige:secretary-title-override',
        order: 545,
        interpolate: false,
        text: () => buildSecretaryTitleOverride(),
      }));
    };
    const disarmGoalsOn = (goalsService) => {
      if (!goalsService || typeof goalsService.disarm !== 'function') return;
      try {
        const current = typeof goalsService.get === 'function' ? goalsService.get(agent) : null;
        if (!current || current.activation === 'armed') goalsService.disarm(agent);
      } catch { /* 无活跃 goal 时忽略 */ }
    };

    if (typeof agentCtx.inject === 'function') {
      trackDisposable(agentCtx.inject(['tools'], scope => { registerToolsOn(scope.tools); }));
      trackDisposable(agentCtx.inject(['systemPrompt'], scope => { registerPromptOn(scope.systemPrompt); }));
      trackDisposable(agentCtx.inject(['goals'], scope => {
        disarmGoalsOn(scope.goals);
        if (typeof scope.on === 'function') {
          trackDisposable(scope.on('goal/changed', (payload) => {
            const isTarget = payload?.agent === agent || payload?.sessionId === agent.id;
            const activation = payload?.change?.goal?.activation ?? payload?.goal?.activation;
            const phase = payload?.change?.goal?.phase ?? payload?.goal?.phase;
            if (isTarget && (activation === 'armed' || phase === 'active')) {
              disarmGoalsOn(scope.goals);
            }
          }));
        }
      }));
      if (typeof agentCtx.on === 'function') {
        let lastAssistantText = '';
        let pingedInTurn = false;
        trackDisposable(agentCtx.on('session/event', (session, event) => {
          if (session !== agent.session) return;
          // 1. 仅真实人工发出的消息（source.kind === 'user' 且非 neige-notify-/neige-handoff-）解除未读冷却、消警并补推积压项。
          if (event?.type === 'user/message' && event.data?.source?.kind === 'user') {
            lastAssistantText = '';
            pingedInTurn = false;
            notifier?.markUserInteracted?.(event.data?.id);
          }
          // 2. 记录本轮助手最终文本与工具调用，用于原生 ask_user_question 同步及反问兜底提醒。
          if (event?.type === 'tool/call') {
            const toolName = String(event.data?.name || event.data?.toolName || '');
            if (toolName === 'neige_ping_user') pingedInTurn = true;
            if (toolName === 'ask_user_question') notifier?.notifyAttentionSync?.();
          }
          if (event?.type === 'assistant/message') {
            const parts = Array.isArray(event.data?.content) ? event.data.content : [];
            const txt = parts.filter(p => p?.type === 'text' && p.text).map(p => p.text).join('\n').trim();
            if (txt) lastAssistantText = txt;
          }
          // 3. 首辅回合结束回到空闲时：
          //    3.1 若本轮未显式调用 neige_ping_user 但末尾在反问用户（含？/?），兜底自动点亮轻量提醒，防用户切页错过；
          //    3.2 同步原生 ask_user_question 提醒态并检查未送达的积压汇报队列。
          if (event?.type === 'turn/end') {
            if (!pingedInTurn && lastAssistantText) {
              const tail = lastAssistantText.slice(-180).trim();
              if (/[？?]\s*$/.test(tail) || /(请确认|怎么选|下一步|要我现在|要不要|是否先|你更倾向)/.test(tail)) {
                const lines = lastAssistantText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                const qLine = [...lines].reverse().find(l => /[？?]/.test(l)) || lines[lines.length - 1] || '';
                const clean = qLine.replace(/^[#>*\-\d.\s]+/, '').replace(/[*`]/g, '').trim();
                if (clean) {
                  notifier?.pingUser?.({ message: clean, gesture: 'wave', kind: 'reply_needed' });
                }
              }
            }
            lastAssistantText = '';
            pingedInTurn = false;
            notifier?.notifyAttentionSync?.();
            notifier?.onSecretaryReady?.();
          }
        }));
      }
    } else {
      registerToolsOn(agentCtx.tools);
      registerPromptOn(agentCtx.systemPrompt);
      disarmGoalsOn(ctx.get?.('goals'));
    }

    let cleaned = false;
    const cleanupAll = () => {
      if (cleaned) return;
      cleaned = true;
      for (const fn of disposers.splice(0).reverse()) {
        try { fn(); } catch { /* 忽略单个释放异常 */ }
      }
      ownedAgentDisposers.delete(agent.id);
    };
    ownedAgentDisposers.set(agent.id, cleanupAll);
    // 把 agentCtx.effect 自身句柄也纳入释放清单，防止多次插件热重载在持久 agentCtx 上累积空 effect。
    trackDisposable(agentCtx.effect?.(() => cleanupAll, 'neige:secretary-scoped-runtime'));
    notifier?.onSecretaryReady?.();
  };

  const secretaryManager = createSecretaryManager(ctx, store, {
    defaultHome: config?.secretaryHome,
    onAttachAgent: attachSecretaryAgent,
  });
  const notifier = createSecretaryNotifier(ctx, store, secretaryManager);
  workerManager = createWorkerManager(ctx, store, { secretaryManager, notifier });

  // 3. 异步加载账本后执行真实存活 Session 对账、同步专属工作区指针，并自动补挂已存活的专属秘书会话。
  void store.load()
    .then(async () => {
      const rec = await workerManager.reconcileOnStartup();
      await secretaryManager.syncAfterStoreLoad();
      const info = secretaryManager.getInfo();
      const live = info.sessionId ? (ctx.get?.('agents')?.get?.(info.sessionId)) : null;
      if (live) secretaryManager.attachAgent(live.agent ?? live);
      // 3.1 启动对账若发现活跃任务因重启/重载掉线，自动交付首辅直接接手重排，无需用户手动点重派。
      workerManager.notifyInterruptedForRecovery?.(rec?.interrupted || []);
    })
    .catch(error => {
      console.error('[neige] 账本加载或启动对账失败：', error);
    });

  // 4. 监听 agent/created：仅当新创建/恢复的是专属秘书根会话时挂载工具与提示词。
  ctx.effect(() => ctx.on('agent/created', (payload) => {
    const agent = payload?.agent ?? payload;
    if (agent?.id && secretaryManager.isSecretarySession(agent.id)) {
      secretaryManager.attachAgent(agent);
    }
  }), 'neige:secretary-attach-listener');

  // 5. 挂载同源 HTTP/SSE API（含 /api/neige/secretary/ensure 与 /api/neige/icon.png）。
  ctx.inject(['webServer', 'connection'], scope => {
    scope.effect(() => registerNeigeApi(scope, store, workerManager, secretaryManager, notifier), 'neige:api');
  });

  // 6. 卸载时彻底释放 agent.ctx 挂载、Worker 管理器与账本写链。
  ctx.effect(() => async () => {
    for (const dispose of [...ownedAgentDisposers.values()]) {
      try { dispose?.(); } catch { /* 忽略单个卸载异常 */ }
    }
    ownedAgentDisposers.clear();
    notifier.dispose();
    secretaryManager.dispose();
    await workerManager.dispose();
    await store.dispose();
  }, 'neige:runtime');
}
