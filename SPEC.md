# dsh-neige（内阁）产品与实施规范

**版本**：v0.4.1  
**更新**：2026-12-02  
**状态**：v4.1 单栈编队与原生问询三层兼容已定稿，进入正式 DSH 插件（`@local/dsh-neige`）实现与实机安装验收  
**决策依据**：[REVIEW-2026-12-02.md](./REVIEW-2026-12-02.md) · 原型 [neige-panel-prototype-v4.html](./neige-panel-prototype-v4.html)

> **v0.4.1 实施收敛（覆盖下方 v0.3.0 早期右栏三 Tab 与旧原型假设）**：
> 1. **四区原生插槽形态**：中央复用 DSH 原生主会话；输入框上方 `conversation.input.dock` 挂非遮挡「栈顶 #1 办理卡」（空栈自动隐藏）；右侧栏 `sidebar.right.pane.tab` 挂单一可拖拽「处理栈」+ 底部可见「稍后再看 (N)」折叠区（取消“凭空消失的暂缓”）；对话顶栏 `conversation.view` 新增 `内阁·编队 / 内阁·项目 / 内阁·时间` 三视图；左侧栏 `sidebar.panellist` + `main` 提供全局「内阁」总览大厅。
> 2. **高数量与全状态收口**：所有状态归口为 `异常与待处理（入处理栈） / 运行中（编队默认视图） / 挂起与待派发（项目与时间页） / 已结束（归档）`。Worker 异常/中断/投递失败/无证据完工自动流回处理栈尾，P0 提醒置顶。
> 3. **执行编队融合硬指标与局部拓扑**：列表行展示模型、Token、费用、步数、4 段彩色上下文进度条（%）与 Subagent 数；同任务多次执行折叠历史；展开态只画当前 1 个 Worker 与下挂 Subagent 的局部拓扑图，点击任意节点联动提示词/回复/时间线，并支持 `直达原生会话 ↗`（`ctx.uiWorkspace.openSession`）且不动处理栈顺序。
> 4. **双端三档清理**：界面 4 处清理图标（全局/编队/项目/时间/栈）与秘书工具（`neige_cleanup_preview` / `neige_cleanup_apply`）共用同一 Host 引擎：一档清屏归档（默认可逆）、二档清理静置待派发（需确认）、三档清理已合并旧 Worktree（默认不勾、需显式确认）；硬保护运行中 Worker 与处理栈内待办。
> 5. **三层有界上下文注入**：`systemPrompt.context` 严格压在 ~1200 tokens 内（栈顶 #1 全量卷宗 + 处理栈前 10 目录与近期变动 + 每项目 1 行薄摘要），排除内阁托管 Worker 防止污染。
> 6. **与 DSH 原生 `ask_user_question` 三层兼容**：主秘书同步澄清走原生覆盖层；持久化处理栈办理走 `conversation.input.dock`（不遮挡输入框，可边聊边拍板）；后台 Worker 若调用原生 `ask_user_question`，Host 自动截获 `user-questions/request` waterfall 压入处理栈，主会话点选后原路回填给 Worker。

---

## 〇、产品原则与事实边界

### 0.1 核心定义

> **单一指挥面，隔离执行面**：一个主会话承接人的目标、追问、拍板与验收；多个独立 Worker 在隔离工作区执行；结构化账本记录真实状态；前台一次只提交一项业务决定。

- 人主要做 **说**（目标、边界、补充）、**选**（拍板、授权、改期）、**验**（依据证据通过或打回）。
- 后台可并行多个 Worker，前台人工行动 `WIP = 1`。
- Worker Session 不是用户必须日常切换阅读的第二聊天主线；但异常时提供只读原始轨迹供排障。
- **UI 焦点释放不等于秘书遗忘上下文**。秘书先利用当前卡片、近期对话与账本查询理解指代；只有多个合理对象仍无法排除时才询问，不增加粘性焦点或额外确认层。

### 0.2 真源与事实分层

