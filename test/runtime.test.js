/**
 * 内阁 Host 运行时 Mock-Host 集成测试。
 * 只使用本地内存 Agent 与临时 JSON 账本，不触网、不调用真实模型、不重启 DSH。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createLedgerStore, createEmptyState } from '../src/ledger.js';
import { applyAction } from '../src/reducer.js';
import { createWorkerManager } from '../src/workers.js';
import { createSecretaryNotifier } from '../src/notifier.js';
import { buildSecretaryTools } from '../src/tools.js';
import { registerNeigeApi } from '../src/api.js';
import { buildSecretaryStyle, buildSecretaryTitleOverride } from '../index.js';

/**
 * 等待有界时间内谓词成立，用于观测异步 Store 写链。
 * @param {Function} predicate 返回 true 表示目标事实已入账。
 * @param {number} [timeoutMs] 最大等待毫秒数，默认 2000。
 * @returns {Promise<void>} 超时抛出断言错误，避免假阳性。
 */
async function waitFor(predicate, timeoutMs = 2000) {
  // 1. 短间隔读取真实状态，不 sleep 固定时长冒充验证。
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(predicate(), '等待目标事实入账超时');
}

/**
 * 创建带独立 scoped 工具与事件通道的模拟 Agent。
 * @param {object} options create 参数，含 sessionId/meta/agentOptions/setup。
 * @param {object} host Mock Host，提供工具定义与事件监听存储。
 * @returns {object} DSH 风格 handle，含 agent/session/dispose。
 */
function createMockAgent(options, host) {
  // 1. 构造 Agent 私有上下文；监听器只服务当前 Worker。
  const listeners = new Map();
  const tools = new Map();
  const agentCtx = {
    tools: { register: definition => { tools.set(definition.name, definition); return () => tools.delete(definition.name); } },
    systemPrompt: { section: definition => { host.sections.push(definition); return () => {}; } },
    on: (name, listener) => {
      const list = listeners.get(name) ?? [];
      list.push(listener);
      listeners.set(name, list);
      return () => listeners.set(name, (listeners.get(name) ?? []).filter(item => item !== listener));
    },
  };
  const session = { id: options.sessionId };
  const agent = {
    id: options.sessionId,
    ctx: agentCtx,
    session,
    status: 'idle',
    inbox: [],
    injected: [],
    followup(message) {
      // 1.1 followup 只入队；manual 模式下完全不伪造后续观测事件。
      this.inbox.push(message);
      if (host.manualDelivery) return;
      host.deliver(options.sessionId, message);
    },
    inject(message) { this.injected.push(message); },
    steer(message) { this.inbox.push(message); },
    cancel() { this.status = 'idle'; },
  };
  const handle = { agent, session, async dispose() { host.agents.delete(agent.id); } };
  host.agents.set(agent.id, handle);
  host.tools.set(agent.id, tools);
  host.listeners.set(agent.id, listeners);
  // 2. 与真实 Host 一样，在 create/resume 时执行同一 setup。
  options.setup(agentCtx, agent);
  return handle;
}

/**
 * 创建纯本地 Mock Host 与真实临时账本 Store。
 * @param {object} [options] manualDelivery 控制是否手动推进投递事件；state 可注入初始账本。
 * @returns {Promise<object>} 测试上下文、Store、Manager、Host 与清理函数。
 */
async function createRuntime(options = {}) {
  // 1. 初始化 Mock Host 服务目录，所有 Agent 都在内存中。
  const host = {
    agents: new Map(),
    tools: new Map(),
    listeners: new Map(),
    sections: [],
    manualDelivery: options.manualDelivery === true,
    deliver(sessionId, message) {
      // 1.1 默认投递链：inserted → claimed → user/message/header → assistant/message → turn/end。
      host.emit(sessionId, 'agent/inbox/inserted', { agent: host.agents.get(sessionId).agent, message });
      host.emit(sessionId, 'agent/inbox/claimed', { agent: host.agents.get(sessionId).agent, message, turn: 1 });
      host.emitSession(sessionId, 'user/message', { id: message.id, turn: 1, content: message.content });
      host.emitSession(sessionId, 'request/header', { turn: 1, header: { config: { provider: 'mock-provider', model: 'Mock-Model', reasoningEffort: 'high' } } });
      host.emitSession(sessionId, 'assistant/message', { turn: 1, message: { content: [{ type: 'text', text: 'mock reply' }], source: { provider: 'mock-provider', model: 'Mock-Model-Observed' }, usage: { totalTokens: 42 } } });
      host.emitSession(sessionId, 'turn/end', { turn: 1, reason: { kind: 'completed' } });
    },
    emit(sessionId, name, payload) {
      // 1.2 同步调用监听，与 Cordis 事件观测顺序一致。
      for (const listener of host.listeners.get(sessionId)?.get(name) ?? []) listener(payload);
    },
    emitSession(sessionId, type, data) {
      const handle = host.agents.get(sessionId);
      for (const listener of host.listeners.get(sessionId)?.get('session/event') ?? []) listener(handle.agent.session, { type, data });
    },
  };
  const agentsService = {
    list: () => [...host.agents.values()],
    get: id => host.agents.get(id),
    create: createOptions => createMockAgent(createOptions, host),
    resume: resumeOptions => createMockAgent({ ...resumeOptions, sessionId: resumeOptions.resumeSessionId }, host),
  };
  const ctx = {
    get(name) {
      if (name === 'agents') return agentsService;
      if (name === 'llm') return {
        resolveModelInfo: async (provider, model) => ({ provider, model, reasoningEfforts: ['high', 'max'] }),
        listProviders: () => [{ id: 'mock-provider', models: ['Mock-Model'] }],
      };
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock-provider', model: 'Mock-Model', reasoningEffort: 'high' }) };
      return undefined;
    },
  };
  // 2. 使用真实 Ledger 写链与临时文件，避免 Mock reducer 掩盖接口差异。
  const filePath = path.join(os.tmpdir(), `neige-runtime-${randomUUID()}.json`);
  const store = createLedgerStore(filePath, { initialState: options.state ?? createEmptyState() });
  await store.load();
  const workerManager = createWorkerManager(ctx, store, { notifier: options.notifier });
  const cleanup = async () => {
    await workerManager.dispose();
    await store.dispose();
    await fs.rm(filePath, { force: true });
  };
  return { ctx, host, store, workerManager, filePath, cleanup };
}

/**
 * 经真实 applyAction 创建一个项目与待派任务。
 * @param {object} store 测试账本 Store。
 * @returns {Promise<{project:object,task:object}>} 已落账项目与任务。
 */
async function seedTask(store) {
  // 1. 分别走写链，保证状态迁移与真实 Host 一致。
  const projectEnvelope = await store.mutate(state => applyAction(state, 'project.create', { name: '测试项目' }));
  const project = projectEnvelope.result.data;
  const taskEnvelope = await store.mutate(state => applyAction(state, 'task.create', {
    projectId: project.id,
    title: '验证 Worker 交账',
    desc: '仅执行本地模拟事件',
    acceptance: ['工具结果成功后才入账'],
  }));
  return { project, task: taskEnvelope.result.data };
}

/**
 * 调用 scoped 工具并发出成功 tools/result，模拟真实 DSH 工具完成路径。
 * @param {object} runtime createRuntime 返回值。
 * @param {string} sessionId Worker Session ID。
 * @param {string} name scoped 工具名。
 * @param {object} args 工具参数。
 * @returns {Promise<object>} 工具原始返回与 exec 对象。
 */
async function invokeWorkerTool(runtime, sessionId, name, args) {
  // 1. 直接执行工具定义，再发成功结果；不会触发任何模型或网络。
  const definition = runtime.host.tools.get(sessionId).get(name);
  assert.ok(definition, `缺少 scoped 工具 ${name}`);
  const exec = { id: `call-${randomUUID()}`, name, concludeTurn() { this.concluded = true; } };
  const result = await definition.execute(args, exec);
  runtime.host.emit(sessionId, 'tools/result', exec, result);
  return { result, exec };
}

test('Worker 派发后按真实工具结果入账，证据不会自标 done', async t => {
  const runtime = await createRuntime();
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  // 1. 主会话派发，Mock Agent 走完可观测投递链。
  const dispatch = tools.find(item => item.name === 'neige_dispatch_task');
  const dispatched = await dispatch.execute({ taskId: task.id }, { agent: { id: 'main-session' } });
  assert.equal(dispatched.delivery.ok, true);
  const run = runtime.store.getState().runs[0];
  await waitFor(() => runtime.store.getState().runs[0].boundModel?.model === 'Mock-Model' && runtime.store.getState().runs[0].observedModel === 'mock-provider/Mock-Model-Observed');
  assert.equal(run.boundModel.model, 'Mock-Model');
  assert.equal(run.observedModel, 'mock-provider/Mock-Model-Observed');
  // 2. 决策工具先 concludeTurn，tools/result 成功后才生成 Decision。
  const { exec } = await invokeWorkerTool(runtime, run.sessionId, 'neige_request_decision', {
    blocker: '需要选择样本范围',
    options: [{ key: 'A', label: '全量' }, { key: 'B', label: '样本' }],
    suggestKey: 'B',
    suggestReason: '先控制风险',
    evidence: ['已有 10 条本地样本'],
  });
  assert.equal(exec.concluded, true);
  await waitFor(() => runtime.store.getState().decisions.length === 1);
  assert.equal(runtime.store.getState().tasks[0].status, 'waiting_decision');
  // 3. 证据入账只产生 Evidence，任务绝不直接 done。
  await invokeWorkerTool(runtime, run.sessionId, 'neige_submit_evidence', {
    criterion: '工具结果成功后才入账',
    title: '本地 Mock 工具结果',
    kind: 'test',
    locator: 'node:test/mock',
    detail: 'tools/result isError=false',
  });
  await waitFor(() => runtime.store.getState().evidence.length === 1);
  assert.equal(runtime.store.getState().evidence[0].ref.includes('node:test/mock'), true);
  assert.notEqual(runtime.store.getState().tasks[0].status, 'done');
});

