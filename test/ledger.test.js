/**
 * 内阁核心账本全量单测：node:test + node:assert/strict，临时目录原子持久化与全部核心反例回归。
 * 覆盖：空账本/演示种子、原子落盘重读、版本冲突、幂等键、栈操作、纯账本改约、证据门控、
 * 旧 Run 证据隔离、同 cwd 并发护栏、命令失败重试、启动对账、三档清理硬保护、上下文字符预算。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { API_ACTIONS, localDateIso } from '../src/contract.js';
import { createEmptyState, createDemoSeedState, createLedgerStore } from '../src/ledger.js';
import {
  uid, recordChange, isStackEligible, syncStack, stackMeta, canAcceptTask, applyAction,
  recordWorkerDecision, recordWorkerEvidence, recordWorkerProgress, recordWorkerScopeExceeded,
  updateCommandDelivery, reconcileRunningRuns,
} from '../src/reducer.js';
import { computeCleanupPreview, applyCleanup } from '../src/cleanup.js';
import { buildSecretaryContext } from '../src/context.js';

// =========================================================================
// 测试辅助
// =========================================================================

/**
 * 创建一次性临时目录（每个 store 测试独立，互不污染）。
 * @returns {string} 临时目录绝对路径。
 */
function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'neige-test-'));
}

/**
 * 构造最小可验收场景：1 项目 + 1 工作区 + 1 todo 任务（含 1 条验收标准）。
 * @param {object} [state] 目标账本（缺省新建空账本）。
 * @returns {{state:object,proj:object,ws:object,task:object}} 场景实体引用。
 */
function miniScenario(state = createEmptyState()) {
  // 1. 建项目与工作区。
  const proj = applyAction(state, 'project.create', { name: '测试项目', short: '测试' }).data;
  const ws = applyAction(state, 'workspace.upsert', { name: '测试仓', basePath: 'D:/tmp/test-repo', defaultWorktree: 'main' }).data;
  applyAction(state, 'project.update', { projectId: proj.id, workspaceIds: [ws.id] });
  // 2. 建 todo 任务（绑定工作区与分支，验收标准 1 条）。
  const task = applyAction(state, 'task.create', {
    projectId: proj.id, title: '修复登录重试', desc: '登录失败后自动重试 3 次',
    workspaceId: ws.id, worktreeBranch: 'fix-login-retry', acceptance: ['单测全绿'],
  }).data;
  return { state, proj, ws, task };
}

/**
 * 给任务补一条本轮证据（绑定最近一次 Run）。
 * @param {object} state 账本状态。
 * @param {string} taskId 任务 ID。
 * @param {string} criterion 验收标准原文。
 * @returns {object} 新增证据实体。
 */
function supplyOne(state, taskId, criterion) {
  return applyAction(state, 'task.supplyEvidence', {
    taskId, evidence: [{ criterion, title: `证据：${criterion}`, kind: 'test', source: 'worker' }],
  }).data.evidence[0];
}

// =========================================================================
// 1. 空账本与演示种子
// =========================================================================

test('createEmptyState 返回契约规定的干净空账本', () => {
  const s = createEmptyState();
  assert.equal(s.version, 1);
  assert.equal(s.nextId, 100);
  assert.equal(s.today, localDateIso());
  assert.equal(s.settings.persona, 'emperor');
  assert.equal(s.settings.workspacePath, '');
  assert.equal(s.settings.autoNotify, true);
  assert.equal(s.settings.pixelWorld, true);
  assert.equal(s.settings.demoMode, false);
  assert.equal(s.settings.modelPolicy.workerDefault, null);
  assert.deepEqual(s.settings.modelPolicy.fallbackChain, []);
  assert.equal(s.settings.workerPolicy.maxConcurrent, 4);
  assert.equal(s.settings.workerPolicy.recoveryPolicy, 'auto_fallback');
  for (const k of ['projects', 'workspaces', 'requirements', 'tasks', 'runs', 'decisions', 'commands', 'evidence', 'verifications', 'events', 'recentChanges', 'stackOrder', 'laterOrder']) {
    assert.deepEqual(s[k], [], `${k} 应为空数组`);
  }
  assert.equal(s.p0Banner, null);
  assert.deepEqual(s.idempotencyKeys, {});
});

test('createDemoSeedState 高数量演示：7 项目 / 14 栈 / 16 Run / 12 Subagent，全部 simulated', () => {
  const s = createDemoSeedState();
  assert.equal(s.projects.length, 7);
  assert.equal(s.stackOrder.length, 14);
  assert.equal(s.runs.length, 16);
  const subCount = s.runs.reduce((n, r) => n + (r.subagents?.length || 0), 0);
  assert.equal(subCount, 12);
  assert.equal(s.settings.demoMode, true);
  // 所有模拟 Run 必须带 simulated:true，绝不冒充真实执行。
  assert.ok(s.runs.every(r => r.simulated === true), '全部 Run 必须 simulated:true');
  // 栈顺序与资格一致（syncStack 不改变已排好的 14 条）。
  syncStack(s);
  assert.equal(s.stackOrder.length, 14);
  assert.equal(s.stackOrder[0].id, 't-merge');
  // 演示数据保留真实结构字段：cwd/attempt/acceptance/slices。
  assert.ok(s.runs.every(r => 'attempt' in r && 'cwd' in r && 'workerPresence' in r));
  assert.ok(s.tasks.every(t => Array.isArray(t.acceptance)));
  assert.ok(s.requirements.every(r => Array.isArray(r.slices)));
});

// =========================================================================
// 2. 原子持久化与 store 生命周期
// =========================================================================