- 结构化实体与不可变事件是唯一状态真源；对话是命令与解释层，视图是只读投影。
- `已决定 / 待投递 / 已送达 / 已恢复 / 已验收` 是不同事实，不能混称“完成”。
- 模拟 Worker、模拟投递、模拟模型观测必须在 UI 与证据中显式标注。
- `requested / bound / observed` 分层记录模型事实；未观测即为未知，不从请求值复制实测值。

### 0.3 宿主事实与未决边界

当前安装版源码已核验，详见 [HOST-BOUNDARIES.md](./HOST-BOUNDARIES.md)：

- 原生 Conversation 与 composer/rightbar slots 可复用；项目/时间用独立 main 面板。
- 普通 `parentSession:null` Worker 默认进入原生会话树，无通用 `meta.hidden`；不能宣称默认不可见。若必须隐藏，需要正式 worker 展示分类或经验证的替代方案。
- 持久化只有单 Domain/unit 写链，没有通用跨表事务/跨进程锁；原子边界必须收进单聚合记录。
- Prompt 注入与原生 compaction 可用，但没有按焦点任意裁剪全历史的现成 Hook。
- Worker scoped 工具、concludeTurn、turn/inbox 事件、steer/followup/cancel 有源码支持，仍需真实探针验证端到端行为。

---

## 一、领域模型

### 1.1 Project（项目）

长期业务容器，可包含研发与非研发事项。

```typescript
interface Project {
  id: string;
  name: string;
  tone: string;
  workspaceIds: string[];          // 非 Git 项目可为空
  policyText?: string;             // 项目级模型/执行习惯文本
  status: 'active' | 'on_hold' | 'archived';
  reviewAt?: string | null;        // 搁置后的可选复盘时间
  lastProgressAt: string;          // 仅由实质进展事件更新
  version: number;
  createdAt: string;
  updatedAt: string;
}
```

- `on_hold` 不参与静默僵尸告警；打开页面、普通心跳不更新 `lastProgressAt`。
- 不允许“找不到项目就写第一个项目”。

### 1.2 Workspace（执行工作区）

```typescript
interface Workspace {
  id: string;
  name: string;
  basePath: string;
  isGit: boolean;
  defaultWorktree?: string;       // 只影响新任务默认选择
  worktrees: string[];
}
```

- Task 绑定目标 worktree，Run 创建时冻结实际 `cwd` 与校验结果。
- 修改默认 worktree 不改历史或活跃 Run；目录失效不得悄悄回退主检出写。
- 两个活跃写 Run 不得默认共用同一物理 `cwd`：Git 仓引导独立 worktree，非 Git 目录明确串行。

### 1.3 Requirement 与 AcceptanceSlice（业务结果与验收切片）

```typescript
interface Requirement {
  id: string;
  projectId: string;
  title: string;
  outcome: string;
  source: 'manual' | 'session' | 'promoted' | string;
  status: 'shaping' | 'in_progress' | 'candidate_acceptance' | 'accepted' | 'on_hold' | 'cancelled';
  dueDate?: string | null;        // 本地日历日期，无死线不强填
  promotedFromTaskId?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface AcceptanceSlice {
  id: string;
  requirementId: string;
  title: string;
  criterion: string;              // 可判定通过/失败的标准
  critical: boolean;
  status: 'pending' | 'running' | 'passed' | 'failed';
  version: number;
}
```

- Requirement 不绑定单一 Workspace；Task 才绑定具体执行仓。
- 切片与 Task 使用 `Task.sliceId` 单向关联，不双写 `Slice.taskIds`。
- 初始复杂需求与快轨升维均先形成**可编辑拆分草案**；确认草案不等于批准全部派发。
- `shaping` 或已升维未派发的需求必须进入 Attention/待排投影，不能从右栏消失。
- 升维原 Task 使用 `promoted` / `superseded` 等专用终态并链接新需求，不伪造原验收通过；明确原 worktree 的继承、保留或重开方式。

### 1.4 Task（执行任务）

