# Notification – Phần 10: Phase 3 – cron due-soon/overdue, cleanup, Redis adapter Socket.IO, Bull Board, vận hành và docs

> Phụ thuộc: 08 · Phase: 3 · Ước lượng: 14 giờ · Trạng thái: [ ] Chưa bắt đầu

Mọi lệnh trong file chạy tại `/home/hiunt/Documents/Hiu/Backlog/BE` (git repo riêng, branch `dev`). Contract dùng ở phần này: event `card.due-soon`/`card.overdue` + `CardDueEvent` (README mục 4.2), rule người nhận `CARD_DUE_SOON`/`CARD_OVERDUE` (README mục 4.3, D22, D23), payload (README mục 4.4), queue/job/env (README mục 4.8), Redis adapter (README mục 4.6 dòng "Scale"), package (README mục 4.9). File này không lặp lại contract, chỉ ghi cách làm và cách kiểm chứng.

## Mục tiêu

Mỗi sáng 08:00 giờ Việt Nam (bất kể timezone server) assignee nhận `CARD_DUE_SOON` cho card đến hạn hôm nay/ngày mai và `CARD_OVERDUE` (assignee + PM của board) cho card quá hạn chưa xong, đúng một lần mỗi ngày kể cả khi chạy nhiều instance hay job retry; thông báo đã đọc quá `NOTIFICATION_RETENTION_DAYS` được xóa cứng theo lô mỗi tuần. Bật `SOCKET_REDIS_ADAPTER_ENABLED=true` thì thông báo phát từ instance A tới client đang nối instance B; Bull Board xem được queue ở dev (không lộ ở production); `GET /v1/status` trả số socket đang nối và độ sâu queue; docs API/dbdiagram/plan/runbook mô tả đúng hệ thống đã chạy.

## Điều kiện bắt đầu

