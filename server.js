// Motor Tricks online server: rooms, player state, text chat, voice relay, owner tools.
// Deploy on Render: Build "npm install", Start "node server.js". Optional env var OWNER_CODE.
const http = require('http');
const { WebSocketServer } = require('ws');
const OWNER_CODE = process.env.OWNER_CODE || 'ownermenu12';
const MAX_PLAYERS = 10;
const LIMITS = { state: 30, chat: 3, voice: 12, world: 4, admin: 10, owner: 2 }; // messages per second

const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('motor tricks server ok'); });
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 24000 });
const rooms = new Map(); // code -> { map, clients:Set }

const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const bcast = (room, o, except) => { for (const c of room.clients) if (c !== except) send(c, o); };
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').slice(0, n);

function allow(ws, type) {
  const now = Date.now(), r = ws.rate[type] || (ws.rate[type] = { t: now, n: 0 });
  if (now - r.t >= 1000) { r.t = now; r.n = 0; }
  return ++r.n <= (LIMITS[type] || 5);
}
function leave(ws) {
  const room = ws.room; if (!room) return;
  room.clients.delete(ws);
  bcast(room, { type: 'leave', id: ws.pid });
  if (!room.clients.size) rooms.delete(ws.code);
  ws.room = null;
}

wss.on('connection', (ws) => {
  ws.rate = {}; ws.alive = true; ws.room = null; ws.isOwner = false;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('close', () => leave(ws));
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    let d; try { d = JSON.parse(raw); } catch (_) { return; }
    if (!d || typeof d.type !== 'string') return;

    if (d.type === 'join') {
      if (ws.room) return;
      const code = clean(d.room, 14).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'BRIXHAM1';
      const map = clean(d.map, 20);
      let room = rooms.get(code);
      if (room && room.clients.size && room.map !== map) { send(ws, { type: 'error', code: 'MAP_MISMATCH', map: room.map, message: 'This room is on another map.' }); return; }
      if (room && room.clients.size >= MAX_PLAYERS) { send(ws, { type: 'error', code: 'ROOM_FULL', message: 'Room is full (10 riders).' }); return; }
      if (!room) { room = { map, clients: new Set() }; rooms.set(code, room); }
      let pid = clean(d.id, 20) || 'p_' + Math.random().toString(36).slice(2, 9);
      for (const c of room.clients) if (c.pid === pid) pid += '_' + Math.random().toString(36).slice(2, 4);
      Object.assign(ws, { pid, code, room, pname: clean(d.name, 16) || 'Rider', map, st: { id: pid, name: clean(d.name, 16) || 'Rider', map, x: 0, y: 0, z: 0, h: 0, col: num(d.col), own: 0 } });
      room.clients.add(ws);
      send(ws, { type: 'joined', id: pid });
      send(ws, { type: 'roster', players: [...room.clients].filter((c) => c !== ws).map((c) => c.st) });
      return;
    }
    if (!ws.room) return;
    const room = ws.room;
    if (!allow(ws, d.type)) return;

    switch (d.type) {
      case 'state':
        ws.pname = clean(d.name, 16) || ws.pname;
        ws.st = { id: ws.pid, name: ws.pname, map: ws.map, x: num(d.x), y: num(d.y), z: num(d.z), h: num(d.h), col: num(d.col), own: ws.isOwner && d.own ? 1 : 0 };
        bcast(room, Object.assign({ type: 'state' }, ws.st), ws);
        break;
      case 'owner':
        ws.isOwner = clean(d.code, 40) === OWNER_CODE;
        break;
      case 'chat': {
        const text = clean(d.text, 140).trim();
        if (text) bcast(room, { type: 'chat', from: ws.pid, name: ws.pname, own: ws.isOwner && ws.st.own ? 1 : 0, text }, ws);
        break;
      }
      case 'voice':
        if (typeof d.d === 'string' && d.d.length < 9000) bcast(room, { type: 'voice', from: ws.pid, d: d.d }, ws);
        break;
      case 'world':
        if (ws.isOwner && d.cfg && typeof d.cfg === 'object') bcast(room, { type: 'world', from: ws.pid, srv: 1, cfg: d.cfg }, ws);
        break;
      case 'admin':
        if (!ws.isOwner) break;
        for (const c of room.clients) {
          if (c.pid === d.to) send(c, { type: 'admin', from: ws.pid, srv: 1, to: c.pid, action: clean(d.action, 10), amt: num(d.amt), on: !!d.on, ban: d.ban ? 1 : 0 });
        }
        break;
      case 'leave':
        leave(ws);
        break;
    }
  });
});

setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; try { ws.ping(); } catch (_) {} } }, 30000);
server.listen(process.env.PORT || 8080, () => console.log('motor tricks server listening'));
