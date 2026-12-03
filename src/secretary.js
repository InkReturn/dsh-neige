/**
 * 专属秘书工作区与根会话管理器（独立工作区隔离与根会话生命周期边界）：
 * 1. 为秘书提供独立中转工作区（默认 %LOCALAPPDATA%\dsh-neige\workspace），绝不借用业务项目目录，也绝不落入 ~/.dsh；
 * 2. 持久化专属秘书根会话指针，刷新/重启 DSH 自动续接同一条对话；
 * 3. 提供 isSecretarySession() 守卫，确保内阁提示词与工具只挂载在专属秘书会话，零侵入普通 DSH 会话。
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PERSONA_PRESETS } from './contract.js';

export const NEIGE_WORKSPACE_MARKER = '.dsh-neige-workspace';
export const SECRETARY_POINTER_FILE = '.neige-secretary.json';

/**
 * 解析秘书默认中转工作区目录。
 * 优先环境变量 DSH_NEIGE_HOME；否则使用系统应用数据目录（Windows LOCALAPPDATA / macOS Application Support / Linux XDG）。
 * @param {NodeJS.ProcessEnv} [env] 环境变量对象。
 * @param {NodeJS.Platform} [platform] 操作系统平台。
 * @param {string} [home] 用户主目录。
 * @returns {string} 秘书中转工作区绝对路径。
 */
export function defaultSecretaryHome(env = process.env, platform = process.platform, home = os.homedir()) {
  // 1. 允许通过 DSH_NEIGE_HOME 显式覆盖。
  const configured = typeof env?.DSH_NEIGE_HOME === 'string' ? env.DSH_NEIGE_HOME.trim() : '';
  if (configured.length > 0) return path.resolve(configured);
  // 2. 按平台落到应用数据目录，绝不放进 ~/.dsh。
  if (platform === 'win32') {
    const base = typeof env?.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.length > 0
      ? env.LOCALAPPDATA
      : path.join(home, 'AppData', 'Local');
    return path.join(base, 'dsh-neige', 'workspace');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'dsh-neige', 'workspace');
  }
  const base = typeof env?.XDG_DATA_HOME === 'string' && path.isAbsolute(env.XDG_DATA_HOME)
    ? env.XDG_DATA_HOME
    : path.join(home, '.local', 'share');
  return path.join(base, 'dsh-neige', 'workspace');
}

/**
 * 校验并规范化中转工作区路径，拒绝盘符根与 ~/.dsh 等受保护位置。
 * @param {string} rawPath 待校验路径。
 * @param {string} [home] 用户主目录。
 * @returns {string} 校验通过的规范化绝对路径。
 * @throws {Error} 路径非法、为根目录或位于 ~/.dsh 下时抛错。
 */
export function validateSecretaryHome(rawPath, home = os.homedir()) {
  // 1. 必须为非空绝对路径。
  const trimmed = String(rawPath || '').trim();
  if (!trimmed || !path.isAbsolute(trimmed)) {
    throw new Error('秘书中转工作区必须是绝对路径');
  }
  const resolved = path.resolve(trimmed);
  // 2. 禁止设为盘符根/系统根，防止误把整个磁盘当工作区。
  if (resolved === path.parse(resolved).root) {
    throw new Error(`秘书中转工作区不能设为磁盘根目录：${resolved}`);
  }
  // 3. 禁止放进 ~/.dsh（DSH 凭据与会话数据目录）。
  const dshDir = path.resolve(process.env.DSH_HOME || path.join(home, '.dsh'));
  const normResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const normDsh = process.platform === 'win32' ? dshDir.toLowerCase() : dshDir;
  if (normResolved === normDsh || normResolved.startsWith(`${normDsh}${path.sep}`)) {
    throw new Error(`秘书中转工作区不能放在 DSH 系统目录下：${resolved}`);
  }
  return resolved;
}

/**
 * 判断某个目录是否为内阁秘书专属中转工作区（避免被业务项目选择器误绑）。
 * @param {string|null|undefined} dirPath 待判断目录路径。
 * @param {string} [currentHome] 当前生效的秘书工作区路径。
 * @returns {boolean} 是秘书中转工作区返回 true。
 */
export function isNeigeWorkspace(dirPath, currentHome = '') {
  // 1. 先与当前工作区路径直接比对（Windows 忽略大小写）。
  if (typeof dirPath !== 'string' || !dirPath.trim()) return false;
  const resolved = path.resolve(dirPath);
  if (currentHome) {
    const a = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const b = process.platform === 'win32' ? path.resolve(currentHome).toLowerCase() : path.resolve(currentHome);
    if (a === b) return true;
  }
  // 2. 再检查根目录标记文件，改过路径后的旧中转目录也能识别。
  try {
    return fs.statSync(path.join(resolved, NEIGE_WORKSPACE_MARKER)).isFile();
  } catch {
    return false;
  }
}