Phần 08 `Done` trong bảng README mục 2 (theo thứ tự bộ plan thì 01–07 cũng đã `Done`; phần này dùng gateway của 05 và BullMQ của 08 — xem "Thay đổi contract đề xuất" #1). Kiểm tra nhanh:

```bash
git status --short                      # 4 file Dockerfile/README.md/docker-compose*.yml đang sửa, KHÔNG gộp vào commit phần này
grep -n "NOTIFICATION_CRON_QUEUE\|NOTIFICATION_JOBS" src/modules/notifications/notification.constants.ts   # 03: tên queue/job
grep -rn "BullModule.forRoot\|registerQueue" src/app.module.ts src/modules/notifications/notifications.module.ts  # 08
grep -n "autorun\|worker.run\|workerEnabled" src/modules/notifications/jobs/notification-email.processor.ts       # 08: cách gate worker
grep -n "workerEnabled\|digestCron" src/config/notification.config.ts                                          # 08: namespace notification
ls src/modules/notifications/notifications.gateway.ts src/modules/notifications/socket/ws-auth.service.ts src/config/socket.config.ts  # 05
grep -n "CARD_DUE_SOON\|CARD_OVERDUE" src/modules/notifications/recipients.resolver.ts src/modules/notifications/notifications.listener.ts  # 03 đã có nhánh chưa?
grep -n "findBoardContext\|findActiveMembersByRole" src/modules/notifications/repositories/notification-context.repository.ts       # 03
grep -n "createManyAndReturn" src/modules/notifications/repositories/notifications.repository.ts               # 03
npm test -- src/modules/notifications   # spec 03/04/05/08 xanh
npm run build
docker ps --format '{{.Names}}' | grep -E 'be_02_(postgres|redis)_dev'   # cần Postgres + Redis dev
```

Phần này **giả định các phần trước cung cấp** (đối chiếu ở Bước 1; nếu tên khác, dùng tên thật của repo và ghi vào "Thay đổi contract đề xuất"):

| Thành phần | Phần | Phần 10 cần |
| --- | --- | --- |
| `NOTIFICATION_CRON_QUEUE = 'notification-cron'`, `NOTIFICATION_JOBS.DUE_SOON/OVERDUE/CLEANUP`, hằng job option mặc định (`attempts: 3`, backoff, `removeOnComplete: 100`, `removeOnFail: 1000`) | 03/08 | dùng nguyên, không tạo tên mới |
| `BullModule.forRoot({ connection: { host, port } })` (từ `redis.host`/`redis.port`) và `BullModule.registerQueue({ name: NOTIFICATION_EMAIL_QUEUE })` | 08 | thêm `registerQueue({ name: NOTIFICATION_CRON_QUEUE })` nếu 08 chưa đăng ký |
| `notification.workerEnabled` (`NOTIFICATION_WORKER_ENABLED`), processor email `@Processor(QUEUE, { autorun: false })` + `this.worker.run()` khi worker bật | 08 | cron processor làm y hệt |
| `NotificationsGateway.server` là `Namespace` của `/notifications` (`@WebSocketServer()` trong gateway có `namespace`) | 05 | đếm `server.sockets.size`, đọc `server.adapter` |
| `NotificationContextRepository.findBoardContext(boardId)` → `{ title, boardCode } \| null` (lọc `deletedAt: null`), `findActiveMembersByRole(boardId, roles)` → `{ userId, role }[]` | 03 | listener/resolver nhánh due |
| `RecipientsResolver` có switch theo `NotificationType`; `NotificationsListener` có `@OnEvent` cho từng event; `NotificationsService.dispatch(DispatchCommand)` | 03 | thêm nhánh `CARD_DUE_SOON`/`CARD_OVERDUE` nếu 03 chưa có |
| `emitNotificationEvent(emitter, event, payload)` typed + try/catch trong `notification-events.ts` | 02 | processor emit qua helper này |
| `cookie@^1.1.1` (parse cookie handshake) | 05 | middleware Bull Board parse cookie `accessToken` |

## Phạm vi

### Làm

- `RedisService.duplicate()`; `socket/redis-io.adapter.ts` (`RedisIoAdapter extends IoAdapter`) gắn `@socket.io/redis-adapter` với 2 client node-redis, bật bằng `SOCKET_REDIS_ADAPTER_ENABLED=true`, Redis lỗi → giữ adapter in-memory và log; kiểm chứng 2 instance thật.
- `jobs/due-date.util.ts` (ngày theo timezone, ranh giới ngày, lịch nhắc overdue), `jobs/due-date-reminder.service.ts` (quét card, định nghĩa "chưa xong", idempotency theo ngày, emit `card.due-soon`/`card.overdue`), `jobs/notification-cleanup.service.ts` (xóa cứng theo lô), `jobs/notification-cron.processor.ts` (`@Processor(NOTIFICATION_CRON_QUEUE, { autorun: false, concurrency: 1 })`), `jobs/notification-cron.scheduler.ts` (`upsertJobScheduler` 3 lịch với `tz`).
- Nhánh `CARD_DUE_SOON`/`CARD_OVERDUE` trong `RecipientsResolver` + `NotificationsListener`; method mới trong `NotificationContextRepository` và `NotificationsRepository`.
- Bull Board chỉ non-production: `jobs/bull-board.setup.ts` mount `/queues` bằng `app.use` (không qua global prefix), bảo vệ bằng cookie/Bearer `accessToken` của chính app.
- `notification-metrics.service.ts` + `GET /v1/status` trả `notifications: { sockets, worker, queues }`.
- Env/config/Joi: `SOCKET_REDIS_ADAPTER_ENABLED`, `NOTIFICATION_DUE_CRON`, `NOTIFICATION_CLEANUP_CRON`, `NOTIFICATION_CRON_TIMEZONE`, `NOTIFICATION_RETENTION_DAYS`, `BULL_BOARD_ENABLED` (README mục 4.8); hằng mới trong `notification.constants.ts`.
- Docs: `docs/api/notifications.md` (mục types/payload, realtime, jobs), `docs/api/status.md`, `docs/dbdiagram.dbml` (đối chiếu), `docs/plan/README.md` (thêm phase notification), runbook `docs/ops/notifications-runbook.md`, `README.md` BE, `docker-compose.yml` (env + service `api-worker` profile `worker`).
- Unit test với clock cố định/giả lập; test tay 2 instance, Redis down, Bull Board, cron trigger bằng promote job.

### Không làm (thuộc phần khác — ghi số phần)

- Cài BullMQ, `BullModule.forRoot`, processor email, digest, preferences → **08**.
- Gateway, handshake auth, `user.session-ended` → **05** (phần này chỉ gắn adapter và đọc `server`).
- Payload/DTO/REST/cursor → **03/04**; FE render `CARD_DUE_SOON`/`CARD_OVERDUE` (key i18n `notifications.text.CARD_DUE_SOON/OVERDUE` đã có ở **07**, actor `null` → không hiện avatar).
- Web Push, cờ `isDone` trên `Column`, đổi giờ nhắc theo từng user, timezone theo user → không làm (README mục 3; D22).
- Nâng Nest lên 11.2.6, tách entrypoint worker riêng (`main.worker.ts`) → không làm (D25, D27).
- Ma trận test toàn bộ và kịch bản demo → **11** (phần này chỉ để lại lệnh kiểm chứng để 11 tái dùng).

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `package.json`, `package-lock.json` | Sửa | `@socket.io/redis-adapter@^8.3.0` (dependencies); `@bull-board/api@^9.10.1`, `@bull-board/express@^9.10.1` (devDependencies) |
| `.env.example` | Sửa | 6 key mới (mục 4.8), comment tiếng Việt ngắn |
| `src/config/validation.config.ts` | Sửa | Joi cho 6 key, custom validator timezone |
| `src/config/socket.config.ts` (05) | Sửa | `redisAdapterEnabled` |
| `src/config/notification.config.ts` (08) | Sửa | `dueCron`, `cleanupCron`, `cronTimezone`, `retentionDays`, `bullBoardEnabled` |
| `src/common/enums/config-key.enum.ts` | Sửa (tùy chọn) | `SOCKET_REDIS_ADAPTER_ENABLED`, `NOTIFICATION_*` |
| `src/shared/redis/redis.service.ts` | Sửa | `duplicate()` |
| `src/shared/redis/redis.service.spec.ts` | Sửa/Mới | test `duplicate()` gọi `client.duplicate()` |
| `src/modules/notifications/socket/redis-io.adapter.ts` | Mới | `RedisIoAdapter`: `connectToRedis(redisService)`, `createIOServer`, `close` |
| `src/modules/notifications/socket/redis-io.adapter.spec.ts` | Mới | connect ok → gắn adapter; connect lỗi → false, không gắn; `close` đóng 2 client |
| `src/main.ts` | Sửa | Gắn `RedisIoAdapter` theo env; gọi `setupBullBoard` sau `setupSwagger`, trước `app.listen` |
| `src/modules/notifications/notification.constants.ts` (03) | Sửa | `DUE_SOON_WINDOW_DAYS`, `OVERDUE_REMIND_EVERY_DAYS`, `OVERDUE_REMIND_MAX_DAYS`, `OVERDUE_MANAGER_ROLES`, `DUE_CARDS_BATCH_SIZE`, `CLEANUP_BATCH_SIZE`, `CLEANUP_MAX_BATCHES`, `CLEANUP_BATCH_PAUSE_MS`, `QUEUE_METRICS_TIMEOUT_MS`, `BULL_BOARD_ROUTE` |
| `src/modules/notifications/jobs/due-date.util.ts` | Mới | `toDateKey`, `dbDateToKey`, `keyToDbDate`, `addDays`, `diffDays`, `zonedStartOfDay`, `shouldRemindOverdue` |
| `src/modules/notifications/jobs/due-date.util.spec.ts` | Mới | Ranh giới ngày VN, TZ server khác, lịch nhắc |
| `src/modules/notifications/repositories/notification-context.repository.ts` (03) | Sửa | `dueCardSelect`, `findDueCardsBatch`, `findLastColumnIdByBoard` |
| `src/modules/notifications/repositories/notification-context.repository.spec.ts` | Sửa | assert `where`/`orderBy`/`distinct` |
| `src/modules/notifications/repositories/notifications.repository.ts` (03) | Sửa | `findCardIdsNotifiedSince`, `hardDeleteReadOlderThan` |
| `src/modules/notifications/repositories/notifications.repository.spec.ts` | Sửa | 2 method mới |
| `src/modules/notifications/recipients.resolver.ts` (03) | Sửa | Nhánh `CARD_DUE_SOON` (assignee), `CARD_OVERDUE` (assignee ∪ `OVERDUE_MANAGER_ROLES`) |
| `src/modules/notifications/recipients.resolver.spec.ts` | Sửa | 6 case due |
| `src/modules/notifications/notifications.listener.ts` (03) | Sửa | `handleCardDueSoon`, `handleCardOverdue` → `handleCardDue` |
| `src/modules/notifications/notifications.listener.spec.ts` | Sửa | payload đúng key, actor null, board null → bỏ |
| `src/modules/notifications/jobs/due-date-reminder.service.ts` | Mới | `run(kind, now)` trả `DueRunSummary` |
| `src/modules/notifications/jobs/due-date-reminder.service.spec.ts` | Mới | Clock cố định + fake timers, bảng case ở Bước 6 |
| `src/modules/notifications/jobs/notification-cleanup.service.ts` | Mới | `run(now)` xóa theo lô |
| `src/modules/notifications/jobs/notification-cleanup.service.spec.ts` | Mới | lô 1000, dừng khi < batch, cap batch |
| `src/modules/notifications/jobs/notification-cron.processor.ts` | Mới | `@Processor(NOTIFICATION_CRON_QUEUE, { autorun: false, concurrency: 1 })`, route theo `job.name` |
| `src/modules/notifications/jobs/notification-cron.processor.spec.ts` | Mới | route đúng service; job lạ → warn; worker chỉ `run()` khi bật |
| `src/modules/notifications/jobs/notification-cron.scheduler.ts` | Mới | `onApplicationBootstrap` → `upsertJobScheduler` ×3, xóa scheduler lạ, không chặn bootstrap |
| `src/modules/notifications/jobs/notification-cron.scheduler.spec.ts` | Mới | gọi đúng `pattern`/`tz`; worker tắt → không gọi; Redis lỗi → log, không throw |
| `src/modules/notifications/jobs/bull-board.setup.ts` | Mới | `extractAccessToken`, `createBullBoardAuthMiddleware`, `setupBullBoard(app, { enabled })` (import động) |
| `src/modules/notifications/jobs/bull-board.setup.spec.ts` | Mới | middleware 401/next; `enabled: false` → không mount |
| `src/modules/notifications/notification-metrics.service.ts` | Mới | `collect()` → sockets/worker/queues, timeout Redis |
| `src/modules/notifications/notification-metrics.service.spec.ts` | Mới | adapter memory/redis; `getJobCounts` treo → `null` |
| `src/modules/notifications/notifications.module.ts` (03) | Sửa | providers/exports mới; `registerQueue` cron nếu thiếu |
| `src/app.controller.ts` | Sửa | Inject `NotificationMetricsService`; `getStatus()` async trả thêm `notifications`; DTO Swagger |
| `src/app.controller.spec.ts` | Mới | `getStatus` gộp metrics; metrics lỗi → vẫn 200 với `notifications: null` |
| `test/e2e/create-app.ts` (04/08) | Sửa (nếu cần) | không gì thêm nếu 08 đã có Redis container; adapter/Bull Board chỉ ở `main.ts` nên e2e không đụng |
| `test/e2e/notification-cron.e2e-spec.ts` | Mới (tùy chọn) | Chạy `DueDateReminderService.run` trên Postgres thật, assert bảng `notifications` |
| `docs/api/notifications.md` (04/08) | Sửa | Mục "Notification types and payload", "Realtime (Socket.IO)", "Scheduled jobs" **trước** endpoint đầu tiên |
| `docs/api/status.md` | Sửa | `GET /v1/status` thêm `notifications.*`; ví dụ theo envelope thực tế `{ item }` |
| `docs/dbdiagram.dbml` (01) | Sửa (đối chiếu) | Note retention trên `notifications`; index mới nếu có |
| `docs/plan/README.md` | Sửa | Hàng phase `08` Notification trỏ `notifications/README.md`; nhóm endpoint Notifications |
| `docs/ops/notifications-runbook.md` | Mới | Env, 1 vs nhiều instance, worker process, cron, Redis/Postgres down, troubleshooting |
| `README.md` (BE) | Sửa | Mục "Notification: worker, cron, Bull Board" link runbook (file đang có hunk Docker chưa commit → `git add -p`) |
| `docker-compose.yml` | Sửa | env mới cho `api`; service `api-worker` với `profiles: ["worker"]` (file đang có hunk chưa commit → `git add -p`) |

Không sửa: `prisma/schema.prisma` (không thêm cột; partial index là tùy chọn ở Bước 11), `notifications.gateway.ts` (chỉ đọc `server`), module nghiệp vụ nào (không emit thêm từ cards/comments), `HttpExceptionFilter`/`ResponseInterceptor`.

## Các bước thực hiện

### [ ] Bước 1 – Cài package, env, config, hằng số (1 giờ)

1. Cài (README mục 4.9, khác README: **không** cài `@bull-board/nestjs` — xem "Thay đổi contract đề xuất" #2):

```bash
npm i @socket.io/redis-adapter@^8.3.0
npm i -D @bull-board/api@^9.10.1 @bull-board/express@^9.10.1
node -e "require('@socket.io/redis-adapter'); require('@bull-board/api'); require('@bull-board/api/bullMQAdapter'); require('@bull-board/express'); console.log('ok')"
npm ls express | head -20    # @bull-board/express@9.10.1 khai báo express ^5.2.1 → dedupe với Express 5 của Nest 11, không có bản express 4 thứ hai
```

Đã xác minh từ tarball: `@socket.io/redis-adapter@8.3.0` export `createAdapter(pubClient, subClient, opts?)` và class `RedisAdapter` (broadcast **publish Redis rồi vẫn `super.broadcast` cục bộ**, tự gắn handler `error` lên 2 client); `@bull-board/express@9.10.1` depend `express ^5.2.1`, `ExpressAdapter.setBasePath/getRouter`; `@bull-board/api` export `createBullBoard`, `@bull-board/api/bullMQAdapter` export `BullMQAdapter`; node-redis 5.12.1 (đã cài) có `client.duplicate(overrides?)`, `close()`, `destroy()`.

2. `.env.example` — thêm sau block `REDIS_*` (chỉ key chưa có; 05 đã thêm `SOCKET_PATH`, `SOCKET_MAX_SOCKETS_PER_USER`; 08 đã thêm `NOTIFICATION_EMAIL_ENABLED`, `NOTIFICATION_WORKER_ENABLED`, `NOTIFICATION_DIGEST_CRON`):

```txt
# Socket.IO scale: true khi chạy >= 2 instance BE (cần Redis). false = adapter in-memory
SOCKET_REDIS_ADAPTER_ENABLED=false

# Cron notification (BullMQ job scheduler, timezone cố định)
NOTIFICATION_DUE_CRON=0 8 * * *
NOTIFICATION_CLEANUP_CRON=0 3 * * 0
NOTIFICATION_CRON_TIMEZONE=Asia/Ho_Chi_Minh
# Xóa cứng thông báo đã đọc/đã xóa mềm tạo trước N ngày
NOTIFICATION_RETENTION_DAYS=90
# Bull Board tại http://localhost:${PORT}/queues — chỉ có tác dụng khi NODE_ENV != production
BULL_BOARD_ENABLED=false
```

3. `src/config/validation.config.ts` — hiện kết thúc bằng (dòng 46–48):

```ts
  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().port().default(6379),
});
```

Thêm **trước** `});` (giữ pattern boolean-string như `S3_FORCE_PATH_STYLE`), và một validator ở đầu file sau `import`:

```ts
/** Joi không có rule timezone; Intl ném RangeError khi tên IANA sai. */
const timeZone: Joi.CustomValidator<string> = (value, helpers) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return helpers.error('any.invalid');
  }
};
```

```ts
  SOCKET_REDIS_ADAPTER_ENABLED: Joi.string().valid('true', 'false').default('false'),
  NOTIFICATION_DUE_CRON: Joi.string().default('0 8 * * *'),
  NOTIFICATION_CLEANUP_CRON: Joi.string().default('0 3 * * 0'),
  NOTIFICATION_CRON_TIMEZONE: Joi.string().custom(timeZone).default('Asia/Ho_Chi_Minh'),
  NOTIFICATION_RETENTION_DAYS: Joi.number().integer().min(1).default(90),
  BULL_BOARD_ENABLED: Joi.string().valid('true', 'false').default('false'),
```

Cron pattern không validate bằng Joi (không cài `cron-parser` trực tiếp); pattern sai sẽ làm `upsertJobScheduler` ném lỗi → scheduler log error, app vẫn chạy (Bước 8).

4. `src/config/socket.config.ts` (05) thêm `redisAdapterEnabled: process.env.SOCKET_REDIS_ADAPTER_ENABLED === 'true'`. `src/config/notification.config.ts` (08) thêm:

```ts
  dueCron: process.env.NOTIFICATION_DUE_CRON ?? '0 8 * * *',
  cleanupCron: process.env.NOTIFICATION_CLEANUP_CRON ?? '0 3 * * 0',
  cronTimezone: process.env.NOTIFICATION_CRON_TIMEZONE ?? 'Asia/Ho_Chi_Minh',
  retentionDays: Number(process.env.NOTIFICATION_RETENTION_DAYS ?? 90),
  bullBoardEnabled: process.env.BULL_BOARD_ENABLED === 'true',
```

`ConfigKey` (tùy chọn): `SOCKET_REDIS_ADAPTER_ENABLED = 'socket.redisAdapterEnabled'`, `NOTIFICATION_DUE_CRON = 'notification.dueCron'`, `NOTIFICATION_CLEANUP_CRON`, `NOTIFICATION_CRON_TIMEZONE`, `NOTIFICATION_RETENTION_DAYS`, `NOTIFICATION_BULL_BOARD_ENABLED`.

5. `src/modules/notifications/notification.constants.ts` (03) thêm cuối file:

```ts
import { BoardMemberRole } from '@prisma/client';

/** due-soon: dueDate ∈ [hôm nay, hôm nay + N] theo NOTIFICATION_CRON_TIMEZONE. 0 = chỉ hôm nay. */
export const DUE_SOON_WINDOW_DAYS = 1;
/** overdue: nhắc ngày quá hạn thứ 1, 1+k, 1+2k, … (mặc định 1, 4, 7, …) */
export const OVERDUE_REMIND_EVERY_DAYS = 3;
/** overdue: ngừng nhắc khi quá hạn hơn N ngày (tránh nhắc vô hạn cho board bỏ hoang) */
export const OVERDUE_REMIND_MAX_DAYS = 30;
/** D23 (đã sửa 26/09/2026): CARD_OVERDUE gửi thêm cho ADMIN và PM của board.
 *  Cùng giá trị với BOARD_MANAGER_ROLES của board-access.service nhưng khai báo lại tại đây,
 *  không import, để NotificationsModule không phụ thuộc file của module khác (README mục 3). */
export const OVERDUE_MANAGER_ROLES: BoardMemberRole[] = [
  BoardMemberRole.ADMIN,
  BoardMemberRole.PM,
];
export const DUE_CARDS_BATCH_SIZE = 500;
export const CLEANUP_BATCH_SIZE = 1000;
export const CLEANUP_MAX_BATCHES = 200;
export const CLEANUP_BATCH_PAUSE_MS = 50;
export const QUEUE_METRICS_TIMEOUT_MS = 1500;
export const BULL_BOARD_ROUTE = '/queues';
```

Kiểm chứng: `npm run build`; `npm run start:dev` khởi động không lỗi Joi; đổi tạm `NOTIFICATION_CRON_TIMEZONE=Mars/Olympus` → app fail ngay lúc boot với lỗi Joi `"NOTIFICATION_CRON_TIMEZONE" contains an invalid value`; trả lại giá trị cũ.

### [ ] Bước 2 – `RedisService.duplicate()`, `RedisIoAdapter`, gắn trong `main.ts` (1.5 giờ)

**2a. `src/shared/redis/redis.service.ts`** hiện kết thúc bằng (dòng 51–54):

```ts
  ping(): Promise<string> {
    return this.client.ping();
  }
}
```

Thêm trước `}` cuối class:

```ts
  /**
   * Client mới cùng cấu hình, CHƯA connect. Dùng cho pub/sub của
   * @socket.io/redis-adapter: subscriber ở chế độ subscribe không chạy được
   * lệnh khác nên adapter cần 2 client riêng, không dùng chung client này.
   */
  duplicate(): ReturnType<typeof createClient> {
    return this.client.duplicate();
  }
```

Spec: `redis.service.spec.ts` (tạo mới nếu chưa có) mock `createClient` bằng `jest.mock('redis')` trả object có `duplicate: jest.fn().mockReturnValue(fakeClient)`, `on`, `connect`, `isOpen`; assert `service.duplicate()` trả `fakeClient` và gọi `client.duplicate` 1 lần. Mock `RedisService` trong `test/e2e/create-app.ts` (04/08) **không** cần `duplicate` vì adapter chỉ gắn ở `main.ts`.

**2b. `src/modules/notifications/socket/redis-io.adapter.ts`** (pattern Nest docs "Redis adapter", `IoAdapter.createIOServer(port, options)` đã xác minh trong `@nestjs/platform-socket.io@11.1.20`):

```ts
import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server, ServerOptions } from 'socket.io';
import { RedisService } from '@shared/redis/redis.service';

type RedisClient = ReturnType<RedisService['duplicate']>;

/**
 * Socket.IO adapter dùng Redis pub/sub để emit tới room xuyên instance.
 * Không connect được Redis → connectToRedis() trả false, app giữ adapter
 * in-memory mặc định (chỉ instance hiện tại nhận emit) và log error.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RedisIoAdapter.name);
  private adapterConstructor?: ReturnType<typeof createAdapter>;
  private clients: RedisClient[] = [];

  async connectToRedis(redisService: RedisService): Promise<boolean> {
    const pubClient = redisService.duplicate();
    const subClient = redisService.duplicate();
    // redis-adapter cũng gắn handler 'error' nhưng chỉ sau khi Namespace được tạo;
    // gắn sớm để lỗi connect ban đầu không thành unhandled 'error' event.
    for (const client of [pubClient, subClient]) {
      client.on('error', (error: Error) =>
        this.logger.error(`Redis adapter client error: ${error.message}`),
      );
    }
    try {
      await Promise.all([pubClient.connect(), subClient.connect()]);
    } catch (error) {
      this.logger.error(
        'Cannot connect Redis for Socket.IO adapter, falling back to in-memory adapter',
        error instanceof Error ? error.stack : String(error),
      );
      pubClient.destroy();
      subClient.destroy();
      return false;
    }
    this.clients = [pubClient, subClient];
    this.adapterConstructor = createAdapter(pubClient, subClient);
    this.logger.log('Socket.IO Redis adapter enabled');
    return true;
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options) as Server;
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  override async close(server: Server): Promise<void> {
    await super.close(server);
    await Promise.allSettled(this.clients.map((client) => client.close()));
  }
}
```

Ghi chú: `tsconfig` có `noImplicitOverride: true` nên bắt buộc `override`. `createIOServer` được Nest gọi một lần cho HTTP server gốc; `server.adapter(fn)` áp cho mọi namespace tạo sau đó (gồm `/notifications`). node-redis mặc định `reconnectStrategy` thử lại vô hạn và giữ offline queue, nên Redis rớt giữa phiên: `publish` chờ trong queue, `super.broadcast` vẫn phát cục bộ, khi Redis quay lại subscriber tự re-subscribe — không cần code thêm (kiểm chứng ở 2d).

Spec `redis-io.adapter.spec.ts`: `redisService = mock<RedisService>()`; `duplicate` trả lần lượt 2 fake client `{ connect: jest.fn(), on: jest.fn(), destroy: jest.fn(), close: jest.fn() }`; (1) `connect` resolve → `connectToRedis` trả `true`, `jest.spyOn(IoAdapter.prototype, 'createIOServer').mockReturnValue(fakeServer)` với `fakeServer.adapter = jest.fn()` → `createIOServer(0)` gọi `fakeServer.adapter` với một function; (2) `connect` reject → trả `false`, `destroy` gọi 2 lần, `createIOServer` **không** gọi `adapter`; (3) `close` → `close()` của 2 client được gọi. `new RedisIoAdapter()` không cần app (constructor `AbstractWsAdapter(appOrHttpServer?)` optional).

**2c. `src/main.ts`** hiện tại (dòng 30–38):

```ts
  const uploadDir = configService.get<string>('storage.uploadDir', 'uploads');
  const normalizedPrefix = apiPrefix.replace(/^\/+|\/+$/g, '');
  const corsOrigin =
    nodeEnv === AppEnv.Production
      ? corsOrigins
      : corsOrigins.length > 0
        ? corsOrigins
        : true;
```

Chèn ngay sau khối `corsOrigin` (trước `app.useStaticAssets`), import `RedisIoAdapter` và `RedisService`:

```ts
  // Phần 10: Redis adapter cho Socket.IO khi chạy nhiều instance. Phải gắn
  // TRƯỚC app.listen() vì gateway được khởi tạo lúc init.
  if (configService.get<boolean>('socket.redisAdapterEnabled', false)) {
    const redisIoAdapter = new RedisIoAdapter(app);
    const connected = await redisIoAdapter.connectToRedis(app.get(RedisService));
    if (connected) {
      app.useWebSocketAdapter(redisIoAdapter);
    }
  }
```

`app.get(RedisService)` mặc định `strict: false` nên lấy được dù `RedisModule` không global; `RedisService.client` được tạo trong constructor (chưa connect) nên `duplicate()` dùng được trước `onModuleInit`.

**2d. Kiểm chứng 2 instance thật** (câu hỏi mở README mục 7 #2: kể cả không demo 2 instance vẫn phải chạy một lần để biết code đúng):

```bash
npm run build
# Terminal 1 và 2 — cùng dist, cùng .env, khác PORT; worker chỉ bật ở 1 instance
SOCKET_REDIS_ADAPTER_ENABLED=true PORT=8017 node dist/main.js
SOCKET_REDIS_ADAPTER_ENABLED=true PORT=8018 NOTIFICATION_WORKER_ENABLED=false BULL_BOARD_ENABLED=false node dist/main.js
# cả hai log "Socket.IO Redis adapter enabled"
```

Probe client nối instance **8018** bằng `socket.io-client` đã cài ở FE (phần 06; pnpm hoist dep trực tiếp nên `require` được từ thư mục FE), auth bằng token trong body login (README mục 4.6: server thử `auth.token` sau cookie):

```bash
TOKEN=$(curl -s -X POST http://localhost:8017/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"member@example.com","password":"Member@123456"}' | jq -r '.item.accessToken')
cd /home/hiunt/Documents/Hiu/Backlog/FE && TOKEN="$TOKEN" node -e "
const { io } = require('socket.io-client');
const s = io('http://localhost:8018/notifications', { path: '/socket.io', auth: { token: process.env.TOKEN }, transports: ['websocket'] });
s.on('connect', () => console.log('connected', s.id));
s.on('connect_error', (e) => console.log('connect_error', e.message));
s.on('notification.new', (n) => console.log('notification.new', n.type, n.payload.cardCode));
s.on('notification.unread-count', (c) => console.log('unread', c.unreadCount));
"
```

Tạo sự kiện qua instance **8017** (admin gán card cho member — tái dùng lệnh curl của phần 04/05, `POST /api/v1/cards` với `assigneeUserId` của `member@example.com`). Kỳ vọng: probe (nối 8018) in `notification.new CARD_ASSIGNED PIPC-n` < 1 s; `curl -s http://localhost:8018/api/v1/status | jq .item.notifications.sockets` → `{ connected: 1, adapter: 'redis' }` (sau Bước 10). Tắt Redis adapter (`SOCKET_REDIS_ADAPTER_ENABLED=false` cho 8018) lặp lại → probe **không** nhận (chứng minh adapter có tác dụng).

Redis down giữa phiên: `docker stop be_02_redis_dev` → probe vẫn giữ kết nối; tạo sự kiện trên **8018** (cùng instance với probe) → probe vẫn nhận (phát cục bộ), log `Redis adapter client error: ...` ở mức error nhưng process không chết; `docker start be_02_redis_dev` → sự kiện từ 8017 tới probe 8018 nhận lại. Redis down **lúc boot** (`docker stop` rồi start instance với adapter bật) → log "Cannot connect Redis for Socket.IO adapter, falling back" và app vẫn listen, socket cục bộ hoạt động (BullMQ/`/v1/health` báo redis down là chuyện của 08).

### [ ] Bước 3 – `jobs/due-date.util.ts` + spec (1 giờ)

Hàm thuần, không phụ thuộc Nest, để test không cần mock. `Card.dueDate` là `@db.Date` → Prisma trả `Date` 00:00:00 UTC của ngày đó; mọi so sánh làm trên chuỗi `YYYY-MM-DD` ("date key") để không dính timezone của process.

```ts
import { OVERDUE_REMIND_EVERY_DAYS, OVERDUE_REMIND_MAX_DAYS } from '../notification.constants';

/** YYYY-MM-DD */
export type DateKey = string;
const DAY_MS = 86_400_000;

/** Ngày lịch của instant `now` tại timezone IANA `tz` (không phụ thuộc TZ của process). */
export const toDateKey = (now: Date, tz: string): DateKey =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Card.dueDate (@db.Date → Date 00:00 UTC) → YYYY-MM-DD. */
export const dbDateToKey = (value: Date): DateKey => value.toISOString().slice(0, 10);

/** YYYY-MM-DD → Date 00:00 UTC — giá trị để so với cột @db.Date trong Prisma `where`. */
export const keyToDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

export const addDays = (key: DateKey, days: number): DateKey =>
  dbDateToKey(new Date(keyToDbDate(key).getTime() + days * DAY_MS));

/** a − b, đơn vị ngày. */
export const diffDays = (a: DateKey, b: DateKey): number =>
  Math.round((keyToDbDate(a).getTime() - keyToDbDate(b).getTime()) / DAY_MS);

/**
 * Instant UTC của 00:00 ngày `key` theo `tz` (VN: 17:00Z ngày trước) — mốc
 * "đầu ngày" để kiểm tra idempotency theo ngày trên cột created_at (UTC).
 */
export const zonedStartOfDay = (key: DateKey, tz: string): Date => {
  const utcMidnight = keyToDbDate(key);
  return new Date(utcMidnight.getTime() - tzOffsetMs(utcMidnight, tz));
};

const tzOffsetMs = (at: Date, tz: string): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const num = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(num('year'), num('month') - 1, num('day'), num('hour'), num('minute'), num('second'));
  return asUtc - at.getTime();
};

/** Ngày quá hạn thứ 1, 1+k, 1+2k, … và không quá max → nhắc. */
export const shouldRemindOverdue = (
  daysOverdue: number,
  every: number = OVERDUE_REMIND_EVERY_DAYS,
  max: number = OVERDUE_REMIND_MAX_DAYS,
): boolean => daysOverdue >= 1 && daysOverdue <= max && (daysOverdue - 1) % every === 0;
```

Đã kiểm chứng trên Node 24 (dev) và `node:22-alpine` (Docker): `toDateKey(new Date('2026-09-26T16:59:59Z'), 'Asia/Ho_Chi_Minh') === '2026-09-26'`, `toDateKey(new Date('2026-09-26T17:00:00Z'), ...) === '2026-09-27'` (full ICU có sẵn). `zonedStartOfDay` tính offset tại 00:00 UTC của ngày đó — đúng cho timezone không DST như VN; timezone có DST có thể lệch 1 giờ quanh ngày chuyển giờ (ghi "Rủi ro").

Spec `due-date.util.spec.ts` (bảng case): `toDateKey` hai phía ranh giới 17:00Z; `dbDateToKey(new Date('2026-09-26T00:00:00.000Z')) === '2026-09-26'`; `addDays('2026-09-30', 1) === '2026-10-01'`, `addDays('2026-03-01', -1) === '2026-02-28'`; `diffDays('2026-09-26', '2026-09-23') === 3`; `zonedStartOfDay('2026-09-26', 'Asia/Ho_Chi_Minh').toISOString() === '2026-09-25T17:00:00.000Z'`, với `'UTC'` → `'2026-09-26T00:00:00.000Z'`; `shouldRemindOverdue`: 0 → false, 1 → true, 2, 3 → false, 4 → true, 7 → true, 30 → false (mặc định `(30-1)%3 = 2`), 31 → false, `shouldRemindOverdue(31, 3, 90) === true`. Chạy 2 lần với TZ process khác nhau để chứng minh không phụ thuộc server:

```bash
npx jest src/modules/notifications/jobs/due-date.util.spec.ts
TZ=America/Los_Angeles npx jest src/modules/notifications/jobs/due-date.util.spec.ts
TZ=UTC npx jest src/modules/notifications/jobs/due-date.util.spec.ts
```

### [ ] Bước 4 – Method repository cho quét card và cleanup (1.5 giờ)

**4a. `repositories/notification-context.repository.ts` (03)** — thêm select và 2 method. Chỉ select scalar (không cần relation `createdBy` vì `Card.createdByUserId` là cột thật trong schema; `cardDetailSelect` của cards không dùng ở đây):

```ts
export const dueCardSelect = {
  id: true, boardId: true, columnId: true, cardCode: true, title: true,
  assigneeUserId: true, createdByUserId: true, registeredByUserId: true, dueDate: true,
} satisfies Prisma.CardSelect;
export type DueCardRecord = Prisma.CardGetPayload<{ select: typeof dueCardSelect }>;

/**
 * Card còn sống (card, column, board chưa xóa mềm) có dueDate trong [from, to],
 * phân trang keyset theo id để job không load cả bảng.
 */
findDueCardsBatch(range: { from: Date; to: Date }, afterId: number, take: number): Promise<DueCardRecord[]> {
  return this.prisma.card.findMany({
    where: {
      id: { gt: afterId },
      deletedAt: null,
      dueDate: { gte: range.from, lte: range.to },
      column: { deletedAt: null },
      board: { deletedAt: null },
    },
    orderBy: { id: 'asc' },
    take,
    select: dueCardSelect,
  });
}

/**
 * Cột "xong" của mỗi board = cột chưa xóa mềm có position lớn nhất (hòa → id lớn nhất).
 * Prisma `distinct` + `orderBy` trả bản ghi đầu tiên của mỗi boardId.
 */
async findLastColumnIdByBoard(boardIds: number[]): Promise<Map<number, number>> {
  if (boardIds.length === 0) return new Map();
  const rows = await this.prisma.column.findMany({
    where: { boardId: { in: boardIds }, deletedAt: null },
    orderBy: [{ boardId: 'asc' }, { position: 'desc' }, { id: 'desc' }],
    distinct: ['boardId'],
    select: { boardId: true, id: true },
  });
  return new Map(rows.map((row) => [row.boardId, row.id]));
}
```

`dueDate: { gte, lte }` với `Date` 00:00 UTC so trên cột `date` → bao gồm cả hai đầu; `dueDate: null` tự loại vì `gte` không khớp NULL. Index `idx_cards_due_date` phục vụ range.

**4b. `repositories/notifications.repository.ts` (03)** — thêm (README mục 4.8 ghi `hardDeleteReadOlderThan` cho phần 10; `findCardIdsNotifiedSince` là bổ sung, xem "Thay đổi contract đề xuất" #3):

```ts
/**
 * cardId đã có notification `type` tạo từ `since` (KỂ CẢ đã đọc/đã xóa mềm — người dùng
 * xóa thì không nhận lại trong ngày) → idempotency theo ngày cho cron.
 */
async findCardIdsNotifiedSince(type: NotificationType, cardIds: number[], since: Date): Promise<Set<number>> {
  if (cardIds.length === 0) return new Set();
  const rows = await this.prisma.notification.findMany({
    where: { type, cardId: { in: cardIds }, createdAt: { gte: since } },
    distinct: ['cardId'],
    select: { cardId: true },
  });
  return new Set(rows.flatMap((row) => (row.cardId === null ? [] : [row.cardId])));
}

/**
 * Xóa cứng MỘT lô notification tạo trước `cutoff` và (đã đọc hoặc đã xóa mềm).
 * Hai bước findMany(ids) → deleteMany(in) vì Prisma deleteMany không có `take`.
 * Trả số dòng đã xóa (0 = hết).
 */
async hardDeleteReadOlderThan(cutoff: Date, batchSize: number): Promise<number> {
  const rows = await this.prisma.notification.findMany({
    where: { createdAt: { lt: cutoff }, OR: [{ readAt: { not: null } }, { deletedAt: { not: null } }] },
    orderBy: { id: 'asc' },
    take: batchSize,
    select: { id: true },
  });
  if (rows.length === 0) return 0;
  const { count } = await this.prisma.notification.deleteMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });
  return count;
}
```

Spec (pattern `comments.repository.spec.ts`, `mockDeep<PrismaService>()`): `findDueCardsBatch` gọi `card.findMany` với `where` đủ 5 điều kiện, `orderBy { id: 'asc' }`, `take`, `select: dueCardSelect`; `findLastColumnIdByBoard([])` không gọi Prisma; `[1, 2]` → `Map` đúng; `findCardIdsNotifiedSince` với `[]` không gọi Prisma, có `distinct: ['cardId']`, lọc `cardId null`; `hardDeleteReadOlderThan`: `findMany` trả 0 dòng → không gọi `deleteMany`, trả 0; trả 3 id → `deleteMany({ where: { id: { in: [..] } } })` và trả `count`.

Kiểm chứng thực tế (DB dev có seed 01): `npx prisma studio` hoặc `psql` thêm 1 card `due_date = CURRENT_DATE` rồi chạy đoạn ts-node nhỏ gọi repository, hoặc để Bước 6 kiểm chứng gộp.

### [ ] Bước 5 – Nhánh `CARD_DUE_SOON` / `CARD_OVERDUE` trong resolver và listener (1 giờ)

Nếu 03 đã viết đủ 10 type (grep ở "Điều kiện bắt đầu" có kết quả) thì chỉ đối chiếu với rule dưới và bổ sung spec.

**5a. `recipients.resolver.ts` (03)** — trong switch theo type (tên biến theo 03):

```ts
case NotificationType.CARD_DUE_SOON:
  candidates = [input.card.assigneeUserId];          // null → mảng rỗng sau lọc → không ai nhận
  break;
case NotificationType.CARD_OVERDUE: {
  const managers = await this.contextRepository.findActiveMembersByRole(input.card.boardId, OVERDUE_MANAGER_ROLES);
  candidates = [input.card.assigneeUserId, ...managers.map((member) => member.userId)];
  break;
}
```

Sau đó đi qua bộ lọc chung của 03 (README mục 4.3): `actorUserId` là `null` → không loại ai; loại `null`, dedupe (assignee đồng thời là PM → 1 dòng); member active + user active; preference `IN_APP`.

Spec bổ sung `recipients.resolver.spec.ts`: due-soon assignee 7 → `[7]`; assignee null → `[]`; overdue assignee 7 + manager [8, 9] → `[7, 8, 9]`; overdue assignee null + manager [8] → `[8]`; overdue assignee 8 cũng là manager → `[8]` (dedupe); overdue board không có ADMIN/PM và assignee null → `[]`; `findActiveMembersByRole` được gọi với `[BoardMemberRole.ADMIN, BoardMemberRole.PM]` (D23).

**5b. `notifications.listener.ts` (03)**:

```ts
@OnEvent(NOTIFICATION_EVENTS.CARD_DUE_SOON, { async: true, suppressErrors: true })
async handleCardDueSoon(event: CardDueEvent): Promise<void> {
  await this.handleCardDue(event, NotificationType.CARD_DUE_SOON);
}

@OnEvent(NOTIFICATION_EVENTS.CARD_OVERDUE, { async: true, suppressErrors: true })
async handleCardOverdue(event: CardDueEvent): Promise<void> {
  await this.handleCardDue(event, NotificationType.CARD_OVERDUE);
}

private async handleCardDue(
  event: CardDueEvent,
  type: typeof NotificationType.CARD_DUE_SOON | typeof NotificationType.CARD_OVERDUE,
): Promise<void> {
  try {
    const board = await this.contextRepository.findBoardContext(event.card.boardId);
    if (!board) {
      this.logger.debug(`Skip ${type}: board ${event.card.boardId} not found or deleted`);
      return;
    }
    const candidateUserIds = await this.recipientsResolver.resolve(type, { card: event.card, actorUserId: null }); // chữ ký theo 03
    const base = {
      boardTitle: board.title, boardCode: board.boardCode,
      cardCode: event.card.cardCode, cardTitle: event.card.title,
      dueDate: event.dueDate,
      // actorDisplayName: bỏ — actor là hệ thống (README 4.4)
    };
    if (type === NotificationType.CARD_DUE_SOON) {
      await this.notificationsService.dispatch({ type, actorUserId: null, boardId: event.card.boardId, cardId: event.card.cardId, candidateUserIds, payload: base });
    } else {
      await this.notificationsService.dispatch({ type, actorUserId: null, boardId: event.card.boardId, cardId: event.card.cardId, candidateUserIds, payload: { ...base, daysOverdue: event.daysOverdue } });
    }
  } catch (error) {
    this.logger.error(`Failed to handle ${type} for card ${event.card.cardId}`, error instanceof Error ? error.stack : String(error));
  }
}
```

Spec bổ sung `notifications.listener.spec.ts`: due-soon → `dispatch` với `type CARD_DUE_SOON`, `actorUserId: null`, payload đúng 5 key `boardTitle, boardCode, cardCode, cardTitle, dueDate` và **không** có `actorDisplayName`/`daysOverdue`; overdue → có `daysOverdue`; `findBoardContext` null → không gọi resolver/dispatch; resolver ném → không throw ra ngoài, `logger.error` 1 lần.

Kiểm chứng: `npm test -- src/modules/notifications/recipients.resolver src/modules/notifications/notifications.listener`.

### [ ] Bước 6 – `DueDateReminderService` + spec với clock cố định (2 giờ)

`src/modules/notifications/jobs/due-date-reminder.service.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { NotificationType } from '@prisma/client';
import { NOTIFICATION_EVENTS, emitNotificationEvent } from '../notification-events';
import { DUE_CARDS_BATCH_SIZE, DUE_SOON_WINDOW_DAYS, OVERDUE_REMIND_MAX_DAYS } from '../notification.constants';
import { DueCardRecord, NotificationContextRepository } from '../repositories/notification-context.repository';
import { NotificationsRepository } from '../repositories/notifications.repository';
import { DateKey, addDays, dbDateToKey, diffDays, keyToDbDate, shouldRemindOverdue, toDateKey, zonedStartOfDay } from './due-date.util';

export type DueKind = 'due-soon' | 'overdue';

export interface DueRunSummary {
  kind: DueKind;
  today: DateKey;
  timezone: string;
  scanned: number;
  skippedDone: number;        // ở cột cuối hoặc board không có cột
  skippedNoRecipient: number; // due-soon không có assignee
  skippedSchedule: number;    // overdue nhưng không phải ngày nhắc
  skippedNotified: number;    // đã có notification cùng type + cardId trong ngày
  emitted: number;
}

@Injectable()
export class DueDateReminderService {
  private readonly logger = new Logger(DueDateReminderService.name);

  constructor(
    private readonly contextRepository: NotificationContextRepository,
    private readonly notificationsRepository: NotificationsRepository,
    private readonly eventEmitter: EventEmitter2,
    private readonly configService: ConfigService,
  ) {}

  /** `now` truyền vào được để test với clock cố định; processor gọi không tham số. */
  async run(kind: DueKind, now: Date = new Date()): Promise<DueRunSummary> {
    const timezone = this.configService.get<string>('notification.cronTimezone', 'Asia/Ho_Chi_Minh');
    const today = toDateKey(now, timezone);
    const since = zonedStartOfDay(today, timezone);
    const type = kind === 'due-soon' ? NotificationType.CARD_DUE_SOON : NotificationType.CARD_OVERDUE;
    const event = kind === 'due-soon' ? NOTIFICATION_EVENTS.CARD_DUE_SOON : NOTIFICATION_EVENTS.CARD_OVERDUE;
    const range =
      kind === 'due-soon'
        ? { from: keyToDbDate(today), to: keyToDbDate(addDays(today, DUE_SOON_WINDOW_DAYS)) }
        : { from: keyToDbDate(addDays(today, -OVERDUE_REMIND_MAX_DAYS)), to: keyToDbDate(addDays(today, -1)) };
    const summary: DueRunSummary = { kind, today, timezone, scanned: 0, skippedDone: 0, skippedNoRecipient: 0, skippedSchedule: 0, skippedNotified: 0, emitted: 0 };

    let afterId = 0;
    for (;;) {
      const cards = await this.contextRepository.findDueCardsBatch(range, afterId, DUE_CARDS_BATCH_SIZE);
      if (cards.length === 0) break;
      afterId = cards[cards.length - 1].id;
      summary.scanned += cards.length;

      const lastColumnByBoard = await this.contextRepository.findLastColumnIdByBoard([...new Set(cards.map((card) => card.boardId))]);
      const candidates: DueCardRecord[] = [];
      for (const card of cards) {
        if (!card.dueDate) continue; // không xảy ra vì where có gte/lte, giữ để TS narrow
        const lastColumnId = lastColumnByBoard.get(card.boardId);
        if (lastColumnId === undefined || lastColumnId === card.columnId) { summary.skippedDone++; continue; }
        if (kind === 'due-soon' && card.assigneeUserId === null) { summary.skippedNoRecipient++; continue; }
        if (kind === 'overdue' && !shouldRemindOverdue(diffDays(today, dbDateToKey(card.dueDate)))) { summary.skippedSchedule++; continue; }
        candidates.push(card);
      }

      const notified = await this.notificationsRepository.findCardIdsNotifiedSince(type, candidates.map((card) => card.id), since);
      for (const card of candidates) {
        if (notified.has(card.id)) { summary.skippedNotified++; continue; }
        const dueDate = dbDateToKey(card.dueDate as Date);
        emitNotificationEvent(this.eventEmitter, event, {
          card: {
            cardId: card.id, boardId: card.boardId, cardCode: card.cardCode, title: card.title, columnId: card.columnId,
            assigneeUserId: card.assigneeUserId,
            createdByUserId: card.createdByUserId ?? card.registeredByUserId ?? null,
          },
          dueDate,
          daysOverdue: kind === 'overdue' ? diffDays(today, dueDate) : 0,
        });
        summary.emitted++;
      }

      if (cards.length < DUE_CARDS_BATCH_SIZE) break;
    }

    this.logger.log(`Due-date job ${kind} done: ${JSON.stringify(summary)}`);
    return summary;
  }
}
```

Quyết định trong bước này (ghi cả vào runbook):

- **"Card chưa xong"** = card sống, thuộc cột sống, board sống, và cột đó **không** phải cột có `position` lớn nhất của board (D22). Giới hạn: board chỉ có 1 cột → mọi card coi là xong; board đặt cột "Done" ở giữa → không nhận ra; không có cờ done nào khác trong schema. Board không còn cột nào (chỉ xảy ra khi dữ liệu lệch) → bỏ qua.
- **due-soon** = `dueDate ∈ [hôm nay, hôm nay + DUE_SOON_WINDOW_DAYS]` theo giờ VN → card nhận tối đa 2 lần: sáng D−1 ("đến hạn ngày mai") và sáng D ("đến hạn hôm nay"); mỗi ngày tối đa 1 lần nhờ idempotency. `DUE_SOON_WINDOW_DAYS = 0` nếu chỉ muốn nhắc đúng ngày.
- **overdue** = `dueDate < hôm nay`; `daysOverdue = hôm nay − dueDate ≥ 1`; nhắc ngày 1, 4, 7, … ≤ `OVERDUE_REMIND_MAX_DAYS` (30). Range query bị chặn dưới bởi max nên không quét card quá hạn lâu năm.
- **Idempotency theo ngày** = kiểm tra bảng `notifications` (nguồn sự thật, sống qua FLUSHALL/đổi Redis) theo `type + cardId + createdAt ≥ đầu ngày VN`, không dùng Redis SETNX (câu hỏi mở của plan gốc; lý do ở "Rủi ro"). "Chỉ 1 job chạy" do BullMQ job scheduler đảm bảo (Bước 8).
- Emit qua `emitNotificationEvent` (đồng bộ, listener chạy `async`): job kết thúc trước khi listener ghi DB xong. Chấp nhận vì job chạy 1 lần/ngày; hai lần chạy cách nhau < 1 giây (promote tay 2 lần liên tiếp) có thể tạo 2 dòng — ghi "Rủi ro".

Spec `due-date-reminder.service.spec.ts` (`mock<NotificationContextRepository>()`, `mock<NotificationsRepository>()`, `mock<EventEmitter2>()`, `mock<ConfigService>()` với `get.mockReturnValue('Asia/Ho_Chi_Minh')`; `NOW = new Date('2026-09-26T01:00:00.000Z')` = 08:00 VN 26/09; helper `card(over: Partial<DueCardRecord>)`):

| # | Dữ liệu | Gọi | Kỳ vọng |
| --- | --- | --- | --- |
| 1 | — | `run('due-soon', NOW)` | `findDueCardsBatch` nhận `range.from = 2026-09-26T00:00Z`, `range.to = 2026-09-27T00:00Z`, `afterId 0`, `take 500` |
| 2 | — | `run('overdue', NOW)` | `range.from = 2026-08-27`, `range.to = 2026-09-25` |
| 3 | card cột 3 (board có cột 1..4, last = 4), assignee 7, due 26/09 | due-soon | emit `card.due-soon` với `card.cardId`, `dueDate '2026-09-26'`, `daysOverdue 0`; `emitted 1` |
| 4 | card ở cột 4 (last) | due-soon | không emit; `skippedDone 1` |
| 5 | board không có trong Map (không có cột) | due-soon | không emit; `skippedDone 1` |
| 6 | assignee null | due-soon | không emit; `skippedNoRecipient 1`; `findCardIdsNotifiedSince` gọi với `[]` |
| 7 | assignee null, due 25/09 | overdue | **có** emit (`daysOverdue 1`) — PM nhận, resolver quyết định |
| 8 | due 23/09 (daysOverdue 3) | overdue | không emit; `skippedSchedule 1` |
| 9 | due 22/09 (daysOverdue 4) | overdue | emit `daysOverdue 4` |
| 10 | `findCardIdsNotifiedSince` trả `Set([cardId])` | due-soon | không emit; `skippedNotified 1`; `since` truyền vào = `2026-09-25T17:00:00.000Z` |
| 11 | batch 1 trả đúng 500 card, batch 2 trả 3 | due-soon | `findDueCardsBatch` gọi 2 lần, lần 2 `afterId = id cuối batch 1`; batch 3 không gọi (3 < 500) |
| 12 | `emitNotificationEvent` (emitter.emit ném) | due-soon | không throw (helper nuốt), `emitted` vẫn tăng theo số lần gọi |
| 13 | `jest.useFakeTimers().setSystemTime(new Date('2026-09-26T16:30:00.000Z'))` (23:30 VN 26/09), `run('due-soon')` không tham số | due-soon | `today === '2026-09-26'` (chưa sang ngày VN); `setSystemTime('2026-09-26T17:30:00.000Z')` → `'2026-09-27'`; `jest.useRealTimers()` ở `afterEach` |
| 14 | Cột "Done" ở giữa (position 1 của 3 cột, last = cột position 2) card ở cột Done | due-soon | vẫn emit (giới hạn định nghĩa, test ghi rõ hành vi) |
| 15 | `createdByUserId null`, `registeredByUserId 5` | due-soon | snapshot `createdByUserId 5` |

Chạy `TZ=America/Los_Angeles npx jest src/modules/notifications/jobs/due-date-reminder.service.spec.ts` và `TZ=UTC ...` → cùng kết quả.

Kiểm chứng tay trên DB dev (seed 01 có `PIPC` với 4 cột, card `PIPC-1` To Do, `PIPC-2` In Progress, user `member@example.com`): dùng Swagger `PUT /api/v1/cards/1` đặt `dueDate` = ngày mai VN, `assigneeUserId` = id của member; `PUT /api/v1/cards/2` `dueDate` = hôm qua, assignee member; move một card sang `Closed` (cột cuối) để làm "đã xong". Chạy job bằng cách promote (Bước 8) hoặc gọi trực tiếp trong REPL Nest (`npx nest start --entryFile repl` không có sẵn → dùng Bull Board promote). Kỳ vọng: member nhận `CARD_DUE_SOON` cho card 1, `CARD_OVERDUE` cho card 2 (`daysOverdue 1`); card ở `Closed` không có gì; chạy lại lần 2 trong ngày → không thêm dòng (`skippedNotified` trong log). FE (07) hiển thị 2 dòng không có avatar actor, text `notifications.text.CARD_DUE_SOON` / `CARD_OVERDUE`.

### [ ] Bước 7 – `NotificationCleanupService` + spec (0.75 giờ)

`src/modules/notifications/jobs/notification-cleanup.service.ts`:

```ts
export interface CleanupSummary { cutoff: string; retentionDays: number; deleted: number; batches: number; truncated: boolean }

@Injectable()
export class NotificationCleanupService {
  private readonly logger = new Logger(NotificationCleanupService.name);
  constructor(private readonly notificationsRepository: NotificationsRepository, private readonly configService: ConfigService) {}

  async run(now: Date = new Date()): Promise<CleanupSummary> {
    const retentionDays = this.configService.get<number>('notification.retentionDays', 90);
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    let deleted = 0;
    let batches = 0;
    let truncated = false;
    for (;;) {
      if (batches >= CLEANUP_MAX_BATCHES) { truncated = true; break; }   // 200 × 1000 = 200k dòng/lần chạy, phần còn lại chờ tuần sau
      const count = await this.notificationsRepository.hardDeleteReadOlderThan(cutoff, CLEANUP_BATCH_SIZE);
      if (count === 0) break;
      deleted += count;
      batches += 1;
      if (count < CLEANUP_BATCH_SIZE) break;
      await new Promise((resolve) => setTimeout(resolve, CLEANUP_BATCH_PAUSE_MS));  // nhả lock/IO giữa các lô
    }
    const summary: CleanupSummary = { cutoff: cutoff.toISOString(), retentionDays, deleted, batches, truncated };
    this.logger.log(`Cleanup done: ${JSON.stringify(summary)}`);
    return summary;
  }
}
```

Quy tắc (D: "đã đọc > NOTIFICATION_RETENTION_DAYS" hiểu là **tạo trước cutoff và đã đọc hoặc đã xóa mềm**; chưa đọc và chưa xóa thì giữ vô hạn): mốc theo `createdAt` chứ không theo `readAt` để một dòng cũ được đọc hôm nay không sống thêm 90 ngày. Xóa cứng thật (`DELETE`), khác soft delete của REST.

Spec: `hardDeleteReadOlderThan` trả `[1000, 1000, 250]` → gọi 3 lần, `deleted 2250`, `batches 3`, dừng vì `250 < 1000`; trả `[0]` → 1 lần, `deleted 0`; `cutoff` với `now = 2026-09-26T01:00Z`, `retentionDays 90` → `2026-06-28T01:00:00.000Z`; `configService.get` trả `7` → cutoff 7 ngày; luôn trả 1000 → dừng sau `CLEANUP_MAX_BATCHES` với `truncated true` (dùng `jest.useFakeTimers()` + `jest.advanceTimersByTimeAsync` cho `setTimeout` giữa lô, hoặc mock `CLEANUP_BATCH_PAUSE_MS` = 0 qua `jest.mock` constants).

Kiểm chứng tay: `UPDATE notifications SET created_at = now() - interval '100 days' WHERE read_at IS NOT NULL LIMIT ...` (Postgres không có LIMIT trong UPDATE — dùng `WHERE id IN (SELECT id ... LIMIT 2)`) rồi promote job `cleanup` → 2 dòng biến mất, dòng chưa đọc còn nguyên.

### [ ] Bước 8 – `NotificationCronProcessor`, `NotificationCronScheduler`, wiring module (1.5 giờ)

API đã xác minh trong tarball `@nestjs/bullmq@12.0.0` + `bullmq@5.81.5`: `@Processor(queueName, workerOptions)` nhận `WorkerOptions` thật (`autorun`, `concurrency`, … spread vào `new Worker`), `WorkerHost.worker` **ném lỗi nếu gọi trước khi explorer chạy `onModuleInit`** → phải `run()` trong `onApplicationBootstrap` (README ghi `onModuleInit` — xem "Thay đổi contract đề xuất" #4; đối chiếu với cách 08 đã làm ở processor email, hai processor phải giống nhau); `Queue.upsertJobScheduler(id, { pattern, tz }, { name, data, opts })`, `getJobSchedulers()` trả `{ key, name, pattern, tz, next }[]`, `removeJobScheduler(key)`; `RepeatOptions.tz` là tên IANA (BullMQ dùng `cron-parser`).

**8a. `jobs/notification-cron.processor.ts`:**

```ts
@Processor(NOTIFICATION_CRON_QUEUE, { autorun: false, concurrency: 1 })
export class NotificationCronProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationCronProcessor.name);

  constructor(
    private readonly dueDateReminder: DueDateReminderService,
    private readonly cleanup: NotificationCleanupService,
    private readonly configService: ConfigService,
  ) { super(); }

  onApplicationBootstrap(): void {
    if (!this.configService.get<boolean>('notification.workerEnabled', true)) {
      this.logger.log(`Worker ${NOTIFICATION_CRON_QUEUE} disabled on this instance`);
      return;
    }
    void this.worker.run();   // resolve khi worker close; không await
    this.logger.log(`Worker ${NOTIFICATION_CRON_QUEUE} started`);
  }

  async process(job: Job<Record<string, never>>): Promise<DueRunSummary | CleanupSummary | undefined> {
    switch (job.name) {
      case NOTIFICATION_JOBS.DUE_SOON: return this.dueDateReminder.run('due-soon');
      case NOTIFICATION_JOBS.OVERDUE: return this.dueDateReminder.run('overdue');
      case NOTIFICATION_JOBS.CLEANUP: return this.cleanup.run();
      default:
        this.logger.warn(`Unknown job ${job.name} (#${job.id ?? '?'}) on ${NOTIFICATION_CRON_QUEUE}`);
        return undefined;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(`Job ${job?.name ?? '?'} #${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'})`, error.stack);
  }
}
```

Giá trị trả về của `process` được BullMQ lưu làm `returnvalue` → Bull Board hiển thị summary từng lần chạy.

**8b. `jobs/notification-cron.scheduler.ts`:**

```ts
@Injectable()
export class NotificationCronScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationCronScheduler.name);

  constructor(
    @InjectQueue(NOTIFICATION_CRON_QUEUE) private readonly queue: Queue,
    private readonly configService: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.configService.get<boolean>('notification.workerEnabled', true)) return;
    // KHÔNG await: ioredis của BullMQ dùng maxRetriesPerRequest: null → Redis down thì
    // lệnh chờ vô hạn; await ở đây sẽ treo bootstrap và app không listen.
    void this.registerSchedulers().catch((error: unknown) =>
      this.logger.error('Register job schedulers failed', error instanceof Error ? error.stack : String(error)),
    );
  }

  async registerSchedulers(): Promise<void> {
    const tz = this.configService.get<string>('notification.cronTimezone', 'Asia/Ho_Chi_Minh');
    const dueCron = this.configService.get<string>('notification.dueCron', '0 8 * * *');
    const cleanupCron = this.configService.get<string>('notification.cleanupCron', '0 3 * * 0');
    const definitions = [
      { id: NOTIFICATION_JOBS.DUE_SOON, pattern: dueCron },
      { id: NOTIFICATION_JOBS.OVERDUE, pattern: dueCron },
      { id: NOTIFICATION_JOBS.CLEANUP, pattern: cleanupCron },
    ];
    for (const { id, pattern } of definitions) {
      // upsert idempotent: nhiều instance/khởi động lại cùng gọi vẫn chỉ 1 scheduler mỗi id;
      // đổi pattern/tz trong env → cập nhật lịch, không tạo scheduler thứ hai.
      await this.queue.upsertJobScheduler(id, { pattern, tz }, { name: id, data: {}, opts: DEFAULT_JOB_OPTIONS /* tên theo 08 */ });
    }
    const known = new Set<string>(definitions.map((definition) => definition.id));
    for (const scheduler of await this.queue.getJobSchedulers()) {
      if (!known.has(scheduler.key)) {
        await this.queue.removeJobScheduler(scheduler.key);
        this.logger.warn(`Removed stale job scheduler ${scheduler.key}`);
      }
    }
    this.logger.log(`Job schedulers ready on ${NOTIFICATION_CRON_QUEUE}: ${definitions.map((d) => `${d.id}@${d.pattern}`).join(', ')} (${tz})`);
  }
}
```

`JobSchedulerTemplateOptions` = `JobsOptions` trừ `jobId/repeat/delay/deduplication/debounce` → hằng job option mặc định của 08 truyền vào được nguyên. Queue `notification-cron` chỉ có 3 scheduler này nên xóa scheduler lạ là an toàn (digest của 08 nằm ở queue `notification-email`, không đụng).

**8c. `notifications.module.ts` (03/05/08):** thêm vào `imports` `BullModule.registerQueue({ name: NOTIFICATION_CRON_QUEUE })` nếu 08 chưa có; `providers` thêm `DueDateReminderService, NotificationCleanupService, NotificationCronProcessor, NotificationCronScheduler, NotificationMetricsService` (Bước 10); `exports` thêm `NotificationMetricsService`. Nếu 03 có `notifications.module.spec.ts` (pattern `attachments.module.spec.ts`) thì thêm `overrideProvider(getQueueToken(NOTIFICATION_CRON_QUEUE)).useValue(mock<Queue>())` và assert `moduleRef.get(NotificationCronProcessor)`.

Spec `notification-cron.processor.spec.ts`: `new NotificationCronProcessor(mock<DueDateReminderService>(), mock<NotificationCleanupService>(), configService)`; `process({ name: 'due-soon' } as Job)` → `dueDateReminder.run('due-soon')`; `'overdue'`, `'cleanup'` tương tự; `'unknown'` → không gọi service, trả `undefined`; `onApplicationBootstrap` với `workerEnabled false` → không truy cập `worker` (getter ném nếu chưa init → dùng `Object.defineProperty(processor, 'worker', { value: { run: jest.fn() } })` để stub và assert `run` không/được gọi).

Spec `notification-cron.scheduler.spec.ts`: `queue = mock<Queue>()`, `getJobSchedulers.mockResolvedValue([{ key: 'due-soon' }, { key: 'legacy' }])` → `upsertJobScheduler` gọi 3 lần với `('due-soon', { pattern: '0 8 * * *', tz: 'Asia/Ho_Chi_Minh' }, { name: 'due-soon', data: {}, opts })`, `('cleanup', { pattern: '0 3 * * 0', tz }, …)`; `removeJobScheduler('legacy')` 1 lần, không xóa `due-soon`; `workerEnabled false` → `upsertJobScheduler` không gọi; `upsertJobScheduler` reject → `onApplicationBootstrap` không throw (await `flushPromises`), `logger.error` gọi.

**8d. Kiểm chứng tay:** `npm run start:dev` → log `Job schedulers ready on notification-cron: due-soon@0 8 * * *, overdue@0 8 * * *, cleanup@0 3 * * 0 (Asia/Ho_Chi_Minh)`. Redis CLI: `docker exec be_02_redis_dev redis-cli KEYS 'bull:notification-cron:*' | sort` → có `bull:notification-cron:repeat:due-soon`, `...:overdue`, `...:cleanup` và 3 job delayed. `docker exec be_02_redis_dev redis-cli ZRANGE bull:notification-cron:delayed 0 -1 WITHSCORES` → timestamp của lần chạy kế = 01:00:00Z ngày mai (08:00 VN) — so bằng `node -e "console.log(new Date(Number(<score>) / 0x1000).toISOString())"` (BullMQ mã hóa score = timestamp * 4096 + counter). Đổi tạm `NOTIFICATION_DUE_CRON="*/2 * * * *"` → restart → 2 phút sau log `Due-date job due-soon done: {...}` và `overdue`; trả lại giá trị cũ → restart → scheduler cập nhật pattern (không có scheduler thứ hai: `KEYS` vẫn 3). Chạy song song 2 instance (Bước 2d) với `NOTIFICATION_WORKER_ENABLED=true` cả hai và cron `*/2` → mỗi 2 phút chỉ **một** instance log `done` (BullMQ move-to-active atomic), bảng `notifications` không có dòng trùng.

Server TZ khác VN: `TZ=America/Los_Angeles npm run start:dev` → log `next` của scheduler vẫn là 01:00Z (dùng `tz` của BullMQ, không dùng TZ process); `DueRunSummary.today` vẫn là ngày VN.

### [ ] Bước 9 – Bull Board non-production, bảo vệ route (1 giờ)

Cách gắn: **không** dùng `@bull-board/nestjs` (module đó đăng ký qua `MiddlewareConsumer.forRoutes` nên bị `setGlobalPrefix` → URL sẽ là `/api/v1/queues`, và không tắt được theo `ConfigService` vì `forRoot` là static). Thay bằng hàm `setupBullBoard(app, { enabled })` cùng pattern `setupSwagger` trong `main.ts`, mount trực tiếp bằng `app.use(BULL_BOARD_ROUTE, …)` (ngoài global prefix, không qua `APP_GUARD`), import động để production (`npm ci --omit=dev` trong Dockerfile runner) không cần package.

`src/modules/notifications/jobs/bull-board.setup.ts`:

```ts
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { parse as parseCookie } from 'cookie';
import type { NextFunction, Request, Response } from 'express';
import { BULL_BOARD_ROUTE, NOTIFICATION_CRON_QUEUE, NOTIFICATION_EMAIL_QUEUE } from '../notification.constants';

export type TokenVerifier = (token: string) => Promise<boolean>;

/** Cùng thứ tự với handshake socket (README 4.6): cookie accessToken rồi Bearer. */
export const extractAccessToken = (req: Request): string | null => {
  const fromCookie = req.headers.cookie ? parseCookie(req.headers.cookie).accessToken : undefined;
  if (fromCookie) return fromCookie;
  const auth = req.headers.authorization;
  return auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : null;
};

export const createBullBoardAuthMiddleware =
  (verify: TokenVerifier) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractAccessToken(req);
    if (token && (await verify(token))) {
      next();
      return;
    }
    res.status(401).json({ statusCode: 401, message: 'Login to the app in this browser first, then open Bull Board.' });
  };