```typescript
interface Task {
  id: string;
  projectId: string;
  requirementId: string | null;   // null = 快轨任务
  sliceId: string | null;
  workspaceId: string | null;     // 非研发轻任务可为空
  worktreeBranch?: string;
  title: string;
  description: string;
  plan?: { version: number; steps: Array<{ title: string; done: boolean }> };
  acceptance: string[];
  safetyLevel: 'safe' | 'approval_required' | 'high_risk_double_confirm' | 'prohibited';
  blockedByTaskIds: string[];
  status:
    | 'todo' | 'running' | 'waiting_decision' | 'waiting_external'
    | 'candidate_acceptance' | 'review' | 'done'
    | 'on_hold' | 'cancelled' | 'promoted' | 'interrupted';
  dueDate?: string | null;
  followUpAt?: string | null;     // 绝对时刻，含明确时区
  waitingReason?: string;
  modelOverride?: { provider: string; model: string; effort?: string } | null;
  originMsgId?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
```

- 新任务默认 `approval_required`；只有明确规则或用户授权才允许 `safe` 自动派发。
- `blockedByTaskIds` 推导真实阻塞与解锁，检测循环依赖；`blocksCount` 仅为派生展示值。
- 批量派发只派依赖就绪项；上游取消时下游进入人工判断，不自动解锁。
- 取消、暂停、继续、归档均有业务动作；取消/升维要处理活跃 Worker、未决 Decision、依赖与迟到事件。

### 1.5 Run（一次执行尝试）

```typescript
interface Run {
  id: string;
  taskId: string;
  predecessorRunId: string | null;
  sessionId: string;
  workspaceId: string | null;
  worktreeBranch?: string;
  cwd: string | null;             // 创建时冻结
  requestedModel: { provider: string; model: string; effort?: string; source: string };
  boundModel?: { provider: string; model: string; effort?: string } | null;
  observedModel?: string | null;
  workerPresence: 'active' | 'idle' | 'absent' | 'crashed' | 'unknown';
  status: 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  stepNote: string;
  lastEventAt: string;
  createdAt: string;
  updatedAt: string;
}
```

- 每个 Task 同时最多一个活跃 Run；重复派发幂等。
- 打回必须带原因并创建后继 Run，旧 Run 保留。
- 启动对账：DSH 重启、插件热重载或断线后核对每个 running Run；已停止者转 `interrupted` 并进入人工项，不留假运行。

### 1.6 Decision 与 WorkerCommand（决定与投递分离）

```typescript
interface Decision {
  id: string;
  projectId: string;
  requirementId?: string | null;
  taskId: string;
  runId?: string | null;
  ticketType: 'decision' | 'missing_info' | 'error' | 'scope_exceeded' | 'p0_incident' | 'stalled';
  severity: 'P0' | 'P1' | 'P2';
  blocker: string;
  evidenceIds: string[];
  tried?: string;
  options: Array<{ key: string; label: string; cost: string; risk: '低' | '中' | '高' }>;
  suggestKey?: string;
  suggestReason?: string;
  status: 'pending' | 'deferred' | 'decided' | 'stale' | 'cancelled';
  resumeAt?: string | null;
  choice?: string | null;         // 可为 custom
  instruction?: string;
  decisionScope: 'task' | 'requirement' | 'project_rule';
  resolvedBy: 'human' | 'rule';
  ruleId?: string;
  ruleVersion?: number;
  targetVersion: number;
  createdAt: string;
  decidedAt?: string;
}

interface WorkerCommand {
  id: string;                     // 幂等键
  decisionId?: string;
  taskId: string;
  runId: string;
  targetVersion: number;
  kind: 'dispatch' | 'decision' | 'steer' | 'abort' | 'correct' | 'retry';
  payload: { choice?: string; instruction?: string; summary?: string };
  deliveryStatus: 'pending' | 'delivered' | 'failed' | 'unknown';
  attempt: number;
  error?: string;
  createdAt: string;
  deliveredAt?: string;
}
```