test('store.load 文件不存在时初始化空账本并落盘，重读一致', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'nested', 'ledger.json');
  const store = createLedgerStore(file);
  await store.load();
  assert.ok(fs.existsSync(file), '父目录应自动创建且文件落盘');
  assert.equal(store.getState().version, 1);
  // 变更一次后重新 load，验证原子持久化重读。
  await store.mutate(s => applyAction(s, 'project.create', { name: '持久化项目' }));
  const store2 = createLedgerStore(file);
  await store2.load();
  assert.equal(store2.getState().projects.length, 1);
  assert.equal(store2.getState().projects[0].name, '持久化项目');
  assert.equal(store2.getState().version, 2);
  await store.dispose();
  await store2.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store.mutate 串行写链：并发 20 次变更版本号精确递增且无丢失', async () => {
  const dir = tmpDir();
  const store = createLedgerStore(path.join(dir, 'ledger.json'));
  await store.load();
  await Promise.all(Array.from({ length: 20 }, (_, i) =>
    store.mutate(s => applyAction(s, 'project.create', { name: `并发项目${i}` }))));
  assert.equal(store.getState().version, 21);
  assert.equal(store.getState().projects.length, 20);
  // 磁盘重读核对最终一致。
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'ledger.json'), 'utf8'));
  assert.equal(onDisk.projects.length, 20);
  assert.equal(onDisk.version, 21);
  await store.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store.mutate 乐观锁：expectedVersion 不匹配抛 VERSION_CONFLICT 且内存不脏写', async () => {
  const dir = tmpDir();
  const store = createLedgerStore(path.join(dir, 'ledger.json'));
  await store.load();
  await store.mutate(s => applyAction(s, 'project.create', { name: '甲' }));
  assert.equal(store.getState().version, 2);
  await assert.rejects(
    store.mutate(s => applyAction(s, 'project.create', { name: '乙' }), { expectedVersion: 1 }),
    err => err.code === 'VERSION_CONFLICT',
  );
  assert.equal(store.getState().projects.length, 1, '冲突后不得写入');
  assert.equal(store.getState().version, 2);
  // 正确版本号可通过。
  await store.mutate(s => applyAction(s, 'project.create', { name: '丙' }), { expectedVersion: 2 });
  assert.equal(store.getState().version, 3);
  await store.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store.mutate 幂等键：重放直接返回原结果不重复执行，仅保留最近 200 条', async () => {
  const dir = tmpDir();
  const store = createLedgerStore(path.join(dir, 'ledger.json'));
  await store.load();
  const r1 = await store.mutate(s => applyAction(s, 'project.create', { name: '幂等项目' }), { idempotencyKey: 'k-1' });
  const r2 = await store.mutate(s => applyAction(s, 'project.create', { name: '幂等项目' }), { idempotencyKey: 'k-1' });
  assert.equal(r2.replayed, true);
  assert.deepEqual(r2.result.data.id, r1.result.data.id);
  assert.equal(store.getState().projects.length, 1, '重放不得重复建项目');
  assert.equal(store.getState().version, 2, '重放不得递增版本');
  // 灌入 250 个不同键，验证裁剪到 200。
  for (let i = 0; i < 250; i += 1) {
    await store.mutate(s => { s.nextId += 0; }, { idempotencyKey: `bulk-${i}` });
  }
  const keys = Object.keys(store.getState().idempotencyKeys);
  assert.ok(keys.length <= 200, `幂等键应 <= 200，实际 ${keys.length}`);
  assert.ok(!keys.includes('k-1'), '最旧的键应被淘汰');
  assert.ok(keys.includes('bulk-249'), '最新的键应保留');
  await store.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store.mutate mutator 抛错时内存回滚且不落盘', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'ledger.json');
  const store = createLedgerStore(file);
  await store.load();
  await store.mutate(s => applyAction(s, 'project.create', { name: '回滚前' }));
  const diskBefore = fs.readFileSync(file, 'utf8');
  await assert.rejects(store.mutate(s => {
    applyAction(s, 'project.create', { name: '脏写' });
    throw new Error('模拟中途失败');
  }));
  assert.equal(store.getState().projects.length, 1, '异常后内存必须回滚');
  assert.equal(store.getState().version, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), diskBefore, '异常后磁盘不得变化');
  await store.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store.subscribe 通知与取消；dispose 后拒绝新变更', async () => {
  const dir = tmpDir();
  const store = createLedgerStore(path.join(dir, 'ledger.json'));
  await store.load();
  let calls = 0;
  let lastSnapshot = null;
  const unsub = store.subscribe(snap => { calls += 1; lastSnapshot = snap; });
  await store.mutate(s => applyAction(s, 'project.create', { name: '订阅项目' }));
  assert.equal(calls, 1);
  assert.equal(lastSnapshot.metrics.projectCount, 1);
  assert.ok(typeof lastSnapshot.contextPreview === 'string');
  unsub();
  await store.mutate(s => applyAction(s, 'project.create', { name: '取消后' }));
  assert.equal(calls, 1, '取消订阅后不再通知');
  // 异常订阅者不阻断主流程。
  store.subscribe(() => { throw new Error('订阅者崩溃'); });
  await store.mutate(s => applyAction(s, 'project.create', { name: '仍成功' }));
  assert.equal(store.getState().projects.length, 3);
  await store.dispose();
  await assert.rejects(store.mutate(s => s), /dispose/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store.getSnapshot 含 stackMetaByKey/metrics/contextPreview 与 extras 透传', async () => {
  const dir = tmpDir();
  const store = createLedgerStore(path.join(dir, 'ledger.json'), { initialState: createDemoSeedState() });
  await store.load();
  const snap = store.getSnapshot({ hostWorkspaces: [{ name: 'ws' }], modelCatalog: [{ id: 'm' }], activeSessionId: 'sess-1' });
  assert.equal(Object.keys(snap.stackMetaByKey).length, 14);
  assert.equal(snap.stackMetaByKey['task:t-merge'].badge, '待定夺');
  assert.equal(snap.metrics.stackCount, 14);
  assert.equal(snap.metrics.runningCount, 4);
  assert.equal(snap.metrics.projectCount, 7);
  assert.ok(snap.metrics.overdueCount >= 1, '演示数据含逾期项');
  assert.ok(snap.metrics.followUpCount >= 1, '演示数据含外部回访');
  assert.ok(snap.contextPreview.length <= 3600);
  assert.deepEqual(snap.hostWorkspaces, [{ name: 'ws' }]);
  assert.deepEqual(snap.modelCatalog, [{ id: 'm' }]);
  assert.equal(snap.activeSessionId, 'sess-1');
  // extras 缺省兜底。
  const bare = store.getSnapshot();
  assert.deepEqual(bare.hostWorkspaces, []);
  assert.equal(bare.activeSessionId, null);
  await store.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store.load 规范化缺失字段的旧文件', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'ledger.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, projects: [{ id: 'p1', name: '旧项目', short: '旧', workspaceIds: [], status: 'active', ageDays: 0, policy: '' }] }), 'utf8');
  const store = createLedgerStore(file);
  await store.load();
  const s = store.getState();
  assert.deepEqual(s.tasks, []);
  assert.deepEqual(s.stackOrder, []);
  assert.equal(s.settings.persona, 'emperor');
  assert.equal(s.settings.workspacePath, '');
  assert.equal(s.settings.autoNotify, true);
  assert.equal(s.settings.pixelWorld, true);
  assert.equal(s.settings.demoMode, false);
  assert.equal(s.settings.modelPolicy.workerDefault, null);
  assert.equal(s.settings.workerPolicy.maxConcurrent, 4);
  assert.equal(s.nextId, 100);
  assert.deepEqual(s.idempotencyKeys, {});
  await store.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

// =========================================================================
// 3. 处理栈：资格 / 同步 / 拖拽 / 置顶 / 稍后再看 / 捞回
// =========================================================================

test('isStackEligible 与 syncStack：新异常压栈尾、已结项弹出、用户顺序绝不重洗', () => {
  const { state, task } = miniScenario();
  // todo 不入栈。
  assert.equal(isStackEligible(state, { kind: 'task', id: task.id }), false);
  // 转 error 后自动入栈。
  task.status = 'error';
  syncStack(state);
  assert.deepEqual(state.stackOrder, [{ kind: 'task', id: task.id }]);
  // 第二个待办入栈尾，不打断栈顶。
  const t2 = applyAction(state, 'task.create', { projectId: state.projects[0].id, title: '第二件' }).data;
  t2.status = 'waiting_decision';
  syncStack(state);
  assert.equal(state.stackOrder[0].id, task.id);
  assert.equal(state.stackOrder[1].id, t2.id);
  // 手动重排后 syncStack 保持用户顺序。
  applyAction(state, 'stack.reorder', { fromKey: `task:${t2.id}`, toKey: `task:${task.id}` });
  assert.equal(state.stackOrder[0].id, t2.id);
  syncStack(state);
  assert.equal(state.stackOrder[0].id, t2.id, 'syncStack 绝不重洗用户顺序');
  // 已结项自动弹出；归档项不入栈。
  t2.status = 'done';
  syncStack(state);
  assert.equal(state.stackOrder.length, 1);
  task.archived = true;
  syncStack(state);
  assert.equal(state.stackOrder.length, 0);
});

test('stack.pushTop / moveBottom / moveToLater / restoreFromLater 全链路', () => {
  const s = createDemoSeedState();
  syncStack(s);
  // 置顶：把第 5 位提到 #1。
  applyAction(s, 'stack.pushTop', { kind: 'task', id: 't-guide' });
  assert.equal(s.stackOrder[0].id, 't-guide');
  assert.equal(s.stackOrder.length, 14);
  // 置底。
  applyAction(s, 'stack.moveBottom', { kind: 'task', id: 't-guide' });
  assert.equal(s.stackOrder[s.stackOrder.length - 1].id, 't-guide');
  // 批量移入稍后再看：不凭空消失。
  applyAction(s, 'stack.moveToLater', { keys: ['task:t-price', 'task:t-contract-sla'] });
  assert.equal(s.stackOrder.length, 12);
  assert.equal(s.laterOrder.length, 2);
  assert.ok(!s.stackOrder.some(r => r.id === 't-price'));
  // syncStack 不把稍后再看项捞回主栈。
  syncStack(s);
  assert.equal(s.stackOrder.length, 12);
  assert.equal(s.laterOrder.length, 2);
  // 捞回栈顶。
  applyAction(s, 'stack.restoreFromLater', { kind: 'task', id: 't-price' });
  assert.equal(s.stackOrder[0].id, 't-price');
  assert.equal(s.laterOrder.length, 1);
  // 稍后再看内已结项会被 syncStack 清掉（失效残留）。
  const price = s.tasks.find(t => t.id === 't-contract-sla');
  price.status = 'done';
  syncStack(s);
  assert.equal(s.laterOrder.length, 0);
});

test('stack.pushTop 把 todo 任务转 waiting_decision 并取消归档', () => {
  const { state, task } = miniScenario();
  task.archived = true;
  applyAction(state, 'stack.pushTop', { kind: 'task', id: task.id });
  assert.equal(task.archived, false);
  assert.equal(task.status, 'waiting_decision');
  assert.equal(state.stackOrder[0].id, task.id);
});

test('stackMeta 投影：异常/待补证/待验收/待定夺/需求分类正确', () => {
  const s = createDemoSeedState();
  syncStack(s);
  assert.equal(stackMeta(s, { kind: 'task', id: 't-seo-crash' }).type, 'error');
  assert.equal(stackMeta(s, { kind: 'task', id: 't-shop-delivery-fail' }).badge, '指令未送达');
  assert.equal(stackMeta(s, { kind: 'task', id: 't-edu-gap' }).badge, '待补证据');
  assert.equal(stackMeta(s, { kind: 'task', id: 't-guide' }).badge, '待验收');
  assert.equal(stackMeta(s, { kind: 'task', id: 't-merge' }).type, 'decision');
  assert.equal(stackMeta(s, { kind: 'requirement', id: 'req-honeypot' }).badge, '待拆分');
  assert.equal(stackMeta(s, { kind: 'requirement', id: 'req-checkout' }).badge, '整单验收');
  // 逾期原因出现在 reason 中。
  assert.match(stackMeta(s, { kind: 'task', id: 't-overseas' }).reason, /逾期/);
});

