// node scripts/notification-latency.mjs [runs=20] [cardCode=PIPC-1]
// Đo hành động (PUT /cards/:id gán assignee) → socket `notification.new` CARD_ASSIGNED ở người nhận.
// Cần BE chạy (API_URL, mặc định http://localhost:8017/api/v1) + seed 01 (admin/member). Node ≥ 20 (fetch, getSetCookie).
import { io } from 'socket.io-client';

const API = process.env.API_URL ?? 'http://localhost:8017/api/v1';
const ORIGIN = new URL(API).origin; // không dùng API_ROOT có /api (README 4.6, D16)
const [runs = '20', cardCode = 'PIPC-1'] = process.argv.slice(2);

const login = async (email, password) => {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login ${email} → ${res.status}`);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const body = await res.json(); // ResponseInterceptor bọc { item }
  return { cookie, user: body.item ?? body };
};
const api = (path, cookie, init = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
const waitFor = (socket, type) =>
  new Promise((resolve) => {
    const handler = (n) => {
      if (n.type === type) {
        socket.off('notification.new', handler);
        resolve(Date.now());
      }
    };
    socket.on('notification.new', handler);
  });
const pct = (arr, p) =>
  [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))];

const admin = await login('admin@example.com', 'Admin@123456');
await new Promise((r) => setTimeout(r, 1100)); // 2 login cùng giây → refresh token trùng (P2002)
const member = await login('member@example.com', 'Member@123456');
const boards = await (await api('/boards', admin.cookie)).json();
const board = (boards.items ?? boards).find((b) => b.boardCode === cardCode.split('-')[0]);
if (!board) throw new Error(`board ${cardCode.split('-')[0]} not found`);
const cards = await (await api(`/boards/${board.id}/cards?limit=100`, admin.cookie)).json();
const card = (cards.items ?? cards).find((c) => c.cardCode === cardCode);
if (!card) throw new Error(`card ${cardCode} not found`);

const t0handshake = Date.now();
const socket = io(`${ORIGIN}/notifications`, {
  path: process.env.SOCKET_PATH ?? '/socket.io',
  transports: ['websocket'],
  extraHeaders: { cookie: admin.cookie },
});
await new Promise((res, rej) => {
  socket.once('connect', res);
  socket.once('connect_error', rej);
});
const handshakeMs = Date.now() - t0handshake;

const eventMs = [];
const requestMs = [];
for (let i = 0; i < Number(runs); i++) {
  // reset: member gán cho chính mình → admin (người tạo) nhận CARD_UPDATED; chờ xong rồi mới đo
  const resetDone = waitFor(socket, 'CARD_UPDATED');
  await api(`/cards/${card.id}`, member.cookie, {
    method: 'PUT',
    body: JSON.stringify({ assigneeUserId: member.user.id }),
  });
  await resetDone;
  // đo: member gán cho admin → admin nhận CARD_ASSIGNED
  const got = waitFor(socket, 'CARD_ASSIGNED');
  const t0 = Date.now();
  const res = await api(`/cards/${card.id}`, member.cookie, {
    method: 'PUT',
    body: JSON.stringify({ assigneeUserId: admin.user.id }),
  });
  requestMs.push(Date.now() - t0);
  if (res.status !== 200) throw new Error(`PUT /cards/${card.id} → ${res.status}`);
  eventMs.push((await got) - t0);
}
console.log(
  JSON.stringify(
    {
      runs: eventMs.length,
      handshake_ms: handshakeMs,
      request_ms: { p50: pct(requestMs, 50), p95: pct(requestMs, 95) },
      action_to_event_ms: { p50: pct(eventMs, 50), p95: pct(eventMs, 95), max: Math.max(...eventMs) },
    },
    null,
    2,
  ),
);
socket.close();