- Decision 与待投递 WorkerCommand 在同一本地事务保存；随后异步执行 resume/followup。
- 本地账本与外部 Worker 不宣称原子提交；失败/未知进入人工项并可核对或重试，不能盲目另起 Run。
- 在线追补、取消、更正都走 WorkerCommand：未发出可替换待投递命令；已接收需明确更正；未知不得宣称新决定已生效。
- 项目长期规则单独展示实际文本、适用范围与撤销方式并确认；普通拍板默认只对本 Task。
- 多个明确列出的目标可一次确认，逐目标授权与投递回执；不得自动扩大为项目广播。

### 1.7 Evidence 与 Verification（证据事实与人工验收）

```typescript
interface Evidence {
  id: string;
  taskId: string;
  runId: string;
  requirementId?: string;
  sliceId?: string;
  criterion: string;
  kind: 'test' | 'screenshot' | 'document' | 'quote' | 'manual_check' | 'log';
  locator: string;
  detail: string;
  source: 'worker' | 'user' | 'host';
  observedAt: string;
}

interface Verification {
  id: string;
  targetType: 'task' | 'slice' | 'requirement';
  targetId: string;
  criterion: string;
  verdict: 'passed' | 'failed';
  verifier: 'user' | 'host';
  evidenceIds: string[];
  targetVersion: number;
  verifiedAt: string;
  reason?: string;
}
```

- Evidence 是外部事实，Verification 是验收结论；二者不可互相替代。
- 证据可为测试、截图、报价回复、对照表、人工实测等；非研发任务不要求代码测试。
- 快轨空 acceptance 不等于免证自动完成；纯记录事项与交付任务分开。
- 旧 Run 证据不得自动抵扣新 Run；计划变更后相关旧证据需复验。
- Task done、Slice passed、Requirement accepted 分层门控；关键切片满足后，**Requirement 整单终验进入人工队列**。
- 代码任务另跟踪 `merged | keep_branch | n/a`，验收通过不等于代码已合入。

### 1.8 Event（不可变事实）

- `eventId` 全局唯一，`(runId, sequence)` 唯一且单调。
- 事件包含 targetType、targetId、targetVersion、payload、createdAt。
- `targetVersion < 当前` 标 stale；`== 当前` 才允许迁移；`> 当前` 视为缺口/非法并请求同步。
- 通信幂等与业务同题合并分开：通信用 `(runId, sequence)`；同题合并不因无关字段 version 变化而失效。

### 1.9 AttentionItem（人工行动只读投影）

不另造第二份状态真源，由统一 selectors 汇聚：

- pending Decision；
- shaping 需求草案与待确认拆分；
- 待补证、待验、需求整单终验；
- 到期 defer / waiting_external；
- Worker crashed / absent / 确认停滞；
- WorkerCommand failed / unknown；
- 版本冲突、真实归属歧义；
- 达到行动阈值的逾期或严重老化。

规则：

- `defer` 必须有 `resumeAt` 或明确唤醒条件，未到期不反复首推，到期必回。
- `waiting_external` 记录等待对象、下一步、followUpAt；到期及重连补扫后必回，并支持录入回复、改约、升级备选、形成 Evidence、转回 Worker。
- 未到期提醒、轻度老化、`on_hold` 只留观察区。
- P0 / 安全项不可被普通 snooze 隐藏。
- 同一投递事故的多个信号去重为一个可解除行动；同一任务的两个独立决定不得误清。
- “清零”只表示当前没有满足人工行动条件的事项，不表示所有工作完成。

---

## 二、状态迁移与输入路由

### 2.1 统一写入与原子边界

- 一个 reducer / command handler 管状态迁移；**Task 当前状态、Decision 与待投递 WorkerCommand 放在同一聚合记录**，通过 Domain 单记录 update 写链原子提交。
- Event 若存另一表，不宣称与聚合同事务；采用可恢复 journal 或聚合内 outbox。多窗口统一经 Host reducer，不支持多 Host 进程共享同一 JSON root 写入。
- 用户命令与 Worker 事件均带幂等键与适用版本；多面板/多窗口也遵守。
- 非法组合禁止落账，如 `Task=done + Run=running`、`Slice=passed + 有效证据缺失`、`Requirement=accepted + 未决高风险`。
- Worker 即使 running，只要存在未决人工行动，也优先进入需我处理。

