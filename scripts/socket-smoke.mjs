// node scripts/socket-smoke.mjs <accessToken> [count=2]
// Mở N "tab" Socket.IO cùng user tới http://localhost:8017/notifications và in mọi event nhận được.
import { io } from 'socket.io-client';

const [token, count = '2'] = process.argv.slice(2);
if (!token) {
  console.error('Usage: node scripts/socket-smoke.mjs <accessToken> [count]');
  process.exit(1);
}

const base = process.env.SOCKET_BASE_URL ?? 'http://localhost:8017';
for (let i = 0; i < Number(count); i++) {
  const s = io(`${base}/notifications`, {
    path: process.env.SOCKET_PATH ?? '/socket.io',
    transports: ['websocket', 'polling'],
    extraHeaders: { cookie: `accessToken=${token}` },
  });
  s.on('connect', () => console.log(`[tab${i}] connected`, s.id, 'active=', s.active));
  s.on('connect_error', (e) => console.log(`[tab${i}] connect_error`, e.message, 'active=', s.active));
  s.on('notification.new', (n) => console.log(`[tab${i}] new`, n.id, n.type));
  s.on('notification.unread-count', (p) => console.log(`[tab${i}] unread`, p.unreadCount));
  s.on('notification.session', (p) => console.log(`[tab${i}] session`, p.reason));
  s.on('disconnect', (r) => console.log(`[tab${i}] disconnect`, r));
}
