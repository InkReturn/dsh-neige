# DSH 宿主边界核验（0.2.2-rc.3）

**日期**：2026-12-02  
**基线版本**：`@deepseek-ai/dsh@0.2.2-rc.3`  
**证据性质**：当前安装包源码与既有隔离探针记录；静态源码事实与待真实探针项分开标记。

## 1. 原生聊天与插件面板

### 已确认

- `main` 是 keyed slot，原生对话是 `key='conversation'` 的默认面板；插件选中自己的 main key 会替换中央 Conversation，而非自动嵌入。
  - `dsh-client-ui-conversation/src/client/apply.ts:584-596`
  - `dsh-client-ui-layout/src/client/AppFrame.tsx:45-50`
- `sidebar.panellist` 的 id 与 main panel key 配合，适合项目/时间巡检页。
  - `dsh-client-ui-sidebar/src/client/contract/slots.ts:43-49,110-118`
- 原生 Composer 提供 `conversation.input.dock`、`conversation.composer.dock`、input left/right 等槽位，可放焦点与 Attention 控件。
  - `dsh-client-ui-conversation/src/client/contract/slots.ts:301-325`
- `conversation.content` 支持 `variant:'embedded'`，`dsh-client-ui-subagent/src/client/sidebar-chat/index.tsx:120-163` 有复用实例。
- 原生聊天事件可通过 `ctx.uiConversation.events.register()` 与 `conversation.chat.node` 扩展，但独立插件数据不会自动成为 Session 事件。

### 实施决定

优先：**原生 main.conversation 作为唯一秘书主会话 + composer/rightbar 控件 + 独立 main/sidebar 项目与时间页**。不另造 textarea/messages。

只有确需自由混排时才评估 `conversation.content embedded`，必须正确绑定 SessionProvider；不作为第一版默认。

## 2. Worker 会话可见性

### 已确认

- `parentSession` 不决定 subagent 分类，分类看 `origin`：`dsh-session/src/types.ts:107-122`。
- `agents.create` meta 没有通用 hidden/visible 字段：`dsh-agent/src/index.ts:66-87`。
- 原生树 `sessionVisible()` 对 `origin==='subagent'` 返回 false；普通非 blank Session 默认可见：`dsh-client-ui-workspace/src/client/tree.ts:223-247`。
- 归档活跃 Session 要先停止其工作，不能用归档隐藏活跃 Worker：`dsh-workspace/src/index.ts:355-405`。

### 实施决定与未决项

- **不能宣称 Worker 永不出现**。按当前 API 创建的普通 Worker 默认进入原生会话树/搜索。
- 不滥用 `origin:'subagent'` 仅换视觉隐藏，避免改变权限、父子生命周期与恢复语义。
- 第一版若不改 Host，只能如实显示 Worker 并以“无需用户切换、只读按需查看”为产品边界；完成后可归档。
- 若必须默认隐藏，需要正式的 `origin:'worker'`/visibility 分类和 tree/search 同步过滤，或经验证的替代组合。该项仍是产品级待决，不由原型模拟解决。

## 3. 持久化与多窗口

### 已确认

- `dsh-storage-domain` 提供 schema/version 与 `ctx.storageDomain.open(spec)`。
- 每个 Domain/unit 有写链，持久成功后才更新内存并发出进程内 changed。
- JSON single 使用临时文件、fsync、原子 rename。
- 明确限制：
  - 无跨表/多记录 Domain 事务；
  - per-record 批次不保证崩溃原子；
  - changed 仅进程内；
  - JSON 无跨进程写锁。
  - `dsh-storage-domain/README.zh.md:139-148`
  - `dsh-storage-json/README.zh.md:28-33,140-145`

### 实施决定

- Task 当前状态 + Decision + 待投递 WorkerCommand 放在**同一聚合记录**，借单记录 update 写链提交。
- Event 若存另一表，不宣称与聚合同事务；首版采用可恢复 journal 或聚合内 outbox。
- 多窗口统一经 Host reducer + expectedVersion/idempotency；插件自行发 remote 变更通知。
- 不支持多 Host 进程共享同一 JSON root 写入。

## 4. 主会话上下文

### 已确认

- `system-prompt/assemble` 支持 sections、动态 contexts、variables，且每个 pre-step 都组装。
  - `dsh-system-prompt/src/index.ts:18-90,477-528,611-695`
  - `dsh-agent-loop/src/agent.ts:289-318`