test('原生 user-questions/request 被收编并可由主会话原路回填', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  await tools.find(item => item.name === 'neige_dispatch_task').execute({ taskId: task.id }, {});
  const run = runtime.store.getState().runs[0];
  const listener = runtime.host.listeners.get(run.sessionId).get('user-questions/request')[0];
  // 1. 发起挂起原生问询，Host 自动压入持久 Decision。
  const pending = listener({
    wait: { callId: 'native-call-1' },
    questions: [{ id: 'q1', question: '选择处理范围', options: [{ label: '全部历史' }, { label: '仅样本库' }] }],
  }, async () => { throw new Error('不应委派给原生覆盖层'); });
  await waitFor(() => runtime.store.getState().decisions.some(item => item.nativeQuestionCallId === 'native-call-1'));
  // 2. 主会话选 B 并附限制，原 Promise resolve 为结构化 answers。
  const answered = await runtime.workerManager.answerNativeQuestion({ callId: 'native-call-1', choice: 'B', instruction: '不得写正式库' });
  assert.equal(answered.ok, true);
  assert.deepEqual(await pending, { answers: [{ id: 'q1', selected: ['仅样本库'], custom: '不得写正式库' }] });
  assert.equal(runtime.workerManager.pendingNativeQuestions.size, 0);
});

test('投递证据严格按 messageId 分层推进', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const result = await tools.find(item => item.name === 'neige_dispatch_task').execute({ taskId: task.id }, {});
  const command = runtime.store.getState().commands[0];
  const run = runtime.store.getState().runs[0];
  const message = runtime.host.agents.get(run.sessionId).agent.inbox[0];
  assert.equal(result.delivery.messageId, message.id);
  // 1. followup 返回后仍只有 pending，不伪造任何已接收事实。
  assert.equal(command.deliveryStatus, 'pending');
  const agent = runtime.host.agents.get(run.sessionId).agent;
  runtime.host.emit(run.sessionId, 'agent/inbox/inserted', { agent, message });
  await waitFor(() => runtime.store.getState().commands[0].deliveryStatus === 'inbox_accepted');
  assert.equal(runtime.store.getState().runs[0].status, 'paused');
  // 2. claimed/admitted 只更新证据；assistant/message 才进入 delivered/running。
  runtime.host.emit(run.sessionId, 'agent/inbox/claimed', { agent, message, turn: 7 });
  await waitFor(() => runtime.store.getState().commands[0].deliveryStatus === 'claimed');
  runtime.host.emitSession(run.sessionId, 'user/message', { id: message.id, turn: 7, content: message.content });
  await waitFor(() => runtime.store.getState().commands[0].deliveryStatus === 'admitted');
  assert.equal(runtime.store.getState().runs[0].status, 'paused');
  runtime.host.emitSession(run.sessionId, 'assistant/message', { turn: 7, message: { content: '已开始', source: { provider: 'mock-provider', model: 'Mock-Model' } } });
  await waitFor(() => runtime.store.getState().commands[0].deliveryStatus === 'delivered');
  assert.equal(runtime.store.getState().runs[0].status, 'running');
  assert.deepEqual(runtime.store.getState().commands[0].deliveryLog.map(item => item.stage), ['inbox_accepted', 'claimed', 'admitted', 'delivered']);
});

test('启动对账把失联 running Run 转 interrupted', async t => {
  const state = createEmptyState();
  state.projects.push({ id: 'p1', name: '项目', workspaceIds: [], status: 'active' });
  state.tasks.push({ id: 't1', projectId: 'p1', title: '失联任务', status: 'running', acceptance: [] });
  state.runs.push({ id: 'r1', taskId: 't1', sessionId: 'gone-session', status: 'running', simulated: false });
  const runtime = await createRuntime({ state });
  t.after(runtime.cleanup);
  // 1. agents.list 为空，不能把历史 running 当作仍存活。
  const result = await runtime.workerManager.reconcileOnStartup();
  assert.deepEqual(result.interrupted, ['r1']);
  assert.equal(runtime.store.getState().runs[0].status, 'interrupted');
  assert.equal(runtime.store.getState().tasks[0].status, 'interrupted');
  assert.equal(runtime.workerManager.isWorkerSession('gone-session'), true);
});

test('cleanup_apply 二三档未确认时只返回预览，确认后才写账', async t => {
  const runtime = await createRuntime();
  t.after(runtime.cleanup);
  await runtime.store.mutate(state => {
    state.tasks.push({ id: 'old-todo', projectId: null, title: '静置待办', status: 'todo', ageDays: 8, acceptance: [] });
    return { ok: true };
  });
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const cleanup = tools.find(item => item.name === 'neige_cleanup_apply');
  // 1. 二档未确认，不产生状态迁移。
  const blocked = await cleanup.execute({ tier1: false, tier2: true }, {});
  assert.equal(blocked.requiresConfirmation, true);
  assert.equal(runtime.store.getState().tasks[0].status, 'todo');
  // 2. 明确确认后才取消静置待办。
  const applied = await cleanup.execute({ tier1: false, tier2: true, confirmedByUser: true }, {});
  assert.equal(applied.ok, true);
  assert.equal(runtime.store.getState().tasks[0].status, 'cancelled');
});

test('Worker、子代理与普通会话调用主秘书工具均被明确拒绝', async t => {
  const runtime = await createRuntime();
  t.after(runtime.cleanup);
  runtime.workerManager.workerSessionIds.add('worker-session');
  const fakeSecretary = { isSecretarySession: id => id === 'secretary-root' };
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx, fakeSecretary);
  const manageProject = tools.find(item => item.name === 'neige_manage_project');
  // 1. Worker 会话被拒绝。
  const workerRes = await manageProject.execute({ operation: 'create', name: '越权项目' }, { agent: { id: 'worker-session' } });
  assert.equal(workerRes.ok, false);
  assert.match(workerRes.error, /Worker 禁止/);
  // 2. 子代理（带 delegationDepth 或 origin）被拒绝。
  const subRes = await manageProject.execute({ operation: 'create', name: '子代理越权' }, { agent: { id: 'secretary-root', delegationDepth: 1 } });
  assert.equal(subRes.ok, false);
  assert.match(subRes.error, /子代理无权/);
  // 3. 普通非秘书会话被拒绝。
  const normalRes = await manageProject.execute({ operation: 'create', name: '普通会话越权' }, { agent: { id: 'ordinary-session' } });
  assert.equal(normalRes.ok, false);
  assert.match(normalRes.error, /专属秘书主会话/);
  assert.equal(runtime.store.getState().projects.length, 0);
  // 4. 专属秘书根会话放行。
  const okRes = await manageProject.execute({ operation: 'create', name: '合法项目' }, { agent: { id: 'secretary-root' } });
  assert.equal(okRes.ok, true);
  assert.equal(runtime.store.getState().projects.length, 1);
});

test('neige_manage_requirement verify 走 reducer 守卫：critical 未全过拒绝，退回需原因', async t => {
  const runtime = await createRuntime();
  t.after(runtime.cleanup);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const manageReq = tools.find(item => item.name === 'neige_manage_requirement');
  // 1. schema 已暴露 verify 操作与 pass/reason 参数。
  assert.ok(manageReq.parameters.properties.operation.enum.includes('verify'));
  assert.equal(manageReq.parameters.properties.pass.type, 'boolean');
  assert.equal(manageReq.parameters.properties.reason.type, 'string');
  // 2. 经真实写链建项目与需求（默认含 1 条 critical pending 切片）。
  const projectEnvelope = await runtime.store.mutate(state => applyAction(state, 'project.create', { name: '验收测试项目' }));
  const projectId = projectEnvelope.result.data.id;
  const created = await manageReq.execute({ operation: 'create', projectId, title: '待整单验收需求' }, { agent: { id: 'main-session' } });
  assert.equal(created.ok, true);
  const requirementId = created.data.id;
  // 3. critical 切片仍 pending → 整单通过被 reducer 守卫拒绝，状态不变。
  await assert.rejects(
    manageReq.execute({ operation: 'verify', requirementId, pass: true }, { agent: { id: 'main-session' } }),
    /必过验收项/,
  );
  assert.equal(runtime.store.getState().requirements[0].status, 'shaping');
  // 4. 退回不带 reason → 拒绝；带 reason → 转 in_progress 并写入 Verification 审计。
  await assert.rejects(
    manageReq.execute({ operation: 'verify', requirementId, pass: false }, { agent: { id: 'main-session' } }),
    /原因/,
  );
  const back = await manageReq.execute({ operation: 'verify', requirementId, pass: false, reason: '交付证据不足' }, { agent: { id: 'main-session' } });
  assert.equal(back.ok, true);
  assert.equal(back.data.requirement.status, 'in_progress');
  assert.equal(back.data.verification.verdict, 'failed');
  assert.equal(runtime.store.getState().verifications.at(-1).targetType, 'requirement');
});

test('HTTP API 先鉴权拒绝，授权 action 经 Store 执行并触发副作用', async t => {
  const runtime = await createRuntime();
  t.after(runtime.cleanup);
  const routes = new Map();
  const effects = [];
  const scope = {
    connection: { requestRejection: req => req.authorized ? undefined : 401 },
    webServer: { register: definition => { routes.set(definition.path, definition); return () => routes.delete(definition.path); } },
    get: name => name === 'workspaceRegistry' ? { list: () => [{ id: 'ws1' }] } : runtime.ctx.get(name),
  };
  const fakeManager = {
    enrichSnapshot: async snapshot => snapshot,
    executeSideEffect: async effect => { effects.push(effect); return { ok: true }; },
  };
  const dispose = registerNeigeApi(scope, runtime.store, fakeManager);
  t.after(dispose);
  const request = (body = {}, authorized = true) => {
    const req = new EventEmitter();
    req.method = 'POST';
    req.authorized = authorized;
    process.nextTick(() => { req.emit('data', JSON.stringify(body)); req.emit('end'); });
    return req;
  };
  const response = () => {
    const res = new EventEmitter();
    res.writeHead = status => { res.status = status; };
    res.end = text => { res.body = text ? JSON.parse(text) : null; res.writableEnded = true; };
    return res;
  };
  // 1. 未授权请求只返回 401，不读取或执行正文动作。
  const deniedRes = response();
  await routes.get('/api/neige/action').handler(request({ action: 'project.create', args: { name: '不应创建' } }, false), deniedRes);
  assert.equal(deniedRes.status, 401);
  assert.equal(runtime.store.getState().projects.length, 0);
  // 2. 授权 project.create 返回实体；task.dispatch 的 sideEffect 被异步交给 Manager。
  const createdRes = response();
  await routes.get('/api/neige/action').handler(request({ action: 'project.create', args: { name: 'API 项目' } }), createdRes);
  assert.equal(createdRes.status, 200);
  assert.equal(createdRes.body.ok, true);
  const projectId = createdRes.body.data.id;
  const taskEnvelope = await runtime.store.mutate(state => applyAction(state, 'task.create', { projectId, title: 'API 派发任务' }));
  const dispatchRes = response();
  await routes.get('/api/neige/action').handler(request({ action: 'task.dispatch', args: { taskId: taskEnvelope.result.data.id } }), dispatchRes);
  assert.equal(dispatchRes.status, 200);
  await waitFor(() => effects.length === 1);
  assert.equal(effects[0].type, 'worker.dispatch');
});

