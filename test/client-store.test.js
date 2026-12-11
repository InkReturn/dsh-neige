/**
 * 内阁 Client Store 回归测试（纯本地假 sessions 服务，不触网、不启动 DSH、不打开浏览器）：
 * 1. retain() 同步 emit list 变更时的重入防爆栈（只 retain 一次）；
 * 2. retain 失败分级：瞬时故障保留缓存只提示重试，确定性失效才清缓存重建；
 * 3. 面板未挂载不建 SSE，卸载即关闭；增量帧按 id 合并。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT_API_SOURCE = fs.readFileSync(path.join(ROOT, 'src/client/api.js'), 'utf8');
const SECRETARY_CACHE_KEY = 'dsh-neige:secretarySessionId';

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
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(predicate(), '等待目标事实超时');
}

/**
 * 构造内存版 sessions.list 快照 store（set 时同步通知订阅者，与 DSH 宿主行为一致）。
 * @param {object} initial 初始列表快照。
 * @returns {{getSnapshot:Function, subscribe:Function, set:Function}} 假 store。
 */
function createListStore(initial) {
  let snap = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => snap,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    set(next) {
      snap = next;
      // 1. 同步通知，复刻宿主 publishRetention 的递归触发条件。
      for (const fn of [...listeners]) fn();
    },
  };
}

/**
 * 构造可用的 SessionReference 桩。
 * @param {{running?:boolean}} [sessionSnap] 会话快照。
 * @returns {object} { binding, ready, release } 形状的引用。
 */
function createRef(sessionSnap = { running: false }) {
  let releases = 0;
  const ref = {
    binding: {
      session: {
        getSnapshot: () => sessionSnap,
        subscribe: () => () => {},
      },
    },
    ready: new Promise(() => {}),
    release() { releases += 1; },
    releaseCount: () => releases,
  };
  return ref;
}

/**
 * 加载 Client Store 源码（与构建脚本同源，只取 api.js 片段）。
 * @param {{cachedSid?:string|null}} [options] 本地缓存中的秘书会话 ID。
 * @returns {{NeigeClient:object, env:object}} NeigeClient 与可观测的浏览器环境桩。
 */
function loadStore(options = {}) {
  const storage = new Map();
  if (options.cachedSid) storage.set(SECRETARY_CACHE_KEY, options.cachedSid);
  const localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)); },
    removeItem: key => { storage.delete(key); },
  };
  const fetchCalls = [];
  const fetchStub = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: init.method || 'GET', body: init.body });
    if (String(url).includes('/secretary/ensure')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { sessionId: 'sess-2' } }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { version: 1, runs: [], settings: {} } }) };
  };
  class EventSourceStub {
    constructor(url) {
      this.url = url;
      this.closed = false;
      this.listeners = new Map();
      EventSourceStub.instances.push(this);
    }
    addEventListener(name, fn) { this.listeners.set(name, fn); }
    close() { this.closed = true; }
    emit(name, payload) {
      const fn = this.listeners.get(name);
      if (fn) fn({ data: JSON.stringify(payload) });
    }
  }
  EventSourceStub.instances = [];
  const previous = {
    window: globalThis.window,
    fetch: globalThis.fetch,
    EventSource: globalThis.EventSource,
  };
  globalThis.window = { localStorage };
  globalThis.fetch = fetchStub;
  globalThis.EventSource = EventSourceStub;
  const factory = new Function(
    'React', 'h', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef', 'ReactDOM',
    `'use strict';\nconst NeigeClient = {};\n${CLIENT_API_SOURCE}\nreturn NeigeClient;`,
  );
  const NeigeClient = factory(
    { createElement: () => null },
    () => null,
    () => [null, () => {}],
    () => {},
    fn => fn(),
    fn => fn,
    () => ({ current: null }),
    null,
  );
  return {
    NeigeClient,
    env: {
      localStorage,
      storage,
      fetchCalls,
      EventSourceStub,
      restore() {
        globalThis.window = previous.window;
        globalThis.fetch = previous.fetch;
        globalThis.EventSource = previous.EventSource;
      },
    },
  };
}

