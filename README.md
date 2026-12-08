# dsh-neige（内阁）

[![version](https://img.shields.io/badge/version-0.5.0-informational)](./package.json)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](./package.json)
[![dsh](https://img.shields.io/badge/DSH-0.2.2--rc.1%20~%200.3.0-orange)](./package.json)

[English](./README.en.md) · 中文

一个装进 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/dsh) 的插件：**给你派一位只动嘴不动手的秘书，把重活丢给后台独立 Worker 会话去干。**

---

## 它解决什么问题

你在 DSH 里开一个会话推进项目，做到第三步要跑测试、要扫一遍仓库、要写个文档。这些活塞进当前会话的代价是：主线上下文被工具输出灌满、前面的决策被挤出去、一卡就是十几分钟没法插新需求。于是你很自然地再开几个会话并行——然后就变成十几个标签页来回切，谁在跑、谁跑完了、谁在等你拍板，全靠脑子记。

dsh-neige 的做法是把这件事拆成两层：

- **一层只负责调度**：主会话里坐一个「秘书」。它读账本、拆任务、派活、盯进度、把结果和待拍板的问题端到你面前。它自己不去扫仓库、不写代码、不跑测试。
- **另一层只管干活**：每个任务在目标业务目录里起一个**独立的后台 Worker 会话**，由宿主 `sessionController` 托管，号令独立、上下文独立。Worker 干完或卡住，结果回流到账本里。
- **你来拍板**：验收、改方向、切模型、止损，都是你在同一个对话框里做的决定；秘书负责把决定落成对 Worker 的指令。

前台你始终只面对一件事一个人，后台可以同时跑好几个。

---

## 核心特性

- **派发 / 验收 / 拍板闭环**：`neige_dispatch_task` 派活 → `neige_check_notifications` 收汇报 → `neige_inspect_run` 看细节 → `neige_verify_task` 验收或打回。验收要求本轮证据齐全，打回自动重派，不会「谁没交东西也算完成」。
- **强制验收证据**：代码类任务默认 `requireEvidenceForCode`，上一轮的旧证据不能抵扣这一轮。
- **模型策略与容灾**：按场景（轻量扫仓 / 常规开发 / 深度方案 / 视觉核验）配策略库，可绑项目、可配回退链；Worker 欠费或报错中断时用 `neige_switch_run_model` **原地换模型续跑**，已读上下文不丢，也不改全局默认模型。
- **防跑飞熔断**：单回合步数上限、同一工具连续重复上限、周期工具重复轮次上限三道闸；踩线即硬停并进处理栈，而不是让一个 Worker 在死循环里烧 token。
- **并发编队**：默认最多 4 个 Worker 并行；同目录冲突默认硬拦（`block`），子代理可关。
- **原生问询收编**：后台 Worker 若调 `ask_user_question`，宿主侧截获并持久化成「待决卡点」，按你的节奏转呈，回答原路回填给 Worker——你不需要切进 Worker 会话。
- **跨 Worker 协同**：Worker 之间需要对齐接口、接力时，秘书转发诉求（`notifyChief`），不用人肉搬运上下文。
- **像素殿**：把编队状态画成一个能看的像素办公室——谁在工位、谁跑完了、谁卡住了，一眼扫过；秘书会用肢体动作提示「有要事商量」。
- **处理栈（WIP=1）**：所有需要你出手的事（拍板、确认拆分、验收、终签）排队进栈，一次只端一件；支持批量「稍后再看」和三档清理归档。
- **零第三方运行时依赖**：Host 纯 ESM，客户端由 `scripts/build-client.mjs` 打包成单文件 `client.js`。

---

## 快速开始

**要求**：Node.js `>= 22`，DSH `>= 0.2.2-rc.1 < 0.3.0`（Web Profile）。

### 1. 克隆并自检

```bash
git clone https://github.com/InkReturn/dsh-neige.git
cd dsh-neige
npm run build     # 生成 client.js
npm run check     # 全量 ESM 语法静态校验
npm test          # 单元测试 + Mock-Host 集成测试
```

### 2. 链进 DSH Profile

在 `~/.dsh/profiles/web/package.json` 里加依赖与 bundle：

```json
{
  "dependencies": {
    "@local/dsh-neige": "link:/absolute/path/to/dsh-neige"
  },
  "dsh": {
    "profile": {
      "bundles": ["@local/dsh-neige"]
    }
  }
}
```

然后在 profile 目录执行 `pnpm install`。

### 3. 启用

在 DSH 的插件管理里启用 `@local/dsh-neige`，左侧栏会出现「内阁」入口，对话页右侧出现处理栈。随后在设置页配好秘书文案风格（朝堂 / 现代公司）、通知策略和中转工作区目录。

改完源码重新 `npm run build` 后，在插件管理里关闭再启用即可热重载，不需要重启宿主；纯前端改动刷新浏览器即可。

### 4. 最小使用示例

你只需要说人话，秘书负责把它变成账本和 Worker：

> **你**：帮我看看 `D:/work/api` 这个仓库的鉴权中间件有没有明显的坑，出一份结论。
>
> **秘书**：已登记任务并派给后台 Worker，在 `D:/work/api` 独立会话里跑，输出到处理栈。*（`neige_dispatch_task`）*
>
> **你**：顺便把首页的登录文案改成「密码登录」，这个也你做。
>
> **秘书**：这条属于代码改动，需要指定仓库路径和验收标准，先放进待办栈等你补充。*（`neige_manage_task`）*
>
> *——后台 Worker 完成——*
>
> **秘书**：盘点完成，结论 3 条：①… ②… ③…，证据在 run #12，已进处理栈 #1，要通过还是打回？
>
> **你**：通过，第 ② 条另外开个任务修。
>
> **秘书**：已验收 run #12，另建任务并派发。*（`neige_verify_task` → `neige_dispatch_task`）*

决定权始终在人手里：秘书不会自己把「已派发」「已送达」说成「已完成」。

---

## 界面

<!-- TODO(截图位)：补齐 3 张真实界面截图或 GIF 后替换此段：
     1) 对话页 + 右侧处理栈（docs/assets/screenshots/desk.png）
     2) 像素殿编队全景（docs/assets/screenshots/pixel-office.gif）
     3) 编队列表：模型 / Token / 步数 / 上下文进度条（docs/assets/screenshots/fleet.png）