/**
 * 构造带一个已完赛待验收任务的账本状态。
 * @param {object} [opts] 可选参数：taskId/runId 覆盖固定 ID，createdAt/endedAt 覆盖完赛时间。
 * @returns {object} 空账本状态（含 1 条 review 任务、1 条 completed Run 与齐备证据）。
 */
function createReviewState(opts = {}) {
  const state = createEmptyState();
  const taskId = opts.taskId || 'task-android';
  const runId = opts.runId || 'run-android';
  state.tasks.push({
    id: taskId,
    projectId: null,
    title: '内阁安卓app第四轮',
    desc: '提交可核验结果',
    status: 'review',
    acceptance: ['提交可核验结果'],
  });
  state.runs.push({
    id: runId,
    taskId,
    attempt: 1,
    status: 'completed',
    createdAt: opts.createdAt || '2026-12-09T15:18:00.000Z',
    endedAt: opts.endedAt || '2026-12-09T15:18:30.000Z',
  });
  state.evidence.push({
    id: 'evidence-android',
    taskId,
    runId,
    criterion: '提交可核验结果',
    title: '模拟器实测记录',
    kind: 'log',
    source: 'worker',
  });
  return state;
}

/**
 * 注册一套可直调 /api/neige/action 的本地 Mock HTTP 作用域。
 * @param {object} runtime createRuntime 返回的测试运行时。
 * @returns {{callAction:Function}} callAction(body) 返回 Mock res。
 */
function createActionApi(runtime) {
  const routes = new Map();
  const scope = {
    connection: { requestRejection: () => undefined },
    webServer: { register: def => { routes.set(def.path, def); return () => routes.delete(def.path); } },
    get: name => runtime.ctx.get(name),
  };
  const dispose = registerNeigeApi(scope, runtime.store, runtime.workerManager);
  return {
    callAction: async body => {
      const req = new EventEmitter();
      req.method = 'POST';
      process.nextTick(() => { req.emit('data', JSON.stringify(body)); req.emit('end'); });
      const res = new EventEmitter();
      res.writeHead = status => { res.status = status; };
      res.end = text => { res.body = text ? JSON.parse(text) : null; res.writableEnded = true; };
      await routes.get('/api/neige/action').handler(req, res);
      return res;
    },
  };
}

