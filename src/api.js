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
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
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
 * 写入带安全响应头的 JSON 响应（大响应体按客户端 Accept-Encoding 自动 gzip）。
 * @param {object} res Node HTTP 响应对象。
 * @param {number} status HTTP 状态码。
 * @param {object} body 可 JSON 序列化响应体。
 * @param {object} [req] 原始请求对象；提供且客户端接受 gzip 时压缩超过阈值的响应体。
 * @returns {void}
 */
function writeJson(res, status, body, req = null) {
  const text = JSON.stringify(body);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  // 1. 仅在客户端显式接受 gzip 且响应体足够大时压缩，避免小于 1KB 的小包反被 gzip 头拖慢。
  const acceptsGzip = /(?:^|,)\s*gzip\s*(?:;|,|$)/i.test(String(req?.headers?.['accept-encoding'] || ''));
  if (acceptsGzip && Buffer.byteLength(text, 'utf8') > 1024) {
    const compressed = zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 6 });
    res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    res.end(compressed);
    return;
  }
  res.writeHead(status, headers);
  res.end(text);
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

/** 单帧增量上限：实体变更条目数与序列化字节都设硬上限，超限退化为裁剪后的全量快照帧。 */
const DELTA_MAX_ENTITIES = 240;
const DELTA_MAX_BYTES = 256 * 1024;
/** 按 id 做增量合并的实体集合白名单（其余数组整体覆盖，避免同 id 不同 kind 的栈引用被错误合并）。 */
const ENTITY_COLLECTIONS = new Set([
  'runs', 'tasks', 'commands', 'evidence', 'decisions', 'verifications', 'events',
  'requirements', 'projects', 'workspaces',
]);

/**
 * 判断某字段是否为「可按 id 合并的实体数组」。
 * @param {string} key 快照顶层字段名。
 * @param {unknown} value 字段值。
 * @returns {boolean} 白名单集合且每个元素都带 id 时返回 true（空数组视为 true）。
 */
function isEntityCollection(key, value) {
  if (!ENTITY_COLLECTIONS.has(key) || !Array.isArray(value)) return false;
  return value.every(item => item && typeof item === 'object' && !Array.isArray(item)
    && (typeof item.id === 'string' || typeof item.id === 'number'));
}

/**
 * 以稳定键序 JSON 比较两个值是否等同（快照实体均为纯数据，键序由同一代码路径生成）。
 * @param {unknown} a 左侧值。
 * @param {unknown} b 右侧值。
 * @returns {boolean} 序列化结果一致时返回 true。
 */
