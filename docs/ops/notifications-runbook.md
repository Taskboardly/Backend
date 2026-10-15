# Runbook vận hành Notification

Tài liệu cho người vận hành BE (API + worker) của tính năng notification: in-app realtime (Socket.IO), email (BullMQ + Brevo), cron due-date, cleanup. Kế hoạch và contract: `docs/plan/notifications/README.md`; API: `docs/api/notifications.md`, `docs/api/status.md`.

## Biến môi trường

| Key | Mặc định | Ý nghĩa | Đổi khi nào |
| --- | --- | --- | --- |
| `REDIS_HOST`, `REDIS_PORT` | `localhost`, `6379` | Redis dùng chung cho refresh token, BullMQ và Socket.IO adapter | Theo hạ tầng |
| `SOCKET_PATH` | `/socket.io` | Path engine.io, không chịu `API_PREFIX`; FE phải đặt `NEXT_PUBLIC_SOCKET_PATH` cùng giá trị | Khi reverse proxy cần path riêng |
| `SOCKET_MAX_SOCKETS_PER_USER` | `10` | Số socket tối đa mỗi user (đếm qua `fetchSockets`, toàn cụm khi bật Redis adapter) | Người dùng mở nhiều tab/thiết bị |
| `SOCKET_REDIS_ADAPTER_ENABLED` | `false` | `true` = Socket.IO emit xuyên instance qua Redis pub/sub | **Bắt buộc `true` ở mọi instance khi chạy ≥ 2 instance** |
| `NOTIFICATION_EMAIL_ENABLED` | `true` | `false` = không gửi mail, scheduler `digest` bị gỡ; in-app vẫn chạy | Môi trường không có Brevo |
| `NOTIFICATION_WORKER_ENABLED` | `true` | `true` = process này chạy worker 2 queue (`notification-email`, `notification-cron`) và đăng ký job scheduler; `false` = chỉ API + enqueue | `false` ở các instance API khi đã có worker riêng |
| `NOTIFICATION_DIGEST_CRON` | `0 8 * * *` | Lịch gửi mail gom ngày (queue `notification-email`, job `digest`) | Theo múi giờ người dùng |
| `NOTIFICATION_DUE_CRON` | `0 8 * * *` | Lịch quét card đến hạn / quá hạn (job `due-soon`, `overdue`) | Theo múi giờ người dùng |
| `NOTIFICATION_CLEANUP_CRON` | `0 3 * * 0` | Lịch xóa cứng thông báo cũ (job `cleanup`) | Giờ thấp tải |
| `NOTIFICATION_CRON_TIMEZONE` | `Asia/Ho_Chi_Minh` | Timezone IANA cho 3 cron **và** ranh giới "ngày" của due-date (không phụ thuộc TZ server). Sai tên → app fail lúc boot (Joi) | Người dùng ở múi giờ khác |
| `NOTIFICATION_RETENTION_DAYS` | `90` | Thông báo tạo trước N ngày và đã đọc hoặc đã xóa mềm bị xóa cứng; chưa đọc giữ vô hạn | Chính sách lưu trữ |
| `BULL_BOARD_ENABLED` | `false` | `true` = mount Bull Board tại `/queues` (chỉ khi `NODE_ENV != production`) | Dev/staging nội bộ |
| `BREVO_API_KEY`, `MAIL_SENDER_*`, `FRONTEND_URL` | — | Provider mail và link trong mail | Theo môi trường |

Thiếu key → dùng mặc định (`allowUnknown`, Joi default). `.env.example` liệt kê đủ.

## Topology A – 1 instance (mặc định, demo đồ án)

```txt
FE (Next) ──REST + Socket.IO──▶ BE (API + worker, cùng process) ──▶ Postgres
                                        └──▶ Redis (BullMQ queue, refresh token)
```

- `SOCKET_REDIS_ADAPTER_ENABLED=false` (adapter in-memory), `NOTIFICATION_WORKER_ENABLED=true`, `BULL_BOARD_ENABLED=true` tùy chọn ở dev.
- Một process làm cả API, socket, worker email, cron. Đủ cho demo và team nhỏ.

## Topology B – N instance

```txt
FE ──▶ LB (sticky hoặc websocket-only) ──▶ api-1 … api-N (WORKER=false, REDIS_ADAPTER=true)
                                             api-worker (WORKER=true, REDIS_ADAPTER=true, 1 bản)
                                             └── Postgres, Redis dùng chung
```