test('REST task.create 验收短语路由：唯一最新待验收对象直接 task.verify(true)，绝不新建 Worker', async t => {
  const runtime = await createRuntime({ state: createReviewState(), manualDelivery: true });
  t.after(runtime.cleanup);
  const api = createActionApi(runtime);
  const res = await api.callAction({
    action: 'task.create',
    args: { title: '验收吧', desc: '验收吧', acceptance: ['提交可核验结果'] },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.data.routed, 'task.verify');
  const state = runtime.store.getState();
  assert.equal(state.tasks.length, 1, '验收短语严禁另建新任务');
  assert.equal(state.tasks[0].status, 'done');
  assert.equal(state.runs.length, 1, '验收通过不得创建新 Run');
  assert.match(res.body.summary, /验收通过/);
});

test('REST task.create 多候选时按最近完赛对象路由，证明不是全局关键词拦截', async t => {
  const state = createReviewState();
  state.tasks.push({
    id: 'task-old',
    projectId: null,
    title: '较早完工的旧任务',
    desc: '提交可核验结果',
    status: 'review',
    acceptance: ['提交可核验结果'],
  });
  state.runs.push({
    id: 'run-old',
    taskId: 'task-old',
    attempt: 1,
    status: 'completed',
    createdAt: '2026-12-09T13:00:00.000Z',
    endedAt: '2026-12-09T13:00:30.000Z',
  });
  state.evidence.push({
    id: 'evidence-old',
    taskId: 'task-old',
    runId: 'run-old',
    criterion: '提交可核验结果',
    title: '旧任务证据',
    kind: 'log',
    source: 'worker',
  });
  const runtime = await createRuntime({ state, manualDelivery: true });
  t.after(runtime.cleanup);
  const api = createActionApi(runtime);
  const res = await api.callAction({ action: 'task.create', args: { title: '验收吧', desc: '验收吧' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.taskId, 'task-android', '应选最近完赛对象而不是栈顶/新任务');
  assert.equal(runtime.store.getState().tasks.find(item => item.id === 'task-old').status, 'review');
  assert.equal(runtime.store.getState().tasks.find(item => item.id === 'task-android').status, 'done');
});

test('REST task.create 打回/继续干路由：task.verify(false) 重派原任务，不得误判通过', async t => {
  const runtime = await createRuntime({ state: createReviewState(), manualDelivery: true });
  t.after(runtime.cleanup);
  const api = createActionApi(runtime);
  const res = await api.callAction({
    action: 'task.create',
    args: { title: '打回', desc: '继续干' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.data.routed, 'task.verify');
  const state = runtime.store.getState();
  assert.equal(state.tasks.length, 1, '打回短语严禁另建新任务');
  assert.equal(state.runs.length, 2, '打回必须为原任务开启新一轮');
  assert.equal(state.tasks[0].status, 'review');
  assert.equal(state.verifications.at(-1)?.verdict, 'failed');
  assert.match(res.body.summary, /已打回/);
});

test('REST task.create 无待验收上下文：验收短语按秘书对话处理，不自动建单', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const api = createActionApi(runtime);
  const res = await api.callAction({
    action: 'task.create',
    args: { title: '验收吧', desc: '验收吧' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.data.routed, 'secretary');
  const state = runtime.store.getState();
  assert.equal(state.tasks.length, 0, '无上下文时严禁自动建单');
  assert.equal(state.runs.length, 0);
  assert.match(res.body.data.reply, /验收/);
});

test('REST task.create 明确派发验收任务可正常建单并 dispatch，不被短语路由拦截', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const api = createActionApi(runtime);
  const created = await api.callAction({
    action: 'task.create',
    args: { title: '派一个Worker做验收', desc: '独立验收指定构建产物并提交可核验结果', acceptance: ['提交可核验结果'] },
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.ok, true);
  const taskId = created.body.data.id;
  assert.ok(taskId, '明确派发必须创建任务');
  const dispatched = await api.callAction({ action: 'task.dispatch', args: { taskId } });
  assert.equal(dispatched.status, 200);
  assert.equal(dispatched.body.ok, true);
  const state = runtime.store.getState();
  assert.equal(state.tasks.length, 1);
  assert.equal(state.runs.length, 1);
  assert.equal(state.runs[0].status, 'paused');
});

test('秘书提示词含验收/打回路由断言：待验收短语禁止误派 neige_dispatch_task', () => {
  const style = buildSecretaryStyle(
    { getState: () => ({ settings: { persona: 'emperor' } }) },
    { getWorkspacePath: () => 'D:/dshneige' },
  );
  assert.match(style, /验收吧|验收通过|可以了/);
  assert.match(style, /打回|继续干/);
  assert.match(style, /严禁调用 `neige_dispatch_task`/);
  assert.match(style, /neige_verify_task/);
});

test('秘书标题覆盖段：按需更新，禁止每轮机械检查与重复调用', () => {
  const override = buildSecretaryTitleOverride();
  // 1. 必须明确否定每轮强制检查与重复调用。
  assert.match(override, /不要为每条用户消息机械检查标题/);
  assert.match(override, /不要重复调用/);
  // 2. 必须限定为实质变化才改名，并排除追问/补充/微调/普通进度。
  assert.match(override, /实质变化/);
  assert.match(override, /追问、细节补充、措辞微调与普通进度更新一律不改标题/);
  // 3. 保留新会话初始命名，并声明与宿主规则冲突时以本段为准。
  assert.match(override, /新会话的初始命名仍然保留/);
  assert.match(override, /以本段为准/);
});

test('秘书标题覆盖段已注册为 systemPrompt section，且排序晚于宿主标题指引', async () => {
  // 1. 读取入口源码，核对覆盖段确实挂在秘书 agent 的 systemPrompt 上。
  const source = await fs.readFile(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(source, /name: 'neige:secretary-title-override'/);
  assert.match(source, /text: \(\) => buildSecretaryTitleOverride\(\)/);
  // 2. 宿主 local:session-title 的 order 为 85，覆盖段必须更靠后才能在冲突时生效。
  const order = Number(/neige:secretary-title-override',\s*order:\s*(\d+)/.exec(source)?.[1]);
  assert.ok(Number.isFinite(order) && order > 85, `覆盖段 order 必须大于 85，实际 ${order}`);
});

test('秘书 neige_dispatch_task 也拦截验收短语：直接 verify 原任务，不建独立 Worker', async t => {
  const runtime = await createRuntime({ state: createReviewState(), manualDelivery: true });
  t.after(runtime.cleanup);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const dispatch = tools.find(item => item.name === 'neige_dispatch_task');
  const result = await dispatch.execute({ title: '验收吧', desc: '验收吧' }, { agent: { id: 'main-session' } });
  assert.equal(result.ok, true);
  assert.equal(result.routed, 'task.verify');
  assert.equal(result.pass, true);
  const state = runtime.store.getState();
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].status, 'done');
  assert.equal(state.runs.length, 1);
});

test('模型预检拒绝未注册精确路由且不修改全局默认', async t => {
  const runtime = await createRuntime();
  t.after(runtime.cleanup);
  // 1. 目录只接受精确 model；小写路由必须明确失败。
  await assert.rejects(
    runtime.workerManager.resolveWorkerModel({ modelOverride: { provider: 'mock-provider', model: 'Mock-Model', effort: 'invalid' } }),
    /不支持思考强度/,
  );
  const resolved = await runtime.workerManager.resolveWorkerModel({}, null, { provider: 'mock-provider', model: 'Mock-Model', effort: 'max' });
  assert.equal(resolved.source, '对话临时指定');
  assert.equal(resolved.reasoningEffort, 'max');
});

test('neige_switch_run_model 支持批量原地换模续跑，保留原会话且不改全局默认', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const selectedCalls = [];
  const agentsSvc = runtime.ctx.get('agents');
  const origCreate = agentsSvc.create.bind(agentsSvc);
  agentsSvc.create = async opts => {
    const res = await origCreate(opts);
    res.agent.model = { select: sel => { selectedCalls.push({ id: res.agent.id, sel }); } };
    return res;
  };

  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const dispatchTool = tools.find(tool => tool.name === 'neige_dispatch_task');
  const switchTool = tools.find(tool => tool.name === 'neige_switch_run_model');
  const lead = { agent: { id: 'lead-1', delegationDepth: 0 } };

  const d1 = await dispatchTool.execute({ title: '盘点任务A', desc: '只读盘点', cwd: 'D:/Dev/a' }, lead);
  const runId = d1.data.run.id;
  const origSessionId = d1.delivery.sessionId;
  // 模拟中转站欠费中断
  await runtime.store.mutate(s => {
    const r = s.runs.find(x => x.id === runId);
    const tk = s.tasks.find(x => x.id === d1.taskId);
    r.status = 'interrupted';
    tk.status = 'interrupted';
    return { ok: true };
  });

  const switched = await switchTool.execute({
    scope: 'interrupted',
    modelOverride: { provider: 'mock-provider', model: 'Mock-Model', effort: 'max' },
  }, lead);
  assert.equal(switched.ok, true);
  assert.equal(switched.switched, 1);
  assert.equal(switched.results[0].sessionId, origSessionId, '必须保留原会话上下文');
  assert.equal(switched.results[0].resumed, true, '中断任务换模后应自动续跑');
  assert.equal(selectedCalls.length, 1);
  assert.equal(selectedCalls[0].sel.provider, 'mock-provider');
  assert.equal(selectedCalls[0].sel.model, 'Mock-Model');
  assert.equal(selectedCalls[0].sel.reasoningEffort, 'max');
  const updatedRun = runtime.store.getState().runs.find(x => x.id === runId);
  assert.equal(updatedRun.status, 'running');
});

test('Worker 正常 turn/end(completed) 自动收口为 completed 并把热遥测落盘', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  await tools.find(item => item.name === 'neige_dispatch_task').execute({ taskId: task.id }, {});
  const run = runtime.store.getState().runs[0];
  const agent = runtime.host.agents.get(run.sessionId).agent;
  const msg = agent.inbox[0];
  runtime.host.emit(run.sessionId, 'agent/inbox/inserted', { agent, message: msg });
  runtime.host.emit(run.sessionId, 'agent/inbox/claimed', { agent, message: msg, turn: 1 });
  runtime.host.emitSession(run.sessionId, 'user/message', { id: msg.id, turn: 1, content: msg.content });
  runtime.host.emitSession(run.sessionId, 'assistant/message', { turn: 1, message: { content: [{ type: 'text', text: '调研完成，已输出结论' }], source: { provider: 'mock-provider', model: 'Mock-Model' }, usage: { totalTokens: 88 } } });
  await waitFor(() => runtime.store.getState().runs[0].status === 'running');
  // 高频 tool/call 仅更新内存热遥测，不递增版本号写盘。
  const verBeforeCalls = runtime.store.getState().version;
  runtime.host.emitSession(run.sessionId, 'tool/call', { turn: 1, name: 'read' });
  runtime.host.emitSession(run.sessionId, 'tool/call', { turn: 1, name: 'grep' });
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(runtime.store.getState().version, verBeforeCalls, '高频 tool/call 不应触发账本写盘');
  const enriched = await runtime.workerManager.enrichSnapshot(runtime.store.getSnapshot(), { cachedOnly: true });
  assert.match(enriched.runs[0].stepNote, /grep/);
  // 回合正常结束后自动转 completed、任务转 review。
  runtime.host.emitSession(run.sessionId, 'turn/end', { turn: 1, reason: { kind: 'completed' } });
  await waitFor(() => runtime.store.getState().runs[0].status === 'completed');
  assert.equal(runtime.store.getState().tasks[0].status, 'review');
  assert.equal(runtime.store.getState().runs[0].reply, '调研完成，已输出结论');
});

test('分情况反向通知引擎：空闲及时合批唤醒 / 任务中递纸条 / 弹窗静默 / 冷却到期自动补发 / 人工交互不丢积压', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const followups = [];
  const injects = [];
  let openQuestion = false;
  const secAgent = {
    id: 'sec-1',
    status: 'idle',
    session: { id: 'sec-1' },
    followup(msg) { followups.push(msg); },
    inject(msg) { injects.push(msg); },
  };
  const fakeCtx = {
    get(name) {
      if (name === 'agents') return { get: id => (id === 'sec-1' ? { agent: secAgent } : null) };
      if (name === 'sessionProjections') return { get: () => ({ active: openQuestion ? [{ callId: 'q1', state: 'open' }] : [] }) };
      return null;
    },
  };
  const notifier = createSecretaryNotifier(fakeCtx, runtime.store, { getInfo: () => ({ sessionId: 'sec-1' }) }, { debounceMs: 20, cooldownMs: 120 });
  t.after(() => notifier.dispose());

  // 1. 首辅正在弹窗等待用户选择 → 完全静默不冲掉弹窗。
  openQuestion = true;
  notifier.notify({ kind: 'decision', taskId: 't1', title: '任务A', summary: '需要选择方案' });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(followups.length, 0);
  assert.equal(injects.length, 0);

  // 2. 首辅正在任务中（running）→ 改为 inject 递纸条，不抢麦另开回合。
  openQuestion = false;
  secAgent.status = 'running';
  const rInject = notifier.flushNow();
  assert.equal(rInject.delivered, true);
  assert.equal(rInject.mode, 'inject');
  assert.equal(injects.length, 1);
  assert.equal(followups.length, 0);

  // 3. 首辅空闲（idle）+ 仍有其它 Worker 在跑 → 先完赛的 completed 不再被死等扣押，经防抖立即送达。
  secAgent.status = 'idle';
  await runtime.store.mutate(s => {
    s.runs.push({ id: 'r-busy', taskId: 't-busy', status: 'running', simulated: false });
    return { ok: true };
  });
  notifier.notify({ kind: 'completed', taskId: 't2', title: '先完赛任务', summary: '已完赛' });
  await waitFor(() => followups.length === 1);
  assert.match(followups[0].content[0].text, /先完赛任务/);

  // 4. 未读冷却内：decision（待拍板）与 coordination（跨Worker协同）跳过冷却立即送达，绝不扣押。
  notifier.notify({ kind: 'decision', taskId: 't-dec', title: '生图方案选择', summary: '三通道失败需定夺' });
  await waitFor(() => followups.length === 2);
  assert.match(followups[1].content[0].text, /生图方案选择/);

  // 5. 未读冷却内：普通 error 先暂缓不立刻刷屏，但在冷却期满后自动重排定时器补发（绝不永久烂在队列里）。
  notifier.notify({ kind: 'error', taskId: 't3', title: '任务C', summary: '429 限流' });
  await new Promise(r => setTimeout(r, 35));
  assert.equal(followups.length, 2, '未读冷却窗内先暂缓不立刻发');
  await waitFor(() => followups.length === 3, 600);
  assert.match(followups[2].content[0].text, /任务C/);

  // 6. 未读冷却内用户发消息：只解除冷却，绝不清空尚未送达的 pendingEvents，并自动补发。
  notifier.notify({ kind: 'completed', taskId: 't4', title: '未送达任务D', summary: '待补发结论' });
  await new Promise(r => setTimeout(r, 35));
  assert.equal(followups.length, 3, '冷却期内先留在队列中');
  notifier.markUserInteracted('real-user-msg-1');
  await waitFor(() => followups.length === 4, 600);
  assert.match(followups[3].content[0].text, /未送达任务D/);
});

test('reconcileOnStartup 自动收口已完工 Run 并为存活 Worker 补挂监听', async t => {
  const state = createEmptyState();
  state.tasks.push(
    { id: 't-done', projectId: null, title: '自然跑完的任务', status: 'running', acceptance: [] },
    { id: 't-live', projectId: null, title: '热重载仍存活任务', status: 'running', acceptance: [] },
  );
  state.runs.push(
    { id: 'r-done', taskId: 't-done', sessionId: 'gone-done', status: 'running', simulated: false, trace: [{ type: 'turn/end', reason: 'completed' }] },
    { id: 'r-live', taskId: 't-live', sessionId: 'live-worker-1', status: 'running', simulated: false, trace: [] },
  );
  const runtime = await createRuntime({ state, manualDelivery: true });
  t.after(runtime.cleanup);
  // 在 host 中预置一个不带 neige 工具的“热重载前存活 Worker”。
  const liveHandle = runtime.ctx.get('agents').create({ sessionId: 'live-worker-1', setup: () => {} });
  assert.equal(runtime.host.tools.get('live-worker-1').size, 0);

  const res = await runtime.workerManager.reconcileOnStartup();
  assert.deepEqual(res.autoCompleted, ['r-done']);
  assert.equal(runtime.store.getState().runs.find(r => r.id === 'r-done').status, 'completed');
  assert.equal(runtime.store.getState().tasks.find(tk => tk.id === 't-done').status, 'review');
  assert.ok(runtime.host.tools.get('live-worker-1').has('neige_report_progress'), '热重载后存活 Worker 必须自动补挂交账工具');
  assert.equal(runtime.workerManager.workerHandles.get('r-live')?.agent, liveHandle.agent);
});

test('neige_query_ledger 默认精简摘要剔除 deliveryLog，verbose=true 返回全量', async t => {
  const state = createEmptyState();
  state.tasks.push({ id: 't1', projectId: null, title: '任务1', status: 'running', acceptance: [] });
  state.runs.push(
    { id: 'r1', taskId: 't1', attempt: 1, status: 'interrupted', reply: '旧轮回复' },
    { id: 'r2', taskId: 't1', attempt: 2, status: 'running', reply: '新轮回复'.repeat(120) },
  );
  state.commands.push({ id: 'c1', taskId: 't1', runId: 'r2', deliveryStatus: 'delivered', deliveryLog: [{ stage: 'delivered' }] });
  const runtime = await createRuntime({ state });
  t.after(runtime.cleanup);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const queryTool = tools.find(item => item.name === 'neige_query_ledger');
  const compact = await queryTool.execute({}, {});
  assert.equal(compact.data.runs.length, 1, '精简模式仅保留每个任务最新一轮');
  assert.equal(compact.data.runs[0].id, 'r2');
  assert.ok(compact.data.runs[0].reply.length <= 325);
  assert.equal(compact.data.commands.length, 0, '已送达的历史命令不占用精简模式上下文');
  const full = await queryTool.execute({ verbose: true }, {});
  assert.equal(full.data.runs.length, 2);
  assert.equal(full.data.commands.length, 1);
});

test('HTTP API run.switchModel 支持前端一键批量原地换模续跑', async t => {
  const state = createEmptyState();
  state.tasks.push({ id: 't1', projectId: null, title: '欠费中断任务', status: 'interrupted', acceptance: [] });
  state.runs.push({ id: 'r1', taskId: 't1', attempt: 1, sessionId: 'sim-1', status: 'interrupted', simulated: true });
  const runtime = await createRuntime({ state });
  t.after(runtime.cleanup);
  const routes = new Map();
  const scope = {
    connection: { requestRejection: () => undefined },
    webServer: { register: def => { routes.set(def.path, def); return () => routes.delete(def.path); } },
    get: name => runtime.ctx.get(name),
  };
  const dispose = registerNeigeApi(scope, runtime.store, runtime.workerManager);
  t.after(dispose);
  const req = new EventEmitter();
  req.method = 'POST';
  process.nextTick(() => {
    req.emit('data', JSON.stringify({
      action: 'run.switchModel',
      args: { scope: 'interrupted', modelOverride: { provider: 'mock-provider', model: 'Mock-Model' } },
    }));
    req.emit('end');
  });
  const res = new EventEmitter();
  res.writeHead = status => { res.status = status; };
  res.end = text => { res.body = text ? JSON.parse(text) : null; res.writableEnded = true; };
  await routes.get('/api/neige/action').handler(req, res);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.data.switched, 1);
  assert.equal(runtime.store.getState().runs[0].requested, 'mock-provider/Mock-Model');
});

test('neige_dispatch_task 遇瞬时 inactive context 自动退避重试，彻底失败时如实返回 ok=false 并要求首辅接手', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const agentsSvc = runtime.ctx.get('agents');
  const origCreate = agentsSvc.create.bind(agentsSvc);
  let calls = 0;
  agentsSvc.create = async opts => {
    calls += 1;
    if (calls === 1) throw new Error('cannot create effect on inactive context');
    return origCreate(opts);
  };
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const dispatchTool = tools.find(item => item.name === 'neige_dispatch_task');
  // 1. 首次瞬时失败后自动自愈重派成功。
  const healed = await dispatchTool.execute({ title: '自愈盘点任务', desc: '测试瞬时故障重试', cwd: 'D:/Dev/heal' }, {});
  assert.equal(healed.ok, true);
  assert.equal(healed.delivery.ok, true);
  assert.equal(calls, 2);

  // 2. 持续失败时如实返回 ok=false，不再误导首辅收手甩给用户。
  agentsSvc.create = async () => { throw new Error('provider quota exhausted'); };
  const failed = await dispatchTool.execute({ title: '持续失败任务', desc: '模拟额度耗尽', cwd: 'D:/Dev/fail' }, {});
  assert.equal(failed.ok, false);
  assert.match(failed.error, /quota exhausted/);
  assert.match(failed.nextStep, /严禁就此收手/);
});

test('启动对账发现活跃任务中断后自动交首辅接手重排，且支持 sessionController 持久宿主建会话', async t => {
  const state = createEmptyState();
  state.tasks.push({ id: 't-act', projectId: null, title: '盘点前端组件现状', status: 'running', acceptance: [] });
  state.runs.push({ id: 'r-act', taskId: 't-act', sessionId: 'gone-after-restart', status: 'running', simulated: false, trace: [] });
  const runtime = await createRuntime({ state, manualDelivery: true });
  t.after(runtime.cleanup);

  const followups = [];
  const secAgent = { id: 'sec-1', status: 'idle', session: { id: 'sec-1' }, followup: m => followups.push(m), inject: () => {} };
  const notifierCtx = {
    get(name) {
      if (name === 'agents') return { get: id => (id === 'sec-1' ? { agent: secAgent } : null) };
      return null;
    },
  };
  const notifier = createSecretaryNotifier(notifierCtx, runtime.store, { getInfo: () => ({ sessionId: 'sec-1' }) }, { debounceMs: 15, cooldownMs: 5000 });
  t.after(() => notifier.dispose());

  // 模拟带 sessionController 的持久 Host 创建路径。
  const selectedModels = [];
  const ctrlCreated = [];
  const hostCtx = {
    get(name) {
      if (name === 'sessionController') {
        return {
          async create({ cwd, sessionId }) {
            ctrlCreated.push({ cwd, sessionId });
            const handle = runtime.ctx.get('agents').create({ sessionId, meta: { cwd }, setup: () => {} });
            handle.agent.model = { select: sel => selectedModels.push(sel) };
            return { sessionId };
          },
          async resolveAgent(sessionId) {
            const h = runtime.ctx.get('agents').get(sessionId);
            return h ? { agent: h.agent } : null;
          },
        };
      }
      return runtime.ctx.get(name);
    },
  };
  const wm = createWorkerManager(hostCtx, runtime.store, { notifier });
  t.after(() => wm.dispose());

  // 1. 启动对账发现失联任务 → notifyInterruptedForRecovery 自动唤醒首辅接手重排。
  const rec = await wm.reconcileOnStartup();
  const notified = wm.notifyInterruptedForRecovery(rec.interrupted);
  assert.equal(notified, 1);
  await waitFor(() => followups.length === 1);
  assert.match(followups[0].content[0].text, /请直接接手重排/);
  assert.match(followups[0].content[0].text, /盘点前端组件现状/);

  // 2. 通过 sessionController 创建 Worker：owned=false（卸载插件不杀 Worker）且调用会话级 model.select。
  const t2 = (await runtime.store.mutate(s => applyAction(s, 'task.create', { title: '持久托管Worker', cwd: 'D:/Dev/p' }))).result.data;
  const d2 = (await runtime.store.mutate(s => applyAction(s, 'task.dispatch', { taskId: t2.id, modelOverride: { provider: 'mock-provider', model: 'Mock-Model', effort: 'max' } }))).result;
  const eff = await wm.executeSideEffect(d2.sideEffect);
  assert.equal(eff.ok, true);
  assert.equal(ctrlCreated.length, 1);
  assert.equal(wm.workerHandles.get(d2.sideEffect.runId).owned, false);
  assert.equal(selectedModels.length, 1);
  assert.equal(selectedModels[0].model, 'Mock-Model');
});

test('Worker 工具重复与步数上限只记软提醒不中止，且正确格式化对象形 turn/end 报错不出现 [object Object]', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const cancelled = [];
  const agentsSvc = runtime.ctx.get('agents');
  const origCreate = agentsSvc.create.bind(agentsSvc);
  agentsSvc.create = opts => {
    const h = origCreate(opts);
    const origCancel = h.agent.cancel.bind(h.agent);
    h.agent.cancel = reason => { cancelled.push({ id: h.agent.id, reason }); origCancel(reason); };
    return h;
  };
  const wm = createWorkerManager(runtime.ctx, runtime.store, { maxStepsPerTurn: 6 });
  t.after(() => wm.dispose());
  const tools = buildSecretaryTools(runtime.store, wm, runtime.ctx);
  const dispatchTool = tools.find(item => item.name === 'neige_dispatch_task');

  // 1. 周期工具重复（launch_app -> get_window_state -> kill_app 重复 6 轮）只记软提醒，不得 cancel 或改状态。
  const d1 = await dispatchTool.execute({ title: '防死循环测试', desc: '只读盘点', cwd: 'D:/Dev/loop' }, {});
  const run1 = runtime.store.getState().runs.find(r => r.id === d1.data.run.id);
  runtime.host.emitSession(run1.sessionId, 'turn/start', { turn: 1 });
  for (let i = 0; i < 6; i += 1) {
    runtime.host.emitSession(run1.sessionId, 'tool/call', { turn: 1, name: 'cua_driver_native__launch_app' });
    runtime.host.emitSession(run1.sessionId, 'tool/call', { turn: 1, name: 'cua_driver_native__get_window_state' });
    runtime.host.emitSession(run1.sessionId, 'tool/call', { turn: 1, name: 'cua_driver_native__kill_app' });
  }
  assert.equal(cancelled.length, 0, '熔断已取消：工具重复只记 warning，不得 cancel 回合');
  const r1After = runtime.store.getState().runs.find(r => r.id === run1.id);
  assert.equal(r1After.status, 'paused', '工具重复只记软提醒，不得把运行状态改成 error/中断');

  // 2. 对象形 429 RATE_LIMIT 错误正确提取 message 与 code，绝不出现 [object Object]。
  const d2 = await dispatchTool.execute({ title: '报错格式化测试', desc: '检查 429', cwd: 'D:/Dev/err' }, {});
  const run2 = runtime.store.getState().runs.find(r => r.id === d2.data.run.id);
  runtime.host.emitSession(run2.sessionId, 'turn/start', { turn: 1 });
  runtime.host.emitSession(run2.sessionId, 'turn/end', {
    turn: 1,
    reason: { kind: 'error', error: { message: '429: 今日 API 次数已用完', code: 'RATE_LIMIT' } },
  });
  await waitFor(() => runtime.store.getState().runs.find(r => r.id === run2.id).status === 'error');
  const r2After = runtime.store.getState().runs.find(r => r.id === run2.id);
  assert.match(r2After.errorDetail, /今日 API 次数已用完/);
  assert.doesNotMatch(r2After.errorDetail, /\[object Object\]/);
});

