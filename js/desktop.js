/* =========================================================
 * 电脑版独立操控系统（桌面端专用，与手机虚拟摇杆完全分离）
 * · 键鼠方案：WASD 走位 / 空格跳 / 鼠标甩动挥击 / 左键连挥 / 右键能量盾
 * · 纯键盘方案：P1、P2 各一套独立键位，同屏双人不冲突
 * · 自动识别桌面设备，可在「电脑操控」界面开关、切换方案、调灵敏度
 * 输出与摇杆完全相同的 control 结构，物理层与联机层无需任何改动。
 * ======================================================= */
(function (global) {
  'use strict';
  const clamp = Physics.clamp;
  const TAU = Math.PI * 2;

  const DEFAULT_OPT = () => ({
    enabled: 'auto',       // 'auto' 桌面自动启用 | 'on' 强制启用 | 'off' 关闭
    scheme: 'hybrid',      // 'hybrid' 键鼠混合 | 'keyboard' 纯键盘双人
    mouseGain: 1,          // 鼠标甩动 / 连挥灵敏度
    keyRate: 13.5,         // 键盘挥臂速率 rad/s
    showHints: true        // 对战时显示键位提示条
  });

  // 两套方案、两个玩家各一组独立键位；' ' 表示空格
  const KEYMAP = {
    hybrid: [
      { l: 'a', r: 'd', up: 'w', jump: ' ', shield: 's', cc: 'j', cw: 'l', flip: 'q' },
      { l: 'ArrowLeft', r: 'ArrowRight', up: '', jump: 'ArrowUp', shield: 'ArrowDown', cc: ',', cw: '.', flip: '/' }
    ],
    keyboard: [
      { l: 'a', r: 'd', up: '', jump: 'w', shield: 's', cc: 'j', cw: 'l', flip: 'q' },
      { l: 'ArrowLeft', r: 'ArrowRight', up: '', jump: 'ArrowUp', shield: 'ArrowDown', cc: ',', cw: '.', flip: '/' }
    ]
  };

  function isDesktop() {
    try {
      const fine = global.matchMedia && global.matchMedia('(pointer: fine)').matches;
      const coarse = global.matchMedia && global.matchMedia('(pointer: coarse)').matches;
      const touchPoints = (global.navigator && global.navigator.maxTouchPoints) || 0;
      return !!(fine && !coarse && touchPoints === 0);
    } catch (e) { return false; }
  }
  function resolveEnabled(opt) {
    if (opt.enabled === 'on') return true;
    if (opt.enabled === 'off') return false;
    return isDesktop();
  }

  class DesktopControls {
    constructor(canvasId) {
      this.opt = DEFAULT_OPT();
      this.canvas = document.getElementById(canvasId || 'game-canvas');
      this.down = new Set();
      this.arm = [.35, .35];
      this.spin = [0, 0];
      this.jump = [false, false];
      this.dir = [1, -1];
      this.mouse = { x: 640, y: 360, left: false, right: false, lastAng: null, pending: 0 };
      this._bind();
    }

    setOptions(cfg) {
      if (!cfg) return;
      const o = this.opt;
      if (cfg.enabled != null && ['auto', 'on', 'off'].includes(cfg.enabled)) o.enabled = cfg.enabled;
      if (cfg.scheme != null && KEYMAP[cfg.scheme]) o.scheme = cfg.scheme;
      if (cfg.mouseGain != null) o.mouseGain = clamp(Number(cfg.mouseGain) || 1, .4, 2.2);
      if (cfg.keyRate != null) o.keyRate = clamp(Number(cfg.keyRate) || 13.5, 6, 24);
      if (cfg.showHints != null) o.showHints = !!cfg.showHints;
    }
    reset() {
      this.down.clear();
      this.arm = [.35, .35]; this.spin = [0, 0]; this.jump = [false, false];
      this.dir = [1, -1];
      this.mouse.left = false; this.mouse.right = false;
      this.mouse.lastAng = null; this.mouse.pending = 0;
    }

    _key(e) {
      const k = e.key;
      return k === ' ' ? ' ' : (k.length === 1 ? k.toLowerCase() : k);
    }
    _inGame() {
      const s = document.getElementById('screen-game');
      return !!(s && s.classList.contains('active'));
    }
    _typing(e) {
      const t = e.target;
      return !!(t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA'));
    }
    _toStage(e) {
      const cv = this.canvas;
      if (!cv) return null;
      const r = cv.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return {
        x: (e.clientX - r.left) / r.width * 1280,
        y: (e.clientY - r.top) / r.height * 720
      };
    }
    /** 鼠标相对角色胸口的角度（按朝向镜像），并做 ±π 展开保证连续 */
    _mouseAngle(world, i) {
      const f = world && world.fighters && world.fighters[i];
      if (!f) return null;
      const c = f.center(), face = f.facing || 1;
      return Math.atan2(this.mouse.y - c.y, (this.mouse.x - c.x) * face);
    }

    _bind() {
      const gameKeys = new Set([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
      global.addEventListener('keydown', e => {
        if (this._typing(e) || !this._inGame()) return;
        const k = this._key(e);
        if (gameKeys.has(k)) e.preventDefault();
        if (!this.down.has(k)) {
          const km = KEYMAP[this.opt.scheme];
          km.forEach((m, i) => {
            if (m.jump && k === m.jump) this.jump[i] = true;
            if (m.flip && k === m.flip) this.dir[i] = -this.dir[i];
          });
        }
        this.down.add(k);
      });
      global.addEventListener('keyup', e => {
        const k = this._key(e);
        this.down.delete(k);
      });
      global.addEventListener('blur', () => this.reset());

      const cv = this.canvas;
      if (cv) {
        cv.addEventListener('mousemove', e => {
          if (!this._inGame() || this.opt.scheme !== 'hybrid') return;
          const p = this._toStage(e);
          if (!p) return;
          this.mouse.x = p.x; this.mouse.y = p.y;
        }, { passive: true });
        cv.addEventListener('mousedown', e => {
          if (!this._inGame() || this.opt.scheme !== 'hybrid') return;
          e.preventDefault();
          if (e.button === 0) this.mouse.left = true;
          if (e.button === 2) this.mouse.right = true;
        });
        cv.addEventListener('contextmenu', e => e.preventDefault());
        cv.addEventListener('wheel', e => {
          if (!this._inGame() || this.opt.scheme !== 'hybrid') return;
          e.preventDefault();
          this.dir[0] = e.deltaY > 0 ? 1 : -1;
        }, { passive: false });
      }
      global.addEventListener('mouseup', e => {
        if (e.button === 0) this.mouse.left = false;
        if (e.button === 2) this.mouse.right = false;
      });
    }

    /** 与 InputManager.get(i, dt) 返回同构的控制对象 */
    get(i, dt, world) {
      const km = KEYMAP[this.opt.scheme][i];
      const has = k => !!k && this.down.has(k);
      const mx = (has(km.r) ? 1 : 0) - (has(km.l) ? 1 : 0);
      const mouseShield = i === 0 && this.opt.scheme === 'hybrid' && this.mouse.right;
      const shield = has(km.shield) || mouseShield;
      const up = i === 0 && this.opt.scheme === 'hybrid' && has(km.up);  // W 按住 = 蓄力跳
      const jump = this.jump[i]; this.jump[i] = false;

      let rotRate = ((has(km.cw) ? 1 : 0) - (has(km.cc) ? 1 : 0)) * this.opt.keyRate;
      let spin = rotRate ? clamp(Math.abs(rotRate) / 11, 0, 1.45) : 0;

      // 键鼠方案下，玩家 1 支持「甩鼠标」与「左键连挥」
      if (i === 0 && this.opt.scheme === 'hybrid') {
        const a = this._mouseAngle(world, i);
        if (a != null) {
          if (this.mouse.lastAng == null) this.mouse.lastAng = a;
          let d = a - this.mouse.lastAng;
          while (d > Math.PI) d -= TAU;
          while (d < -Math.PI) d += TAU;
          this.mouse.lastAng = a;
          this.mouse.pending += d * this.opt.mouseGain;
        }
        // 把鼠标位移分摊到若干帧，避免事件频率与 120Hz 物理步长不匹配造成 spin 抖动
        const used = this.mouse.pending * clamp(dt * 26, 0, 1);
        this.mouse.pending -= used;
        if (Math.abs(used) > 1e-5) {
          const rate = used / Math.max(dt, 1e-4);
          rotRate += rate;
          spin = Math.max(spin, clamp(Math.abs(rate) / 11, 0, 1.45));
        }
        if (this.mouse.left) {
          const auto = 12.5 * this.dir[0] * this.opt.mouseGain;
          rotRate += auto;
          spin = Math.max(spin, clamp(Math.abs(auto) / 11, 0, 1.45));
        }
      }
      this.arm[i] += rotRate * dt;
      if (!rotRate) this.spin[i] *= Math.pow(.03, dt);
      else this.spin[i] = spin;

      return {
        mx, my: shield ? 1 : 0, crouch: false, up, shield, jump,
        armAngle: this.arm[i], spin: this.spin[i],
        radius: rotRate ? .85 : 0,
        active: mx !== 0 || shield || up || jump || Math.abs(rotRate) > 0
      };
    }
    any(i) {
      const km = KEYMAP[this.opt.scheme][i];
      return Object.values(km).some(k => !!k && this.down.has(k)) ||
        (i === 0 && (this.mouse.left || this.mouse.right));
    }
  }

  global.Desktop = {
    DesktopControls, DEFAULT_OPT, KEYMAP, isDesktop, resolveEnabled
  };
})(window);