### 2.2 输入类型与对象层级

主会话正式支持 `global / project / requirement / task` 对象层级，以及：

- **查询**：全局或项目进度、比较、证据与状态；
- **讨论**：目标、方案、规则与边界；
- **新事项**：快轨任务或复杂需求草案；
- **执行命令**：派发、拍板、改期、暂停、取消、追补、验收。

秘书先利用近期对话与当前对象正常理解，不把每条输入都建成任务；跨项目查询不生成待办；多项目命令先拆成目标预览并逐项回执。只有真实歧义才确认。

### 2.3 焦点与上下文

- 焦点用于 UI 与上下文路由，不是权限，不限制秘书理解近期对话。
- 普通 Worker 回报不插入当前讨论；进入右栏与事件记录。P0 只由用户明确标记或 Host 客观规则判定，Worker 不自封。
- P0 接手时保存视图、对象、筛选、滚动、未发送草稿与讨论；多个 P0 不覆盖原返回点。恢复不重放命令、不回滚实体。
- UI 折叠不等于 LLM 历史裁剪。首版用 `systemPrompt.section/context` 注入全局薄层与当前焦点，用 inject/followup/steer 追补，长历史交给原生 compaction；**不宣称切焦即物理卸载旧项目历史**。若后续必须严格热插拔，另做可审计 surface replacement 或连续续页，并迁移账本、近期未决讨论、草稿、pending captures 与 P0 返回点。

---

## 三、UI 信息架构

### 3.1 宿主壳层

采用“一个原生 `main.conversation` 秘书 Session + composer/rightbar 控件 + 独立 main/sidebar 项目与时间面板”，不自绘第二套聊天框。确需自由混排时再评估 `conversation.content embedded` 并正确绑定 SessionProvider。

Worker 会话在当前宿主默认可见；首版若不改 Host，只能保证“无需用户切换、只读按需查看”，不能宣称默认隐藏。若隐藏是硬要求，需另做正式展示分类与 tree/search 过滤。

### 3.2 中央当前事项与右栏推荐

- 中央主区独占当前正在处理的事项；右栏不重复大号 Now 卡片。
- 当前标记跟随真实处理对象；首推只标记有明确人工下一步的建议，并说明全局或本项目范围。
- 不得把列表物理第一项自动称为首推；正常执行项不首推；没有合适建议时允许没有首推。
- 当前项或全局首推不可见时，仅显示一条紧凑单行锚点，不恢复大卡。
- 无当前事项时中央可给一条建议；只读预览不自动成为当前事项。

### 3.3 右栏三 Tab

1. **需我处理**：所有已满足人工行动条件的 AttentionItem；默认首屏。
2. **执行·挂起**：活跃 Worker、外部等待、暂缓分区；徽章分别显示 `运行 M · 挂起 K`。
3. **待排期**：尚未派出的 Task 与可排期草案，不抢默认首屏。

- 每个事项只有一个主归属；存在未决人工行动时优先归需我处理。
- 人工队列计数行动项，不是 Task 数；需求终验、升维草案、投递失败均可各占一项。
- 保留紧凑近期已结抽屉，归档不删除历史。

### 3.4 项目筛选

- 显示“当前项目 0 · 全局 3 [查看全局]”；全局数可直接打开，但不抢中央焦点。
- 当前项目为 0、全局非零时，空态直接显示全局下一件摘要与“切回全局并处理”。
- 筛选不改变业务状态、当前讨论对象或写入授权。
- 项目视图选中项不隐式改变右栏筛选；联动须用户显式执行。
- P0 不可被筛选隐藏；数据未同步时显示未知，不显示 0。

### 3.5 决策与接力

