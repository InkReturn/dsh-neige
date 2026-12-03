/**
 * 内阁同源 HTTP/SSE API：
 * - GET  /api/neige/snapshot          完整账本快照 + 实时遥测 + 专属秘书信息（过滤掉秘书中转工作区）
 * - GET  /api/neige/context           三层有界秘书上下文预览
 * - POST /api/neige/action            统一状态机写操作 + 副作用触发 + 风格/工作区校验
 * - POST /api/neige/secretary/ensure  确保/恢复/重置「御书房 / 总经办」专属秘书根会话
 * - GET  /api/neige/events            SSE 实时推送
 * - GET  /api/neige/icon.png          朱印阁楼真图标
 * 所有 API 均由 DSH Connection.requestRejection 鉴权。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyAction } from './reducer.js';
import { buildSecretaryContext } from './context.js';
import { validateSecretaryHome } from './secretary.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICON_PATH = path.join(PACKAGE_ROOT, 'icon.png');

/**
 * 写入带安全响应头的 JSON 响应。
 * @param {object} res Node HTTP 响应对象。
 * @param {number} status HTTP 状态码。
 * @param {object} body 可 JSON 序列化响应体。
 * @returns {void}
 */
function writeJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

/**
 * 有界读取并解析 POST JSON 请求体。
 * @param {object} req Node HTTP 请求对象。
 * @returns {Promise<object>} 解析后的对象；空正文返回 {}。
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('body-too-large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('invalid-json')); }
    });
    req.on('error', reject);
  });
}

/**
 * 注册内阁全部同源 API。
 * @param {object} scope 注入 webServer 与 connection 的 Cordis scope。
 * @param {object} store 内阁账本 Store。
 * @param {object} workerManager Worker 管理器。
 * @param {object} [secretaryManager] 专属秘书管理器（可选，便于纯单测兼容）。
 * @param {object} [notifier] 首辅反向通知调度器（可选，用于界面一键转交首辅接手）。
 * @returns {Function} 卸载函数：关闭全部 SSE 连接并注销路由。
 */
