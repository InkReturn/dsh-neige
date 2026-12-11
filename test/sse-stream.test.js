/**
 * 内阁 HTTP/SSE 推送回归测试（本地内存作用域，不触网、不启动真实 web 服务）：
 * 1. 建连后只推增量（delta），单帧体积远小于全量快照；
 * 2. 快照未变时整帧跳过（hash/空增量不推）；
 * 3. 全量帧对已归档 Run 做裁剪投影；
 * 4. 死会话（宿主已清理）标记 sessionAvailable=false；
 * 5. /snapshot 大响应按 Accept-Encoding 启用 gzip。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import zlib from 'node:zlib';
import { registerNeigeApi } from '../src/api.js';

/**
 * 等待有界时间内谓词成立。
 * @param {Function} predicate 目标事实判定函数。
 * @param {number} [timeoutMs] 最大等待毫秒数。
 * @returns {Promise<void>} 超时抛出断言错误。
 */
async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.ok(predicate(), '等待目标事实超时');
}

/**
 * 构造带 webServer 注册表、内存 Store 与假遥测的最小作用域。
 * @param {{snapshot:object, sessions?:Array<object>, options?:object}} config 初始快照、宿主会话列表与 SSE 调优项。
 * @returns {object} 测试控制台（routes/store/notify/snapshot/setSnapshot/dispose）。
 */
function createHarness(config) {
  const routes = new Map();
  const listeners = new Set();
  let snapshot = config.snapshot;
  const store = {
    filePath: 'memory-ledger.json',
    getSnapshot: () => snapshot,
    getState: () => snapshot,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  const workerManager = {
    enrichSnapshot: async snap => snap,
    onTelemetryChange: () => () => {},
  };
  const persistence = {
    list: async () => (config.sessions ?? []).map(item => ({ header: { id: item.id } })),
  };
  const scope = {
    connection: { requestRejection: () => undefined },
    webServer: { register: definition => { routes.set(definition.path, definition); return () => routes.delete(definition.path); } },
    get: name => (name === 'sessionPersistence' ? persistence : undefined),
  };
  const dispose = registerNeigeApi(scope, store, workerManager, null, null, {
    sseMinIntervalMs: 20,
    ...(config.options || {}),
  });
  return {
    routes,
    store,
    dispose,
    get snapshot() { return snapshot; },
    setSnapshot(next) { snapshot = next; },
    notify() { for (const fn of [...listeners]) fn(snapshot); },
  };
}

/**
 * 构造可观测的 SSE 响应对象（收集明文帧）。
 * @returns {object} 带 writeHead/write/end 的假 Node Response。
 */
function createSseRes() {
  const res = new EventEmitter();
  res.frames = [];
  res.writableEnded = false;
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers; };
  res.write = chunk => { res.frames.push(String(chunk)); return true; };
  res.end = () => { res.writableEnded = true; };
  return res;
}

/**
 * 构造普通 JSON 响应对象（收集 Buffer 或字符串）。
 * @returns {object} 带 writeHead/write/end 的假 Node Response。
 */
function createJsonRes() {
  const res = new EventEmitter();
  res.writableEnded = false;
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers; };
  res.write = () => true;
  res.end = (chunk) => { res.chunks = chunk === undefined ? [] : [chunk]; res.writableEnded = true; };
  return res;
}

/**
 * 打开一条 SSE 连接。
 * @param {object} harness createHarness 返回值。
 * @param {string} [urlPath] 连接路径（可带 full/gzip 参数）。
 * @param {object} [headers] 请求头。
 * @returns {Promise<object>} 假响应对象（其 frames 为收到的明文帧）。
 */
async function openSse(harness, urlPath = '/api/neige/events?full=0', headers = {}) {
  const req = new EventEmitter();
  req.method = 'GET';
  req.url = urlPath;
  req.headers = headers;
  const res = createSseRes();
  await harness.routes.get('/api/neige/events').handler(req, res);
  return res;
}

/**
 * 解析 SSE 帧文本为 { event, data }。
 * @param {string} frame 完整帧文本。
 * @returns {{event:string, data:object}} 事件名与 JSON 数据。
 */
function parseFrame(frame) {
  const event = /^event: (.+)$/m.exec(frame)?.[1] || '';
  const raw = /^data: (.*)$/m.exec(frame)?.[1] || '{}';
  return { event, data: JSON.parse(raw) };
}

/**
 * 构造一份包含归档与非归档 Run 的账本快照（附 40 条历史归档 Run，模拟真实账本量级）。
 * @returns {object} 快照。
 */
function buildSnapshot() {
  const filler = Array.from({ length: 40 }, (_, i) => ({
    id: `r-hist-${i}`,
    taskId: `t-hist-${i}`,
    sessionId: `sess-hist-${i}`,
    status: 'completed',
    archived: true,
    simulated: false,
    reply: `历史回执-${String(i).repeat(4000)}`,
  }));
  return {
    version: 1,
    settings: { persona: 'emperor' },
    today: '2026-12-11',
    runs: [
      { id: 'r-live', taskId: 't1', sessionId: 'sess-alive', status: 'running', archived: false, simulated: false, stepNote: '第一步', reply: `活跃回执-${'x'.repeat(4000)}` },
      { id: 'r-arch', taskId: 't2', sessionId: 'sess-gone', status: 'completed', archived: true, simulated: false, stepNote: '旧', reply: `归档回执-${'y'.repeat(5000)}`, trace: ['a', 'b', 'c', 'd', 'e'] },
      { id: 'r-sim', taskId: 't1', sessionId: 'neige-8010', status: 'running', archived: false, simulated: true },
      ...filler,
    ],
    tasks: [{ id: 't1', title: '任务一', version: 1 }],
    commands: [],
    evidence: [],
    metrics: { runningCount: 1 },
  };
}