// =========================================================================
// 4. 派发护栏：幂等防重 + 同 cwd 并发写冲突
// =========================================================================

test('task.dispatch 创建 paused Run + pending 命令并返回 worker.dispatch 副作用', () => {
  const { state, task } = miniScenario();
  const before = state.runs.length;
  const res = applyAction(state, 'task.dispatch', { taskId: task.id, modelOverride: 'demo-provider/reasoning-model' });
  assert.equal(res.sideEffect.type, 'worker.dispatch');
  assert.equal(res.sideEffect.taskId, task.id);
  assert.equal(res.sideEffect.modelOverride, 'demo-provider/reasoning-model');
  const run = state.runs[before];
  assert.equal(run.status, 'paused');
  assert.equal(run.workerPresence, 'unknown');
  assert.equal(run.simulated, false);
  assert.equal(run.cwd, 'D:/tmp/test-repo/.agents/worktrees/fix-login-retry');
  const cmd = state.commands.find(c => c.id === res.sideEffect.commandId);
  assert.equal(cmd.kind, 'dispatch');
  assert.equal(cmd.deliveryStatus, 'pending');
  assert.equal(task.status, 'todo', '投递未送达前不得伪造 running');
});

test('task.dispatch 幂等防重：已有活跃 Run 或 pending 命令时拒绝', () => {
  const { state, task } = miniScenario();
  applyAction(state, 'task.dispatch', { taskId: task.id });
  // 首次派发即产生 paused 活跃 Run + pending 命令，双重护栏均生效。
  assert.throws(() => applyAction(state, 'task.dispatch', { taskId: task.id }), /活跃执行|发送中指令/);
  // 非 todo 状态也拒绝。
  task.status = 'running';
  assert.throws(() => applyAction(state, 'task.dispatch', { taskId: task.id }), /不是待派发/);
});

test('task.dispatch 同 cwd 并发写冲突拦截；forceSerial:true 放行', () => {
  const { state, proj, ws, task } = miniScenario();
  // 第一个任务派发并送达 → running 占用 cwd。
  const r1 = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r1.sideEffect.commandId, 'delivered', { sessionId: 'live-1' });
  assert.equal(state.runs.find(r => r.id === r1.sideEffect.runId).status, 'running');
  // 第二个任务同工作区同分支 → 同 cwd，必须拦截。
  const t2 = applyAction(state, 'task.create', {
    projectId: proj.id, title: '并发改同一目录', workspaceId: ws.id, worktreeBranch: 'fix-login-retry',
  }).data;
  assert.throws(
    () => applyAction(state, 'task.dispatch', { taskId: t2.id }),
    err => err.code === 'CWD_CONFLICT' && /worktree|串行/.test(err.message),
  );
  // 换独立分支 → 不同 cwd，放行。
  const t3 = applyAction(state, 'task.create', {
    projectId: proj.id, title: '独立 worktree', workspaceId: ws.id, worktreeBranch: 'feat-other',
  }).data;
  const r3 = applyAction(state, 'task.dispatch', { taskId: t3.id });
  assert.equal(r3.ok, true);
  // forceSerial:true 显式串行 → 放行。
  const r2 = applyAction(state, 'task.dispatch', { taskId: t2.id, forceSerial: true });
  assert.equal(r2.ok, true);
});

// =========================================================================
// 5. 拍板三路：纯账本 / 原生问题回填 / Worker 命令
// =========================================================================

test('task.decide 纯账本改约：ledgerOnly 不创建 Run 与命令，直接弹出栈顶', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const runsBefore = s.runs.length;
  const cmdsBefore = s.commands.length;
  const res = applyAction(s, 'task.decide', { taskId: 't-price', choice: 'A', instruction: '年付口径' });
  assert.equal(res.sideEffect, undefined, '纯账本路不得有 Worker 副作用');
  assert.equal(s.runs.length, runsBefore);
  assert.equal(s.commands.length, cmdsBefore);
  assert.equal(s.tasks.find(t => t.id === 't-price').status, 'done');
  assert.ok(!s.stackOrder.some(r => r.id === 't-price'));
  assert.equal(s.decisions.find(d => d.id === 'd-price').status, 'decided');
});

test('task.decide 外部回访 A 案改约：转 waiting_external 并更新 followUpAt，不建 Worker', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const runsBefore = s.runs.length;
  const res = applyAction(s, 'task.decide', { taskId: 't-supplier-due', choice: 'A', followUpAt: '2026-12-03T09:00:00+08:00' });
  assert.equal(res.sideEffect, undefined);
  assert.equal(s.runs.length, runsBefore);
  const t = s.tasks.find(x => x.id === 't-supplier-due');
  assert.equal(t.status, 'waiting_external');
  assert.equal(t.followUpAt, '2026-12-03T09:00:00+08:00');
});

test('task.decide Worker 路：绑定活跃 paused Run 创建 decision 命令', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const res = applyAction(s, 'task.decide', { taskId: 't-merge', choice: 'B', instruction: '先样本库跑通' });
  assert.equal(res.sideEffect.type, 'worker.sendCommand');
  assert.equal(res.sideEffect.runId, 'r-merge-1', '应绑定既有活跃 Run 而非新建');
  assert.equal(res.sideEffect.choice, 'B');
  const cmd = s.commands.find(c => c.id === res.sideEffect.commandId);
  assert.equal(cmd.kind, 'decision');
  assert.deepEqual(cmd.payload, { choice: 'B', instruction: '先样本库跑通' });
});

test('task.decide 原生问题回填路：nativeQuestionCallId 存在时返回 answerQuestion 副作用', () => {
  const { state, task } = miniScenario();
  const runRes = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, runRes.sideEffect.commandId, 'delivered', { sessionId: 'sess-native' });
  recordWorkerDecision(state, {
    taskId: task.id, runId: runRes.sideEffect.runId, blocker: '需要选择重试策略',
    nativeQuestionCallId: 'call-42', nativeSessionId: 'sess-native', eventKey: 'evt-q-1',
  });
  const res = applyAction(state, 'task.decide', { taskId: task.id, choice: 'B', instruction: '指数退避' });
  assert.equal(res.sideEffect.type, 'worker.answerQuestion');
  assert.equal(res.sideEffect.callId, 'call-42');
  assert.equal(res.sideEffect.sessionId, 'sess-native');
  assert.equal(res.sideEffect.runId, runRes.sideEffect.runId);
  assert.equal(res.sideEffect.choice, 'B');
});

// =========================================================================
// 6. 验收证据门控：无证据拦截 / 旧 Run 证据不抵扣 / 打回开新 Run
// =========================================================================

test('canAcceptTask 无证据拦截；task.verify 通过抛 EVIDENCE_MISSING', () => {
  const { state, task } = miniScenario();
  const r = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r.sideEffect.commandId, 'delivered', { sessionId: 's1' });
  recordWorkerProgress(state, { runId: r.sideEffect.runId, completed: true });
  assert.equal(task.status, 'candidate_acceptance', '无证据完工必须拦截在待补证');
  const gate = canAcceptTask(state, task.id);
  assert.equal(gate.ok, false);
  assert.deepEqual(gate.missing, ['单测全绿']);
  assert.throws(
    () => applyAction(state, 'task.verify', { taskId: task.id, pass: true }),
    err => err.code === 'EVIDENCE_MISSING' && err.missing.includes('单测全绿'),
  );
  assert.equal(task.status, 'candidate_acceptance', '拦截后状态不得变化');
});