- `followup / steer / inject` 可追加或追补消息。
- 没有已证实的“每次请求任意筛选全部历史”的通用 Hook；最终请求来自 `session.deriveMessages()`。
- 原生 compaction 支持自动/手动摘要和持久 surface replacement，但不是按焦点即时热插拔。
  - `dsh-compaction-basic/README.zh.md`
  - `dsh-command-compact/README.zh.md`
  - `dsh-session/src/types.ts:457-486`

### 实施决定

- 首版用 systemPrompt.section/context 注入全局薄层与当前焦点事实，用 inject/followup/steer 追补必要上下文，长历史交给原生 compaction。
- **不再宣称切焦即从 LLM 历史物理卸载 A**；UI 章回折叠与模型上下文是两件事。
- 若必须严格热插拔，另做可审计 surface replacement 或连续续页；当前没有现成能力证明。

## 5. Worker 受限工具与生命周期

### 源码已确认

- `setup(agentCtx, agent)` 提供 Worker 私有上下文；`agentCtx.tools.register` 可注册 scoped 工具，`restrict`/`guard` 可限制全局工具。
  - `dsh-agent/src/index.ts:101-143`
  - `dsh-tools/src/index.ts:128-189,384-386`
- create 与 resume 都需同一 setup，恢复后工具和限制才一致。
- 工具 execute 中可调用 `exec.concludeTurn()` 结束当前回合；官方 structured_output 有同款参考。
  - `dsh-subagent/src/structured.ts:56-155`
- 可监听 `session/event`（turn/start、user/message、request/header、assistant/message、tool/call、tool/result、turn/end）和 agent 实时事件（status、inbox inserted/claimed/discarded、turn-stopping、error、disposed）。
  - `dsh-session/src/types.ts:287-436`
  - `dsh-agent/src/runtime-types.ts:291-431`
- 在线追补用 `agent.steer`，下一独立回合用 `followup`，静默注入用 `inject`，中止用 `agent.cancel({kind:'user'})`；`dispose` 可销毁。
  - `dsh-agent/src/runtime-types.ts:205-272`

### 真实探针结果（2026-12-02，隔离 profile `session-worker-command-probe`）

**8/8 检查通过，退出码 0**（隔离 profile 实测验证，覆盖 scoped 工具捕获、`exec.concludeTurn()`、同 ID 分阶段投递与取消观测）。

1. Worker 实际调用 scoped `neige_request_decision`，参数为 blocker=正式库连接信息缺失、suggestKey=B、evidence=近30天14笔订单；Host 在 tools/result 成功后捕获。
2. `exec.concludeTurn()` 生效：首轮 completed、最终 idle，未额外发起第二次模型请求。
3. 拍板消息同 ID 依次有 inbox inserted、claimed、user/message，并产生 assistant/message「已按B案执行：仅样本库」。
4. request/header 中 provider/model/effort 与请求一致；同路由后续回合可不重复记录 header，探针已据此修正判定。
5. cancel 场景真实产生 `turn/end(reason.kind='aborted')`，取消消息未进入 user/message。

这说明结构化上报、拍板精确投递和失败/取消观测路径可行；仍不证明完整插件、生产环境或全量异常场景已验证。

## 6. “已发送/已送达/已恢复”的证据分层

| 阶段 | 证据 | 能证明 | 不能证明 |
| :--- | :--- | :--- | :--- |
| resume | `agents.resume` resolve 且 Session ID 一致 | 历史已加载、实例已挂载 | 新任务已运行 |
| inbox accepted | `agent/inbox/inserted` 与 inbox spliced 含 msg.id | 指令已持久进入 inbox | 已被 Turn 消费 |
| claimed | `agent/inbox/claimed` 含 msg.id + turn | 某 Turn 已认领 | 模型已读到 |
| admitted | 同 msg.id 的 `user/message` + `request/header` | 已进入模型对话表面并发起请求 | 远端调用成功 |
| acted | 同 Turn 的 assistant/message/tool/call 或 completed | 模型已响应并继续动作 | 业务验收通过 |

因此 `followup()` 返回本身不能叫“Worker 已恢复”；UI 必须按可观测阶段展示，不得越级承诺。
