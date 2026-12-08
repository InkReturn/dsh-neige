# dsh-neige (Cabinet)

[![version](https://img.shields.io/badge/version-0.5.0-informational)](./package.json)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](./package.json)
[![dsh](https://img.shields.io/badge/DSH-0.2.2--rc.1%20~%200.3.0-orange)](./package.json)

English · [中文](./README.md)

A plugin for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/dsh) that gives you a **chief of staff who only commands, never does the heavy lifting** — real work goes to isolated background Worker sessions.

---

## The problem it solves

You push a project forward in one DSH session. At some point you need to run the tests, scan the repo, or write docs. Doing that inline floods the conversation with tool output, evicts earlier decisions, and locks the session for minutes. So you open a few more sessions — and end up with a dozen tabs, no idea which one is running, which one finished, and which one is waiting on you.

dsh-neige splits the work into two layers:

- **One layer only schedules.** A chief-of-staff agent lives in your main session. It reads the ledger, splits tasks, dispatches them, tracks progress, and brings results and open decisions back to you. It does not scan repos, edit code, or run tests itself.
- **One layer only executes.** Each task runs as an **independent background Worker session** in the target business directory, hosted by the DSH `sessionController`, with its own context and its own instructions. When it finishes or stalls, the outcome flows back into the ledger.
- **You decide.** Acceptance, redirection, model switching, and stop-loss are decisions you make in the same chat; the chief of staff turns them into instructions for the Worker.

You always face one conversation at a time; several Workers can run in parallel behind it.

---

## Features

- **Dispatch → accept → decide loop**: `neige_dispatch_task` to hand out work, `neige_check_notifications` for reports, `neige_inspect_run` for details, `neige_verify_task` to accept or send back (which re-dispatches automatically).
- **Evidence-gated acceptance**: code tasks default to `requireEvidenceForCode`; evidence from a previous turn never counts for this one.
- **Model strategy and failover**: named strategies with scenario tiers (light scan / coding / deep reasoning / vision), per-project bindings and a fallback chain. When a Worker runs out of quota or errors, `neige_switch_run_model` switches the model **in place and resumes** with its context intact — without touching the global default.
- **Runaway guards**: per-turn step cap, same-tool repeat cap, and cyclic-tool repeat cap. Hitting any of them hard-stops the Worker and parks it in the stack instead of burning tokens in a loop.
- **Concurrent fleet**: 4 Workers in parallel by default; same-directory conflicts are blocked by default; subagents can be disabled.
- **Native question capture**: if a Worker calls `ask_user_question`, the host intercepts it into a persisted pending decision, surfaces it on your schedule, and posts your answer back — no need to open the Worker session.
- **Cross-Worker coordination**: when two Workers need to agree on an interface or hand off, the chief of staff forwards the request instead of you copy-pasting context.
- **Pixel office**: the fleet is drawn as a small pixel-art office — who is at their desk, who is done, who is stuck. The secretary animates to signal "needs a word".
- **Processing stack (WIP = 1)**: everything that needs your hand (decisions, split confirmations, acceptance, final sign-off) queues up and is presented one item at a time; batch "later" and three-tier cleanup included.
- **No third-party runtime dependencies**: pure ESM host, client bundled into a single `client.js` by `scripts/build-client.mjs`.

---

## Quick start

**Requirements**: Node.js `>= 22`, DSH `>= 0.2.2-rc.1 < 0.3.0` (Web profile).

### 1. Clone and self-check

```bash
git clone https://github.com/InkReturn/dsh-neige.git
cd dsh-neige
npm run build     # build client.js
npm run check     # full ESM syntax check
npm test          # unit tests + Mock-Host integration tests
```

### 2. Link into your DSH profile

In `~/.dsh/profiles/web/package.json`:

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

Then run `pnpm install` in the profile directory.

### 3. Enable it

Enable `@local/dsh-neige` in the DSH plugin manager. The "Cabinet" entry shows up in the sidebar and the processing stack appears in the chat view. Configure the secretary's tone (imperial court / modern company), notification policy, and relay workspace in settings.

After changing source, run `npm run build` again and toggle the plugin off/on in the plugin manager — that hot-reloads it, no host restart. Client-only changes just need a browser refresh.

### 4. Minimal example

You talk; the chief of staff turns it into ledger state and Workers:

> **You**: Check `D:/work/api` for obvious problems in the auth middleware and give me a conclusion.
>
> **Chief of staff**: Task registered and dispatched to a background Worker in its own session on `D:/work/api`; output goes to the stack. *( `neige_dispatch_task` )*
>
> **You**: Also change the login copy on the homepage to "Password login" — you do that too.
>
> **Chief of staff**: That is a code change, so it needs a repo path and acceptance criteria; it is parked in your stack until you add them. *( `neige_manage_task` )*
>
> *— the Worker finishes —*
>
> **Chief of staff**: Review done, three findings: ①… ②… ③…. Evidence is in run #12, now at stack #1 — accept or send back?
>
> **You**: Accept. Open a separate task to fix ②.
>
> **Chief of staff**: Run #12 accepted; new task created and dispatched. *( `neige_verify_task` → `neige_dispatch_task` )*

Decisions always stay with the human: "dispatched", "delivered", and "verified" are never reported as "done".

---

## Screenshots

<!-- TODO: replace with three real screenshots / GIFs:
     1) chat view + right-side stack (docs/assets/screenshots/desk.png)
     2) pixel office fleet view (docs/assets/screenshots/pixel-office.gif)
     3) fleet list: model / tokens / steps / context bar (docs/assets/screenshots/fleet.png)
