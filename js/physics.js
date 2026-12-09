/* =========================================================
 * 布娃娃物理引擎
 * Verlet 粒子 + 距离约束 + 姿态肌肉弹簧
 * 固定步长 1/120（内含 2 次 1/240 子步）+ 渲染插值补帧
 * 受击时肌肉失效 → 惯性击飞 / 倒地 / 翻滚自然发生
 * ======================================================= */
(function (global) {
  'use strict';

  const W = 1280, H = 720, TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const hypot = (x, y) => Math.sqrt(x * x + y * y);
  const rnd = (a, b) => a + Math.random() * (b - a);

  const FALLBACK_MAP = {
    name: '简洁对战平台', desc: '标准平台 · 无陷阱',
    platforms: [{ x: 90, y: 588, w: 1100, h: 132, color: '#e7ecf3' }],
    walls: [], hazards: [], spawns: [{ x: 400, y: 588 }, { x: 880, y: 588 }],
    bounds: { left: -70, right: 1350, top: -320, bottom: 830 },
    background: { top: '#fbfcfe', bottom: '#eef2f7', grid: true }
  };
  // 地图库存在时以注册表为准，保证多张地图与默认图完全一致
  const DEFAULT_MAP = (global.Maps && global.Maps.get('platform')) || FALLBACK_MAP;

  /* ---------------- 几何工具 ---------------- */
  function pointSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = clamp(t, 0, 1);
    const x = ax + dx * t, y = ay + dy * t;
    return { d: hypot(px - x, py - y), x, y, t };
  }
  function segSeg(ax, ay, bx, by, cx, cy, dx, dy) {
    // 相交判定
    const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    if (d1 * d2 < 0 && d3 * d4 < 0) return { d: 0, x: (ax + cx) / 2, y: (ay + cy) / 2 };
    const c1 = pointSeg(ax, ay, cx, cy, dx, dy);
    const c2 = pointSeg(bx, by, cx, cy, dx, dy);
    const c3 = pointSeg(cx, cy, ax, ay, bx, by);
    const c4 = pointSeg(dx, dy, ax, ay, bx, by);
    let best = c1;
    [c2, c3, c4].forEach(c => { if (c.d < best.d) best = c; });
    return best;
  }

  /* ---------------- 碰撞体积 ----------------
   * 旧判定是「武器细线 × 身体细线，距离 < 17」，擦边很难打中，视觉上也像两根针相碰。
   * 现在身体各段按胶囊体（中心线 + 半径）处理，武器按自身重量/长度得到粗细半径，
   * 两者半径相加即为命中容差；再用上一帧武器位置构成扫掠面，防止快速挥击穿过对手。
   * ---------------------------------------- */
  const BODY_SEG_R = [13, 12, 8, 7, 8, 7, 9, 7, 9, 7];   // 对应 SEG_BONES 的 10 段
  const PART_R = [16, 12, 12, 8, 7, 8, 7, 9, 8, 9, 8];   // 11 个粒子的体积半径（角色互挤用）
  const HEAD_R = 15;
  function weaponRadius(w) {
    if (!w) return 14;
    const weight = clamp(w.weight || 4, 1, 10);
    const reach = clamp(w.reach || 110, 60, 200);
    let r = 7 + weight * 1.0 + reach * .045;
    if (w.kind === 'fist') r += 8;                 // 拳套是整只拳头，体积更大
    if (w.kind === 'chain' || w.anim === 'spin') r += 3;   // 链/棍类扫过一片区域
    if (w.block || w.kind === 'shield') r += 5;    // 盾牌是一整面
    return clamp(r, 11, 27);
  }

  /* ---------------- 火柴人 ---------------- */
  const P = { HEAD: 0, CHEST: 1, HIP: 2, ELB_B: 3, HAND_B: 4, ELB_F: 5, HAND_F: 6, KNEE_B: 7, FOOT_B: 8, KNEE_F: 9, FOOT_F: 10 };
  const BONES = [
    [0, 1], [1, 2], [1, 3], [3, 4], [1, 5], [5, 6],
    [2, 7], [7, 8], [2, 9], [9, 10], [0, 2], [1, 9], [1, 7], [3, 9], [5, 6]
  ];
  const SEG_BONES = BONES.slice(0, 10);

  class Fighter {
    constructor(index, opts) {
      this.index = index;
      this.color = opts.color || '#e2513f';
      this.name = opts.name || (index ? '玩家 2' : '玩家 1');
      this.weapon = opts.weapon;
      this.map = opts.map;
      this.facing = index ? -1 : 1;
      this.hp = 100;
      this.armAngle = 0.35;
      this.armVel = 0;
      this.armTarget = 0.35;
      this.pose = 1;          // 1 = 站稳，0 = 完全布娃娃
      this.ragdollTimer = 0;
      this.stunTimer = 0;
      this.hitCd = 0;
      this.combo = 0;
      this.comboTimer = 0;
      this.charge = 0;
      this.spinAccum = 0;
      this.fireCd = 0;
      this.hazardCd = 0;
      this.flying = null;     // 投掷中的武器
      this.grounded = true;
      this.coyote = 0;
      this.restX = opts.x;
      this.jumpCd = 0;
      this.jumpCharge = 0;      // 摇杆上推的蓄力进度 0~1
      this.jumpLatch = false;   // 起跳后需松开上推才能再次蓄力
      this.walkPhase = 0;
      this.crouch = 0;
      this.shieldEnergy = 1;    // 能量盾剩余能量
      this.shieldActive = false;
      this.shieldCd = 0;        // 能量耗尽后的冷却
      this.trail = [];
      this.particles = [];
      this.constraints = [];
      this.controls = {};
      this._segBuf = null;
      this._renderPts = null;
      this._curSeg = null;          // 当前帧武器线段
      this._prevSeg = null;         // 上一帧武器线段（构成扫掠碰撞面）
      this.build(opts.x, opts.y);
    }

    build(x, y) {
      const y0 = y - 72;
      const init = [
        [x, y0 - 46], [x, y0 - 22], [x, y0],
        [x - 20, y0 - 16], [x - 28, y0 + 6],
        [x + 22, y0 - 14], [x + 32, y0 + 2],
        [x - 12, y0 + 34], [x - 16, y0 + 69],
        [x + 12, y0 + 34], [x + 16, y0 + 69]
      ];
      const mass = [1.0, 1.6, 1.8, .8, .7, .8, .7, 1.0, .9, 1.0, .9];
      this.particles = init.map((p, i) => ({
        x: p[0], y: p[1], px: p[0], py: p[1], ix: p[0], iy: p[1],
        fx: 0, fy: 0, r: i === 0 ? 13 : (i === 1 || i === 2 ? 9 : 5), mass: mass[i], ground: false
      }));
      this.constraints = BONES.map(([a, b]) => {
        const pa = this.particles[a], pb = this.particles[b];
        return { a, b, len: hypot(pa.x - pb.x, pa.y - pb.y), k: (a === 0 && b === 2) ? .55 : ((a === 1 && (b === 7 || b === 9)) ? .35 : 1) };
      });
    }

    reset(x, y) {
      this.build(x, y);
      this.hp = 100; this.armAngle = .35; this.armTarget = .35; this.armVel = 0;
      this.pose = 1; this.ragdollTimer = 0; this.stunTimer = 0; this.hitCd = 0;
      this.combo = 0; this.comboTimer = 0; this.charge = 0; this.fireCd = 0;
      this.flying = null; this.trail.length = 0; this.crouch = 0; this.restX = x;
      this.jumpCd = 0; this.jumpCharge = 0; this.jumpLatch = false;
      this.shieldEnergy = 1; this.shieldActive = false; this.shieldCd = 0;
      this._curSeg = null; this._prevSeg = null;   // 换局后不要沿用上一局的武器扫掠面
    }

    capture() { this.particles.forEach(p => { p.ix = p.x; p.iy = p.y; }); }
    px(i) { return this.particles[i].x; }
    py(i) { return this.particles[i].y; }

    bodySegments() {
      const p = this.particles;
      // 复用缓冲，避免每次命中判定都生成 10 个临时数组（移动端 GC 抖动的主要来源）
      if (!this._segBuf) this._segBuf = SEG_BONES.map(() => [0, 0, 0, 0]);
      SEG_BONES.forEach((b, i) => {
        const a = p[b[0]], c = p[b[1]], s = this._segBuf[i];
        s[0] = a.x; s[1] = a.y; s[2] = c.x; s[3] = c.y;
      });
      return this._segBuf;
    }

    center() {
      const p = this.particles[P.CHEST];
      return { x: p.x, y: p.y };
    }

    weaponSegment() {
      const hand = this.particles[P.HAND_F], elb = this.particles[P.ELB_F];
      const w = this.weapon;
      let dx = hand.x - elb.x, dy = hand.y - elb.y;
      const l = hypot(dx, dy) || 1; dx /= l; dy /= l;
      let reach = Weapons.effReach(w);
      const radius = this.controls.radius || 0;
      if (w.kind === 'chain' || w.radiusPower) reach *= (0.72 + radius * 0.62);
      if (w.kind === 'thrust') {
        const ext = clamp(Math.abs(this.armVel) * 1.4, 0, 26);
        reach += ext;
      }
      return { ax: hand.x, ay: hand.y, bx: hand.x + dx * reach, by: hand.y + dy * reach, dx, dy, reach };
    }

    addVel(i, vx, vy, subDt) {
      const p = this.particles[i];
      p.px -= vx * subDt; p.py -= vy * subDt;
    }

    takeHit(opts) {
      const { x, y, vx, vy, damage, power, stun, attackerIndex, pull } = opts;
      const w = this.weapon;
      let block = 0;
      if (w.block && this.pose > .55) {
        const fromFront = (vx > 0 ? -1 : 1) === this.facing || Math.abs(vx) < 60;
        if (fromFront) block = w.block;
      }
      // 能量盾：大幅减伤、减击退，命中时额外消耗能量；盾不破则不会完全散架
      const shield = this.shieldActive;
      const mult = (1 - block * .82) * (shield ? .12 : 1);
      const dmg = damage * mult;
      this.hp = Math.max(0, this.hp - dmg);
      if (shield) this.shieldEnergy = Math.max(0, this.shieldEnergy - .09 - power * .06);
      this.comboTimer = 1.3;
      const spin = clamp(vx / 420, -1.6, 1.6);
      const base = pull ? { x: -vx * .55, y: vy * .35 - 90 } : { x: vx, y: vy - 120 - power * 90 };
      // 冲量按距离衰减 → 近命中点飞得更快，产生自然旋转/翻滚
      this.particles.forEach((p, i) => {
        const d = hypot(p.x - x, p.y - y);
        const f = .38 + .62 * Math.exp(-d / 105);
        this.addVel(i, base.x * f * mult + (i === P.HEAD ? spin * 55 * mult : 0), base.y * f * mult + (i === P.FOOT_B || i === P.FOOT_F ? -spin * 40 * mult : 0), this._subDt || 1 / 240);
      });
      /* 僵直控制：受击瞬间照样「散架」被击飞，但恢复很快。
         冲量（上面的 addVel）完全不变，因此击飞、空中旋转、倒地翻滚都保留，
         只是不再长时间定住不动、按什么键都没反应。 */
      this.pose = shield ? Math.min(this.pose, .82) : Math.min(this.pose, .16);
      this.ragdollTimer = shield ? .07 : (0.12 + power * .18 + (stun || 0) * .32);
      this.stunTimer = shield ? 0 : (stun || 0) * .35;
      return { blocked: block > .5 || shield, shielded: shield, damage: dmg };
    }
  }

  /* ---------------- 对战世界 ---------------- */
  class Duel {
    constructor(map, opts) {
      this.map = map || DEFAULT_MAP;
      this.opts = Object.assign({ trail: false, hpBar: true, mirror: false }, opts);
      this.fighters = [];
      this.projectiles = [];
      this.effects = [];
      this.time = 0;
      this.hitStop = 0;
      this.shake = 0;
      this.winner = -1;
      this.reason = '';
      this.subDt = 1 / 240;
      this.timeScale = 1;
      this.iterations = 6;        // 约束迭代次数，低性能设备自动降到 4
      this._backdrop = null;
      this._mapLayer = null;
      this.solids = [];
      this.reset(this.opts);
    }

    reset(opts) {
      if (opts) this.opts = Object.assign(this.opts, opts);
      const m = this.map;
      // 静态图层只在换图时重建一帧，之后每帧只做一次 drawImage
      this._backdrop = null; this._mapLayer = null;
      this.solids = (m.platforms || []).concat(m.walls || []);
      const sp = m.spawns || DEFAULT_MAP.spawns;
      const colors = this.opts.colors || ['#e2513f', '#2f6fd0'];
      const weapons = this.opts.weapons || [Weapons.get('dao'), Weapons.get('dao')];
      const names = this.opts.names || ['玩家 1', '玩家 2'];
      let p1 = sp[0] || { x: 400, y: 588 }, p2 = sp[1] || { x: 880, y: 588 };
      if (this.opts.mirror) { const t = p1; p1 = p2; p2 = t; }
      if (!this.fighters.length) {
        this.fighters = [
          new Fighter(0, { x: p1.x, y: p1.y, color: colors[0], weapon: weapons[0], name: names[0], map: m }),
          new Fighter(1, { x: p2.x, y: p2.y, color: colors[1], weapon: weapons[1], name: names[1], map: m })
        ];
      } else {
        this.fighters[0].color = colors[0]; this.fighters[0].weapon = weapons[0]; this.fighters[0].name = names[0];
        this.fighters[1].color = colors[1]; this.fighters[1].weapon = weapons[1]; this.fighters[1].name = names[1];
        this.fighters[0].reset(p1.x, p1.y);
        this.fighters[1].reset(p2.x, p2.y);
      }
      this.projectiles.length = 0;
      this.effects.length = 0;
      this.time = 0; this.hitStop = 0; this.shake = 0;
      this.winner = -1; this.reason = '';
      this.fighters[0].facing = this.opts.mirror ? -1 : 1;
      this.fighters[1].facing = this.opts.mirror ? 1 : -1;
    }

    /* ---- 主更新 ---- */
    update(dt, controls) {
      if (this.winner >= 0) { this.time += dt; this.updateEffects(dt); return; }
      if (this.hitStop > 0) { this.hitStop -= dt; this.updateEffects(dt); return; }
      // 镜像模式：站位对调 + 左右移动与挥臂方向左右镜像
      const cs = this.opts.mirror
        ? controls.map(c => c ? Object.assign({}, c, { mx: -(c.mx || 0), armAngle: -(c.armAngle == null ? .35 : c.armAngle) }) : c)
        : controls;
      const sub = 2, h = dt / sub;
      this.subDt = h;
      for (let s = 0; s < sub; s++) {
        this.fighters.forEach((f, i) => {
          f.capture();
          f._subDt = h;
          f.controls = cs[i] || {};
          this.prepareFighter(f, dt / sub, h);
        });
        for (let k = 0; k < this.iterations; k++) {
          this.fighters.forEach(f => this.solve(f));
          this.fighters.forEach(f => this.collide(f, h));
        }
        this.fighters.forEach((f, i) => this.postFighter(f, cs[i] || {}, h));
        this.resolveBodies();       // 角色之间也有体积，近身不再互相穿模
      }
      this.projectiles.forEach(p => this.updateProjectile(p, dt));
      this.projectiles = this.projectiles.filter(p => p.life > 0);
      this.checkHits(dt, cs);
      this.checkOutcome();
      this.updateEffects(dt);
      this.time += dt;
      this.shake *= Math.pow(.02, dt);
      if (this.opts.trail) {
        this.fighters.forEach(f => {
          const c = f.center();
          f.trail.push({ x: c.x, y: c.y, a: 1 });
          if (f.trail.length > 34) f.trail.shift();
          f.trail.forEach(t => t.a *= .965);
        });
      }
    }

    prepareFighter(f, dt, h) {
      const c = f.controls, w = f.weapon, p = f.particles;
      f.hitCd = Math.max(0, f.hitCd - dt);
      f.fireCd = Math.max(0, f.fireCd - dt);
      f.jumpCd = Math.max(0, f.jumpCd - dt);
      f.hazardCd = Math.max(0, f.hazardCd - dt);
      f.comboTimer = Math.max(0, f.comboTimer - dt);
      if (f.comboTimer <= 0) f.combo = 0;
      f.stunTimer = Math.max(0, f.stunTimer - dt);
      // 姿态恢复明显加快：失衡期间也在找回站姿，倒地后能很快重新投入操作
      if (f.ragdollTimer > 0) {
        f.ragdollTimer -= dt;
        f.pose = Math.min(1, f.pose + dt * 1.25);
      } else {
        f.pose = Math.min(1, f.pose + dt * 3.2);
      }

      // 朝向（对方在左则朝左）
      const other = this.fighters[1 - f.index];
      if (other && f.pose > .25) {
        const want = (other.center().x >= f.center().x) ? 1 : -1;
        if (want !== f.facing) f.facing = want;
      }

      // 手臂角度：摇杆转圈 → 目标角（连续未折叠），弹簧追随产生角速度
      const target = (c.armAngle == null) ? f.armTarget : c.armAngle;
      f.armTarget = target;
      const maxOmega = 19 * Weapons.swingFactor(w);
      const diff = clamp(target - f.armAngle, -3.2, 3.2);
      const wantOmega = clamp(diff * 12, -maxOmega, maxOmega);
      f.armVel = lerp(f.armVel, wantOmega, clamp(dt * 26, 0, 1));
      f.armAngle += f.armVel * dt;
      f.spinPower = clamp(Math.abs(f.armVel) / 13, 0, 1.45);

      // 蓄力 / 发射
      const spin = c.spin || 0;
      if (w.charge || w.kind === 'ranged' || w.kind === 'magic' || w.kind === 'throw' || w.throwable) {
        if (spin > .22) f.charge = Math.min(1, f.charge + dt * (0.85 + spin * .75));
        else if (f.charge > .18) {
          this.fire(f, f.charge);
          f.charge = 0;
        }
        if (w.projectile === 'pulse' && spin > .28 && f.fireCd <= 0) {
          this.spawnProjectile(f, 'pulse', .55 + spin * .35);
          f.fireCd = w.fireRate || .16;
        }
        if (w.projectile === 'arc' && spin > .32 && f.fireCd <= 0) {
          this.spawnProjectile(f, 'arc', .6);
          f.fireCd = .3;
        }
      }

      // 姿态控制：完全失衡也保留最低 14% 控制力，眩晕只降到 65%，
      // 不再出现「被打一下就整个人定住、推摇杆没反应」的大僵直。
      const strength = clamp(f.pose, .14, 1) * (f.stunTimer > 0 ? .65 : 1);
      const gY = this.groundAt(f, p[P.HIP].x);
      f.grounded = this.isGrounded(f);
      if (f.grounded) f.coyote = .13; else f.coyote = Math.max(0, (f.coyote || 0) - dt);

      /* 能量盾：摇杆下拉开启，能量随时间消耗 → 护盾半径逐渐缩小；
         能量耗尽进入冷却，松开后缓慢回能。开盾时压低重心、移动变慢。 */
      f.shieldCd = Math.max(0, f.shieldCd - dt);
      const wantShield = !!c.shield && !c.up && f.pose > .35 &&
        f.shieldEnergy > .02 && f.shieldCd <= 0 && strength > .3;
      f.shieldActive = wantShield;
      if (wantShield) {
        f.shieldEnergy = Math.max(0, f.shieldEnergy - dt * .40);
        if (f.shieldEnergy <= .005) { f.shieldActive = false; f.shieldCd = 1.1; }
      } else {
        f.shieldEnergy = Math.min(1, f.shieldEnergy + dt * .24);
      }
      const brace = f.shieldActive ? .55 : 0;
      f.crouch = lerp(f.crouch, Math.min(1, (c.crouch ? 1 : 0) + brace) * f.pose, clamp(dt * 12, 0, 1));
      const standH = 72 - f.crouch * 25;
      const hipY = gY - standH;
      // 腾空时站姿锚点跟随身体，不再被地面高度「拽回去」，跳跃才有真实抛物线
      const airborne = !f.grounded;
      // 腾空时大幅降低肌肉阻尼（约 22%），否则腿部弹簧会把起跳速度瞬间吃掉，
      // 同时也让被击飞后的空中姿态更接近真实惯性。
      const dampK = airborne ? .22 : 1;
      const anchorY = airborne ? p[P.HIP].y : hipY;
      const footY = airborne ? anchorY + 64 : gY - 3;
      const mx = clamp(c.mx || 0, -1, 1);
      const my = clamp(c.my || 0, -1, 1);

      // 移动：整体速度伺服（模拟脚与地面的推进摩擦，全身协同不塌姿态）
      const velX = (p[P.HIP].x - p[P.HIP].px) / h;
      const speedCap = 290 * (1 - f.crouch * .42) * (f.shieldActive ? .58 : 1);
      const wantVx = mx * speedCap * strength;
      const dv = (wantVx - velX) * clamp(h * 9, 0, 1) * strength;
      p.forEach((q, i) => f.addVel(i, dv, 0, h));
      // 静止时的站位保持：按质心速度整体阻尼，抵消挥臂内力与地面摩擦造成的缓慢「溜冰」
      const idle = Math.abs(mx) < .02;
      // 被击飞 / 失衡时重置站位锚点，恢复站姿后才重新锁定，避免把人「拉回原地」
      if (!idle || f.pose < .55) f.restX = p[P.HIP].x;
      if (idle && f.grounded && strength > .5) {
        let sv = 0, sm = 0;
        p.forEach(q => { sv += (q.x - q.px) / h * q.mass; sm += q.mass; });
        const comVx = sv / sm;
        const want = clamp(((f.restX == null ? p[P.HIP].x : f.restX) - p[P.HIP].x) * 7, -55, 55);
        const hold = (want - comVx) * clamp(h * 13, 0, .5);
        p.forEach((q, i) => f.addVel(i, hold, 0, h));
      }
      f.walkPhase += Math.abs(velX) * dt * .035;

      /* 蓄力跳：摇杆上推 → 蓄力条满（约 0.55 秒）自动起跳；
         起跳速度设硬上限，跳不高、也不允许连按变成兔子跳。 */
      const up = !!c.up && !c.shield;
      if (!up) f.jumpLatch = false;
      const canJump = (f.grounded || f.coyote > 0) && f.jumpCd <= 0 && strength > .35;
      if (up && !f.jumpLatch && canJump) {
        f.jumpCharge = Math.min(1, f.jumpCharge + dt / .55);
        if (f.jumpCharge >= 1) { this.doJump(f, mx, h); f.jumpCharge = 0; f.jumpLatch = true; }
      } else {
        f.jumpCharge = Math.max(0, f.jumpCharge - dt * (up ? 2.4 : 3.6));
      }
      // 键盘 / AI 的即时跳同样受高度上限约束
      if (c.jump && canJump) { this.doJump(f, mx, h); f.jumpCharge = 0; f.jumpLatch = true; }

      // 姿态弹簧：躯干/腿锚定世界站姿（借地面反力撑起身体）；
      // 手臂弹簧额外把反作用力分摊给躯干与髋部 → 挥臂是内力，不会把自己当推进器。
      const crouchLean = f.crouch * 8;
      const hip = p[P.HIP], chest = p[P.CHEST];
      const spring = (i, tx, ty, stiff, damp, react) => {
        const q = p[i];
        const vx = (q.x - q.px) / h, vy = (q.y - q.py) / h;
        const fx = (stiff * (tx - q.x) - damp * dampK * vx) * strength * q.mass;
        const fy = (stiff * (ty - q.y) - damp * dampK * vy) * strength * q.mass;
        q.fx += fx; q.fy += fy;
        const r = react == null ? 1 : react;
        if (i !== P.HIP) {
          hip.fx -= fx * r * .5; hip.fy -= fy * r * .5;
          chest.fx -= fx * r * .5; chest.fy -= fy * r * .5;
        }
      };
      // 髋部：垂直方向锚定站高，水平方向只做轻微阻尼（不抵抗走位）
      const hvx = (hip.x - hip.px) / h, hvy = (hip.y - hip.py) / h;
      hip.fx += (-1.6 * hvx * dampK) * strength * hip.mass;
      hip.fy += (airborne ? -1.5 * hvy * dampK : 330 * (hipY - hip.y) - 24 * hvy) * strength * hip.mass;
      spring(P.CHEST, hip.x + crouchLean * f.facing, anchorY - 24 + f.crouch * 8, 210, airborne ? 16 : 20);
      spring(P.HEAD, chest.x + 3 * f.facing, chest.y - 25 + f.crouch * 4, 165, 18);

      // 腿：以固定站高为锚点，避免身体自己塌腰
      const step = idle ? 0 : Math.sin(f.walkPhase) * Math.min(28, Math.abs(velX) * .09);
      const legTargets = [
        [P.FOOT_B, P.KNEE_B, hip.x - 17 - step, footY],
        [P.FOOT_F, P.KNEE_F, hip.x + 17 + step, footY]
      ];
      legTargets.forEach(([fi, ki, tx, ty]) => {
        spring(fi, tx, ty, 215, airborne ? 16 : 21);
        spring(ki, (hip.x + tx) / 2 + 5 * f.facing, anchorY + 33, 150, 17);
      });

      // 后手自然下垂
      spring(P.HAND_B, chest.x - 26 * f.facing, chest.y + 24, 90, 14, 1);
      spring(P.ELB_B, chest.x - 22 * f.facing, chest.y + 6, 95, 14, 1);

      // 武器手：绕胸腔按手臂角度旋转
      const dirX = f.facing * Math.cos(f.armAngle), dirY = Math.sin(f.armAngle);
      const armLen = 52;
      spring(P.HAND_F, chest.x + dirX * armLen, chest.y + dirY * armLen, 270, 23, 1);
      spring(P.ELB_F, chest.x + dirX * 28 - dirY * 8, chest.y + dirY * 28 + dirX * 8, 250, 22, 1);

      // 重力 + 力清零
      p.forEach(q => {
        q.fy += 1550 * q.mass;
        q.ax = q.fx / q.mass; q.ay = q.fy / q.mass;
        q.fx = 0; q.fy = 0;
        const vx = (q.x - q.px) * .999, vy = (q.y - q.py) * .999;
        q.px = q.x; q.py = q.y;
        q.x += vx + q.ax * h * h;
        q.y += vy + q.ay * h * h;
      });
      void my;
    }

    doJump(f, mx, h) {
      const p = f.particles;
      const jumpV = 700 * (1 - f.crouch * .12);   // 蓄力跳也只是一记小跳
      [P.HIP, P.CHEST, P.HEAD, P.KNEE_B, P.KNEE_F, P.FOOT_B, P.FOOT_F]
        .forEach(i => f.addVel(i, mx * 55, -jumpV * (i === P.HIP ? 1 : .86), h));
      // 硬上限：起跳瞬间任何节点上升速度不超过 720px/s，杜绝叠加冲量「跳太高」
      const cap = -720 * h;
      p.forEach(q => { if (q.y - q.py < cap) q.py = q.y - cap; });
      f.jumpCd = .34;
      this.puff(p[P.FOOT_F].x, p[P.FOOT_F].y, 5);
    }

    solve(f) {
      const p = f.particles;
      f.constraints.forEach(c => {
        const a = p[c.a], b = p[c.b];
        let dx = b.x - a.x, dy = b.y - a.y;
        const d = hypot(dx, dy) || .001;
        const corr = (d - c.len) / d * .5 * c.k;
        const wa = 1 / a.mass, wb = 1 / b.mass, tot = wa + wb;
        dx *= corr; dy *= corr;
        a.x += dx * (wa / tot) * 2; a.y += dy * (wa / tot) * 2;
        b.x -= dx * (wb / tot) * 2; b.y -= dy * (wb / tot) * 2;
      });
    }

    groundAt(f, x) {
      // 只取「脚下方」最近的平台顶面；多层地图里高台不能把地面上的角色往上拽
      const footY = f ? (f.particles[P.FOOT_B].y + f.particles[P.FOOT_F].y) * .5 + 10 : H;
      let best = H + 200;
      (this.map.platforms || []).forEach(r => {
        if (x > r.x - 8 && x < r.x + r.w + 8 && r.y >= footY - 34 && r.y < best) best = r.y;
      });
      return best;
    }

    isGrounded(f) {
      const parts = [f.particles[P.FOOT_B], f.particles[P.FOOT_F]];
      return parts.some(p => {
        const risingFast = (p.y - p.py) < -0.5;   // 正在起跳 / 被击飞上升
        return !risingFast && (this.map.platforms || []).some(r =>
          p.x > r.x - 12 && p.x < r.x + r.w + 12 &&
          p.y >= r.y - p.r - 13 && p.y <= r.y + 12);
      });
    }

    collide(f, h) {
      const p = f.particles;
      // 墙体只参与碰撞、不参与站高判定（groundAt 仍只看 platforms）
      const plats = this.solids.length ? this.solids : (this.map.platforms || []);
      p.forEach(q => {
        q.ground = false;
        plats.forEach(r => {
          if (q.x > r.x - q.r && q.x < r.x + r.w + q.r && q.y > r.y - q.r && q.y < r.y + r.h + q.r) {
            const fromTop = q.py <= r.y - q.r + 3;
            const fromLeft = q.px <= r.x - q.r + 2;
            const fromRight = q.px >= r.x + r.w + q.r - 2;
            if (fromTop) {
              const vyStep = q.y - q.py;           // 本子步的竖直位移
              q.y = r.y - q.r;
              if (vyStep > 0) {                    // 只有向下砸地才反弹/摩擦
                q.py = q.y + vyStep * .16;
                q.px = q.x - (q.x - q.px) * (f.pose > .5 ? .986 : .977);
              }                                   // 向上起跳时保留速度，不被地面吸住
              q.ground = true;
            } else if (fromLeft) { q.x = r.x - q.r; q.px = q.x + (q.x - q.px) * .2; }
            else if (fromRight) { q.x = r.x + r.w + q.r; q.px = q.x + (q.x - q.px) * .2; }
            else { q.y = r.y + r.h + q.r; q.py = q.y; }
          }
        });
      });

      // 全封闭场地：四面硬墙反弹，任何人都不可能出界
      const bd = this.map.bounds;
      if (bd && bd.closed) {
        p.forEach(q => {
          const vx = q.x - q.px, vy = q.y - q.py;
          if (q.x < bd.left + q.r) { q.x = bd.left + q.r; q.px = q.x - Math.abs(vx) * .18; }
          else if (q.x > bd.right - q.r) { q.x = bd.right - q.r; q.px = q.x + Math.abs(vx) * .18; }
          if (q.y < bd.top + q.r) { q.y = bd.top + q.r; q.py = q.y - Math.abs(vy) * .18; }
          else if (q.y > bd.bottom - q.r) { q.y = bd.bottom - q.r; q.py = q.y + Math.abs(vy) * .18; }
        });
      }

      // 陷阱
      (this.map.hazards || []).forEach(hz => {
        if (f.hazardCd > 0) return;
        const hit = p.some(q => q.x > hz.x && q.x < hz.x + hz.w && q.y > hz.y && q.y < hz.y + hz.h);
        if (hit) {
          const power = hz.power || 1;
          p.forEach((q, i) => f.addVel(i, (hz.push || 0) * power, -(220 + 90 * power), h));
          f.hp = Math.max(0, f.hp - 7 * power);
          f.ragdollTimer = .22; f.pose = Math.min(f.pose, .22); f.hazardCd = .8;
          this.spark(p[P.HIP].x, p[P.HIP].y, '#e2993f', 10);
        }
      });
    }

    /** 角色之间的软体积分离：只修正位置（同步修正 px/py 以免凭空产生速度），
     *  让两个火柴人贴身时有肉感、不会互相穿过去，又不破坏 ragdoll 惯性。 */
    resolveBodies() {
      const pa = this.fighters[0].particles, pb = this.fighters[1].particles;
      for (let i = 0; i < pa.length; i++) {
        const q = pa[i], ra = PART_R[i];
        for (let j = 0; j < pb.length; j++) {
          const r = pb[j], min = (ra + PART_R[j]) * .82;
          const dx = r.x - q.x, dy = r.y - q.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= min * min || d2 < 1e-6) continue;
          const d = Math.sqrt(d2), push = (min - d) * .26;
          const ux = dx / d * push, uy = dy / d * push;
          const wa = r.mass / (q.mass + r.mass), wb = q.mass / (q.mass + r.mass);
          q.x -= ux * wa; q.y -= uy * wa; q.px -= ux * wa; q.py -= uy * wa;
          r.x += ux * wb; r.y += uy * wb; r.px += ux * wb; r.py += uy * wb;
        }
      }
    }

    postFighter(f, c, h) {
      // 出界判定放在 checkOutcome；这里处理飞回的武器
      if (f.flying) {
        const fl = f.flying;
        fl.t += h;
        const returning = fl.t > fl.maxT || fl.bounces <= 0;
        if (returning) {
          const hand = f.particles[P.HAND_F];
          fl.x = lerp(fl.x, hand.x, .14);
          fl.y = lerp(fl.y, hand.y, .14);
          if (hypot(fl.x - hand.x, fl.y - hand.y) < 24) { f.flying = null; }
        }
      }
      void c;
    }

    /* ---- 攻击判定 ---- */
    fire(f, power) {
      const w = f.weapon;
      if (w.kind === 'throw' || w.throwable) {
        if (f.flying) return;
        const seg = f.weaponSegment();
        f.flying = { x: seg.bx, y: seg.ay, t: 0, maxT: .75 + power * .55, bounces: w.bounce || 1 };
        const type = w.throwable ? 'shield' : 'hammer';
        this.spawnProjectile(f, type, 1 + power, { returning: w.returns !== false, owner: f.index, bounces: w.bounce || 1 });
        this.spark(seg.bx, seg.ay, '#8fd8ff', 8);
      } else if (w.projectile === 'arrow') {
        this.spawnProjectile(f, 'arrow', power);
      } else if (w.projectile === 'arc') {
        this.spawnProjectile(f, 'arc', power);
      } else if (w.projectile === 'pulse') {
        this.spawnProjectile(f, 'pulse', power);
      }
    }

    spawnProjectile(f, type, power, extra) {
      const seg = f.weaponSegment();
      const dir = f.facing;
      const w = f.weapon;
      let speed = 620 + power * 380;
      if (type === 'pulse') speed = 760;
      if (type === 'arc') speed = 480 + power * 180;
      if (type === 'hammer' || type === 'shield') speed = 560 + power * 320;
      const p = Object.assign({
        type, x: seg.bx, y: seg.by, prevX: seg.bx, prevY: seg.by, vx: dir * speed, vy: -rnd(8, 40),
        life: type === 'arc' ? .85 : 1.65, power, owner: f.index,
        damage: w.damage * (.55 + power * .85),
        knock: w.knock * (.55 + power * .75), r: type === 'arc' ? 28 : 15,
        hitSet: new Set(), returning: false, bounces: 0, t: 0, angle: 0
      }, extra || {});
      this.projectiles.push(p);
      return p;
    }

    updateProjectile(p, dt) {
      p.prevX = p.x; p.prevY = p.y;
      p.t += dt; p.life -= dt;
      if (p.type !== 'pulse' && p.type !== 'arc') p.vy += 380 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.angle = Math.atan2(p.vy, p.vx);
      if (p.returning && (p.t > .7 || p.bounces <= 0)) {
        const hand = this.fighters[p.owner].particles[P.HAND_F];
        const dx = hand.x - p.x, dy = hand.y - p.y, d = hypot(dx, dy);
        p.vx = lerp(p.vx, dx / Math.max(d, 1) * 900, .12);
        p.vy = lerp(p.vy, dy / Math.max(d, 1) * 900, .12);
        if (d < 26) { p.life = 0; this.fighters[p.owner].flying = null; }
      }
      // 地面 / 平台反弹
      this.solids.forEach(r => {
        if (p.bounces > 0 && p.x > r.x && p.x < r.x + r.w && p.y > r.y - p.r && p.y < r.y + 8) {
          p.y = r.y - p.r; p.vy = -Math.abs(p.vy) * .64; p.vx *= .88; p.bounces--;
          this.spark(p.x, p.y, '#9fc4e8', 5);
        }
      });
      const b = this.map.bounds;
      if (b && b.closed) {
        // 全封闭场地：弹道撞墙反弹，而不是消失
        if (p.x < b.left + p.r) { p.x = b.left + p.r; p.vx = Math.abs(p.vx) * .7; }
        else if (p.x > b.right - p.r) { p.x = b.right - p.r; p.vx = -Math.abs(p.vx) * .7; }
        if (p.y < b.top + p.r) { p.y = b.top + p.r; p.vy = Math.abs(p.vy) * .7; }
        else if (p.y > b.bottom - p.r) { p.y = b.bottom - p.r; p.vy = -Math.abs(p.vy) * .7; }
      } else if (b && (p.x < b.left - 60 || p.x > b.right + 60 || p.y > b.bottom + 60)) {
        p.life = 0;
      }
    }

    checkHits(dt, controls) {
      const [a, b] = this.fighters;
      // 每帧记录武器线段；「上一帧 → 当前帧」构成扫掠面，快速挥击不会从对手身上穿过去
      this.fighters.forEach(f => {
        const s = f.weaponSegment();
        const cur = { ax: s.ax, ay: s.ay, bx: s.bx, by: s.by, dx: s.dx, dy: s.dy, reach: s.reach };
        f._prevSeg = f._curSeg || cur;
        f._curSeg = cur;
      });

      // 近战：武器胶囊 × 身体胶囊，并覆盖这一帧扫过的四边形
      [[a, b], [b, a]].forEach(([att, def]) => {
        if (att.hitCd > 0 || att.pose < .12) return;
        const w = att.weapon;
        const power = clamp(Math.max(att.spinPower || 0, (controls[att.index].spin || 0)) , 0, 1.5);
        if (power < .12) return;
        const seg = att._curSeg, prev = att._prevSeg;
        const wr = weaponRadius(w);
        const swings = [
          [seg.ax, seg.ay, seg.bx, seg.by],
          [prev.ax, prev.ay, prev.bx, prev.by],
          [prev.ax, prev.ay, seg.bx, seg.by],
          [seg.ax, seg.ay, prev.bx, prev.by]
        ];
        const defSegs = def.bodySegments();
        const hx = def.px(P.HEAD), hy = def.py(P.HEAD);
        let best = null;
        const consider = (d, radius, x, y) => {
          const gap = d - radius;
          if (!best || gap < best.gap) best = { d, gap, x, y };
        };
        swings.forEach(sw => {
          defSegs.forEach((s, si) => {
            const q = segSeg(sw[0], sw[1], sw[2], sw[3], s[0], s[1], s[2], s[3]);
            consider(q.d, BODY_SEG_R[si] + wr, q.x, q.y);
          });
          const qh = pointSeg(hx, hy, sw[0], sw[1], sw[2], sw[3]);
          consider(qh.d, HEAD_R + wr, hx, hy);
        });
        if (!best || best.gap > 0) return;

        // 命中速度：手臂角速度 + 手腕线速度
        const hand = att.particles[P.HAND_F];
        const hvx = (hand.x - hand.px) / this.subDt, hvy = (hand.y - hand.py) / this.subDt;
        const tipV = Math.abs(att.armVel) * seg.reach * .55 + hypot(hvx, hvy) * .35;
        const impact = clamp(tipV / 720, .18, 1.65) * (0.55 + power * .75);
        const knockBase = 200 + w.knock * 42;
        let vx = Math.sign(seg.dx || att.facing) * knockBase * impact * Weapons.knockFactor(w);
        let vy = -100 * impact - w.knock * 12;
        const pull = (w.kind === 'grab');
        if (pull) vx = (att.center().x - def.center().x) * 3.4;
        const dmg = w.damage * (.42 + impact * .95) * (1 + Math.min(att.combo, 4) * .06);
        const res = def.takeHit({ x: best.x, y: best.y, vx, vy, damage: dmg, power: impact, stun: w.stun || 0, attackerIndex: att.index, pull });
        att.combo++; att.comboTimer = 1.3;
        att.hitCd = clamp(.24 + w.weight * .022, .22, .52);
        this.hitStop = Math.min(.045, .012 + impact * .026);   // 命中停顿缩短，减少「卡一下」的僵直感
        this.shake = Math.min(9, 2 + impact * 6);
        this.spark(best.x, best.y, res.shielded ? '#4fa8e8' : (res.blocked ? '#9fb6d0' : att.color),
          res.shielded || res.blocked ? 6 : Math.round(5 + impact * 9));
        this.ring(best.x, best.y, res.shielded ? impact * .45 : impact);
        if (res.blocked) this.puff(best.x, best.y, 3);
      });

      // 弹道：弹丸有体积，并用「上一帧位置 → 当前位置」的线段做扫掠判定，
      // 高速飞行的箭矢 / 能量球不会从两帧之间漏过去。
      this.projectiles.forEach(p => {
        if (p.life <= 0) return;
        const def = this.fighters[1 - p.owner];
        if (!def || p.hitSet.has('hit' + def.index)) return;
        const segs = def.bodySegments();
        const px0 = p.prevX == null ? p.x : p.prevX;
        const py0 = p.prevY == null ? p.y : p.prevY;
        const hx = def.px(P.HEAD), hy = def.py(P.HEAD);
        let best = null;
        const consider = (d, radius, x, y) => {
          const gap = d - radius;
          if (!best || gap < best.gap) best = { gap, x, y };
        };
        segs.forEach((s, si) => {
          const q = segSeg(px0, py0, p.x, p.y, s[0], s[1], s[2], s[3]);
          consider(q.d, BODY_SEG_R[si] + p.r, q.x, q.y);
        });
        consider(pointSeg(hx, hy, px0, py0, p.x, p.y).d, HEAD_R + p.r, hx, hy);
        if (best && best.gap < 0) {
          p.hitSet.add('hit' + def.index);
          if (def.shieldActive) {
            // 能量盾把弹道弹回去：不受伤，只消耗少量能量
            def.shieldEnergy = Math.max(0, def.shieldEnergy - .07);
            p.vx = -p.vx * .55; p.vy = -Math.abs(p.vy) * .4;
            p.life = Math.min(p.life, .28);
            this.spark(best.x, best.y, '#4fa8e8', 8);
          } else {
            const vx = Math.sign(p.vx || 1) * (170 + p.knock * 40) * (.6 + p.power * .6);
            const vy = -110 - p.knock * 9;
            def.takeHit({ x: best.x, y: best.y, vx, vy, damage: p.damage, power: p.power * .8, stun: 0, attackerIndex: p.owner });
            this.spark(best.x, best.y, '#e2a13f', 9);
            this.ring(best.x, best.y, p.power);
            this.hitStop = .035;
            this.shake = Math.max(this.shake, 3);
          }
          if (!p.bounces) p.life = 0;
        }
      });
    }

    checkOutcome() {
      const bd = this.map.bounds;
      // 全封闭竞技场没有出界概念，胜负只由血量决定
      if (!(bd && bd.closed) && !this.map.closed) {
        this.fighters.forEach((f, i) => {
          if (this.winner >= 0) return;
          const c = f.center();
          const outX = c.x < bd.left || c.x > bd.right;
          const outY = c.y < bd.top || c.y > bd.bottom;
          if (outX || outY) this.finish(1 - i, '击飞出地图边界');
        });
      }
      if (this.winner >= 0) return;
      this.fighters.forEach((f, i) => {
        if (f.hp <= 0) this.finish(1 - i, '对手血量归零');
      });
    }

    finish(winner, reason) {
      if (this.winner >= 0) return;
      this.winner = winner; this.reason = reason;
      const c = this.fighters[winner].center();
      for (let i = 0; i < 26; i++) this.spark(c.x + rnd(-60, 60), c.y + rnd(-50, 30), this.fighters[winner].color, 1);
    }

    /* ---- 特效 ---- */
    spark(x, y, color, n) {
      // 低端设备限制特效总数，避免粒子堆积造成掉帧
      if (this.effects.length > 120) return;
      for (let i = 0; i < n; i++) {
        const a = rnd(0, TAU), s = rnd(60, 320);
        this.effects.push({ t: 'line', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: rnd(.16, .38), max: .38, color, w: rnd(1.5, 3) });
      }
    }
    ring(x, y, power) {
      this.effects.push({ t: 'ring', x, y, life: .3, max: .3, r: 8 + power * 26, color: 'rgba(80,110,150,.55)' });
    }
    puff(x, y, n) {
      for (let i = 0; i < n; i++) {
        this.effects.push({ t: 'puff', x: x + rnd(-12, 12), y: y + rnd(-4, 4), vx: rnd(-70, 70), vy: rnd(-90, -20), life: rnd(.2, .45), max: .45, r: rnd(3, 8) });
      }
    }
    updateEffects(dt) {
      this.effects.forEach(e => {
        e.life -= dt;
        if (e.t === 'line' || e.t === 'puff') { e.x += e.vx * dt; e.y += e.vy * dt; e.vy += 420 * dt; }
      });
      this.effects = this.effects.filter(e => e.life > 0);
    }

    /* ---- 渲染 ---- */
    render(ctx, alpha) {
      const a = clamp(alpha == null ? 1 : alpha, 0, 1);
      this.drawBackground(ctx);
      ctx.save();
      if (this.shake > .2) ctx.translate(rnd(-this.shake, this.shake), rnd(-this.shake, this.shake) * .6);
      this.drawMap(ctx);
      if (this.opts.trail) this.drawTrails(ctx, a);
      this.fighters.forEach(f => this.drawShadow(ctx, f, a));
      this.projectiles.forEach(p => Weapons.drawProjectile(ctx, p));
      this.fighters.forEach(f => this.drawFighter(ctx, f, a));
      this.drawEffects(ctx);
      ctx.restore();
    }

    paintBackdrop(ctx) {
      const bg = this.map.background || {};
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, bg.top || '#fbfcfe'); g.addColorStop(1, bg.bottom || '#eef2f7');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      if (bg.grid !== false) {
        ctx.strokeStyle = 'rgba(60,90,130,.045)'; ctx.lineWidth = 1;
        for (let x = 0; x <= W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
        for (let y = 0; y <= H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      }
      (bg.shapes || []).forEach(s => {
        ctx.fillStyle = s.color || 'rgba(120,150,190,.08)';
        if (s.type === 'circle') { ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, TAU); ctx.fill(); }
        else ctx.fillRect(s.x, s.y, s.w || 80, s.h || 80);
      });
    }

    /** 背景与地形是静态的：离屏缓存一次，之后每帧只做一次 drawImage */
    drawBackground(ctx) {
      if (typeof document !== 'undefined') {
        if (!this._backdrop) {
          const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
          this.paintBackdrop(cv.getContext('2d'));
          this._backdrop = cv;
        }
        ctx.drawImage(this._backdrop, 0, 0);
      } else {
        this.paintBackdrop(ctx);
      }
      const bg = this.map.background || {};
      if (bg.image && bg.imageObj && bg.imageObj.complete) {
        try { ctx.drawImage(bg.imageObj, 0, 0, W, H); } catch (e) { /* 可选背景 */ }
      }
    }

    paintMap(ctx) {
      const bd = this.map.bounds;
      if (bd && !bd.closed && !this.map.closed) {
        ctx.strokeStyle = 'rgba(226,81,63,.18)'; ctx.lineWidth = 2; ctx.setLineDash([8, 10]);
        [[bd.left], [bd.right]].forEach(([x]) => {
          if (x > -20 && x < W + 20) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
        });
        ctx.setLineDash([]);
      }
      const rect = (r, wall) => {
        ctx.fillStyle = 'rgba(40,65,100,.055)';
        ctx.fillRect(r.x + 6, r.y + 8, r.w, r.h);
        ctx.fillStyle = r.color || (wall ? '#cfd9e8' : '#e7ecf3');
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.fillStyle = wall ? '#aebdd0' : '#cfd9e6';
        ctx.fillRect(r.x, r.y, r.w, wall ? Math.min(r.h, 5) : 5);
        ctx.strokeStyle = 'rgba(90,115,150,.10)'; ctx.lineWidth = 1;
        for (let x = r.x + 40; x < r.x + r.w; x += 80) { ctx.beginPath(); ctx.moveTo(x, r.y + 5); ctx.lineTo(x, r.y + r.h); ctx.stroke(); }
      };
      (this.map.platforms || []).forEach(r => rect(r, false));
      (this.map.walls || []).forEach(r => rect(r, true));
      (this.map.hazards || []).forEach(hz => {
        ctx.fillStyle = hz.type === 'lava' ? 'rgba(230,110,60,.28)' : 'rgba(220,170,60,.28)';
        ctx.fillRect(hz.x, hz.y, hz.w, hz.h);
        ctx.fillStyle = hz.type === 'lava' ? '#e2703c' : '#d7a43f';
        const n = Math.floor(hz.w / 22);
        for (let i = 0; i < n; i++) {
          ctx.beginPath();
          ctx.moveTo(hz.x + i * 22, hz.y + hz.h);
          ctx.lineTo(hz.x + i * 22 + 11, hz.y + 3);
          ctx.lineTo(hz.x + i * 22 + 22, hz.y + hz.h);
          ctx.closePath(); ctx.fill();
        }
      });
    }

    drawMap(ctx) {
      if (typeof document !== 'undefined') {
        if (!this._mapLayer) {
          const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
          this.paintMap(cv.getContext('2d'));
          this._mapLayer = cv;
        }
        ctx.drawImage(this._mapLayer, 0, 0);
      } else {
        this.paintMap(ctx);
      }
    }

    ix(f, i) { return lerp(f.particles[i].ix, f.particles[i].x, 0); }
    px2(f, i, a) { const p = f.particles[i]; return lerp(p.ix, p.x, a); }
    py2(f, i, a) { const p = f.particles[i]; return lerp(p.iy, p.y, a); }

    drawTrails(ctx, a) {
      ctx.lineCap = 'round';
      this.fighters.forEach(f => {
        if (f.trail.length < 2) return;
        ctx.strokeStyle = f.color; ctx.lineWidth = 2;
        for (let i = 1; i < f.trail.length; i++) {
          const t = f.trail[i];
          ctx.globalAlpha = t.a * .22 * (i / f.trail.length);
          ctx.beginPath(); ctx.moveTo(f.trail[i - 1].x, f.trail[i - 1].y); ctx.lineTo(t.x, t.y); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      });
      void a;
    }

    drawShadow(ctx, f, a) {
      const x = this.px2(f, P.HIP, a), y = this.groundAt(f, x);
      if (y > H + 50) return;
      const h = clamp(1 - (y - this.py2(f, P.HIP, a)) / 260, .15, 1);
      ctx.save(); ctx.globalAlpha = .12 * h;
      ctx.fillStyle = '#25344a';
      ctx.beginPath(); ctx.ellipse(x, y + 3, 34 * h + 8, 6 * h + 2, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }

    drawFighter(ctx, f, a) {
      if (!f._renderPts) f._renderPts = f.particles.map(() => ({ x: 0, y: 0 }));
      const pts = f._renderPts;
      for (let i = 0; i < pts.length; i++) {
        const p = f.particles[i];
        pts[i].x = lerp(p.ix, p.x, a); pts[i].y = lerp(p.iy, p.y, a);
      }
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      // 能量盾：能量越少，护盾半径越小、光晕越淡
      if (f.shieldActive) {
        const c = pts[P.CHEST], e = clamp(f.shieldEnergy, 0, 1), r = 32 + 34 * e;
        ctx.save();
        ctx.globalAlpha = .14 + e * .16;
        ctx.fillStyle = '#4fa8e8';
        ctx.beginPath(); ctx.arc(c.x, c.y - 6, r, 0, TAU); ctx.fill();
        ctx.globalAlpha = .35 + e * .5;
        ctx.strokeStyle = '#3c92d8'; ctx.lineWidth = 2 + e * 1.6;
        ctx.beginPath(); ctx.arc(c.x, c.y - 6, r, 0, TAU); ctx.stroke();
        ctx.globalAlpha = .25 + e * .3; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(c.x, c.y - 6, r - 7, -1.2, 1.2); ctx.stroke();
        ctx.beginPath(); ctx.arc(c.x, c.y - 6, r - 7, Math.PI - 1.2, Math.PI + 1.2); ctx.stroke();
        ctx.restore();
      }
      // 躯干与四肢
      const limb = (i, j, w) => {
        ctx.strokeStyle = f.color; ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[j].x, pts[j].y); ctx.stroke();
      };
      limb(P.HIP, P.CHEST, 11);
      limb(P.CHEST, P.HEAD, 9);
      limb(P.CHEST, P.ELB_B, 7); limb(P.ELB_B, P.HAND_B, 6);
      limb(P.CHEST, P.ELB_F, 7); limb(P.ELB_F, P.HAND_F, 6);
      limb(P.HIP, P.KNEE_B, 8); limb(P.KNEE_B, P.FOOT_B, 7);
      limb(P.HIP, P.KNEE_F, 8); limb(P.KNEE_F, P.FOOT_F, 7);
      // 头
      ctx.fillStyle = f.color;
      ctx.beginPath(); ctx.arc(pts[P.HEAD].x, pts[P.HEAD].y, 14, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      const ex = pts[P.HEAD].x + f.facing * 4.5, ey = pts[P.HEAD].y - 2;
      ctx.beginPath(); ctx.arc(ex, ey, 2.6, 0, TAU); ctx.fill();
      // 手 / 脚端点
      [P.HAND_B, P.HAND_F, P.FOOT_B, P.FOOT_F].forEach(i => {
        ctx.beginPath(); ctx.arc(pts[i].x, pts[i].y, 4.2, 0, TAU); ctx.fill();
      });
      // 武器
      if (!f.flying && f.weapon.kind !== 'fist') {
        const hand = pts[P.HAND_F], elb = pts[P.ELB_F];
        const ang = Math.atan2(hand.y - elb.y, hand.x - elb.x);
        const glow = (f.spinPower || 0) > .55;
        Weapons.drawWeaponArt(ctx, f.weapon, { x: hand.x, y: hand.y, scale: .78, angle: ang, glow });
      } else if (f.weapon.kind === 'fist') {
        const h = pts[P.HAND_F];
        ctx.fillStyle = f.weapon.color || '#5db87c';
        ctx.beginPath(); ctx.arc(h.x, h.y, 15, 0, TAU); ctx.fill();
      }
      if (f.weapon.dual) {
        const h = pts[P.HAND_B], e = pts[P.ELB_B];
        Weapons.drawWeaponArt(ctx, f.weapon, { x: h.x, y: h.y, scale: .62, angle: Math.atan2(h.y - e.y, h.x - e.x) + Math.PI });
      }
      // 蓄力环
      if (f.charge > .08) {
        const c = pts[P.HAND_F];
        ctx.strokeStyle = 'rgba(226,81,63,.75)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(c.x, c.y, 22, -Math.PI / 2, -Math.PI / 2 + TAU * f.charge); ctx.stroke();
      }
      // 布娃娃状态标识（失衡时脚下细线）
      if (f.pose < .5) {
        ctx.strokeStyle = 'rgba(80,100,130,.22)'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
        ctx.beginPath(); ctx.arc(pts[P.HIP].x, pts[P.HIP].y, 24, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      }
      // 头顶细条：跳跃蓄力（金）/ 护盾能量（蓝）
      const hx = pts[P.HEAD].x, hy = pts[P.HEAD].y - 27;
      const bar = (y, v, color) => {
        ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(hx - 22, y, 44, 4);
        ctx.strokeStyle = 'rgba(90,110,140,.3)'; ctx.lineWidth = 1; ctx.strokeRect(hx - 22, y, 44, 4);
        ctx.fillStyle = color; ctx.fillRect(hx - 22, y, 44 * clamp(v, 0, 1), 4);
      };
      if (f.jumpCharge > .02) bar(hy, f.jumpCharge, '#e8952f');
      if (f.shieldActive) bar(hy - (f.jumpCharge > .02 ? 7 : 0), f.shieldEnergy, '#3c92d8');
      ctx.restore();
    }

    drawEffects(ctx) {
      this.effects.forEach(e => {
        const k = clamp(e.life / e.max, 0, 1);
        ctx.save(); ctx.globalAlpha = k;
        if (e.t === 'line') {
          ctx.strokeStyle = e.color; ctx.lineWidth = e.w; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x - e.vx * .03, e.y - e.vy * .03); ctx.stroke();
        } else if (e.t === 'ring') {
          ctx.strokeStyle = e.color; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1.5 - k), 0, TAU); ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(150,170,195,.55)';
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1.4 - k * .4), 0, TAU); ctx.fill();
        }
        ctx.restore();
      });
    }

    /* ---- 联机快照（主机权威） ---- */
    snapshot() {
      const f = this.fighters.map(x => ({
        p: x.particles.map(p => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, Math.round(p.px * 10) / 10, Math.round(p.py * 10) / 10]),
        hp: Math.round(x.hp * 10) / 10, aa: Math.round(x.armAngle * 100) / 100, av: Math.round(x.armVel * 10) / 10,
        pose: Math.round(x.pose * 100) / 100, face: x.facing, ch: Math.round(x.charge * 100) / 100,
        combo: x.combo, fly: !!x.flying,
        se: Math.round(x.shieldEnergy * 100) / 100, sa: x.shieldActive ? 1 : 0,
        jc: Math.round(x.jumpCharge * 100) / 100
      }));
      const pr = this.projectiles.map(p => [p.type, Math.round(p.x), Math.round(p.y), Math.round(p.vx), Math.round(p.vy), Math.round(p.life * 100) / 100, p.owner, p.power, p.returning ? 1 : 0]);
      return { t: Math.round(this.time * 1000) / 1000, f, pr, w: this.winner, r: this.reason };
    }

    restore(s) {
      if (!s || !s.f) return;
      this.time = s.t || 0;
      s.f.forEach((sf, i) => {
        const x = this.fighters[i];
        if (!x || !sf.p) return;
        sf.p.forEach((v, j) => {
          const p = x.particles[j]; if (!p) return;
          p.ix = p.x; p.iy = p.y;
          p.x = v[0]; p.y = v[1]; p.px = v[2]; p.py = v[3];
        });
        x.hp = sf.hp; x.armAngle = sf.aa; x.armVel = sf.av; x.pose = sf.pose;
        x.facing = sf.face; x.charge = sf.ch; x.combo = sf.combo;
        x.shieldEnergy = sf.se == null ? 1 : sf.se;
        x.shieldActive = !!sf.sa;
        x.jumpCharge = sf.jc || 0;
      });
      this.projectiles = (s.pr || []).map(v => ({
        type: v[0], x: v[1], y: v[2], prevX: v[1], prevY: v[2], vx: v[3], vy: v[4], life: v[5], owner: v[6],
        power: v[7], returning: !!v[8], angle: Math.atan2(v[4], v[3]),
        damage: 0, knock: 0, r: v[0] === 'arc' ? 28 : 15, hitSet: new Set(), bounces: 0, t: 0
      }));
      this.winner = s.w == null ? -1 : s.w;
      this.reason = s.r || '';
    }
  }

  global.Physics = {
    Duel, Fighter, DEFAULT_MAP, W, H, P, clamp, lerp, segSeg, pointSeg,
    weaponRadius, BODY_SEG_R, PART_R, HEAD_R
  };
})(window);