- 决策前每个选项只有一个动作，不复制“仅完成/完成并下一件”两套按钮，也不额外增加完成确认。
- 按钮描述实际动作，如“采用 B 并发送”“打回并说明原因”“暂缓至明天”。
- 点击后记录决定并异步投递；原卡缩成回执，分别显示决定与 deliveryStatus。
- 回执下方给可选接力条，明确下一件标题与剩余范围；留在原处即只处理这一件。
- 提交只执行一次；导航失败不得重发。连续 3 件仅轻提示，不锁操作。
- 取消 batch 模态不影响明确列出目标并逐项回执的多目标裁决或安全批派。

### 3.6 章节与当前卡

- 章节绑定稳定对象 ID，支持 `Task | Requirement`，含 shaping 与整单终验。
- **流尾续接 + 同事项前序聚合**：重入 A→B→A 时在流尾开启当前活跃段，段头可展开前序；不把新消息插回旧章节中间。
- 折叠纯属视觉状态，与业务 status 分开；折叠后新异常仍进入 Attention。
- 历史卡保留当时选项、限制、版本与结果，旧按钮不可重复执行。
- 同时只有一张可提交当前业务决定的主卡；不禁止查看证据、预览其他事项、登记随口事项或紧急中止。
- 草稿遇相关版本变化时保留并提示新事实，不静默覆盖。

### 3.7 项目与时间双视图

- **项目视图**：回答交付什么、缺哪片，展示 Requirement、Slice、Task、Workspace 与 worktree/合并状态。
- **时间视图**：回答何时必须行动、等谁多久，覆盖 Requirement 与 Task 的 shaping、未派切片、running、waiting_external 等时间风险。
- 雷达只作聚合计数与过滤，同一事项不重复出现多次。
- 截止日、回访时刻、等待起点分别建模；延后提醒不等于修改业务截止日。
- `on_hold` 不参与静默僵尸告警；不强填假日期、不画伪甘特图。
- 普通点击只预览；明确“切入指挥”才切焦。预览支持改截止/回访、on_hold、登记合并等轻维护。
- 从巡检切入保存 view、filter、scroll、条目与草稿；处理后提供“返回刚才的巡检位置”。

### 3.8 称谓与氛围

- 保留朝堂/现代预设与自定义称谓，不改变权限与状态语义。
- 零歧义氛围词可保留，如“票拟、准 B 案、派出办理”；按钮必须能预测动作，例如“准 B 案并发送”。
- 状态机条件、安全、时间、错误与证据缺口统一精确表述：`延后 2h 再议`、`待补交证据`、`投递失败·重试`、`升维为正式需求`。

---

## 四、Worker 与宿主契约

### 4.1 受限交账工具

Worker 仅可调用绑定 `(taskId, runId)` 的受限工具：

- `neige_request_decision`：提交结构化卡点；
- `neige_submit_evidence`：提交证据，不得自标 done；
- `neige_report_progress`：报告实质进度；
- `neige_report_scope_exceeded`：报告越界并建议拆分。

Worker 不得批准自己的 Decision、标自己 done、修改模型策略或读写无关项目账本。

### 4.2 停滞与原始轨迹

- Worker 回合结束但仍 running 且未提交请示/证据时，Host 先核对已登记后续工作或等待条件；无下一责任方、无唤醒条件或核对超时后形成停滞人工项。
- 提供只读原始 Worker 消息与工具记录，供判断重试、追补或重派。

### 4.3 安全与模型

- 风险按实际动作、资源、环境复核；Task 初始 safe 不代表后续每个动作 safe。
- approval 绑定 action fingerprint、资源、环境、相关版本与有效范围；变化或过期后重新确认。
- `prohibited` 与可双确认的高风险动作分开。
- 派工前按宿主当前注册与授权目录校验 provider/model/effort（含大小写）；bound 与 requested 不一致显式告警。
- 遵循 [MODEL-STRATEGY.md](./MODEL-STRATEGY.md)：对话指定 > 项目/需求文本 > 全局默认；禁止 AI 自写模型策略。

