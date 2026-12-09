/* =========================================================
 * 火柴人对战 · 静态服务 + 联机中继（零依赖）
 * 运行：node server.js   然后访问 http://localhost:3000
 * 协议：POST /api/net  { cid, room, a: action, d: data }
 *   ping / create / join / random / poll / msg / leave
 * 长轮询无需 WebSocket，任何静态代理环境都能穿透。
 * ======================================================= */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2'
};

const rooms = new Map();          // code -> { code, players:[cid|null,cid|null], queues:Map, created }
const pending = new Map();        // cid -> { res, timer }  长轮询挂起
const matchQueue = [];            // { cid, res, timer }
let msgSeq = 0;

function send(res, obj) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function roomSeats(room) { return [room.players[0] || null, room.players[1] || null]; }
function seatOf(room, cid) { return room.players.indexOf(cid); }
function otherOf(room, cid) { const i = seatOf(room, cid); return room.players[1 - i]; }
function getRoom(code) { return rooms.get(String(code || '')); }

function deliver(room, toCid, msg) {
  if (!toCid) return;
  if (!room.queues.has(toCid)) room.queues.set(toCid, []);
  room.queues.get(toCid).push(msg);
  const p = pending.get(toCid);
  if (p) { clearTimeout(p.timer); pending.delete(toCid); flush(toCid, p.res, room); }
}
function flush(cid, res, room) {
  const q = room && room.queues.get(cid);
  const msgs = q ? q.splice(0) : [];
  send(res, { ok: true, msgs, seats: room ? roomSeats(room) : undefined });
}
function makeRoom(code) {
  const room = { code, players: [null, null], queues: new Map(), created: Date.now() };
  rooms.set(code, room);
  return room;
}
function pairRoom(firstCid, secondCid) {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const room = makeRoom(code);
  room.players[0] = firstCid;
  room.players[1] = secondCid;
  return room;
}

function handleApi(req, res, body) {
  const b = body || {};
  const cid = String(b.cid || '');
  let code = String(b.room || '');
  const a = b.a || 'ping';
  if (!cid) return send(res, { ok: false, error: 'missing cid' });

  if (a === 'ping') return send(res, { ok: true, mode: 'relay', v: 1 });

  if (a === 'create') {
    const c = String(b.d && b.d.code || Math.floor(100000 + Math.random() * 900000));
    let room = getRoom(c);
    if (!room) room = makeRoom(c);
    if (room.players[0] && room.players[0] !== cid) {
      // 撞号则换一个
      const c2 = String(Math.floor(100000 + Math.random() * 900000));
      room = makeRoom(c2); code = c2;
    }
    room.players[0] = cid;
    return send(res, { ok: true, room: room.code, seat: 0, seats: roomSeats(room) });
  }

  if (a === 'join') {
    const room = getRoom(code);
    if (!room) return send(res, { ok: false, error: '房间不存在，请检查房间号' });
    if (room.players[1] && room.players[1] !== cid) return send(res, { ok: false, error: '房间已满' });
    if (room.players[0] === cid) return send(res, { ok: true, room: room.code, seat: 0, seats: roomSeats(room) });
    room.players[1] = cid;
    deliver(room, room.players[0], { type: 'peer', data: { cid }, seq: ++msgSeq });
    return send(res, { ok: true, room: room.code, seat: 1, seats: roomSeats(room) });
  }

  if (a === 'random') {
    const idx = matchQueue.findIndex(q => q.cid !== cid);
    if (idx >= 0) {
      const q = matchQueue.splice(idx, 1)[0];
      clearTimeout(q.timer);
      const room = pairRoom(q.cid, cid);
      send(q.res, { ok: true, room: room.code, seat: 0, seats: roomSeats(room) });
      deliver(room, q.cid, { type: 'peer', data: { cid }, seq: ++msgSeq });
      return send(res, { ok: true, room: room.code, seat: 1, seats: roomSeats(room) });
    }
    const entry = { cid, res };
    entry.timer = setTimeout(() => {
      const i = matchQueue.indexOf(entry);
      if (i >= 0) matchQueue.splice(i, 1);
      send(res, { ok: true, error: '暂时没有在线对手，请稍后重试或改用房间号' });
    }, 10500);
    matchQueue.push(entry);
    return; // 挂起等待配对
  }

  const room = getRoom(code);
  if (a === 'poll') {
    if (!room || seatOf(room, cid) < 0) return send(res, { ok: true, msgs: [] });
    const q = room.queues.get(cid);
    if (q && q.length) return flush(cid, res, room);
    const entry = { res };
    entry.timer = setTimeout(() => {
      if (pending.get(cid) === entry) pending.delete(cid);
      flush(cid, res, room);
    }, 1100);
    pending.set(cid, entry);
    return;
  }

  if (a === 'msg') {
    if (!room) return send(res, { ok: true, msgs: [], seats: undefined });
    const d = b.d || {};
    const msg = { type: d.type || 'raw', data: d.data, from: cid, seq: ++msgSeq };
    deliver(room, otherOf(room, cid), msg);
    return send(res, { ok: true, seats: roomSeats(room) });
  }

  if (a === 'leave') {
    if (room) {
      // 必须在清空座位之前算出对手，否则 seatOf(cid) 会返回 -1 导致 bye 发不出去
      const peer = otherOf(room, cid);
      const seat = seatOf(room, cid);
      if (seat >= 0) room.players[seat] = null;
      deliver(room, peer, { type: 'bye', data: {}, seq: ++msgSeq });
      room.queues.delete(cid);
      if (!room.players[0] && !room.players[1]) rooms.delete(room.code);
    }
    const qi = matchQueue.findIndex(q => q.cid === cid);
    if (qi >= 0) { clearTimeout(matchQueue[qi].timer); matchQueue.splice(qi, 1); }
    return send(res, { ok: true });
  }
  return send(res, { ok: false, error: 'unknown action' });
}

function serveStatic(req, res) {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') {
    // 最终交付文件优先；index.html 作为模块化开发入口保留
    p = fs.existsSync(path.join(ROOT, '火柴人对战.html')) ? '/火柴人对战.html' : '/index.html';
  }
  const full = path.join(ROOT, path.normalize(p));
  if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404 Not Found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && (req.url || '').split('?')[0] === '/api/net') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw || '{}'); } catch (e) { body = {}; }
      try { handleApi(req, res, body); } catch (e) { send(res, { ok: false, error: String(e.message || e) }); }
    });
    return;
  }
  if (req.method === 'GET' && (req.url || '').split('?')[0] === '/api/health') {
    return send(res, { ok: true, rooms: rooms.size, players: matchQueue.length });
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  serveStatic(req, res);
});

setInterval(() => {
  const now = Date.now();
  rooms.forEach((r, k) => { if (now - r.created > 2 * 60 * 60 * 1000) rooms.delete(k); });
}, 60000).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log('火柴人对战已启动: http://localhost:' + PORT);
  console.log('联机中继: POST /api/net （房间号 / 随机匹配 / 长轮询同步）');
});