export async function setupBullBoard(app: INestApplication, options: { enabled: boolean }): Promise<void> {
  if (!options.enabled) return;
  // import động: devDependency, không tồn tại trong image production
  const [{ createBullBoard }, { BullMQAdapter }, { ExpressAdapter }] = await Promise.all([
    import('@bull-board/api'),
    import('@bull-board/api/bullMQAdapter'),
    import('@bull-board/express'),
  ]);
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(BULL_BOARD_ROUTE);
  createBullBoard({
    queues: [NOTIFICATION_EMAIL_QUEUE, NOTIFICATION_CRON_QUEUE].map(
      (name) => new BullMQAdapter(app.get<Queue>(getQueueToken(name))),
    ),
    serverAdapter,
  });

  const jwtService = app.get(JwtService, { strict: false }); // JwtModule.register({}) ở AuthModule/NotificationsModule, secret truyền mỗi lần
  const secret = app.get(ConfigService).getOrThrow<string>('jwt.accessSecret');
  const verify: TokenVerifier = async (token) => {
    try {
      await jwtService.verifyAsync(token, { secret });
      return true;
    } catch {
      return false;
    }
  };
  app.use(BULL_BOARD_ROUTE, createBullBoardAuthMiddleware(verify), serverAdapter.getRouter());
}
```

`src/main.ts` hiện tại (dòng 73–77):

```ts
  setupSwagger(app, {
    enabled: nodeEnv !== AppEnv.Production,
  });

  await app.listen(port);