/**
 * 创建专属秘书会话与中转工作区管理器。
 * @param {object} ctx DSH Cordis 上下文。
 * @param {object} store 内阁账本 Store（用于读取 settings.persona / settings.workspacePath）。
 * @param {object} [options] 可选配置：defaultHome、onAttachAgent（向专属秘书会话挂载工具与上下文）。
 * @returns {object} 管理器接口：getWorkspacePath/ensureWorkspaceDir/ensureSecretary/isSecretarySession/getInfo/dispose。
 */
export function createSecretaryManager(ctx, store, options = {}) {
  const fallbackHome = validateSecretaryHome(options.defaultHome || defaultSecretaryHome());
  const attachedAgents = new WeakSet();
  const secretaryIds = new Set();
  let currentSessionId = null;
  let ensurePromise = null;

  /**
   * 获取当前生效的秘书中转工作区绝对路径。
   * @returns {string} 优先使用设置里的 workspacePath，否则使用默认目录。
   */
  function getWorkspacePath() {
    // 1. 优先读取用户在设置页保存的自定义中转目录。
    const custom = store.getState?.()?.settings?.workspacePath;
    if (typeof custom === 'string' && custom.trim()) {
      try { return validateSecretaryHome(custom); } catch { /* 非法旧值回退默认 */ }
    }
    return fallbackHome;
  }

  /**
   * 获取当前人格对应的办公区展示名（御书房 / 总经办）。
   * @returns {string} 展示名。
   */
  function officeTitle() {
    const persona = store.getState?.()?.settings?.persona || 'emperor';
    return (PERSONA_PRESETS[persona] || PERSONA_PRESETS.emperor).officeName;
  }

  /**
   * 同步准备中转工作区目录、标记文件与 inbox/scratch 中转子目录。
   * @returns {string} 已确保存在的目录绝对路径。
   */
  function ensureWorkspaceDir() {
    // 1. 创建根目录及临时中转子目录。
    const dir = getWorkspacePath();
    fs.mkdirSync(path.join(dir, 'inbox'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'scratch'), { recursive: true });
    // 2. 写入标记文件（若不存在），便于排除出业务项目列表。
    const marker = path.join(dir, NEIGE_WORKSPACE_MARKER);
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(marker, `dsh-neige secretary workspace\ncreatedAt=${new Date().toISOString()}\n`, 'utf8');
    }
    return dir;
  }

  /**
   * 读取持久化秘书会话指针。
   * @param {string} dir 中转工作区目录。
   * @returns {{sessionId:string}|null} 指针内容或 null。
   */
  function readPointer(dir) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, SECRETARY_POINTER_FILE), 'utf8'));
      if (typeof parsed?.sessionId === 'string' && parsed.sessionId.trim()) {
        return { sessionId: parsed.sessionId.trim() };
      }
    } catch {
      // 首次启动或文件不存在均按未初始化处理。
    }
    return null;
  }

  /**
   * 写入持久化秘书会话指针（原子落盘）。
   * @param {string} dir 中转工作区目录。
   * @param {string} sessionId 专属秘书根会话 ID。
   * @returns {void}
   */
  function writePointer(dir, sessionId) {
    const file = path.join(dir, SECRETARY_POINTER_FILE);
    const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, sessionId, updatedAt: new Date().toISOString() }, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  }

  /**
   * 幂等向专属秘书 Agent 挂载工具与私有提示词（只挂这一条，零侵入普通会话）。
   * @param {object} agent DSH Agent 实例。
   * @returns {void}
   */
  function attachAgent(agent) {
    if (!agent || attachedAgents.has(agent)) return;
    attachedAgents.add(agent);
    if (agent.id) {
      secretaryIds.add(agent.id);
      currentSessionId = agent.id;
    }
    if (typeof options.onAttachAgent === 'function') {
      options.onAttachAgent(agent);
    }
  }

  // 启动即预读指针，确保插件重载后立刻识别历史秘书会话 ID。
  try {
    const initialDir = getWorkspacePath();
    const ptr = readPointer(initialDir);
    if (ptr?.sessionId) {
      currentSessionId = ptr.sessionId;
      secretaryIds.add(ptr.sessionId);
    }
  } catch { /* 首次启动尚无目录 */ }

  /**
   * 确保秘书专属中转目录已注册为 DSH 工作区，并把指定会话挂入该专属工作区（绝不污染业务项目工作区）。
   * @param {string|null|undefined} sessionId 要归属到首辅专属工作区的会话 ID（可选）。
   * @returns {Promise<object|null>} DSH Workspace 实例或 null。
   */
  async function attachToDedicatedWorkspace(sessionId) {
    // 1. 先确保物理目录与标记文件存在。
    const dir = ensureWorkspaceDir();
    const registry = ctx.get?.('workspaceRegistry') ?? ctx.workspaceRegistry;
    if (!registry) return null;
    // 2. 在 DSH 工作区注册表中创建或复用该专属目录的工作区，标题与当前风格保持一致。
    let ws = null;
    try {
      if (typeof registry.create === 'function') {
        ws = await registry.create(dir, officeTitle());
      } else if (typeof registry.list === 'function') {
        ws = registry.list().find(w => isNeigeWorkspace(w?.path, dir)) || null;
      }
    } catch {
      ws = registry.list?.().find(w => isNeigeWorkspace(w?.path, dir)) || null;
    }
    // 3. 把会话归属挂入该专属工作区（仅当 session cwd 匹配时 DSH 允许挂载）。
    if (ws && sessionId && typeof ws.attachSession === 'function') {
      try { await ws.attachSession(sessionId); } catch { /* 已挂载或 cwd 不一致时静默忽略 */ }
    }
    return ws;
  }

  /**
   * 确保存在一条可用的专属秘书根会话（优先续接历史会话，reset=true 时新建）。
   * @param {object} [opts] 可选参数：reset=true 时强制新建一条干净秘书会话；
   *   inheritFrom 可选旧会话 ID（重置时把旧会话成果交接给新会话首条消息）。
   * @returns {Promise<{sessionId:string,workspacePath:string,defaultWorkspacePath:string,reused:boolean,inheritedFrom?:string}>}
   */
  async function ensureSecretary(opts = {}) {
    // 1. 串行合流并发 ensure 请求，避免多标签同时打开创建出两条秘书会话。
    if (!opts.reset && ensurePromise) return await ensurePromise;
    const run = async () => {
      const dir = ensureWorkspaceDir();
      const agents = ctx.get?.('agents') ?? ctx.agents;
      const controller = ctx.get?.('sessionController') ?? ctx.sessionController;
      const wsRegistry = ctx.get?.('workspaceRegistry') ?? ctx.workspaceRegistry;
      // 记录重置前的旧会话 ID，供新会话首条消息继承成果。
      const previousSessionId = opts.reset ? (currentSessionId || readPointer(dir)?.sessionId || null) : null;

      // 2. 非重置模式：优先复用当前内存活跃或持久化指针指向的历史会话。
      if (!opts.reset) {
        const candidateId = currentSessionId || readPointer(dir)?.sessionId || null;
        if (candidateId) {
          const archivedIds = wsRegistry?.archivedSessionIds;
          const isArchived = Array.isArray(archivedIds) && archivedIds.includes(candidateId);
          if (!isArchived) {
            const live = agents?.get?.(candidateId);
            if (live) {
              const agent = live.agent ?? live;
              attachAgent(agent);
              writePointer(dir, candidateId);
              void attachToDedicatedWorkspace(candidateId);
              return { sessionId: candidateId, workspacePath: dir, defaultWorkspacePath: fallbackHome, reused: true };
            }
            if (typeof controller?.resolveAgent === 'function') {
              try {
                const resolved = await controller.resolveAgent(candidateId);
                if (resolved?.agent) {
                  attachAgent(resolved.agent);
                  writePointer(dir, candidateId);
                  void attachToDedicatedWorkspace(candidateId);
                  return { sessionId: candidateId, workspacePath: dir, defaultWorkspacePath: fallbackHome, reused: true };
                }
              } catch {
                // 历史会话已损坏或被删除，回退创建新会话。
              }
            }
          }
        }
      }

      // 3. 创建全新专属秘书根会话（cwd 固定在独立中转目录，不侵入业务项目）。
      if (typeof controller?.create !== 'function') {
        throw new Error('当前 DSH 宿主未提供 sessionController，无法创建专属秘书会话');
      }
      const expectedId = `session-${randomUUID()}`;
      secretaryIds.add(expectedId);
      const created = await controller.create({ cwd: dir, sessionId: expectedId });
      const sessionId = created?.sessionId || expectedId;
      secretaryIds.add(sessionId);
      currentSessionId = sessionId;
      writePointer(dir, sessionId);

      // 4. 拿到新创建的 live agent 并幂等挂载工具与上下文。
      const liveAgent = agents?.get?.(sessionId) ?? (typeof controller.resolveAgent === 'function' ? (await controller.resolveAgent(sessionId).catch(() => null))?.agent : null);
      if (liveAgent) attachAgent(liveAgent.agent ?? liveAgent);

      // 5. 按当前风格重命名会话标题，并将该会话统一归属到首辅专属工作区下。
      try {
        await controller.rename?.({ sessionId, title: officeTitle() });
      } catch { /* 重命名失败不影响主流程 */ }
      await attachToDedicatedWorkspace(sessionId);

      // 6. 重置且存在旧会话时，向新会话投递首条交接消息，让首辅自行读取旧会话成果并总结继承。
      let inheritedFrom = null;
      if (opts.reset && previousSessionId && previousSessionId !== sessionId) {
        inheritedFrom = previousSessionId;
        try {
          const newAgent = agents?.get?.(sessionId);
          const agent = newAgent?.agent ?? newAgent;
          if (agent && typeof agent.followup === 'function') {
            const handoffText = [
              `你刚接替了上一任首辅的专属会话（旧会话 ID：${previousSessionId}）。`,
              '请立即调用 read_session 工具读取该旧会话的完整历史（format=markdown, limit=0），',
              '重点提取：已确认的项目结构与标签、已登记的需求与任务、已做出的关键决策、未完成的事项与下一步计划。',
              '然后用 3～5 句话向用户汇报你继承到的核心成果与当前待推进事项，并确认账本状态是否一致。',
              '注意：旧会话可能因额度耗尽而中断，读取时若遇到限制请如实说明，不要编造内容。',
            ].join('\n');
            agent.followup({
              role: 'user',
              id: `neige-handoff-${randomUUID()}`,
              content: [{ type: 'text', text: handoffText }],
              source: {
                kind: 'team-message',
                form: 'notice',
                summary: `承接上一任首辅会话（${previousSessionId}）成果`,
              },
            });
          }
        } catch { /* 交接消息投递失败不阻塞新会话创建 */ }
      }

      return { sessionId, workspacePath: dir, defaultWorkspacePath: fallbackHome, reused: false, ...(inheritedFrom ? { inheritedFrom } : {}) };
    };

    ensurePromise = run();
    try {
      return await ensurePromise;
    } finally {
      ensurePromise = null;
    }
  }

  /**
   * 同步更新秘书会话与专属工作区标题以匹配最新风格（朝堂→御书房，现代→总经办）。
   * @returns {Promise<void>}
   */
  async function syncSessionTitle() {
    const title = officeTitle();
    if (currentSessionId) {
      const controller = ctx.get?.('sessionController') ?? ctx.sessionController;
      try { await controller?.rename?.({ sessionId: currentSessionId, title }); } catch { /* 忽略 */ }
    }
    try {
      const ws = await attachToDedicatedWorkspace(null);
      if (ws && typeof ws.setTitle === 'function') await ws.setTitle(title);
    } catch { /* 忽略 */ }
  }

  /**
   * 判断一个 Session ID 是否为本插件的专属秘书会话。
   * @param {string|null|undefined} sessionId 待判定会话 ID。
   * @returns {boolean} 是专属秘书会话返回 true。
   */
  function isSecretarySession(sessionId) {
    if (!sessionId) return false;
    return sessionId === currentSessionId || secretaryIds.has(sessionId);
  }

  /**
   * 返回给快照与设置页的只读运行信息。
   * @returns {{sessionId:string|null,workspacePath:string,defaultWorkspacePath:string,ledgerPath:string}}
   */
  function getInfo() {
    return {
      sessionId: currentSessionId,
      workspacePath: getWorkspacePath(),
      defaultWorkspacePath: fallbackHome,
      ledgerPath: store.filePath,
    };
  }

  /**
   * 账本加载完成后重新对齐自定义中转目录的会话指针，并确保专属工作区已在 DSH 注册。
   * @returns {Promise<void>}
   */
  async function syncAfterStoreLoad() {
    try {
      const dir = getWorkspacePath();
      const ptr = readPointer(dir) || readPointer(fallbackHome);
      if (ptr?.sessionId) {
        currentSessionId = ptr.sessionId;
        secretaryIds.add(ptr.sessionId);
      }
      await attachToDedicatedWorkspace(currentSessionId);
    } catch { /* 启动期无工作区服务时静默跳过 */ }
  }

  return {
    getWorkspacePath,
    defaultWorkspacePath: fallbackHome,
    ensureWorkspaceDir,
    attachToDedicatedWorkspace,
    syncAfterStoreLoad,
    ensureSecretary,
    attachAgent,
    syncSessionTitle,
    isSecretarySession,
    getInfo,
    isNeigeWorkspace: (p) => isNeigeWorkspace(p, getWorkspacePath()),
    dispose() {},
  };
}