---

## 五、实施顺序与验证门槛

### Step A：先验决定外壳与账本所有权的宿主事实

核实原生 Session/slot、Worker 会话可见性、上下文组装/续页、持久化事务与多窗口写入。前两项决定原型壳层，失败时必须调整实现。

### Step B：薄交互样例与最小真实 Worker 往返并行

- 薄原型先验当前事项、三队列、决策回执、下一件接力与双视图动作。
- 隔离环境同时跑：受限上报 → 人选 B 并附限制 → 原 Run 可观测接收 → 制造一次投递中断。
- 模拟与真实实现尽量共用 command/reducer 语义与 schema；模拟回执不得写成宿主无观测依据的“已收到”。

### Step C：7～8 项目全量 v3 与真实纵向链合流

- 原型覆盖完整情景、窄屏、键盘、中文输入法、亮暗主题；所有模拟状态明确标注。
- 隔离真实链：立项 → 冻结 cwd/model → 派发 → 请示 → 追问/选择 → 精确续投 → 交证 → 验收/打回。
- 同时验证刷新、断线、宿主重启对账、重复/过期事件、目录失效、投递失败、P0 返回点。

### Step D：硬化与扩展

多 Worker 并发、同 cwd 护栏、多仓需求与升维、多事故、动作级安全、持久化迁移、全量双视图、非 Git 新项目与完整回归。一条 happy path 不等于全量放行。

---

## 六、核心反例验收

1. A 深聊时 B 普通 Decision 到达：只入队列/事件，不插入 A 当前讨论。
2. 当前处理 B、右栏筛 A 且切执行 Tab：当前与首推锚点不丢、不错标首行。
3. 所有事项正常执行：允许无首推。
4. 需求 shaping 未派工且临期：进入人工行动与时间风险。
5. 拍板但 resume/followup 失败：不得显示正常执行，失败可核对/重试，刷新不丢。
6. 点击采用 B 后导航失败：业务命令只提交一次，投递状态仍可见。
7. 采用 B 后改 A：按未投递/已接收/未知分别处理，不伪造生效。
8. 同一 eventId / sequence 重投只应用一次；旧版、乱序、未来版本分别处理。
9. defer 未到期不抢焦，到期必回；waiting_external 到期/重连补扫后必回。
10. 无有效 Evidence 声称完工不能 done；关键切片未全过不能 accepted。
11. 打回带原因并创建后继 Run；旧证据不自动抵扣新 Run。
12. 重复派发/拍板最多一个活跃 Run、一个有效命令结果。
13. 切换默认 worktree不改历史/活跃 Run cwd；目录失效不悄悄回主检出。
14. safe Task 执行中请求生产写库仍需动作级审批。
15. 多个 P0 不覆盖原返回点；恢复展示最新事实，不复活旧按钮。
16. 同一投递事故不重复报多项；同一 Task 两个独立 Decision 不互相误清。
17. DSH 重启后 running Run 已不存在：启动对账转 interrupted 并入队。
18. 两个写 Worker 派向同一 cwd：派发前拦截并给独立 worktree 或串行选择。
19. 从空账本登记第 8 个非 Git 采购项目：可建轻任务、挂回访、录入报价并验收。
20. 当前草稿遇版本变化不丢失；历史按钮不可重复执行；中文输入法不误发送。

---

## 七、放行标准

用户能始终说清：

1. 我刚决定了什么，附加限制是什么；
2. 决定投递给哪个 Worker，是否收到；
3. 当前谁在等我，为什么；
4. 哪些事在后台跑，哪些只是挂起；
5. 证据对应哪条验收标准，谁验收过；
6. 下一件最值当的事是什么，我可以自己决定何时切入；
7. 折叠、筛选或切走的对象里，是否仍有在等我的；
8. 我是否混淆了已决定、已发送、已接收、已恢复与已验收；
9. 哪些状态是模拟，真实宿主又能对哪一项提供可观测证据。
