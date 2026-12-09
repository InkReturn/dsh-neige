/**
 * 像素殿 / 像素厅渲染与物理推进引擎：
 * - 精灵表/家具图集/材质瓦片异步加载与离屏切块缓存
 * - 视口裁剪背景与北墙单遍绘制（消灭 2400px 视口外重复平铺与重画浪费）
 * - Y-Sort 深度排序 + 三段式工位建造动画 + 左右翼卫星子工位扩展动画
 * - DOM HUD 读写分离同步（消除强制回流抖动）+ 离场子代理节点彻底回收（消灭僵尸 DOM 泄露）
 */
(() => {
  // ======================== 精灵图集加载器 ========================
  NeigeClient.spriteSheetLoader = (() => {
    const cache = new Map();
    return {
      get(url) {
        if (cache.has(url)) return cache.get(url);
        const entry = { ready: false, error: false, img: null, retries: 0, tileSet: null };
        cache.set(url, entry);
        if (typeof Image !== 'undefined') {
          const load = (u) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => {
              if (img.naturalWidth > 0) {
                entry.img = img;
                entry.ready = true;
                entry.error = false;
              }
            };
            img.onerror = () => {
              if (entry.retries < 2) {
                entry.retries += 1;
                const sep = url.includes('?') ? '&' : '?';
                setTimeout(() => load(`${url}${sep}r=${entry.retries}`), 600 * entry.retries);
              } else {
                entry.error = true;
              }
            };
            img.src = u;
          };
          load(url);
        }
        return entry;
      },
    };
  })();

  /**
   * 将 3×2 材质瓦片表（768×512）切出 6 块离屏画布与重复平铺 Pattern。
   * @param {CanvasRenderingContext2D} ctx 目标上下文。
   * @param {object} entry 缓存项。
   * @param {boolean} isEmp 是否为朝堂风。
   * @returns {object|null} 瓦片与 Pattern 集。
   */
  function ensureTileSet(ctx, entry, isEmp) {
    if (!entry?.ready || !entry.img) return null;
    if (entry.tileSet) return entry.tileSet;
    if (typeof document === 'undefined') return null;

    const img = entry.img;
    const cw = img.naturalWidth / 3;
    const ch = img.naturalHeight / 2;

    const cutCanvas = (col, row, outW, outH, crop = { x: 0, y: 0, w: 1, h: 1 }) => {
      const oc = document.createElement('canvas');
      oc.width = outW;
      oc.height = outH;
      const ox = oc.getContext('2d');
      ox.imageSmoothingEnabled = true;
      ox.drawImage(
        img,
        col * cw + crop.x * cw,
        row * ch + crop.y * ch,
        crop.w * cw,
        crop.h * ch,
        0, 0, outW, outH,
      );
      return oc;
    };

    const floorTile = cutCanvas(0, 0, 128, 128);
    const rugTile = isEmp
      ? cutCanvas(1, 0, 140, 140, { x: 0.08, y: 0.02, w: 0.84, h: 0.96 })
      : cutCanvas(1, 0, 120, 120);
    const wallTile = isEmp
      ? cutCanvas(2, 0, 224, 192, { x: 0, y: 0, w: 1, h: 0.83 })
      : cutCanvas(2, 0, 224, 192, { x: 0, y: 0, w: 1, h: 0.98 });
    const winNight = isEmp
      ? cutCanvas(0, 1, 256, 224, { x: 0.01, y: 0.01, w: 0.98, h: 0.86 })
      : cutCanvas(0, 1, 256, 220, { x: 0.01, y: 0.01, w: 0.98, h: 0.86 });
    const winDay = isEmp
      ? cutCanvas(1, 1, 256, 224, { x: 0.01, y: 0.01, w: 0.98, h: 0.86 })
      : cutCanvas(1, 1, 256, 220, { x: 0.01, y: 0.01, w: 0.98, h: 0.86 });
    const podTile = cutCanvas(2, 1, 128, 128);

    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const pctx = probe.getContext('2d');
    pctx.drawImage(wallTile, 0, 0, wallTile.width, 6, 0, 0, 1, 1);
    const d = pctx.getImageData(0, 0, 1, 1).data;
    const wallTopColor = `rgb(${Math.round(d[0] * 0.32)}, ${Math.round(d[1] * 0.32)}, ${Math.round(d[2] * 0.32)})`;

    entry.tileSet = {
      floorPat: ctx.createPattern(floorTile, 'repeat'),
      rugPat: ctx.createPattern(rugTile, 'repeat'),
      podPat: ctx.createPattern(podTile, 'repeat'),
      wallTile,
      wallTopColor,
      winNight,
      winDay,
    };
    return entry.tileSet;
  }

  /** 绘制 4×2 家具图集的一格，支持建造/弹出动画缩放、位移与透明度。 */
  function drawPropCell(c, sheet, idx, cx, footY, size, opts = null) {
    if (!sheet?.ready || !sheet.img) return false;
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const cw = sheet.img.naturalWidth / 4;
    const ch = sheet.img.naturalHeight / 2;
    if (!opts) {
      c.drawImage(sheet.img, col * cw, row * ch, cw, ch, cx - size / 2, footY - size, size, size);
      return true;
    }
    const scaleX = opts.sx ?? 1;
    const scaleY = opts.sy ?? 1;
    const dy = opts.dy ?? 0;
    c.save();
    if (opts.alpha !== undefined && opts.alpha < 1) c.globalAlpha *= Math.max(0, opts.alpha);
    c.translate(cx, footY + dy);
    c.scale(scaleX, scaleY);
    c.drawImage(sheet.img, col * cw, row * ch, cw, ch, -size / 2, -size, size, size);
    c.restore();
    return true;
  }

  function easeOutBack(t) {
    const x = Math.max(0, Math.min(1, t));
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }

  function easeOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return 1 - Math.pow(1 - x, 3);
  }

  /** 计算工位建造三段式动画变换参数。 */
  function evalPodBuildAnim(p) {
    const t = Math.max(0, Math.min(1, p));
    if (t >= 1) return { padScale: 1, dropY: 0, sx: 1, sy: 1, alpha: 1, blueprintAlpha: 0 };
    const padScale = easeOutCubic(Math.min(1, t / 0.38));
    const blueprintAlpha = t < 0.72 ? Math.sin(Math.min(1, t / 0.72) * Math.PI) * 0.85 : 0;
    if (t < 0.18) {
      return { padScale, dropY: -44, sx: 0.72, sy: 1.18, alpha: 0, blueprintAlpha };
    }
    if (t < 0.68) {
      const u = (t - 0.18) / 0.50;
      const drop = (1 - easeOutCubic(u)) * -44;
      return { padScale, dropY: drop, sx: 0.88 + u * 0.12, sy: 1.12 - u * 0.12, alpha: Math.min(1, u * 1.8), blueprintAlpha };
    }
    const s = (t - 0.68) / 0.32;
    const wave = Math.sin(s * Math.PI) * (1 - s * 0.55);
    return {
      padScale: 1,
      dropY: 0,
      sx: 1 + wave * 0.16,
      sy: 1 - wave * 0.14,
      alpha: 1,
      blueprintAlpha,
    };
  }

  function traceRoundedRect(c, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    c.beginPath();
    c.moveTo(x + rad, y);
    c.lineTo(x + w - rad, y);
    c.quadraticCurveTo(x + w, y, x + w, y + rad);
    c.lineTo(x + w, y + h - rad);
    c.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    c.lineTo(x + rad, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - rad);
    c.lineTo(x, y + rad);
    c.quadraticCurveTo(x, y, x + rad, y);
    c.closePath();
  }

  function drawAnimChar(c, sheet, roleRow, frameCol, cx, footY, size, opts = {}) {
    if (!sheet?.ready || !sheet.img) return false;
    const rows = opts.rows || 8;
    const cols = opts.cols || 4;
    const cw = sheet.img.naturalWidth / cols;
    const ch = sheet.img.naturalHeight / rows;
    const sx = ((frameCol % cols) + cols) % cols * cw;
    const sy = Math.max(0, Math.min(rows - 1, roleRow)) * ch;
    const scaleX = (opts.flip ? -1 : 1) * (opts.sx || 1);
    const scaleY = opts.sy || 1;
    c.save();
    c.translate(cx, footY);
    c.scale(scaleX, scaleY);
    c.drawImage(sheet.img, sx, sy, cw, ch, -size / 2, -size, size, size);
    c.restore();
    return true;
  }

  function stepWaypoints(ent, speed, dt, emitDust) {
    let budget = speed * dt;
    let movedDist = 0;
    while (budget > 0 && ent.waypoints.length > 0) {
      const [wx, wy] = ent.waypoints[0];
      const dx = wx - ent.x;
      const dy = wy - ent.y;
      const d = Math.hypot(dx, dy);
      if (d <= 0.5) { ent.waypoints.shift(); continue; }
      if (Math.abs(dx) > 2) ent.faceLeft = dx < 0;
      if (d <= budget) {
        ent.x = wx; ent.y = wy;
        budget -= d;
        movedDist += d;
        ent.waypoints.shift();
      } else {
        ent.x += (dx / d) * budget;
        ent.y += (dy / d) * budget;
        movedDist += budget;
        budget = 0;
      }
    }
    if (movedDist > 0) {
      ent.walkDist = (ent.walkDist || 0) + movedDist;
      if (emitDust && Math.random() < dt * 7) emitDust(ent.x, ent.y - 2);
    }
    return movedDist > 0;
  }

  /**
   * 推进一帧像素殿物理、绘制画布并同步 DOM HUD。
   * @param {object} params 帧上下文：canvas/hud/st/latest/dt/vw/vh/dpr/shakeX/shakeY。
   * @returns {void}
   */
  NeigeClient.renderPixelWorldFrame = function renderPixelWorldFrame({
    canvas,
    hud,
    st,
    latest,
    dt,
    vw,
    vh,
    dpr,
    shakeX,
    shakeY,
  }) {
    const WALK_CYCLE = NeigeClient.WALK_CYCLE;
    const TIME_PALETTES = NeigeClient.TIME_PALETTES;
    const {
      derived: curD,
      floor: f,
      persona: curP,
      selectedKey: curSel,
      selectedSubKey: curSubKey,
      prefs: curPrefs,
      attention: curAttn,
      secretaryBusy: curSecBusy,
      charSheet: cSheet,
      extraCharSheet: exSheet,
      secFullSheet: secSheet,
      catFullSheet: catSheet,
      propSheet: pSheet,
      tileSheet: tSheet,
    } = latest;
    const isEmp = curP === 'emperor';
    const tm = TIME_PALETTES[curPrefs?.timeOfDay || 0] || TIME_PALETTES[0];

    const worldToScreen = (wx, wy) => ({
      x: (wx - st.cam.x) * st.cam.zoom + vw * 0.5 + shakeX,
      y: (wy - st.cam.y) * st.cam.zoom + vh * 0.5 + shakeY,
    });

    const emitDust = (x, y) => {
      st.particles.push({
        kind: 'dust', x: x + (Math.random() - 0.5) * 14, y,
        vx: (Math.random() - 0.5) * 18, vy: -12 - Math.random() * 14,
        life: 0.45, maxLife: 0.45, color: 'rgba(255, 240, 210, 0.55)',
      });
    };

    const emitIcon = (x, y, text, color) => {
      st.particles.push({
        kind: 'text', text,
        x: x + (Math.random() - 0.5) * 18, y,
        vx: (Math.random() - 0.5) * 14, vy: -26 - Math.random() * 12,
        life: 1.1, maxLife: 1.1, color,
      });
    };

    // 1. 秘书导演状态机推进（严格四级优先级：P1 召唤提醒 > P2 安排工位/接洽汇报 > P3 思考指令 > P4 空闲巡场/喝茶）。
    const sec = st.sec;
    if (sec.hop > 0) {
      const prevHop = sec.hop;
      sec.hop = Math.max(0, sec.hop - dt * 2.5);
      if (prevHop > 0.08 && sec.hop <= 0.08) emitDust(sec.x, sec.y);
    }
    if (sec.hopCooldown > 0) sec.hopCooldown = Math.max(0, sec.hopCooldown - dt);

    const isWhaleSkin = curPrefs?.secretarySkin === 'whale';
    const WORK_MODES = new Set(['escort', 'brief', 'meet_report', 'present']);
    const thinkingChatter = () => {
      const dots = '.'.repeat((Math.floor(st.elapsed * 2.2) % 3) + 1);
      if (isWhaleSkin) return `内心戏推理中${dots}`;
      return isEmp ? `正在推演圣意${dots}` : `正在思考统筹${dots}`;
    };

    if (curAttn) {
      // P1 最高优先级：秘书有反问/要事/原生 ask_user_question → 步出到御案前右侧最显眼位挥手或连跳召唤用户！
      const callX = f.centerX + 104;
      const callY = f.audienceDeskY - 24;
      if (sec.mode !== 'attention') {
        sec.mode = 'attention';
        sec.chatter = '';
      }
      if (sec.waypoints.length === 0 && Math.hypot(sec.x - callX, sec.y - callY) > 12) {
        sec.waypoints = [[callX, callY]];
      }
      const secMovedNow = stepWaypoints(sec, 235, dt, emitDust);
      sec._moving = secMovedNow;
      if (!secMovedNow) {
        sec.faceLeft = false;
        const g = curAttn.gesture || 'wave';
        if ((g === 'jump' || g === 'urgent') && sec.hop <= 0 && sec.hopCooldown <= 0) {
          sec.hop = 1.0;
          sec.hopCooldown = g === 'urgent' ? 0.85 : 1.35;
          emitDust(sec.x, sec.y);
        }
      }
    } else {
      if (sec.mode === 'attention') {
        sec.mode = curSecBusy ? 'thinking' : 'idle';
        sec.chatter = curSecBusy ? thinkingChatter() : '';
        sec.waypoints = [[f.secHome.x, f.secHome.y]];
      }

      // P3 打断 P4：收到用户指令思考时，立刻打断正在进行或赴途中的喝咖啡/巡场，迅速回工位进入思考动作；
      // 绝不打断更高优先级的 P2（escort/brief/meet_report/present 安排工位与接洽汇报）。
      if (curSecBusy && !WORK_MODES.has(sec.mode) && sec.mode !== 'thinking') {
        sec.mode = 'thinking';
        sec.modeTimer = 0;
        sec.idleTimer = 14 + Math.random() * 8;
        sec.chatter = thinkingChatter();
        if (Math.hypot(sec.x - f.secHome.x, sec.y - f.secHome.y) > 10) {
          sec.waypoints = [[f.secHome.x, f.secHome.y]];
        } else {
          sec.waypoints = [];
        }
      } else if (!curSecBusy && sec.mode === 'thinking') {
        sec.mode = 'idle';
        sec.chatter = '';
        sec.idleTimer = 14 + Math.random() * 8;
      }

      const secSpeed = (sec.mode === 'escort' || sec.mode === 'meet_report')
        ? 220
        : (sec.mode === 'thinking' ? 210 : 145);
      const secMovedNow = stepWaypoints(sec, secSpeed, dt, emitDust);
      sec._moving = secMovedNow;

      if (!secMovedNow) {
        if (sec.mode === 'escort') {
          // P2 提前抵达工位前：若 Worker 仍在路上则面朝对方伸手迎候；一旦入座立即切入交代要点（brief）。
          const targetEnt = sec.targetKey ? st.entities.get(sec.targetKey) : null;
          sec.modeTimer = (sec.modeTimer ?? 5.0) - dt;
          if (targetEnt && targetEnt._moving && sec.modeTimer > 0) {
            sec.faceLeft = targetEnt.x < sec.x;
            sec.chatter = isEmp ? '工位已备，请大人入座' : '工位备好了，这边请';
          } else {
            sec.mode = 'brief';
            sec.modeTimer = 2.4;
            if (targetEnt) sec.faceLeft = targetEnt.x < sec.x;
            sec.chatter = isEmp ? '此案要点已备，有劳大人' : '按约定推进，有事喊我';
          }
        } else if (sec.mode === 'brief') {
          sec.modeTimer -= dt;
          if (sec.modeTimer <= 0) {
            sec.mode = curSecBusy ? 'thinking' : 'idle';
            sec.targetKey = null;
            sec.chatter = curSecBusy ? thinkingChatter() : '';
            sec.idleTimer = 14 + Math.random() * 8;
            sec.waypoints = [[sec.x, f.laneY], [f.secHome.x, f.laneY], [f.secHome.x, f.secHome.y]];
          }
        } else if (sec.mode === 'meet_report') {
          // P2 主动迎到汇报 Worker 身旁沟通完 → 转向南侧御案向用户引荐呈报（present）
          const targetEnt = sec.targetKey ? st.entities.get(sec.targetKey) : null;
          if (targetEnt) sec.faceLeft = targetEnt.x < sec.x;
          if (sec.modeTimer === undefined || sec.modeTimer <= 0) sec.modeTimer = 2.4;
          sec.modeTimer -= dt;
          if (sec.modeTimer <= 0) {
            sec.mode = 'present';
            sec.modeTimer = 2.0;
            sec.faceLeft = false;
            sec.chatter = isEmp ? '已核明详情，呈请圣裁！' : '已聊清进展，请老板过目！';
            sec.hop = 0.85;
            sec.waypoints = [[f.secHome.x, f.secHome.y]];
          }
        } else if (sec.mode === 'present') {
          sec.modeTimer -= dt;
          if (sec.modeTimer <= 0) {
            sec.mode = curSecBusy ? 'thinking' : 'idle';
            sec.targetKey = null;
            sec.chatter = curSecBusy ? thinkingChatter() : '';
            sec.idleTimer = 14 + Math.random() * 8;
          }
        } else if (sec.mode === 'thinking') {
          // P3 思考指令状态：稳守御案旁专注思考，绝不触发喝咖啡/巡场，并定时飘出思维火花粒子。
          if (Math.hypot(sec.x - f.secHome.x, sec.y - f.secHome.y) > 10) {
            sec.waypoints = [[f.secHome.x, f.secHome.y]];
          } else {
            sec.faceLeft = false;
            sec.idleTimer = Math.max(sec.idleTimer || 0, 14);
            sec.chatter = thinkingChatter();
            sec.thinkFxTimer = (sec.thinkFxTimer ?? 0.6) - dt;
            if (sec.thinkFxTimer <= 0) {
              sec.thinkFxTimer = 1.15 + Math.random() * 0.45;
              const sym = Math.random() < 0.4 ? '✦' : '·';
              emitIcon(sec.x + (Math.random() - 0.5) * 26, sec.y - 84, sym, isEmp ? 'rgba(255, 224, 140, 0.9)' : 'rgba(125, 211, 252, 0.92)');
            }
          }
        } else if (sec.mode === 'coffee' || sec.mode === 'patrol') {
          sec.modeTimer -= dt;
          if (sec.modeTimer <= 0) {
            sec.mode = 'idle';
            sec.chatter = '';
            sec.waypoints = [[f.secHome.x, f.secHome.y]];
          }
        } else {
          // P4 空闲归位与自然巡场生活循环（仅在完全非思考、非调度时才允许去巡场或喝咖啡）
          if (Math.hypot(sec.x - f.secHome.x, sec.y - f.secHome.y) > 10) {
            sec.waypoints = [[f.secHome.x, f.secHome.y]];
          } else {
            sec.faceLeft = false;
            sec.idleTimer = (sec.idleTimer ?? 12) - dt;
            if (sec.idleTimer <= 0 && !curSecBusy) {
              sec.idleTimer = 14 + Math.random() * 8;
              const busyWorkers = [...st.entities.values()].filter((e) => !e.leaving && !e._moving && e.podIdx >= 0);
              if (busyWorkers.length > 0 && Math.random() < 0.62) {
                const pick = busyWorkers[Math.floor(Math.random() * busyWorkers.length)];
                const pod = f.pods[pick.podIdx];
                if (pod) {
                  sec.mode = 'patrol';
                  sec.modeTimer = 2.6;
                  sec.chatter = isEmp ? '勤勉办差，进度甚佳' : '进度不错，需要支援喊我';
                  const px = Math.min(f.worldW - 60, pod.x + 68);
                  sec.waypoints = [[f.secHome.x, f.laneY], [px, f.laneY], [px, pod.aisleY - 6]];
                }
              } else {
                sec.mode = 'coffee';
                sec.modeTimer = 3.2;
                sec.chatter = isWhaleSkin ? '炫口白米饭补补 Token~' : (isEmp ? '御前奉茶片刻~' : '续杯咖啡提提神~');
                const cx = f.coffeeX || 320;
                const cy = (f.wallBottomY || 140) + 64;
                sec.waypoints = [[f.secHome.x, f.laneY], [cx, f.laneY], [cx, cy]];
              }
            }
          }
        }
      }
    }

    // 1.5 橘猫/御猫丝滑移动与生活状态机（缓启缓停 + 侧面 4 帧小跑 + 洗脸/伸懒腰/摇尾/打呼噜/扑跳）。
    const cat = st.cat;
    if (cat.hop > 0) cat.hop = Math.max(0, cat.hop - dt * 2.8);
    if (!cat.state) { cat.state = 'idle'; cat.stateTimer = 2.5; cat.vx = 0; cat.vy = 0; }
    const cdx = cat.tx - cat.x;
    const cdy = cat.ty - cat.y;
    const cd = Math.hypot(cdx, cdy);
    let catMoved = false;
    if (cd > 3) {
      const targetSpeed = cd < 34 ? Math.max(26, cd * 2.4) : 78;
      const dvx = (cdx / cd) * targetSpeed;
      const dvy = (cdy / cd) * targetSpeed;
      const accel = Math.min(1, dt * 7.5);
      cat.vx = (cat.vx || 0) + (dvx - (cat.vx || 0)) * accel;
      cat.vy = (cat.vy || 0) + (dvy - (cat.vy || 0)) * accel;
      const stepX = cat.vx * dt;
      const stepY = cat.vy * dt;
      const stepDist = Math.hypot(stepX, stepY);
      if (stepDist >= cd) {
        cat.x = cat.tx;
        cat.y = cat.ty;
        cat.vx = 0;
        cat.vy = 0;
      } else {
        cat.x += stepX;
        cat.y += stepY;
      }
      cat.walkDist = (cat.walkDist || 0) + stepDist;
      if (Math.abs(cat.vx) > 6) cat.faceLeft = cat.vx < 0;
      catMoved = true;
      cat.state = 'walk';
      cat.sleeping = false;
      if (Math.random() < dt * 3.5) emitDust(cat.x, cat.y - 1);
    } else {
      cat.vx = (cat.vx || 0) * Math.max(0, 1 - dt * 10);
      cat.vy = (cat.vy || 0) * Math.max(0, 1 - dt * 10);
      if (cat.state === 'walk') {
        const roll = Math.random();
        if (roll < 0.22) { cat.state = 'groom'; cat.stateTimer = 2.6 + Math.random() * 1.4; }
        else if (roll < 0.40) { cat.state = 'stretch'; cat.stateTimer = 2.0 + Math.random() * 0.8; }
        else if (roll < 0.56) { cat.state = 'wag'; cat.stateTimer = 2.4 + Math.random() * 1.2; }
        else if (roll < 0.70) { cat.state = 'blink'; cat.stateTimer = 2.2 + Math.random() * 1.0; }
        else if (roll < 0.84) { cat.state = 'loaf'; cat.stateTimer = 3.2 + Math.random() * 1.8; }
        else { cat.state = 'sleep'; cat.stateTimer = 4.6 + Math.random() * 2.8; }
      }
      cat.stateTimer = (cat.stateTimer ?? 2.5) - dt;
      cat.sleeping = cat.state === 'sleep' && cat.hop <= 0;
      if (cat.sleeping) {
        cat.zzzTimer = (cat.zzzTimer ?? 1.2) - dt;
        if (cat.zzzTimer <= 0) {
          cat.zzzTimer = 1.45;
          emitIcon(cat.x + 12, cat.y - 34, 'z', 'rgba(255, 240, 200, 0.75)');
        }
      }
      if (cat.stateTimer <= 0 && cat.hop <= 0) {
        const roll = Math.random();
        if (roll < 0.52) {
          // 漫步去一个新位置（红毯边、走廊或随机 Worker 脚边）
          const side = Math.random() < 0.5 ? -1 : 1;
          const patrol = Math.random() < 0.48;
          cat.tx = patrol
            ? f.centerX + (Math.random() - 0.5) * Math.max(160, f.worldW - 400)
            : f.centerX + (side < 0 ? -(130 + Math.random() * 110) : (200 + Math.random() * 90));
          cat.ty = patrol
            ? f.laneY + (Math.random() - 0.5) * 18
            : f.audienceDeskY - 24 + Math.random() * 18;
          cat.state = 'walk';
        } else if (roll < 0.64) {
          cat.state = 'groom'; cat.stateTimer = 2.5;
        } else if (roll < 0.76) {
          cat.state = 'stretch'; cat.stateTimer = 2.1;
        } else if (roll < 0.88) {
          cat.state = 'loaf'; cat.stateTimer = 3.0;
        } else {
          cat.state = 'wag'; cat.stateTimer = 2.4;
        }
      }
    }

    for (const [k, ent] of st.entities.entries()) {
      if (ent.glow > 0) ent.glow = Math.max(0, ent.glow - dt);
      if (ent.spawnFade !== undefined && ent.spawnFade < 1) {
        ent.spawnFade = Math.min(1, ent.spawnFade + dt * 2.4);
      }
      if (ent.waitGate > 0) {
        ent.waitGate = Math.max(0, ent.waitGate - dt);
        ent._moving = false;
      } else {
        ent._moving = stepWaypoints(ent, ent.leaving ? 195 : 165, dt, emitDust);
      }
      // Worker 表情微粒子（灵感/汗滴/完工闪星），增强活人感
      if (!ent.leaving && !ent._moving) {
        ent.emoteTimer = (ent.emoteTimer ?? (4 + Math.random() * 8)) - dt;
        if (ent.emoteTimer <= 0) {
          ent.emoteTimer = 7 + Math.random() * 7;
          if (ent.actor.stageState === 'working') {
            emitIcon(ent.x + 14, ent.y - 78, Math.random() < 0.55 ? '💡' : '♪', isEmp ? '#f3cc73' : '#7dd3fc');
          } else if (ent.actor.stageState === 'waiting_decision') {
            emitIcon(ent.x + 16, ent.y - 76, '💦', '#7dd3fc');
          } else if (ent.actor.stageState === 'review') {
            emitIcon(ent.x + 14, ent.y - 78, '✦', '#fbbf24');
          }
        }
      }
      if (ent.leaving && ent.waypoints.length === 0) st.entities.delete(k);
    }

    // 2. 推进工位建造与隶属子工位扩展动画。
    for (const [podIdx, anim] of st.podAnims.entries()) {
      if (anim.p < 1) {
        const prev = anim.p;
        anim.p = Math.min(1, anim.p + dt / 0.65);
        if (!anim.burstDone && prev < 0.68 && anim.p >= 0.68) {
          anim.burstDone = true;
          const pod = f.pods[podIdx];
          if (pod) {
            st.trauma = Math.min(0.45, st.trauma + 0.16);
            for (let pi = 0; pi < 10; pi++) {
              const ang = (Math.PI * 2 * pi) / 10;
              st.particles.push({
                kind: 'spark',
                x: pod.x + Math.cos(ang) * 24,
                y: pod.deskY + 2,
                vx: Math.cos(ang) * (58 + Math.random() * 34),
                vy: Math.sin(ang) * 28 - 46,
                life: 0.55, maxLife: 0.55,
                color: isEmp ? '#f2b45a' : '#7dd3fc',
              });
            }
            for (let di = 0; di < 6; di++) {
              emitDust(pod.x + (Math.random() - 0.5) * 86, pod.deskY + 10);
            }
          }
        }
      }
    }

    for (const [sk, anim] of st.subAnims.entries()) {
      if (anim.p < 1) {
        const prev = anim.p;
        anim.p = Math.min(1, anim.p + dt / 0.52);
        if (!anim.burstDone && prev < 0.55 && anim.p >= 0.55) {
          anim.burstDone = true;
          for (const list of st.subRects.values()) {
            const hit = list.find((s) => `${s.parentKey}:${s.id}` === sk);
            if (hit) {
              for (let pi = 0; pi < 6; pi++) {
                const ang = (Math.PI * 2 * pi) / 6;
                st.particles.push({
                  kind: 'spark',
                  x: hit.x, y: hit.y - 10,
                  vx: Math.cos(ang) * 44, vy: Math.sin(ang) * 24 - 28,
                  life: 0.45, maxLife: 0.45,
                  color: isEmp ? '#f2b45a' : '#4cc2ff',
                });
              }
              break;
            }
          }
        }
      }
    }

    // 3. 环境微粒、能量球与粒子寿命推进（茶案蒸汽随动态北墙位置发射）。
    const steamWallY = Math.min(f.wallTopY, st.cam.y - (vh * 0.5) / Math.max(0.25, st.cam.zoom)) + f.wallH;
    st.ambientTimer += dt;
    if (st.ambientTimer >= 0.42) {
      st.ambientTimer = 0;
      st.particles.push({
        kind: 'steam', x: (f.coffeeX || 332) + (Math.random() - 0.5) * 24, y: steamWallY - 12,
        vx: (Math.random() - 0.5) * 8, vy: -22 - Math.random() * 10,
        life: 1.5, maxLife: 1.5, color: 'rgba(255, 248, 235, 0.48)',
      });
      if (st.cat.sleeping && Math.random() < 0.55) {
        st.particles.push({
          kind: 'text', text: 'z', x: st.cat.x + 14, y: st.cat.y - 40,
          vx: 10, vy: -18, life: 1.4, maxLife: 1.4, color: '#f8e3b4',
        });
      }
      for (const ent of st.entities.values()) {
        if (ent.leaving || ent._moving) continue;
        if (ent.actor.stageState === 'working' && Math.random() < 0.35) {
          st.particles.push({
            kind: 'text',
            text: isEmp ? '✦' : ['<>', '{}', '✓', '⚡'][Math.floor(Math.random() * 4)],
            x: ent.x + (Math.random() - 0.5) * 34,
            y: ent.y - 38,
            vx: (Math.random() - 0.5) * 14,
            vy: -26 - Math.random() * 10,
            life: 1.0, maxLife: 1.0,
            color: isEmp ? '#f3cc73' : '#7dd3fc',
          });
        } else if (ent.actor.stageState === 'error' && Math.random() < 0.7) {
          st.particles.push({
            kind: 'spark', x: ent.x + (Math.random() - 0.5) * 20, y: ent.y - 64,
            vx: (Math.random() - 0.5) * 22, vy: -32,
            life: 0.75, maxLife: 0.75, color: '#ef5b5b',
          });
        }
      }
    }

    for (let i = st.beams.length - 1; i >= 0; i--) {
      const b = st.beams[i];
      const target = st.entities.get(b.key);
      if (!target) { st.beams.splice(i, 1); continue; }
      const dx = target.x - b.x;
      const dy = (target.y - 36) - b.y;
      const d = Math.hypot(dx, dy);
      if (d <= 20) {
        target.glow = 1.6;
        st.trauma = Math.min(1, st.trauma + 0.35);
        for (let pi = 0; pi < 12; pi++) {
          const ang = (Math.PI * 2 * pi) / 12;
          st.particles.push({ kind: 'spark', x: target.x, y: target.y - 38, vx: Math.cos(ang) * 110, vy: Math.sin(ang) * 110 - 20, life: 0.65, maxLife: 0.65, color: '#5cc8f5' });
        }
        st.beams.splice(i, 1);
      } else {
        b.x += (dx / d) * 480 * dt;
        b.y += (dy / d) * 480 * dt;
      }
    }

    for (let i = st.particles.length - 1; i >= 0; i--) {
      const p = st.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'spark') p.vy += 170 * dt;
      p.life -= dt;
      if (p.life <= 0) st.particles.splice(i, 1);
    }

    // 4. Canvas 2D 世界绘制（仅绘制当前视口可见世界范围，避免离屏瓦片空转与双遍重画）。
    const c = canvas.getContext('2d');
    if (!c) return;

    c.save();
    c.scale(dpr, dpr);

    c.fillStyle = isEmp ? '#1a100c' : '#0e141f';
    c.fillRect(0, 0, vw, vh);

    const tiles = ensureTileSet(c, tSheet, isEmp);
    const invZoom = 1 / Math.max(0.25, st.cam.zoom);
    const visMinX = st.cam.x - (vw * 0.5) * invZoom - 64;
    const visMaxX = st.cam.x + (vw * 0.5) * invZoom + 64;
    const visTopY = st.cam.y - (vh * 0.5) * invZoom;
    const visMinY = visTopY - 64;
    const visMaxY = st.cam.y + (vh * 0.5) * invZoom + 64;
    const visW = visMaxX - visMinX;

    // 向上动态延展：用户缩小镜头时，南侧御案贴底不动，北墙自动随视口顶沿向上退让，
    // 中间大厅地板自然向上延展，彻底消灭北墙上方死黑顶棚与御案下方多余空地板。
    const renderWallTopY = Math.min(f.wallTopY, visTopY);
    const renderWallBottomY = renderWallTopY + f.wallH;

    c.save();
    c.translate(vw * 0.5 + shakeX, vh * 0.5 + shakeY);
    c.scale(st.cam.zoom, st.cam.zoom);
    c.translate(-st.cam.x, -st.cam.y);

    // 4.1 满屏地板 + 统一暗调（北起动态北墙底沿，南止御案底沿附近，绝不在御案后方无限向下延展）。
    const floorStartY = renderWallBottomY;
    const floorEndY = Math.max(f.southY + 48, visMaxY);
    if (tiles?.floorPat) {
      c.fillStyle = tiles.floorPat;
      c.fillRect(visMinX, floorStartY, visW, floorEndY - floorStartY);
    } else {
      c.fillStyle = isEmp ? '#2e2722' : '#4a3321';
      c.fillRect(visMinX, floorStartY, visW, floorEndY - floorStartY);
    }
    c.fillStyle = isEmp ? 'rgba(18, 10, 8, 0.46)' : 'rgba(8, 12, 20, 0.46)';
    c.fillRect(visMinX, floorStartY, visW, floorEndY - floorStartY);

    // 4.2 北墙护墙板单遍视口裁剪平铺（锚定 renderWallTopY，紧贴画面顶沿无死黑顶棚）。
    if (tiles?.wallTile) {
      const tw = tiles.wallTile.width;
      const startWx = Math.floor(visMinX / tw) * tw;
      for (let wx = startWx; wx < visMaxX; wx += tw) {
        c.drawImage(tiles.wallTile, wx, renderWallTopY, tw, f.wallH);
      }
      if (visMinY < renderWallTopY) {
        c.fillStyle = tiles.wallTopColor;
        c.fillRect(visMinX, visMinY, visW, renderWallTopY - visMinY);
      }
    } else {
      c.fillStyle = isEmp ? '#521d16' : '#1b2638';
      c.fillRect(visMinX, renderWallTopY, visW, f.wallH);
    }

    // 4.3 北侧居中全景落地窗 + 墙底阴影 + 窗光斜射（随动态北墙一起上移）。
    const winImg = tiles ? (tm.winMode === 'night' ? tiles.winNight : tiles.winDay) : null;
    const winW = f.winW;
    const winH = f.wallH - 44;
    const winX = f.winX;
    const winY = renderWallTopY + 34;
    if (winImg) {
      const halfW = winW / 2;
      c.drawImage(winImg, winX, winY, halfW, winH);
      c.drawImage(winImg, winX + halfW, winY, halfW, winH);
      c.strokeStyle = isEmp ? '#c9933b' : '#2c3d54';
      c.lineWidth = 4;
      c.strokeRect(winX, winY, winW, winH);
    }

    const wallSh = c.createLinearGradient(0, renderWallBottomY, 0, renderWallBottomY + 34);
    wallSh.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
    wallSh.addColorStop(1, 'rgba(0, 0, 0, 0)');
    c.fillStyle = wallSh;
    c.fillRect(visMinX, renderWallBottomY, visW, 34);

    c.fillStyle = tm.windowGlow;
    c.beginPath();
    c.moveTo(winX + 10, renderWallBottomY);
    c.lineTo(winX + winW - 10, renderWallBottomY);
    c.lineTo(winX + winW + 45, renderWallBottomY + 120);
    c.lineTo(winX - 45, renderWallBottomY + 120);
    c.closePath();
    c.fill();

    // 4.4 工位排地毯带 + 建造蓝图框 + 御前红毯。
    for (const band of f.rowBands) {
      c.save();
      c.fillStyle = 'rgba(0, 0, 0, 0.24)';
      traceRoundedRect(c, band.x + 3, band.y + 4, band.w, band.h, 14);
      c.fill();
      c.fillStyle = tiles?.podPat || (isEmp ? '#4a291a' : '#242c3c');
      traceRoundedRect(c, band.x, band.y, band.w, band.h, 14);
      c.fill();
      c.strokeStyle = isEmp ? 'rgba(226, 178, 84, 0.36)' : 'rgba(130, 175, 225, 0.26)';
      c.lineWidth = 2;
      traceRoundedRect(c, band.x + 1, band.y + 1, band.w - 2, band.h - 2, 13);
      c.stroke();
      c.restore();
    }

    for (const pod of f.pods) {
      const pAnim = st.podAnims.get(pod.idx);
      if (!pAnim || pAnim.p >= 1) continue;
      const ev = evalPodBuildAnim(pAnim.p);
      if (ev.blueprintAlpha > 0.01) {
        const bw = 136 * ev.padScale;
        const bh = 88 * ev.padScale;
        const bx = pod.x - bw / 2;
        const by = pod.deskY - bh / 2 - 14;
        c.save();
        c.globalAlpha = ev.blueprintAlpha;
        c.fillStyle = isEmp ? 'rgba(242, 180, 90, 0.14)' : 'rgba(76, 194, 255, 0.14)';
        traceRoundedRect(c, bx, by, bw, bh, 10);
        c.fill();
        c.strokeStyle = isEmp ? '#f2b45a' : '#4cc2ff';
        c.lineWidth = 2;
        c.setLineDash([6, 4]);
        c.lineDashOffset = -st.elapsed * 28;
        traceRoundedRect(c, bx, by, bw, bh, 10);
        c.stroke();
        c.restore();
      }
    }

    const rug = f.rugRect;
    c.fillStyle = 'rgba(0, 0, 0, 0.32)';
    c.fillRect(rug.x + 3, rug.y + 4, rug.w, rug.h);
    c.fillStyle = tiles?.rugPat || (isEmp ? '#8b241c' : '#1e3554');
    c.fillRect(rug.x, rug.y, rug.w, rug.h);
    c.strokeStyle = isEmp ? '#e2b254' : 'rgba(228, 188, 112, 0.55)';
    c.lineWidth = 3;
    c.strokeRect(rug.x + 2, rug.y + 2, rug.w - 4, rug.h - 4);
    c.strokeStyle = isEmp ? 'rgba(110, 24, 18, 0.65)' : 'rgba(15, 25, 42, 0.55)';
    c.lineWidth = 1.5;
    c.strokeRect(rug.x + 6, rug.y + 6, rug.w - 12, rug.h - 12);

    // 4.5 单一 Painter's Algorithm 深度排序（家具 + 人物 + 卫星子工位）。
    const drawList = [];
    const propRects = [];

    for (const prop of f.props) {
      const py = prop.onNorthWall ? renderWallBottomY + (prop.wallOffsetY || 0) : prop.y;
      if (prop.modTip) {
        const pTL = worldToScreen(prop.x - prop.size * 0.44, py - prop.size * 0.92);
        const pBR = worldToScreen(prop.x + prop.size * 0.44, py);
        propRects.push({
          id: prop.id,
          x: pTL.x, y: pTL.y, w: pBR.x - pTL.x, h: pBR.y - pTL.y,
          tip: isEmp ? prop.empTip : prop.modTip,
        });
      }
      drawList.push({
        depth: py,
        draw() {
          const pAnim = prop.podIdx !== undefined ? st.podAnims.get(prop.podIdx) : null;
          const anim = (pAnim && pAnim.p < 1) ? evalPodBuildAnim(pAnim.p) : null;
          if (anim && anim.alpha <= 0.01) return;
          const shAlpha = anim ? 0.30 * anim.alpha : 0.30;
          const shScale = anim ? Math.max(0.45, anim.sx) : 1;
          c.fillStyle = `rgba(0, 0, 0, ${shAlpha.toFixed(3)})`;
          c.beginPath();
          c.ellipse(prop.x, py - 4, prop.size * 0.38 * shScale, prop.size * 0.09 * shScale, 0, 0, Math.PI * 2);
          c.fill();
          const drawOpts = anim ? { sx: anim.sx, sy: anim.sy, dy: anim.dropY, alpha: anim.alpha } : null;
          if (st.hoveredPropId === prop.id) {
            c.save();
            c.shadowColor = isEmp ? '#f2b45a' : '#4cc2ff';
            c.shadowBlur = 18;
            drawPropCell(c, pSheet, prop.spriteIdx, prop.x, py, prop.size, drawOpts);
            c.restore();
          } else {
            drawPropCell(c, pSheet, prop.spriteIdx, prop.x, py, prop.size, drawOpts);
          }
        },
      });
    }
    st.propRects = propRects;

    const pushAnimEntity = (x, y, roleRow, size, opts = {}) => {
      drawList.push({
        depth: y,
        draw() {
          const ph = st.elapsed + (opts.phase || roleRow * 1.1);
          let sheet = opts.sheet || cSheet;
          let rows = opts.rows || 8;
          let drawRow = roleRow;
          let frameCol = 0;
          let bob = 0;
          let sx = 1;
          let sy = 1;
          let shakeDx = 0;

          if (opts.customSheet && opts.customSheet.ready && opts.customRow !== undefined && opts.customCol !== undefined) {
            sheet = opts.customSheet;
            rows = opts.customRows || 4;
            drawRow = opts.customRow;
            frameCol = opts.customCol;
            bob = opts.customBob || 0;
            sx = opts.customSx || 1;
            sy = opts.customSy || 1;
          } else if (opts.moving) {
            const stepIdx = Math.floor((opts.walkDist || 0) / 24) % WALK_CYCLE.length;
            frameCol = WALK_CYCLE[stepIdx];
            const stride = Math.sin((opts.walkDist || 0) * 0.13);
            bob = frameCol === 0 ? 0 : 4.2;
            sy = 1 + Math.abs(stride) * 0.04;
            sx = 1 - Math.abs(stride) * 0.03;
          } else if (opts.sleeping) {
            frameCol = 3;
            const br = Math.sin(ph * 2.2);
            sy = 1 + br * 0.035;
            sx = 1 - br * 0.025;
          } else if (opts.working) {
            const cycle = (ph % 2.8);
            frameCol = cycle < 2.2 ? 3 : 0;
            bob = frameCol === 3 ? Math.max(0, Math.sin(ph * 13)) * 1.8 : 0;
            sy = 1 + Math.sin(ph * 3.0) * 0.015;
          } else if (opts.reporting) {
            const cycle = (ph % 1.8);
            frameCol = cycle < 1.25 ? 3 : 0;
            if (opts.state === 'waiting_decision') {
              bob = Math.abs(Math.sin(ph * 4.4)) * 3.5;
            }
          } else if (opts.hop > 0) {
            frameCol = 1;
            const arc = Math.sin(opts.hop * Math.PI);
            bob = arc * 22;
            sy = 1 + (arc - 0.35) * 0.14;
            sx = 1 - (arc - 0.35) * 0.10;
          } else {
            const br = Math.sin(ph * 2.5);
            sy = 1 + br * 0.022;
            sx = 1 - br * 0.012;
            if (opts.canCheckTablet && (ph % 4.6) > 3.1) frameCol = 3;
          }

          if (opts.state === 'error') {
            shakeDx = Math.sin(st.elapsed * 44) * 2.5;
          }

          if (opts.pulseRing) {
            const pulse = (st.elapsed * (opts.pulseRing === 'thinking' ? 1.15 : 1.8)) % 1;
            c.save();
            c.strokeStyle = opts.pulseRing === 'urgent'
              ? `rgba(239, 91, 91, ${(1 - pulse) * 0.85})`
              : opts.pulseRing === 'thinking'
                ? (isEmp ? `rgba(242, 180, 90, ${(1 - pulse) * 0.62})` : `rgba(76, 194, 255, ${(1 - pulse) * 0.68})`)
                : `rgba(251, 191, 36, ${(1 - pulse) * 0.85})`;
            c.lineWidth = opts.pulseRing === 'thinking' ? 2.2 : 2.8;
            c.beginPath();
            c.ellipse(x, y - 3, size * (0.34 + pulse * 0.24), 7 + pulse * 7, 0, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }

          if (opts.selected) {
            c.strokeStyle = isEmp ? '#f2b45a' : '#4cc2ff';
            c.lineWidth = 2.6;
            c.beginPath();
            c.ellipse(x, y - 3, size * 0.36, 9, 0, 0, Math.PI * 2);
            c.stroke();
          }
          if (opts.glow > 0) {
            c.fillStyle = 'rgba(76, 194, 255, 0.34)';
            c.beginPath(); c.arc(x, y - size * 0.48, size * 0.50, 0, Math.PI * 2); c.fill();
          }

          const pop = opts.popScale ?? 1;
          const alpha = opts.alpha ?? 1;
          if (pop <= 0.02 || alpha <= 0.01) return;
          const shScale = Math.max(0.68, 1 - bob / 42) * Math.min(1.15, pop);
          c.save();
          if (alpha < 1) c.globalAlpha *= alpha;
          c.fillStyle = 'rgba(0, 0, 0, 0.40)';
          c.beginPath();
          c.ellipse(x + shakeDx, y - 2, size * 0.28 * shScale, 7 * shScale, 0, 0, Math.PI * 2);
          c.fill();

          if (!drawAnimChar(c, sheet, drawRow, frameCol, x + shakeDx, y - bob, size, {
            flip: Boolean(opts.flip), sx: sx * pop, sy: sy * pop, rows,
          })) {
            const fbRow = opts.fallbackRow !== undefined ? opts.fallbackRow : roleRow;
            drawAnimChar(c, cSheet, fbRow, frameCol, x + shakeDx, y - bob, size, {
              flip: Boolean(opts.flip), sx: sx * pop, sy: sy * pop, rows: 8,
            });
          }
          c.restore();

          if (opts.state === 'waiting_decision' || opts.showBang) {
            const bOff = Math.abs(Math.sin(st.elapsed * 5.2)) * 7;
            c.save();
            c.font = 'bold 22px system-ui, sans-serif';
            c.textAlign = 'center';
            c.lineWidth = 4;
            c.strokeStyle = '#1b1410';
            c.strokeText('!', x, y - size - 8 - bOff);
            c.fillStyle = opts.pulseRing === 'urgent' ? '#f87171' : '#fbbf24';
            c.fillText('!', x, y - size - 8 - bOff);
            c.restore();
          }
        },
      });
    };

    // 首辅/秘书（单表 4×3 全套 12 动作同源：待机/行走/端板/挥手×2/跳一跳/引路/开口汇报/记录/端茶/急警，绝不跨表变脸）
    const secSc = worldToScreen(sec.x, sec.y);
    sec.sx = secSc.x; sec.sy = secSc.y;
    const secUnified = Boolean(secSheet?.ready);
    const secOpts = {
      sheet: secUnified ? secSheet : cSheet,
      rows: secUnified ? 3 : 8,
      fallbackRow: 0,
      moving: Boolean(sec._moving),
      walkDist: sec.walkDist,
      selected: !curSel,
      flip: sec.faceLeft,
      hop: sec.hop || 0,
      canCheckTablet: true,
    };
    if (!sec._moving && secUnified) {
      if (sec.mode === 'attention' && curAttn) {
        const g = curAttn.gesture || 'wave';
        secOpts.pulseRing = g === 'urgent' || curAttn.kind === 'question' ? 'urgent' : 'warn';
        secOpts.showBang = g === 'urgent' || curAttn.kind === 'question';
        if (g === 'wave') {
          const wCol = Math.floor(st.elapsed * 3.4) % 2;
          secOpts.customSheet = secSheet;
          secOpts.customRows = 3;
          secOpts.customRow = 1;
          secOpts.customCol = wCol; // wave1 / wave2
          secOpts.customBob = Math.abs(Math.sin(st.elapsed * 4.5)) * 4;
        } else if (g === 'jump') {
          const arc = Math.sin((sec.hop || 0) * Math.PI);
          secOpts.customSheet = secSheet;
          secOpts.customRows = 3;
          secOpts.customRow = 1;
          secOpts.customCol = sec.hop > 0.1 ? 2 : (Math.floor(st.elapsed * 3) % 2);
          secOpts.customBob = arc * 26;
          secOpts.customSy = 1 + (arc - 0.3) * 0.14;
          secOpts.customSx = 1 - (arc - 0.3) * 0.10;
        } else {
          const arc = Math.sin((sec.hop || 0) * Math.PI);
          secOpts.customSheet = secSheet;
          secOpts.customRows = 3;
          secOpts.customRow = sec.hop > 0.15 ? 1 : 2;
          secOpts.customCol = sec.hop > 0.15 ? 2 : 3; // jump / urgent
          secOpts.customBob = arc * 22;
        }
      } else if (sec.mode === 'escort') {
        // 提前在工位前迎候：伸手引导姿势（Row 1 Col 3）
        secOpts.customSheet = secSheet;
        secOpts.customRows = 3;
        secOpts.customRow = 1;
        secOpts.customCol = 3;
        secOpts.customBob = Math.abs(Math.sin(st.elapsed * 3.2)) * 1.5;
      } else if (sec.mode === 'brief' || sec.mode === 'meet_report') {
        const talkAlt = Math.floor(st.elapsed * 2.2) % 2;
        secOpts.customSheet = secSheet;
        secOpts.customRows = 3;
        secOpts.customRow = 2;
        secOpts.customCol = talkAlt; // 0=talk, 1=notes
        secOpts.customBob = Math.abs(Math.sin(st.elapsed * 5)) * 1.6;
      } else if (sec.mode === 'present') {
        secOpts.customSheet = secSheet;
        secOpts.customRows = 3;
        secOpts.customRow = 1;
        secOpts.customCol = 3; // guide
        secOpts.customBob = Math.sin((sec.hop || 0) * Math.PI) * 14;
      } else if (sec.mode === 'thinking') {
        // 思考指令动作：在「专注看平板/托腮深思(Row0 Col3)」与「提笔推演记录(Row2 Col1)」间平滑交替，配轻微思考律动与光环。
        const thinkCycle = st.elapsed % 4.0;
        secOpts.customSheet = secSheet;
        secOpts.customRows = 3;
        if (thinkCycle < 2.2) {
          secOpts.customRow = 0;
          secOpts.customCol = 3; // deep focus / thinking pose
        } else {
          secOpts.customRow = 2;
          secOpts.customCol = 1; // writing notes / analyzing
        }
        secOpts.customSy = 1 + Math.sin(st.elapsed * 3.4) * 0.025;
        secOpts.customSx = 1 - Math.sin(st.elapsed * 3.4) * 0.014;
        secOpts.customBob = Math.max(0, Math.sin(st.elapsed * 3.4)) * 1.4;
        secOpts.pulseRing = 'thinking';
      } else if (sec.mode === 'patrol') {
        secOpts.customSheet = secSheet;
        secOpts.customRows = 3;
        secOpts.customRow = 2;
        secOpts.customCol = 1; // notes
      } else if (sec.mode === 'coffee') {
        secOpts.customSheet = secSheet;
        secOpts.customRows = 3;
        secOpts.customRow = 2;
        secOpts.customCol = 2; // coffee / tea
        secOpts.customSy = 1 + Math.sin(st.elapsed * 2.4) * 0.02;
      }
    } else if (sec.mode === 'attention' && curAttn) {
      secOpts.pulseRing = curAttn.gesture === 'urgent' || curAttn.kind === 'question' ? 'urgent' : 'warn';
      secOpts.showBang = true;
    }
    pushAnimEntity(sec.x, sec.y, 0, 96, secOpts);

    // 橘猫 / 御猫（单表 4×3 全套 12 帧同源：4 帧侧面小跑 + 坐/洗脸/摇尾/熟睡 + 伸懒腰/扑跳/眯眼笑/揣手手，绝不跨表变脸）
    const catSc = worldToScreen(cat.x, cat.y);
    cat.sx = catSc.x; cat.sy = catSc.y;
    const catUnified = Boolean(catSheet?.ready);
    const catOpts = {
      sheet: catUnified ? catSheet : cSheet,
      rows: catUnified ? 3 : 8,
      fallbackRow: 7,
      moving: catMoved,
      walkDist: cat.walkDist,
      sleeping: cat.sleeping,
      hop: cat.hop,
      flip: cat.faceLeft,
    };
    if (catUnified) {
      catOpts.customSheet = catSheet;
      catOpts.customRows = 3;
      if (cat.hop > 0.05) {
        const arc = Math.sin(cat.hop * Math.PI);
        catOpts.customRow = 2;
        catOpts.customCol = 1; // pounce hop
        catOpts.customBob = arc * 22;
        catOpts.customSy = 1 + (arc - 0.3) * 0.14;
        catOpts.customSx = 1 - (arc - 0.3) * 0.10;
      } else if (catMoved) {
        const trotCol = Math.floor((cat.walkDist || 0) / 16) % 4;
        catOpts.customRow = 0; // 侧面 4 帧小跑（原图面朝右，向左自动 flip）
        catOpts.customCol = trotCol;
        catOpts.customBob = (trotCol === 1 || trotCol === 3) ? 2.4 : 0;
        catOpts.customSx = 1.04;
      } else if (cat.sleeping) {
        catOpts.customRow = 1;
        catOpts.customCol = 3; // curled sleep
        const br = Math.sin(st.elapsed * 2.2);
        catOpts.customSy = 1 + br * 0.035;
        catOpts.customSx = 1 - br * 0.025;
      } else if (cat.state === 'groom') {
        catOpts.customRow = 1;
        catOpts.customCol = 1; // groom
        catOpts.customSy = 1 + Math.sin(st.elapsed * 5.2) * 0.03;
      } else if (cat.state === 'wag') {
        catOpts.customRow = 1;
        catOpts.customCol = 2; // happy wag
        catOpts.customBob = Math.abs(Math.sin(st.elapsed * 4)) * 1.8;
      } else if (cat.state === 'stretch') {
        const stretchP = Math.sin(st.elapsed * 2.2) * 0.06;
        catOpts.customRow = 2;
        catOpts.customCol = 0; // yoga stretch
        catOpts.customSx = 1.04 + Math.max(0, stretchP);
        catOpts.customSy = 1 - Math.max(0, stretchP) * 0.7;
      } else if (cat.state === 'blink') {
        catOpts.customRow = 2;
        catOpts.customCol = 2; // happy blink smile
        catOpts.customSy = 1 + Math.sin(st.elapsed * 2.4) * 0.02;
      } else if (cat.state === 'loaf') {
        catOpts.customRow = 2;
        catOpts.customCol = 3; // cozy cat loaf
        catOpts.customSy = 1 + Math.sin(st.elapsed * 2.0) * 0.025;
      } else {
        catOpts.customRow = 1;
        catOpts.customCol = 0; // sit idle
        catOpts.customSy = 1 + Math.sin(st.elapsed * 2.5) * 0.02;
      }
    }
    pushAnimEntity(cat.x, cat.y, catUnified ? 1 : 7, 64, catOpts);

    // Worker 与卫星子工位（严格使用入场锁定的 lockedSprite，同角色 4 帧始终来自同一张精灵表的同一行，绝不中途变脸）
    for (const ent of st.entities.values()) {
      const sc = worldToScreen(ent.x, ent.y);
      ent.sx = sc.x; ent.sy = sc.y;
      const isWorkingSeated = !ent.leaving && !ent._moving && ent.actor.stageState === 'working';
      const isReporting = !ent.leaving && !ent._moving && ent.actor.stageState !== 'working';
      const sp = ent.lockedSprite || {
        sheet: ent.actor.spriteSheet === 'extra' ? 'extra' : 'base',
        row: ent.actor.spriteRow ?? ent.actor.role.spriteIdx,
        fallbackBaseRow: ent.actor.fallbackBaseRow ?? ent.actor.role.spriteIdx,
      };
      const useExtra = sp.sheet === 'extra' && Boolean(exSheet?.ready);
      const workerRow = useExtra ? sp.row : (sp.sheet === 'extra' ? sp.fallbackBaseRow : sp.row);
      pushAnimEntity(ent.x, ent.y, workerRow, 96, {
        sheet: useExtra ? exSheet : cSheet,
        rows: useExtra ? 4 : 8,
        fallbackRow: sp.fallbackBaseRow,
        moving: Boolean(ent._moving),
        walkDist: ent.walkDist,
        working: isWorkingSeated,
        reporting: isReporting,
        state: ent.actor.stageState,
        selected: curSel === ent.actor.key,
        glow: ent.glow,
        alpha: ent.spawnFade ?? 1,
        popScale: ent.spawnFade !== undefined && ent.spawnFade < 1 ? 0.65 + 0.35 * easeOutBack(ent.spawnFade) : 1,
        flip: ent.faceLeft,
        phase: ent.phase,
      });

      if (!ent.leaving && !ent._moving && ent.podIdx >= 0 && ent.actor.subs?.length > 0) {
        const pod = f.pods[ent.podIdx];
        if (pod) {
          const subs = ent.actor.subs;
          const subRects = [];
          subs.forEach((sub, si) => {
            const spot = pod.subSpots[si % pod.subSpots.length];
            const sk = `${ent.actor.key}:${sub.id}`;
            const sAnim = st.subAnims.get(sk);
            const p = sAnim ? sAnim.p : 1;
            const lineP = easeOutCubic(Math.min(1, p / 0.45));
            const padP = p >= 1 ? 1 : easeOutBack(Math.min(1, Math.max(0, (p - 0.10) / 0.45)));
            const deskP = p >= 1 ? 1 : easeOutBack(Math.min(1, Math.max(0, (p - 0.24) / 0.50)));
            const charP = p >= 1 ? 1 : easeOutBack(Math.min(1, Math.max(0, (p - 0.36) / 0.52)));

            const fromX = pod.x + (spot.x < pod.x ? -40 : 40);
            const fromY = pod.deskY - 12;
            const toX = fromX + (spot.x - fromX) * lineP;
            const toY = fromY + (spot.deskY - 10 - fromY) * lineP;
            c.save();
            c.strokeStyle = isEmp ? 'rgba(242, 180, 90, 0.48)' : 'rgba(76, 194, 255, 0.48)';
            c.lineWidth = 1.6;
            c.setLineDash([4, 3]);
            c.lineDashOffset = -st.elapsed * 18;
            c.beginPath();
            c.moveTo(fromX, fromY);
            c.quadraticCurveTo((fromX + toX) * 0.5, Math.min(fromY, toY) - 10, toX, toY);
            c.stroke();
            c.restore();

            if (padP > 0.02) {
              const mw = 58 * padP;
              const mh = 42 * padP;
              const mx0 = spot.x - mw / 2;
              const my0 = spot.deskY - mh + 6;
              c.save();
              c.fillStyle = isEmp ? 'rgba(92, 46, 26, 0.52)' : 'rgba(24, 46, 72, 0.56)';
              traceRoundedRect(c, mx0, my0, mw, mh, 7);
              c.fill();
              c.strokeStyle = isEmp ? 'rgba(242, 180, 90, 0.46)' : 'rgba(76, 194, 255, 0.46)';
              c.lineWidth = 1.25;
              traceRoundedRect(c, mx0 + 0.5, my0 + 0.5, mw - 1, mh - 1, 7);
              c.stroke();
              c.restore();
            }

            if (deskP > 0.02) {
              const deskDrop = p >= 1 ? 0 : (1 - Math.min(1, (p - 0.24) / 0.40)) * -18;
              const deskAlpha = p >= 1 ? 1 : Math.min(1, Math.max(0, (p - 0.24) / 0.22));
              drawList.push({
                depth: spot.deskY,
                draw() {
                  c.fillStyle = `rgba(0, 0, 0, ${(0.26 * deskAlpha).toFixed(3)})`;
                  c.beginPath();
                  c.ellipse(spot.x, spot.deskY - 2, 22 * Math.min(1.1, deskP), 5 * Math.min(1.1, deskP), 0, 0, Math.PI * 2);
                  c.fill();
                  drawPropCell(c, pSheet, 1, spot.x, spot.deskY, 58, {
                    sx: deskP, sy: deskP, dy: deskDrop, alpha: deskAlpha,
                  });
                },
              });
            }

            if (charP > 0.02) {
              const charAlpha = p >= 1 ? 1 : Math.min(1, Math.max(0, (p - 0.36) / 0.20));
              pushAnimEntity(spot.x, spot.y, sub.spriteIdx, 54, {
                working: true,
                selected: curSubKey === sk,
                flip: spot.faceLeft,
                phase: si * 1.4,
                popScale: charP,
                alpha: charAlpha,
              });
            }

            subRects.push({
              id: sub.id,
              subKey: sk,
              parentKey: ent.actor.key,
              name: sub.name,
              label: sub.label || '',
              prompt: sub.prompt || '',
              taskText: sub.taskText || '',
              reply: sub.reply || '',
              model: sub.model || '',
              status: sub.status,
              sessionId: sub.sessionId || null,
              parentSessionId: sub.parentSessionId || ent.actor.sessionId || null,
              mode: sub.mode || 'continuable',
              simulated: Boolean(ent.actor.simulated),
              parentTitle: ent.actor.shortTitle,
              roleName: isEmp ? ent.actor.role.emp : ent.actor.role.mod,
              x: spot.x,
              y: spot.y,
              sx: 0,
              sy: 0,
            });
          });
          st.subRects.set(ent.actor.key, subRects);
        }
      } else {
        st.subRects.delete(ent.actor.key);
      }
    }

    drawList.sort((a, b) => a.depth - b.depth);
    for (const item of drawList) item.draw();

    // 4.6 暖灯光晕、能量球与环境微粒。
    if (tm.lampAlpha > 0) {
      const drawGlow = (gx, gy, rad, col) => {
        const lg = c.createRadialGradient(gx, gy, 4, gx, gy, rad);
        lg.addColorStop(0, col);
        lg.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = lg;
        c.beginPath(); c.arc(gx, gy, rad, 0, Math.PI * 2); c.fill();
      };
      drawGlow(f.centerX - 42, f.audienceDeskY - 48, 150, `rgba(255, 210, 125, ${tm.lampAlpha})`);
      drawGlow(f.relayX || (f.worldW - 150), renderWallBottomY + 10, 115, isEmp ? `rgba(255, 175, 85, ${tm.lampAlpha * 0.8})` : `rgba(72, 180, 255, ${tm.lampAlpha * 0.9})`);
    }

    for (const b of st.beams) {
      const g = c.createRadialGradient(b.x, b.y, 2, b.x, b.y, 26);
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.4, '#4cc2ff'); g.addColorStop(1, 'rgba(76,194,255,0)');
      c.fillStyle = g;
      c.beginPath(); c.arc(b.x, b.y, 26, 0, Math.PI * 2); c.fill();
    }

    for (const p of st.particles) {
      const alpha = Math.max(0, p.life / (p.maxLife || 0.8));
      c.save();
      c.globalAlpha = alpha;
      if (p.kind === 'text') {
        c.font = 'bold 13px ui-monospace, monospace';
        c.textAlign = 'center';
        c.fillStyle = p.color;
        c.fillText(p.text, p.x, p.y);
      } else if (p.kind === 'steam' || p.kind === 'dust') {
        c.fillStyle = p.color;
        const r = p.kind === 'steam' ? 3 + (1 - alpha) * 4 : 2.5;
        c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2); c.fill();
      } else {
        c.fillStyle = p.color;
        c.fillRect(p.x - 2, p.y - 2, 5, 5);
      }
      c.restore();
    }

    c.restore();

    // 4.7 氛围色调、顶部柔光与边缘暗角。
    c.fillStyle = tm.tint;
    c.fillRect(0, 0, vw, vh);
    // 4.7.1 顶部自上而下的柔光带：让墙面与人物上缘吃到一层环境光，避免整幅画面发平。
    const key = c.createLinearGradient(0, 0, 0, vh * 0.55);
    key.addColorStop(0, isEmp ? 'rgba(255, 226, 170, 0.10)' : 'rgba(190, 220, 255, 0.08)');
    key.addColorStop(1, 'rgba(0, 0, 0, 0)');
    c.fillStyle = key;
    c.fillRect(0, 0, vw, vh * 0.55);
    const vig = c.createRadialGradient(vw * 0.5, vh * 0.48, Math.min(vw, vh) * 0.36, vw * 0.5, vh * 0.5, Math.max(vw, vh) * 0.80);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.28)');
    c.fillStyle = vig;
    c.fillRect(0, 0, vw, vh);
    c.restore();

    // 5. 同步高清矢量 DOM 名牌与气泡（读写分离杜绝强制回流 + 先回收子代理 DOM 再删缓存杜绝僵尸节点）。
    if (!hud) return;
    if (!st.hudNodes) st.hudNodes = { sec: null, actors: new Map() };
    const cache = st.hudNodes;

    // 5.1 彻底回收已离场会话挂载在 hud 上的子代理 DOM，再从缓存移除。
    const liveKeys = new Set(curD.actors.map((a) => a.key));
    for (const [k, pair] of [...cache.actors.entries()]) {
      if (liveKeys.has(k)) continue;
      if (pair?.subs) {
        for (const n of pair.subs.values()) n.remove();
        pair.subs.clear();
      }
      cache.actors.delete(k);
    }

    // 5.2 切换紧凑档位 class（变更时标记重新测宽）。
    const showBubbles = st.cam.zoom >= 0.45;
    const isCompactHud = st.cam.zoom < 0.88;
    const isTightHud = st.cam.zoom < 0.68;
    let modeChanged = false;
    if (hud.classList.contains('is-compact') !== isCompactHud) {
      hud.classList.toggle('is-compact', isCompactHud);
      modeChanged = true;
    }
    if (hud.classList.contains('is-tight') !== isTightHud) {
      hud.classList.toggle('is-tight', isTightHud);
      modeChanged = true;
    }
    if (modeChanged) st.hudMeasureDirty = true;

    const ordered = [...curD.actors].sort((a, b) => {
      const ea = st.entities.get(a.key);
      const eb = st.entities.get(b.key);
      return (ea?.sy || 0) - (eb?.sy || 0);
    });

    // 5.3 Pass 1（纯读阶段）：收集/刷新 DOM 引用，并在需要时批量读取 offsetWidth（零 style 写操作，杜绝 layout thrashing）。
    const needMeasure = Boolean(st.hudMeasureDirty) || st.frameNo % 60 === 1;
    st.hudMeasureDirty = false;
    const pairs = [];
    for (const a of ordered) {
      const ent = st.entities.get(a.key);
      if (!ent) continue;
      let pair = cache.actors.get(a.key);
      if (!pair || (pair.tag && !pair.tag.isConnected) || (pair.bub && !pair.bub.isConnected)) {
        pair = {
          tag: hud.querySelector(`[data-iso-actor="${CSS.escape(a.key)}"]`),
          bub: hud.querySelector(`[data-iso-bub="${CSS.escape(a.key)}"]`),
          halfW: 0,
          subs: pair?.subs || new Map(),
        };
        cache.actors.set(a.key, pair);
      }
      if (pair.tag && (!pair.halfW || needMeasure)) {
        pair.halfW = Math.max(36, (pair.tag.offsetWidth || 108) * 0.5);
      }
      pairs.push({ a, ent, pair });
    }

    // 5.4 Pass 2（纯写阶段）：统一执行左右去重叠与坐标写入。
    if (!cache.sec || !cache.sec.isConnected) cache.sec = hud.querySelector('[data-iso="sec"]');
    if (!cache.secBub || !cache.secBub.isConnected) cache.secBub = hud.querySelector('[data-iso="sec-bub"]');
    if (cache.sec) {
      cache.sec.style.left = `${st.sec.sx}px`;
      cache.sec.style.top = `${st.sec.sy + 4}px`;
      if (cache.sec.dataset.placed !== '1') cache.sec.dataset.placed = '1';
    }
    if (cache.secBub) {
      const bubText = curAttn?.message || st.sec.chatter || '';
      if (bubText) {
        if (cache.secBub.dataset.txt !== bubText) {
          cache.secBub.textContent = bubText;
          cache.secBub.dataset.txt = bubText;
        }
        const cls = curAttn
          ? `ng-iso-bub sec-call${curAttn.kind === 'question' || curAttn.gesture === 'urgent' ? ' urgent' : ''}`
          : (st.sec.mode === 'thinking' ? 'ng-iso-bub sec-think' : 'ng-iso-bub sec-chatter');
        if (cache.secBub.className !== cls) cache.secBub.className = cls;
        cache.secBub.dataset.active = '1';
        cache.secBub.style.left = `${st.sec.sx}px`;
        cache.secBub.style.top = `${st.sec.sy - 96 * st.cam.zoom}px`;
        if (cache.secBub.dataset.placed !== '1') cache.secBub.dataset.placed = '1';
      } else {
        cache.secBub.dataset.active = '0';
      }
    }

    const placed = [];
    const deoverlap = (x, y, halfW) => {
      let outX = x;
      for (let pass = 0; pass < 4; pass++) {
        let hit = null;
        for (const p of placed) {
          if (Math.abs(p.y - y) < 16 && Math.abs(p.x - outX) < p.halfW + halfW) { hit = p; break; }
        }
        if (!hit) break;
        outX = hit.x + (outX >= hit.x ? 1 : -1) * (hit.halfW + halfW + 4);
      }
      placed.push({ x: outX, y, halfW });
      return outX;
    };

    for (const { a, ent, pair } of pairs) {
      const isSeated = ent.podIdx >= 0 && !ent.leaving && !ent._moving;
      if (pair.tag) {
        const top = ent.sy + (isSeated ? 38 : 6) * st.cam.zoom;
        pair.tag.style.left = `${deoverlap(ent.sx, top, pair.halfW || 54)}px`;
        pair.tag.style.top = `${top}px`;
        if (pair.tag.dataset.placed !== '1') pair.tag.dataset.placed = '1';
      }
      if (pair.bub) {
        pair.bub.style.display = showBubbles ? 'block' : 'none';
        pair.bub.style.left = `${ent.sx}px`;
        pair.bub.style.top = `${ent.sy - 88 * st.cam.zoom}px`;
        if (pair.bub.dataset.placed !== '1') pair.bub.dataset.placed = '1';
      }

      const subList = st.subRects.get(a.key) || [];
      const subCache = pair.subs || (pair.subs = new Map());
      const liveSubIds = new Set(subList.map((s) => s.id));
      for (const sid of [...subCache.keys()]) {
        if (!liveSubIds.has(sid)) {
          subCache.get(sid)?.remove();
          subCache.delete(sid);
        }
      }
      for (const s of subList) {
        const sc = worldToScreen(s.x, s.y);
        s.sx = sc.x; s.sy = sc.y;
        let node = subCache.get(s.id);
        if (!node || !node.isConnected) {
          node = document.createElement('div');
          node.className = 'ng-iso-subtag';
          node.setAttribute('data-iso-sub', s.id);
          hud.appendChild(node);
          subCache.set(s.id, node);
        }
        const label = (s.name || '?').slice(0, 12);
        const st2 = s.status === 'running' ? 'run' : s.status === 'done' ? 'done' : 'idle';
        const isSubSelected = curSubKey === s.subKey;
        const nextCls = `ng-iso-subtag ${st2}${isSubSelected ? ' selected' : ''}`;
        if (node.dataset.label !== label) { node.textContent = label; node.dataset.label = label; }
        if (node.dataset.cls !== nextCls) { node.dataset.cls = nextCls; node.className = nextCls; }
        node.style.left = `${sc.x}px`;
        node.style.top = `${sc.y + 4}px`;
        const showSubTag = curSel === a.key
          || isSubSelected
          || st.hoveredPropId === `actor:${a.key}`
          || st.hoveredPropId === `sub:${s.id}`;
        node.style.display = showSubTag ? 'block' : 'none';
      }
    }
  };
})();
