/**
 * 像素殿 / 像素厅纯逻辑布局与席位分配模块：
 * - 角色识别、主题皮肤解析与偏好持久化
 * - 活跃会话演员推导（按任务级 key 固定身份）
 * - 动态工位数计算（computeRequiredPods）与稳定席位分配器（allocateSeats）：
 *   桌数只等于真正在工位干活的演员数，去红毯奏报立即释放工位号，空号就地压缩，杜绝人走桌留的空座位
 * - 南侧贴底锚定 + 自下而上动态扩张大平层生成器（窄屏自适应 3 列、宽屏 4 列）
 */
(() => {
  NeigeClient.PIXEL_ASSET_VER = 'v10';
  NeigeClient.WALK_CYCLE = [1, 0, 2, 0]; // 经典 4 拍 RPG 步态循环：迈左脚 → 回中 → 迈右脚 → 回中

  /** 可切换主秘书像素形象目录（所有扩展形象均采用统一 4×3 12 帧同源精灵表契约，支持零切换抖动）。 */
  NeigeClient.SECRETARY_SKINS = [
    { id: 'default',  label: '默认秘书', empLabel: '默认首辅', desc: '随工作台风格切换（现代女秘书 / 朝堂朱袍首辅）', file: null },
    { id: 'ol-heisi', label: '黑丝秘书', empLabel: '黑丝秘书', desc: '知性长发黑丝高跟 OL 精英秘书',                 file: 'secretary-ol-heisi-full.png' },
    { id: 'whale',    label: '大肥鱼',   empLabel: '大肥鱼',   desc: '蓝发鲸鳍鲸尾女仆装 DeepSeek 娘（爱吃白饭）',   file: 'secretary-whale-full.png' },
  ];

  /**
   * 按用户所选形象与当前人格解析主秘书精灵表文件名。
   * @param {string|undefined} skinId 形象 ID（default | ol-heisi | whale）。
   * @param {string|undefined} persona 当前人格（emperor | chairman）。
   * @returns {{id:string,label:string,file:string}} 规范化的形象信息与文件名。
   */
  NeigeClient.resolveSecretarySkin = function resolveSecretarySkin(skinId, persona) {
    const isEmp = persona === 'emperor';
    const found = NeigeClient.SECRETARY_SKINS.find((s) => s.id === skinId) || NeigeClient.SECRETARY_SKINS[0];
    const basePrefix = isEmp ? 'emperor' : 'modern';
    return {
      id: found.id,
      label: isEmp ? (found.empLabel || found.label) : found.label,
      desc: found.desc,
      file: found.file || `${basePrefix}-secretary-full.png`,
    };
  };

  NeigeClient.TIME_PALETTES = [
    { label: '🌙 深夜暖灯', winMode: 'night', lampAlpha: 0.24, windowGlow: 'rgba(110, 175, 255, 0.08)', tint: 'rgba(10, 14, 28, 0.12)' },
    { label: '🌇 晚霞朝晖', winMode: 'day',   lampAlpha: 0.14, windowGlow: 'rgba(255, 178, 100, 0.13)', tint: 'rgba(195, 96, 48, 0.06)' },
    { label: '☀️ 晴朗白昼', winMode: 'day',   lampAlpha: 0.05, windowGlow: 'rgba(255, 246, 215, 0.11)', tint: 'rgba(255, 250, 238, 0.03)' },
  ];

  // 工种定义 + 多形象变体池（每个工种支持 base 4x8 主表 + extra 4x4 扩展表混合抽样，按 taskId 稳定哈希分配，避免同工种全员撞脸）。
  NeigeClient.WORKER_ROLES = [
    {
      key: 'frontend', spriteIdx: 1, mod: '前端开发', emp: '工部·营造郎', color: '#3b82f6',
      variants: [{ sheet: 'base', row: 1 }, { sheet: 'extra', row: 0 }],
      kw: ['前端', '页面', '样式', 'css', 'ui', '按钮', '布局', '侧栏', '图标', 'react', 'vue', '组件', '面板', '小程序'],
    },
    {
      key: 'design', spriteIdx: 3, mod: 'UI 设计师', emp: '尚衣局·画师', color: '#a855f7',
      variants: [{ sheet: 'base', row: 3 }, { sheet: 'extra', row: 2 }],
      kw: ['设计', '视觉', '海报', '原型', '画', '配色', '美工', 'logo', '像素', '动画', '精灵'],
    },
    {
      key: 'arch', spriteIdx: 4, mod: '架构师', emp: '翰林院·学士', color: '#6366f1',
      variants: [{ sheet: 'base', row: 4 }, { sheet: 'extra', row: 2 }],
      kw: ['架构', '方案', '评审', '协议', '重构', '隔离', '权限', '拆分', '策略', '选型'],
    },
    {
      key: 'qa', spriteIdx: 5, mod: '测试运维', emp: '刑部·提刑官', color: '#10b981',
      variants: [{ sheet: 'base', row: 5 }, { sheet: 'extra', row: 1 }],
      kw: ['测试', '单测', '回归', '排查', 'bug', '报错', '部署', '运维', '热重载', '验收', '核验', '资质'],
    },
    {
      key: 'research', spriteIdx: 6, mod: '调研分析', emp: '锦衣卫·探马', color: '#0ea5e9',
      variants: [{ sheet: 'extra', row: 1 }, { sheet: 'base', row: 6 }],
      kw: ['调研', '盘点', '竞品', '分析', '梳理', '对比', '查一下', '文档'],
    },
    {
      key: 'biz', spriteIdx: 6, mod: '商务运营', emp: '鸿胪寺·主簿', color: '#eab308',
      variants: [{ sheet: 'extra', row: 3 }, { sheet: 'base', row: 6 }],
      kw: ['报价', '合同', '供应商', '商务', '运营', '回访', '采购', '客户', '外包', '广告', '资讯'],
    },
    {
      key: 'backend', spriteIdx: 2, mod: '后端开发', emp: '户部·度支郎', color: '#e07a5f',
      variants: [{ sheet: 'base', row: 2 }, { sheet: 'extra', row: 1 }, { sheet: 'extra', row: 3 }],
      kw: ['后端', '接口', 'api', '数据库', '支付', '回调', '登录', '服务', '中转', '容灾', '构建'],
    },
  ];

  /** 对任务 ID 做确定性短哈希，用于在同一工种的多形象变体中稳定选型。 */
  function hashSeed(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /** 为工种与具体任务选出稳定的精灵表来源与行号（同时附带 base 表兜底行号，严禁跨表错行）。 */
  NeigeClient.pickWorkerSprite = function pickWorkerSprite(role, taskId) {
    const fallbackBaseRow = Math.max(1, Math.min(6, Number(role?.spriteIdx) || 2));
    const list = Array.isArray(role?.variants) && role.variants.length > 0
      ? role.variants
      : [{ sheet: 'base', row: fallbackBaseRow }];
    const picked = list[hashSeed(taskId) % list.length];
    return {
      sheet: picked.sheet === 'extra' ? 'extra' : 'base',
      row: picked.row,
      fallbackBaseRow,
    };
  };

  NeigeClient.PIXEL_THEME_PRESETS = [
    { id: 'auto',            label: '随风格自动', desc: '朝堂配朱砂暗金，现代配深空暖木' },
    { id: 'palace-dark',     label: '朱砂暗金',   desc: '暖黑檀底 + 琥珀金边 + 朱砂强调' },
    { id: 'cyber-office',    label: '深空暖木',   desc: '夜幕深蓝底 + 暖琥珀灯 + 冰蓝强调' },
    { id: 'parchment-light', label: '宣纸手札',   desc: '暖宣纸浅底 + 黛墨字色 + 朱印红强调' },
    { id: 'host',            label: '随宿主默认', desc: '保持 DSH 原生对话框外观' },
  ];

  NeigeClient.DEFAULT_PIXEL_PREFS = {
    chatOpen: false,     // 默认收起为悬浮 icon：像素殿首屏只留一枚可点击的秘书图标，点开才出聊天窗
    chatRect: null,      // 聊天窗自由几何 {x,y,w,h}（相对 .ng-stage 左上角的像素值）；null = 首次按右下角自动落位
    ghostMode: true,     // 幽灵模式：指针不在窗口上时降到 0.35 不透明度且不接收指针事件，绝不挡住主界面操作
    clickAway: true,     // 点在空白地板/主界面时自动缩回贴边 icon
    theme: 'auto',
    timeOfDay: 0,        // 0 深夜暖灯 | 1 晚霞朝晖 | 2 晴朗白昼
    frame: 'modern',     // 'modern' | 'pixel'
    secretarySkin: 'default', // 'default' | 'ol-heisi' | 'whale'
    customBg: '',
    customAccent: '',
  };

  NeigeClient.CHAT_RECT_LIMITS = {
    minW: 320,   // 聊天窗最窄：再窄原生输入框与发送按钮会被挤成两行
    minH: 240,   // 聊天窗最矮：至少保留 3 行消息 + 完整输入区
    edge: 8,     // 与舞台四边的最小留白，避免贴死边框挡住滚动条
  };

  /**
   * 归一化聊天窗自由几何：首次自动落位、越界回弹、最小尺寸与最大值钳制。
   * @param {{x:number,y:number,w:number,h:number}|null} rect 持久化的窗口几何；x/y 为相对舞台左上角坐标，w/h 为宽高，单位均为 px。
   * @param {{w:number,h:number}} view 当前舞台可视区尺寸（px）；宽或高过小表示尚未测量，返回 null 交由 CSS 兜底落位。
   * @returns {{x:number,y:number,w:number,h:number}|null} 钳制后的整数几何；舞台未测量时返回 null。
   */
  NeigeClient.normalizeChatRect = function normalizeChatRect(rect, view) {
    // 1. 舞台尚未测量出尺寸时不做几何计算，交给 CSS 默认右下角落位，避免首帧闪跳。
    const vw = Math.max(0, Math.round(Number(view?.w) || 0));
    const vh = Math.max(0, Math.round(Number(view?.h) || 0));
    if (vw < 240 || vh < 200) return null;
    const lim = NeigeClient.CHAT_RECT_LIMITS;

    // 2. 尺寸：不超过舞台可视区，也不低于最小可用尺寸（记忆值非法时用默认宽高）。
    const maxW = Math.max(lim.minW, vw - lim.edge * 2);
    const maxH = Math.max(lim.minH, vh - lim.edge * 2);
    const hasRect = Boolean(rect) && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(Number(rect[k])));
    const wantW = hasRect ? Number(rect.w) : Math.min(460, vw * 0.46);
    const wantH = hasRect ? Number(rect.h) : Math.max(lim.minH, vh - 96);
    const w = Math.min(maxW, Math.max(lim.minW, Math.round(wantW)));
    const h = Math.min(maxH, Math.max(lim.minH, Math.round(wantH)));

    // 3. 位置：有记忆值就用记忆值，否则默认贴右下；随后整体钳回可视区，防止换分辨率后窗口跑到屏幕外。
    const wantX = hasRect ? Number(rect.x) : vw - w - lim.edge * 2;
    const wantY = hasRect ? Number(rect.y) : Math.max(lim.edge * 2, Math.min(64, vh - h - lim.edge * 2));
    const x = Math.min(Math.max(lim.edge, wantX), Math.max(lim.edge, vw - w - lim.edge));
    const y = Math.min(Math.max(lim.edge, wantY), Math.max(lim.edge, vh - h - lim.edge));
    return { x: Math.round(x), y: Math.round(y), w, h };
  };

  /**
   * 从 localStorage 读取像素殿偏好设置并做合法性兜底。
   * @returns {object} 规范化的像素殿偏好对象。
   */
  NeigeClient.loadPixelPrefs = function loadPixelPrefs() {
    const def = NeigeClient.DEFAULT_PIXEL_PREFS;
    try {
      if (typeof localStorage === 'undefined') return { ...def };
      const raw = localStorage.getItem('neige:pixelPrefs:v5');
      if (!raw) return { ...def };
      const p = JSON.parse(raw);
      // 聊天窗几何：四项都是有限数字才认；否则当作没有记忆值（首次自动落位）。
      const rawRect = p && typeof p.chatRect === 'object' && p.chatRect ? p.chatRect : null;
      const rectOk = Boolean(rawRect) && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(Number(rawRect[k])));
      return {
        chatOpen: p.chatOpen === true,
        ghostMode: p.ghostMode !== false,
        clickAway: p.clickAway !== false,
        chatRect: rectOk
          ? { x: Math.round(Number(rawRect.x)), y: Math.round(Number(rawRect.y)), w: Math.round(Number(rawRect.w)), h: Math.round(Number(rawRect.h)) }
          : null,
        theme: NeigeClient.PIXEL_THEME_PRESETS.some((x) => x.id === p.theme) ? p.theme : def.theme,
        timeOfDay: [0, 1, 2].includes(Number(p.timeOfDay)) ? Number(p.timeOfDay) : 0,
        frame: p.frame === 'pixel' ? 'pixel' : 'modern',
        secretarySkin: NeigeClient.SECRETARY_SKINS.some((x) => x.id === p.secretarySkin) ? p.secretarySkin : def.secretarySkin,
        customBg: /^#[0-9a-fA-F]{6}$/.test(String(p.customBg || '')) ? String(p.customBg) : '',
        customAccent: /^#[0-9a-fA-F]{6}$/.test(String(p.customAccent || '')) ? String(p.customAccent) : '',
      };
    } catch {
      return { ...def };
    }
  };

  /**
   * 持久化保存像素殿偏好设置。
   * @param {object} prefs 像素殿偏好对象。
   * @returns {void}
   */
  NeigeClient.savePixelPrefs = function savePixelPrefs(prefs) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem('neige:pixelPrefs:v5', JSON.stringify(prefs));
    } catch { /* 忽略无痕模式或存储上限异常 */ }
  };

  /**
   * 按当前人格与用户偏好解析浮窗对话皮肤及自定义颜色变量。
   * @param {object} prefs 像素殿偏好。
   * @param {string} persona 当前人格（emperor | chairman）。
   * @returns {{themeId:string,customVars:object}} 主题 ID 与 CSS 变量表。
   */
  NeigeClient.resolvePixelChatTheme = function resolvePixelChatTheme(prefs, persona) {
    const raw = prefs?.theme || 'auto';
    const themeId = raw === 'auto' ? (persona === 'emperor' ? 'palace-dark' : 'cyber-office') : raw;
    const customVars = {};
    if (prefs?.customBg) {
      customVars['--dsw-alias-bg-base'] = prefs.customBg;
      customVars['--dsw-alias-bg-layer-1'] = `color-mix(in srgb, ${prefs.customBg} 86%, #ffffff 14%)`;
      customVars['--dsw-alias-bg-layer-2'] = `color-mix(in srgb, ${prefs.customBg} 78%, #ffffff 22%)`;
      customVars['--dsw-specific-input-major'] = `color-mix(in srgb, ${prefs.customBg} 82%, #ffffff 18%)`;
    }
    if (prefs?.customAccent) {
      customVars['--dsw-alias-brand-primary'] = prefs.customAccent;
      customVars['--dsw-alias-state-business-primary'] = prefs.customAccent;
      customVars['--ng-accent'] = prefs.customAccent;
    }
    return { themeId, customVars };
  };

  /**
   * 按任务标签、标题、描述及规则名识别 Worker 的像素岗位形象。
   * @param {object} task 任务实体。
   * @param {object|null} run 最新执行记录。
   * @returns {object} WORKER_ROLES 中对应的岗位对象。
   */
  NeigeClient.detectWorkerRole = function detectWorkerRole(task, run) {
    const hay = [
      run?.requestedModel?.ruleName || '',
      Array.isArray(task?.tags) ? task.tags.join(' ') : '',
      task?.title || '',
      task?.desc || '',
    ].join(' ').toLowerCase();
    for (const r of NeigeClient.WORKER_ROLES) {
      if (r.kw.some((k) => hay.includes(k))) return r;
    }
    if (!task?.workspaceId && !task?.cwd && !run?.cwd) return NeigeClient.WORKER_ROLES[5];
    return NeigeClient.WORKER_ROLES[6];
  };

  /**
   * 推导当前大平层所有活跃会话演员（支持高达 24 并发会话 + 每个会话附带真实子代理列表）。
   * @param {object|null} snapshot 最新账本快照。
   * @returns {{actors:Array<object>,laterCount:number,externalCount:number,maxConcurrent:number}} 演员与容量信息。
   */
  NeigeClient.derivePixelActors = function derivePixelActors(snapshot) {
    // 1. 空快照直接返回空集。
    if (!snapshot) return { actors: [], laterCount: 0, externalCount: 0, maxConcurrent: 4 };
    const tasks = snapshot.tasks || [];
    const runs = snapshot.runs || [];
    const latestRunByTask = new Map();
    for (const r of runs) {
      if (r.archived) continue;
      const prev = latestRunByTask.get(r.taskId);
      if (!prev || (r.attempt || 1) > (prev.attempt || 1)) latestRunByTask.set(r.taskId, r);
    }

    // 2. 筛选当前在岗工作或需御前奏报的任务，并按任务级 ID 固定演员身份。
    const stackTaskIds = new Set((snapshot.stackOrder || []).filter((ref) => ref.kind === 'task').map((ref) => ref.id));
    const actors = [];
    for (const t of tasks) {
      if (t.archived || ['done', 'cancelled', 'promoted'].includes(t.status)) continue;
      const run = latestRunByTask.get(t.id) || null;
      const isWorking = t.status === 'running' || (run && ['running', 'paused'].includes(run.status) && !['waiting_decision', 'error', 'interrupted', 'review', 'candidate_acceptance'].includes(t.status));
      const isReporting = ['error', 'interrupted', 'waiting_decision', 'review', 'candidate_acceptance'].includes(t.status)
        || (run && ['error', 'interrupted'].includes(run.status))
        || stackTaskIds.has(t.id);
      if (!isWorking && !isReporting) continue;

      let stageState = 'working';
      if (t.status === 'error' || t.status === 'interrupted' || (run && ['error', 'interrupted'].includes(run.status))) {
        stageState = 'error';
      } else if (t.status === 'waiting_decision') {
        stageState = 'waiting_decision';
      } else if (t.status === 'review' || t.status === 'candidate_acceptance') {
        stageState = 'review';
      }

      const role = NeigeClient.detectWorkerRole(t, run);
      const sprite = NeigeClient.pickWorkerSprite(role, t.id);
      const proj = (snapshot.projects || []).find((p) => p.id === t.projectId);
      const projShort = proj ? (proj.short || proj.name || '') : '';
      const shortTitle = projShort ? `${projShort}·${t.title}` : t.title;
      const modelLabel = run?.observed || run?.bound || run?.requested || '';
      const isEmpPersona = snapshot?.settings?.persona === 'emperor';
      const bubble = stageState === 'error'
        ? (run?.errorDetail ? run.errorDetail.slice(0, 18) : '执行异常！')
        : stageState === 'waiting_decision'
          ? (isEmpPersona ? '启禀请定夺！' : '请老板定夺！')
          : stageState === 'review'
            ? (t.status === 'candidate_acceptance' ? '待补证据' : (isEmpPersona ? '完工请御览' : '完工待验收'))
            : (run?.stepNote ? String(run.stepNote).replace(/^调用工具：/, '🔧 ').slice(0, 18) : '专注推进中…');

      const rawSubs = Array.isArray(run?.subagents) ? run.subagents : [];
      const allSubs = rawSubs.map((s, idx) => {
        const rawName = [s.name, s.code, s.id]
          .map((v) => (typeof v === 'string' ? v.trim() : ''))
          .find((v) => v && !/^sub-?\d*$/i.test(v) && !/^s\d+_\d+$/.test(v));
        const subLabel = typeof s.label === 'string' ? s.label.trim() : '';
        const subPrompt = typeof s.prompt === 'string' ? s.prompt.trim() : '';
        const taskText = (subLabel || subPrompt).replace(/\s+/g, ' ').trim();
        const subMode = ['continuable', 'one-shot', 'unknown', 'external'].includes(s.mode) ? s.mode : 'continuable';
        return {
          id: s.id || `${t.id}-sub-${idx}`,
          code: typeof s.code === 'string' ? s.code : '',
          color: typeof s.color === 'string' ? s.color : '',
          name: rawName || `下属${idx + 1}`,
          label: subLabel,
          prompt: subPrompt,
          taskText,
          reply: typeof s.reply === 'string' ? s.reply : '',
          model: typeof s.model === 'string' ? s.model : '',
          status: s.status || 'running',
          sessionId: s.sessionId || null,
          parentSessionId: s.parentId || run?.sessionId || null,
          mode: subMode,
          steps: Number(s.steps) || 0,
          tokens: s.tokens ?? null,
          spriteIdx: ((role.spriteIdx + idx) % 6) + 1,
        };
      });
      const subs = allSubs.slice(0, 4);

      actors.push({
        key: `task:${t.id}`,
        runId: run?.id || null,
        taskId: t.id,
        sessionId: run?.sessionId || null,
        simulated: Boolean(run?.simulated),
        role,
        spriteSheet: sprite.sheet,
        spriteRow: sprite.row,
        fallbackBaseRow: sprite.fallbackBaseRow,
        projShort,
        title: t.title,
        shortTitle,
        stageState,
        modelLabel: typeof modelLabel === 'string' ? modelLabel : '',
        stepNote: bubble,
        steps: Number(run?.steps) || 0,
        ctxPct: Number(run?.contextPct) || 0,
        subs,
        allSubs,
        subCount: rawSubs.length,
        fallbackChain: Array.isArray(run?.fallbackChain) ? run.fallbackChain : [],
        task: t,
        run,
      });
    }

    // 3. 演员顺序严格按 taskId 固定，避免随步数/状态抖动改变领位顺序。
    actors.sort((a, b) => String(a.taskId).localeCompare(String(b.taskId)));

    return {
      actors: actors.slice(0, 24),
      laterCount: (snapshot.laterOrder || []).length,
      externalCount: tasks.filter((t) => !t.archived && t.status === 'waiting_external').length,
      maxConcurrent: snapshot?.settings?.workerPolicy?.maxConcurrent ?? 4,
    };
  };

  /**
   * 计算当前在岗演员本轮需要的工位总数（纯函数）。
   *
   * 设计取舍（2026-12-08 修「空座位残留」）：
   * 1. 只有 stageState === 'working' 的演员真正坐在工位上，桌数严格等于其人数，中间空号立刻被压缩掉；
   * 2. 去红毯奏报（review / 待拍板 / 异常）的人不再保留原工位号，桌椅随在岗人数同步收缩，避免人走桌留；
   * 3. 代价是奏报结束回到工位时按最小空位重新入座，可能换桌——「空桌」与「换桌」只能二选一，这里选收桌；
   * 4. 没人干活时返回 0，空殿不摆空桌。
   *
   * @param {Array<object>} actors 当前在岗演员列表（需含 taskId 与 stageState）。
   * @returns {number} 本轮布局需要生成的工位总数（0..24）。
   */
  NeigeClient.computeRequiredPods = function computeRequiredPods(actors) {
    // 1. 只筛选真正坐在工位上的演员，奏报中/已离场的人一律不占桌。
    const list = Array.isArray(actors) ? actors : [];
    const working = list.filter((a) => a && a.stageState === 'working');
    // 2. 桌数 = 在岗工作人数；不再用「历史最大工位号 + 1」从 0 连续铺满（那正是空桌的来源）。
    return Math.max(0, Math.min(24, working.length));
  };

  /**
   * 稳定席位分配器（纯函数，跨快照调用）：给每个在岗任务算出「当前该坐哪一区的哪一号位」。
   *
   * 设计要点：
   * 1. homePod 记 taskId → 固定工位号，仅在任务「仍在工位干活」期间有效：去红毯奏报即时释放，桌数随人数收缩；
   * 2. seatMap 记 taskId → 当前所在区（pod 工位 / report 奏报位）与站位，跨快照、跨 run 重建都不丢；
   * 3. 已离场任务从两张表清掉，席位释放给新任务；
   * 4. 奏报结束回到工位时按最小空位重新入座（可能换桌），保证空号被立刻填满、殿里不残留空桌；
   * 5. 同一区内绝不两人同桌（即便极端情况下外部传入较小 podCount，也会优先避开当前在座员工）。
   *
   * @param {Array<object>} actors 当前在岗演员列表（需含 taskId 与 stageState）。
   * @param {number} podCount 当前布局的工位总数。
   * @param {number} reportCount 当前布局的奏报站位总数。
   * @param {Map<string,{kind:string,slot:number}>} prevSeatMap 上一轮的席位表。
   * @param {Map<string,number>} prevHomePod 上一轮的固定工位表。
   * @returns {{assignments:Array<{index:number,taskId:string,kind:'pod'|'report',slot:number}>,seatMap:Map,homePod:Map}}
   */
  NeigeClient.allocateSeats = function allocateSeats(actors, podCount, reportCount, prevSeatMap, prevHomePod) {
    // 1. 拷贝席位表，并清理两类过期记录：已离场任务，以及已去红毯奏报任务占着的工位号（不清就永远收不掉桌子）。
    const seatMap = new Map(prevSeatMap || []);
    const homePod = new Map(prevHomePod || []);
    const live = new Set(actors.map((a) => a.taskId));
    const workingIds = new Set(actors.filter((a) => a.stageState === 'working').map((a) => a.taskId));
    for (const tid of [...seatMap.keys()]) { if (!live.has(tid)) seatMap.delete(tid); }
    for (const tid of [...homePod.keys()]) { if (!live.has(tid) || !workingIds.has(tid)) homePod.delete(tid); }

    const takenPods = new Set();
    const activeOccupiedPods = new Set();
    const takenReport = new Set();

    // 2. 第 1 遍：已有归属的任务先锁住自己的固定工位号与奏报位，防止被新任务抢占。
    actors.forEach((a) => {
      const wantKind = a.stageState === 'working' ? 'pod' : 'report';
      const rec = seatMap.get(a.taskId);
      if (rec && rec.kind === wantKind) {
        if (wantKind === 'pod' && rec.slot < podCount) {
          takenPods.add(rec.slot);
          activeOccupiedPods.add(rec.slot);
        } else if (wantKind === 'report' && rec.slot < reportCount) {
          takenReport.add(rec.slot);
        }
      }
      // 只有仍在工位干活的演员才锁住固定工位号；去奏报的已在第 1 步释放，回来时按最小空位重新入座。
      const home = homePod.get(a.taskId);
      if (wantKind === 'pod' && home !== undefined && home < podCount) {
        takenPods.add(home);
        activeOccupiedPods.add(home);
      }
    });

    const claimFree = (taken, total, fallbackAvoid = null) => {
      for (let i = 0; i < total; i++) { if (!taken.has(i)) return i; }
      // 极端兜底：正常不会走到这里（桌数恒等于在岗人数，必有空位）；仅在外部传入重复占位的席位表时，优先避开有人在座的桌子，绝不叠罗汉。
      if (fallbackAvoid) {
        for (let i = 0; i < total; i++) { if (!fallbackAvoid.has(i)) return i; }
      }
      return Math.max(0, total - 1);
    };

    // 3. 第 2 遍：逐个输出最终席位指派并写回两张表。
    const assignments = [];
    actors.forEach((a, index) => {
      const wantKind = a.stageState === 'working' ? 'pod' : 'report';
      let slot;
      if (wantKind === 'pod') {
        let home = homePod.get(a.taskId);
        if (home === undefined || home >= podCount) {
          home = claimFree(takenPods, podCount, activeOccupiedPods);
          homePod.set(a.taskId, home);
        }
        slot = home;
        takenPods.add(slot);
        activeOccupiedPods.add(slot);
      } else {
        const rec = seatMap.get(a.taskId);
        slot = (rec && rec.kind === 'report' && rec.slot < reportCount)
          ? rec.slot
          : claimFree(takenReport, reportCount);
        takenReport.add(slot);
      }
      seatMap.set(a.taskId, { kind: wantKind, slot });
      assignments.push({ index, taskId: a.taskId, kind: wantKind, slot });
    });

    return { assignments, seatMap, homePod };
  };

  /**
   * 构建「用户坐镇南侧、工位向北（向上）动态扩张」的御览大平层布局：
   * 1. 南侧底沿固定 SOUTH_Y = 2000，你的龙案/大班桌、首辅/秘书、御猫、汇报红毯永不下移；
   * 2. 工位阵列严格自下而上（向北）扩张，且根据自由区宽度自适应列数（窄屏 3 列、宽屏 4 列），
   *    避免 1366 窄屏硬塞 4 列导致缩成 50% 小蚂蚁与上半屏大块空地板；
   * 3. 加大红毯与御案间距，确保奏报员铭牌稳稳落在红毯内、绝不压住老板桌与台灯。
   *
   * @param {number} requiredPods 本轮需要摆放的工位总数（由 computeRequiredPods 算出）。
   * @param {number} maxConcurrent 并发工位上限配置（仅作容量参考）。
   * @param {number} freeW 画布未被对话浮窗遮挡的可用宽度（CSS 像素）。
   * @param {number} freeH 画布未被对话浮窗遮挡的可用高度（CSS 像素）。
   * @returns {object} 大平层坐标、家具、工位 Pod、御前汇报位与大门坐标。
   */
  NeigeClient.buildAudienceFloorplan = function buildAudienceFloorplan(requiredPods, maxConcurrent, freeW, freeH) {
    const SOUTH_Y = 2000;
    const podW = 244;
    const podH = 228;         // 每排预留「头顶气泡通道 + 左右卫星子工位空间」
    const wallH = 196;        // 上沿留出 36px 梁枋供顶部胶囊条浮放，下方 150px 放全景窗与功能家具
    const workTopPad = 112;   // 最北一排头顶气泡不得压住北墙家具（大门/书架/茶案）
    const laneH = 64;         // 工位区与御前红毯之间的巡游走廊（给第 1 排铭牌与奏报气泡留足垂直间距）
    const rugH = 112;

    // 1. 按自由区宽度自适应基础列数：窄屏（<760px）切 3 列提大人物缩放，标准/2K 屏保持 4 列；超员时再扩列。
    const availW = Math.max(360, Number(freeW) || 960);
    const availH = Math.max(240, Number(freeH) || 820);
    const desks = Math.max(0, Math.min(24, Number(requiredPods) || 0));
    const isNarrow = availW < 760;
    let colsPerRow = isNarrow ? 3 : 4;
    if (desks > 20) colsPerRow = 6;
    else if (desks > 16) colsPerRow = 5;
    else if (isNarrow && desks > 12) colsPerRow = 4;

    const marginX = isNarrow && colsPerRow === 3 ? 44 : 76;
    const minWorldW = isNarrow && colsPerRow === 3 ? 820 : 1080;
    const worldW = Math.max(minWorldW, marginX * 2 + colsPerRow * podW);
    const podRows = desks > 0 ? Math.ceil(desks / colsPerRow) : 0;
    const centerX = worldW / 2;

    // 2. 南侧前景（固定锚点）：红毯与龙案之间留足 112px 间距，彻底杜绝奏报员铭牌压住老板桌。
    const audienceDeskY = SOUTH_Y - 40;
    const rugY = audienceDeskY - 112 - rugH;
    const rugW = Math.min(700, worldW - 120);
    const rugRect = { x: centerX - rugW / 2, y: rugY, w: rugW, h: rugH };
    const laneY = rugY - 22;
    const workSouthY = rugY - laneH - 12;

    // 3. 计算最小大殿北界，再按自由区纵横比平滑抬升北墙，保证顶贴北墙、底贴御案、零死黑天花板。
    const workSpanH = podRows > 0 ? podRows * podH : 116;
    const workNorthY = workSouthY - workSpanH;
    const minWallBottomY = workNorthY - workTopPad;
    const minWallTopY = minWallBottomY - wallH;
    const minHallH = SOUTH_Y - minWallTopY;

    const fitZ = Math.max(0.38, Math.min(1.65, Math.min(availW / worldW, availH / minHallH)));
    const visWorldH = availH / fitZ;
    // 默认态下让北墙完整吸收剩余纵高，始终「顶贴北墙、底贴御案、铺满全窗口」。
    const extraCourtyard = Math.max(0, visWorldH - minHallH);

    const wallTopY = minWallTopY - extraCourtyard;
    const wallBottomY = wallTopY + wallH;
    const worldH = SOUTH_Y - wallTopY;

    // 4. 北墙远景家具：随窄屏/宽屏宽度自适应水平间距，确保 820px 窄殿也不互相挤压。
    const compactWall = worldW < 980;
    const doorX = compactWall ? 74 : 96;
    const archiveX = compactWall ? 176 : 214;
    const coffeeX = compactWall ? 278 : 332;
    const relayX = worldW - (compactWall ? 132 : 150);
    const plantRX = worldW - (compactWall ? 44 : 52);
    const props = [
      { id: 'door', spriteIdx: 7, x: doorX, y: wallBottomY + 14, wallOffsetY: 14, onNorthWall: true, size: compactWall ? 114 : 124, modTip: '办公室大门 · 派新活入场 / 结案告退', empTip: '御书房宫门 · 领旨入殿 / 复命告退' },
      { id: 'archive', spriteIdx: 4, x: archiveX, y: wallBottomY + 30, wallOffsetY: 30, onNorthWall: true, size: compactWall ? 130 : 142, modTip: '实木书架档案库 · 点击清案归档', empTip: '御书房卷轴架 · 点击清案归档' },
      { id: 'coffee', spriteIdx: 5, x: coffeeX, y: wallBottomY + 34, wallOffsetY: 34, onNorthWall: true, size: compactWall ? 116 : 126, modTip: '意式咖啡吧 · 点击给全员续杯提神', empTip: '御前煮茶案 · 点击赐茶提神' },
      { id: 'relay', spriteIdx: 3, x: relayX, y: wallBottomY + 30, wallOffsetY: 30, onNorthWall: true, size: compactWall ? 130 : 142, modTip: '模型中转机柜 · 点击管理多中转顺位', empTip: '八百里驿站牌架 · 点击管理顺位' },
      { id: 'plantR', spriteIdx: 6, x: plantRX, y: wallBottomY + 34, wallOffsetY: 34, onNorthWall: true, size: compactWall ? 92 : 100, modTip: '龟背竹盆栽', empTip: '青花松树盆景' },
    ];
    const winLeft = coffeeX + (compactWall ? 66 : 80);
    const winRight = relayX - (compactWall ? 74 : 90);
    const winW = Math.max(160, Math.min(440, winRight - winLeft));
    const winX = (winLeft + winRight) / 2 - winW / 2;

    // 5. 工位阵列严格自南向北（由下往上）动态扩张：r = 0 紧贴红毯上方，r = 1/2 向上扩建。
    const pods = [];
    const rowBands = [];
    for (let r = 0; r < podRows; r++) {
      const inRow = r === podRows - 1 ? Math.min(colsPerRow, desks - r * colsPerRow) : colsPerRow;
      if (inRow <= 0) break;
      const rowW = inRow * podW;
      const rowStartX = (worldW - rowW) / 2 + podW / 2;
      const baseY = workSouthY - (r + 1) * podH + 74;
      rowBands.push({
        x: (worldW - rowW) / 2 + 12,
        y: baseY - 30,
        w: rowW - 24,
        h: 152,
      });
      for (let cIdx = 0; cIdx < inRow; cIdx++) {
        const idx = r * colsPerRow + cIdx;
        const px = rowStartX + cIdx * podW;
        const deskY = baseY + 66;
        props.push({ id: `chair-${idx}`, spriteIdx: 2, x: px, y: deskY - 50, size: 76, podIdx: idx });
        props.push({ id: `desk-${idx}`, spriteIdx: 1, x: px, y: deskY + 14, size: 132, podIdx: idx });
        pods.push({
          idx,
          x: px,
          seatY: deskY - 34,
          deskY,
          aisleY: deskY + 46,
          subSpots: [
            { x: px - 84, y: deskY - 18, deskY: deskY + 2, faceLeft: false },
            { x: px + 84, y: deskY - 18, deskY: deskY + 2, faceLeft: true },
            { x: px - 84, y: deskY - 68, deskY: deskY - 48, faceLeft: false },
            { x: px + 84, y: deskY - 68, deskY: deskY - 48, faceLeft: true },
          ],
        });
      }
    }

    // 6. 南侧前景家具（固定在 SOUTH_Y 基准上）。
    const plantSpread = Math.min(330, rugW / 2 + 16);
    props.push(
      { id: 'plantBL', spriteIdx: 6, x: centerX - plantSpread, y: audienceDeskY - 22, size: 96, modTip: '龟背竹盆栽', empTip: '青花松树盆景' },
      { id: 'plantBR', spriteIdx: 6, x: centerX + plantSpread, y: audienceDeskY - 22, size: 96, modTip: '龟背竹盆栽', empTip: '青花松树盆景' },
      { id: 'bossDesk', spriteIdx: 0, x: centerX, y: audienceDeskY, size: 158, modTip: '你的总控大班桌 · 下方即你的视角', empTip: '陛下御前龙案 · 屏幕外即圣座视角' },
    );

    // 7. 奏对站位：红毯中偏上对称排开，保证脚下名牌落在红毯下沿内、不压住龙案/大班桌。
    const reportY = rugY + 50;
    const half = Math.max(1, Math.floor((rugW - 80) / 112));
    const reportOffsets = [0];
    for (let i = 1; i <= half; i++) { reportOffsets.push(-112 * i, 112 * i); }
    const reportSpots = [];
    for (let i = 0; i < 16; i++) {
      const base = reportOffsets[i % reportOffsets.length];
      const backRow = i >= reportOffsets.length;
      reportSpots.push({ x: centerX + (backRow ? base * 0.5 : base), y: backRow ? rugY + 14 : reportY });
    }

    return {
      worldW,
      worldH,
      wallH,
      wallTopY,
      wallBottomY,
      southY: SOUTH_Y,
      centerX,
      colsPerRow,
      podRows,
      rowBands,
      props,
      pods,
      reportSpots,
      rugRect,
      laneY,
      winX,
      winW,
      coffeeX,
      relayX,
      secHome: { x: centerX + 152, y: audienceDeskY - 16 },
      catHome: { x: centerX - 152, y: audienceDeskY - 14 },
      doorPos: { x: doorX, y: wallBottomY + 46 },
      audienceDeskY,
    };
  };

  /**
   * 将子代理英文运行态转换为简洁中文展示文案。
   * @param {string|null|undefined} status 原始子代理状态字符串（如 running/done/completed/inactive/error/paused）。
   * @returns {string} 面向用户的中文状态文案。
   */
  NeigeClient.formatSubagentStatus = function formatSubagentStatus(status) {
    // 1. 归一化状态字符串并按常见生命周期态映射中文。
    const s = String(status || '').toLowerCase();
    if (s === 'running') return '运行中';
    if (s === 'done' || s === 'completed' || s === 'inactive') return '已完成';
    if (s === 'error' || s === 'failed') return '异常';
    if (s === 'paused') return '已暂停';
    return status ? String(status) : '运行中';
  };

  /**
   * 构造 DSH `sessions.retain` / `uiWorkspace.openSession` 可直接消费的子代理会话目标（SubagentAddress）。
   * @param {object|null|undefined} sub 子代理节点对象（含 sessionId、parentSessionId/parentId、mode）。
   * @param {object|null|undefined} parentRun 所属父 Worker Run（提供 simulated 标记与兜底 parentSessionId）。
   * @returns {{parentSessionId:string,childSessionId:string,mode:'one-shot'|'continuable'|'unknown'}|string|null} 可打开的目标对象或会话 ID；模拟/外部/缺失 ID 时返回 null。
   */
  NeigeClient.buildSubagentSessionTarget = function buildSubagentSessionTarget(sub, parentRun) {
    // 1. 拦截模拟任务、外部无本地会话子代理与缺少 sessionId 的条目。
    if (!sub || !sub.sessionId || sub.simulated || parentRun?.simulated || sub.mode === 'external') return null;
    // 2. 优先组装完整 SubagentAddress，确保冷子代理与只读 one-shot 子代理均可按父目录路由恢复。
    const parentSessionId = sub.parentSessionId || sub.parentId || parentRun?.sessionId || null;
    const mode = (sub.mode === 'one-shot' || sub.mode === 'continuable' || sub.mode === 'unknown')
      ? sub.mode
      : 'continuable';
    if (!parentSessionId) return sub.sessionId;
    return {
      parentSessionId,
      childSessionId: sub.sessionId,
      mode,
    };
  };
})();