function sameValue(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

/**
 * 把超长字符串截断成「前 N 字符 + 省略标记」，用于已归档/历史条目的投影瘦身。
 * @param {unknown} value 任意字段值。
 * @param {number} max 保留的最大字符数。
 * @returns {unknown} 字符串被截断后的值；非字符串原样返回。
 */
function clipText(value, max) {
  if (typeof value !== 'string' || value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

/**
 * 投影单条 Run：已归档轮次保留业务必要字段，剔除已无展示需求的大字段。
 * @param {object} run 原始 Run 实体。
 * @returns {object} 适合网络下发的 Run 投影（不修改原对象）。
 */
function projectRun(run) {
  if (!run || typeof run !== 'object') return run;
  if (!run.archived) return run;
  // 1. 归档轮次仅保留回执摘要与最近步骤，避免历史 reply/trace/deliveryLog 反复占用帧体积。
  const out = { ...run };
  out.reply = clipText(out.reply, 240);
  out.prompt = clipText(out.prompt, 400);
  out.stepNote = clipText(out.stepNote, 400);
  out.errorDetail = clipText(out.errorDetail, 800);
  if (Array.isArray(out.trace)) out.trace = out.trace.slice(-3);
  else if (typeof out.trace === 'string') out.trace = clipText(out.trace, 800);
  delete out.deliveryLog;
  delete out.modelWarnings;
  return out;
}

/**
 * 对整份快照做保结构裁剪投影（只截断字符串/剔除已归档大字段，绝不改变数组长度与实体 id）。
 * @param {object} snapshot buildSnapshot 产出的完整快照。
 * @returns {object} 可直接下发的裁剪快照。
 */
function projectSnapshot(snapshot) {
  const out = { ...snapshot };
  // 1. Run：已归档轮次统一走 projectRun，活跃轮次保留完整回执。
  if (Array.isArray(out.runs)) out.runs = out.runs.map(projectRun);
  return out;
}

/**
 * 计算两份快照的收敛型增量（实体按 id 整体 upsert/删除，非实体字段整体覆盖）。
 * 调用方无需保证客户端基线完全一致：所有操作都是绝对值覆盖，任意较新基线上应用后都会收敛到 next。
 * @param {object|null} prev 上一帧广播的完整快照；为空表示无基线。
 * @param {object} next 本次待下发快照。
 * @returns {{set:object, arr:Array, del:Array}|null} 增量对象；null 表示应退化为完整快照帧。
 */
function diffSnapshot(prev, next) {
  if (!prev) return null;
  const set = {};
  const arr = [];
  const del = [];
  let entityOps = 0;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    const before = prev[key];
    const after = next[key];
    // 1. 顶层键消失：下发删除指令，避免客户端残留脏数据。
    if (!(key in next)) { del.push(key); continue; }
    // 2. 实体数组：按 id 计算 upsert / 删除，必要时退化为整段覆盖。
    if (isEntityCollection(key, after) || isEntityCollection(key, before)) {
      if (!Array.isArray(before) || !Array.isArray(after)) { set[key] = after; continue; }
      const beforeById = new Map(before.map(item => [item.id, item]));
      const up = [];
      const removed = [];
      for (const item of after) {
        const old = beforeById.get(item.id);
        // 2.0 引用相同直接视为未变（账本多数实体在两次快照间复用同一对象）。
        if (old !== item && !sameValue(old, item)) up.push(projectEntity(key, item));
        beforeById.delete(item.id);
      }
      for (const id of beforeById.keys()) removed.push(id);
      // 2.1 空变更不占帧；变更条目过多时整段下发（已归档大字段按需裁剪）。
      if (up.length === 0 && removed.length === 0) continue;
      entityOps += up.length + removed.length;
      if (up.length > DELTA_MAX_ENTITIES || entityOps > DELTA_MAX_ENTITIES * 2) return null;
      arr.push({ a: key, up, del: removed });
      continue;
    }
    // 3. 普通字段（含对象/短数组）：仅在与上一帧不同时整体覆盖。
    if (sameValue(before, after)) continue;
    set[key] = after;
  }
  if (del.length === 0 && arr.length === 0 && Object.keys(set).length === 0) {
    return { set: {}, arr: [], del: [] };
  }
  return { set, arr, del };
}

/**
 * 按集合名裁剪单条实体（当前仅 Run 有归档瘦身规则，其余集合原样下发）。
 * @param {string} collection 集合字段名（如 runs / tasks / evidence）。
 * @param {object} entity 待下发实体。
 * @returns {object} 裁剪后的实体。
 */
function projectEntity(collection, entity) {
  return collection === 'runs' ? projectRun(entity) : entity;
}

/**
 * 计算文本摘要哈希，用于「快照未变不推」判定。
 * @param {string} text 待摘要文本。
 * @returns {string} sha1 十六进制摘要。
 */
function hashText(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

/**
 * 注册内阁全部同源 API。
 * @param {object} scope 注入 webServer 与 connection 的 Cordis scope。
 * @param {object} store 内阁账本 Store。
 * @param {object} workerManager Worker 管理器。
 * @param {object} [secretaryManager] 专属秘书管理器（可选，便于纯单测兼容）。
 * @param {object} [notifier] 首辅反向通知调度器（可选，用于界面一键转交首辅接手）。
 * @param {object} [options] SSE 调优项：sseMinIntervalMs 广播最小间隔（默认 5000ms）；
 *   sseFullOnConnect 建连即下发全量快照（默认 false，客户端已用 /snapshot 首屏拉取）。
 * @returns {Function} 卸载函数：关闭全部 SSE 连接并注销路由。
 */
export function registerNeigeApi(scope, store, workerManager, secretaryManager = null, notifier = null, options = {}) {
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
  const SSE_MIN_INTERVAL_MS = Number(options.sseMinIntervalMs) > 0 ? Number(options.sseMinIntervalMs) : 5000;
  const SSE_FULL_ON_CONNECT = options.sseFullOnConnect === true;
  /** 上一次广播的快照基线：增量 diff 的参照物，与客户端本地状态按绝对值收敛。 */
  let lastBroadcastSnapshot = null;
  let lastBroadcastHash = '';
  /** 宿主会话可用性缓存：避免每帧扫盘，最多 60s 复用一次。 */
  let sessionAvailability = { at: 0, ids: null, inflight: null };

  /**
   * 读取「当前真实存在的宿主会话 ID 集合」并做 60s 缓存；
   * 持久层不可用或首次尚未就绪时返回 null（表示未知），绝不把未知误判成「会话已清理」。
   * @returns {Promise<Set<string>|null>} 可用会话 ID 集合或 null。
   */
  const loadSessionAvailability = async () => {
    let persistence = null;
    try { persistence = scope.get?.('sessionPersistence') ?? scope.sessionPersistence; } catch { /* 服务未注册时视为未知 */ }
    if (!persistence || typeof persistence.list !== 'function') return sessionAvailability.ids;
    if (sessionAvailability.ids && Date.now() - sessionAvailability.at < 60_000) return sessionAvailability.ids;
    if (!sessionAvailability.inflight) {
      sessionAvailability.inflight = (async () => {
        try {
          const list = await persistence.list();
          const ids = new Set();
          for (const item of list ?? []) {
            const id = item?.header?.id ?? item?.meta?.id ?? item?.id;
            if (id) ids.add(String(id));
          }
          sessionAvailability = { at: Date.now(), ids, inflight: null };
        } catch {
          sessionAvailability.inflight = null;
        }
      })();
    }
    // 1. 首次或过期时先返回旧值（可能为 null），后台刷新完成后下一帧自然带上标记。
    return sessionAvailability.ids;
  };

  /**
   * 给真实 Run 标注 sessionAvailable：会话已被清理时前端可显示「会话已清理」并给重派入口。
   * @param {object} snapshot 已含遥测的快照。
   * @returns {Promise<object>} 可能补充了 sessionAvailable 的新快照。
   */
  const markSessionAvailability = async (snapshot) => {
    const available = await loadSessionAvailability();
    if (!available || !Array.isArray(snapshot?.runs)) return snapshot;
    let changed = false;
    const runs = snapshot.runs.map(run => {
      if (!run || run.simulated || !run.sessionId) return run;
      const next = available.has(String(run.sessionId));
      if (run.sessionAvailable === next) return run;
      changed = true;
      return { ...run, sessionAvailable: next };
    });
    return changed ? { ...snapshot, runs } : snapshot;
  };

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
    const withAvailability = await markSessionAvailability(telemetry);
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
    return { ...withAvailability, hostWorkspaces, modelCatalog, secretary };
  };

  /**
   * 向单个 SSE 客户端写一帧；启用 gzip 时逐帧 Z_SYNC_FLUSH，保证事件立即到达不被压缩缓冲吞掉。
   * @param {object} client SSE 客户端记录（含 res / gz / closed）。
   * @param {string} frame 完整 SSE 文本帧（含 event:/data:/空行）。
   * @returns {void}
   */
  const writeFrame = (client, frame) => {
    if (!client || client.closed || client.res.writableEnded) return;
    try {
      if (client.gz) {
        client.gz.write(frame);
        client.gz.flush(zlib.constants.Z_SYNC_FLUSH);
      } else {
        client.res.write(frame);
      }
    } catch { /* 写失败交给 close 事件清理连接 */ }
  };

  /**
   * 单例节流 SSE 广播器：同一份快照只序列化一次；
   * 建连后的首帧之外一律推送增量（实体 upsert/删除 + 顶层字段覆盖），无变化时整帧跳过。
   * @returns {Promise<void>} 广播完成。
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
      const delta = diffSnapshot(lastBroadcastSnapshot, snapshot);
      // 1. 无变化：整帧跳过，绝不空推。
      if (delta && delta.arr.length === 0 && delta.del.length === 0 && Object.keys(delta.set).length === 0) {
        lastBroadcastSnapshot = snapshot;
        return;
      }
      let frame = '';
      if (!delta) {
        // 2. 缺少基线或变更过大：退化为裁剪后的全量快照帧，并用哈希去重。
        const json = JSON.stringify(projectSnapshot(snapshot));
        const hash = hashText(json);
        if (hash === lastBroadcastHash) { lastBroadcastSnapshot = snapshot; return; }
        lastBroadcastHash = hash;
        frame = `event: snapshot\ndata: ${json}\n\n`;
      } else {
        const json = JSON.stringify({ at: Date.now(), version: snapshot.version ?? null, ...delta });
        if (Buffer.byteLength(json, 'utf8') > DELTA_MAX_BYTES) {
          const fullJson = JSON.stringify(projectSnapshot(snapshot));
          lastBroadcastHash = hashText(fullJson);
          frame = `event: snapshot\ndata: ${fullJson}\n\n`;
        } else {
          lastBroadcastHash = hashText(json);
          frame = `event: delta\ndata: ${json}\n\n`;
        }
      }
      lastBroadcastSnapshot = snapshot;
      for (const client of [...sseClients]) writeFrame(client, frame);
    } catch (error) {
      const errFrame = `event: error\ndata: ${JSON.stringify({ error: String(error?.message ?? error) })}\n\n`;
      for (const client of [...sseClients]) writeFrame(client, errFrame);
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
          writeJson(res, 200, { ok: true, data }, req);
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
          writeJson(res, 200, { ok: true, data: result.data, summary: result.summary, snapshot }, req);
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
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        const baseHeaders = {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        };
        // 1. 客户端声明接受 gzip 时整条流走 gzip 并逐帧 flush；?gzip=0 可显式退化为明文排障。
        const wantsGzip = /(?:^|,)\s*gzip\s*(?:;|,|$)/i.test(String(req.headers?.['accept-encoding'] || ''))
          && url.searchParams.get('gzip') !== '0';
        const client = { req, res, heartbeat: null, closed: false, gz: null };
        if (wantsGzip) {
          res.writeHead(200, { ...baseHeaders, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
          const gz = zlib.createGzip({ level: 6 });
          gz.on('data', chunk => { if (!client.closed && !res.writableEnded) res.write(chunk); });
          client.gz = gz;
        } else {
          res.writeHead(200, baseHeaders);
        }
        const close = () => {
          if (client.closed) return;
          client.closed = true;
          clearInterval(client.heartbeat);
          sseClients.delete(client);
          try { client.gz?.end(); } catch { /* 忽略压缩流收尾异常 */ }
        };
        sseClients.add(client);
        client.heartbeat = setInterval(() => {
          writeFrame(client, ': ping\n\n');
        }, 25_000);
        client.heartbeat.unref?.();
        req.on('close', close);
        res.on('close', close);
        try {
          // 2. 首个客户端建连时确立增量基线；客户端默认已用 /snapshot 首屏拉取，故不再重发全量。
          if (sseClients.size === 1) {
            const snapshot = await buildSnapshot({ cachedOnly: true });
            lastBroadcastSnapshot = snapshot;
            lastBroadcastHash = hashText(JSON.stringify(projectSnapshot(snapshot)));
            if (url.searchParams.get('full') === '1' || SSE_FULL_ON_CONNECT) {
              writeFrame(client, `event: snapshot\ndata: ${JSON.stringify(projectSnapshot(snapshot))}\n\n`);
            }
          }
        } catch (error) {
          writeFrame(client, `event: error\ndata: ${JSON.stringify({ error: String(error?.message ?? error) })}\n\n`);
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
      try { client.gz?.end(); } catch { /* 忽略 */ }
      if (!client.res.writableEnded) client.res.end();
    }
    for (const disposeRoute of routeDisposers) {
      try { disposeRoute?.(); } catch { /* 忽略 */ }
    }
    routeDisposers.clear();
  };
}
