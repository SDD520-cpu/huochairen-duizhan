/* =========================================================
 * 单摇杆输入：推拉 = 移动 / 上推蓄力跳 / 下拉能量盾，外圈转圈 = 挥动武器
 * 摇杆位置、大小、灵敏度、死区、转圈灵敏度、浮动落点均可配置
 * 兼容 Pointer Events（安卓 / 新版 iOS）与 Touch Events（旧版 iOS Safari）
 * 手势状态机 + 迟滞锁定 + 输入平滑：直推不再被误判成转圈，推杆不抖
 * ======================================================= */
(function (global) {
  'use strict';
  const clamp = Physics.clamp;
  const RADIUS = 86;              // 默认摇杆半径（stage 像素），仅作参考值
  const DEFAULT_OPT = () => ({ sensitivity: 1, dead: .14, spinGain: 1, floating: false });

  class Joystick {
    constructor(el, index) {
      this.el = el;
      this.index = index;
      this.knob = el.querySelector('.joy-knob');
      this.opt = DEFAULT_OPT();
      this.active = false;
      this.pointerId = null;
      this.touchId = null;
      this.rect = null;
      this.radiusPx = RADIUS;
      this.dx = 0; this.dy = 0; this.radius = 0;
      this.rawAngle = 0; this.armAngle = 0.35;
      this.spin = 0; this.spinAcc = 0; this.spinning = false; this.prevMag = 0;
      this.mode = 'none';          // 'push' 直推 | 'move' 一般移动 | 'none'
      this.modeLock = 0;           // 手势切换后的迟滞时间
      this.smoothMx = 0; this.smoothMy = 0;
      this.jumpPending = false;
      this.jumpArmed = true;
      this.up = false;
      this.shield = false;
      this.crouch = false;
      this.mx = 0; this.my = 0;
      this.lastMove = 0;
      this.savedPos = null;        // 浮动摇杆：松手后恢复原布局位置
      this.bind();
      this.refreshGeometry();
    }

    /** 摇杆尺寸/位置变化或窗口缩放后重新缓存碰撞矩形 */
    refreshGeometry() {
      try { this.rect = this.el.getBoundingClientRect(); } catch (e) { this.rect = null; }
      if (this.rect && this.rect.width > 0) this.radiusPx = this.rect.width / 2;
      else this.radiusPx = RADIUS;
    }
    setGeometry(cfg) {
      if (!cfg) return;
      const el = this.el, size = clamp(Number(cfg.size) || 1, .6, 1.6);
      const d = 172 * size;
      el.style.width = d + 'px';
      el.style.height = d + 'px';
      el.style.left = (clamp(Number(cfg.x) || 120, 0, 1280) - d / 2) + 'px';
      el.style.top = (clamp(Number(cfg.y) || 608, 0, 720) - d / 2) + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.setProperty('--joy-knob', (60 * size) + 'px');
      this.refreshGeometry();
    }
    /** 手感参数：灵敏度 / 死区 / 转圈灵敏度 / 浮动落点 */
    setOptions(cfg) {
      if (!cfg) return;
      const o = this.opt;
      if (cfg.sensitivity != null) o.sensitivity = clamp(Number(cfg.sensitivity) || 1, .5, 2);
      if (cfg.dead != null) o.dead = clamp(Number(cfg.dead) || .14, .04, .35);
      if (cfg.spinGain != null) o.spinGain = clamp(Number(cfg.spinGain) || 1, .5, 2);
      if (cfg.floating != null) o.floating = !!cfg.floating;
    }

    /** 浮动摇杆：手指落在哪，摇杆中心就临时移到哪（限制在本方半屏），
     *  直接改 left/top 后重新缓存矩形，后续所有几何计算保持同一套逻辑。 */
    beginFloating(e) {
      if (!this.opt.floating || !this.rect) return;
      const stage = document.getElementById('stage');
      if (!stage) return;
      const sr = stage.getBoundingClientRect();
      const sc = (sr.width / 1280) || 1;
      const half = sr.left + sr.width / 2;
      const minX = this.index === 0 ? sr.left + 12 : half + 12;
      const maxX = this.index === 0 ? half - 12 : sr.left + sr.width - 12;
      const cx = clamp(e.clientX, minX, maxX);
      const cy = clamp(e.clientY, sr.top + 12, sr.top + sr.height - 12);
      const sx = (cx - sr.left) / sc, sy = (cy - sr.top) / sc;
      const w = this.el.offsetWidth || 172;
      this.savedPos = { left: this.el.style.left, top: this.el.style.top };
      this.el.style.left = (sx - w / 2) + 'px';
      this.el.style.top = (sy - w / 2) + 'px';
      this.refreshGeometry();
    }
    endFloating() {
      if (!this.savedPos) return;
      this.el.style.left = this.savedPos.left;
      this.el.style.top = this.savedPos.top;
      this.savedPos = null;
      this.refreshGeometry();
    }

    local(e) {
      if (!this.rect) this.refreshGeometry();
      const r = this.rect;
      if (!r) return { x: 0, y: 0 };
      return { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) };
    }

    bind() {
      const el = this.el;
      const down = e => {
        if (this.active) return;
        e.preventDefault();
        this.beginFloating(e);
        this.refreshGeometry();
        this.active = true; this.pointerId = e.pointerId;
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        const p = this.local(e);
        this.rawAngle = Math.atan2(p.y, p.x);
        this.lastMove = performance.now();
        this.prevMag = 0;
        this.apply(p, this.lastMove);
      };
      const move = e => {
        if (!this.active || e.pointerId !== this.pointerId) return;
        e.preventDefault();
        // 高刷新率设备合并事件取最后一点，避免一帧内多次写 DOM
        let src = e;
        if (e.getCoalescedEvents) {
          const list = e.getCoalescedEvents();
          if (list && list.length) src = list[list.length - 1];
        }
        this.apply(this.local(src), performance.now());
      };
      const end = e => {
        if (!this.active || (e.pointerId != null && e.pointerId !== this.pointerId)) return;
        this.clear();
      };

      if (global.PointerEvent) {
        el.addEventListener('pointerdown', down, { passive: false });
        el.addEventListener('pointermove', move, { passive: false });
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);
        el.addEventListener('lostpointercapture', end);
      } else {
        // 旧版 iOS Safari：Touch Events 回退
        const pick = (e, isEnd) => {
          const list = isEnd ? e.changedTouches : e.touches;
          for (let i = 0; i < list.length; i++) {
            if (list[i].identifier === this.touchId) {
              return { clientX: list[i].clientX, clientY: list[i].clientY, pointerId: this.touchId, preventDefault: () => e.preventDefault() };
            }
          }
          return null;
        };
        el.addEventListener('touchstart', e => {
          if (this.active) return;
          const t = e.changedTouches[0]; if (!t) return;
          this.touchId = t.identifier;
          down({ clientX: t.clientX, clientY: t.clientY, pointerId: t.identifier, preventDefault: () => e.preventDefault() });
        }, { passive: false });
        el.addEventListener('touchmove', e => {
          const p = pick(e, false); if (p) move(p);
        }, { passive: false });
        const tend = e => { const p = pick(e, true); if (p) end(p); };
        el.addEventListener('touchend', tend);
        el.addEventListener('touchcancel', tend);
      }
    }

    clear() {
      this.endFloating();
      this.active = false; this.pointerId = null; this.touchId = null;
      this.dx = 0; this.dy = 0; this.radius = 0; this.mx = 0; this.my = 0;
      this.up = false; this.shield = false; this.crouch = false; this.jumpArmed = true;
      this.spinning = false; this.prevMag = 0; this.spinAcc = 0;
      this.mode = 'none'; this.modeLock = 0;
      this.smoothMx = 0; this.smoothMy = 0;
      this.el.classList.remove('spin');
      this.knob.style.transform = 'translate3d(0px,0px,0)';
    }

    apply(p, now) {
      const dt = clamp((now - (this.lastMove || now)) / 1000, 1 / 240, .08);
      this.lastMove = now;
      const mag = Math.hypot(p.x, p.y);
      const nr = clamp(mag / this.radiusPx, 0, 1);
      const nx = mag > 0 ? p.x / mag : 0, ny = mag > 0 ? p.y / mag : 0;
      const angle = Math.atan2(p.y, p.x);
      let delta = angle - this.rawAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      this.rawAngle = angle;

      /* 手势分离：比较「切向位移」与「径向位移」。
         从中心直推到某个方向时角度会突变 90°，若只看角速度会被误判成转圈挥击，
         导致上推蓄力 / 下拉护盾失效。径直推拉一律立即退出挥击模式。 */
      const prevMag = this.prevMag || 0;
      const tangential = Math.min(mag, prevMag) * Math.abs(delta);
      const radial = Math.abs(mag - prevMag);
      this.prevMag = mag;
      const bigJump = Math.abs(delta) > 1.0;
      const pushIntent = bigJump || radial > Math.max(tangential * 1.1, 2);

      /* 迟滞锁定：一旦判定为直推，短时间内不再被细小的切向抖动带进转圈；
         锁过期后自动回到普通移动态，此时持续贴外圈画圈才会进入挥击。 */
      this.modeLock = Math.max(0, this.modeLock - dt);
      if (pushIntent) { this.mode = 'push'; this.modeLock = .13; }
      else if (this.mode === 'push' && this.modeLock > 0) { /* 保持直推态 */ }
      else this.mode = 'move';

      const outer = nr > .46;
      const rotateIntent = this.mode !== 'push' && outer &&
        tangential > Math.max(radial * .8, 1.3);
      const omega = rotateIntent ? Math.abs(delta) / dt : 0;
      this.spinAcc = this.spinAcc * (rotateIntent ? .66 : .32) + omega * (rotateIntent ? .34 : 0);
      const sg = this.opt.spinGain;
      if (rotateIntent && this.spinAcc * sg > 2.8) {
        this.spinning = true;
        this.el.classList.add('spin');
      } else if (pushIntent || !outer || this.spinAcc < 1.4) {
        this.spinning = false;
        this.el.classList.remove('spin');
      }
      if (outer && rotateIntent && this.spinning) {
        this.armAngle += delta * 1.05;
        this.spin = clamp(this.spinAcc * sg / 8.5 * (0.6 + nr * .6), 0, 1.45);
      } else {
        this.spin *= .86;
      }

      this.dx = nx * nr; this.dy = ny * nr; this.radius = nr;
      // 转圈时仍保留更多走位权（旧版只剩 34%，容易被「钉」在原地）
      const moveScale = this.spinning ? .52 : 1;
      const rawMx = Math.abs(nx * nr) > this.opt.dead
        ? clamp(nx * nr * 1.25 * this.opt.sensitivity, -1, 1) * moveScale : 0;
      const rawMy = ny * nr;
      // 一阶低通：抹掉手指微抖，但起步仍然跟手
      this.smoothMx += (rawMx - this.smoothMx) * .55;
      this.smoothMy += (rawMy - this.smoothMy) * .55;
      this.mx = this.smoothMx; this.my = this.smoothMy;

      /* 蓄力跳 / 能量盾直接取「平滑后的方向」：低通本身已经过滤了手指抖动，
         推住不动时状态会持续保持，不会因为停发 pointermove 而失效。 */
      const calm = !this.spinning && this.spinAcc < 2.6;
      this.up = calm && this.my < -.52;
      this.shield = calm && this.my > .52;
      this.crouch = false;

      const travel = this.radiusPx * .68;
      this.knob.style.transform = `translate3d(${(this.dx * travel).toFixed(1)}px,${(this.dy * travel).toFixed(1)}px,0)`;
    }

    reset() {
      this.clear();
      this.jumpPending = false;
      this.spin = 0; this.spinAcc = 0;
      this.armAngle = 0.35;
    }
    decay(dt) {
      if (!this.active) {
        this.spin *= Math.pow(.06, dt);
        this.spinAcc *= Math.pow(.05, dt);
        this.mx = 0; this.my = 0;
        this.up = false; this.shield = false;
        this.modeLock = Math.max(0, this.modeLock - dt);
        if (this.mode === 'push' && this.modeLock <= 0) this.mode = 'none';
      }
    }

    read() {
      const c = {
        mx: this.mx, my: this.my, crouch: this.crouch,
        up: this.up, shield: this.shield,
        jump: this.jumpPending, armAngle: this.armAngle,
        spin: this.spin, radius: this.radius, active: this.active
      };
      this.jumpPending = false;
      return c;
    }
  }

  /* ---------------- 键盘备用（电脑操控启用时可整体关闭） ---------------- */
  class Keyboard {
    constructor() {
      this.down = new Set();
      this.enabled = true;
      this.arm = [0.35, 0.35];
      this.jumpPending = [false, false];
      this.jumpArmed = [true, true];
      this.spin = [0, 0];
      const key = e => e.key.length === 1 ? e.key.toLowerCase() : e.key;
      window.addEventListener('keydown', e => {
        if (!this.enabled) return;
        const k = key(e);
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
        if (!this.down.has(k)) {
          if (k === 'w') this.jumpPending[0] = true;
          if (k === 'ArrowUp') this.jumpPending[1] = true;
        }
        this.down.add(k);
      });
      window.addEventListener('keyup', e => { if (this.enabled) this.down.delete(key(e)); });
      window.addEventListener('blur', () => this.down.clear());
    }
    has(k) { return this.down.has(k); }
    update(dt, i) {
      const map = i === 0
        ? { l: 'a', r: 'd', d: 's', u: 'w', cc: 'j', cw: 'l' }
        : { l: 'ArrowLeft', r: 'ArrowRight', d: 'ArrowDown', u: 'ArrowUp', cc: ',', cw: '.' };
      const mx = (this.has(map.r) ? 1 : 0) - (this.has(map.l) ? 1 : 0);
      const shield = this.has(map.d);
      const up = this.has(map.u);
      const rot = (this.has(map.cw) ? 1 : 0) - (this.has(map.cc) ? 1 : 0);
      const rate = rot * 13.5;
      this.arm[i] += rate * dt;
      this.spin[i] = rot ? clamp(Math.abs(rate) / 11, 0, 1.45) : this.spin[i] * Math.pow(.02, dt);
      const j = this.jumpPending[i]; this.jumpPending[i] = false;
      return {
        mx, my: shield ? 1 : 0, crouch: false, up, shield, jump: j,
        armAngle: this.arm[i], spin: this.spin[i], radius: rot ? .85 : 0,
        active: mx !== 0 || shield || up || !!rot
      };
    }
    any(i) {
      const keys = i === 0 ? ['a', 'd', 'w', 's', 'j', 'l'] : ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ',', '.'];
      return keys.some(k => this.down.has(k));
    }
  }

  /* ---------------- 输入管理 ---------------- */
  class InputManager {
    constructor() {
      this.joys = [
        new Joystick(document.getElementById('joy-1'), 0),
        new Joystick(document.getElementById('joy-2'), 1)
      ];
      this.kb = new Keyboard();
      this.empty = () => ({
        mx: 0, my: 0, crouch: false, up: false, shield: false, jump: false,
        armAngle: .35, spin: 0, radius: 0, active: false
      });
    }
    setJoyConfig(cfg) {
      if (!Array.isArray(cfg)) return;
      this.joys.forEach((j, i) => j.setGeometry(cfg[i]));
    }
    setOptions(cfg) { this.joys.forEach(j => j.setOptions(cfg)); }
    setKeyboardEnabled(on) {
      this.kb.enabled = !!on;
      if (!on) this.kb.down.clear();
    }
    refreshGeometry() { this.joys.forEach(j => j.refreshGeometry()); }
    decay(dt) { this.joys.forEach(j => j.decay(dt)); }
    resetAll() {
      this.joys.forEach(j => j.reset());
      this.kb.down.clear();
      this.kb.arm = [0.35, 0.35];
      this.kb.jumpPending = [false, false];
      this.kb.spin = [0, 0];
    }
    get(i, dt) {
      const j = this.joys[i];
      if (j.active) return j.read();
      if (this.kb.enabled && this.kb.any(i)) return this.kb.update(dt, i);
      const c = this.empty();
      c.armAngle = j.armAngle;
      return c;
    }
    syncArmToJoystick(i, angle) { this.joys[i].armAngle = angle; this.kb.arm[i] = angle; }
  }

  /* ---------------- AI ---------------- */
  const LEVELS = [
    { name: '休闲', react: .48, aggr: .45, rate: 7.0, dodge: .10, aim: .45, burst: .45 },
    { name: '普通', react: .30, aggr: .62, rate: 10.5, dodge: .25, aim: .65, burst: .60 },
    { name: '困难', react: .18, aggr: .78, rate: 14.0, dodge: .45, aim: .82, burst: .75 },
    { name: '宗师', react: .10, aggr: .92, rate: 17.5, dodge: .68, aim: .95, burst: .90 }
  ];

  class AIController {
    constructor(level) {
      this.setLevel(level);
      this.armAngle = 0.35;
      this.think = 0;
      this.plan = { mx: 0, jump: false, shield: false, dir: 1 };
      this.burst = 0;
      this.rest = 0;
      this.spin = 0;
    }
    setLevel(l) { this.level = clamp(l | 0, 0, 3); this.cfg = LEVELS[this.level]; this.think = 0; }
    reset() {
      this.armAngle = .35; this.think = 0; this.burst = 0; this.rest = 0;
      this.plan = { mx: 0, jump: false, shield: false, dir: 1 };
    }

    update(dt, world, selfIdx) {
      const cfg = this.cfg, self = world.fighters[selfIdx], foe = world.fighters[1 - selfIdx];
      const me = self.center(), en = foe.center();
      const dist = en.x - me.x, adist = Math.abs(dist);
      this.think -= dt;
      if (this.think <= 0) {
        this.think = cfg.react * (0.75 + Math.random() * .5);
        const reach = Weapons.effReach(self.weapon) + 60;
        const ranged = ['ranged', 'magic'].includes(self.weapon.kind);
        const ideal = ranged ? 300 : reach * .72;
        let mx = 0;
        if (adist > ideal + 40) mx = Math.sign(dist);
        else if (adist < ideal * .55) mx = -Math.sign(dist) * .7;
        else mx = Math.sign(dist) * (Math.random() < cfg.aggr ? .45 : -.25);
        if (self.hp < 30 && Math.random() < cfg.dodge) mx = -Math.sign(dist);
        this.plan.mx = mx;
        this.plan.jump = (me.y - en.y > 40 || Math.random() < cfg.dodge * .16) && self.pose > .6;
        // 对手大力挥击 / 自己残血时开能量盾
        this.plan.shield = ((foe.spinPower || 0) > .7 || self.hp < 25) && Math.random() < (.25 + cfg.dodge * .8);
        this.plan.dir = Math.random() < .22 ? -this.plan.dir : this.plan.dir;
        this.burst = Math.random() < cfg.burst ? (0.55 + Math.random() * .9) : this.burst;
      }
      this.burst = Math.max(0, this.burst - dt);
      this.rest = Math.max(0, this.rest - dt);
      const active = this.burst > 0 || adist < 190 || Math.random() < cfg.aggr * .5;
      let rate = 0;
      if (active && self.pose > .2 && !this.plan.shield) {
        rate = cfg.rate * this.plan.dir * (0.7 + cfg.aim * .5);
        this.spin = clamp(Math.abs(rate) / 11, 0, 1.45);
      } else {
        this.spin *= Math.pow(.03, dt);
      }
      this.armAngle += rate * dt;
      return {
        mx: this.plan.shield ? this.plan.mx * .35 : this.plan.mx,
        my: this.plan.shield ? 1 : 0,
        crouch: false, up: false, shield: this.plan.shield,
        jump: this.plan.jump,
        armAngle: this.armAngle, spin: this.spin, radius: .8, active
      };
    }
  }

  global.Input = { InputManager, Joystick, Keyboard, AIController, LEVELS, RADIUS, DEFAULT_OPT };
})(window);