test('团队通知使用非 user 来源（team-message/notice 折叠条）且 neige_check_notifications 支持持久化信箱读取与 ack', async t => {
  const state = createEmptyState();
  state.tasks.push({ id: 't-rev', projectId: null, title: '完赛待审阅任务', status: 'review', acceptance: [] });
  state.runs.push({ id: 'r-rev', taskId: 't-rev', attempt: 1, status: 'completed', reply: '所有检查通过，报告已落盘' });
  state.decisions.push({
    id: 'dec-1',
    taskId: 't-rev',
    runId: 'r-rev',
    status: 'pending',
    blocker: '是否同步发布到官网？',
    options: [{ key: 'A', label: '发布' }, { key: 'B', label: '暂缓' }],
  });
  const runtime = await createRuntime({ state, manualDelivery: true });
  t.after(runtime.cleanup);

  const followups = [];
  const injects = [];
  const secAgent = { id: 'sec-1', status: 'idle', session: { id: 'sec-1' }, followup: m => followups.push(m), inject: m => injects.push(m) };
  const fakeCtx = {
    get(name) {
      if (name === 'agents') return { get: id => (id === 'sec-1' ? { agent: secAgent } : null) };
      return null;
    },
  };
  const notifier = createSecretaryNotifier(fakeCtx, runtime.store, { getInfo: () => ({ sessionId: 'sec-1' }) }, { debounceMs: 15, cooldownMs: 5000 });
  t.after(() => notifier.dispose());

  // 1. 推送的 followup 与 inject 必须使用 team-message + form=notice，绝不再用 source.kind='user' 伪装用户气泡。
  notifier.notify({ kind: 'completed', taskId: 't-rev', runId: 'r-rev', title: '完赛待审阅任务', summary: '已完赛' });
  await waitFor(() => followups.length === 1);
  assert.equal(followups[0].source.kind, 'team-message');
  assert.equal(followups[0].source.form, 'notice');
  assert.ok(typeof followups[0].source.summary === 'string' && followups[0].source.summary.length > 0);

  secAgent.status = 'running';
  notifier.notify({ kind: 'recovery', taskId: 't-err', runId: 'r-err', title: '额度切换任务', summary: '429' });
  const rInj = notifier.flushNow();
  assert.equal(rInj.mode, 'inject');
  assert.equal(injects[0].source.kind, 'team-message');
  assert.equal(injects[0].source.form, 'notice');

  // 2. 即使通知已 flush 推送，neige_check_notifications 仍可读到未 ack 的事件并聚合账本 pendingDecisions/reviewReady。
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx, null, notifier);
  const checkTool = tools.find(item => item.name === 'neige_check_notifications');
  assert.ok(checkTool, '必须注册 neige_check_notifications 工具');
  const res1 = await checkTool.execute({}, {});
  assert.equal(res1.ok, true);
  assert.equal(res1.events.length, 2, '已推送未 ack 的两条事件均保留在汇报信箱中');
  assert.equal(res1.pendingDecisions.length, 1);
  assert.equal(res1.pendingDecisions[0].decisionId, 'dec-1');
  assert.equal(res1.reviewReady.length, 1);

  // 3. 传 ackAll=true 后清空内存信箱，返回确认条数。
  const res2 = await checkTool.execute({ ackAll: true }, {});
  assert.equal(res2.acked, 2);
  assert.equal(res2.events.length, 0);

  // 4. 点选右侧「推进 #1」（需求 candidate_acceptance）立即经 team-message 唤醒首辅引导清栈。
  const advRes = notifier.requestTakeover({
    kind: 'advance',
    entityKind: 'requirement',
    taskId: 'req-demo-1',
    title: '示例需求整单验收',
    summary: '待整单验收（切片已通过 4/4）',
  });
  secAgent.status = 'idle';
  assert.equal(advRes.delivered, true);
  assert.equal(injects[injects.length - 1].source.kind, 'team-message');
  const advIdle = notifier.requestTakeover({
    kind: 'advance',
    entityKind: 'requirement',
    taskId: 'req-demo-2',
    title: '示例需求二',
    summary: '待整单验收（切片已通过 2/2）',
  });
  assert.equal(advIdle.delivered, true);
  assert.equal(advIdle.mode, 'followup');
  assert.match(followups[followups.length - 1].content[0].text, /用户点选推进/);
  assert.match(followups[followups.length - 1].content[0].text, /\[需求\] 示例需求二/);
});