test('旧 Run 证据不抵扣新 Run：打回后必须补本轮证据才能验收', () => {
  const { state, task } = miniScenario();
  // 第 1 轮：派发→送达→补证据→验收通过前打回。
  const r1 = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r1.sideEffect.commandId, 'delivered', { sessionId: 's1' });
  supplyOne(state, task.id, '单测全绿');
  assert.equal(canAcceptTask(state, task.id).ok, true);
  const reject = applyAction(state, 'task.verify', { taskId: task.id, pass: false, reason: '重试间隔太短' });
  assert.equal(reject.sideEffect.type, 'worker.dispatch');
  const oldRun = state.runs.find(r => r.id === r1.sideEffect.runId);
  assert.equal(oldRun.status, 'failed', '旧 Run 保留为 failed 历史');
  const nextRun = state.runs.find(r => r.id === reject.sideEffect.runId);
  assert.equal(nextRun.attempt, 2);
  assert.equal(nextRun.predecessorRunId, oldRun.id);
  // 第 2 轮：旧证据仍在账本，但不得抵扣新 Run。
  const gate = canAcceptTask(state, task.id);
  assert.equal(gate.ok, false, '旧 Run 证据严禁抵扣新 Run');
  assert.deepEqual(gate.missing, ['单测全绿']);
  assert.throws(() => applyAction(state, 'task.verify', { taskId: task.id, pass: true }), /证据/);
  // 补本轮证据后才可验收。
  updateCommandDelivery(state, reject.sideEffect.commandId, 'delivered', { sessionId: 's2' });
  supplyOne(state, task.id, '单测全绿');
  assert.equal(canAcceptTask(state, task.id).ok, true);
  const pass = applyAction(state, 'task.verify', { taskId: task.id, pass: true });
  assert.equal(task.status, 'done');
  assert.equal(pass.data.verification.verdict, 'passed');
  assert.equal(pass.data.verification.runId, nextRun.id, 'Verification 必须绑定本轮 Run');
  assert.ok(!state.stackOrder.some(r => r.id === task.id));
});

test('task.verify 打回必须带 reason；通过后全切片完成自动结单，仅必过项完成转候验', () => {
  const s = createDemoSeedState();
  syncStack(s);
  // 打回无 reason 拒绝。
  assert.throws(() => applyAction(s, 'task.verify', { taskId: 't-guide', pass: false }), /原因/);
  // t-guide 是 req-guide 唯一切片且本轮证据齐备（r-guide-2），验收通过后需求自动整单结案并弹出处理栈。
  const gate = canAcceptTask(s, 't-guide');
  assert.equal(gate.ok, true, '演示数据 r-guide-2 证据应齐备');
  applyAction(s, 'task.verify', { taskId: 't-guide', pass: true });
  const req = s.requirements.find(r => r.id === 'req-guide');
  assert.equal(req.slices[0].status, 'passed');
  assert.equal(req.status, 'accepted', '全部切片均已逐项通过后需求自动整单结案');
  syncStack(s);
  assert.ok(!s.stackOrder.some(r => r.kind === 'requirement' && r.id === 'req-guide'), '已自动结案的需求不应滞留处理栈');

  // 若存在未通过的非必过切片，则全部必过切片通过后进入 candidate_acceptance 留待人工确认。
  const req2 = s.requirements.find(r => r.id === 'req-merge');
  req2.slices[1].critical = false;
  req2.slices[1].status = 'pending';
  const tMerge = s.tasks.find(t => t.id === 't-merge');
  tMerge.status = 'review';
  tMerge.acceptance = ['校验通过'];
  s.evidence.push({ id: 'ev-m-1', taskId: 't-merge', runId: 'r-merge-1', criterion: '校验通过', title: '实测通过', kind: 'test', source: 'worker' });
  applyAction(s, 'task.verify', { taskId: 't-merge', pass: true });
  assert.equal(req2.status, 'candidate_acceptance', '非必过切片未完成时应留候验待确认');
  syncStack(s);
  assert.ok(s.stackOrder.some(r => r.kind === 'requirement' && r.id === 'req-merge'), '候验需求应入栈');
});

test('task.supplyEvidence 拒绝无来源证据；齐备时 candidate_acceptance 转 review', () => {
  const s = createDemoSeedState();
  syncStack(s);
  // 无 source 拒绝。
  assert.throws(() => applyAction(s, 'task.supplyEvidence', {
    taskId: 't-edu-gap', evidence: [{ criterion: '提交测试站链接', title: '链接' }],
  }), /source/);
  // 补第一条：仍缺第二条，保持拦截。
  applyAction(s, 'task.supplyEvidence', {
    taskId: 't-edu-gap', evidence: [{ criterion: '提交测试站链接', title: 'https://test.example', kind: 'link', source: 'worker' }],
  });
  assert.equal(s.tasks.find(t => t.id === 't-edu-gap').status, 'candidate_acceptance');
  // 补齐第二条：转 review。
  applyAction(s, 'task.supplyEvidence', {
    taskId: 't-edu-gap', evidence: [{ criterion: '提交桌面与移动端截图', title: '双端截图', kind: 'screenshot', source: 'human' }],
  });
  assert.equal(s.tasks.find(t => t.id === 't-edu-gap').status, 'review');
});

// =========================================================================
// 7. 命令失败留栈顶 + 原地重试不建新 Run
// =========================================================================

test('updateCommandDelivery failed 标 error 留栈顶；command.retry 原地重发不建新 Run', () => {
  const { state, task } = miniScenario();
  const r = applyAction(state, 'task.dispatch', { taskId: task.id });
  const runId = r.sideEffect.runId;
  const cmdId = r.sideEffect.commandId;
  // 逐级证据分层：inbox_accepted → claimed → admitted 不得越级 running。
  updateCommandDelivery(state, cmdId, 'inbox_accepted', { messageId: 'm1' });
  assert.equal(task.status, 'todo');
  updateCommandDelivery(state, cmdId, 'claimed', { turn: 't1' });
  updateCommandDelivery(state, cmdId, 'admitted', {});
  assert.equal(state.runs.find(x => x.id === runId).status, 'paused', 'admitted 前不得伪造 running');
  // delivered → running + 弹栈。
  task.status = 'waiting_decision';
  syncStack(state);
  updateCommandDelivery(state, cmdId, 'delivered', { sessionId: 'live-x' });
  assert.equal(task.status, 'running');
  assert.equal(state.runs.find(x => x.id === runId).status, 'running');
  assert.equal(state.runs.find(x => x.id === runId).sessionId, 'live-x');
  assert.ok(!state.stackOrder.some(x => x.id === task.id));
  // failed → error 留栈顶。
  updateCommandDelivery(state, cmdId, 'failed', { error: '会话瞬断' });
  assert.equal(task.status, 'error');
  syncStack(state);
  assert.ok(state.stackOrder.some(x => x.id === task.id), '失败必须留在处理栈');
  assert.equal(stackMeta(state, { kind: 'task', id: task.id }).badge, '指令未送达');
  // 原地重试：attempt+1、pending、Run 数不变。
  const runsBefore = state.runs.length;
  const retry = applyAction(state, 'command.retry', { commandId: cmdId });
  assert.equal(retry.sideEffect.type, 'worker.sendCommand');
  assert.equal(retry.sideEffect.runId, runId, '重试必须复用原 Run');
  assert.equal(state.runs.length, runsBefore, '重试绝不新建 Run');
  const cmd = state.commands.find(c => c.id === cmdId);
  assert.equal(cmd.attempt, 2);
  assert.equal(cmd.deliveryStatus, 'pending');
  // 非 failed 命令不可重试。
  assert.throws(() => applyAction(state, 'command.retry', { commandId: cmdId }), /失败/);
  // 重试送达后恢复 running。
  updateCommandDelivery(state, cmdId, 'delivered', { sessionId: 'live-x' });
  assert.equal(task.status, 'running');
  assert.ok(cmd.deliveryLog.length >= 6, 'deliveryLog 应保留完整证据链');
});

test('演示种子 cmd-seed-fail 原地重试不建新 Run', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const runsBefore = s.runs.length;
  const res = applyAction(s, 'command.retry', { commandId: 'cmd-seed-fail' });
  assert.equal(res.sideEffect.runId, 'r-shop-fail-1');
  assert.equal(s.runs.length, runsBefore);
  assert.equal(s.commands.find(c => c.id === 'cmd-seed-fail').attempt, 2);
});

// =========================================================================
// 8. 异常重启 / steer / abort / promote
// =========================================================================

test('task.restartError 保留旧异常 Run 并创建后继 Run + retry 命令', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const runsBefore = s.runs.length;
  const res = applyAction(s, 'task.restartError', { taskId: 't-seo-crash', note: 'NODE_OPTIONS 加到 4G' });
  assert.equal(res.sideEffect.type, 'worker.dispatch');
  assert.equal(s.runs.length, runsBefore + 1);
  const oldRun = s.runs.find(r => r.id === 'r-seo-crash-1');
  assert.equal(oldRun.status, 'error', '旧异常 Run 必须保留');
  const newRun = s.runs.find(r => r.id === res.sideEffect.runId);
  assert.equal(newRun.predecessorRunId, 'r-seo-crash-1');
  assert.equal(newRun.attempt, 2);
  assert.match(newRun.prompt, /NODE_OPTIONS 加到 4G/);
  const cmd = s.commands.find(c => c.id === res.sideEffect.commandId);
  assert.equal(cmd.kind, 'retry');
  // 非异常态拒绝重启。
  assert.throws(() => applyAction(s, 'task.restartError', { taskId: 't-guide' }), /异常或中断/);
});