/**
 * 直接调用 /api/neige/snapshot 路由并解析 JSON 响应。
 * @param {object} harness createHarness 返回值。
 * @param {object} [headers] 请求头。
 * @returns {Promise<object>} 响应体。
 */
async function callSnapshotRoute(harness, headers = {}) {
  const req = new EventEmitter();
  req.method = 'GET';
  req.url = '/api/neige/snapshot';
  req.headers = headers;
  const res = createJsonRes();
  await harness.routes.get('/api/neige/snapshot').handler(req, res);
  const raw = res.chunks[0];
  return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
}

test('SSE 建连后只推增量：单帧体积远小于全量快照，且未变快照不重复推', async (t) => {
  const harness = createHarness({ snapshot: buildSnapshot(), sessions: [{ id: 'sess-alive' }] });
  t.after(harness.dispose);
  // 1. 预热会话可用性缓存，让建连基线已包含 sessionAvailable 标记（避免首帧被一次性标记污染）。
  await callSnapshotRoute(harness);
  await new Promise(resolve => setTimeout(resolve, 10));
  await callSnapshotRoute(harness);
  const res = await openSse(harness);
  assert.deepEqual(res.frames, [], '客户端已用 /snapshot 拉首屏时建连不再重发全量');

  // 2. 只改一条 Run 的 stepNote，应产生单条实体 upsert 的增量帧。
  const next = buildSnapshot();
  next.version = 2;
  next.runs[0] = { ...next.runs[0], stepNote: '第二步' };
  harness.setSnapshot(next);
  harness.notify();
  await waitFor(() => res.frames.length >= 1);

  const frame = res.frames[0];
  assert.ok(frame.startsWith('event: delta'), `首帧应为 delta，实际：${frame.slice(0, 40)}`);
  const { data } = parseFrame(frame);
  assert.equal(data.version, 2);
  const runsGroup = (data.arr || []).find(group => group.a === 'runs');
  assert.ok(runsGroup, '增量帧必须包含 runs 实体分组');
  assert.deepEqual(runsGroup.up.map(item => item.id), ['r-live']);
  assert.equal(runsGroup.up[0].stepNote, '第二步');

  const fullBytes = Buffer.byteLength(JSON.stringify(next), 'utf8');
  const deltaBytes = Buffer.byteLength(frame, 'utf8');
  assert.ok(deltaBytes * 10 < fullBytes, `增量帧应远小于全量：delta=${deltaBytes} full=${fullBytes}`);

  // 3. 快照未变：不产生新帧（hash/空增量跳过）。
  const before = res.frames.length;
  harness.notify();
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(res.frames.length, before, '快照未变时不得重复推送');
});

test('建连 full=1 的全量帧对已归档 Run 做裁剪投影', async (t) => {
  const harness = createHarness({ snapshot: buildSnapshot() });
  t.after(harness.dispose);
  const res = await openSse(harness, '/api/neige/events?full=1');
  await waitFor(() => res.frames.length >= 1);
  const { event, data } = parseFrame(res.frames[0]);
  assert.equal(event, 'snapshot');
  const live = data.runs.find(run => run.id === 'r-live');
  const archived = data.runs.find(run => run.id === 'r-arch');
  assert.ok(live.reply.length > 4000, '活跃 Run 的回执必须完整保留');
  assert.ok(archived.reply.length <= 241, `归档 Run 回执应裁剪到 241 字符内，实际 ${archived.reply.length}`);
  assert.equal(archived.trace.length, 3, '归档 Run 只保留最近 3 条 trace');
});

test('死会话标记：宿主已清理的 Run 标 sessionAvailable=false，存活会话标记 true', async (t) => {
  const harness = createHarness({ snapshot: buildSnapshot(), sessions: [{ id: 'sess-alive' }] });
  t.after(harness.dispose);

  // 1. 首次调用只发起后台可用性采样，第二次即可带上标记。
  await callSnapshotRoute(harness);
  await new Promise(resolve => setTimeout(resolve, 10));
  const body = await callSnapshotRoute(harness);
  const runs = body.data.runs;
  assert.equal(runs.find(run => run.id === 'r-live').sessionAvailable, true);
  assert.equal(runs.find(run => run.id === 'r-arch').sessionAvailable, false, '已清理会话必须标记为不可用');
  assert.equal(runs.find(run => run.id === 'r-sim').sessionAvailable, undefined, '模拟 Run 不参与真实会话校验');
});

test('/api/neige/snapshot 在 Accept-Encoding 含 gzip 时压缩响应体', async (t) => {
  const harness = createHarness({ snapshot: buildSnapshot() });
  t.after(harness.dispose);
  const req = new EventEmitter();
  req.method = 'GET';
  req.url = '/api/neige/snapshot';
  req.headers = { 'accept-encoding': 'gzip, deflate, br' };
  const res = createJsonRes();
  await harness.routes.get('/api/neige/snapshot').handler(req, res);

  assert.equal(res.headers['Content-Encoding'], 'gzip');
  assert.equal(res.headers.Vary, 'Accept-Encoding');
  const raw = res.chunks[0];
  assert.ok(Buffer.isBuffer(raw), 'gzip 分支必须写入压缩后的 Buffer');
  const parsed = JSON.parse(zlib.gunzipSync(raw).toString('utf8'));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.runs.length, 43);
});