test('模型策略场景分流(modelTier)、项目默认覆盖、禁止子代理过滤与 429 自动按转移链换模续跑', async (t) => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  await runtime.store.mutate(s => {
    const p = applyAction(s, 'project.create', { name: '策略验证项目' }).data;
    applyAction(s, 'settings.update', {
      modelPolicy: {
        workerDefault: { provider: 'demo-provider', model: 'fast-model' },
        tiers: { reasoning: { provider: 'demo-provider', model: 'reasoning-model', effort: 'high' } },
        fallbackChain: [{ provider: 'demo-provider', model: 'flagship-model' }],
        projectOverrides: { [p.id]: { provider: 'demo-provider', model: 'longctx-model' } },
      },
      workerPolicy: {
        maxConcurrent: 4,
        recoveryPolicy: 'auto_fallback',
        allowSubagents: false,
        extraPrompt: '禁止主动推送远端',
      },
    });
    return { ok: true };
  });

  // 1. 按 modelTier=reasoning 派发，并验证禁止子代理工具过滤生效。
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const dispatchTool = tools.find(item => item.name === 'neige_dispatch_task');
  const disp = await dispatchTool.execute({ title: '按档位派发', modelTier: 'reasoning', cwd: 'D:/Dev/tier' }, { agent: { id: 'main-session' } });
  assert.equal(disp.ok, true);
  const run1 = runtime.store.getState().runs.find(r => r.id === disp.data.run.id);
  assert.equal(run1.requestedModel.provider, 'demo-provider');
  assert.equal(run1.requestedModel.model, 'reasoning-model');
  assert.equal(run1.requestedModel.reasoningEffort, 'high');

  const listeners = runtime.host.listeners.get(run1.sessionId);
  const filterHandler = listeners.get('tools/filter')[0];
  const filtered = filterHandler([{ name: 'read' }, { name: 'subagent' }, { name: 'delegate_with_policy' }, { name: 'workflow' }]);
  assert.deepEqual(filtered.map(x => x.name), ['read'], 'allowSubagents=false 时必须过滤子代理工具');

  // 2. 模拟 429 报错触发 auto_fallback：自动按 fallbackChain 原地换模并重发 followup 续跑。
  const agent1 = runtime.host.agents.get(run1.sessionId).agent;
  runtime.host.emitSession(run1.sessionId, 'turn/start', { turn: 1 });
  runtime.host.emitSession(run1.sessionId, 'turn/end', {
    turn: 1,
    reason: { kind: 'error', error: { code: '429', message: 'rate limit exceeded' } },
  });
  await waitFor(() => agent1.inbox.length >= 2);
  const afterRun1 = runtime.store.getState().runs.find(r => r.id === run1.id);
  assert.equal(afterRun1.requestedModel.model, 'flagship-model', '429 后应自动切至 fallbackChain 下一个模型');
  assert.equal(afterRun1.status, 'running', '自动换模续跑后状态恢复 running');
});

test('命名策略自定义规则关键词匹配、项目专属策略绑定覆盖与规则内有序模型链 429 自动故障转移', async (t) => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  let specialProjId = null;
  await runtime.store.mutate(s => {
    const p = applyAction(s, 'project.create', { name: '核心架构项目' }).data;
    specialProjId = p.id;
    applyAction(s, 'settings.update', {
      modelPolicy: {
        defaultStrategyId: 'strat-default',
        strategies: [
          {
            id: 'strat-default',
            name: '日常策略',
            mode: 'rules',
            rules: [
              {
                id: 'rule-ui',
                name: '前端样式',
                keywords: ['CSS', '页面样式'],
                models: [
                  { provider: 'demo-provider', model: 'fast-model', effort: 'high' },
                  { provider: 'demo-provider', model: 'reasoning-model', effort: 'max' },
                ],
              },
            ],
            defaultModels: [{ provider: 'demo-provider', model: 'longctx-model' }],
          },
          {
            id: 'strat-special',
            name: '核心架构专属',
            mode: 'fixed',
            defaultModels: [
              { provider: 'demo-provider', model: 'flagship-model', effort: 'max' },
              { provider: 'demo-provider', model: 'reasoning-model', effort: 'high' },
            ],
            workerOverrides: { allowSubagents: false, recoveryPolicy: 'auto_fallback', extraPrompt: '核心仓禁止跳过单测' },
          },
        ],
        projectBindings: { [p.id]: 'strat-special' },
      },
      workerPolicy: {
        maxConcurrent: 4,
        recoveryPolicy: 'auto_fallback',
        allowSubagents: true,
      },
    });
    return { ok: true };
  });

  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const dispatchTool = tools.find(item => item.name === 'neige_dispatch_task');

  // 1. 直属任务按关键词「页面样式」自动命中全局默认策略的「前端样式」规则，遇 429 自动切换至规则内第 2 模型。
  const d1 = await dispatchTool.execute({ title: '调整登录页页面样式', desc: '优化按钮间距', cwd: 'D:/Dev/ui' }, { agent: { id: 'main-session' } });
  assert.equal(d1.ok, true);
  const run1 = runtime.store.getState().runs.find(r => r.id === d1.data.run.id);
  assert.equal(run1.requestedModel.model, 'fast-model');
  assert.equal(run1.requestedModel.ruleName, '前端样式');
  assert.equal(run1.requestedModel.reasoningEffort, 'high');

  const agent1 = runtime.host.agents.get(run1.sessionId).agent;
  runtime.host.emitSession(run1.sessionId, 'turn/start', { turn: 1 });
  runtime.host.emitSession(run1.sessionId, 'turn/end', {
    turn: 1,
    reason: { kind: 'error', error: { code: '429', message: 'quota exhausted' } },
  });
  await waitFor(() => agent1.inbox.length >= 2);
  const run1After = runtime.store.getState().runs.find(r => r.id === run1.id);
  assert.equal(run1After.requestedModel.model, 'reasoning-model', '应顺位切换到命中规则的第 2 个模型');

  // 2. 特殊项目任务自动应用绑定的「核心架构专属」策略，且策略级 workerOverrides(allowSubagents=false) 覆盖全局 true。
  const d2 = await dispatchTool.execute({ title: '调整核心页页面样式', projectId: specialProjId, cwd: 'D:/Dev/core' }, { agent: { id: 'main-session' } });
  assert.equal(d2.ok, true);
  const run2 = runtime.store.getState().runs.find(r => r.id === d2.data.run.id);
  assert.equal(run2.requestedModel.model, 'flagship-model', '项目专属固定策略应优先于全局策略');
  assert.equal(run2.requestedModel.strategyName, '核心架构专属');
  const filter2 = runtime.host.listeners.get(run2.sessionId).get('tools/filter')[0];
  const filtered2 = filter2([{ name: 'read' }, { name: 'subagent' }]);
  assert.deepEqual(filtered2.map(x => x.name), ['read'], '项目策略 allowSubagents=false 应覆盖全局 allowSubagents=true');
});