test('run.steer 仅 running 可追加；run.abort 中止后任务回退 todo', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const steer = applyAction(s, 'run.steer', { runId: 'r-seo-schema', text: '优先英文站' });
  assert.deepEqual(steer.sideEffect, { type: 'worker.steer', runId: 'r-seo-schema', text: '优先英文站' });
  assert.throws(() => applyAction(s, 'run.steer', { runId: 'r-merge-1', text: 'x' }), /运行中/);
  assert.throws(() => applyAction(s, 'run.steer', { runId: 'r-seo-schema', text: '  ' }), /不能为空/);
  const abort = applyAction(s, 'run.abort', { runId: 'r-seo-schema' });
  assert.deepEqual(abort.sideEffect, { type: 'worker.abort', runId: 'r-seo-schema' });
  assert.equal(s.runs.find(r => r.id === 'r-seo-schema').status, 'cancelled');
  assert.equal(s.tasks.find(t => t.id === 't-run-seo-schema').status, 'todo');
  assert.throws(() => applyAction(s, 'run.abort', { runId: 'r-seo-schema' }), /运行中/);
});

test('task.promote 原任务转 promoted 不伪造 done，新 shaping 需求入栈', () => {
  const { state, task } = miniScenario();
  const res = applyAction(state, 'task.promote', { taskId: task.id, title: '登录可靠性专项' });
  assert.equal(task.status, 'promoted');
  const req = res.data.requirement;
  assert.equal(req.status, 'shaping');
  assert.equal(req.promotedFromTaskId, task.id);
  syncStack(state);
  assert.ok(state.stackOrder.some(r => r.kind === 'requirement' && r.id === req.id));
  assert.throws(() => applyAction(state, 'task.promote', { taskId: task.id }), /升级/);
});

// =========================================================================
// 9. 需求拆分与整单验收
// =========================================================================

test('requirement.confirmShaping 生成 todo 子任务不自动派发，需求弹出栈', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const tasksBefore = s.tasks.length;
  const runsBefore = s.runs.length;
  const res = applyAction(s, 'requirement.confirmShaping', { requirementId: 'req-honeypot' });
  assert.equal(res.data.tasks.length, 3);
  assert.equal(s.tasks.length, tasksBefore + 3);
  assert.equal(s.runs.length, runsBefore, '确认拆分绝不自动派发');
  assert.ok(res.data.tasks.every(t => t.status === 'todo'));
  assert.equal(s.requirements.find(r => r.id === 'req-honeypot').status, 'in_progress');
  assert.ok(!s.stackOrder.some(r => r.kind === 'requirement' && r.id === 'req-honeypot'));
  // 非 shaping 拒绝。
  assert.throws(() => applyAction(s, 'requirement.confirmShaping', { requirementId: 'req-honeypot' }), /待拆分/);
});

test('requirement.verify 通过需全部 critical passed；退回必须带 reason', () => {
  const s = createDemoSeedState();
  syncStack(s);
  // req-checkout 全部 critical passed → 可通过。
  const pass = applyAction(s, 'requirement.verify', { requirementId: 'req-checkout', pass: true });
  assert.equal(pass.data.requirement.status, 'accepted');
  assert.equal(pass.data.verification.targetType, 'requirement');
  // req-merge 仍有 pending critical → 拒绝。
  assert.throws(() => applyAction(s, 'requirement.verify', { requirementId: 'req-merge', pass: true }), /必过验收项/);
  // 退回无 reason 拒绝；带 reason 转 in_progress。
  assert.throws(() => applyAction(s, 'requirement.verify', { requirementId: 'req-merge', pass: false }), /原因/);
  const back = applyAction(s, 'requirement.verify', { requirementId: 'req-merge', pass: false, reason: '报表偏差超标' });
  assert.equal(back.data.requirement.status, 'in_progress');
});

// =========================================================================
// 10. 项目删除防误删 / 任务删除守卫 / 时间编辑 / P0 / 设置
// =========================================================================

test('project.delete 必须 confirmName 逐字一致，级联清理关联记录', () => {
  const { state, proj, task } = miniScenario();
  applyAction(state, 'task.dispatch', { taskId: task.id });
  assert.throws(() => applyAction(state, 'project.delete', { projectId: proj.id, confirmName: '错误名' }), /拒绝删除/);
  assert.equal(state.projects.length, 1);
  const res = applyAction(state, 'project.delete', { projectId: proj.id, confirmName: '测试项目' });
  assert.equal(res.data.removedTasks, 1);
  assert.equal(state.projects.length, 0);
  assert.equal(state.tasks.length, 0);
  assert.equal(state.runs.length, 0);
  assert.equal(state.commands.length, 0);
});

test('task.delete 仅 todo/cancelled 可删；running 拒绝', () => {
  const { state, task } = miniScenario();
  const r = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r.sideEffect.commandId, 'delivered', { sessionId: 's' });
  assert.throws(() => applyAction(state, 'task.delete', { taskId: task.id }), /仅待派发或已取消/);
  applyAction(state, 'run.abort', { runId: r.sideEffect.runId });
  assert.equal(task.status, 'todo');
  applyAction(state, 'task.delete', { taskId: task.id });
  assert.equal(state.tasks.length, 0);
});

test('time.updateDates 手改截止与回访；settings.update 校验 persona 与策略落账', () => {
  const { state, task } = miniScenario();
  applyAction(state, 'time.updateDates', { kind: 'task', id: task.id, dueDate: '2026-12-10', followUpAt: '2026-12-09T09:00:00+08:00' });
  assert.equal(task.dueDate, '2026-12-10');
  assert.equal(task.followUpAt, '2026-12-09T09:00:00+08:00');
  applyAction(state, 'time.updateDates', { kind: 'task', id: task.id, dueDate: null, followUpAt: null });
  assert.equal(task.dueDate, null);
  assert.equal(task.followUpAt, null);
  applyAction(state, 'settings.update', { persona: 'chairman' });
  assert.equal(state.settings.persona, 'chairman');
  assert.throws(() => applyAction(state, 'settings.update', { persona: 'king' }), /emperor/);

  const s5 = applyAction(state, 'settings.update', {
    modelPolicy: {
      workerDefault: { provider: 'demo-provider', model: 'fast-model' },
      tiers: { reasoning: { provider: 'demo-provider', model: 'reasoning-model', effort: 'high' } },
      fallbackChain: [{ provider: 'demo-provider', model: 'flagship-model' }, { provider: 'demo-provider', model: 'flagship-model' }],
      guidanceText: '优先轻量模型',
    },
    workerPolicy: {
      maxConcurrent: 1,
      maxStepsPerTurn: 80,
      cwdConflictPolicy: 'worktree_hint',
      recoveryPolicy: 'auto_fallback',
      allowSubagents: false,
      extraPrompt: '禁止主动 git push',
    },
  });
  assert.equal(s5.data.modelPolicy.fallbackChain.length, 1, '转移链应自动去重');
  assert.equal(s5.data.modelPolicy.tiers.reasoning.effort, 'high');
  assert.equal(s5.data.workerPolicy.maxConcurrent, 1);
  assert.equal(s5.data.workerPolicy.allowSubagents, false);

  const ctxWithPolicy = buildSecretaryContext(state);
  assert.match(ctxWithPolicy, /4\. 当前模型与 Worker 策略/);
  assert.match(ctxWithPolicy, /reasoning=demo-provider\/reasoning-model\(high\)/);

  // 验证 maxConcurrent 并发上限拦截与 worktree_hint 冲突提示。
  const r1 = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r1.sideEffect.commandId, 'delivered', { sessionId: 's-1' });
  const t2 = applyAction(state, 'task.create', { title: '第二任务', cwd: 'D:/Dev/other' }).data;
  assert.throws(() => applyAction(state, 'task.dispatch', { taskId: t2.id }), /并发上限/);

  // 验证命名策略库、项目专属绑定双向同步与删项目级联清理。
  const pSpecial = applyAction(state, 'project.create', { name: '特殊重点项目' }).data;
  const s6 = applyAction(state, 'settings.update', {
    modelPolicy: {
      defaultStrategyId: 'strat-global',
      strategies: [
        {
          id: 'strat-global',
          name: '全局标准策略',
          mode: 'rules',
          rules: [{ id: 'r-ui', name: '前端改造', keywords: ['UI', '样式'], models: [{ provider: 'demo-provider', model: 'fast-model' }] }],
          defaultModels: [{ provider: 'demo-provider', model: 'reasoning-model', effort: 'high' }],
        },
        {
          id: 'strat-vip',
          name: '重点项目高精度策略',
          mode: 'fixed',
          defaultModels: [{ provider: 'demo-provider', model: 'flagship-model', effort: 'max' }],
          workerOverrides: { allowSubagents: false, recoveryPolicy: 'auto_fallback', extraPrompt: '重点项目严禁擅自改表' },
        },
      ],
      projectBindings: { [pSpecial.id]: 'strat-vip' },
    },
  });
  assert.equal(s6.data.modelPolicy.strategies.length, 2);
  assert.equal(pSpecial.strategyId, 'strat-vip', 'settings.update 应同步回写项目 strategyId');
  const ctxStrat = buildSecretaryContext(state);
  assert.match(ctxStrat, /全局默认策略：全局标准策略/);
  assert.match(ctxStrat, /项目专属策略：特殊重→重点项目高精度策略/);

  // 经 project.update 改绑/解绑策略应同步更新 modelPolicy.projectBindings。
  applyAction(state, 'project.update', { projectId: pSpecial.id, strategyId: null });
  assert.equal(pSpecial.strategyId, null);
  assert.equal(state.settings.modelPolicy.projectBindings[pSpecial.id], undefined);
  applyAction(state, 'project.update', { projectId: pSpecial.id, strategyId: 'strat-vip' });
  assert.equal(state.settings.modelPolicy.projectBindings[pSpecial.id], 'strat-vip');
  applyAction(state, 'project.delete', { projectId: pSpecial.id, confirmName: '特殊重点项目' });
  assert.equal(state.settings.modelPolicy.projectBindings[pSpecial.id], undefined, '删除项目应清理专属策略绑定');
});