```

Chèn giữa `setupSwagger` và `app.listen` (bắt buộc trước `listen`: Nest đăng ký handler 404 của router lúc `init`; `app.use` sau đó sẽ đứng sau handler 404 và không bao giờ được gọi):

```ts
  await setupBullBoard(app, {
    enabled:
      nodeEnv !== AppEnv.Production &&
      configService.get<boolean>('notification.bullBoardEnabled', false),
  });
```

Spec `bull-board.setup.spec.ts`: `extractAccessToken` với cookie `a=1; accessToken=abc` → `'abc'`; chỉ Bearer → `'xyz'`; cả hai → cookie thắng; không có → `null`. Middleware: `verify` resolve true → `next()` gọi, không `status`; false/không token → `status(401)` + `json`, `next` không gọi. `setupBullBoard(app, { enabled: false })` → `app.use` không gọi và không import package (`jest.mock('@bull-board/api', () => { throw new Error('must not import') })` hoặc spy `app.use`). Nhánh enabled test tay (mock 3 package ESM/CJS trong jest tốn công, không đáng).

Kiểm chứng tay: `.env` `BULL_BOARD_ENABLED=true`, `npm run start:dev`; chưa đăng nhập: `curl -i http://localhost:8017/queues` → 401 JSON; `curl -i http://localhost:8017/api/v1/queues` → 404 của Nest (không lộ dưới prefix). Đăng nhập trên FE (`http://localhost:3000`, cookie `accessToken` đặt cho `localhost`, trình duyệt gửi kèm cho `localhost:8017`) rồi mở `http://localhost:8017/queues` → UI hiện 2 queue `notification-email`, `notification-cron`, tab Delayed có 3 job scheduler; nút **Promote** trên job `due-soon` → job chạy ngay, tab Completed hiện `returnvalue` là `DueRunSummary`. Hoặc `curl -H "Authorization: Bearer $TOKEN" http://localhost:8017/queues/api/queues | jq '.queues[].name'`. `NODE_ENV=production BULL_BOARD_ENABLED=true node dist/main.js` → `curl -i localhost:8017/queues` 404 (không mount). `npm run build` rồi `npm ci --omit=dev` trong thư mục tạm (`cp -r dist package*.json /tmp/x && cd /tmp/x && npm ci --omit=dev && NODE_ENV=production node dist/main.js` với env đủ) → khởi động không lỗi `Cannot find module '@bull-board/api'` (import động không chạy); xóa thư mục tạm, `npm ci` lại ở BE để khôi phục devDependencies nếu đã chạy tại chỗ.

