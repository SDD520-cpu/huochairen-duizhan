/* =========================================================
 * 联机层：房间号 / 随机匹配 / 主机权威 + 状态插值
 * 优先使用 Node 中继（/api/net 长轮询，可跨设备）；
 * 无服务器时自动降级为同机多窗口 BroadcastChannel，仍可完整对战。
 * ======================================================= */
(function (global) {
  'use strict';

  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const CODE = () => String(Math.floor(100000 + Math.random() * 900000));

  class Bus {
    constructor() { this.map = new Map(); }
    on(t, fn) { if (!this.map.has(t)) this.map.set(t, []); this.map.get(t).push(fn); return this; }
    emit(t, d) { (this.map.get(t) || []).forEach(fn => { try { fn(d); } catch (e) { console.warn('[net]', e); } }); }
  }

  /* ---------------- HTTP 长轮询中继 ---------------- */
  class HttpTransport {
    constructor(cid, bus) {
      this.cid = cid; this.bus = bus; this.room = null;
      this.running = false; this.seq = 0; this.pollTimer = null;
    }
    async call(a, d, timeout) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout || 3500);
      try {
        const res = await fetch('/api/net', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cid: this.cid, room: this.room, a, d: d || {}, seq: ++this.seq }),
          signal: ctrl.signal
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } finally { clearTimeout(timer); }
    }
    async create() {
      const code = CODE();
      const r = await this.call('create', { code });
      this.room = r.room || code;
      r.room = this.room; r.seat = 0;
      this.startPoll();
      return r;
    }
    async join(code) {
      this.room = String(code).trim();
      const r = await this.call('join', {});
      if (r.error) throw new Error(r.error);
      r.room = this.room; r.seat = r.seat == null ? 1 : r.seat;
      this.startPoll();
      return r;
    }
    async random() {
      const r = await this.call('random', {}, 12000);
      if (r.error) throw new Error(r.error);
      this.room = r.room; r.seat = r.seat == null ? 1 : r.seat;
      this.startPoll();
      return r;
    }
    startPoll() {
      if (this.running) return;
      this.running = true;
      const loop = async () => {
        while (this.running) {
          try {
            const r = await this.call('poll', {}, 3200);
            if (r.seats) this.bus.emit('seats', r.seats);
            (r.msgs || []).forEach(m => this.bus.emit('msg', m));
          } catch (e) {
            await new Promise(res => setTimeout(res, 260));
          }
        }
      };
      loop();
    }
    send(type, data) {
      if (!this.room) return;
      this.call('msg', { type, data }).then(r => {
        if (r && r.seats) this.bus.emit('seats', r.seats);
      }).catch(() => { });
    }
    leave() {
      this.running = false;
      if (this.room) this.call('leave', {}).catch(() => { });
      this.room = null;
    }
  }

  /* ---------------- 同机多窗口降级通道 ---------------- */
  class LocalTransport {
    constructor(cid, bus) {
      this.cid = cid; this.bus = bus; this.room = null; this.ch = null; this.mq = null;
      this.pendingRandom = null;
    }
    open(code, seat) {
      this.closeCh();
      this.room = code; this.seat = seat;
      if (typeof BroadcastChannel === 'undefined') return;   // 旧版 iOS 容错
      try { this.ch = new BroadcastChannel('ragdoll-duel-room-' + code); }
      catch (e) { this.ch = null; return; }
      this.ch.onmessage = e => {
        const m = e.data;
        if (!m || m.from === this.cid) return;
        if (m.type === 'hello') {
          // 房主回应座位信息
          if (this.seat === 0) {
            this.post('welcome', { seat: 1, cid: m.from });
            this.bus.emit('seats', [this.cid, m.from]);
          }
        } else if (m.type === 'welcome') {
          if (this.seat !== 0) this.bus.emit('seats', [m.from, this.cid]);
        } else if (m.type === 'bye') {
          this.bus.emit('seats', [this.seat === 0 ? this.cid : null, this.seat === 0 ? null : this.cid]);
        } else {
          this.bus.emit('msg', { type: m.type, data: m.data, from: m.from });
        }
      };
    }
    post(type, data) {
      if (this.ch) this.ch.postMessage({ type, data, from: this.cid, t: Date.now() });
    }
    async create() {
      const code = CODE();
      this.open(code, 0);
      this.bus.emit('seats', [this.cid, null]);
      return { room: code, seat: 0 };
    }
    async join(code) {
      code = String(code).trim();
      this.open(code, 1);
      this.post('hello', {});
      this.bus.emit('seats', [null, this.cid]);
      return { room: code, seat: 1 };
    }
    async random() {
      if (typeof BroadcastChannel === 'undefined') {
        throw new Error('当前浏览器不支持联机，请选择单人 / 本地双人模式');
      }
      return new Promise((resolve, reject) => {
        const q = new BroadcastChannel('ragdoll-duel-match');
        const cleanup = () => { try { q.close(); } catch (e) { } };
        const timer = setTimeout(() => { cleanup(); reject(new Error('暂时没有在线对手，请稍后重试或改用房间号')); }, 11000);
        const settle = async (code, seat) => {
          clearTimeout(timer); cleanup();
          if (seat === 0) { const r = await this.create(); resolve(r); }
          else { const r = await this.join(code); resolve(r); }
        };
        q.onmessage = e => {
          const m = e.data;
          if (!m || m.from === this.cid) return;
          if (m.type === 'looking') {
            const code = CODE();
            const hostCid = [this.cid, m.from].sort()[0];
            const seat = hostCid === this.cid ? 0 : 1;
            q.postMessage({ type: 'paired', code, to: m.from, from: this.cid });
            settle(code, seat);
          } else if (m.type === 'paired' && m.to === this.cid) {
            const hostCid = [this.cid, m.from].sort()[0];
            settle(m.code, hostCid === this.cid ? 0 : 1);
          }
        };
        q.postMessage({ type: 'looking', from: this.cid });
      });
    }
    send(type, data) { this.post(type, data); }
    closeCh() { if (this.ch) { try { this.ch.postMessage({ type: 'bye', from: this.cid }); this.ch.close(); } catch (e) { } this.ch = null; } }
    leave() { this.closeCh(); this.room = null; }
  }

  /* ---------------- 对外统一接口 ---------------- */
  class NetClient extends Bus {
    constructor() {
      super();
      this.cid = uid();
      this.mode = 'none';
      this.room = null; this.seat = -1; this.seats = [null, null];
      this.tr = null;
      this.on('msg', m => { if (m && m.type) this.emit(m.type, m.data); });
    }

    async init() {
      if (location.protocol === 'file:') return this.useLocal('本地文件模式');
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1200);
        const res = await fetch('/api/net', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cid: this.cid, a: 'ping' }), signal: ctrl.signal
        });
        clearTimeout(t);
        const j = await res.json();
        if (j && j.ok) {
          this.mode = 'server'; this.tr = new HttpTransport(this.cid, this);
          this.emit('transport', '已连接联机服务器 · 可与好友跨设备对战');
          return 'server';
        }
      } catch (e) { /* 降级 */ }
      return this.useLocal('未检测到联机服务器 · 已启用同机双窗口对战');
    }
    useLocal(msg) {
      this.mode = 'local';
      this.tr = new LocalTransport(this.cid, this);
      const bc = typeof BroadcastChannel !== 'undefined';
      this.emit('transport', bc
        ? msg + '（运行 node server.js 可开启跨设备联机）'
        : '当前环境不支持联机，请使用单人 / 本地双人模式');
      return 'local';
    }
    onSeats(fn) {
      this.on('seats', s => {
        this.seats = s || [null, null];
        fn(this.seats);
      });
    }
    async create() { const r = await this.tr.create(); return this.setRoom(r); }
    async join(code) { const r = await this.tr.join(code); return this.setRoom(r); }
    async random() { const r = await this.tr.random(); return this.setRoom(r); }
    setRoom(r) { this.room = r.room; this.seat = r.seat; return r; }
    get isHost() { return this.seat === 0; }
    send(type, data) { if (this.tr) this.tr.send(type, data); }
    leave() { if (this.tr) this.tr.leave(); this.room = null; this.seat = -1; this.seats = [null, null]; }
  }

  /* ---------------- 快照插值缓冲 ---------------- */
  class SnapshotBuffer {
    constructor(delay) { this.buf = []; this.delay = delay || 110; }
    push(s) { this.buf.push({ s, t: performance.now() }); if (this.buf.length > 20) this.buf.shift(); }
    clear() { this.buf.length = 0; }
    /** 返回 {a,b,t} 或 null */
    sample() {
      if (this.buf.length < 1) return null;
      const target = performance.now() - this.delay;
      let i = this.buf.length - 1;
      while (i > 0 && this.buf[i].t > target) i--;
      const a = this.buf[Math.max(0, i - 1)], b = this.buf[Math.min(this.buf.length - 1, i + 1)] || this.buf[i];
      if (!a || !b) return { a: this.buf[0].s, b: this.buf[0].s, t: 1 };
      const span = Math.max(1, b.t - a.t);
      const t = Physics.clamp((target - a.t) / span, 0, 1);
      return { a: a.s, b: b.s, t, latest: this.buf[this.buf.length - 1].s };
    }
    /** 把插值结果写入世界（ix/iy = 上一帧，x/y = 当前帧） */
    apply(world, res) {
      if (!res) return null;
      world.restore(res.a);
      world.restore(res.b);
      return res.latest || res.b;
    }
  }

  global.Net = { NetClient, SnapshotBuffer, HttpTransport, LocalTransport };
})(window);