export function registerNeigeApi(scope, store, workerManager, secretaryManager = null, notifier = null) {
  const sseClients = new Set();
  const routeDisposers = new Set();
  let disposed = false;
  let sseTimer = null;
  let ssePending = false;
  let sseFlushing = false;
  let lastSsePushAt = 0;
  let sseUnsubscribe = null;
  let telemetryUnsubscribe = null;
  const SSE_MIN_INTERVAL_MS = 1000;

  /**
   * 构造包含过滤后宿主工作区、模型目录与专属秘书信息的快照；
   * cachedOnly=true 时直接复用内存遥测缓存实现毫秒级返回，不阻塞首屏接通与动作响应。
   * @param {{cachedOnly?:boolean}} [opts] 是否跳过实时异步遥测等待。
   * @returns {Promise<object>} 完整快照。
   */
  const buildSnapshot = async (opts = {}) => {
    const controller = scope.get?.('sessionController') ?? scope.sessionController;
    const loadCatalog = async () => {
      try {
        if (typeof controller?.modelCatalog === 'function') {
          const cat = await controller.modelCatalog();
          if (Array.isArray(cat?.groups)) {
            return cat.groups.map(g => ({
              id: g.id,
              name: g.name || g.id,
              models: (g.models ?? []).map(m => ({
                id: m.id,
                name: m.name || m.id,
                efforts: (m.reasoning?.efforts ?? []).map(e => e.id),
              })),
            }));
          }
        }
      } catch { /* 回退到 llm.listProviders */ }
      return scope.get?.('llm')?.listProviders?.() ?? [];
    };
    const [base, rawHostWorkspaces, modelCatalog] = await Promise.all([
      Promise.resolve(store.getSnapshot()),
      Promise.resolve(scope.get?.('workspaceRegistry')?.list?.() ?? []),
      loadCatalog(),
    ]);
    const hostWorkspaces = rawHostWorkspaces.filter(w => !secretaryManager?.isNeigeWorkspace?.(w?.path));
    const telemetry = await workerManager.enrichSnapshot(base, opts);
    const secretary = secretaryManager?.getInfo?.() ?? {
      sessionId: null,
      workspacePath: '',
      defaultWorkspacePath: '',
      ledgerPath: store.filePath || '',
    };
    return { ...telemetry, hostWorkspaces, modelCatalog, secretary };
  };

  /**
   * 单例节流 SSE 广播器：所有客户端共享同一份快照与同一份 JSON 序列化结果，
   * 最多每 SSE_MIN_INTERVAL_MS 广播一次，并通过 sseFlushing 互斥闸避免乱序并发写帧。
   */
  const flushBroadcast = async () => {
    sseTimer = null;
    if (disposed || sseClients.size === 0) return;
    if (sseFlushing) { ssePending = true; return; }
    sseFlushing = true;
    ssePending = false;
    lastSsePushAt = Date.now();
    try {
      const snapshot = await buildSnapshot({ cachedOnly: true });
      const frame = `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`;
      for (const client of [...sseClients]) {
        if (!client.closed && !client.res.writableEnded) client.res.write(frame);
      }
    } catch (error) {
      const errFrame = `event: error\ndata: ${JSON.stringify({ error: String(error?.message ?? error) })}\n\n`;
      for (const client of [...sseClients]) {
        if (!client.closed && !client.res.writableEnded) client.res.write(errFrame);
      }
    } finally {
      sseFlushing = false;
    }
    if (ssePending && !disposed && sseClients.size > 0 && !sseTimer) {
      sseTimer = setTimeout(() => { void flushBroadcast(); }, SSE_MIN_INTERVAL_MS);
      sseTimer.unref?.();
    }
  };

  const scheduleBroadcast = () => {
    if (disposed || sseClients.size === 0) return;
    const elapsed = Date.now() - lastSsePushAt;
    if (!sseTimer && !sseFlushing && elapsed >= SSE_MIN_INTERVAL_MS) {
      void flushBroadcast();
      return;
    }
    ssePending = true;
    if (!sseTimer) {
      sseTimer = setTimeout(() => { void flushBroadcast(); }, Math.max(50, SSE_MIN_INTERVAL_MS - elapsed));
      sseTimer.unref?.();
    }
  };

  sseUnsubscribe = store.subscribe(() => { scheduleBroadcast(); });
  telemetryUnsubscribe = workerManager?.onTelemetryChange?.(() => { scheduleBroadcast(); }) ?? null;

  for (const definition of [
    {
      kind: 'exact',
      path: '/api/neige/icon.png',
      async handler(req, res) {
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
        try {
          const buf = await fs.promises.readFile(ICON_PATH);
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(buf);
        } catch {
          res.writeHead(404);
          res.end();
        }
      },
    },
    {
      kind: 'exact',
      path: '/api/neige/snapshot',
      async handler(req, res) {
        const rejection = scope.connection.requestRejection(req);
        if (rejection !== undefined) { res.writeHead(rejection); res.end(); return; }
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
        try {
          const data = await buildSnapshot();
          writeJson(res, 200, { ok: true, data });
        } catch (error) {
          writeJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        }
      },
    },
    {
      kind: 'exact',
      path: '/api/neige/context',
      async handler(req, res) {
        const rejection = scope.connection.requestRejection(req);
        if (rejection !== undefined) { res.writeHead(rejection); res.end(); return; }
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
        try {
          writeJson(res, 200, { ok: true, context: buildSecretaryContext(store.getState()) });
        } catch (error) {
          writeJson(res, 500, { ok: false, error: String(error?.message ?? error) });
        }
      },
    },
    {
      kind: 'exact',
      path: '/api/neige/secretary/ensure',
      async handler(req, res) {
        const rejection = scope.connection.requestRejection(req);
        if (rejection !== undefined) { res.writeHead(rejection); res.end(); return; }
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
        if (!secretaryManager) { writeJson(res, 503, { ok: false, error: '专属秘书管理器未就绪' }); return; }
        try {
          const body = await readJsonBody(req);
          const data = await secretaryManager.ensureSecretary({ reset: body.reset === true });
          // 极速返回 sessionId 与缓存快照，不阻塞在异步遥测采样上，确保切入御书房秒开对话。
          const snapshot = await buildSnapshot({ cachedOnly: true });
          writeJson(res, 200, { ok: true, data, snapshot });
        } catch (error) {
          writeJson(res, 400, { ok: false, error: String(error?.message ?? error) });
        }
      },
    },
    {
      kind: 'exact',
      path: '/api/neige/action',
      async handler(req, res) {
        const rejection = scope.connection.requestRejection(req);
        if (rejection !== undefined) { res.writeHead(rejection); res.end(); return; }
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
        try {
          const body = await readJsonBody(req);
          if (!body.action || typeof body.action !== 'string') {
            writeJson(res, 400, { ok: false, error: '缺少 action' });
            return;
          }
          // 0.0 一键转交首辅接手/推进待办栈事项（支持任务与需求，无需用户亲自点重派或翻会话）。
          if (body.action === 'secretary.takeover') {
            if (!notifier || typeof notifier.requestTakeover !== 'function') {
              writeJson(res, 503, { ok: false, error: '首辅通知通道未就绪' });
              return;
            }
            const args = body.args ?? {};
            const state = store.getState();
            const isReq = args.kind === 'requirement' || Boolean(args.requirementId);
            const isAdvance = args.mode === 'advance';
            if (isReq) {
              const reqId = args.requirementId || args.id;
              const req = state.requirements.find(r => r.id === reqId);
              if (!req) {
                writeJson(res, 404, { ok: false, error: '目标需求不存在' });
                return;
              }
              if (secretaryManager?.ensureSecretary) {
                try { await secretaryManager.ensureSecretary({ reset: false }); } catch { /* 会话已在线或延后拉起 */ }
              }
              const slices = Array.isArray(req.slices) ? req.slices : [];
              const passedN = slices.filter(s => s.status === 'passed').length;
              const statusHint = req.status === 'candidate_acceptance'
                ? `待整单验收（切片已通过 ${passedN}/${slices.length}）`
                : req.status === 'shaping'
                  ? `待确认拆分（共 ${slices.length} 个切片）`
                  : `状态 ${req.status}`;
              const delivered = notifier.requestTakeover({
                kind: 'advance',
                entityKind: 'requirement',
                taskId: req.id,
                runId: null,
                title: req.title,
                summary: args.reason ? `${statusHint}；${args.reason}` : statusHint,
              });
              const snapshot = await buildSnapshot({ cachedOnly: true });
              writeJson(res, 200, {
                ok: true,
                data: delivered,
                summary: delivered.delivered
                  ? `已请秘书推进需求「${req.title}」`
                  : `已登记待秘书推进「${req.title}」（${delivered.reason || '稍后自动送达'}）`,
                snapshot,
              });
              return;
            }
            const taskId = args.taskId || args.id;
            const task = state.tasks.find(t => t.id === taskId);
            if (!task) {
              writeJson(res, 404, { ok: false, error: '目标任务不存在' });
              return;
            }
            if (secretaryManager?.ensureSecretary) {
              try { await secretaryManager.ensureSecretary({ reset: false }); } catch { /* 会话已在线或延后拉起 */ }
            }
            const latestRun = [...state.runs].filter(r => r.taskId === task.id).sort((a, b) => (b.attempt || 1) - (a.attempt || 1))[0];
            const delivered = notifier.requestTakeover({
              kind: isAdvance ? 'advance' : 'takeover',
              entityKind: 'task',
              taskId: task.id,
              runId: latestRun?.id || null,
              title: task.title,
              summary: args.reason || latestRun?.errorDetail || latestRun?.stepNote || (isAdvance ? '用户点选推进此项待办' : '用户要求首辅直接接手重新安排并推进'),
            });
            const snapshot = await buildSnapshot({ cachedOnly: true });
            writeJson(res, 200, {
              ok: true,
              data: delivered,
              summary: delivered.delivered
                ? (isAdvance ? `已请秘书推进「${task.title}」` : `已交给首辅接手处理「${task.title}」`)
                : `已登记待首辅接手「${task.title}」（${delivered.reason || '稍后自动送达'}）`,
              snapshot,
            });
            return;
          }
          // 0. 支持前端直接发起单条/批量 Worker 原地换模续跑（经 workerManager.switchRunModel 执行目录预检，不动全局默认）。
          if (body.action === 'run.switchModel') {
            if (typeof workerManager?.switchRunModel !== 'function') {
              writeJson(res, 503, { ok: false, error: 'Worker 换模能力未就绪' });
              return;
            }
            const args = body.args ?? {};
            const state = store.getState();
            const targetRunIds = [];
            if (args.runId) {
              targetRunIds.push(args.runId);
            } else if (args.taskId) {
              const latest = [...state.runs].filter(r => r.taskId === args.taskId).sort((a, b) => (b.attempt || 1) - (a.attempt || 1))[0];
              if (latest) targetRunIds.push(latest.id);
            } else if (args.scope) {
              const latestByTask = new Map();
              for (const r of state.runs) {
                if (r.archived) continue;
                const prev = latestByTask.get(r.taskId);
                if (!prev || (r.attempt || 1) > (prev.attempt || 1)) latestByTask.set(r.taskId, r);
              }
              for (const r of latestByTask.values()) {
                if (args.scope === 'interrupted' && ['error', 'interrupted', 'paused'].includes(r.status)) targetRunIds.push(r.id);
                else if (args.scope === 'running' && r.status === 'running') targetRunIds.push(r.id);
                else if (args.scope === 'all_active' && ['running', 'error', 'interrupted', 'paused'].includes(r.status)) targetRunIds.push(r.id);
              }
            }
            if (!targetRunIds.length) {
              writeJson(res, 400, { ok: false, error: '没有可切换模型的执行记录' });
              return;
            }
            const results = [];
            for (const id of targetRunIds) {
              try {
                results.push(await workerManager.switchRunModel({
                  runId: id,
                  modelOverride: args.modelOverride,
                  resume: args.resume !== false,
                  instruction: args.instruction || '',
                }));
              } catch (err) {
                results.push({ ok: false, runId: id, error: String(err?.message ?? err) });
              }
            }
            const okCount = results.filter(r => r.ok).length;
            const snapshot = await buildSnapshot({ cachedOnly: true });
            const label = args.modelOverride ? `${args.modelOverride.provider}/${args.modelOverride.model}` : '';
            writeJson(res, okCount > 0 ? 200 : 400, {
              ok: okCount > 0,
              data: { switched: okCount, failed: results.length - okCount, results },
              summary: okCount > 0
                ? `已原地切换 ${okCount}/${results.length} 个执行到 ${label}`
                : (results[0]?.error || '模型切换失败'),
              error: okCount > 0 ? undefined : (results[0]?.error || '模型切换失败'),
              snapshot,
            });
            return;
          }
          // 1. 若修改秘书中转工作区，先做安全路径校验，拒绝盘符根与 ~/.dsh。
          if (body.action === 'settings.update' && body.args?.workspacePath) {
            body.args = { ...body.args, workspacePath: validateSecretaryHome(body.args.workspacePath) };
          }
          const envelope = await Promise.resolve(store.mutate(
            state => applyAction(state, body.action, body.args ?? {}),
            { expectedVersion: body.expectedVersion, idempotencyKey: body.idempotencyKey },
          ));
          const result = envelope && Object.prototype.hasOwnProperty.call(envelope, 'result') ? envelope.result : envelope;
          // 2. 设置变更后同步准备新工作区目录与会话标题。
          if (body.action === 'settings.update' && secretaryManager) {
            try { secretaryManager.ensureWorkspaceDir(); } catch { /* 忽略目录权限瞬时错 */ }
            void secretaryManager.syncSessionTitle();
          }
          if (result?.sideEffect) {
            void Promise.resolve(workerManager.executeSideEffect(result.sideEffect)).catch(() => {});
          }
          const snapshot = await buildSnapshot({ cachedOnly: true });
          writeJson(res, 200, { ok: true, data: result.data, summary: result.summary, snapshot });
        } catch (error) {
          const status = error?.code === 'VERSION_CONFLICT' ? 409 : 400;
          writeJson(res, status, { ok: false, error: String(error?.message ?? error), code: error?.code, missing: error?.missing });
        }
      },
    },
    {
      kind: 'exact',
      path: '/api/neige/events',
      async handler(req, res) {
        const rejection = scope.connection.requestRejection(req);
        if (rejection !== undefined) { res.writeHead(rejection); res.end(); return; }
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const client = { req, res, heartbeat: null, closed: false };
        const close = () => {
          if (client.closed) return;
          client.closed = true;
          clearInterval(client.heartbeat);
          sseClients.delete(client);
        };
        sseClients.add(client);
        client.heartbeat = setInterval(() => {
          if (!client.closed && !res.writableEnded) res.write(': ping\n\n');
        }, 25_000);
        client.heartbeat.unref?.();
        req.on('close', close);
        res.on('close', close);
        try {
          const snapshot = await buildSnapshot({ cachedOnly: true });
          if (!client.closed && !res.writableEnded) res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
        } catch (error) {
          if (!client.closed && !res.writableEnded) res.write(`event: error\ndata: ${JSON.stringify({ error: String(error?.message ?? error) })}\n\n`);
        }
      },
    },
  ]) {
    routeDisposers.add(scope.webServer.register(definition));
  }

  return () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(sseTimer);
    sseTimer = null;
    try { sseUnsubscribe?.(); } catch { /* 忽略 */ }
    sseUnsubscribe = null;
    try { telemetryUnsubscribe?.(); } catch { /* 忽略 */ }
    telemetryUnsubscribe = null;
    for (const client of [...sseClients]) {
      clearInterval(client.heartbeat);
      client.closed = true;
      sseClients.delete(client);
      if (!client.res.writableEnded) client.res.end();
    }
    for (const disposeRoute of routeDisposers) {
      try { disposeRoute?.(); } catch { /* 忽略 */ }
    }
    routeDisposers.clear();
  };
}