### [ ] Bước 10 – Metric socket + queue trong `GET /v1/status` (1 giờ)

`src/modules/notifications/notification-metrics.service.ts`:

```ts
import { RedisAdapter } from '@socket.io/redis-adapter';

export interface QueueCounts { waiting: number; active: number; delayed: number; failed: number; completed: number; paused: number }
export interface NotificationMetrics {
  sockets: { connected: number; adapter: 'memory' | 'redis' };   // connected = socket nối vào instance NÀY (namespace /notifications)
  worker: { enabled: boolean };
  queues: Record<string, QueueCounts | null>;                     // null = Redis không trả lời trong QUEUE_METRICS_TIMEOUT_MS
}

@Injectable()
export class NotificationMetricsService {
  constructor(
    private readonly gateway: NotificationsGateway,                                  // 05
    @InjectQueue(NOTIFICATION_EMAIL_QUEUE) private readonly emailQueue: Queue,
    @InjectQueue(NOTIFICATION_CRON_QUEUE) private readonly cronQueue: Queue,
    private readonly configService: ConfigService,
  ) {}

  async collect(): Promise<NotificationMetrics> {
    const namespace = this.gateway.server;   // Namespace; nếu 05 khai báo Server thì dùng server.of(SOCKET_NAMESPACE)
    const [email, cron] = await Promise.all([this.counts(this.emailQueue), this.counts(this.cronQueue)]);
    return {
      sockets: {
        connected: namespace?.sockets.size ?? 0,
        adapter: namespace?.adapter instanceof RedisAdapter ? 'redis' : 'memory',
      },
      worker: { enabled: this.configService.get<boolean>('notification.workerEnabled', true) },
      queues: { [NOTIFICATION_EMAIL_QUEUE]: email, [NOTIFICATION_CRON_QUEUE]: cron },
    };
  }

  private async counts(queue: Queue): Promise<QueueCounts | null> {
    // ioredis của BullMQ (maxRetriesPerRequest: null) treo vô hạn khi Redis down → phải race timeout
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), QUEUE_METRICS_TIMEOUT_MS).unref());
    try {
      const counts = await Promise.race([
        queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed', 'paused'),
        timeout,
      ]);
      return counts === null ? null : (counts as QueueCounts);
    } catch {
      return null;
    }
  }
}
```

`src/app.controller.ts` hiện tại (dòng 24–26 và 62–65):