test('retain 重入防护：宿主同步 emit list 变更时只 retain 一次且不爆栈', (t) => {
  const { NeigeClient, env } = loadStore({ cachedSid: 'sess-1' });
  t.after(env.restore);
  const list = createListStore({ phase: 'ready', ids: ['sess-1'], byId: { 'sess-1': { id: 'sess-1' } } });
  let retainCalls = 0;
  const ref = createRef();
  const sessions = {
    list,
    retain(sessionId) {
      retainCalls += 1;
      // 1. 模拟 DSH retainScope → publishRetention → list.set 的同步通知（旧代码在此无限递归）。
      list.set({ ...list.getSnapshot(), byId: { ...list.getSnapshot().byId, [sessionId]: { id: sessionId, retainedBy: { neige: retainCalls } } } });
      return ref;
    },
  };
  NeigeClient.store.attachSessions(sessions);
  t.after(() => NeigeClient.store.stop());

  assert.equal(retainCalls, 1, '同步重入时 retain 必须只调用一次');
  assert.equal(NeigeClient.store.getState().secretarySessionRef, ref, '引用必须在 retain 后挂载到 store');
  assert.equal(NeigeClient.store.getState().secretaryError, null);
});

test('retain 瞬时失败（writer-held）保留本地缓存并给出可重试错误，不重建会话', async (t) => {
  const { NeigeClient, env } = loadStore({ cachedSid: 'sess-1' });
  t.after(env.restore);
  const list = createListStore({ phase: 'ready', byId: { 'sess-1': { id: 'sess-1' } } });
  let retainCalls = 0;
  const sessions = {
    list,
    retain() {
      retainCalls += 1;
      const err = new Error('session is held by another writer');
      err.code = 'session/writer-held';
      throw err;
    },
  };
  NeigeClient.store.attachSessions(sessions);
  t.after(() => NeigeClient.store.stop());

  const state = NeigeClient.store.getState();
  assert.equal(retainCalls, 1);
  assert.equal(state.secretarySessionId, 'sess-1', '瞬时失败绝不能丢弃当前会话 ID');
  assert.equal(env.storage.get(SECRETARY_CACHE_KEY), 'sess-1', '瞬时失败绝不能清 localStorage 缓存');
  assert.equal(state.secretaryError.code, 'session/writer-held', '必须暴露真实业务错误码');
  assert.equal(state.secretaryError.retryable, true);
  assert.equal(env.fetchCalls.filter(c => c.url.includes('/secretary/ensure')).length, 0, '瞬时失败不得静默重建会话');

  // 1. 退避重试会自动再尝试一次，仍失败时依旧保留缓存。
  await waitFor(() => retainCalls >= 2, 4000);
  assert.equal(env.storage.get(SECRETARY_CACHE_KEY), 'sess-1', '重试失败后缓存仍必须保留');
});

test('retain ready 拒绝（gateway/internal）同样只提示不销毁缓存', async (t) => {
  const { NeigeClient, env } = loadStore({ cachedSid: 'sess-1' });
  t.after(env.restore);
  const list = createListStore({ phase: 'ready', byId: { 'sess-1': { id: 'sess-1' } } });
  const sessions = {
    list,
    retain() {
      const err = new Error('gateway unavailable');
      err.code = 'gateway/internal';
      const ref = createRef();
      ref.ready = Promise.reject(err);
      ref.ready.catch(() => {});
      return ref;
    },
  };
  NeigeClient.store.attachSessions(sessions);
  t.after(() => NeigeClient.store.stop());

  await waitFor(() => Boolean(NeigeClient.store.getState().secretaryError), 1000);
  const state = NeigeClient.store.getState();
  assert.equal(state.secretaryError.code, 'gateway/internal');
  assert.equal(state.secretarySessionId, 'sess-1');
  assert.equal(env.storage.get(SECRETARY_CACHE_KEY), 'sess-1');
  assert.equal(env.fetchCalls.filter(c => c.url.includes('/secretary/ensure')).length, 0);
});

