# dsh-neige（内阁 · 御书房 / 总经办）

> **Neige (内阁)** — A Chief-of-Staff multi-project orchestration workbench for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh).  
> **单一指挥面，隔离执行面**：为一个人同时推进多个并行项目而设计——把底层多个并发 Session Worker 的运行折叠成前台“一件事一件事”的有序拍板、清栈与推进。

---

## 核心理念

当你同时维护多个仓库、需求与后台任务时，直接手管十几个会话很快会失控。`dsh-neige` 引入一层**唯一专属主秘书（首辅 / 秘书）**：

- **你只和一位秘书对话**：在工作台内嵌的原生 DSH 对话框里口述目标、拍板选项、验收交付；秘书只做统筹调度与汇报，绝不亲自下场扫仓干重活。
- **重活全部隔离到独立后台 Session Worker**：每个任务在目标业务目录（及独立 Worktree）中启动由宿主 `sessionController` 持久托管的独立会话，插件热重载不杀 Worker、普通会话零污染。
- **单待办栈逐项清零**：需要你拍板、确认拆分、验收或整单终签的事项统一进入右侧「待办栈 / 待批案头」，支持一键「推进 #1」或卡片级直操作，秘书在话题自然收口时也会主动提醒你把 `#1` 逐项清完。
- **分情况团队通知 + 结构化汇报信箱**：Worker 完赛、抛问题、触发熔断或需跨 Worker 协同/交接时，以 DSH 原生 `team-message` 折叠通知条呈报（绝不冒充用户对话气泡），并在用户对话中/弹窗等待时不打断、不刷屏；完整结构化状态随时可由 `neige_check_notifications` 与 `neige_inspect_run` 拉取。

---

## 主要能力（v0.5.0）

| 模块 | 能力摘要 |
| :--- | :--- |
| **双人格工作台** | 内置「朝堂 · 御书房（首辅 / 待批案头 / 办差）」与「现代公司 · 总经办（秘书 / 待办栈 / 编队）」两套文案风格，随时在 DSH 设置页切换 |
| **嵌入式原生对话** | 复用 DSH 原生 `conversation.content` 槽位，自带独立中转工作区，不侵入业务代码仓；支持重置会话并自动由新秘书读取承接旧会话成果 |
| **右侧常驻待办栈** | 顶部「推进 #1」一键拉起秘书清栈；支持拖拽排序、项目/类型/多标签筛选、需求「整单通过 / 确认拆分」、任务「标完成 / 交秘书接手」、批量「稍后再看」 |
| **并发 Worker 编队** | 独立业务目录会话、热/冷遥测分离（SSE 实时流无磁盘写放大）、步数上限与周期工具死循环硬熔断、原地无损换模续跑（`neige_switch_run_model` / 看板一键批量换模） |
| **原生问询收编** | 截获后台 Worker 的 `ask_user_question` 并持久化为待决卡点，经秘书按你的节奏转呈后原路回填，无需切进 Worker 会话 |
| **自由标签与直属任务** | 任务无需强制建项目即可一步直派；支持项目/需求/任务自由标签继承与联合筛选 |
| **证据门控与三档清理** | 验收强校验本轮实证（旧轮证据不抵扣新轮）；一档安全归档已结项与历史异常、二档清理静置待办与异常留痕（需确认）、三档清理已合并旧 Worktree 引用（需确认），硬保护运行中与栈内事项 |
| **零依赖构建与热重载** | 纯 ESM Host + 零第三方依赖 Client 打包（`scripts/build-client.mjs`）；支持通过 DSH `plugin_manager` 热重载生效，无需重启宿主 |

---

## 目录结构

```text
dsh-neige/
├── index.js                 # DSH Host 插件入口（作用域隔离、13 个主秘书工具、三层有界上下文）
├── client.js                # 零依赖打包产物（由 npm run build 生成）
├── cordis.patch.yml         # DSH Bundle 配置补丁
├── icon.png                 # 插件图标
├── locale/                  # 中英文国际化词表（zh.json / en.json）
├── scripts/
│   ├── build-client.mjs     # 组装 src/client/*.js -> client.js
│   └── check.mjs            # 全量 ESM 语法静态校验
├── src/
│   ├── contract.js          # 状态枚举、称谓预设、API 契约与校验
│   ├── ledger.js            # 原子落盘 JSON 账本、乐观锁与内置体验数据种子
│   ├── reducer.js           # 33 动作统一状态机、单栈规则与证据门控
│   ├── cleanup.js           # 三档清理预览与执行引擎
│   ├── context.js           # ≤3600 字符三层有界秘书上下文投影
│   ├── secretary.js         # 专属秘书根会话管理、中转目录与重置交接
│   ├── notifier.js          # 分情况团队通知调度（team-message/notice）与持久化汇报信箱
│   ├── workers.js           # 持久宿主 Worker 管理器、scoped 交账工具、防跑飞熔断、原地换模
│   ├── tools.js             # 主秘书工具集（仅专属秘书根会话可调用）
│   ├── api.js               # 同源 HTTP/SSE API（/api/neige/*）
│   └── client/              # 前端视图（api / styles / components / pixel-layout / pixel-renderer / pixel-world / views / entry）
├── test/
│   ├── ledger.test.js       # 状态机、账本并发、清理与上下文预算单元测试
│   └── runtime.test.js      # Mock-Host 集成测试（Worker、熔断、通知、换模、工具隔离）
├── SPEC.md                  # 产品与契约规范
├── MODEL-STRATEGY.md        # 模型策略与 requested/bound/observed 三层事实链
└── HOST-BOUNDARIES.md       # DSH 0.2.2-rc.3 宿主接口边界核验记录
```

---

## 环境要求与安装

- **Node.js**：`>= 22`
- **DeepSeek Harness**：`>= 0.2.2-rc.1 < 0.3.0`（Web Profile）

### 方式一：本地链接安装到 DSH Web Profile

1. 克隆仓库并构建校验：

```bash
git clone https://github.com/InkReturn/dsh-neige.git
cd dsh-neige
npm run build
npm run check
npm test
```

2. 将本仓库链接到你的 DSH Profile（例如 `~/.dsh/profiles/web/package.json`）：

```json
{
  "dependencies": {
    "@local/dsh-neige": "link:/absolute/path/to/dsh-neige"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@local/dsh-neige"
      ]
    }
  }
}
```

3. 在 profile 目录执行 `pnpm install`，通过 DSH 插件管理器启用 `@local/dsh-neige` 即可在左侧栏看到「御书房 / 总经办」入口，并在 DSH 设置页配置风格、自动通知与中转工作区目录。

---

## 开发与验证

```bash
# 重新打包前端 client.js
npm run build

# 全量语法检查（Host + Client + Tests）
npm run check

# 运行全部单元测试与 Mock-Host 集成测试
npm test
```

修改源码并构建后，无需重启 DSH 宿主，在插件管理中关闭再启用 `@local/dsh-neige` 即可热重载生效（前端界面改动刷新浏览器页面即可）。

---

## 致谢与参考

- 灵感参考：[deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)

## License

[MIT](./LICENSE) © 2026 InkReturn