```ts
@ApiTags('status')
@Controller()
export class AppController {
```

```ts
  @Get('status')
  getStatus() {
    return { message: 'APIs V1 are ready to use.' };
  }
```

Sửa: thêm `constructor(private readonly notificationMetrics: NotificationMetricsService) {}` (AppModule đã import `NotificationsModule` từ 03; module export service ở Bước 8c); `getStatus` thành:

```ts
  @Get('status')
  async getStatus(): Promise<ApiStatusResponseDto> {
    let notifications: NotificationMetrics | null = null;
    try {
      notifications = await this.notificationMetrics.collect();
    } catch {
      notifications = null;   // status không bao giờ 500 vì metric
    }
    return { message: 'APIs V1 are ready to use.', notifications };
  }
```

`ApiStatusResponseDto` thêm `@ApiPropertyOptional({ type: NotificationMetricsDto, nullable: true }) notifications: NotificationMetricsDto | null` với 3 class DTO nhỏ (`NotificationSocketMetricsDto`, `NotificationQueueCountsDto`, `NotificationMetricsDto`) khai báo trong `src/modules/notifications/dto/notification-metrics.dto.ts` (Swagger cần class). `ResponseInterceptor` vẫn bọc `{ item: { message, notifications } }` (D11).

Spec `notification-metrics.service.spec.ts`: gateway mock `server = { sockets: new Map([['a', {}], ['b', {}]]), adapter: {} }` → `connected 2`, `adapter 'memory'`; `adapter: Object.create(RedisAdapter.prototype)` → `'redis'`; `getJobCounts` resolve counts → trả nguyên; `getJobCounts` là promise không bao giờ resolve + `jest.useFakeTimers()` → `advanceTimersByTimeAsync(1500)` → `null`; reject → `null`. `app.controller.spec.ts` (mới, không có spec sẵn): `collect` resolve → body gộp; `collect` reject → `notifications: null`, không throw.

Kiểm chứng: `curl -s http://localhost:8017/api/v1/status | jq` →

```json
{ "item": { "message": "APIs V1 are ready to use.",
  "notifications": { "sockets": { "connected": 1, "adapter": "memory" }, "worker": { "enabled": true },
    "queues": { "notification-email": { "waiting": 0, "active": 0, "delayed": 1, "failed": 0, "completed": 12, "paused": 0 },
                "notification-cron":  { "waiting": 0, "active": 0, "delayed": 3, "failed": 0, "completed": 2, "paused": 0 } } } } }
```

Mở FE tab thứ hai → `connected` tăng 1; `docker stop be_02_redis_dev` → `curl` trả về sau ≤ 1.6 s với `queues.* = null`, status vẫn 200; `bash scripts/smoke-test.sh http://localhost:8017/api/v1` vẫn pass `/status`.

### [ ] Bước 11 – Docs API, dbdiagram, plan README, runbook, README BE, docker-compose (1.5 giờ)

**11a. `docs/api/notifications.md` (04/08)** — chèn **sau đoạn intro, trước heading `## GET /v1/me/notifications`** (mọi `## <chữ>` không phải METHOD nằm ngoài block endpoint nên `check_api_docs.py` không kiểm; tuyệt đối không viết tên cột snake_case có `_id`):

- `## Notification types and payload` — bảng 10 type: `type | actor | payload keys | FE route` (theo README mục 4.4 + 4.8); dòng `CARD_DUE_SOON` (`actor: null`, keys `boardTitle, boardCode, cardCode, cardTitle, dueDate` với `dueDate` là `YYYY-MM-DD`) và `CARD_OVERDUE` (+ `daysOverdue: number`).
- `## Realtime (Socket.IO)` — 6 dòng: URL `${origin}/notifications`, path `/socket.io`, auth thứ tự cookie → `auth.token` → Bearer, 3 event server→client, mã `connect_error`, ghi chú "nhiều instance cần `SOCKET_REDIS_ADAPTER_ENABLED=true`" (trỏ runbook).
- `## Scheduled jobs` — bảng `job | queue | schedule (env) | timezone | rule | idempotency`: `due-soon`/`overdue` (`NOTIFICATION_DUE_CRON`, `NOTIFICATION_CRON_TIMEZONE`; định nghĩa chưa xong, cửa sổ due-soon, lịch overdue 1/4/7… ≤ 30, một lần mỗi ngày theo `type + cardId`), `cleanup` (`NOTIFICATION_CLEANUP_CRON`, `NOTIFICATION_RETENTION_DAYS`, lô 1000), `digest` (08). Ghi rõ đơn vị `dueDate` và ranh giới ngày theo timezone cấu hình.

**11b. `docs/api/status.md`** — section `## GET /v1/status`: sửa ví dụ Success Response và Field notes theo body thực tế (đã xác minh bằng curl ở Bước 10: interceptor bọc `{ item }` — file hiện ghi body raw, stale từ trước): thêm `notifications.sockets.connected`, `notifications.sockets.adapter` (`memory | redis`), `notifications.worker.enabled`, `notifications.queues.<name>.{waiting,active,delayed,failed,completed,paused}` (nullable khi Redis không trả lời). Cùng lúc sửa ví dụ của `GET /v1` và `GET /v1/health` sang `{ "item": ... }` cho nhất quán; `### Examples` curl dùng `http://localhost:8017/api/v1/status`. Swagger (`ApiStatusResponseDto`) và md phải khớp.

```bash
python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py /home/hiunt/Documents/Hiu/Backlog/BE/docs/api
# kỳ vọng: API docs OK: 8 file(s)  (7 file cũ + notifications.md)
grep -n "_id" docs/api/notifications.md docs/api/status.md   # kỳ vọng: không có dòng nào
```

**11c. `docs/dbdiagram.dbml` (01)** — không có bảng/cột mới. Đối chiếu `Table notifications` với `schema.prisma` (01 đã thêm), bổ sung vào note của bảng: `"Retention: job cleanup xóa cứng dòng created_at < now() - NOTIFICATION_RETENTION_DAYS khi đã đọc hoặc đã xóa mềm"`. **Tùy chọn** (chỉ khi `EXPLAIN ANALYZE SELECT count(*) FROM notifications WHERE recipient_user_id = $1 AND read_at IS NULL AND deleted_at IS NULL` trên ≥ 100k dòng cho thấy > 20 ms): migration tay `prisma/migrations/<timestamp>_add_notifications_unread_partial_index/migration.sql` với `CREATE INDEX CONCURRENTLY` không dùng được trong migration transaction → dùng `CREATE INDEX "idx_notifications_recipient_unread_partial" ON "notifications" ("recipient_user_id") WHERE "read_at" IS NULL AND "deleted_at" IS NULL;` kèm comment tiếng Việt như tiền lệ `uq_board_invitations_board_email_pending`, và thêm dòng index vào dbdiagram. Mặc định **không** làm (01 đã đo index hiện tại đủ).

**11d. `docs/plan/README.md`** — bảng "Danh sách phase" thêm hàng (Phase 2 chữ số, 3 trạng thái cho phép):

```md
| 08    | In Progress | [notifications/README.md](./notifications/README.md)                       | Notification: in-app realtime (Socket.IO), email/preferences (BullMQ), cron due-date, vận hành — 11 phần trong thư mục `notifications/`. |
```

Mục "Endpoint cần giữ" thêm heading H3 `### Notifications` (cùng cấp `### Cards`) và một code block `txt` liệt kê 7 route:

```txt
GET /v1/me/notifications
GET /v1/me/notifications/unread-count
PATCH /v1/me/notifications/:id/read
POST /v1/me/notifications/read-all
DELETE /v1/me/notifications/:id
GET /v1/me/notification-preferences
PUT /v1/me/notification-preferences
```

Không sửa trạng thái stale của phase 03–06 trong file này (ngoài phạm vi; ghi openQuestion).

**11e. Runbook `docs/ops/notifications-runbook.md`** (mới, thư mục `docs/ops/` mới; tiếng Việt, heading H2 theo thứ tự):

1. `## Biến môi trường` — bảng `key | mặc định | ý nghĩa | đổi khi nào` cho toàn bộ key notification/socket (README mục 4.8, gồm cả key của 05/08).
2. `## Topology A – 1 instance (mặc định, demo đồ án)` — `SOCKET_REDIS_ADAPTER_ENABLED=false`, `NOTIFICATION_WORKER_ENABLED=true`, Bull Board tùy chọn ở dev; sơ đồ 3 dòng: FE → BE (REST + socket) → Postgres/Redis (BullMQ).
3. `## Topology B – N instance` — bắt buộc `SOCKET_REDIS_ADAPTER_ENABLED=true` ở **mọi** instance; `NOTIFICATION_WORKER_ENABLED=true` ở **đúng một** instance (hoặc service `api-worker`), `false` ở các instance còn lại (tránh N worker cùng poll, dù BullMQ vẫn đảm bảo không chạy trùng); load balancer: transport `polling` cần sticky session (cookie/ip_hash) hoặc FE dùng `transports: ['websocket']`; `CORS_ORIGINS`, cookie `SameSite=None; Secure` khi khác domain (README 4.6); FE `NEXT_PUBLIC_SOCKET_URL` trỏ origin của BE.
4. `## Worker process` — cách chạy `api-worker` (Docker Compose profile `worker`: `docker compose --profile worker up -d`), worker vẫn expose HTTP nội bộ (dùng `/api/v1/health`), không cần migrate (`command: node dist/main.js`), scale worker = 1.
5. `## Lịch chạy (job scheduler)` — 3 scheduler, đổi cron/timezone thì restart worker (upsert idempotent), xem/promote/retry trong Bull Board, hành vi khi worker down qua giờ chạy (BullMQ chạy job trễ **một lần** khi worker quay lại, không chạy bù nhiều lần), định nghĩa "chưa xong", cửa sổ due-soon, lịch overdue, retention.
6. `## Sự cố` — bảng `triệu chứng | nguyên nhân | xử lý`: Redis down (socket cục bộ vẫn chạy, cross-instance mất, job không chạy, `/v1/health` redis down, `/v1/status` queues null; khôi phục tự động), Postgres down (job fail → retry 3 lần → Failed trong Bull Board; retry tay), scheduler không xuất hiện (worker tắt / Redis lỗi lúc boot → xem log `NotificationCronScheduler`), thông báo due trùng (kiểm `createdAt` cùng ngày VN, promote 2 lần liên tiếp), không ai nhận overdue (board không có PM, assignee null — D23), Bull Board 401/404.
7. `## Kiểm tra sau deploy` — `curl /api/v1/health`, `curl /api/v1/status | jq .item.notifications`, `redis-cli KEYS 'bull:notification-cron:repeat:*'`, grep log `Job schedulers ready`, `Socket.IO Redis adapter enabled`.

**11f. `README.md` (BE)** — thêm mục `## Notification: worker, cron, Bull Board` (3–5 dòng) trỏ `docs/ops/notifications-runbook.md`, `docs/plan/notifications/README.md`, URL Bull Board. File đang có hunk Docker chưa commit → `git add -p README.md` chỉ chọn hunk này.

**11g. `docker-compose.yml`** — trong `api.environment` thêm passthrough (compose không tự truyền key có default):

```yaml
      SOCKET_REDIS_ADAPTER_ENABLED: ${SOCKET_REDIS_ADAPTER_ENABLED:-false}
      NOTIFICATION_WORKER_ENABLED: ${NOTIFICATION_WORKER_ENABLED:-true}
      NOTIFICATION_DUE_CRON: ${NOTIFICATION_DUE_CRON:-0 8 * * *}
      NOTIFICATION_CLEANUP_CRON: ${NOTIFICATION_CLEANUP_CRON:-0 3 * * 0}
      NOTIFICATION_CRON_TIMEZONE: ${NOTIFICATION_CRON_TIMEZONE:-Asia/Ho_Chi_Minh}
      NOTIFICATION_RETENTION_DAYS: ${NOTIFICATION_RETENTION_DAYS:-90}
      BULL_BOARD_ENABLED: "false"
```

và service mới (không chạy mặc định):

```yaml
  api-worker:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: be_02_api_worker
    profiles: ["worker"]
    restart: unless-stopped
    env_file:
      - .env
    environment:
      # copy nguyên block environment của api, chỉ khác 3 dòng dưới
      NOTIFICATION_WORKER_ENABLED: "true"
      SOCKET_REDIS_ADAPTER_ENABLED: ${SOCKET_REDIS_ADAPTER_ENABLED:-false}
      BULL_BOARD_ENABLED: "false"
    # api đã migrate; worker chỉ chạy app
    command: ["node", "dist/main.js"]
    volumes:
      - uploads_data:/app/uploads
      - logs_data:/app/logs
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
```

Khi bật profile `worker`, đặt `NOTIFICATION_WORKER_ENABLED=false` trong `.env` cho `api`. Kiểm chứng: `docker compose config > /dev/null` (cú pháp), `docker compose --profile worker config --services` liệt kê `api-worker`. File đang có hunk chưa commit → `git add -p docker-compose.yml`.

### [ ] Bước 12 – Test tích hợp (tùy chọn), kiểm tra tổng, commit (0.75 giờ)

**12a. (Tùy chọn, 45 phút nếu còn thời gian)** `test/e2e/notification-cron.e2e-spec.ts` — không gọi HTTP, chạy service thật trên Postgres testcontainers (và Redis container của 08 theo D26 vì `AppModule` có BullMQ): `createE2EApp()`; seed bằng `PrismaService`: 2 user active, board + member (user 2 role `PM`), 3 cột position 0..2, card A cột 0 due hôm nay VN assignee user 1, card B cột 2 (cuối) due hôm nay, card C cột 1 due hôm qua assignee null, card D `deletedAt` set; `await app.get(DueDateReminderService).run('due-soon', FIXED_NOW)`; poll `prisma.notification.findMany` tối đa 2 s (listener async) → đúng 1 dòng `CARD_DUE_SOON` cho user 1/card A; `run('overdue', FIXED_NOW)` → 1 dòng `CARD_OVERDUE` cho user 2 (PM), card C; chạy lại cả hai → tổng vẫn 2 dòng. `FIXED_NOW` chọn theo ngày hiện tại (`toDateKey(new Date(), tz)`) để dueDate seed đúng "hôm nay". Tắt worker trong test (`process.env.NOTIFICATION_WORKER_ENABLED = 'false'` trước `createE2EApp`) để scheduler/worker không chạy song song. Thêm file vào `db-reset` không cần (01 đã thêm bảng).

**12b. Kiểm tra tổng:**

```bash
npm run lint
npm run build
npm test                                  # 43 spec cũ + spec 01–08 + spec mới; coverage theo cổng D46
npm run test:cov -- --collectCoverageFrom='src/modules/notifications/**/*.ts'   # xem file mới ≥ 80%
npm run test:e2e                          # cần Docker; gồm 12a nếu có
python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py /home/hiunt/Documents/Hiu/Backlog/BE/docs/api
npx prisma validate
docker compose config > /dev/null
```

Lặp lại nhanh 4 kiểm tra tay: 2 instance (2d), promote `due-soon` từ Bull Board (8d/9), Redis down rồi up (2d/10), `NODE_ENV=production` không lộ `/queues` (9).

**12c. Commit** (chỉ file của phần này; giữ nguyên hunk Docker của 4 file đang sửa):