-->

像素殿的秘书素材（12 帧动作，插件内按状态驱动）：

![像素殿秘书素材](./assets/pixel/modern-secretary-full.png)

---

## 架构

```mermaid
flowchart LR
  U[你] -->|目标 / 拍板 / 验收| C[主会话 · 秘书]
  C -->|派发 · 追问 · 换模 · 止损| L[(结构化账本<br/>neige-ledger.json)]
  C -->|neige_dispatch_task| W1[Worker 会话 A<br/>业务目录 / Worktree]
  C -->|neige_dispatch_task| W2[Worker 会话 B<br/>业务目录 / Worktree]
  W1 -->|完工 / 卡点 / 熔断| L
  W2 -->|完工 / 卡点 / 熔断| L
  L -->|处理栈 · 通知信箱| C
  C -->|一次一件事| U
```

要点：

- **账本是状态真源**，对话只是命令与解释层，界面是只读投影。
- `已决定 / 待投递 / 已送达 / 已恢复 / 已验收` 是不同事实，不会混称「完成」。
- 模型事实分 `requested / bound / observed` 三层记录，没观测到的就是未知，不拿请求值冒充实测值（详见 [MODEL-STRATEGY.md](./MODEL-STRATEGY.md)）。
- 宿主接口边界见 [HOST-BOUNDARIES.md](./HOST-BOUNDARIES.md)，产品与契约见 [SPEC.md](./SPEC.md)。

---

## 配置

配置文件：插件 uninstall-safe 的 JSON 账本，默认落在 `dshHomePath('neige-ledger.json')`（由 [cordis.patch.yml](./cordis.patch.yml) 注入，可改）。其余设置项在 DSH 设置页里改，界面随时生效。

### 模型策略