test('p0.trigger 登记事故入栈顶并点亮横幅；p0.dismiss 只清横幅不丢事项', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const res = applyAction(s, 'p0.trigger', {
    projectId: 'proj-seo', title: '生产 502 飙升', blocker: '502 错误率 8.2% 持续 5 分钟',
    evidence: ['监控告警截图'],
  });
  assert.equal(s.stackOrder[0].id, res.data.task.id);
  assert.equal(res.data.decision.severity, 'P0');
  assert.match(s.p0Banner, /P0/);
  assert.equal(stackMeta(s, { kind: 'task', id: res.data.task.id }).badge, 'P0');
  applyAction(s, 'p0.dismiss', {});
  assert.equal(s.p0Banner, null);
  assert.ok(s.stackOrder.some(r => r.id === res.data.task.id), '事项必须保留在栈内');
});

test('recordChange 双写 events(80) 与 recentChanges(8)；uid 递增唯一', () => {
  const s = createEmptyState();
  const ids = new Set();
  for (let i = 0; i < 100; i += 1) {
    ids.add(uid(s, 'x'));
    recordChange(s, `变更${i}`);
  }
  assert.equal(ids.size, 100);
  assert.equal(s.events.length, 80);
  assert.equal(s.recentChanges.length, 8);
  assert.match(s.recentChanges[0], /变更99/);
  assert.equal(s.events[0].text, '变更99');
  assert.equal(s.events[0].read, false);
});

// =========================================================================
// 11. Host 观测回写与启动对账
// =========================================================================

test('recordWorkerDecision eventKey 幂等防重；任务转 waiting_decision 入栈', () => {
  const { state, task } = miniScenario();
  const r = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r.sideEffect.commandId, 'delivered', { sessionId: 's1' });
  const payload = { taskId: task.id, runId: r.sideEffect.runId, blocker: '口径待定', eventKey: 'tool-result-1', severity: 'P1' };
  const first = recordWorkerDecision(state, payload);
  assert.equal(first.ok, true);
  const second = recordWorkerDecision(state, payload);
  assert.equal(second.duplicate, true);
  assert.equal(state.decisions.length, 1, '重复观测只落账一次');
  assert.equal(task.status, 'waiting_decision');
  assert.equal(state.runs.find(x => x.id === r.sideEffect.runId).status, 'paused');
  syncStack(state);
  assert.ok(state.stackOrder.some(x => x.id === task.id));
});

test('recordWorkerEvidence 绑定 runId 且同轮同标准去重', () => {
  const { state, task } = miniScenario();
  const r = applyAction(state, 'task.dispatch', { taskId: task.id });
  const p = { taskId: task.id, runId: r.sideEffect.runId, criterion: '单测全绿', title: 'vitest 12/12', kind: 'test', eventKey: 'ev-1' };
  assert.equal(recordWorkerEvidence(state, p).ok, true);
  assert.equal(recordWorkerEvidence(state, p).duplicate, true);
  assert.equal(state.evidence.length, 1);
  assert.equal(state.evidence[0].runId, r.sideEffect.runId);
  assert.equal(state.evidence[0].source, 'worker');
  // 缺 criterion 拒绝。
  assert.equal(recordWorkerEvidence(state, { taskId: task.id, runId: r.sideEffect.runId, title: 'x' }).ok, false);
});

test('recordWorkerProgress completed 按证据齐备度分流 review / candidate_acceptance', () => {
  const { state, task } = miniScenario();
  const r = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r.sideEffect.commandId, 'delivered', { sessionId: 's1' });
  // 无证据完成 → 拦截待补证。
  recordWorkerProgress(state, { runId: r.sideEffect.runId, completed: true, steps: 9, tokens: '100k' });
  assert.equal(task.status, 'candidate_acceptance');
  assert.equal(state.runs.find(x => x.id === r.sideEffect.runId).status, 'completed');
  // 另一任务：先补证据再完成 → review。
  const t2 = applyAction(state, 'task.create', { projectId: state.projects[0].id, title: '有证据任务', acceptance: ['日志齐全'] }).data;
  const r2 = applyAction(state, 'task.dispatch', { taskId: t2.id });
  updateCommandDelivery(state, r2.sideEffect.commandId, 'delivered', { sessionId: 's2' });
  recordWorkerEvidence(state, { taskId: t2.id, runId: r2.sideEffect.runId, criterion: '日志齐全', title: '运行日志' });
  recordWorkerProgress(state, { runId: r2.sideEffect.runId, completed: true });
  assert.equal(t2.status, 'review');
});

test('recordWorkerScopeExceeded 越界拦截：Run/task 转 error 自动入栈', () => {
  const { state, task } = miniScenario();
  const r = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r.sideEffect.commandId, 'delivered', { sessionId: 's1' });
  const res = recordWorkerScopeExceeded(state, { runId: r.sideEffect.runId, detail: '试图写 write_scopes 之外的文件' });
  assert.equal(res.ok, true);
  assert.equal(task.status, 'error');
  assert.match(state.runs.find(x => x.id === r.sideEffect.runId).errorDetail, /越界/);
  syncStack(state);
  assert.ok(state.stackOrder.some(x => x.id === task.id));
});

test('reconcileRunningRuns 启动对账：失联 running 转 interrupted 入栈尾；simulated 不参与', () => {
  const s = createDemoSeedState();
  syncStack(s);
  // 演示 Run 全部 simulated → 对账不动它们。
  const simRes = reconcileRunningRuns(s, []);
  assert.equal(simRes.interrupted.length, 0);
  assert.equal(s.runs.filter(r => r.status === 'running').length, 4);
  // 构造真实 running Run：一个存活、一个失联。
  const { state, task } = miniScenario();
  const r1 = applyAction(state, 'task.dispatch', { taskId: task.id });
  updateCommandDelivery(state, r1.sideEffect.commandId, 'delivered', { sessionId: 'live-a' });
  const t2 = applyAction(state, 'task.create', { projectId: state.projects[0].id, title: '失联任务', workspaceId: state.workspaces[0].id, worktreeBranch: 'feat-lost' }).data;
  const r2 = applyAction(state, 'task.dispatch', { taskId: t2.id });
  updateCommandDelivery(state, r2.sideEffect.commandId, 'delivered', { sessionId: 'dead-b' });
  const topBefore = state.stackOrder[0]?.id;
  const res = reconcileRunningRuns(state, ['live-a']);
  assert.deepEqual(res.interrupted, [r2.sideEffect.runId]);
  const lostRun = state.runs.find(r => r.id === r2.sideEffect.runId);
  assert.equal(lostRun.status, 'interrupted');
  assert.equal(lostRun.workerPresence, 'absent');
  assert.equal(t2.status, 'interrupted');
  assert.equal(state.runs.find(r => r.id === r1.sideEffect.runId).status, 'running', '存活会话不受影响');
  // 中断任务压栈尾，不打断既有栈顶。
  assert.ok(state.stackOrder.some(x => x.id === t2.id));
  if (topBefore) assert.equal(state.stackOrder[0].id, topBefore);
  assert.equal(state.stackOrder[state.stackOrder.length - 1].id, t2.id);
});

// =========================================================================
// 12. 三档清理与硬保护
// =========================================================================