- `SOCKET_REDIS_ADAPTER_ENABLED=true` ở **mọi** instance (kể cả worker, vì worker cũng dispatch → publish). Thiếu ở một instance → thông báo tạo ở instance đó chỉ tới client đang nối chính nó.
- `NOTIFICATION_WORKER_ENABLED=true` ở **đúng một** instance (service `api-worker`), `false` ở các instance còn lại. BullMQ vẫn đảm bảo mỗi job chỉ một worker lấy nếu lỡ bật nhiều, nhưng nhiều worker cùng poll Redis là lãng phí.
- Load balancer: transport `polling` của Socket.IO cần sticky session (cookie hoặc `ip_hash`); nếu không, FE phải dùng `transports: ['websocket']`. Không sticky + polling → `400 Session ID unknown` (giới hạn Socket.IO, không phải lỗi adapter).
- Khác domain FE/BE: `CORS_ORIGINS` phải có origin FE, cookie `accessToken` cần `SameSite=None; Secure` (xem plan README 4.6); FE `NEXT_PUBLIC_SOCKET_URL` trỏ origin BE.
- `SOCKET_MAX_SOCKETS_PER_USER` đếm toàn cụm qua `fetchSockets()` của adapter (timeout mặc định 5 s).

## Worker process

- Docker Compose: `docker compose --profile worker up -d` khởi động thêm `api-worker` (cùng image, `NOTIFICATION_WORKER_ENABLED=true`, `BULL_BOARD_ENABLED=false`, `command: node dist/main.js` — không chạy `prisma migrate deploy`, `api` đã migrate). Khi bật profile này đặt `NOTIFICATION_WORKER_ENABLED=false` trong `.env` cho `api`.
- Worker vẫn mở HTTP (dùng `GET /api/v1/health` làm healthcheck nội bộ), không cần expose port ra ngoài.
- Scale worker = 1. Không có entrypoint riêng (`main.worker.ts`), tách process hoàn toàn bằng env (D25).
- Worker được tạo với `autorun: false` và chỉ `run()` ở `onApplicationBootstrap` khi `NOTIFICATION_WORKER_ENABLED=true`; instance tắt worker không đăng ký scheduler.

## Lịch chạy (job scheduler)

| Scheduler id | Queue | Env lịch | Việc làm |
| --- | --- | --- | --- |
| `digest` | `notification-email` | `NOTIFICATION_DIGEST_CRON` | Gom thông báo chưa đọc, chưa gửi mail trong 24 h thành 1 mail/user (bật EMAIL theo preference) |
| `due-soon` | `notification-cron` | `NOTIFICATION_DUE_CRON` | Card có `dueDate` ∈ [hôm nay, ngày mai] (theo `NOTIFICATION_CRON_TIMEZONE`), chưa xong, có assignee → `CARD_DUE_SOON` cho assignee |
| `overdue` | `notification-cron` | `NOTIFICATION_DUE_CRON` | Card `dueDate` < hôm nay, chưa xong, quá hạn ngày thứ 1, 4, 7, … ≤ 30 → `CARD_OVERDUE` cho assignee + ADMIN/PM của board |
| `cleanup` | `notification-cron` | `NOTIFICATION_CLEANUP_CRON` | Xóa cứng theo lô 1000 dòng tạo trước `now − NOTIFICATION_RETENTION_DAYS` và (đã đọc hoặc đã xóa mềm); tối đa 200 lô/lần |

- **"Chưa xong"** = card, cột, board chưa xóa mềm và cột **không** phải cột có `position` lớn nhất của board (D22). Giới hạn: board 1 cột → mọi card coi là xong; cột "Done" đặt giữa board → không nhận ra.
- **Một lần mỗi ngày**: trước khi emit, job kiểm bảng `notifications` theo `type + cardId + created_at ≥ 00:00` của ngày (theo timezone). Đã đọc/đã xóa mềm vẫn tính là đã nhắc. Đổi `NOTIFICATION_CRON_TIMEZONE` giữa ngày có thể nhắc thêm 1 lần trong ngày chuyển đổi.
- Đổi cron/timezone → restart worker; `upsertJobScheduler` cập nhật lịch trên cùng id, không tạo scheduler thứ hai; id lạ trên queue `notification-cron` bị xóa và log `warn`.
- Worker down qua giờ chạy → khi bật lại BullMQ chạy job trễ **một lần** (không chạy bù nhiều lần); `today` tính theo thời điểm chạy thật.
- Xem, promote, retry job: Bull Board (`/queues`, mục dưới). `returnvalue` của job là summary (`scanned`, `emitted`, `skipped*`, `deleted`…).
- Emit từ job là fire-and-forget: job `completed` trước khi listener ghi DB; listener lỗi → không có dòng → ngày mai nhắc lại (xem log `NotificationsListener`).
- `CARD_DUE_SOON`/`CARD_OVERDUE` có `actor = null`; preference `IN_APP` tắt → không ghi dòng; `EMAIL` bật → đi `digest` (không gửi tức thì).

