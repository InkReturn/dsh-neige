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
import { resolveTaskCreateVerifyRoute } from './verify-intent.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICON_PATH = path.join(PACKAGE_ROOT, 'icon.png');
const PIXEL_ASSETS_DIR = path.join(PACKAGE_ROOT, 'assets', 'pixel');
const PIXEL_ASSET_WHITELIST = {
  'modern-chars-anim.png': 'image/png',
  'modern-chars-extra.png': 'image/png',
  'modern-secretary-full.png': 'image/png',
  'modern-cat-full.png': 'image/png',
  'modern-props.png': 'image/png',
  'modern-tiles.jpg': 'image/jpeg',
  'emperor-chars-anim.png': 'image/png',
  'emperor-chars-extra.png': 'image/png',
  'emperor-secretary-full.png': 'image/png',
  'emperor-cat-full.png': 'image/png',
  'emperor-props.png': 'image/png',
  'emperor-tiles.jpg': 'image/jpeg',
  'secretary-ol-heisi-full.png': 'image/png',
  'secretary-whale-full.png': 'image/png',
};
const PREVIEW_MAX_BYTES = 16 * 1024 * 1024;

const PREVIEW_MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.jsx': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
};

/**
 * 解析 DSH `dsh-resource://file/...` 资源地址为 sessionId 与路径。
 * @param {string} address 原始资源地址字符串。
 * @returns {{scope:'session',sessionId:string,filePath:string}|{scope:'absolute',filePath:string}|null} 解析结果或 null。
 */