test('cleanup.preview 三档清单精确；运行中 Worker 与栈内待办硬保护', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const pv = computeCleanupPreview(s, { scope: 'all' });
  // 一档：3 条已结任务（t-done-seo-1/t-done-shop-1/t-cancel-crawler）、1 个 accepted 需求、2 条已结 Run、1 条已读事件。
  assert.equal(pv.tier1Tasks.length, 3);
  assert.equal(pv.tier1Reqs.length, 1);
  assert.equal(pv.tier1Runs.length, 2);
  assert.equal(pv.tier1Events.length, 1);
  // 二档：3 条静置 >=5 天 todo。
  assert.equal(pv.tier2StaleTodos.length, 3);
  // 三档：3 个已合并旧 worktree 引用。
  assert.equal(pv.tier3Worktrees.length, 3);
  // 硬保护统计：4 个运行中、14 项栈内待办。
  assert.equal(pv.protectedRunning, 4);
  assert.equal(pv.protectedStack, 14);
  // 运行中 Run 绝不出现在任何一档清单。
  const allIds = new Set([...pv.tier1Runs.map(r => r.id)]);
  assert.ok(!allIds.has('r-seo-schema'));
  // 栈内待办绝不进入二档（即使静置）：把 t-todo-seo-old 置顶后应被保护。
  applyAction(s, 'stack.pushTop', { kind: 'task', id: 't-todo-seo-old' });
  const pv2 = computeCleanupPreview(s, { scope: 'all' });
  assert.ok(!pv2.tier2StaleTodos.some(t => t.id === 't-todo-seo-old'), '栈内 todo 硬保护');
});

test('cleanup.apply 默认只动一档；二三档必须显式勾选；回执含精确统计', () => {
  const s = createDemoSeedState();
  syncStack(s);
  // 默认（无 tier 开关）：什么都不动。
  const none = applyCleanup(s, {});
  assert.equal(none.stats.archivedTasks, 0);
  assert.equal(none.stats.cancelledTodos, 0);
  assert.equal(none.stats.removedWorktrees, 0);
  assert.match(none.summary, /没有需要清理/);
  // 一档：归档可逆，运行中不受影响。
  const t1 = applyCleanup(s, { tier1: true });
  assert.equal(t1.stats.archivedTasks, 3);
  assert.equal(t1.stats.archivedRequirements, 1);
  assert.equal(t1.stats.archivedRuns, 2);
  assert.equal(t1.stats.removedEvents, 1);
  assert.equal(s.tasks.find(t => t.id === 't-done-seo-1').archived, true);
  assert.equal(s.runs.filter(r => r.status === 'running').length, 4, '运行中 Worker 硬保护');
  assert.equal(s.stackOrder.length, 14, '栈内待办硬保护');
  assert.match(t1.summary, /受保护跳过：4 个运行中、14 项待处理/);
  // 二档：显式勾选才取消静置 todo。
  const t2 = applyCleanup(s, { tier2: true });
  assert.equal(t2.stats.cancelledTodos, 3);
  assert.equal(s.tasks.find(t => t.id === 't-todo-contract-old').status, 'cancelled');
  // 三档：显式勾选才移除已合并 worktree 引用（只动账本，不动 Git）。
  const t3 = applyCleanup(s, { tier3: true });
  assert.equal(t3.stats.removedWorktrees, 3);
  assert.deepEqual(s.workspaces.find(w => w.id === 'ws-seo').mergedWorktrees, []);
  assert.ok(!s.workspaces.find(w => w.id === 'ws-seo').worktrees.includes('old-guide-v1'));
});

test('cleanup.apply 项目作用域只清理本项目', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const res = applyCleanup(s, { scope: 'project', projectId: 'proj-seo', tier1: true, tier2: true });
  assert.equal(res.stats.archivedTasks, 1, '仅 proj-seo 的 t-done-seo-1');
  assert.equal(res.stats.cancelledTodos, 1, '仅 proj-seo 的 t-todo-seo-old');
  assert.equal(s.tasks.find(t => t.id === 't-done-shop-1').archived, false, '他项目已结任务不动');
  assert.equal(s.tasks.find(t => t.id === 't-todo-contract-old').status, 'todo', '他项目静置 todo 不动');
  assert.match(res.summary, /出海官网独立站/);
});

test('cleanup 经 applyAction 走通 preview/apply 两个动作', () => {
  const s = createDemoSeedState();
  syncStack(s);
  const pv = applyAction(s, 'cleanup.preview', { scope: 'all' });
  assert.equal(pv.data.tier1Tasks.length, 3);
  const ap = applyAction(s, 'cleanup.apply', { scope: 'all', tier1: true });
  assert.equal(ap.data.stats.archivedTasks, 3);
  assert.ok(ap.summary.length > 0);
});

// =========================================================================
// 13. 秘书上下文三层结构与字符预算
// =========================================================================