```bash
git add package.json package-lock.json .env.example src/config src/shared/redis src/modules/notifications src/main.ts src/app.controller.ts src/app.controller.spec.ts src/common/enums/config-key.enum.ts docs/api/notifications.md docs/api/status.md docs/dbdiagram.dbml docs/plan/README.md docs/ops test/e2e/notification-cron.e2e-spec.ts
git add -p README.md docker-compose.yml   # chỉ chọn hunk notification
git commit -m "feat(notifications): cron due-soon/overdue, cleanup, socket.io redis adapter, bull board, ops docs"
```

Đổi `Trạng thái` phần 10 trong bảng README mục 2 thành `Done`; cập nhật `## Progress Summary` cuối file; báo phần 11 cập nhật ma trận test với các lệnh ở đây.

## Case cần cover

### Định nghĩa card và dữ liệu (due-soon / overdue)

- [ ] Card không có `dueDate` → không nằm trong kết quả `findDueCardsBatch` (where `gte/lte` không khớp NULL) → không nhắc.
- [ ] `dueDate` = hôm nay VN → `CARD_DUE_SOON` (cửa sổ `[today, today+1]`); `dueDate` = ngày mai VN → `CARD_DUE_SOON`; `dueDate` = ngày kia → không.
- [ ] Ranh giới 24h: job chạy 08:00 VN = 01:00Z; card due `2026-09-27` khi hôm nay VN là `2026-09-26` → due-soon; cùng card chạy lúc 23:30 VN 26/09 (16:30Z) vẫn là "hôm nay 26/09"; 00:30 VN 27/09 (17:30Z 26/09) → today = 27/09, card thành "đến hạn hôm nay".
- [ ] Card due hôm nay được nhắc due-soon **hai ngày liên tiếp** (D−1 và D) nhưng mỗi ngày đúng 1 dòng (idempotency theo ngày).
- [ ] `dueDate` = hôm qua → `CARD_OVERDUE` `daysOverdue 1`; 3 ngày → không (lịch 1/4/7…); 4 ngày → `daysOverdue 4`; 31 ngày → không (quá `OVERDUE_REMIND_MAX_DAYS`), card cũng không được query (range chặn dưới).
- [ ] Card ở cột có `position` lớn nhất (cột cuối, ví dụ `Closed`) → không nhắc cả due-soon và overdue (`skippedDone`).
- [ ] Hai cột cùng `position` lớn nhất (dữ liệu lệch) → cột có `id` lớn hơn là "cuối"; card ở cột kia vẫn được nhắc (ghi rõ, không sửa dữ liệu).
- [ ] Board chỉ có 1 cột → cột đó là cuối → mọi card coi là xong → không nhắc (giới hạn D22, ghi runbook).
- [ ] Board không còn cột sống (Map không có board) → bỏ qua card (`skippedDone`), không throw.
- [ ] Cột "Done" đặt giữa board → card ở đó vẫn bị nhắc (giới hạn định nghĩa; test #14 chốt hành vi).
- [ ] Card xóa mềm (`deletedAt`) → không query; card thuộc cột xóa mềm (`columns.softDeleteWithCards` set cả card lẫn cột) → không query; board xóa mềm (`Board.deletedAt`, hiện không có endpoint nhưng schema cho phép) → không query.
- [ ] Board bị xóa mềm **giữa** lúc quét và lúc listener chạy → `findBoardContext` trả null → listener bỏ, log debug, không throw.
- [ ] Card bị chuyển sang cột cuối ngay sau khi quét → vẫn nhận nhắc lần này (race chấp nhận, ngày mai không còn).
- [ ] Batch: 1200 card due → 3 lần `findDueCardsBatch` (500/500/200), `afterId` tăng dần, không trùng, không bỏ sót card cùng `dueDate`.
- [ ] `createdByUserId` null (card cũ) → snapshot dùng `registeredByUserId`; cả hai null → `null` (payload vẫn hợp lệ; due không dùng creator làm người nhận).

### Người nhận

- [ ] due-soon, assignee null → `skippedNoRecipient` ở service, không emit, không có dòng.
- [ ] overdue, assignee null → vẫn emit; resolver trả PM active của board; board không có PM → tập rỗng → `dispatch` không ghi gì, log debug.
- [ ] overdue: assignee đồng thời là PM → 1 dòng (dedupe); **ADMIN cũng nhận** (D23 đã sửa, `OVERDUE_MANAGER_ROLES = [ADMIN, PM]`); board chỉ có ADMIN và card không assignee → ADMIN vẫn nhận.
- [ ] Assignee đã rời board (`BoardMember.deletedAt`) hoặc `User.isActive = false`/`deletedAt` → bị lọc ở bộ lọc chung 03, không nhận.
- [ ] GUEST là assignee → vẫn nhận (README 4.3 #4).
- [ ] Preference `(CARD_DUE_SOON, IN_APP) = false` của user → không ghi dòng, không socket; `(CARD_OVERDUE, EMAIL)` mặc định false → không có email; bật EMAIL → đi digest của 08 (không tức thì vì không thuộc `EMAIL_IMMEDIATE_TYPES`).
- [ ] `actorUserId: null` → `notifications.actor_user_id` NULL, DTO `actor: null`; FE (07) không hiện avatar, text không có `{{actor}}`; rule "loại actor" không loại ai.
- [ ] Payload `CARD_DUE_SOON` đúng 5 key, `CARD_OVERDUE` thêm `daysOverdue`; không có `actorDisplayName`; `dueDate` dạng `YYYY-MM-DD` (không phải ISO datetime) để FE format theo locale.

### Idempotency, đồng thời, lịch

- [ ] Chạy job 2 lần trong cùng ngày VN (promote tay) → lần 2 `skippedNotified = số card`, không dòng mới.
- [ ] Job fail giữa chừng (Postgres lỗi ở batch 2) → BullMQ retry (attempts 3) → batch 1 đã emit không lặp (DB đã có dòng), batch 2 tiếp tục.
- [ ] Người nhận đã **đọc** hoặc **xóa mềm** thông báo due hôm nay → vẫn tính là đã nhắc (check không lọc `readAt`/`deletedAt`) → không gửi lại trong ngày.
- [ ] Dòng due của ngày hôm trước (`createdAt` < đầu ngày VN hôm nay) → không chặn hôm nay.
- [ ] Đổi `NOTIFICATION_CRON_TIMEZONE` giữa ngày → "đầu ngày" đổi theo; có thể nhắc thêm 1 lần trong ngày chuyển đổi (ghi runbook, chấp nhận).
- [ ] 2 instance cùng `NOTIFICATION_WORKER_ENABLED=true` → 2 Worker cùng poll nhưng mỗi job chỉ được **một** worker lấy (BullMQ atomic); scheduler upsert từ cả hai vẫn 1 scheduler/id; log `done` chỉ ở một instance mỗi lần.
- [ ] 2 instance cùng lúc nhưng một cái `NOTIFICATION_WORKER_ENABLED=false` → instance đó không `run()` worker, không upsert scheduler, không chạy job; REST/socket vẫn phục vụ.
- [ ] Worker down qua 08:00 → khi bật lại BullMQ chạy job trễ **một lần** (job delayed quá hạn được lấy ngay), không chạy bù nhiều lần; nếu bật lại sau 00:00 VN hôm sau thì job trễ vẫn chạy với `today` = ngày mới (đúng dữ liệu hiện tại).
- [ ] `NOTIFICATION_DUE_CRON` sai cú pháp → `upsertJobScheduler` ném → scheduler log error, app vẫn listen, REST/socket bình thường; Bull Board không có scheduler → runbook mục sự cố.
- [ ] Redis down lúc boot → `registerSchedulers` treo (ioredis chờ), **không** chặn bootstrap (`void`), khi Redis up lệnh chạy tiếp và log `ready`.
- [ ] `NOTIFICATION_CRON_TIMEZONE` không hợp lệ → Joi fail lúc boot (fail-fast), thông điệp rõ.
- [ ] Server TZ = `America/Los_Angeles` hoặc `UTC` → `today` và `next run` vẫn theo VN (test util + scheduler `tz`); Docker `node:22-alpine` có full ICU (đã kiểm).
- [ ] Đổi cron trong env rồi restart → pattern cập nhật trên cùng scheduler id, không có scheduler thứ hai; scheduler với id lạ (đổi tên job cũ) bị xóa và log warn.
- [ ] due-soon và overdue cùng giờ, `concurrency: 1` → chạy nối tiếp, không chồng.

### Cleanup

- [ ] Dòng chưa đọc và chưa xóa mềm → **không bao giờ** bị xóa dù cũ 1 năm.
- [ ] Dòng đã đọc, `createdAt` = cutoff − 1 ms → xóa; = cutoff → giữ (`lt`).
- [ ] Dòng chưa đọc nhưng đã xóa mềm quá hạn → xóa cứng (rác của người dùng).
- [ ] 2250 dòng đủ điều kiện → 3 lô (1000/1000/250), có pause 50 ms giữa lô, `deleted 2250`; > 200k dòng → dừng ở 200 lô, `truncated true`, tuần sau tiếp.
- [ ] Không có gì để xóa → 1 query `findMany`, không gọi `deleteMany`.
- [ ] `NOTIFICATION_RETENTION_DAYS=7` → cutoff 7 ngày; giá trị `0` → Joi fail (`min(1)`).
- [ ] Xóa cứng không ảnh hưởng cursor list (04): dòng bị xóa nằm sau cutoff 90 ngày, FE đang mở trang cũ chỉ thấy ít item hơn, không lỗi cursor (cursor theo `createdAt|id`, id bị xóa chỉ làm trang ngắn hơn).
- [ ] Xóa dòng có `commentId`/`invitationId` (không FK) và `cardId`/`boardId` (FK) → `DELETE` thường, không cascade ngược sang card/board.

### Redis adapter Socket.IO

- [ ] `SOCKET_REDIS_ADAPTER_ENABLED=false` (mặc định) → không tạo client Redis thêm, `/v1/status` `adapter: 'memory'`, hành vi 05 giữ nguyên.
- [ ] `true` + Redis up → log `Socket.IO Redis adapter enabled`; emit từ instance A tới room `user:{id}` được client nối instance B nhận < 1 s; `notification.unread-count` cũng xuyên instance.
- [ ] `true` + Redis down lúc boot → log error, app vẫn listen, socket cục bộ hoạt động, `adapter: 'memory'`.
- [ ] `true` + Redis rớt giữa phiên → client không bị disconnect, emit cục bộ vẫn tới, log `Redis adapter client error`, không unhandled rejection/crash; Redis up → cross-instance tự hồi.
- [ ] `disconnectUser` (05, `server.in(room).disconnectSockets(true)`) qua adapter → ngắt socket ở **mọi** instance (redis-adapter forward request).
- [ ] `SOCKET_MAX_SOCKETS_PER_USER` (05) dùng `fetchSockets()` → với adapter Redis trả cả socket instance khác (đếm toàn cụm, timeout 5 s mặc định `requestsTimeout`) — kiểm số đếm đúng khi 2 instance.
- [ ] Shutdown (`SIGTERM`, `enableShutdownHooks`) → `RedisIoAdapter.close` đóng 2 client, không treo process.
- [ ] Nhiều tab cùng user nối 2 instance khác nhau → markRead ở tab A (instance A) → tab B (instance B) nhận `notification.unread-count` mới.
- [ ] Polling transport qua load balancer không sticky → `400 Session ID unknown` (giới hạn Socket.IO, không phải bug adapter) → runbook yêu cầu sticky hoặc websocket-only.

### Bull Board

- [ ] `NODE_ENV=production` → không mount dù `BULL_BOARD_ENABLED=true`; `/queues` → 404; không `require` package devDependency (image production không có).
- [ ] `NODE_ENV=development`, `BULL_BOARD_ENABLED=false` (mặc định) → 404.
- [ ] Bật: chưa login → 401 JSON; cookie `accessToken` hợp lệ (đăng nhập FE cùng `localhost`) → UI; Bearer hợp lệ → API `/queues/api/queues` 200; token hết hạn/sai chữ ký → 401.
- [ ] `/api/v1/queues` → 404 (không nằm dưới global prefix); `/queues` không đi qua `JwtAuthGuard`/`ThrottlerGuard`/`ResponseInterceptor` (Express middleware thuần).
- [ ] UI liệt kê đúng 2 queue; Delayed có 3 job scheduler; Promote chạy job ngay; Completed hiện `returnvalue` summary; Failed có stack khi Postgres tắt.
- [ ] Helmet CSP tắt ở dev (`contentSecurityPolicy: false`) nên UI (inline script) load được; production không mount nên không cần nới CSP.
- [ ] Không có Basic Auth/env user-pass mới (bảo vệ bằng phiên đăng nhập của app) — ghi runbook; nếu muốn hạn chế thêm theo user thì so `payload.email` với danh sách env (ngoài phạm vi).

### Metric `/v1/status`

- [ ] Không client → `sockets.connected 0`; mỗi tab FE +1; đóng tab → giảm sau khi socket disconnect.
- [ ] `adapter` phản ánh adapter thật đang gắn (không phải env): env `true` nhưng Redis down lúc boot → `memory`.
- [ ] Redis up → `queues.*` có 6 số; Redis down → `null` sau ≤ 1.5 s, HTTP vẫn 200, `message` giữ nguyên; smoke test `/status` pass.
- [ ] `collect()` ném (gateway chưa init) → controller trả `notifications: null`, không 500.
- [ ] Body bị bọc `{ item }` (D11); `docs/api/status.md` và Swagger `ApiStatusResponseDto` khớp.
- [ ] Endpoint `@Public` lộ số đếm queue/socket (không PII) — chấp nhận, ghi runbook; không lộ tên user/job data.
- [ ] `connected` chỉ đếm instance hiện tại (không `fetchSockets` để tránh request xuyên cụm mỗi lần gọi) — ghi rõ trong docs.

### Env, config, vận hành, docs

- [ ] Thiếu toàn bộ key mới trong `.env` → default hoạt động (`allowUnknown`, Joi default); `.env.example` liệt kê đủ 6 key với comment.
- [ ] `docker compose config` hợp lệ; `--profile worker` mới có `api-worker`; `api-worker` không chạy `prisma migrate deploy`.
- [ ] Runbook trả lời được: 1 hay N instance cần đổi env nào; worker chạy ở đâu; đổi giờ cron làm gì; Redis/Postgres down thì mất gì; kiểm tra sau deploy.
- [ ] `check_api_docs.py` → `API docs OK: 8 file(s)`; không chuỗi `_id` trong `notifications.md`/`status.md`.
- [ ] `docs/plan/README.md` có hàng `08` trỏ `notifications/README.md`; `dbdiagram.dbml` không lệch schema sau phần này (không có cột mới).
- [ ] `git status` sau commit: 4 file Docker/README vẫn còn hunk cũ chưa commit (không bị gộp nhầm).

### Bảo mật, hạ tầng, khác

- [ ] Job scanning không dùng `$queryRawUnsafe`; mọi where qua Prisma typed.
- [ ] Payload snapshot due không chứa email/tên người khác (chỉ `boardTitle, boardCode, cardCode, cardTitle, dueDate, daysOverdue`).
- [ ] Log summary không chứa dữ liệu nhạy cảm (chỉ số đếm + ngày).
- [ ] Postgres down khi job chạy → job fail → retry backoff 5 s ×3 → Failed; `onFailed` log error kèm attempt; không crash worker.
- [ ] Listener ném (ví dụ `dispatch` lỗi) → job vẫn `completed` (emit fire-and-forget), lỗi log ở listener; ngày mai nhắc lại vì chưa có dòng — ghi runbook.
- [ ] i18n: FE render `CARD_DUE_SOON`/`CARD_OVERDUE` bằng key có sẵn (07) với `dueDate`/`days`; đổi ngôn ngữ đổi câu chữ, BE không dịch.
- [ ] Đa tab: thông báo due đến khi FE mở 2 tab → cả 2 badge tăng (05/06), không phụ thuộc phần này.
- [ ] `npm test` toàn bộ với `TZ=UTC` và `TZ=Asia/Ho_Chi_Minh` (máy dev đang `Asia/Bangkok`) đều xanh.

## Test

### [ ] Unit

- `due-date.util.spec.ts`: bảng case Bước 3; chạy thêm với `TZ=America/Los_Angeles` và `TZ=UTC`.
- `due-date-reminder.service.spec.ts`: 15 case Bước 6, `jest-mock-extended`, clock cố định qua tham số `now` + 1 case `jest.useFakeTimers().setSystemTime` (pattern `date.util.spec.ts`).
- `notification-cleanup.service.spec.ts`: lô, dừng, cap, cutoff.
- `notification-cron.processor.spec.ts`, `notification-cron.scheduler.spec.ts`: route job, gate worker, upsert/remove scheduler, lỗi không throw.
- `redis-io.adapter.spec.ts`, `redis.service.spec.ts` (`duplicate`).
- `bull-board.setup.spec.ts`: extract token, middleware, `enabled: false`.
- `notification-metrics.service.spec.ts`, `app.controller.spec.ts`.
- Bổ sung `recipients.resolver.spec.ts`, `notifications.listener.spec.ts`, `notification-context.repository.spec.ts`, `notifications.repository.spec.ts`.
- Chạy: `npm test -- src/modules/notifications src/shared/redis src/app.controller` rồi `npm run test:cov` (threshold global và `src/common/` — phần này không thêm file vào `src/common`).

### [ ] E2E / kiểm tra tay

- (Tùy chọn) `test/e2e/notification-cron.e2e-spec.ts` — Bước 12a.
- 2 instance + probe socket (Bước 2d); Redis stop/start giữa phiên; Redis down lúc boot.
- Cron `*/2 * * * *` tạm thời → log `done` mỗi 2 phút ở đúng 1 instance; trả lại `0 8 * * *`.
- Bull Board: 401 → login → UI → Promote `due-soon`/`overdue`/`cleanup` → FE (07) hiện thông báo due; chạy lại → không trùng.
- `NODE_ENV=production` không mount `/queues`; image production khởi động không thiếu module.
- `curl /api/v1/status | jq .item.notifications` ở 3 trạng thái (Redis up, Redis down, 2 tab FE).
- `TZ=America/Los_Angeles npm run start:dev` → scheduler `next` vẫn 01:00Z.
- Docs: `check_api_docs.py`, Swagger `/docs` tag `status` hiện schema mới.

## Tiêu chí hoàn thành

- [ ] Card due hôm nay/ngày mai (VN) có assignee → assignee nhận `CARD_DUE_SOON` lúc 08:00 VN, đúng 1 lần/ngày; card quá hạn → assignee + PM nhận `CARD_OVERDUE` ngày 1/4/7…; card ở cột cuối, xóa mềm, không dueDate → không nhắc; đã kiểm bằng promote job và bằng cron `*/2` tạm.
- [ ] Chạy 2 instance với adapter Redis: emit ở A, client nối B nhận; Redis down → socket cục bộ vẫn chạy, không crash; job không chạy trùng.
- [ ] Cleanup xóa cứng theo lô 1000 dòng đã đọc/đã xóa mềm cũ hơn `NOTIFICATION_RETENTION_DAYS`, không đụng dòng chưa đọc.
- [ ] Bull Board có ở dev sau đăng nhập, 401 khi chưa, 404 ở production; `/api/v1/queues` không tồn tại.
- [ ] `GET /v1/status` trả `notifications.sockets/worker/queues`, chịu được Redis down (≤ 1.5 s, 200).
- [ ] `npm run lint`, `npm run build`, `npm test`, `npm run test:e2e`, `npx prisma validate`, `check_api_docs.py` (8 file), `docker compose config` đều pass; coverage đạt cổng D46; 43 spec cũ không bị phá.
- [ ] `docs/api/notifications.md` có mục types/realtime/jobs; `docs/api/status.md` khớp body thật; `docs/plan/README.md` có phase notification; `docs/ops/notifications-runbook.md` tồn tại và trả lời 4 câu hỏi vận hành; `README.md` BE trỏ runbook; `docker-compose.yml` có env + `api-worker`.
- [ ] Mọi case ở "Case cần cover" đã tick; bảng README mục 2 phần 10 = `Done`; `## Progress Summary` cập nhật; contract change đã ghi README mục 6 hoặc bị từ chối có lý do.

## Rủi ro và ghi chú riêng phần này

- **Phụ thuộc thực tế là 05 + 08, không chỉ 08**: adapter cần gateway của 05, metric cần `gateway.server`. README mục 2 đã sửa thành `05, 08`. Theo thứ tự bộ plan thì 05 luôn xong trước 08 nên không chặn.
- **Idempotency bằng DB thay cho Redis SETNX** (plan gốc bước 9 ghi SETNX): bảng `notifications` là nguồn sự thật, sống qua `FLUSHALL`/đổi Redis/đổi prefix; 1 query `findMany ... distinct cardId` cho cả batch 500 card qua `idx_notifications_card_id`; SETNX chỉ nhanh hơn không đáng kể và cần thêm `RedisService.setNx`. "Chỉ 1 job chạy" đã do BullMQ job scheduler + move-to-active atomic đảm bảo, không cần lock riêng. Nếu sau này cần lock chống promote tay 2 lần liên tiếp thì thêm SETNX `notif:cron:{job}:{today}` TTL 60 s ở đầu `run()`.
- **Emit fire-and-forget**: `emitNotificationEvent` dùng `emit` đồng bộ; listener `@OnEvent({ async: true })` không `promisify` nên `emitAsync` cũng không chờ được. Job `completed` không có nghĩa là mọi dòng đã ghi; hai lần chạy cách nhau < 1 s có thể tạo trùng. Với lịch 1 lần/ngày là chấp nhận được; nếu muốn chặt hơn, đổi listener due sang gọi trực tiếp `NotificationsListener.handleCardDue` từ service (vi phạm "processor chỉ emit" của README bảng Điểm emit) — không làm ở phần này.
- **`WorkerHost.worker` ném nếu truy cập trong `onModuleInit`** (xác minh trong `worker-host.class.js` của `@nestjs/bullmq@12.0.0`: thông điệp khuyên dùng `onApplicationBootstrap`). README 4.8 đã sửa thành `onApplicationBootstrap` (D43), áp dụng cho cả processor email của phần 08.
- **ioredis `maxRetriesPerRequest: null`** (BullMQ bắt buộc) → mọi lệnh queue treo khi Redis down thay vì ném: scheduler không được `await` trong bootstrap, metric phải `Promise.race` timeout. Bull Board UI khi Redis down cũng sẽ treo request (đặc tính của BullMQ, không sửa).
- **Định nghĩa "chưa xong" theo cột cuối** (D22) sai với board có cột Done ở giữa hoặc board 1 cột; ghi runbook và docs. Cách đúng lâu dài là cờ `Column.isDone` — cần migration + UI, ngoài phạm vi.
- **`OVERDUE_MANAGER_ROLES = [ADMIN, PM]`** (D23 đã sửa ngày 26/09/2026): trước đây chỉ `[PM]`, mà seed dev chỉ có ADMIN nên demo overdue với card không assignee sẽ không ai nhận. Hằng khai báo trong `notification.constants.ts`, không import `BOARD_MANAGER_ROLES` của `board-access.service`, để giữ ranh giới module.
- **`zonedStartOfDay` với timezone có DST** lệch 1 giờ quanh ngày chuyển giờ (offset lấy tại 00:00 UTC). VN không DST; nếu đổi `NOTIFICATION_CRON_TIMEZONE` sang zone DST cần sửa hàm (tính offset tại local midnight bằng 2 vòng lặp).
- **Bull Board không dùng `@bull-board/nestjs`** dù README 4.9 liệt kê: module đó bị global prefix và không tắt được theo `ConfigService`; import động giữ package ở devDependencies mà production không cần. Nếu team muốn giữ `@bull-board/nestjs`, phải chấp nhận URL `/api/v1/queues` và bật/tắt bằng conditional import đọc `process.env` trong module (vi phạm rule README BE "không đọc `process.env` trong service").
- **Bull Board bảo vệ bằng JWT của app, không có role**: mọi user đăng nhập ở dev đều xem được queue (job data có `notificationId`, không có PII). Production không mount. Nếu deploy staging công khai với `NODE_ENV=development` thì phải để `BULL_BOARD_ENABLED=false`.
- **Cleanup theo `createdAt`, gồm dòng đã xóa mềm**: khác cách đọc chữ "đã đọc > N ngày" nếu hiểu theo `readAt`; chốt ở Bước 7 và ghi docs. Quét `createdAt < cutoff` không có index riêng (index hiện tại bắt đầu bằng `recipient_user_id`) → seq scan theo lô 1000; với quy mô đồ án chấp nhận; nếu bảng > vài triệu dòng thêm `@@index([createdAt])`.
- **`/v1/status` public lộ số đếm** queue/socket: không PII, hữu ích cho smoke test; nếu muốn ẩn thì chuyển sang `/v1/health` (cũng public) hoặc thêm guard — quyết định vận hành, ghi runbook.
- **`docs/api/status.md` đang mô tả body raw** (không `{ item }`) từ phase 00 — thực tế interceptor bọc từ lâu; phần này sửa để docs khớp code, có thể trái với "Nguyên tắc bắt buộc #3" của `docs/plan/README.md` ("không bọc `{ item }`" — nguyên tắc đã lỗi thời so với code). Ghi openQuestion.
- **4 file đang sửa chưa commit** (`Dockerfile`, `README.md`, `docker-compose*.yml`): phần này sửa thêm `README.md` và `docker-compose.yml` → dùng `git add -p`; nếu hunk Docker được commit trước thì đơn giản hơn.
- **2 instance cùng `dist/`**: chạy `node dist/main.js` hai lần, không dùng `start:dev` cho instance thứ hai (watcher ghi đè `dist` khi đang chạy).
- **Probe socket dùng `socket.io-client` của FE** (pnpm) — nếu FE chưa làm 06 thì `npx -y -p socket.io-client node -e ...` không `require` được từ npx; cài tạm `npm i --no-save socket.io-client` trong thư mục scratch.

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README mục 2, phụ thuộc phần 10 = `05, 08`; (2) nhận → README 4.9 và D49 (bỏ `@bull-board/nestjs`, mount `/queues`, kiểm `accessToken`); (3) nhận → README 4.8 (9 file mới + method bổ sung của 2 repository); (4) nhận → README 4.8 "Queue và job" + D43 (`onApplicationBootstrap`, áp dụng cho cả processor email); (5) nhận → D23 sửa thành `ADMIN` + `PM`; giữ tên `OVERDUE_MANAGER_ROLES` và đổi **giá trị** thành `[ADMIN, PM]` (không import `BOARD_MANAGER_ROLES` của `board-access.service` để giữ ranh giới module); README 4.3 và Bước tương ứng trong file này đã cập nhật; (6) nhận → README 4.8 khối hằng số và **D51** (cửa sổ due-soon, nhịp nhắc overdue, idempotency theo DB, cleanup); (7) nhận → README 4.8 "Queue và job", `upsertJobScheduler` áp dụng cho cả `digest` của phần 08; (8) nhận → README 4.8 (`docs/api/status.md`).

1. README mục 2 (bảng index) hàng 10: `Phụ thuộc: 08` → `05, 08` (adapter/metric dùng gateway của 05).
2. README mục 4.9: bỏ `@bull-board/nestjs` khỏi lệnh cài phần 10, giữ `@bull-board/api` + `@bull-board/express` (devDependencies, import động trong `jobs/bull-board.setup.ts`); ghi rõ Bull Board mount tại `/queues` (ngoài global prefix) và bảo vệ bằng cookie/Bearer `accessToken`.
3. README mục 4.8 danh sách file: `repositories/notification-context.repository.ts` thêm `dueCardSelect, findDueCardsBatch, findLastColumnIdByBoard (10)`; `repositories/notifications.repository.ts` thêm `findCardIdsNotifiedSince (10)` cạnh `hardDeleteReadOlderThan`; thêm file mới `jobs/due-date.util.ts`, `jobs/due-date-reminder.service.ts`, `jobs/notification-cleanup.service.ts`, `jobs/notification-cron.scheduler.ts`, `jobs/bull-board.setup.ts`, `socket/redis-io.adapter.ts`, `notification-metrics.service.ts`, `dto/notification-metrics.dto.ts`, `docs/ops/notifications-runbook.md`.
4. README mục 4.8 đoạn "Processor khai báo `@Processor(QUEUE, { autorun: false })` và chỉ `this.worker.run()` trong `onModuleInit`": đổi `onModuleInit` → `onApplicationBootstrap` (getter `WorkerHost.worker` ném lỗi trước khi `BullExplorer.onModuleInit` chạy — xác minh trong `@nestjs/bullmq@12.0.0`). Áp dụng cho cả processor email (08).
5. D23 (`CARD_OVERDUE` gửi thêm PM, không ADMIN): người dùng yêu cầu "PM/ADMIN"; đề xuất đổi `OVERDUE_MANAGER_ROLES` thành `BOARD_MANAGER_ROLES` (ADMIN + PM) vì seed và board nhỏ thường chỉ có ADMIN. Plan này để hằng riêng để đổi 1 dòng.
6. README mục 4.8 hằng số mới trong `notification.constants.ts` (10): `DUE_SOON_WINDOW_DAYS = 1`, `OVERDUE_REMIND_EVERY_DAYS = 3`, `OVERDUE_REMIND_MAX_DAYS = 30`, `OVERDUE_MANAGER_ROLES`, `DUE_CARDS_BATCH_SIZE = 500`, `CLEANUP_BATCH_SIZE = 1000`, `CLEANUP_MAX_BATCHES = 200`, `CLEANUP_BATCH_PAUSE_MS = 50`, `QUEUE_METRICS_TIMEOUT_MS = 1500`, `BULL_BOARD_ROUTE = '/queues'`; và quyết định mới trong Sổ quyết định: "D32 due-soon cửa sổ [hôm nay, ngày mai]; overdue nhắc ngày 1/4/7… ≤ 30; idempotency theo DB `type + cardId + createdAt ≥ đầu ngày tz`; cleanup theo `createdAt < cutoff` và (đã đọc hoặc đã xóa mềm)".
7. README mục 4.8 "Queue và job": ghi rõ `due-soon`/`overdue`/`cleanup` đăng ký bằng `Queue.upsertJobScheduler(id, { pattern, tz })` (id = tên job) trong `NotificationCronScheduler.onApplicationBootstrap` khi worker bật, không dùng `queue.add(..., { repeat })`; đề nghị 08 dùng cùng cách cho `digest`.
8. README mục 4.5/D11: `GET /v1/status` trả thêm `notifications: NotificationMetrics | null` (bọc `{ item }`); `docs/api/status.md` cập nhật theo body thực tế.

## Progress Summary

- **Tasks Completed:** 0/12
- **Status:** Not Started
- **Verification:** (điền sau) `npm run lint`, `npm run build`, `npm test`, `npm run test:e2e`, `check_api_docs.py` (8 file), `docker compose config`; kiểm tra tay 2 instance + Redis down + promote job + production không lộ `/queues`.