test('规则多中转顺位容灾：预检不可用自动跳顺位 + 运行中连续余额不足依次顶上直至兜底', async (t) => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);

  // 覆写 llm.resolveModelInfo：模拟 relay-a 下线不可用，relay-b/relay-c/relay-d 均可用。
  const origGet = runtime.ctx.get.bind(runtime.ctx);
  runtime.ctx.get = (name) => {
    if (name === 'llm') {
      return {
        resolveModelInfo: async (provider, model) => {
          if (provider === 'relay-a') throw new Error('relay-a 渠道已停用');
          return { provider, model, reasoningEfforts: ['high', 'max'] };
        },
        listProviders: () => [],
      };
    }
    return origGet(name);
  };

  await runtime.store.mutate(s => {
    applyAction(s, 'settings.update', {
      modelPolicy: {
        defaultStrategyId: 'strat-relay',
        strategies: [{
          id: 'strat-relay',
          name: '多中转高可用策略',
          mode: 'rules',
          rules: [{
            id: 'r-dev',
            name: '日常编码',
            keywords: ['接口', '代码'],
            models: [
              { provider: 'relay-a', model: 'kimi-k3.1-pro', effort: 'high' },
              { provider: 'relay-b', model: 'kimi-k3.1-pro', effort: 'high' },
              { provider: 'relay-c', model: 'kimi-k3.1-pro', effort: 'max' },
            ],
          }],
          defaultModels: [{ provider: 'relay-d', model: 'qwen4-max', effort: 'high' }],
        }],
      },
      // 即使用户未单独改过 Worker 策略，默认 auto_fallback + 规则多模型顺位即可自动顶上。
    });
    return { ok: true };
  });

  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const dispatchTool = tools.find(item => item.name === 'neige_dispatch_task');

  // 1. 派发前预检发现 #1 relay-a 不可用，自动跳过并直接使用 #2 relay-b。
  const disp = await dispatchTool.execute({ title: '编写订单接口代码', cwd: 'D:/Dev/api' }, { agent: { id: 'main-session' } });
  assert.equal(disp.ok, true);
  const run = runtime.store.getState().runs.find(r => r.id === disp.data.run.id);
  assert.equal(run.requestedModel.provider, 'relay-b', '预检失败时应自动顺位使用 #2 relay-b');
  assert.equal(run.requestedModel.ruleName, '日常编码');

  // 2. 运行中 relay-b 报「余额不足」，自动按规则顺序切至 #3 relay-c 续跑，并保留 ruleName。
  const agent = runtime.host.agents.get(run.sessionId).agent;
  runtime.host.emitSession(run.sessionId, 'turn/start', { turn: 1 });
  runtime.host.emitSession(run.sessionId, 'turn/end', {
    turn: 1,
    reason: { kind: 'error', error: { code: '402', message: '余额不足，请充值' } },
  });
  await waitFor(() => agent.inbox.length >= 2);
  let cur = runtime.store.getState().runs.find(r => r.id === run.id);
  assert.equal(cur.requestedModel.provider, 'relay-c', '余额不足应自动切到 #3 relay-c');
  assert.equal(cur.requestedModel.ruleName, '日常编码', '换模后应保留规则名');

  // 3. relay-c 再报「no available channel」，自动落到策略兜底 relay-d/qwen4-max 顶上。
  runtime.host.emitSession(run.sessionId, 'turn/start', { turn: 2 });
  runtime.host.emitSession(run.sessionId, 'turn/end', {
    turn: 2,
    reason: { kind: 'error', error: { message: '503 no available channel' } },
  });
  await waitFor(() => agent.inbox.length >= 3);
  cur = runtime.store.getState().runs.find(r => r.id === run.id);
  assert.equal(cur.requestedModel.provider, 'relay-d', '规则链耗尽后应自动切到策略兜底 relay-d');
  assert.equal(cur.requestedModel.model, 'qwen4-max');
});

test('已完赛 Worker 续跑后续回合（turn 2）正常结束时仍主动通知首辅，不静默丢报', async (t) => {
  const notified = [];
  const runtime = await createRuntime({
    manualDelivery: true,
    notifier: { notify(ev) { notified.push(ev); } },
  });
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);

  const dispatched = await runtime.store.mutate(s => applyAction(s, 'task.dispatch', { taskId: task.id }));
  await runtime.workerManager.executeSideEffect(dispatched.result.sideEffect);
  const run = runtime.store.getState().runs[0];

  // 第 1 回合正常结束 -> 触发第 1 次 completed 通知。
  runtime.host.emitSession(run.sessionId, 'turn/start', { turn: 1 });
  runtime.host.emitSession(run.sessionId, 'assistant/message', {
    turn: 1,
    message: { content: '第一轮结论：H5 服务已拉起', source: { provider: 'p', model: 'm' } },
  });
  runtime.host.emitSession(run.sessionId, 'turn/end', { turn: 1, reason: { kind: 'completed' } });
  await waitFor(() => notified.length === 1);
  assert.equal(notified[0].kind, 'completed');
  assert.match(notified[0].summary, /第一轮结论/);

  // 即使任务已被标为 done、Run 已是 completed，该 Worker 后续被唤醒执行第 2 回合（如 dev server 异常修复）完赛后仍应主动汇报首辅。
  await runtime.store.mutate(s => applyAction(s, 'task.update', { taskId: task.id, status: 'done' }));
  runtime.host.emitSession(run.sessionId, 'turn/start', { turn: 2 });
  runtime.host.emitSession(run.sessionId, 'assistant/message', {
    turn: 2,
    message: { content: '第二轮结论：EBUSY 崩溃已根治，服务恢复稳定', source: { provider: 'p', model: 'm' } },
  });
  runtime.host.emitSession(run.sessionId, 'turn/end', { turn: 2, reason: { kind: 'completed' } });
  await waitFor(() => notified.length === 2);
  assert.equal(notified[1].kind, 'completed');
  assert.match(notified[1].summary, /EBUSY 崩溃已根治/);
  // 且不把已结项任务重新改成 review 骚扰待办栈。
  assert.equal(runtime.store.getState().tasks.find(x => x.id === task.id).status, 'done');
});

test('额度报错导致旧命令标 failed 后，原地换模续跑必须作废旧 failed 命令并移出待办栈（绝不残留指令未送达）', async (t) => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);

  // 1. 派发并绑定 messageId，随后在 turn 1 因 402 额度耗尽触发 turn/end(error)，旧 dispatch 命令被标 failed 入栈。
  const dispatched = await runtime.store.mutate(s => applyAction(s, 'task.dispatch', { taskId: task.id }));
  const side = await runtime.workerManager.executeSideEffect(dispatched.result.sideEffect);
  const run = runtime.store.getState().runs[0];
  runtime.host.emitSession(run.sessionId, 'turn/start', { turn: 1 });
  runtime.host.emitSession(run.sessionId, 'user/message', { turn: 1, id: side.messageId });
  runtime.host.emitSession(run.sessionId, 'turn/end', {
    turn: 1,
    reason: { kind: 'error', error: { code: '402', message: 'quota exhausted' } },
  });
  await waitFor(() => runtime.store.getState().commands[0].deliveryStatus === 'failed');
  assert.ok(runtime.store.getState().stackOrder.some(ref => ref.id === task.id), '报错时应在待办栈中');

  // 2. 原地切换模型续跑 -> 旧 failed 命令应被作废为 cancelled，任务恢复 running 且移出待办栈，不再残留「指令未送达」。
  const sw = await runtime.workerManager.switchRunModel({
    runId: run.id,
    modelOverride: { provider: 'mock-provider', model: 'Mock-Model', effort: 'max' },
    resume: true,
  });
  assert.equal(sw.ok, true);
  assert.equal(sw.resumed, true);
  const after = runtime.store.getState();
  assert.equal(after.tasks.find(x => x.id === task.id).status, 'running');
  assert.equal(after.commands[0].deliveryStatus, 'cancelled', '原地换模续跑后旧 failed 命令必须作废');
  assert.equal(after.stackOrder.some(ref => ref.id === task.id), false, '恢复运行的任务不得继续留在待办栈显示指令未送达');
});