test('buildSecretaryContext 三层结构：栈顶唯一展开 + 前 10 目录 + 每项目 1 行', () => {
  const s = createDemoSeedState();
  const ctx = buildSecretaryContext(s);
  assert.match(ctx, /【1\. 当前栈顶 #1（唯一展开）】/);
  assert.match(ctx, /重复线索合并规则/);
  assert.match(ctx, /【2\. 处理栈顺序（共 14 项）/);
  assert.match(ctx, /#10 /);
  assert.ok(!ctx.includes('#11 '), '目录只列前 10 条');
  assert.match(ctx, /其余 4 项已省略/);
  assert.match(ctx, /【3\. 全局项目态势/);
  // 7 项目各 1 行。
  for (const p of s.projects) assert.ok(ctx.includes(p.name), `应含项目 ${p.name}`);
  assert.match(ctx, /近期变动/);
});

test('buildSecretaryContext 硬截断 <= 3600 字符（含极端膨胀数据）', () => {
  const s = createDemoSeedState();
  assert.ok(buildSecretaryContext(s).length <= 3600);
  // 极端膨胀：超长标题/卡点/近期变动/项目数，仍必须硬截断。
  const big = createEmptyState();
  for (let i = 0; i < 60; i += 1) {
    big.projects.push({ id: `p${i}`, name: `超长项目名${'甲'.repeat(60)}${i}`, short: `项${i}`, workspaceIds: [], status: 'active', ageDays: 0, policy: '规则'.repeat(200) });
    big.tasks.push({ id: `t${i}`, projectId: `p${i}`, title: `超长任务标题${'乙'.repeat(120)}${i}`, desc: '描述'.repeat(300), status: 'waiting_decision', acceptance: ['x'], archived: false, dueDate: null, followUpAt: null, blocksCount: 0 });
    big.decisions.push({ id: `d${i}`, taskId: `t${i}`, blocker: '卡点'.repeat(400), status: 'pending', severity: 'P1', options: [], suggestKey: 'A', suggestReason: '理由'.repeat(200) });
  }
  for (let i = 0; i < 50; i += 1) big.recentChanges.push(`变动${'丙'.repeat(100)}${i}`);
  syncStack(big);
  const ctx = buildSecretaryContext(big);
  assert.ok(ctx.length <= 3600, `极端数据下上下文 ${ctx.length} 字符仍须 <= 3600`);
  assert.match(ctx, /超预算已截断/);
  // 自定义更紧预算也生效。
  assert.ok(buildSecretaryContext(s, { charBudget: 800 }).length <= 800);
  // 空账本也有可用输出。
  const emptyCtx = buildSecretaryContext(createEmptyState());
  assert.match(emptyCtx, /处理栈已空/);
  assert.ok(emptyCtx.length <= 3600);
});

// =========================================================================
// 14. demo.seed / demo.clear 经 store 写链
// =========================================================================

test('demo.seed 与 demo.clear 经 store 走通且版本递增、nextId 不回退', async () => {
  const dir = tmpDir();
  const store = createLedgerStore(path.join(dir, 'ledger.json'));
  await store.load();
  const seed = await store.mutate(s => applyAction(s, 'demo.seed', {}));
  assert.equal(seed.result.data.projects, 7);
  assert.equal(store.getState().settings.demoMode, true);
  assert.ok(store.getState().runs.every(r => r.simulated === true));
  const nextAfterSeed = store.getState().nextId;
  const clear = await store.mutate(s => applyAction(s, 'demo.clear', {}));
  assert.equal(clear.result.data.projects, 0);
  assert.equal(store.getState().settings.demoMode, false);
  assert.equal(store.getState().tasks.length, 0);
  assert.ok(store.getState().nextId >= nextAfterSeed, 'nextId 单调不回退');
  // 清空后仍可正常登记。
  await store.mutate(s => applyAction(s, 'project.create', { name: '清空后新项目' }));
  assert.equal(store.getState().projects.length, 1);
  await store.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

// =========================================================================
// 15. 契约完整性：33 个动作全部可分派
// =========================================================================

test('API_ACTIONS 恰好 33 个且 applyAction 全部识别（未知动作拒绝）', () => {
  assert.equal(API_ACTIONS.length, 33);
  const s = createDemoSeedState();
  syncStack(s);
  // 每个动作至少能被分派（参数不足时抛业务错误而非「未知动作」）。
  for (const action of API_ACTIONS) {
    try {
      applyAction(s, action, {});
    } catch (err) {
      assert.ok(!/未知动作/.test(err.message), `${action} 必须被识别`);
    }
  }
  assert.throws(() => applyAction(s, 'task.explode', {}), /未知动作/);
});

// =========================================================================
// 16. 直属无项目任务、自由标签、中断重派换模型与 delivered 幂等防抖
// =========================================================================

test('任务支持不依附项目直属创建/派发，且支持项目/需求/任务自由标签', () => {
  const s = createEmptyState();
  const direct = applyAction(s, 'task.create', {
    title: '盘点无会话目录',
    cwd: 'D:/Dev/demo',
    tags: ['#盘点', '调研', '盘点'],
  }).data;
  assert.equal(direct.projectId, null);
  assert.deepEqual(direct.tags, ['盘点', '调研']);
  const disp = applyAction(s, 'task.dispatch', { taskId: direct.id });
  assert.equal(disp.data.run.status, 'paused');

  const proj = applyAction(s, 'project.create', { name: '星河平台', tags: ['#公司', '前端'] }).data;
  assert.deepEqual(proj.tags, ['公司', '前端']);
  const req = applyAction(s, 'requirement.create', { projectId: proj.id, title: '主线需求', tags: ['发版'] }).data;
  assert.deepEqual(req.tags, ['发版']);
  const moved = applyAction(s, 'task.update', { taskId: direct.id, projectId: proj.id }).data;
  assert.equal(moved.projectId, proj.id);
  const detached = applyAction(s, 'task.update', { taskId: direct.id, projectId: null }).data;
  assert.equal(detached.projectId, null);
});

test('task.restartError 支持换模型与 cwd 校验，updateCommandDelivery delivered 幂等不刷屏', () => {
  const s = createEmptyState();
  const t = applyAction(s, 'task.create', { title: '中断任务', cwd: 'D:/Dev/a' }).data;
  const d1 = applyAction(s, 'task.dispatch', { taskId: t.id });
  const r1 = updateCommandDelivery(s, d1.data.command.id, 'delivered');
  assert.equal(r1.ok, true);
  const changesAfterFirst = s.recentChanges.length;
  // 模拟任务进入 waiting_decision 后，同一 messageId 又触发 delivered 不得覆盖状态也不得刷屏。
  recordWorkerDecision(s, { taskId: t.id, runId: d1.data.run.id, blocker: '需要确认', eventKey: 'ev-dup-1' });
  const r2 = updateCommandDelivery(s, d1.data.command.id, 'delivered');
  assert.equal(r2.duplicate, true);
  assert.equal(t.status, 'waiting_decision');
  assert.equal(s.recentChanges.length, changesAfterFirst + 1);

  // 中断后重启支持 modelOverride。
  t.status = 'interrupted';
  d1.data.run.status = 'interrupted';
  const restarted = applyAction(s, 'task.restartError', {
    taskId: t.id,
    modelOverride: { provider: 'demo-provider', model: 'fast-model', effort: 'max' },
  });
  assert.equal(restarted.sideEffect.modelOverride.model, 'fast-model');
  assert.equal(t.modelOverride.provider, 'demo-provider');
});

test('store.dispose 排空已入队的在途 mutate 不抛错，只拒绝 dispose 之后的新调用', async () => {
  const dir = tmpDir();
  const store = createLedgerStore(path.join(dir, 'ledger.json'));
  await store.load();
  const p1 = store.mutate(s => applyAction(s, 'project.create', { name: '在途1' }));
  const p2 = store.mutate(s => applyAction(s, 'project.create', { name: '在途2' }));
  const disp = store.dispose();
  await assert.rejects(() => store.mutate(s => applyAction(s, 'project.create', { name: '卸载后拒绝' })), /已 dispose/);
  const [r1, r2] = await Promise.all([p1, p2]);
  await disp;
  assert.equal(r1.result.ok, true);
  assert.equal(r2.result.ok, true);
  assert.equal(store.getState().projects.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('run.abort 支持作废并归档 interrupted/error 记录，且不误伤已结任务与实时会话', () => {
  const s = createEmptyState();
  const activeTask = applyAction(s, 'task.create', { title: '中断待处置任务' }).data;
  activeTask.status = 'interrupted';
  const doneTask = applyAction(s, 'task.create', { title: '已结任务' }).data;
  doneTask.status = 'done';
  doneTask.archived = true;
  s.runs.push(
    { id: 'r-int-1', taskId: activeTask.id, attempt: 1, status: 'interrupted', archived: false },
    { id: 'r-err-done', taskId: doneTask.id, attempt: 1, status: 'error', archived: false },
  );
  s.commands.push({ id: 'c-1', taskId: activeTask.id, runId: 'r-int-1', deliveryStatus: 'failed' });
  syncStack(s);

  const res1 = applyAction(s, 'run.abort', { runId: 'r-int-1', archive: true });
  assert.equal(res1.sideEffect, undefined, '非运行中执行作废不应产生 worker.abort 副作用');
  assert.equal(s.runs.find(r => r.id === 'r-int-1').status, 'cancelled');
  assert.equal(s.runs.find(r => r.id === 'r-int-1').archived, true);
  assert.equal(activeTask.status, 'todo');
  assert.equal(s.commands[0].deliveryStatus, 'cancelled');

  const res2 = applyAction(s, 'run.abort', { runId: 'r-err-done' });
  assert.equal(res2.sideEffect, undefined);
  assert.equal(s.runs.find(r => r.id === 'r-err-done').status, 'cancelled');
  assert.equal(s.runs.find(r => r.id === 'r-err-done').archived, true, '已结任务的异常执行作废后自动归档');
  assert.equal(doneTask.status, 'done', '不得把已结任务改回 todo');
});

test('cleanup 一档归档历史 interrupted/error 执行，二档彻底移除留痕并保护运行中与栈内最新轮', () => {
  const s = createEmptyState();
  const doneTask = applyAction(s, 'task.create', { title: '已结任务' }).data;
  doneTask.status = 'done';
  doneTask.archived = true;
  const runTask = applyAction(s, 'task.create', { title: '仍在跑任务' }).data;
  runTask.status = 'running';
  const stackErrTask = applyAction(s, 'task.create', { title: '栈内待处置异常任务' }).data;
  stackErrTask.status = 'error';
  s.runs.push(
    { id: 'r-done-int', taskId: doneTask.id, attempt: 1, status: 'interrupted', archived: false },
    { id: 'r-done-err', taskId: doneTask.id, attempt: 2, status: 'error', archived: false },
    { id: 'r-superseded', taskId: runTask.id, attempt: 1, status: 'interrupted', archived: false },
    { id: 'r-live', taskId: runTask.id, attempt: 2, status: 'running', archived: false },
    { id: 'r-stack-err', taskId: stackErrTask.id, attempt: 1, status: 'error', archived: false },
  );
  s.commands.push(
    { id: 'cmd-old', taskId: doneTask.id, runId: 'r-done-int', deliveryStatus: 'delivered', deliveryLog: [{ stage: 'delivered' }] },
    { id: 'cmd-live', taskId: runTask.id, runId: 'r-live', deliveryStatus: 'delivered', deliveryLog: [{ stage: 'delivered' }] },
  );
  syncStack(s);

  const pv = computeCleanupPreview(s, { scope: 'all' });
  assert.deepEqual(pv.tier1Runs.map(r => r.id).sort(), ['r-done-err', 'r-done-int', 'r-superseded']);
  assert.deepEqual(pv.tier2PurgeRuns.map(r => r.id).sort(), ['r-done-err', 'r-done-int', 'r-superseded']);
  assert.equal(pv.protectedRunning, 1);

  const ap1 = applyCleanup(s, { tier1: true });
  assert.equal(ap1.stats.archivedRuns, 3);
  assert.equal(s.runs.find(r => r.id === 'r-live').archived, false);
  assert.equal(s.runs.find(r => r.id === 'r-stack-err').archived, false);

  const ap2 = applyCleanup(s, { tier2: true });
  assert.equal(ap2.stats.purgedRuns, 3);
  assert.deepEqual(s.runs.map(r => r.id).sort(), ['r-live', 'r-stack-err']);
  assert.deepEqual(s.commands.map(c => c.id), ['cmd-live'], '随二档彻底清除的 Run 应级联清理关联旧命令日志');
});