test('retain 确定性失效（unknown session）才清缓存并重建一次', async (t) => {
  const { NeigeClient, env } = loadStore({ cachedSid: 'sess-dead' });
  t.after(env.restore);
  const list = createListStore({ phase: 'ready', byId: { 'sess-dead': { id: 'sess-dead' } } });
  const retained = [];
  const sessions = {
    list,
    retain(target) {
      const sid = typeof target === 'string' ? target : target.childSessionId;
      retained.push(sid);
      if (sid === 'sess-dead') throw new Error(`sessions.retain: unknown session ${sid}`);
      return createRef();
    },
  };
  NeigeClient.store.attachSessions(sessions);
  t.after(() => NeigeClient.store.stop());

  await waitFor(() => env.storage.get(SECRETARY_CACHE_KEY) === 'sess-2', 2000);
  assert.deepEqual(retained, ['sess-dead', 'sess-2'], '失效后应清缓存并只重建挂载一次');
  assert.equal(env.fetchCalls.filter(c => c.url.includes('/secretary/ensure')).length, 1);
  assert.equal(NeigeClient.store.getState().secretarySessionId, 'sess-2');
});

test('SSE 生命周期：面板未挂载不建连，挂载后只建一条，卸载即关闭', async (t) => {
  const { NeigeClient, env } = loadStore({ cachedSid: null });
  t.after(env.restore);
  NeigeClient.store.attachSessions(null);
  t.after(() => NeigeClient.store.stop());

  assert.equal(env.EventSourceStub.instances.length, 0, '未挂载面板时不得建立 SSE 连接');
  await NeigeClient.store.start();
  assert.equal(env.EventSourceStub.instances.length, 1, '面板挂载后建立唯一一条 SSE');
  assert.match(env.EventSourceStub.instances[0].url, /\/api\/neige\/events\?full=0/);

  NeigeClient.store.deactivate();
  assert.equal(env.EventSourceStub.instances[0].closed, true, '面板卸载必须关闭 SSE，避免后台空转');
  assert.equal(env.EventSourceStub.instances.length, 1);

  // 1. 已有快照时再次激活直接续接推流，不重复拉首屏。
  const fetchCountBefore = env.fetchCalls.length;
  await NeigeClient.store.start();
  assert.equal(env.EventSourceStub.instances.length, 2);
  assert.equal(env.fetchCalls.length, fetchCountBefore, '已有快照时再次激活不应重复拉全量');
});

test('增量帧按 id 合并：只替换变化的 Run，历史实体与未知字段不丢', async (t) => {
  const { NeigeClient, env } = loadStore({ cachedSid: null });
  t.after(env.restore);
  NeigeClient.store.attachSessions(null);
  t.after(() => NeigeClient.store.stop());

  await NeigeClient.store.start();
  const es = env.EventSourceStub.instances[0];
  es.emit('snapshot', {
    version: 3,
    runs: [{ id: 'r1', stepNote: 'old', extra: '本地保留字段' }, { id: 'r2', stepNote: 'keep' }],
    tasks: [{ id: 't1', title: '任务一' }],
    metrics: { runningCount: 1 },
  });
  es.emit('delta', {
    version: 4,
    set: { metrics: { runningCount: 2 } },
    arr: [{ a: 'runs', up: [{ id: 'r1', stepNote: 'new' }, { id: 'r3', stepNote: 'added' }], del: [] }],
    del: [],
  });

  const snap = NeigeClient.store.getState().snapshot;
  assert.equal(snap.version, 4);
  assert.equal(snap.metrics.runningCount, 2);
  assert.deepEqual(snap.runs.map(r => r.id), ['r1', 'r2', 'r3'], '顺序保持且新实体追加到尾部');
  assert.equal(snap.runs[0].stepNote, 'new');
  assert.equal(snap.runs[1].stepNote, 'keep');
  assert.deepEqual(snap.tasks, [{ id: 't1', title: '任务一' }]);

  // 1. 删除指令生效。
  es.emit('delta', { version: 5, arr: [{ a: 'runs', up: [], del: ['r2'] }] });
  assert.deepEqual(NeigeClient.store.getState().snapshot.runs.map(r => r.id), ['r1', 'r3']);
});