| 字段 | 作用 |
| :--- | :--- |
| `strategies` | 命名策略库，一条策略 = 一组候选模型路由（`provider/model`，可带 `effort`） |
| `tiers` | 场景分档：`light` 轻量扫仓 / `coding` 常规开发 / `reasoning` 深度方案 / `vision` 视觉核验 |
| `fallbackChain` | 回退链，前一个模型不可用时按序顶上 |
| `projectBindings` / `projectOverrides` | 按项目绑定策略或覆写 |

### Worker 护栏

| 参数 | 默认值 | 含义 |
| :--- | :--- | :--- |
| `maxConcurrent` | `4` | 同时运行的 Worker 上限 |
| `maxStepsPerTurn` | `120` | 单回合步数上限，超过即熔断（可 10–500） |
| `singleToolRepeatLimit` | `15` | 同一工具连续调用上限 |
| `cycleToolRepeatRounds` | `6` | 周期性工具重复轮次上限（抓死循环） |
| `cwdConflictPolicy` | `block` | 同目录冲突策略 |
| `recoveryPolicy` | `auto_fallback` | 中断后的恢复策略（按规则内模型顺序自动顶上，全耗尽才交秘书） |
| `requireEvidenceForCode` | `true` | 代码类任务验收必须有本轮证据 |
| `allowSubagents` | `true` | 是否允许 Worker 再派子代理 |

### 其他

- **秘书文案风格**：朝堂（首辅 / 办差）或现代公司（秘书 / 编队），纯文案差异。
- **通知策略**：团队消息折叠通知，默认 5s 去抖、60s 未读冷却；你在输入、思考或弹窗等待时不打断，积压项在你发出下一条消息后补推。

---

## FAQ

**Q：这和直接在 DSH 里多开几个会话有什么区别？**
多开会话你得自己记住每个会话在跑什么、跑到哪、有没有等你回话。dsh-neige 把这部分状态外化成账本和编队视图，并且把「等你决策」的事收进一个栈里排队，不用靠记忆力维护并发。

**Q：Worker 会不会污染我的主会话上下文？**
不会。Worker 是独立会话、独立目录，插件默认排除它们，不参与主秘书的上下文注入；秘书只拿账本摘要和栈顶事项。

**Q：秘书会不会自己动手改代码？**
工具面是分工的：秘书只做调度与汇报，重活只能通过 `neige_dispatch_task` 交出去。代码改动必须经你验收通过，且默认要求本轮证据。

**Q：Worker 卡住、欠费或报错了怎么办？**
踩到步数/重复阈值会被熔断硬停并进处理栈；欠费或报错中断的，秘书可直接 `neige_switch_run_model` 原地换模型续跑（保留已读上下文），也可以中止归档后重派。

**Q：数据存在哪？会外传吗？**
只写插件自己的本地 JSON 账本，没有远端服务。

**Q：必须在 Windows 上用吗？**
插件本身跨平台，路径与目录都由 DSH 配置决定；本项目主要在 Windows + DSH Web Profile 下实机验收。

**Q：升级后要重启宿主吗？**
不用。改完重新 `npm run build`，在插件管理里关闭再启用即可热重载。

---

## 开发

```bash
npm run build   # src/client/*.js -> client.js
npm run check   # Host / Client / 测试全量语法校验
npm test        # 状态机、账本并发、清理、上下文预算、Mock-Host 集成
```

目录速览：

```text
index.js          # Host 插件入口：插槽注册、工具挂载、上下文注入
src/tools.js      # 主秘书的 15 个工具（仅专属秘书会话可调）
src/ledger.js     # 原子落盘 JSON 账本 + 乐观锁
src/reducer.js    # 统一状态机（单栈规则、证据门控）
src/workers.js    # Worker 生命周期、交账工具、熔断、原地换模
src/notifier.js   # 分情况通知调度与持久化汇报信箱
src/context.js    # 有界上下文投影（压在小预算内）
src/client/       # 前端视图、像素殿渲染与布局
test/             # 单元测试 + Mock-Host 集成测试
```

---

## License

[MIT](./LICENSE) © 2026 InkReturn

灵感参考：[deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)