## Bull Board

- Mount tại `http://<host>:<PORT>/queues` (ngoài `API_PREFIX`) khi `NODE_ENV != production` **và** `BULL_BOARD_ENABLED=true`. Production không mount, `/queues` → 404, package nằm ở devDependencies và chỉ import động nên image `npm ci --omit=dev` vẫn chạy.
- Bảo vệ bằng phiên đăng nhập của chính app: cookie `accessToken` (đăng nhập FE cùng host) hoặc header `Authorization: Bearer <accessToken>`; thiếu/sai → `401` JSON. Không có Basic Auth hay phân quyền theo role: mọi user đăng nhập ở dev đều xem được queue (job data chỉ có `notificationId`, không PII). Staging công khai → để `BULL_BOARD_ENABLED=false`.
- Helmet CSP tắt ở non-production nên UI (inline script) tải được.

## Sự cố

| Triệu chứng | Nguyên nhân | Xử lý |
| --- | --- | --- |
| Socket cục bộ vẫn nhận, nhưng client nối instance khác không nhận; `GET /v1/status` `queues.* = null`; `/v1/health` `redis: down`; log `Redis adapter client error` | Redis down giữa phiên | Khôi phục Redis; adapter và BullMQ tự reconnect, không cần restart. Job tới giờ trong lúc Redis down sẽ chạy trễ một lần |
| Log `Cannot connect Redis for Socket.IO adapter, falling back`; `status.sockets.adapter = memory` dù env `true` | Redis down lúc boot | App vẫn listen, socket cục bộ chạy; restart instance sau khi Redis lên để bật lại adapter |
| Bull Board tab Failed có job `due-soon`/`overdue`/`cleanup` với stack Postgres; log `Job … failed (attempt n)` | Postgres down khi job chạy | BullMQ retry 3 lần (backoff 5/10/20 s) rồi Failed; bấm Retry trong Bull Board hoặc chờ lần chạy sau (idempotent theo ngày) |
| Không có scheduler trong tab Delayed; không thấy log `Job schedulers ready` | Instance có `NOTIFICATION_WORKER_ENABLED=false`, hoặc Redis lỗi lúc boot, hoặc cron sai cú pháp (log `Register job schedulers failed`) | Kiểm env ở instance worker; sửa cron; restart worker |
| Thông báo due trùng trong ngày | Promote tay 2 lần cách nhau < 1 s (listener chưa kịp ghi), hoặc đổi timezone giữa ngày | Chấp nhận; không promote liên tiếp |
| Card quá hạn không ai nhận | Card không assignee và board không có ADMIN/PM active | Thêm PM hoặc gán assignee (D23) |
| Card ở cột "Done" vẫn bị nhắc | Cột Done không phải cột cuối (position lớn nhất) | Kéo cột Done xuống cuối board (giới hạn D22) |
| `/queues` → 401 | Chưa đăng nhập hoặc token hết hạn | Đăng nhập FE cùng host rồi tải lại, hoặc gửi Bearer |
| `/queues` → 404 | `NODE_ENV=production` hoặc `BULL_BOARD_ENABLED=false`; `/api/v1/queues` không tồn tại (ngoài prefix) | Chỉ bật ở dev |
| Socket.IO `400 Session ID unknown` sau LB | Polling không sticky | Sticky session hoặc websocket-only |
| `"NOTIFICATION_CRON_TIMEZONE" contains an invalid value` lúc boot | Tên IANA sai | Sửa env |

## Kiểm tra sau deploy

```bash
curl -s http://localhost:8017/api/v1/health | jq .item.services        # postgres/redis up
curl -s http://localhost:8017/api/v1/status | jq .item.notifications   # sockets.adapter (memory|redis), worker.enabled, queues.*
docker exec be_02_redis_dev redis-cli KEYS 'bull:notification-cron:repeat:*'   # 3 key: due-soon, overdue, cleanup (ở instance worker)
grep -E "Job schedulers ready|Socket.IO Redis adapter enabled|worker started" logs/app-*.log | tail
```

Hai instance: nối một client Socket.IO vào instance B, tạo sự kiện ở instance A (gán card) → client nhận `notification.new` < 1 s. Promote `due-soon` trong Bull Board → log `Due-date job due-soon done: {...}`; promote lại → `skippedNotified` tăng, không dòng mới.