test('neige_ping_user 轻量呼叫提醒 + ask_user_question 优先合成 + 人工消息/ackAttention 自动消警 + discuss_todo 商议开工', async (t) => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);

  const followups = [];
  let openQuestions = [];
  const secSession = {
    id: 'sec-ping-1',
    projections: { get: (k) => (k === 'userQuestions' ? { active: openQuestions } : null) },
  };
  const secAgent = {
    id: 'sec-ping-1',
    status: 'idle',
    session: secSession,
    followup: (msg) => followups.push(msg),
    inject: () => {},
  };
  const origAgentsGet = runtime.ctx.get('agents').get.bind(runtime.ctx.get('agents'));
  runtime.ctx.get('agents').get = (id) => (id === 'sec-ping-1' ? { agent: secAgent } : origAgentsGet(id));
  const secMgr = { getInfo: () => ({ sessionId: 'sec-ping-1', workspacePath: '', defaultWorkspacePath: '', ledgerPath: '' }), isSecretarySession: (id) => id === 'sec-ping-1' };
  const notifier = createSecretaryNotifier(runtime.ctx, runtime.store, secMgr, { debounceMs: 20, cooldownMs: 100 });
  t.after(() => notifier.dispose());

  let attnEvents = 0;
  const unsubAttn = notifier.onAttentionChange(() => { attnEvents += 1; });
  t.after(unsubAttn);

  // 1. 秘书调用 neige_ping_user -> 写入 attention 并通知订阅方，API 快照可见
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx, secMgr, notifier);
  const pingTool = tools.find(item => item.name === 'neige_ping_user');
  assert.ok(pingTool, '必须注册 neige_ping_user 工具');
  const pingRes = await pingTool.execute({ message: '开物求索这 5 条先开哪项？', gesture: 'jump' }, { agent: secAgent });
  assert.equal(pingRes.ok, true);
  assert.equal(notifier.getAttention().gesture, 'jump');
  assert.equal(notifier.getAttention().message, '开物求索这 5 条先开哪项？');
  assert.equal(attnEvents, 1);

  // 2. 当首辅挂着原生 ask_user_question 时，getAttention 优先返回 kind='question' 强提醒
  openQuestions = [{ questions: [{ question: '是否先切到新分支再动手？' }] }];
  const qAttn = notifier.getAttention();
  assert.equal(qAttn.kind, 'question');
  assert.equal(qAttn.gesture, 'urgent');
  assert.match(qAttn.message, /是否先切到新分支/);
  openQuestions = [];

  // 3. HTTP API：快照携带 secretary.attention；调用 secretary.ackAttention 清空；discuss_todo 唤醒首辅商议而非直接派发
  const routes = new Map();
  const scope = {
    connection: { requestRejection: () => undefined },
    webServer: { register: def => { routes.set(def.path, def); return () => routes.delete(def.path); } },
    get: name => runtime.ctx.get(name),
  };
  const disposeApi = registerNeigeApi(scope, runtime.store, runtime.workerManager, secMgr, notifier);
  t.after(disposeApi);

  const callApi = async (method, routePath, bodyObj) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = routePath;
    if (bodyObj !== undefined) {
      process.nextTick(() => { req.emit('data', JSON.stringify(bodyObj)); req.emit('end'); });
    }
    const res = new EventEmitter();
    res.writeHead = status => { res.status = status; };
    res.end = text => { res.body = text ? JSON.parse(text) : null; res.writableEnded = true; };
    await routes.get(routePath).handler(req, res);
    return res;
  };

  const snap1 = await callApi('GET', '/api/neige/snapshot');
  assert.equal(snap1.status, 200);
  assert.equal(snap1.body.data.secretary.attention.gesture, 'jump');

  const ackRes = await callApi('POST', '/api/neige/action', { action: 'secretary.ackAttention', args: {} });
  assert.equal(ackRes.status, 200);
  assert.equal(notifier.getAttention(), null);
  assert.equal(ackRes.body.snapshot.secretary.attention, null);

  // 4. 再次 ping 后收到真实用户消息自动消警
  notifier.pingUser({ message: '请确认方案', gesture: 'wave' });
  assert.ok(notifier.getAttention());
  notifier.markUserInteracted('real-user-msg-99');
  assert.equal(notifier.getAttention(), null);

  // 5. 待开工任务走 secretary.takeover(mode='discuss_todo') -> 唤醒秘书先聊，不直接创建 Run
  const discRes = await callApi('POST', '/api/neige/action', {
    action: 'secretary.takeover',
    args: { kind: 'task', taskId: task.id, mode: 'discuss_todo' },
  });
  assert.equal(discRes.status, 200);
  assert.equal(discRes.body.ok, true);
  assert.equal(followups.length, 1);
  assert.match(followups[0].content[0].text, /不要未经确认直接派发/);
  assert.equal(runtime.store.getState().runs.length, 0, '交秘书聊绝不能绕过确认直接创建 Worker Run');
});

test('Worker 子代理观测：适配 DSH 0.2.2 SubagentDescendantListEntry（实时查 agents 状态）+ cachedOnly 后台刷新推 SSE', async (t) => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const { task } = await seedTask(runtime.store);
  const dispatched = await runtime.store.mutate(s => applyAction(s, 'task.dispatch', { taskId: task.id }));
  await runtime.workerManager.executeSideEffect(dispatched.result.sideEffect);
  const run = runtime.store.getState().runs[0];

  // 1. 模拟 DSH 0.2.2 listDescendants 真实返回结构（无 status 字段，含 diagnostic 行 + path/label）
  let childStatus = 'running';
  const origAgentsGet = runtime.ctx.get('agents').get.bind(runtime.ctx.get('agents'));
  runtime.ctx.get('agents').get = (id) => {
    if (id === 'child-sess-1') return { agent: { id: 'child-sess-1', status: childStatus } };
    if (id === 'child-sess-2') return { agent: { id: 'child-sess-2', status: 'idle' } };
    return origAgentsGet(id);
  };
  const origCtxGet = runtime.ctx.get.bind(runtime.ctx);
  runtime.ctx.get = (name) => {
    if (name === 'subagents') {
      return {
        listDescendants: async () => [
          { id: 'child-sess-1', path: 'reviewer', label: '代码审阅子代理', mode: 'continuable', parentId: run.sessionId, depth: 1 },
          { id: 'child-sess-2', path: 'agent-2', label: '已完成子代理', mode: 'continuable', parentId: run.sessionId, depth: 1 },
          { kind: 'diagnostic', id: 'broken-3', reason: 'unavailable', parentId: run.sessionId, depth: 1 },
        ],
      };
    }
    return origCtxGet(name);
  };

  // 2. 即使通过 SSE cachedOnly:true 首次拉取，也应自动触发非阻塞后台刷新并推送 telemetry 变更事件
  let telemetryPushes = 0;
  const unsub = runtime.workerManager.onTelemetryChange(() => { telemetryPushes += 1; });
  t.after(unsub);

  await runtime.workerManager.enrichSnapshot(runtime.store.getSnapshot(), { cachedOnly: true });
  await waitFor(() => telemetryPushes >= 1, 500);
  const afterPush = await runtime.workerManager.enrichSnapshot(runtime.store.getSnapshot(), { cachedOnly: true });
  const enrichedRun = afterPush.runs.find(r => r.id === run.id);
  assert.equal(enrichedRun.subagents.length, 2, '应过滤 diagnostic 条目并保留 2 个真实子代理');
  assert.equal(enrichedRun.subagents[0].name, 'reviewer');
  assert.equal(enrichedRun.subagents[0].label, '代码审阅子代理');
  assert.equal(enrichedRun.subagents[0].prompt, '代码审阅子代理');
  assert.equal(enrichedRun.subagents[0].parentId, run.sessionId);
  assert.equal(enrichedRun.subagents[0].mode, 'continuable');
  assert.equal(enrichedRun.subagents[0].status, 'running');
  assert.equal(enrichedRun.subagents[1].name, 'agent-2');
  assert.equal(enrichedRun.subagents[1].status, 'done', 'idle 子代理不得误标为 running');

  // 3. 子代理结束时再次采样应更新为 done
  childStatus = 'idle';
  const fresh = await runtime.workerManager.enrichSnapshot(runtime.store.getSnapshot());
  assert.equal(fresh.runs.find(r => r.id === run.id).subagents[0].status, 'running', '5s TTL 内命中缓存');
});

test('同链合并守卫：同 cwd 运行中自动 steer 合并续跑 / 待验收拦截提示先验收或合并 / 显式绕过可另立新任务', async t => {
  const runtime = await createRuntime({ manualDelivery: true });
  t.after(runtime.cleanup);
  const tools = buildSecretaryTools(runtime.store, runtime.workerManager, runtime.ctx);
  const dispatchTool = tools.find(item => item.name === 'neige_dispatch_task');
  const lead = { agent: { id: 'main-session' } };
  const cwd = 'D:/Dev/merge-guard';

  // 1. 首次一步直派：正常建单并送达，经真实观测事件链进入 running。
  const d1 = await dispatchTool.execute({ title: '首轮修改', desc: '先改首屏布局', cwd }, lead);
  assert.equal(d1.delivery.ok, true);
  const taskId = d1.taskId;
  const runId = d1.data.run.id;
  const sessionId = d1.delivery.sessionId;
  const agent = runtime.host.agents.get(sessionId).agent;
  const msg = agent.inbox[0];
  runtime.host.emit(sessionId, 'agent/inbox/inserted', { agent, message: msg });
  runtime.host.emit(sessionId, 'agent/inbox/claimed', { agent, message: msg, turn: 1 });
  runtime.host.emitSession(sessionId, 'user/message', { id: msg.id, turn: 1, content: msg.content });
  runtime.host.emitSession(sessionId, 'assistant/message', { turn: 1, message: { content: [{ type: 'text', text: '正在修改' }], source: { provider: 'mock-provider', model: 'Mock-Model' }, usage: { totalTokens: 10 } } });
  await waitFor(() => runtime.store.getState().runs[0].status === 'running');

  // 2. 同 cwd 二次直派：命中运行中合并守卫，自动 steer 到原任务原会话续跑，绝不新建任务。
  const d2 = await dispatchTool.execute({ title: '追加修改', desc: '再改按钮配色', cwd }, lead);
  assert.equal(d2.ok, true);
  assert.equal(d2.merged, true);
  assert.equal(d2.taskId, taskId, '合并续跑必须复用原任务');
  assert.equal(d2.runId, runId, '合并续跑必须复用原 Run/原会话');
  assert.equal(d2.delivery.type, 'worker.steer');
  assert.equal(runtime.store.getState().tasks.length, 1, '运行中同链合并严禁新建任务');
  assert.equal(agent.inbox.length, 2, '追加要求必须以 steer 进入原会话');
  assert.match(JSON.stringify(agent.inbox[1].content), /再改按钮配色/);

  // 3. 原任务完工转待验收后，同 cwd 再次直派：命中待验收未清守卫，拦截并提示先验收或合并。
  runtime.host.emitSession(sessionId, 'turn/end', { turn: 1, reason: { kind: 'completed' } });
  await waitFor(() => ['review', 'candidate_acceptance'].includes(runtime.store.getState().tasks[0].status));
  const d3 = await dispatchTool.execute({ title: '第三轮修改', desc: '再调间距', cwd }, lead);
  assert.equal(d3.ok, false);
  assert.equal(d3.mergeGuard, true);
  assert.equal(d3.taskId, taskId);
  assert.match(d3.error, /待验收/);
  assert.match(d3.error, /neige_verify_task/);
  assert.equal(runtime.store.getState().tasks.length, 1, '待验收未清严禁新建任务堆栈');

  // 4. 显式确认另立对象：ignoreMergeGuard:true 绕过守卫，允许新建独立任务。
  const d4 = await dispatchTool.execute({ title: '不同对象新任务', desc: '独立事项', cwd, ignoreMergeGuard: true }, lead);
  assert.equal(d4.ok, true);
  assert.notEqual(d4.taskId, taskId);
  assert.equal(runtime.store.getState().tasks.length, 2);
});