-->

Secretary sprite used by the pixel office (12 frames, driven by state):

![Secretary sprite sheet](./assets/pixel/modern-secretary-full.png)

---

## Architecture

```mermaid
flowchart LR
  U[You] -->|goal / decisions / acceptance| C[Main session · chief of staff]
  C -->|dispatch · steer · switch model · abort| L[(Structured ledger<br/>neige-ledger.json)]
  C -->|neige_dispatch_task| W1[Worker session A<br/>business dir / worktree]
  C -->|neige_dispatch_task| W2[Worker session B<br/>business dir / worktree]
  W1 -->|done / blocker / circuit break| L
  W2 -->|done / blocker / circuit break| L
  L -->|stack · inbox| C
  C -->|one item at a time| U
```

- The **ledger is the source of truth**; chat is the command layer, views are read-only projections.
- `decided / pending delivery / delivered / resumed / verified` are distinct facts, never collapsed into "done".
- Model facts are recorded as `requested / bound / observed`; unobserved stays unknown. See [MODEL-STRATEGY.md](./MODEL-STRATEGY.md).
- Host interface boundaries: [HOST-BOUNDARIES.md](./HOST-BOUNDARIES.md). Product spec: [SPEC.md](./SPEC.md).

---

## Configuration

The ledger is a local JSON file, by default `dshHomePath('neige-ledger.json')` injected by [cordis.patch.yml](./cordis.patch.yml). Everything else is configured in DSH settings and applies immediately.

### Model strategy

| Field | Purpose |
| :--- | :--- |
| `strategies` | Named strategy library; one strategy = an ordered set of candidate routes (`provider/model`, optional `effort`) |
| `tiers` | Scenario tiers: `light`, `coding`, `reasoning`, `vision` |
| `fallbackChain` | Ordered fallback when a model is unavailable |
| `projectBindings` / `projectOverrides` | Per-project strategy binding or override |

### Worker guards

| Parameter | Default | Meaning |
| :--- | :--- | :--- |
| `maxConcurrent` | `4` | Max parallel Workers |
| `maxStepsPerTurn` | `120` | Per-turn step cap before circuit break (10–500) |
| `singleToolRepeatLimit` | `15` | Max consecutive calls of the same tool |
| `cycleToolRepeatRounds` | `6` | Max rounds of a repeating cyclic tool |
| `cwdConflictPolicy` | `block` | Same-directory conflict policy |
| `recoveryPolicy` | `auto_fallback` | Post-interrupt recovery (auto-fallback within the strategy, then hand to the chief of staff) |
| `requireEvidenceForCode` | `true` | Code tasks require this-turn evidence |
| `allowSubagents` | `true` | Whether Workers may spawn subagents |

### Misc

- **Secretary tone**: imperial court or modern company — purely cosmetic wording.
- **Notification policy**: folded team messages, 5s debounce, 60s unread cooldown; never interrupts while you are typing or answering a dialog, backlog is flushed after your next message.

---

## FAQ

**How is this different from opening several DSH sessions?**
With several sessions you are the one remembering what each is doing and who is waiting on you. dsh-neige externalises that into a ledger and a fleet view, and queues everything that needs your decision into one stack.

**Do Workers pollute my main context?**
No. Workers are separate sessions in separate directories and are excluded from the chief of staff's context injection, which only sees ledger summaries and the top stack item.

**Does the chief of staff edit code itself?**
No. Its tool surface is dispatch and reporting; heavy work can only go out through `neige_dispatch_task`. Code changes require your acceptance and, by default, current-turn evidence.

**What if a Worker stalls, runs out of quota, or errors?**
Hitting a step/repeat cap circuit-breaks it into the stack. Quota or error interrupts can be resumed in place with another model (`neige_switch_run_model`), or aborted and re-dispatched.

**Where is data stored?**
Only in the plugin's local JSON ledger. No remote service.

**Windows only?**
The plugin is cross-platform; paths come from DSH configuration. Development and acceptance happen mainly on Windows with the DSH Web profile.

**Do I need to restart the host after upgrading?**
No. Rebuild, then toggle the plugin off/on.

---

## Development

```bash
npm run build   # src/client/*.js -> client.js
npm run check   # Host / Client / tests syntax check
npm test        # state machine, ledger concurrency, cleanup, context budget, Mock-Host integration
```

```text
index.js          # host entry: slots, tool mounting, context injection
src/tools.js      # the 15 chief-of-staff tools (only callable from the dedicated session)
src/ledger.js     # atomic JSON ledger with optimistic locking
src/reducer.js    # state machine (single-stack rule, evidence gate)
src/workers.js    # worker lifecycle, handoff tools, circuit breakers, in-place model switch
src/notifier.js   # notification scheduling and persisted inbox
src/context.js    # bounded context projection
src/client/       # views, pixel-office layout and renderer
test/             # unit tests + Mock-Host integration tests
```

---

## License

[MIT](./LICENSE) © 2026 InkReturn

Inspired by [deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)