function parseDshFileAddress(address) {
  // 1. 校验协议前缀并剥离 query/hash。
  const prefix = 'dsh-resource://file/';
  if (typeof address !== 'string' || !address.startsWith(prefix)) return null;
  const end = address.search(/[?#]/);
  const body = address.slice(prefix.length, end === -1 ? undefined : end);
  const parts = body.split('/');
  const kind = parts[0];
  try {
    // 2. session 作用域：dsh-resource://file/session/<sessionId>/<path...>
    if (kind === 'session') {
      const sid = parts[1];
      const segs = parts.slice(2);
      if (!sid || segs.length === 0) return null;
      return {
        scope: 'session',
        sessionId: decodeURIComponent(sid),
        filePath: segs.map(decodeURIComponent).join('/'),
      };
    }
    // 3. absolute 作用域：dsh-resource://file/absolute/<path...>
    if (kind === 'absolute') {
      const rest = parts.slice(1);
      if (rest.length === 0) return null;
      const unc = rest[0] === '' && rest.length > 1;
      const segs = (unc ? rest.slice(1) : rest).map(decodeURIComponent);
      if (!segs[0]) return null;
      const fp = unc
        ? `//${segs.join('/')}`
        : (/^[A-Za-z]:$/.test(segs[0]) ? segs.join('/') : `/${segs.join('/')}`);
      return { scope: 'absolute', filePath: fp };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 将解析后的文件地址定位到本机真实绝对路径（支持 session 相对路径、Windows/POSIX 绝对路径）。
 * @param {object} scope Cordis scope（用于读取 session 的工作区 cwd）。
 * @param {object} parsed parseDshFileAddress 返回的解析对象。
 * @param {object|null} secretaryManager 专属秘书管理器（兜底秘书工作区路径）。
 * @returns {Promise<string|null>} 规范化后的本机绝对路径，无法解析返回 null。
 */
async function resolvePreviewFilePath(scope, parsed, secretaryManager) {
  if (!parsed?.filePath) return null;
  const raw = parsed.filePath;
  // 1. 若已是绝对路径（Windows 盘符或 POSIX / 开头），直接规范化。
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('//') || (process.platform !== 'win32' && raw.startsWith('/'))) {
    return path.resolve(raw);
  }
  // 2. session 作用域下的相对路径：优先查 live session header.cwd，再查持久化 stat，最后兜底秘书工作区。
  let cwd = '';
  if (parsed.scope === 'session' && parsed.sessionId) {
    try {
      const sessionsSvc = scope.get?.('sessions') ?? scope.sessions;
      const live = sessionsSvc?.get?.(parsed.sessionId);
      cwd = live?.header?.cwd || live?.cwd || '';
      if (!cwd) {
        const persisted = await scope.get?.('sessionPersistence')?.stat?.(parsed.sessionId);
        cwd = persisted?.header?.cwd || '';
      }
    } catch { /* 忽略查询异常，继续兜底 */ }
    if (!cwd && secretaryManager?.getWorkspacePath) {
      cwd = secretaryManager.getWorkspacePath();
    }
  }
  if (!cwd) return null;
  return path.resolve(cwd, raw);
}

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
  let attentionUnsubscribe = null;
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
    const secretaryBase = secretaryManager?.getInfo?.() ?? {
      sessionId: null,
      workspacePath: '',
      defaultWorkspacePath: '',
      ledgerPath: store.filePath || '',
    };
    const secretary = {
      ...secretaryBase,
      attention: notifier?.getAttention?.() ?? null,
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
  attentionUnsubscribe = notifier?.onAttentionChange?.(() => { scheduleBroadcast(); }) ?? null;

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
    ...Object.entries(PIXEL_ASSET_WHITELIST).map(([fileName, contentType]) => ({
      kind: 'exact',
      path: `/api/neige/assets/pixel/${fileName}`,
      async handler(req, res) {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return; }
        try {
          const filePath = path.join(PIXEL_ASSETS_DIR, fileName);
          const stat = await fs.promises.stat(filePath);
          const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
          if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
            res.end();
            return;
          }
          const buf = req.method === 'HEAD' ? null : await fs.promises.readFile(filePath);
          res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': String(stat.size),
            ETag: etag,
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(buf ?? undefined);
        } catch {
          res.writeHead(404);
          res.end();
        }
      },
    })),
    {
      kind: 'exact',
      path: '/api/neige/preview',
      async handler(req, res) {
        const rejection = scope.connection.requestRejection(req);
        if (rejection !== undefined) { res.writeHead(rejection); res.end(); return; }
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
        try {
          const url = new URL(req.url || '/', 'http://127.0.0.1');
          const address = url.searchParams.get('address') || '';
          const rawPath = url.searchParams.get('path') || '';
          const mode = url.searchParams.get('mode') || 'raw';
          const parsed = address ? parseDshFileAddress(address) : (rawPath ? { scope: 'absolute', filePath: rawPath } : null);
          const absPath = await resolvePreviewFilePath(scope, parsed, secretaryManager);
          if (!absPath) { writeJson(res, 400, { ok: false, error: '无法解析预览文件路径' }); return; }
          const lstat = await fs.promises.lstat(absPath).catch(() => null);
          if (!lstat) { writeJson(res, 404, { ok: false, error: `文件不存在：${absPath}` }); return; }
          if (lstat.isSymbolicLink() || !lstat.isFile()) {
            writeJson(res, 400, { ok: false, error: '仅支持预览普通文件' }); return;
          }
          if (lstat.size > PREVIEW_MAX_BYTES) {
            writeJson(res, 413, { ok: false, error: `文件超过预览上限（${Math.round(PREVIEW_MAX_BYTES / 1024 / 1024)}MB）` }); return;
          }
          const ext = path.extname(absPath).toLowerCase();
          const mime = PREVIEW_MIME_MAP[ext] || 'application/octet-stream';
          const buf = await fs.promises.readFile(absPath);
          if (mode === 'meta') {
            const isText = mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || mime === 'image/svg+xml' || !buf.includes(0);
            writeJson(res, 200, {
              ok: true,
              data: {
                name: path.basename(absPath),
                absolutePath: absPath,
                ext,
                mime,
                bytes: lstat.size,
                isText,
                text: isText ? buf.toString('utf8') : null,
              },
            });
            return;
          }
          res.writeHead(200, {
            'Content-Type': mime,
            'Content-Length': String(buf.length),
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(buf);
        } catch (error) {
          writeJson(res, 500, { ok: false, error: String(error?.message ?? error) });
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
          // 默认复用遥测缓存毫秒返回，过期遥测由 enrichSnapshot 后台刷新并通过 SSE 补推；支持 ?fresh=1 强制同步采样。
          const url = new URL(req.url || '/', 'http://127.0.0.1');
          const fresh = url.searchParams.get('fresh') === '1';
          const data = await buildSnapshot({ cachedOnly: !fresh });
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
          const reset = body.reset === true;
          const data = await secretaryManager.ensureSecretary({ reset });
          // 常规 ensure 仅返回轻量会话定位信息（不重传全量快照）；仅在 reset=true 或显式请求 includeSnapshot 时附带快照。
          const snapshot = (reset || body.includeSnapshot === true) ? await buildSnapshot({ cachedOnly: true }) : undefined;
          writeJson(res, 200, snapshot ? { ok: true, data, snapshot } : { ok: true, data });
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
          // 0.0.1 清除秘书反问/呼叫提醒态（用户点「知道了」/「去回复」/点击像素殿秘书小人时触发）。
          if (body.action === 'secretary.ackAttention') {
            notifier?.clearAttention?.();
            const snapshot = await buildSnapshot({ cachedOnly: true });
            writeJson(res, 200, { ok: true, data: { cleared: true }, summary: '', snapshot });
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
            const isDiscussTodo = args.mode === 'discuss_todo';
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
              kind: isDiscussTodo ? 'discuss_todo' : (isAdvance ? 'advance' : 'takeover'),
              entityKind: 'task',
              taskId: task.id,
              runId: latestRun?.id || null,
              title: task.title,
              summary: args.reason || latestRun?.errorDetail || latestRun?.stepNote || (isDiscussTodo ? '用户点选该待开工任务，请先讨论范围、模型与分支建议并确认后再派发' : (isAdvance ? '用户点选推进此项待办' : '用户要求首辅直接接手重新安排并推进')),
            });
            const snapshot = await buildSnapshot({ cachedOnly: true });
            writeJson(res, 200, {
              ok: true,
              data: delivered,
              summary: delivered.delivered
                ? (isDiscussTodo ? `已请秘书先聊「${task.title}」` : (isAdvance ? `已请秘书推进「${task.title}」` : `已交给首辅接手处理「${task.title}」`))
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
          // 0.0.2 只读动作 cleanup.preview 直接在当前内存态计算，绝不写盘也不污染 idempotencyKeys 导致账本膨胀。
          if (body.action === 'cleanup.preview') {
            const result = applyAction(store.getState(), 'cleanup.preview', body.args ?? {});
            writeJson(res, 200, { ok: true, data: result.data, summary: result.summary });
            return;
          }
          // 0.0.3 验收短语意图路由（移动端正文发送的真实入口）：禁止把「验收吧/打回/继续干」当新任务建单。
          if (body.action === 'task.create') {
            const verifyRoute = resolveTaskCreateVerifyRoute(store.getState(), body.args ?? {});
            // 1. 有明确待验收对象时直接走统一 task.verify 状态机；打回仍复用原任务并触发原链重派副作用。
            if (verifyRoute.action === 'verify') {
              const envelope = await Promise.resolve(store.mutate(
                state => applyAction(state, 'task.verify', {
                  taskId: verifyRoute.taskId,
                  pass: verifyRoute.pass,
                  reason: verifyRoute.reason,
                }),
                { expectedVersion: body.expectedVersion, idempotencyKey: body.idempotencyKey },
              ));
              const result = envelope && Object.prototype.hasOwnProperty.call(envelope, 'result') ? envelope.result : envelope;
              if (result?.sideEffect) {
                await Promise.resolve(workerManager.executeSideEffect(result.sideEffect)).catch(() => {});
              }
              const snapshot = await buildSnapshot({ cachedOnly: true });
              writeJson(res, 200, {
                ok: true,
                data: { ...result.data, routed: 'task.verify', taskId: verifyRoute.taskId, pass: verifyRoute.pass },
                summary: result.summary,
                snapshot,
              });
              return;
            }
            // 2. 没有待验收上下文或存在并列歧义时按普通秘书对话回话，不写账、不创建任务/Run。
            if (verifyRoute.action === 'secretary') {
              writeJson(res, 200, {
                ok: true,
                data: { routed: 'secretary', reply: verifyRoute.reply },
                summary: verifyRoute.reply,
              });
              return;
            }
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
    try { attentionUnsubscribe?.(); } catch { /* 忽略 */ }
    attentionUnsubscribe = null;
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
