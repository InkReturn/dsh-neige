/**
 * 像素殿布局与席位稳定性回归测试（纳入 npm test 长期守护）：
 * 1. 验证动态工位数（computeRequiredPods）+ allocateSeats 在有人去红毯奏报时立刻收桌、空号压缩、绝不残留空座位；
 * 2. 验证桌数恒等于在岗人数、工位号连续铺满 0..n-1、无空桌无叠桌、在岗成员不变时零换桌、奏报回来按最小空位入座；
 * 3. 验证窄屏（<760px）自动切 3 列提大缩放、宽屏 4 列严格向上扩张且红毯与御案间留足铭牌防压桌空间。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadPixelLayout() {
  const src = fs.readFileSync(path.join(ROOT, 'src/client/pixel-layout.js'), 'utf8');
  const ctx = { NeigeClient: {} };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.NeigeClient;
}

test('空座位收桌：去红毯奏报即释放工位，桌数随在岗人数收缩、空号立刻压缩，回来按最小空位入座', () => {
  const { computeRequiredPods, allocateSeats } = loadPixelLayout();
  const mk = (states) => states.map(([taskId, stageState]) => ({ taskId, stageState }));

  let seatMap = new Map();
  let homePod = new Map();
  const step = (states) => {
    const actors = mk(states);
    const pods = computeRequiredPods(actors);
    const r = allocateSeats(actors, pods, 16, seatMap, homePod);
    seatMap = r.seatMap;
    homePod = r.homePod;
    const byTask = {};
    const occupied = [];
    for (const as of r.assignments) {
      byTask[as.taskId] = `${as.kind}#${as.slot}`;
      if (as.kind === 'pod') occupied.push(as.slot);
    }
    // 通用不变式：桌数严格等于在岗工作人数，且工位号恰好铺满 0..pods-1（既无空桌也无叠桌）
    const workingCount = states.filter(([, st]) => st === 'working').length;
    assert.equal(pods, workingCount, `桌数必须等于在岗工作人数：${pods} !== ${workingCount}`);
    assert.deepEqual(
      [...occupied].sort((a, b) => a - b),
      Array.from({ length: pods }, (_, i) => i),
      `工位号必须连续铺满 0..${pods - 1}，不得残留没人坐的空桌`,
    );
    return { pods, byTask };
  };

  // 1. 4 人全在岗 -> 4 张桌 0..3，互不重合
  const s1 = step([['t0', 'working'], ['t1', 'working'], ['t2', 'working'], ['t3', 'working']]);
  assert.equal(s1.pods, 4);
  assert.equal(new Set(Object.values(s1.byTask)).size, 4);

  // 2. t0 去红毯奏报 -> 立刻收掉一张桌（不再保留 t0 的工位号），在座 3 人各占一桌且无空桌
  const s2 = step([['t0', 'waiting_decision'], ['t1', 'working'], ['t2', 'working'], ['t3', 'working']]);
  assert.equal(s2.pods, 3, 't0 去奏报后必须收掉一张桌，绝不能把人走桌留的空座位留在殿里');
  assert.match(s2.byTask.t0, /^report#/);
  assert.equal(new Set([s2.byTask.t1, s2.byTask.t2, s2.byTask.t3]).size, 3, '在座 3 人必须各占一桌，严禁叠罗汉');

  // 3. t0 回到工位 -> 恢复 4 张桌，坐进当时的最小空位（可能不是原桌，这是「人走即收桌」的必然代价）
  const s3 = step([['t0', 'working'], ['t1', 'working'], ['t2', 'working'], ['t3', 'working']]);
  assert.equal(s3.pods, 4);
  assert.equal(new Set(Object.values(s3.byTask)).size, 4);

  // 4. 有人在岗结案离场 -> 桌数同步收缩，绝不留空桌
  const s4 = step([['t0', 'working'], ['t1', 'working'], ['t2', 'working']]);
  assert.equal(s4.pods, 3);
  assert.equal(new Set(Object.values(s4.byTask)).size, 3);

  // 5. 中段再离场 -> 只剩 2 张桌；新人入场补进空位，桌号绝不撑过在岗人数
  const s5 = step([['t0', 'working'], ['t2', 'working']]);
  assert.equal(s5.pods, 2);
  const s6 = step([['t0', 'working'], ['t2', 'working'], ['t4', 'working']]);
  assert.equal(s6.pods, 3);
  assert.equal(new Set(Object.values(s6.byTask)).size, 3);
  assert.ok(!Object.values(s6.byTask).includes('pod#3'), '新人不许把桌号撑到在岗人数之外，否则又会出现空桌');
});

test('动态工位数 20 轮高频状态抖动：零空桌、零叠桌，在岗成员不变时零换桌', () => {
  const { computeRequiredPods, allocateSeats } = loadPixelLayout();
  const mk = (states) => states.map(([taskId, stageState]) => ({ taskId, stageState }));

  let seatMap = new Map();
  let homePod = new Map();
  const run = (states) => {
    const actors = mk(states);
    const pods = computeRequiredPods(actors);
    const r = allocateSeats(actors, pods, 16, seatMap, homePod);
    seatMap = r.seatMap;
    homePod = r.homePod;
    const byTask = {};
    const occupied = [];
    for (const as of r.assignments) {
      byTask[as.taskId] = `${as.kind}#${as.slot}`;
      if (as.kind === 'pod') occupied.push(as.slot);
    }
    return { byTask, occupied, pods };
  };
  const statesOf = (i) => ([
    ['t0', i % 3 === 0 ? 'waiting_decision' : 'working'],
    ['t1', i % 5 === 0 ? 'error' : 'working'],
    ['t2', i % 2 === 0 ? 'review' : 'working'],
    ['t3', 'working'],
    ['t4', i % 4 === 0 ? 'waiting_decision' : 'working'],
  ]);

  let prev = null;
  for (let i = 0; i < 20; i += 1) {
    const states = statesOf(i);
    const cur = run(states);
    const workingIds = states.filter(([, st]) => st === 'working').map(([tid]) => tid).sort();
    assert.equal(cur.pods, workingIds.length, `第 ${i} 轮桌数必须等于在岗人数`);
    assert.deepEqual(
      [...cur.occupied].sort((a, b) => a - b),
      Array.from({ length: cur.pods }, (_, k) => k),
      `第 ${i} 轮出现空桌或叠桌：${JSON.stringify(cur.byTask)}`,
    );
    if (prev && prev.workingIds.join(',') === workingIds.join(',')) {
      for (const tid of workingIds) {
        assert.equal(cur.byTask[tid], prev.byTask[tid], `第 ${i} 轮在岗成员未变，${tid} 不应换桌：${cur.byTask[tid]} !== ${prev.byTask[tid]}`);
      }
    }
    prev = { byTask: cur.byTask, workingIds };
  }
});

test('空殿不虚摆空桌 + 窄屏自动 3 列 + 宽屏 4 列严格自下而上扩张 + 红毯距御案留足防压桌间隙', () => {
  const { computeRequiredPods, buildAudienceFloorplan } = loadPixelLayout();

  // 1. 仅奏报且无历史工位时，空殿不虚摆空桌
  assert.equal(computeRequiredPods([{ taskId: 't0', stageState: 'waiting_decision' }]), 0);

  // 2. 窄屏（freeW = 576）自动切 3 列且世界宽收敛到 820（相对 1128 显著放大画面）
  const narrow = buildAudienceFloorplan(4, 8, 576, 714);
  assert.equal(narrow.colsPerRow, 3);
  assert.equal(narrow.worldW, 820);
  assert.equal(narrow.podRows, 2);

  // 3. 宽屏（freeW = 1098）保持 4 列，4→5→9→12 人增排时第 1 排 Y 与御案 Y 纹丝不动，北墙向上抬升
  const w4 = buildAudienceFloorplan(4, 8, 1098, 960);
  const w5 = buildAudienceFloorplan(5, 8, 1098, 960);
  const w9 = buildAudienceFloorplan(9, 12, 1098, 960);
  const w12 = buildAudienceFloorplan(12, 12, 1098, 960);
  assert.equal(w4.colsPerRow, 4);
  assert.equal(w4.audienceDeskY, 1960);
  assert.equal(w12.audienceDeskY, 1960);
  assert.equal(w4.pods[0].deskY, w5.pods[0].deskY);
  assert.equal(w4.pods[0].deskY, w9.pods[0].deskY);
  assert.equal(w4.pods[0].deskY, w12.pods[0].deskY);
  assert.ok(w5.pods[4].deskY < w5.pods[0].deskY, '第 2 排必须在第 1 排上方');
  assert.ok(w9.pods[8].deskY < w9.pods[4].deskY, '第 3 排必须在第 2 排上方');
  assert.ok(w12.wallTopY < w5.wallTopY, '3 排北墙应高于 2 排北墙');

  // 4. 红毯前排奏报员脚底与老板桌顶沿之间留足 >= 60 世界像素间隙，避免名牌压桌
  const bossDeskTopApprox = w4.audienceDeskY - 110;
  assert.ok(bossDeskTopApprox - w4.reportSpots[0].y >= 60, `红毯奏报位与龙案间隙不足：${bossDeskTopApprox - w4.reportSpots[0].y}`);
});

test('工种多形象变体分配：同一工种不同任务稳定分配且覆盖 base/extra 扩展表避免全员撞脸', () => {
  const { WORKER_ROLES, pickWorkerSprite } = loadPixelLayout();
  const feRole = WORKER_ROLES.find((r) => r.key === 'frontend');
  assert.ok(feRole && Array.isArray(feRole.variants) && feRole.variants.length >= 2);
  // 同一 taskId 跨次调用必须 100% 稳定（绝不闪变形象），且附带合法 base 表兜底行号
  const first = pickWorkerSprite(feRole, 'task-2324');
  const second = pickWorkerSprite(feRole, 'task-2324');
  assert.deepEqual(first, second);
  assert.ok(first.fallbackBaseRow >= 1 && first.fallbackBaseRow <= 6, '兜底行号必须在 Worker 行 1..6 范围内，绝不能落到行 0（秘书）');
  // 多个不同 taskId 应自然分布到多个变体（同时命中 base 与 extra）
  const seen = new Set();
  for (let i = 0; i < 20; i += 1) {
    const sp = pickWorkerSprite(feRole, `task-fe-${i}`);
    seen.add(`${sp.sheet}:${sp.row}`);
  }
  assert.ok(seen.size >= 2, `前端工种应覆盖 >=2 套形象变体，实际：${[...seen].join(', ')}`);
});

test('秘书可切换形象目录（含默认/黑丝秘书/大肥鱼）与持久化偏好兜底', () => {
  const { SECRETARY_SKINS, resolveSecretarySkin, DEFAULT_PIXEL_PREFS } = loadPixelLayout();
  assert.equal(DEFAULT_PIXEL_PREFS.secretarySkin, 'default');
  assert.ok(SECRETARY_SKINS.some((s) => s.id === 'ol-heisi'));
  assert.ok(SECRETARY_SKINS.some((s) => s.id === 'whale'));
  assert.equal(resolveSecretarySkin('default', 'chairman').file, 'modern-secretary-full.png');
  assert.equal(resolveSecretarySkin('default', 'emperor').file, 'emperor-secretary-full.png');
  assert.equal(resolveSecretarySkin('ol-heisi', 'chairman').file, 'secretary-ol-heisi-full.png');
  assert.equal(resolveSecretarySkin('whale', 'emperor').file, 'secretary-whale-full.png');
  assert.equal(resolveSecretarySkin('nonexistent', 'chairman').id, 'default');
});

test('秘书思考优先级状态机：思考立刻打断喝咖啡/巡场并禁止偷喝咖啡，但绝不打断安排工位(escort/brief)与接洽汇报(meet_report/present)', () => {
  const layoutSrc = fs.readFileSync(path.join(ROOT, 'src/client/pixel-layout.js'), 'utf8');
  const rendererSrc = fs.readFileSync(path.join(ROOT, 'src/client/pixel-renderer.js'), 'utf8');
  const ctx = { NeigeClient: {} };
  vm.createContext(ctx);
  vm.runInContext(layoutSrc, ctx);
  vm.runInContext(rendererSrc, ctx);

  // 构造最小离屏 Canvas 桩对象以驱动真实 renderPixelWorldFrame 状态机
  const noop = () => {};
  const fakeGrad = { addColorStop: noop };
  const fakeCtx = {
    save: noop, restore: noop, scale: noop, translate: noop, clearRect: noop,
    fillRect: noop, strokeRect: noop, beginPath: noop, closePath: noop, moveTo: noop,
    lineTo: noop, quadraticCurveTo: noop, arc: noop, ellipse: noop, fill: noop,
    stroke: noop, clip: noop, rect: noop, drawImage: noop, fillText: noop, strokeText: noop,
    setLineDash: noop, createLinearGradient: () => fakeGrad, createRadialGradient: () => fakeGrad,
    createPattern: () => ({}),
  };
  const canvas = { getContext: () => fakeCtx };
  const floor = ctx.NeigeClient.buildAudienceFloorplan(2, 4, 1000, 800);
  const mkState = () => ({
    elapsed: 1, frameNo: 0, cam: { x: floor.centerX, y: floor.audienceDeskY - 200, zoom: 1 },
    sec: { x: floor.secHome.x, y: floor.secHome.y, waypoints: [], walkDist: 0, faceLeft: false, sx: 0, sy: 0, init: true, mode: 'idle', modeTimer: 0, idleTimer: 0.01, hop: 0, hopCooldown: 0, chatter: '', targetKey: null },
    cat: { x: floor.catHome.x, y: floor.catHome.y, vx: 0, vy: 0, tx: floor.catHome.x, ty: floor.catHome.y, walkDist: 0, state: 'idle', stateTimer: 5, sleeping: false, hop: 0, faceLeft: false, sx: 0, sy: 0, init: true },
    entities: new Map(), beams: [], particles: [], ambientTimer: 0, hoveredPropId: null,
    propRects: [], subRects: new Map(), podAnims: new Map(), subAnims: new Map(),
  });
  const stepFrame = (st, opts = {}) => {
    st.elapsed += opts.dt ?? 0.05;
    ctx.NeigeClient.renderPixelWorldFrame({
      canvas, hud: null, st, dt: opts.dt ?? 0.05, vw: 1000, vh: 800, dpr: 1, shakeX: 0, shakeY: 0,
      latest: {
        derived: { actors: [] }, floor, persona: 'chairman', selectedKey: null,
        prefs: { timeOfDay: 0 }, attention: opts.attention || null,
        secretaryBusy: Boolean(opts.secretaryBusy),
        charSheet: null, extraCharSheet: null, secFullSheet: null, catFullSheet: null, propSheet: null, tileSheet: null,
      },
    });
  };

  // 1. 正在喝咖啡/赴茶水间路上时收到用户指令（secretaryBusy=true）-> 必须立刻打断 coffee 进入 thinking 并返回工位
  const st1 = mkState();
  st1.sec.mode = 'coffee';
  st1.sec.modeTimer = 3.0;
  st1.sec.x = 320;
  st1.sec.y = 220;
  st1.sec.waypoints = [[320, 200]];
  stepFrame(st1, { secretaryBusy: true });
  assert.equal(st1.sec.mode, 'thinking', '思考状态必须立刻打断正在进行的喝咖啡休闲');
  assert.equal(
    JSON.stringify(st1.sec.waypoints),
    JSON.stringify([[floor.secHome.x, floor.secHome.y]]),
    '打断喝咖啡后应立刻动身返回主工位',
  );

  // 2. 持续思考期间即使 idleTimer 到期，也绝不能切去喝咖啡或巡场
  const st2 = mkState();
  st2.sec.idleTimer = -10;
  for (let i = 0; i < 40; i += 1) stepFrame(st2, { secretaryBusy: true, dt: 0.5 });
  assert.equal(st2.sec.mode, 'thinking', '思考期间必须保持 thinking，绝不能去喝咖啡');
  assert.match(st2.sec.chatter, /正在思考统筹/);

  // 3. 正在安排工位（escort）或交代要点（brief）或接洽汇报（meet_report）时，即使 secretaryBusy=true 也绝不打断
  for (const workMode of ['escort', 'brief', 'meet_report', 'present']) {
    const st3 = mkState();
    st3.sec.mode = workMode;
    st3.sec.modeTimer = 3.0;
    st3.sec.waypoints = [[floor.centerX, floor.laneY]];
    stepFrame(st3, { secretaryBusy: true });
    assert.equal(st3.sec.mode, workMode, `思考优先级必须低于 ${workMode}，不得打断安排工位/接洽汇报`);
  }

  // 4. 安排工位（brief）结束后，若仍在思考（secretaryBusy=true），应自然衔接回 thinking 而非 idle/coffee
  const st4 = mkState();
  st4.sec.mode = 'brief';
  st4.sec.modeTimer = 0.02;
  stepFrame(st4, { secretaryBusy: true, dt: 0.05 });
  assert.equal(st4.sec.mode, 'thinking', 'brief 完成后若仍在思考，应直接回切 thinking');

  // 5. 思考结束（secretaryBusy=false）后自然恢复 idle 且清空思考气泡
  stepFrame(st2, { secretaryBusy: false });
  assert.equal(st2.sec.mode, 'idle');
  assert.equal(st2.sec.chatter, '');
});

test('子代理任务透传、中文状态映射与 SubagentAddress 会话目标构造', () => {
  const { derivePixelActors, formatSubagentStatus, buildSubagentSessionTarget } = loadPixelLayout();
  const snapshot = {
    projects: [{ id: 'p1', name: '测试项目', short: '测' }],
    tasks: [
      {
        id: 't1', projectId: 'p1', title: '主任务', status: 'running', archived: false,
        activeRunId: 'r1', createdAt: 1, updatedAt: 1,
      },
    ],
    runs: [
      {
        id: 'r1', taskId: 't1', sessionId: 'sess-worker-1', status: 'running', archived: false, simulated: false,
        subagents: [
          {
            id: 'sa-1', code: 'A1', name: 'schema-checker', label: '核对 18 个模板字段',
            prompt: '对照规范检查字段', status: 'running', sessionId: 'sess-sub-1', parentId: 'sess-worker-1', mode: 'continuable',
          },
          {
            id: 'sa-2', name: 'ext-runner', label: '外部构建', status: 'completed', sessionId: 'sess-sub-2', mode: 'external',
          },
        ],
      },
    ],
  };

  const { actors } = derivePixelActors(snapshot);
  assert.equal(actors.length, 1);
  assert.equal(actors[0].subs.length, 2);
  assert.equal(actors[0].subs[0].taskText, '核对 18 个模板字段');
  assert.equal(actors[0].subs[0].sessionId, 'sess-sub-1');
  assert.equal(actors[0].subs[0].parentSessionId, 'sess-worker-1');

  assert.deepEqual({ ...buildSubagentSessionTarget(actors[0].subs[0], actors[0].run) }, {
    parentSessionId: 'sess-worker-1',
    childSessionId: 'sess-sub-1',
    mode: 'continuable',
  });
  assert.equal(buildSubagentSessionTarget(actors[0].subs[1], actors[0].run), null, 'external 子代理无本地会话');
  assert.equal(buildSubagentSessionTarget(actors[0].subs[0], { ...actors[0].run, simulated: true }), null, 'simulated 任务不构造真实会话目标');

  assert.equal(formatSubagentStatus('running'), '运行中');
  assert.equal(formatSubagentStatus('completed'), '已完成');
  assert.equal(formatSubagentStatus('inactive'), '已完成');
  assert.equal(formatSubagentStatus('error'), '异常');
  assert.equal(formatSubagentStatus('paused'), '已暂停');
});

test('聊天窗自由几何：未测量回退、默认右下落位、最小尺寸钳制与越界回弹', () => {
  const { normalizeChatRect, CHAT_RECT_LIMITS, DEFAULT_PIXEL_PREFS } = loadPixelLayout();

  // 1. 默认收起为悬浮 icon，且没有几何记忆值
  assert.equal(DEFAULT_PIXEL_PREFS.chatOpen, false);
  assert.equal(DEFAULT_PIXEL_PREFS.chatRect, null);

  // 2. 舞台尚未测量（尺寸为 0）时返回 null，交给 CSS 兜底，避免按 0 尺寸算出不可见窗口
  assert.equal(normalizeChatRect({ x: 10, y: 10, w: 400, h: 300 }, { w: 0, h: 0 }), null);

  // 3. 无记忆值时贴右下默认落位，且完整落在 1280x800 舞台内
  const view = { w: 1280, h: 800 };
  const fresh = normalizeChatRect(null, view);
  assert.equal(fresh.w, 460);
  assert.ok(fresh.x + fresh.w <= view.w, '默认窗口不得溢出舞台右侧');
  assert.ok(fresh.y >= CHAT_RECT_LIMITS.edge && fresh.y + fresh.h <= view.h, '默认窗口不得溢出舞台上下沿');

  // 4. 记忆值小于最小尺寸时抬到下限，越界时回弹到可视区内
  const tiny = normalizeChatRect({ x: 900, y: 700, w: 120, h: 90 }, view);
  assert.equal(tiny.w, CHAT_RECT_LIMITS.minW);
  assert.equal(tiny.h, CHAT_RECT_LIMITS.minH);
  assert.ok(tiny.x + tiny.w <= view.w && tiny.y + tiny.h <= view.h, '缩放后的窗口必须钳在舞台内');

  // 5. 合法记忆值原样还原（换会话/热重载后窗口仍停在用户拖拽到的位置与尺寸）
  assert.deepEqual(
    { ...normalizeChatRect({ x: 120, y: 96, w: 520, h: 420 }, view) },
    { x: 120, y: 96, w: 520, h: 420 },
  );
});
