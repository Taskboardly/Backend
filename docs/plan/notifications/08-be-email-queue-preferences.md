# Notification – Phần 08: BE – BullMQ, email Brevo, digest, preferences API, `COMMENT_MENTIONED`, `MEMBER_ROLE_CHANGED`

> Phụ thuộc: 03, 04 · Phase: 2 · Ước lượng: 16 giờ · Trạng thái: [x] Done (13/10/2026)

Mọi lệnh trong file chạy tại `/home/hiunt/Documents/Hiu/Backlog/BE` (git repo riêng, branch `dev`). Contract dùng trong phần này: README mục 4.3 (rule người nhận `COMMENT_MENTIONED`, `MEMBER_ROLE_CHANGED`), 4.4 (payload), 4.5 (endpoint 6–7, `DEFAULT_PREFERENCES`, `EMAIL_UNSUPPORTED_TYPES`, `EMAIL_IMMEDIATE_TYPES`, `NOTIFICATION_PREFERENCE_INVALID`), 4.7 (port `EMAIL_NOTIFIER`, `EMAIL_PROVIDER`), 4.8 (tên file, queue/job, env var), 4.9 (package), D07–D09, D20, D25–D27. File này không lặp lại contract, chỉ ghi cách làm, chỗ chèn và cách kiểm chứng.

## Mục tiêu

Sau phần này: (1) user được mention `@userCode` trong comment nhận `COMMENT_MENTIONED` in-app **và** một email tức thì qua Brevo; user bị đổi role nhận `MEMBER_ROLE_CHANGED`; (2) các type còn lại được gom thành **một email digest mỗi ngày** (08:00 `Asia/Ho_Chi_Minh`) cho người đã bật kênh EMAIL trong settings — mặc định tắt nên không ai bị spam; (3) FE (phần 09) gọi được `GET/PUT /v1/me/notification-preferences`; (4) mọi việc gửi mail chạy qua BullMQ trên Redis có sẵn, retry 3 lần, không gửi đôi, không làm fail request gốc, worker tắt/bật bằng `NOTIFICATION_WORKER_ENABLED`; `shared/queue` stub bị xóa.

## Điều kiện bắt đầu

Phần 03 và 04 đã `Done` trong bảng README mục 2 (02 và 01 đương nhiên xong trước). Kiểm tra nhanh:

```bash
node -v                                                   # >= 22.12 (require(esm), đã chốt ở phần 02)
npx prisma validate                                       # pass
grep -n "emailSentAt\|model NotificationPreference" prisma/schema.prisma      # 01: có cột + model
ls src/modules/notifications/ports/email-notifier.port.ts \
   src/modules/notifications/ports/noop-email-notifier.ts \
   src/modules/notifications/repositories/notification-preferences.repository.ts \
   src/modules/notifications/repositories/notification-context.repository.ts \
   src/modules/notifications/notifications.listener.ts \
   src/modules/notifications/recipients.resolver.ts \
   src/modules/notifications/notification.constants.ts \
   src/modules/notifications/decorators/notifications-swagger.decorator.ts \
   docs/api/notifications.md test/e2e/notifications.e2e-spec.ts               # 03 + 04: đủ file
grep -n "mentionedUserCodes" src/modules/comments/comments.service.ts         # 02: emitter đã gửi danh sách thô
grep -n "MEMBER_ROLE_CHANGED" src/modules/boards/boards.service.ts            # 02: đã emit
grep -n "QueueModule\|QueueService" -r src --include=*.ts | grep -v "src/shared/queue/"   # phải rỗng → xóa stub an toàn
grep -n "@nestjs/event-emitter" package.json                                   # 02: transformIgnorePatterns đã có mẫu ESM
npm run build && npm test -- src/modules/notifications                        # baseline xanh
docker info > /dev/null && echo "docker ok"                                    # e2e cần Docker (Postgres + Redis container)
npm run dev:infra && docker exec be_02_redis_dev redis-cli ping               # Redis dev = PONG
```

Phần này **giả định 03/04 cung cấp** các thành phần sau (theo README 4.4, 4.5, 4.7, 4.8). Bước 1 đối chiếu; nếu 03/04 đặt tên/chữ ký khác thì sửa về đúng bảng này hoặc sửa bảng này ngay đầu phiên — đây là contract nội bộ giữa 03/04 và 08:

| Thành phần (03/04) | Chữ ký phần 08 cần | Ghi chú |
| --- | --- | --- |
| `EMAIL_NOTIFIER`, `EmailNotifier.notify(notification: NotificationRecord): Promise<void>` | y nguyên README 4.7 | 08 thay `NoopEmailNotifier` bằng `BullEmailNotifier` |
| `NotificationsService.dispatch()` | gọi `emailNotifier.notify(record)` cho **mỗi** record vừa `createManyAndReturn`, bọc try/catch riêng | README 4.7; 08 không sửa service |
| `notificationSelect`, `NotificationRecord` | có `id, recipientUserId, type, emailSentAt, payload, boardId, cardId, invitationId, createdAt` | 08 mở rộng thành `notificationEmailSelect` (thêm `recipient`) |
| `NotificationPreferencesRepository.findByUser(userId)` | `Promise<PreferenceRow[]>` với `PreferenceRow = { userId, type, channel, enabled }` | 03 (đọc); 08 thêm `findByUsers`, `upsertMany` |
| helper `isEnabled(rows, type, channel)` (03, đặt ở `notification.constants.ts` hoặc repository) | `row?.enabled ?? DEFAULT_PREFERENCES[type][channel]` | README 4.5; 08 dùng cho EMAIL và cho `getMerged` |
| `RecipientsResolver.resolveBoardRecipients(boardId, actorUserId, candidateUserIds: Array<number \| null>)` | `Promise<number[]>` đã áp rule 1–4 README 4.3 (loại actor, dedupe, member active + user active, GUEST giữ) | 08 gọi thêm cho mention và role; **không** viết lại rule |
| `NotificationContextRepository.findBoardContext(boardId)` | `{ title, boardCode } \| null` | 03 |
| `NotificationContextRepository.findCardContext(cardId)` | `{ id, boardId, cardCode, title, assigneeUserId, createdByUserId, registeredByUserId } \| null` | 03 |
| `NotificationContextRepository.findCommenterUserIds(cardId)` | `Promise<number[]>` distinct `userId` comment `USER` chưa xóa | 03 |
| `NotificationContextRepository.findActorSnapshot(userId)` | `{ id, displayName } \| null` | 03 |
| `NotificationContextRepository.findActiveUsersByUserCodes(codes: string[])` | `Promise<Array<{ id: number; userCode: string \| null }>>` where `userCode in codes, isActive true, deletedAt null` | README 4.8 gán cho 03; nếu 03 chưa viết thì 08 viết |
| `NotificationsListener.onCommentCreated(event)` | hiện tạo `CARD_COMMENTED`, **bỏ qua** `mentionedUserCodes` | 08 sửa hàm này |
| `ErrorCode.NOTIFICATION_PREFERENCE_INVALID` + `ERROR_MESSAGES` | đã khai báo ở 04 | 08 chỉ dùng |
| `decorators/notifications-swagger.decorator.ts`, `authDocs` | 04 | 08 thêm 3 hàm docs preferences |
| `test/e2e/create-app.ts` đã có `HttpExceptionFilter` + `ResponseInterceptor` + override `ThrottlerStorage`; `loginAgent()` pattern trong `notifications.e2e-spec.ts` | 04 Bước 10 | 08 copy pattern login |

## Phạm vi

### Làm

- Cài `@nestjs/bullmq@^12.0.0 bullmq@^5.81.5`; thêm `@nestjs/bullmq`, `@nestjs/bull-shared` vào `transformIgnorePatterns` của **cả hai** jest config (root `package.json` và `test/jest-e2e.json`) vì hai package này ESM-only (đã xác minh tarball: `"type": "module"`).
- `BullModule.forRootAsync` trong `AppModule` lấy `redis.host`/`redis.port`; `BullModule.registerQueue({ name: NOTIFICATION_EMAIL_QUEUE, defaultJobOptions })` trong `NotificationsModule`; xóa `src/shared/queue/`.
- `src/config/notification.config.ts` (`registerAs('notification')`) + Joi + `.env.example` + `docker-compose.yml` + `ConfigKey` cho **toàn bộ** 8 key nhóm `# Notification` của README 4.8 (phần 10 chỉ dùng lại `dueCron`, `cleanupCron`, `retentionDays`).
- `jobs/bull-email-notifier.ts` thay `NoopEmailNotifier`: enqueue job `send` (jobId `send:${notificationId}`) cho type trong `EMAIL_IMMEDIATE_TYPES`; type khác để digest; không bao giờ throw, có timeout khi Redis down.
- `jobs/notification-email.processor.ts` (`@Processor(NOTIFICATION_EMAIL_QUEUE, { autorun: false })` extends `WorkerHost`): job `send` và `digest`; `worker.run()` + đăng ký job scheduler `digest` chỉ khi `notification.workerEnabled`; retry theo `defaultJobOptions`; idempotent bằng `emailSentAt`; skip + log khi Brevo chưa cấu hình; `@OnWorkerEvent('failed'|'error')` log.
- `templates/notification-email.template.ts`: `renderEmail()` cho từng type và `renderDigestEmail()`, tiếng Việt (D20), `escapeHtml()` mọi dữ liệu người dùng, link FE bằng `buildFrontendUrl()`, footer link `/settings?tab=notifications`.
- Repository: `NotificationsRepository.findByIdForEmail`, `markEmailSent`, `findUnreadForDigest`; `NotificationPreferencesRepository.findByUsers`, `upsertMany`.
- `NotificationPreferencesService` (`getMerged`, `update`), `NotificationPreferencesController` (`@Controller('me/notification-preferences')`, GET/PUT), `dto/notification-preference.dto.ts`, Swagger, 2 section mới trong `docs/api/notifications.md`.
- `NotificationsListener`: nhánh mention trong `onCommentCreated` (lookup `userCode`, lọc member, ưu tiên `COMMENT_MENTIONED` trước `CARD_COMMENTED`); handler mới `onMemberRoleChanged`.
- e2e: Redis container (`redis:7-alpine`) trong `test/e2e/global-setup.ts`, `test/e2e/notification-preferences.e2e-spec.ts`.
- Unit: processor (mock `EMAIL_PROVIDER`), notifier, template, preferences service/DTO/repository, listener + resolver bổ sung.
- Tùy chọn dev: Bull Board sau `BULL_BOARD_ENABLED=true` (Bước 13, có thể bỏ qua; hardening ở phần 10).

### Không làm (thuộc phần khác — ghi số phần)

- Schema/migration/seed (01); emit event, parse mention (02); listener/resolver/dispatch cơ bản, ports no-op, `NotificationContextRepository` (03); REST `/me/notifications`, cursor (04); Socket.IO (05).
- Queue `NOTIFICATION_CRON_QUEUE`, job `due-soon`/`overdue`/`cleanup`, `notification-cron.processor.ts`, cache Redis `unreadCount`, Redis adapter Socket.IO, runbook vận hành, Bull Board hardening (10).
- FE tab Thông báo, autocomplete mention (09).
- Gom email lời mời của `InvitationsService.sendInvitationEmail` vào hệ notification (D07, README mục 7 câu 4) — giữ nguyên.
- Lưu locale user / email song ngữ (D20) — email chỉ tiếng Việt.
- Emit `comment.created` khi **sửa** comment — phần 02 đã chốt "update/remove không emit"; mention thêm vào khi sửa comment không sinh thông báo (ghi Rủi ro).
- Thông báo khi xóa member / gỡ assignee (D24, README mục 3).
- Tách entrypoint worker riêng (`nest start --entryFile`) — D25: cùng `AppModule`, tách bằng env.

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `package.json`, `package-lock.json` | Sửa | deps `@nestjs/bullmq@^12.0.0`, `bullmq@^5.81.5`; devDep `testcontainers@^12.0.4` (tường minh, đang là transitive); `jest.transformIgnorePatterns` thêm `@nestjs/bullmq\|@nestjs/bull-shared` |
| `test/jest-e2e.json` | Sửa | `transformIgnorePatterns` + ts-jest `allowJs` giống root (ESM của event-emitter/bullmq khi e2e import `AppModule`) |
| `src/config/notification.config.ts` | Mới | `registerAs('notification', ...)` 8 key |
| `src/config/index.ts` | Sửa | `export * from './notification.config'` |
| `src/config/validation.config.ts` | Sửa | 8 key Joi, có default, không `required` |
| `src/common/enums/config-key.enum.ts` | Sửa | `NOTIFICATION_*` (tùy chọn theo README 4.8) |
| `.env.example`, `docker-compose.yml` | Sửa | 8 env + `environment` của service `api` (ghi rõ `NOTIFICATION_WORKER_ENABLED`) |
| `src/app.module.ts` | Sửa | `load: [..., notificationConfig]`; `BullModule.forRootAsync(...)` |
| `src/shared/queue/queue.module.ts`, `src/shared/queue/queue.service.ts` | **Xóa** | dead code (README 4.8) |
| `README.md` (BE), `docs/testing/README.md`, `TEST_SUITES.md` | Sửa | bỏ chữ `queue` khỏi mô tả `shared/` (dòng 334), bỏ `shared/queue` khỏi danh sách code chết (dòng 64), ghi chú TEST_SUITES (dòng 216) |
| `src/modules/notifications/notification.constants.ts` | Sửa | `NOTIFICATION_JOB_DEFAULT_OPTIONS`, `EMAIL_DIGEST_SCHEDULER_ID`, `EMAIL_DIGEST_WINDOW_HOURS`, `EMAIL_DIGEST_TYPES`, `EMAIL_ENQUEUE_TIMEOUT_MS`, `EMAIL_DIGEST_MAX_ITEMS`, `MENTION_MAX_PER_COMMENT`, `PREFERENCE_PAIR_COUNT`, `emailSendJobId()`, `normalizeUserCode()` (queue/job name đã có từ 03 theo README 4.8) |
| `src/modules/notifications/notifications.module.ts` | Sửa | `BullModule.registerQueue`, `EMAIL_PROVIDER`, `EMAIL_NOTIFIER → BullEmailNotifier`, processor, preferences service/controller |
| `src/modules/notifications/repositories/notifications.repository.ts` (+ `.spec.ts`) | Sửa | `notificationEmailSelect`, `NotificationEmailRecord`, `findByIdForEmail`, `markEmailSent`, `findUnreadForDigest` |
| `src/modules/notifications/repositories/notification-preferences.repository.ts` (+ `.spec.ts` mới) | Sửa | `findByUsers`, `upsertMany` |
| `src/modules/notifications/templates/notification-email.template.ts` (+ `.spec.ts`) | Mới | `escapeHtml`, `renderEmail`, `renderDigestEmail`, `EmailRenderInput` |
| `src/modules/notifications/jobs/bull-email-notifier.ts` (+ `.spec.ts`) | Mới | implement `EmailNotifier` bằng `@InjectQueue` |
| `src/modules/notifications/jobs/notification-email.processor.ts` (+ `.spec.ts`) | Mới | `WorkerHost`: `send`, `digest`, scheduler, worker lifecycle |
| `src/modules/notifications/dto/notification-preference.dto.ts` (+ `.spec.ts`) | Mới | `PreferenceItemDto`, `UpdatePreferencesDto`, `PreferencesResponseDto` |
| `src/modules/notifications/notification-preferences.service.ts` (+ `.spec.ts`) | Mới | `getMerged`, `update`, validate cặp |
| `src/modules/notifications/notification-preferences.controller.ts` | Mới | `@Controller('me/notification-preferences')` GET/PUT |
| `src/modules/notifications/decorators/notifications-swagger.decorator.ts` | Sửa | `ApiNotificationPreferencesControllerDocs`, `ApiGetNotificationPreferencesDocs`, `ApiUpdateNotificationPreferencesDocs` |
| `src/modules/notifications/notifications.listener.ts` (+ `.spec.ts`) | Sửa | nhánh mention trong `onCommentCreated`; `onMemberRoleChanged` |
| `src/modules/notifications/recipients.resolver.spec.ts` | Sửa | case mention/role (nếu resolver cần thêm hàm) |
| `src/modules/notifications/notifications.module.spec.ts` | Sửa/Mới | smoke DI có `BullModule` (override queue/worker) |
| `test/e2e/global-setup.ts`, `test/e2e/global-teardown.ts` | Sửa | container `redis:7-alpine`, env `REDIS_HOST/PORT`, `NOTIFICATION_WORKER_ENABLED=false`, `NOTIFICATION_EMAIL_ENABLED=false` |
| `test/e2e/notification-preferences.e2e-spec.ts` | Mới | GET/PUT preferences |
| `docs/api/notifications.md` | Sửa | thêm `## GET /v1/me/notification-preferences`, `## PUT /v1/me/notification-preferences` |

Không sửa: `src/providers/brevo.provider.ts` (dùng nguyên; provide lại trong `NotificationsModule` như `InvitationsModule`), `notifications.service.ts` (dispatch đã gọi port), `main.ts` (`enableShutdownHooks()` đã có → `Queue.onApplicationShutdown` của `@nestjs/bullmq` tự đóng worker rồi queue — đã xác minh `dist/bull.providers.js` dòng 45–49), `shared/redis/*` (BullMQ dùng ioredis riêng, không đụng node-redis), 4 service nghiệp vụ (02 đã emit đủ).

## Các bước thực hiện

### [x] Bước 1 – Đối chiếu 03/04 và chốt chữ ký (0.5 giờ)

Mở từng file trong bảng "Điều kiện bắt đầu", so tên/chữ ký. Ghi lại lệch (nếu có) ngay dưới bảng đó rồi chọn một trong hai: sửa 03/04 về đúng bảng (ưu tiên nếu chỉ khác tên) hoặc sửa các snippet ở Bước 5–11 theo tên 03/04 đã dùng. Đặc biệt kiểm:

- `dispatch()` gọi `emailNotifier.notify(record)` với `record` là `NotificationRecord` **sau** khi ghi DB và **sau** khi publish socket (thứ tự README 4.7), mỗi bước try/catch riêng — nếu 03 gộp chung một try/catch thì tách ra, vì `notify` lỗi không được chặn `publishUnreadCount`.
- `isEnabled` nhận `rows` (mảng đã query) hay nhận `userId` (tự query)? Plan này dùng dạng thuần `isEnabled(rows, type, channel)`; nếu 03 viết dạng async theo `userId`, giữ của 03 và thêm overload thuần để digest không query N lần.
- `onCommentCreated` của 03 hiện gọi `resolveBoardRecipients` với `[assigneeUserId, createdByUserId, ...commenters]` — Bước 10 chèn nhánh mention **trước** lời gọi này.

Kiểm chứng: `npm run build` vẫn xanh (chưa đổi gì); bảng đối chiếu đã điền.

### [x] Bước 2 – Cài package, cấu hình jest cho ESM, kiểm `require(esm)` (0.5 giờ)

```bash
npm i @nestjs/bullmq@^12.0.0 bullmq@^5.81.5
npm i -D testcontainers@^12.0.4      # đang có transitive 12.0.4 qua @testcontainers/postgresql; khai tường minh để import GenericContainer
node -e "const m = require('@nestjs/bullmq'); console.log(typeof m.BullModule.forRootAsync, typeof m.WorkerHost, typeof m.Processor)"
# kỳ vọng: function function function  (require(esm) chạy vì Node >= 22.12; lỗi ERR_REQUIRE_ESM → xem Rủi ro)
node -e "const b = require('bullmq'); console.log(typeof b.Queue.prototype.upsertJobScheduler, typeof b.UnrecoverableError)"
# kỳ vọng: function function
grep -n '"ioredis"' node_modules/bullmq/package.json     # 5.81.5 bundle ioredis 5.11.1 → KHÔNG cài ioredis riêng
```

Đã xác minh trong tarball: `@nestjs/bullmq@12.0.0` và `@nestjs/bull-shared@12.0.0` có `"type": "module"` (ESM-only, `main: dist/index.js`, `types: dist/index.d.ts`); `bullmq@5.81.5` là CJS (`main: ./dist/cjs/index.js`, typings ở `dist/esm/*.d.ts`). Jest chạy CJS qua runtime riêng (không có `require(esm)` của Node) nên hai package Nest phải được ts-jest transform.

`package.json` → `jest.transformIgnorePatterns`, dòng hiện tại (sau phần 02):

```json
"/node_modules/(?!(jsondiffpatch|@dmsnell|@nestjs/event-emitter)/)",
```

đổi thành:

```json
"/node_modules/(?!(jsondiffpatch|@dmsnell|@nestjs/event-emitter|@nestjs/bullmq|@nestjs/bull-shared)/)",
```

`test/jest-e2e.json` hiện **không có** `transformIgnorePatterns` và transform là `"ts-jest"` không `allowJs` → e2e import `AppModule` (có `EventEmitterModule` ESM từ phần 02 và `BullModule` ESM từ phần này) sẽ lỗi `Cannot use import statement outside a module`. Sửa:

```json
  "transform": {
    "^.+\\.(t|j)s$": ["ts-jest", { "tsconfig": { "allowJs": true } }]
  },
  "transformIgnorePatterns": [
    "/node_modules/(?!(jsondiffpatch|@dmsnell|@nestjs/event-emitter|@nestjs/bullmq|@nestjs/bull-shared)/)"
  ],
```

(Nếu phần 04 đã sửa `jest-e2e.json` khi viết e2e đầu tiên thì chỉ bổ sung 2 package mới.)

Kiểm chứng: `npm test -- src/modules/notifications` vẫn xanh (chưa import bullmq ở đâu, chỉ chắc jest không hỏng); `npm run test:e2e -- test/e2e/notifications.e2e-spec.ts` xanh.

### [x] Bước 3 – Config `notification`, Joi, `.env.example`, docker-compose, `ConfigKey` (0.75 giờ)

Tạo `src/config/notification.config.ts` (pattern `storage.config.ts`: đọc `process.env` trong `registerAs`, parse boolean tay vì Joi không ghi giá trị đã convert ngược vào `process.env`):

```ts
import { registerAs } from '@nestjs/config';

const parseBoolean = (value: string | undefined, fallback: boolean): boolean => {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) {
    return fallback;
  }
  return normalized === 'true';
};

/**
 * Cấu hình notification (phần 08 tạo, phần 10 dùng thêm dueCron/cleanupCron/retentionDays).
 * Worker BullMQ và API chạy cùng AppModule; tách process bằng NOTIFICATION_WORKER_ENABLED (D25).
 */
export const notificationConfig = registerAs('notification', () => ({
  emailEnabled: parseBoolean(process.env.NOTIFICATION_EMAIL_ENABLED, true),
  workerEnabled: parseBoolean(process.env.NOTIFICATION_WORKER_ENABLED, true),
  digestCron: process.env.NOTIFICATION_DIGEST_CRON?.trim() || '0 8 * * *',
  dueCron: process.env.NOTIFICATION_DUE_CRON?.trim() || '0 8 * * *',
  cleanupCron: process.env.NOTIFICATION_CLEANUP_CRON?.trim() || '0 3 * * 0',
  cronTimezone: process.env.NOTIFICATION_CRON_TIMEZONE?.trim() || 'Asia/Ho_Chi_Minh',
  retentionDays: Number(process.env.NOTIFICATION_RETENTION_DAYS ?? 90),
  bullBoardEnabled: parseBoolean(process.env.BULL_BOARD_ENABLED, false),
}));
```

`src/config/index.ts` thêm `export * from './notification.config';`. `src/config/validation.config.ts`, chèn sau `REDIS_PORT: Joi.number().port().default(6379),` (pattern boolean-string giống `S3_FORCE_PATH_STYLE`):

```ts
  NOTIFICATION_EMAIL_ENABLED: Joi.string().valid('true', 'false').default('true'),
  NOTIFICATION_WORKER_ENABLED: Joi.string().valid('true', 'false').default('true'),
  NOTIFICATION_DIGEST_CRON: Joi.string().default('0 8 * * *'),
  NOTIFICATION_DUE_CRON: Joi.string().default('0 8 * * *'),
  NOTIFICATION_CLEANUP_CRON: Joi.string().default('0 3 * * 0'),
  NOTIFICATION_CRON_TIMEZONE: Joi.string().default('Asia/Ho_Chi_Minh'),
  NOTIFICATION_RETENTION_DAYS: Joi.number().integer().min(1).default(90),
  BULL_BOARD_ENABLED: Joi.string().valid('true', 'false').default('false'),
```

`src/app.module.ts` dòng hiện tại `load: [appConfig, databaseConfig, jwtConfig, redisConfig, storageConfig],` → thêm `notificationConfig` (import từ `@config/index`). `.env.example`: thêm block sau `REDIS_PORT=6379` đúng 8 dòng của README 4.8 kèm comment tiếng Việt ngắn (`# false = process này chỉ chạy API, worker chạy ở process khác`). `docker-compose.yml` → `services.api.environment` thêm `NOTIFICATION_WORKER_ENABLED: ${NOTIFICATION_WORKER_ENABLED:-true}` (các key khác đi qua `env_file: .env`). `ConfigKey` enum thêm `NOTIFICATION_EMAIL_ENABLED = 'notification.emailEnabled'`, `NOTIFICATION_WORKER_ENABLED = 'notification.workerEnabled'`, `NOTIFICATION_DIGEST_CRON = 'notification.digestCron'`, `NOTIFICATION_CRON_TIMEZONE = 'notification.cronTimezone'` (tùy chọn; code trong plan gọi thẳng chuỗi `'notification.x'` như `redis.host` đang được dùng). Không validate cú pháp cron bằng Joi (BullMQ dùng `cron-parser`; pattern sai được bắt ở Bước 8 khi đăng ký scheduler và chỉ log).

Kiểm chứng: `npm run build`; `NOTIFICATION_WORKER_ENABLED=maybe npm run start:dev` phải fail ngay lúc boot với lỗi Joi `"NOTIFICATION_WORKER_ENABLED" must be one of [true, false]`; bỏ env → boot bình thường.

### [x] Bước 4 – `BullModule` trong `AppModule`, `registerQueue` trong `NotificationsModule`, hằng số, xóa `shared/queue` (0.75 giờ)

`src/app.module.ts`, chèn ngay sau `EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS),` (phần 02 đã chèn sau `ThrottlerModule.forRoot([...])`):

```ts
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
// ...
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        // BullMQ dùng ioredis nội bộ (bundle trong bullmq 5.x), tách hẳn với node-redis của RedisService.
        connection: {
          host: configService.getOrThrow<string>('redis.host'),
          port: configService.getOrThrow<number>('redis.port'),
        },
      }),
    }),
```

`ConfigModule` là global nên `inject: [ConfigService]` không cần `imports`. Không đặt `defaultJobOptions` ở `forRoot` (áp cho mọi queue kể cả cron của phần 10) mà đặt ở từng `registerQueue`. Không set `prefix` → key Redis `bull:notification-email:*`.

`src/modules/notifications/notification.constants.ts` — bổ sung (queue/job name `NOTIFICATION_EMAIL_QUEUE`, `NOTIFICATION_CRON_QUEUE`, `NOTIFICATION_JOBS` đã có từ 03 theo README 4.8; nếu chưa, chép nguyên văn README):

```ts
import type { DefaultJobOptions } from 'bullmq';
import { NotificationChannel, NotificationType } from '@prisma/client';

/** README 4.8 "Job option mặc định" */
export const NOTIFICATION_JOB_DEFAULT_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 }, // 5s → 10s → 20s
  removeOnComplete: 100,
  removeOnFail: 1000,
};

export const EMAIL_DIGEST_SCHEDULER_ID = 'digest';
/** digest gom thông báo tạo trong N giờ gần nhất, chưa đọc, chưa gửi mail */
export const EMAIL_DIGEST_WINDOW_HOURS = 24;
/** giới hạn dòng trong 1 mail digest; dư thì ghi "và N thông báo khác" */
export const EMAIL_DIGEST_MAX_ITEMS = 50;
/** type đi digest = mọi type trừ EMAIL_UNSUPPORTED và EMAIL_IMMEDIATE */
export const EMAIL_DIGEST_TYPES: NotificationType[] = Object.values(NotificationType).filter(
  (type) => !EMAIL_UNSUPPORTED_TYPES.includes(type) && !EMAIL_IMMEDIATE_TYPES.includes(type),
);
/** queue.add() không được treo request khi Redis down (ioredis offline queue) */
export const EMAIL_ENQUEUE_TIMEOUT_MS = 2000;
/** chặn comment mention hàng loạt làm query IN quá dài */
export const MENTION_MAX_PER_COMMENT = 20;
/** 10 type × 2 channel − cặp EMAIL không hỗ trợ = 19 (README 4.5) */
export const PREFERENCE_PAIR_COUNT =
  Object.values(NotificationType).length * Object.values(NotificationChannel).length -
  EMAIL_UNSUPPORTED_TYPES.length;

export const emailSendJobId = (notificationId: number): string => `send:${notificationId}`;
/** userCode thật luôn dạng U-000001 (buildUserCode); người dùng gõ u-000001 vẫn khớp */
export const normalizeUserCode = (code: string): string => code.trim().toUpperCase();
```

`notifications.module.ts` — thay/bổ sung (giữ nguyên phần 03/04/05 đã có):

```ts
import { BullModule } from '@nestjs/bullmq';
import { BrevoEmailProvider, EMAIL_PROVIDER } from '@/providers/brevo.provider';
// ...
  imports: [
    UsersModule, JwtModule.register({}), // 05
    BullModule.registerQueue({
      name: NOTIFICATION_EMAIL_QUEUE,
      defaultJobOptions: NOTIFICATION_JOB_DEFAULT_OPTIONS,
    }),
  ],
  controllers: [NotificationsController, NotificationPreferencesController],
  providers: [
    // ... 03/04/05
    NotificationPreferencesService,
    NotificationEmailProcessor,
    BullEmailNotifier,
    { provide: EMAIL_NOTIFIER, useExisting: BullEmailNotifier },   // thay { provide: EMAIL_NOTIFIER, useClass: NoopEmailNotifier }
    { provide: EMAIL_PROVIDER, useClass: BrevoEmailProvider },     // instance thứ 3, như InvitationsModule/AuthModule (README 4.7)
  ],
```

Giữ file `ports/noop-email-notifier.ts` (spec của 03 có thể còn dùng); chỉ đổi provider. Xóa stub:

```bash
grep -rn "shared/queue\|QueueService\|QueueModule" src test --include=*.ts | grep -v "^src/shared/queue/"   # phải rỗng
git rm -r src/shared/queue
```

Sửa mô tả: `README.md` dòng `shared/      infrastructure services: mail, redis, storage, queue` → bỏ `, queue`; `docs/testing/README.md` dòng 64 bỏ `shared/queue`; `TEST_SUITES.md` dòng 216 bỏ `shared/queue`.

Kiểm chứng: `npm run build`; `npm run start:dev` → log `BullModule` không lỗi; `docker exec be_02_redis_dev redis-cli KEYS 'bull:notification-email:*'` sau boot có ít nhất key `meta`/`id` khi Bước 8 đăng ký scheduler (trước đó có thể rỗng — bình thường). Smoke DI: sửa/tạo `notifications.module.spec.ts` theo mẫu `attachments.module.spec.ts`: `Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true, load: [notificationConfig, redisConfig, appConfig, jwtConfig] }), PrismaModule, BullModule.forRoot({ connection: { host: '127.0.0.1', port: 1 } }), NotificationsModule] }).overrideProvider(PrismaService).useValue(mockDeep<PrismaService>()).overrideProvider(getQueueToken(NOTIFICATION_EMAIL_QUEUE)).useValue(mockQueue).compile()` với `mockQueue = { add: jest.fn(), on: jest.fn(), upsertJobScheduler: jest.fn(), removeJobScheduler: jest.fn(), close: jest.fn() }`; **không** gọi `moduleRef.init()` (tránh `BullRegistrar.onModuleInit` tạo Worker thật nối Redis) — chỉ assert `moduleRef.get(NotificationEmailProcessor)` và `moduleRef.get(EMAIL_NOTIFIER)` là `BullEmailNotifier`.

### [x] Bước 5 – Repository: select có `recipient`, `findByIdForEmail`, `markEmailSent`, `findUnreadForDigest`, `findByUsers`, `upsertMany` (1 giờ)

`repositories/notifications.repository.ts` — thêm dưới `notificationSelect`:

```ts
export const notificationEmailSelect = {
  ...notificationSelect,
  recipient: {
    select: { id: true, email: true, displayName: true, isActive: true, deletedAt: true },
  },
} satisfies Prisma.NotificationSelect;

export type NotificationEmailRecord = Prisma.NotificationGetPayload<{
  select: typeof notificationEmailSelect;
}>;
```

Thêm 3 method (pattern `where: { ..., deletedAt: null }`, `updateMany` trả `count`):

```ts
  findByIdForEmail(id: number): Promise<NotificationEmailRecord | null> {
    return this.prisma.notification.findFirst({
      where: { id, deletedAt: null },
      select: notificationEmailSelect,
    });
  }

  /** Dòng chưa đọc, chưa gửi mail, tạo từ `since`, type đi digest, người nhận còn active. */
  findUnreadForDigest(since: Date, types: NotificationType[]): Promise<NotificationEmailRecord[]> {
    return this.prisma.notification.findMany({
      where: {
        readAt: null,
        emailSentAt: null,
        deletedAt: null,
        createdAt: { gte: since },
        type: { in: types },
        recipient: { isActive: true, deletedAt: null },
      },
      orderBy: [{ recipientUserId: 'asc' }, { createdAt: 'desc' }],
      select: notificationEmailSelect,
    });
  }

  /** Idempotent: chỉ set khi còn null; trả số dòng thực sự đổi. */
  async markEmailSent(ids: number[], sentAt: Date = new Date()): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }
    const result = await this.prisma.notification.updateMany({
      where: { id: { in: ids }, emailSentAt: null },
      data: { emailSentAt: sentAt },
    });
    return result.count;
  }
```

`repositories/notification-preferences.repository.ts` — thêm:

```ts
  findByUsers(userIds: number[]): Promise<PreferenceRow[]> {
    if (userIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.notificationPreference.findMany({
      where: { userId: { in: userIds } },
      select: preferenceSelect, // { userId, type, channel, enabled } — tên select của 03
    });
  }

  /** PUT /me/notification-preferences: upsert theo unique (userId, type, channel), tối đa PREFERENCE_PAIR_COUNT dòng. */
  async upsertMany(userId: number, items: PreferenceItem[]): Promise<void> {
    if (items.length === 0) {
      return;
    }
    await this.prisma.$transaction(
      items.map((item) =>
        this.prisma.notificationPreference.upsert({
          where: { userId_type_channel: { userId, type: item.type, channel: item.channel } },
          create: { userId, type: item.type, channel: item.channel, enabled: item.enabled },
          update: { enabled: item.enabled },
        }),
      ),
    );
  }
```

`userId_type_channel` là tên compound unique Prisma sinh từ `@@unique([userId, type, channel])` (không phụ thuộc `map:`); xác nhận bằng `grep -n "userId_type_channel" node_modules/.prisma/client/index.d.ts`. `PreferenceItem = { type: NotificationType; channel: NotificationChannel; enabled: boolean }` (dùng chung với DTO, khai báo ở repository hoặc `notification.constants.ts`).

Spec (`mockDeep<PrismaService>()` như `comments.repository.spec.ts`): `findUnreadForDigest` gọi `findMany` với `where` đủ 6 điều kiện và `select: notificationEmailSelect`; `markEmailSent([])` không gọi Prisma và trả 0; `markEmailSent([1,2])` `updateMany` có `emailSentAt: null` trong `where`; `upsertMany` gọi `$transaction` với đúng `items.length` upsert; `findByUsers([])` trả `[]` không query.

Kiểm chứng: `npx jest src/modules/notifications/repositories`.

### [x] Bước 6 – Template email tiếng Việt, `escapeHtml`, link FE (1.5 giờ)

Tạo `src/modules/notifications/templates/notification-email.template.ts`. Thiết kế: hàm thuần (không inject) để test dễ; người gọi truyền `frontendUrl` (lấy bằng `getFrontendUrl(configService)` từ `common/utils/url.util.ts`, đã bỏ `/` cuối). Chữ ký lệch README 4.8 (`renderEmail(type, payload, locale='vi')`) vì cần `boardId/cardId/invitationId` để build link — xem "Thay đổi contract đề xuất" #1.

```ts
import { NotificationType } from '@prisma/client';
import { NotificationPayload, NotificationPayloadMap } from '../notification-payload.types';

export type EmailLocale = 'vi'; // D20: chưa lưu locale user; mở rộng 'en' khi có
export interface RenderedEmail { subject: string; html: string; }
export interface EmailRenderInput {
  type: NotificationType;
  payload: NotificationPayload;
  boardId: number | null;
  cardId: number | null;
  invitationId: number | null;
  createdAt: Date;
}
export interface EmailRenderContext { frontendUrl: string; appName?: string; }

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Mọi giá trị từ payload (title, excerpt, displayName, tên cột) đều đi qua đây trước khi vào HTML. */
export const escapeHtml = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);

/** Điều hướng giống FE notification-link.ts (README 4.8): card → issues/:cardId, board → issues, lời mời → /invitations/:token */
export function buildNotificationLink(input: EmailRenderInput, ctx: EmailRenderContext): string | null {
  const p = input.payload as Partial<NotificationPayloadMap['BOARD_INVITED']>;
  if (input.type === NotificationType.BOARD_INVITED && p.invitationToken) {
    return `${ctx.frontendUrl}/invitations/${encodeURIComponent(p.invitationToken)}`;
  }
  if (input.boardId !== null && input.cardId !== null) {
    return `${ctx.frontendUrl}/project/${input.boardId}/issues/${input.cardId}`;
  }
  if (input.boardId !== null) {
    return `${ctx.frontendUrl}/project/${input.boardId}/issues`;
  }
  return null;
}

export function renderEmail(input: EmailRenderInput, ctx: EmailRenderContext, locale: EmailLocale = 'vi'): RenderedEmail;
export function renderDigestEmail(inputs: EmailRenderInput[], ctx: EmailRenderContext, locale: EmailLocale = 'vi'): RenderedEmail;
```

Nội dung `vi` (bảng `Record<NotificationType, (p) => { subject: string; line: string }>` — **exhaustive** để TS bắt khi thêm type; `BOARD_INVITED` vẫn có dòng dù không bao giờ được gửi qua hệ này, D07). `actor = p.actorDisplayName ?? 'Ai đó'`; mọi biến đã `escapeHtml`:

| Type | subject | line (HTML) |
| --- | --- | --- |
| `CARD_ASSIGNED` | `[Backlog] {actor} đã gán {cardCode} cho bạn` | `<b>{actor}</b> đã gán <b>{cardCode}</b> "{cardTitle}" cho bạn` |
| `CARD_UPDATED` | `[Backlog] {cardCode} đã được cập nhật` | `<b>{actor}</b> cập nhật <b>{cardCode}</b> ({changedFields.join(', ')})` |
| `CARD_STATUS_CHANGED` | `[Backlog] {cardCode} chuyển sang {toColumn}` | `<b>{actor}</b> chuyển <b>{cardCode}</b> từ {fromColumn} sang {toColumn}` |
| `CARD_COMMENTED` | `[Backlog] Bình luận mới trên {cardCode}` | `<b>{actor}</b> bình luận trên <b>{cardCode}</b>: "{commentExcerpt}"` |
| `COMMENT_MENTIONED` | `[Backlog] {actor} nhắc đến bạn trong {cardCode}` | `<b>{actor}</b> nhắc đến bạn trong <b>{cardCode}</b>: "{commentExcerpt}"` |
| `BOARD_INVITED` | `[Backlog] Bạn được mời vào board {boardTitle}` | `<b>{actor}</b> mời bạn vào board <b>{boardTitle}</b> với vai trò {role}` |
| `INVITATION_ACCEPTED` | `[Backlog] {actor} đã tham gia {boardTitle}` | `<b>{actor}</b> đã chấp nhận lời mời vào board <b>{boardTitle}</b>` |
| `MEMBER_ROLE_CHANGED` | `[Backlog] Vai trò của bạn trong {boardTitle} đã đổi` | `<b>{actor}</b> đổi vai trò của bạn trong <b>{boardTitle}</b> từ {oldRole} sang {newRole}` |
| `CARD_DUE_SOON` | `[Backlog] {cardCode} đến hạn {dueDate}` | `<b>{cardCode}</b> "{cardTitle}" đến hạn vào {dueDate}` |
| `CARD_OVERDUE` | `[Backlog] {cardCode} đã quá hạn {daysOverdue} ngày` | `<b>{cardCode}</b> "{cardTitle}" đã quá hạn {daysOverdue} ngày (hạn {dueDate})` |

`changedFields` giữ key kỹ thuật (`title`, `dueDate`…) — không có bảng dịch ở BE; chấp nhận cho email (FE dịch bằng `FIELD_LABEL_KEYS`). Role giữ nguyên `ADMIN/PM/MEMBER/GUEST`.

Khung HTML (inline style, bảng 600px, không ảnh ngoài; `appName` mặc định `Backlog`):

```html
<!doctype html><html lang="vi"><body style="font-family:Arial,sans-serif;font-size:14px;color:#222">
<table width="600" cellpadding="0" cellspacing="0" style="margin:0 auto">
  <tr><td style="padding:16px 0;font-size:18px;font-weight:bold">{appName} · {boardTitle}</td></tr>
  <tr><td style="padding:8px 0">{line}</td></tr>
  <tr><td style="padding:16px 0"><a href="{link}" style="background:#42CE9F;color:#fff;padding:10px 16px;text-decoration:none;border-radius:4px">Mở trong Backlog</a></td></tr>
  <tr><td style="padding-top:24px;font-size:12px;color:#777">
    Bạn nhận email này vì đã bật thông báo qua email trong Cài đặt.
    <a href="{frontendUrl}/settings?tab=notifications">Quản lý thông báo</a> · Không cần đăng nhập lại để hủy đăng ký nếu bạn đang đăng nhập.
  </td></tr>
</table></body></html>
```

`link` null → bỏ dòng nút. Digest: subject `[Backlog] Bạn có {n} thông báo chưa đọc`; body là `<ul>` mỗi dòng `line` + `<a href="{link}">Xem</a>`, gộp theo `boardTitle` (heading nhỏ theo board), tối đa `EMAIL_DIGEST_MAX_ITEMS` dòng rồi `<li>… và {n − 50} thông báo khác</li>`, nút "Mở Backlog" → `{frontendUrl}/notifications`, footer như trên. `locale` khác `'vi'` không tồn tại trong type nên không cần fallback runtime.

`templates/notification-email.template.spec.ts`: 10 type render đủ subject/line không có `undefined`; `cardTitle: '<img src=x onerror=alert(1)>'` → html chứa `&lt;img` và **không** chứa `<img`; `actorDisplayName` undefined → `Ai đó`; `commentExcerpt` có `"` và `'` → escape; `BOARD_INVITED` link `/invitations/<token>` có `encodeURIComponent`; card → `/project/1/issues/5`; board-only → `/project/1/issues`; `boardId null` → không có nút; footer luôn có `/settings?tab=notifications`; digest 0 item → vẫn render (không throw; processor không gọi khi rỗng); digest 60 item → 50 `<li>` + dòng "và 10 thông báo khác"; digest gộp theo board đúng thứ tự xuất hiện; `escapeHtml(null)` → `''`, `escapeHtml(123)` → `'123'`.

Kiểm chứng: `npx jest src/modules/notifications/templates`.

### [x] Bước 7 – `BullEmailNotifier` thay no-op (1 giờ)

Tạo `src/modules/notifications/jobs/bull-email-notifier.ts`:

```ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { NotificationChannel } from '@prisma/client';
import { Queue } from 'bullmq';
import { EmailNotifier } from '../ports/email-notifier.port';
import { NotificationRecord } from '../repositories/notifications.repository';
import { NotificationPreferencesRepository } from '../repositories/notification-preferences.repository';
import {
  EMAIL_ENQUEUE_TIMEOUT_MS, EMAIL_IMMEDIATE_TYPES, NOTIFICATION_EMAIL_QUEUE, NOTIFICATION_JOBS,
  emailSendJobId, isEnabled,
} from '../notification.constants';

export interface EmailSendJobData { notificationId: number; }

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`enqueue timeout after ${ms}ms`)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });

@Injectable()
export class BullEmailNotifier implements EmailNotifier {
  private readonly logger = new Logger(BullEmailNotifier.name);
  private readonly emailEnabled: boolean;
  private readonly providerConfigured: boolean;

  constructor(
    @InjectQueue(NOTIFICATION_EMAIL_QUEUE) private readonly queue: Queue<EmailSendJobData>,
    private readonly preferencesRepository: NotificationPreferencesRepository,
    configService: ConfigService,
  ) {
    this.emailEnabled = configService.get<boolean>('notification.emailEnabled', true);
    // BrevoEmailProvider.isConfigured là private → suy từ cùng nguồn config
    this.providerConfigured = Boolean(configService.get<string>('app.brevoApiKey'));
    // Không có listener 'error' → BullMQ console.error mỗi lần Redis rớt; gom về logger
    this.queue.on('error', (error: Error) => this.logger.error(`Queue error: ${error.message}`));
  }

  /** Không bao giờ throw: dispatch() đã ghi DB, lỗi ở đây chỉ log (README mục 3). */
  async notify(notification: NotificationRecord): Promise<void> {
    try {
      if (!this.emailEnabled || !this.providerConfigured) {
        return;
      }
      if (!EMAIL_IMMEDIATE_TYPES.includes(notification.type)) {
        return; // type khác đi digest (job repeatable), không enqueue gì
      }
      const rows = await this.preferencesRepository.findByUser(notification.recipientUserId);
      if (!isEnabled(rows, notification.type, NotificationChannel.EMAIL)) {
        return;
      }
      await withTimeout(
        this.queue.add(
          NOTIFICATION_JOBS.EMAIL_SEND,
          { notificationId: notification.id },
          { jobId: emailSendJobId(notification.id) },
        ),
        EMAIL_ENQUEUE_TIMEOUT_MS,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(`Cannot enqueue email for notification ${notification.id}: ${detail}`);
    }
  }
}
```

Lý do có `withTimeout`: ioredis mặc định `enableOfflineQueue: true` và `maxRetriesPerRequest: 20` cho connection không blocking → `queue.add` khi Redis down có thể treo hàng chục giây; timeout 2s giữ `dispatch()` (đang chạy trong listener async) không giữ tài nguyên lâu. `jobId` cố định → gọi `notify` 2 lần cùng notification (listener chạy lại) chỉ tạo 1 job (BullMQ bỏ qua id trùng còn trong queue/completed theo `removeOnComplete: 100`).

`jobs/bull-email-notifier.spec.ts` (`mock<Queue>()`, `mock<NotificationPreferencesRepository>()`, `ConfigService` mock `get`): COMMENT_MENTIONED + default → `queue.add('send', { notificationId }, { jobId: 'send:<id>' })`; CARD_ASSIGNED → không add (digest); user có row `(COMMENT_MENTIONED, EMAIL, false)` → không add; `emailEnabled=false` → không add, không query preference; `brevoApiKey` rỗng → không add; `queue.add` reject → resolve void, `logger.error` gọi 1 lần; `queue.add` không bao giờ resolve (`new Promise(() => {})`) + `jest.useFakeTimers()` → sau 2000ms resolve, không throw; constructor đăng ký `queue.on('error', fn)`.

Kiểm chứng: `npx jest src/modules/notifications/jobs/bull-email-notifier.spec.ts`.

### [x] Bước 8 – `NotificationEmailProcessor`: job `send`, job `digest`, scheduler, worker lifecycle (3 giờ)

Tạo `src/modules/notifications/jobs/notification-email.processor.ts`:

```ts
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { NotificationChannel } from '@prisma/client';
import { Job, Queue, UnrecoverableError } from 'bullmq';
import { getFrontendUrl } from '@common/utils/url.util';
import { EMAIL_PROVIDER, EmailProvider } from '@/providers/brevo.provider';
import { NotificationEmailRecord, NotificationsRepository } from '../repositories/notifications.repository';
import { NotificationPreferencesRepository } from '../repositories/notification-preferences.repository';
import { EmailRenderInput, renderDigestEmail, renderEmail } from '../templates/notification-email.template';
import {
  EMAIL_DIGEST_SCHEDULER_ID, EMAIL_DIGEST_TYPES, EMAIL_DIGEST_WINDOW_HOURS, EMAIL_UNSUPPORTED_TYPES,
  NOTIFICATION_EMAIL_QUEUE, NOTIFICATION_JOBS, isEnabled,
} from '../notification.constants';
import { EmailSendJobData } from './bull-email-notifier';

type SkipReason = 'EMAIL_DISABLED' | 'PROVIDER_NOT_CONFIGURED' | 'NOT_FOUND' | 'ALREADY_SENT'
  | 'RECIPIENT_INACTIVE' | 'UNSUPPORTED_TYPE' | 'PREFERENCE_OFF';
type SendResult = { sent: 1 } | { skipped: SkipReason };
type DigestResult = { users: number; sent: number; failed: number };

@Injectable()
@Processor(NOTIFICATION_EMAIL_QUEUE, { autorun: false, concurrency: 5 })
export class NotificationEmailProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationEmailProcessor.name);

  constructor(
    @InjectQueue(NOTIFICATION_EMAIL_QUEUE) private readonly queue: Queue,
    private readonly notificationsRepository: NotificationsRepository,
    private readonly preferencesRepository: NotificationPreferencesRepository,
    @Inject(EMAIL_PROVIDER) private readonly emailProvider: EmailProvider,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  /**
   * Worker được @nestjs/bullmq tạo trong BullRegistrar.onModuleInit (đã xác minh dist/bull.registrar.js),
   * nên chỉ chắc chắn có `this.worker` ở onApplicationBootstrap. autorun:false + run() ở đây là cách
   * tách worker process bằng env (D25) mà không tạo entrypoint mới.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.configService.get<boolean>('notification.workerEnabled', true)) {
      this.logger.log('Notification worker disabled (NOTIFICATION_WORKER_ENABLED=false); this process only enqueues.');
      return;
    }
    // run() resolve khi worker đóng → không await
    void this.worker.run().catch((error: Error) => this.logger.error(`Worker stopped: ${error.message}`));
    await this.upsertDigestScheduler();
    this.logger.log(`Notification email worker started (queue ${NOTIFICATION_EMAIL_QUEUE})`);
  }

  async process(job: Job): Promise<SendResult | DigestResult> {
    switch (job.name) {
      case NOTIFICATION_JOBS.EMAIL_SEND:
        return this.handleSend(job as Job<EmailSendJobData>);
      case NOTIFICATION_JOBS.EMAIL_DIGEST:
        return this.handleDigest();
      default:
        throw new UnrecoverableError(`Unknown job name ${job.name}`); // không retry
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(`Job ${job?.name ?? '?'}#${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}`);
  }

  @OnWorkerEvent('error')
  onError(error: Error): void {
    this.logger.error(`Worker error: ${error.message}`); // Redis rớt: BullMQ tự reconnect, không crash
  }
```

`handleSend` (check → gửi → mark; mọi nhánh skip **return** để job `completed`, không retry):

```ts
  private async handleSend(job: Job<EmailSendJobData>): Promise<SendResult> {
    const disabled = this.deliverySkipReason();
    if (disabled) {
      this.logger.warn(`Skip send job ${job.id}: ${disabled}`);
      return { skipped: disabled };
    }
    const record = await this.notificationsRepository.findByIdForEmail(job.data.notificationId);
    if (!record) return { skipped: 'NOT_FOUND' };                     // đã soft-delete / không tồn tại
    if (record.emailSentAt) return { skipped: 'ALREADY_SENT' };        // retry sau khi đã gửi
    if (!record.recipient.isActive || record.recipient.deletedAt) return { skipped: 'RECIPIENT_INACTIVE' };
    if (EMAIL_UNSUPPORTED_TYPES.includes(record.type)) return { skipped: 'UNSUPPORTED_TYPE' };
    const rows = await this.preferencesRepository.findByUser(record.recipientUserId);
    if (!isEnabled(rows, record.type, NotificationChannel.EMAIL)) return { skipped: 'PREFERENCE_OFF' }; // user tắt sau khi enqueue

    const email = renderEmail(this.toRenderInput(record), this.renderContext());
    await this.emailProvider.sendEmail(record.recipient.email, email.subject, email.html); // ném BusinessException 503 → BullMQ retry
    await this.markSentSafely([record.id]);
    return { sent: 1 };
  }

  /** Gửi xong mà DB lỗi thì KHÔNG throw (throw → retry → gửi đôi); chỉ log để soát tay. */
  private async markSentSafely(ids: number[]): Promise<void> {
    try {
      await this.notificationsRepository.markEmailSent(ids);
    } catch (error) {
      this.logger.error(`Email sent but markEmailSent failed for [${ids.join(',')}]: ${(error as Error).message}`);
    }
  }

  private deliverySkipReason(): SkipReason | null {
    if (!this.configService.get<boolean>('notification.emailEnabled', true)) return 'EMAIL_DISABLED';
    if (!this.configService.get<string>('app.brevoApiKey')) return 'PROVIDER_NOT_CONFIGURED';
    return null;
  }

  private renderContext() {
    return { frontendUrl: getFrontendUrl(this.configService), appName: this.configService.get<string>('app.mailSenderName', 'Backlog') };
  }

  private toRenderInput(record: NotificationEmailRecord): EmailRenderInput {
    return {
      type: record.type,
      payload: record.payload as unknown as EmailRenderInput['payload'], // Prisma.JsonValue → cast qua unknown (như toResponse của 04)
      boardId: record.boardId, cardId: record.cardId, invitationId: record.invitationId, createdAt: record.createdAt,
    };
  }
```

`handleDigest` (gom theo user, mỗi user 1 mail; user lỗi không chặn user khác; có lỗi thì throw ở cuối để BullMQ retry **chỉ phần chưa gửi**, vì phần đã gửi đã `emailSentAt`):

```ts
  private async handleDigest(): Promise<DigestResult> {
    const disabled = this.deliverySkipReason();
    if (disabled) {
      this.logger.warn(`Skip digest: ${disabled}`);
      return { users: 0, sent: 0, failed: 0 };
    }
    const since = new Date(Date.now() - EMAIL_DIGEST_WINDOW_HOURS * 60 * 60 * 1000);
    const rows = await this.notificationsRepository.findUnreadForDigest(since, EMAIL_DIGEST_TYPES);
    if (rows.length === 0) {
      return { users: 0, sent: 0, failed: 0 };
    }
    const byUser = new Map<number, NotificationEmailRecord[]>();
    for (const row of rows) {
      byUser.set(row.recipientUserId, [...(byUser.get(row.recipientUserId) ?? []), row]);
    }
    const prefs = await this.preferencesRepository.findByUsers([...byUser.keys()]);

    let sent = 0;
    let failed = 0;
    for (const [userId, items] of byUser) {
      const userPrefs = prefs.filter((p) => p.userId === userId);
      const eligible = items.filter((n) => isEnabled(userPrefs, n.type, NotificationChannel.EMAIL));
      if (eligible.length === 0) continue;                             // user không bật EMAIL type nào → bỏ, không đánh emailSentAt
      try {
        const email = renderDigestEmail(eligible.map((n) => this.toRenderInput(n)), this.renderContext());
        await this.emailProvider.sendEmail(eligible[0].recipient.email, email.subject, email.html);
        await this.markSentSafely(eligible.map((n) => n.id));
        sent += 1;
      } catch (error) {
        failed += 1;
        this.logger.error(`Digest for user ${userId} failed: ${(error as Error).message}`);
      }
    }
    if (failed > 0) {
      throw new Error(`Digest failed for ${failed}/${byUser.size} users`); // retry theo defaultJobOptions
    }
    return { users: byUser.size, sent, failed };
  }
```

Scheduler (`upsertJobScheduler` có trong `bullmq@5.81.5` — đã xác minh `dist/esm/classes/queue.d.ts` dòng 202; `tz` là field của `cron-parser` `ParserOptions` mà `RepeatOptions` kế thừa):

```ts
  private async upsertDigestScheduler(): Promise<void> {
    const pattern = this.configService.get<string>('notification.digestCron', '0 8 * * *');
    const tz = this.configService.get<string>('notification.cronTimezone', 'Asia/Ho_Chi_Minh');
    try {
      if (!this.configService.get<boolean>('notification.emailEnabled', true)) {
        await this.queue.removeJobScheduler(EMAIL_DIGEST_SCHEDULER_ID);
        return;
      }
      await this.queue.upsertJobScheduler(
        EMAIL_DIGEST_SCHEDULER_ID,
        { pattern, tz },
        { name: NOTIFICATION_JOBS.EMAIL_DIGEST, data: {} },
      );
      this.logger.log(`Digest scheduler upserted: "${pattern}" (${tz})`);
    } catch (error) {
      // cron sai / Redis chưa lên: không crash app; log để sửa env
      this.logger.error(`Cannot upsert digest scheduler "${pattern}": ${(error as Error).message}`);
    }
  }
}
```

Ghi chú hành vi đã xác minh trong tarball: Worker của BullMQ tự ép `maxRetriesPerRequest: null` cho connection blocking (`redis-connection.js` dòng 53), nên không cần set trong `forRootAsync`; `@nestjs/bullmq` gắn `onApplicationShutdown` cho Queue: đóng mọi worker của queue rồi `queue.close()` (`bull.providers.js` dòng 45–49) → với `app.enableShutdownHooks()` sẵn có trong `main.ts`, SIGTERM chờ job đang chạy xong (`worker.close()` không force) rồi mới thoát; không cần viết thêm.

`jobs/notification-email.processor.spec.ts` — khởi tạo `new NotificationEmailProcessor(queue, notificationsRepository, preferencesRepository, emailProvider, configService)` với `mock<Queue>()`, `mock<NotificationsRepository>()`, `mock<NotificationPreferencesRepository>()`, `emailProvider = mock<EmailProvider>()`, `configService = mock<ConfigService>()` có `get.mockImplementation((key, def) => ({ 'notification.emailEnabled': true, 'notification.workerEnabled': true, 'app.brevoApiKey': 'k', 'app.frontendUrl': 'http://localhost:3000', 'notification.digestCron': '0 8 * * *', 'notification.cronTimezone': 'Asia/Ho_Chi_Minh' }[key] ?? def))` và `getOrThrow` tương tự (`getFrontendUrl` dùng `getOrThrow(ConfigKey.APP_FRONTEND_URL)`). Gọi `processor.process({ name: 'send', data: { notificationId: 1 }, id: '1', attemptsMade: 0 } as unknown as Job)`. Factory `makeNotificationEmailRecord(over)` thêm vào `test/factories/notification.factory.ts` (03) với `recipient: { id, email: 'owner@example.com', displayName: 'Owner', isActive: true, deletedAt: null }`. Case bắt buộc:

- send happy: `sendEmail(email, subject chứa cardCode, html chứa '/project/1/issues/5')`, `markEmailSent([1])`, trả `{ sent: 1 }`.
- `emailSentAt` khác null → `{ skipped: 'ALREADY_SENT' }`, `sendEmail` không gọi.
- record null → `NOT_FOUND`; `recipient.isActive false` → `RECIPIENT_INACTIVE`; `deletedAt` set → `RECIPIENT_INACTIVE`; type `BOARD_INVITED` → `UNSUPPORTED_TYPE`; preference row `enabled false` → `PREFERENCE_OFF`.
- `app.brevoApiKey` undefined → `PROVIDER_NOT_CONFIGURED`, không query DB, không gửi, không throw (job completed → **không retry**).
- `notification.emailEnabled false` → `EMAIL_DISABLED`.
- `sendEmail` reject `BusinessException(EMAIL_SERVICE_UNAVAILABLE, 503)` → `process` **reject** cùng lỗi (để BullMQ retry), `markEmailSent` không gọi.
- `sendEmail` ok nhưng `markEmailSent` reject → `process` **resolve** `{ sent: 1 }`, `logger.error` gọi.
- job name lạ → reject `UnrecoverableError`.
- digest: 0 dòng → `{ users: 0, sent: 0, failed: 0 }`, không gửi, không `findByUsers`.
- digest: user A 2 dòng CARD_ASSIGNED (row EMAIL true) + user B 1 dòng (không row → default false) → gửi đúng 1 mail cho A, `markEmailSent([idA1, idA2])`, B không bị mark.
- digest: A và B đều bật; `sendEmail` cho A reject, B ok → B được mark, `process` reject `Digest failed for 1/2 users`.
- digest: `findUnreadForDigest` được gọi với `types` không chứa `COMMENT_MENTIONED` và `BOARD_INVITED`, `since ≈ now − 24h` (±5s).
- `onApplicationBootstrap` với `workerEnabled true`: `worker.run` gọi 1 lần (`Object.defineProperty(processor, 'worker', { value: { run: jest.fn().mockResolvedValue(undefined) } })`), `queue.upsertJobScheduler('digest', { pattern, tz }, { name: 'digest', data: {} })`; `workerEnabled false` → không gọi cả hai; `emailEnabled false` → `removeJobScheduler('digest')`; `upsertJobScheduler` reject → không throw, `logger.error`.

Kiểm chứng: `npx jest src/modules/notifications/jobs`. Kiểm tay (server dev, Redis dev, `.env` có `BREVO_API_KEY` thật hoặc để trống): (a) trống → comment `@U-000002` → log `Skip send job ...: PROVIDER_NOT_CONFIGURED`, `redis-cli ZCARD bull:notification-email:failed` = 0; (b) key sai cố ý (`BREVO_API_KEY=invalid`) → 3 lần log `Job send#send:<id> failed (attempt 1..3)` cách ~5s/10s/20s rồi `ZCARD ...:failed` = 1, server vẫn trả API bình thường; (c) key thật → mail tới hộp thư người được mention trong ~5s, `SELECT email_sent_at FROM notifications WHERE id=<id>` khác null; gửi lại job bằng Bull Board hoặc `redis-cli` không tạo mail thứ hai (log `ALREADY_SENT`).

### [x] Bước 9 – Preferences: DTO, service, controller, Swagger, docs/api (2 giờ)

`dto/notification-preference.dto.ts`:

```ts
import { ApiProperty } from '@nestjs/swagger';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, ValidateNested } from 'class-validator';
import { PREFERENCE_PAIR_COUNT } from '../notification.constants';

export class PreferenceItemDto {
  @ApiProperty({ enum: NotificationType, example: NotificationType.CARD_ASSIGNED })
  @IsEnum(NotificationType)
  type: NotificationType;

  @ApiProperty({ enum: NotificationChannel, example: NotificationChannel.EMAIL })
  @IsEnum(NotificationChannel)
  channel: NotificationChannel;

  @ApiProperty({ example: false })
  @IsBoolean()          // JSON boolean thật; "true" (string) → 400 vì không bật enableImplicitConversion
  enabled: boolean;
}

export class UpdatePreferencesDto {
  @ApiProperty({ type: [PreferenceItemDto], minItems: 1, maxItems: PREFERENCE_PAIR_COUNT })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PREFERENCE_PAIR_COUNT)
  @ValidateNested({ each: true })
  @Type(() => PreferenceItemDto)
  items: PreferenceItemDto[];
}

export class PreferencesResponseDto {
  @ApiProperty({ type: [PreferenceItemDto] })
  items: PreferenceItemDto[];

  @ApiProperty({ example: PREFERENCE_PAIR_COUNT })
  total: number;
}
```

`notification-preferences.service.ts`:

```ts
@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly preferencesRepository: NotificationPreferencesRepository) {}

  /** 19 item theo thứ tự enum NotificationType × [IN_APP, EMAIL], bỏ cặp EMAIL_UNSUPPORTED (D07), merge default (D06). */
  async getMerged(userId: number): Promise<PreferencesResponseDto> {
    const rows = await this.preferencesRepository.findByUser(userId);
    const items = Object.values(NotificationType).flatMap((type) =>
      Object.values(NotificationChannel)
        .filter((channel) => !isUnsupportedPair(type, channel))
        .map((channel) => ({ type, channel, enabled: isEnabled(rows, type, channel) })),
    );
    return { items, total: items.length };
  }

  async update(userId: number, dto: UpdatePreferencesDto): Promise<PreferencesResponseDto> {
    this.ensureValidItems(dto.items);
    await this.preferencesRepository.upsertMany(userId, dto.items);
    return this.getMerged(userId);
  }

  private ensureValidItems(items: PreferenceItemDto[]): void {
    const seen = new Set<string>();
    for (const item of items) {
      const key = `${item.type}:${item.channel}`;
      if (seen.has(key) || isUnsupportedPair(item.type, item.channel)) {
        throw new BusinessException(ErrorCode.NOTIFICATION_PREFERENCE_INVALID, HttpStatus.BAD_REQUEST);
      }
      seen.add(key);
    }
  }
}

// notification.constants.ts
export const isUnsupportedPair = (type: NotificationType, channel: NotificationChannel): boolean =>
  channel === NotificationChannel.EMAIL && EMAIL_UNSUPPORTED_TYPES.includes(type);
```

`notification-preferences.controller.ts` (D15; `MeController` không đụng):

```ts
@ApiNotificationPreferencesControllerDocs()
@Controller('me/notification-preferences')
export class NotificationPreferencesController {
  constructor(private readonly preferencesService: NotificationPreferencesService) {}

  @ApiGetNotificationPreferencesDocs()
  @Get()
  getPreferences(@CurrentUser() user: JwtPayload) {
    return this.preferencesService.getMerged(user.userId);
  }

  @ApiUpdateNotificationPreferencesDocs()
  @Put()
  updatePreferences(@CurrentUser() user: JwtPayload, @Body() dto: UpdatePreferencesDto) {
    return this.preferencesService.update(user.userId, dto);
  }
}
```

Trả `{ items, total }` → `ResponseInterceptor` giữ nguyên (README 4.5 dòng 6–7). Swagger trong `decorators/notifications-swagger.decorator.ts` (tái dùng `authDocs` của 04): `ApiNotificationPreferencesControllerDocs = applyDecorators(ApiTags('notifications'))`; `ApiGetNotificationPreferencesDocs = applyDecorators(ApiOperation({ summary: 'Get my notification preferences', description: 'Return every supported (type, channel) pair merged with defaults. 19 items.' }), ...authDocs, ApiListResponse(PreferenceItemDto, { description: '...' }))`; `ApiUpdateNotificationPreferencesDocs` thêm `ApiBody({ type: UpdatePreferencesDto })`, `ApiBadRequestResponse({ description: 'Invalid item, duplicated pair, or unsupported (BOARD_INVITED, EMAIL) pair.', type: ApiErrorResponseDto })`.

`docs/api/notifications.md` — thêm 2 section cuối file, đủ `### Summary / Auth / Request / Success Response / Error Responses / FE Integration`, **chỉ camelCase** (không viết `user_id`, `userId_type_channel`, tên bảng): `## GET /v1/me/notification-preferences` (Success: `{ "items": [ { "type": "CARD_ASSIGNED", "channel": "IN_APP", "enabled": true }, ... ], "total": 19 }`, ghi rõ "`(BOARD_INVITED, EMAIL)` is never returned"; Field notes bảng; Error 401/410); `## PUT /v1/me/notification-preferences` (Body `{ "items": [{ "type": "CARD_UPDATED", "channel": "EMAIL", "enabled": true }] }`; Validation: 1..19 items, enum values, boolean; partial update semantics — items không gửi giữ nguyên; Error 400 bảng 3 dòng: validation (message array), `NOTIFICATION_PREFERENCE_INVALID` duplicated pair, `NOTIFICATION_PREFERENCE_INVALID` unsupported pair; 401; 410). FE Integration: Interface `NotificationPreferenceItem`, `NotificationPreferencesResponse`, `UpdatePreferencesRequest`; API function `lib/apis/notification.ts -> NotificationService.getPreferences / updatePreferences`; Query key `['notifications', 'preferences']`; Invalidate after mutation: preferences (hoặc `setQueryData` bằng response); Screens: `/settings?tab=notifications` (README 4.8). Examples curl dùng `http://localhost:8017/api/v1/...`.

Spec: `dto/notification-preference.dto.spec.ts` (pattern `comment.dto.spec.ts`, `validateDto` với `whitelist + forbidNonWhitelisted`): hợp lệ 1 item; 19 item; 0 item → lỗi `items`; 20 item → lỗi; `type: 'FOO'` → lỗi nested; `channel: 'SMS'`; `enabled: 'true'` → lỗi; item thiếu `enabled`; item có field lạ `foo` → lỗi (whitelist nested); `items` không phải mảng; body có field lạ ngoài `items`. `notification-preferences.service.spec.ts` (`mock<NotificationPreferencesRepository>()`): `getMerged` không row → 19 item, `IN_APP` đều `true`, `EMAIL` chỉ `COMMENT_MENTIONED` `true`, không có `(BOARD_INVITED, EMAIL)`, thứ tự = enum; có row `(CARD_UPDATED, EMAIL, true)` → item đó `true`, còn lại default; `update` gọi `upsertMany(userId, items)` rồi `findByUser`; trùng cặp → `BusinessException` 400 `NOTIFICATION_PREFERENCE_INVALID`, `upsertMany` không gọi; `(BOARD_INVITED, EMAIL)` → 400; `(BOARD_INVITED, IN_APP)` → hợp lệ.

Kiểm chứng: `npx jest src/modules/notifications`; `python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py docs/api` → `API docs OK`; `curl -s http://localhost:8017/docs-json | python3 -c "import sys,json; d=json.load(sys.stdin); print([p for p in d['paths'] if 'notification-preferences' in p])"` in 1 path với 2 method.

### [x] Bước 10 – Listener: `COMMENT_MENTIONED` ưu tiên trước `CARD_COMMENTED` (1.5 giờ)

`notifications.listener.ts`, hàm `onCommentCreated(event: CommentCreatedEvent)` của 03 hiện có dạng (đối chiếu Bước 1):

```ts
    const [card, commenters, actor] = await Promise.all([
      this.contextRepository.findCardContext(event.cardId),
      this.contextRepository.findCommenterUserIds(event.cardId),
      this.contextRepository.findActorSnapshot(event.actorUserId),
    ]);
    // ... board = findBoardContext(card.boardId) hoặc lấy từ card
    const recipients = await this.recipientsResolver.resolveBoardRecipients(
      event.boardId, event.actorUserId,
      [card.assigneeUserId, card.createdByUserId ?? card.registeredByUserId, ...commenters],
    );
    await this.notificationsService.dispatch({ type: NotificationType.CARD_COMMENTED, ... payload: { ...base, commentExcerpt: event.excerpt } });
```

Chèn **trước** dòng `const recipients = ...` và đổi lọc:

```ts
    const mentionedUserIds = await this.resolveMentionedRecipients(event);
    if (mentionedUserIds.length > 0) {
      await this.notificationsService.dispatch({
        type: NotificationType.COMMENT_MENTIONED,
        actorUserId: event.actorUserId,
        boardId: event.boardId,
        cardId: event.cardId,
        commentId: event.commentId,
        candidateUserIds: mentionedUserIds,
        payload: { ...cardPayload, commentExcerpt: event.excerpt },   // cùng payload CARD_COMMENTED (README 4.4)
      });
    }

    const recipients = (
      await this.recipientsResolver.resolveBoardRecipients(event.boardId, event.actorUserId, [
        card.assigneeUserId, card.createdByUserId ?? card.registeredByUserId, ...commenters,
      ])
    ).filter((userId) => !mentionedUserIds.includes(userId));            // README 4.3: trừ người đã nhận COMMENT_MENTIONED
```

Hàm mới trong listener:

```ts
  /**
   * mentionedUserCodes là danh sách THÔ từ emitter (02): có thể sai, trùng hoa/thường, non-member, tự mention.
   * Chuẩn hóa → lookup user active → rule 1–4 (loại actor, member active của board).
   */
  private async resolveMentionedRecipients(event: CommentCreatedEvent): Promise<number[]> {
    if (event.mentionedUserCodes.length === 0) {
      return [];
    }
    try {
      const codes = [...new Set(event.mentionedUserCodes.map(normalizeUserCode))].slice(0, MENTION_MAX_PER_COMMENT);
      const users = await this.contextRepository.findActiveUsersByUserCodes(codes);
      if (users.length === 0) {
        return [];
      }
      return this.recipientsResolver.resolveBoardRecipients(
        event.boardId, event.actorUserId, users.map((user) => user.id),
      );
    } catch (error) {
      // lỗi nhánh mention không được làm mất CARD_COMMENTED
      this.logger.error(`resolveMentionedRecipients failed for comment ${event.commentId}: ${(error as Error).message}`);
      return [];
    }
  }
```

Nếu 03 chưa có `findActiveUsersByUserCodes` trong `NotificationContextRepository`:

```ts
  findActiveUsersByUserCodes(codes: string[]): Promise<Array<{ id: number; userCode: string | null }>> {
    if (codes.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.user.findMany({
      where: { userCode: { in: codes }, isActive: true, deletedAt: null },
      select: { id: true, userCode: true },
    });
  }
```

Chốt: (a) so khớp sau `toUpperCase()` vì `buildUserCode` luôn sinh `U-` hoa; Prisma `in` là case-sensitive nên chuẩn hóa ở BE, không dùng `mode: 'insensitive'`; (b) mention trong comment **update** không tạo thông báo (02 không emit); (c) người được mention không phải member → bị `resolveBoardRecipients` loại → **không** lộ card cho người ngoài board; (d) actor tự mention → rule 1 loại; (e) mention 30 code → chỉ 20 code đầu (theo thứ tự xuất hiện) được xét.

`notifications.listener.spec.ts` bổ sung (`mock<NotificationContextRepository>()`, `mock<RecipientsResolver>()`, `mock<NotificationsService>()`): 2 code hợp lệ + 1 sai → `findActiveUsersByUserCodes(['U-000002','U-000003','U-999999'])` (đã upper + dedupe), resolver trả `[2, 3]` → `dispatch` gọi 2 lần theo thứ tự `COMMENT_MENTIONED` (candidates `[2,3]`) rồi `CARD_COMMENTED` với candidates **không** chứa 2, 3; `mentionedUserCodes: []` → không gọi `findActiveUsersByUserCodes`, chỉ 1 `dispatch`; mention toàn non-member (resolver trả `[]`) → chỉ `CARD_COMMENTED`; `u-000002` → lookup `U-000002`; resolver reject trong nhánh mention → vẫn `dispatch CARD_COMMENTED`; assignee vừa là người được mention → chỉ nhận `COMMENT_MENTIONED`; 25 code → `findActiveUsersByUserCodes` nhận đúng 20.

Kiểm chứng: `npx jest src/modules/notifications/notifications.listener.spec.ts`. Tay: user Member (`U-000002`, seed 01) comment `@U-000001 xem giúp` trên card admin tạo → admin nhận 1 dòng `COMMENT_MENTIONED` (không có `CARD_COMMENTED`), badge +1; comment `@U-999999` → không có dòng; comment `@a@b.com` → không phải mention.

### [x] Bước 11 – Listener: `MEMBER_ROLE_CHANGED` (0.75 giờ)

Thêm handler mới vào `notifications.listener.ts` (cùng pattern các handler 03: `@OnEvent(..., { async: true })` + try/catch + `logger.error`):

```ts
  @OnEvent(NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED, { async: true })
  async onMemberRoleChanged(event: MemberRoleChangedEvent): Promise<void> {
    try {
      const [board, actor] = await Promise.all([
        this.contextRepository.findBoardContext(event.boardId),
        this.contextRepository.findActorSnapshot(event.actorUserId),
      ]);
      if (!board) {
        this.logger.debug(`member.role-changed: board ${event.boardId} not found, skip`);
        return;
      }
      // rule 1 loại actor (tự đổi role mình → rỗng), rule 3 member active (target đã rời board → rỗng)
      const recipients = await this.recipientsResolver.resolveBoardRecipients(
        event.boardId, event.actorUserId, [event.targetUserId],
      );
      if (recipients.length === 0) {
        return;
      }
      await this.notificationsService.dispatch({
        type: NotificationType.MEMBER_ROLE_CHANGED,
        actorUserId: event.actorUserId,
        boardId: event.boardId,
        candidateUserIds: recipients,
        payload: {
          boardTitle: board.title,
          boardCode: board.boardCode,
          actorDisplayName: actor?.displayName,
          oldRole: event.oldRole,
          newRole: event.newRole,
        },
      });
    } catch (error) {
      this.logger.error(`onMemberRoleChanged failed: ${(error as Error).message}`);
    }
  }
```

"Cùng role → không" đã được `BoardsService.updateMemberRole` early-return (dòng 301–303, phần 02 xác nhận) nên không tới listener; không kiểm lại `oldRole === newRole` ở đây (giữ một nguồn sự thật), nhưng spec vẫn có case emitter gửi `oldRole === newRole` → vẫn dispatch (hành vi chấp nhận, ghi Rủi ro).

Spec: target ≠ actor, member active → `dispatch(MEMBER_ROLE_CHANGED, candidates [target], payload có oldRole/newRole/boardTitle/actorDisplayName)`; resolver trả `[]` (tự đổi / đã rời board / user inactive) → không `dispatch`; `findBoardContext` null → không `dispatch`; `dispatch` reject → không throw.

Kiểm chứng: `npx jest src/modules/notifications`. Tay: admin `PATCH /api/v1/boards/1/members/2 {"role":"PM"}` → Member nhận `MEMBER_ROLE_CHANGED` (`oldRole MEMBER`, `newRole PM`); gửi lại cùng `PM` → không có dòng mới; admin đổi role chính mình → không có dòng.

### [x] Bước 12 – e2e: Redis container + `notification-preferences.e2e-spec.ts` (1.5 giờ)

`test/e2e/global-setup.ts` hiện tại:

```ts
export default async function globalSetup(): Promise<void> {
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  process.env.DATABASE_URL = container.getConnectionUri();
```

Chèn sau dòng `process.env.DATABASE_URL = ...` (D26: Redis thật, không mock BullMQ):

```ts
import { GenericContainer } from 'testcontainers';
// ...
  const redis = await new GenericContainer('redis:7-alpine').withExposedPorts(6379).start();
  process.env.REDIS_HOST = redis.getHost();
  process.env.REDIS_PORT = String(redis.getMappedPort(6379));
  // e2e không chạy worker/gửi mail: processor được test đơn vị; tránh job scheduler ghi vào Redis test
  process.env.NOTIFICATION_WORKER_ENABLED = 'false';
  process.env.NOTIFICATION_EMAIL_ENABLED = 'false';
  (globalThis as Record<string, unknown>).__REDIS_CONTAINER__ = redis;
```

`global-teardown.ts`: stop thêm `__REDIS_CONTAINER__` (kiểu `StartedTestContainer`). `process.env` set trong `globalSetup` được worker Jest kế thừa (suite hiện có đã dựa vào `DATABASE_URL` theo cách này); `ConfigModule` đọc `.env` nhưng dotenv không ghi đè biến đã có → giá trị container thắng. Giữ override `RedisService` mock trong `create-app.ts` (node-redis, không liên quan BullMQ).

`test/e2e/notification-preferences.e2e-spec.ts` — copy khung `beforeAll`/`loginAgent`/`afterAll` từ `notifications.e2e-spec.ts` (04 Bước 10b), 1 user đủ, `beforeEach` → `prisma.notificationPreference.deleteMany()`. Case (đều `[e2e]` trong "Case cần cover"):

- GET không cookie → 401 `INVALID_TOKEN`.
- GET lần đầu → 200, `body.items.length === 19`, `body.total === 19`, không có `body.item`; mọi `IN_APP` `true`; `EMAIL` chỉ `COMMENT_MENTIONED` `true`; không có phần tử `{ type: 'BOARD_INVITED', channel: 'EMAIL' }`.
- PUT `[{ CARD_UPDATED, EMAIL, true }]` → 200 shape như GET, item đó `true`, DB có đúng 1 dòng; GET lại → giữ; PUT lại `false` → item `false`, DB vẫn 1 dòng (upsert, không tạo dòng thứ 2 — `count === 1`).
- PUT 19 item hợp lệ → 200, DB 19 dòng; PUT 20 item → 400 `message` chứa chuỗi về `items`.
- PUT `items: []` → 400; body `{}` → 400; body `{ items: [{ type: 'FOO', channel: 'EMAIL', enabled: true }] }` → 400; `enabled: 'true'` → 400; item có `foo: 1` → 400; body có `extra: 1` → 400.
- PUT trùng cặp → 400 `errorCode: NOTIFICATION_PREFERENCE_INVALID`, DB không đổi; PUT `(BOARD_INVITED, EMAIL)` → 400 cùng code; `(BOARD_INVITED, IN_APP, false)` → 200.
- Cookie user B PUT → chỉ ảnh hưởng B: GET của A không đổi (IDOR: `userId` lấy từ token).
- App khởi động với `BullModule` nối Redis container: `GET /api/v1/health` → `services.redis` là `'up'` (mock RedisService) — chỉ để chắc app init không treo; `app.close()` không để lại open handle (chạy `npm run test:e2e -- --detectOpenHandles` một lần).

Kiểm chứng: `npm run test:e2e -- test/e2e/notification-preferences.e2e-spec.ts`; rồi `npm run test:e2e` toàn bộ (suite 04 vẫn xanh với Redis thật).

### [x] Bước 13 – (Tùy chọn) Bull Board dev sau `BULL_BOARD_ENABLED=true` (0.5 giờ)

Có thể bỏ qua; phần 10 sở hữu hardening/auth cho Bull Board. Nếu làm để soi queue khi kiểm tay Bước 8:

```bash
npm i -D @bull-board/api@^9.10.1 @bull-board/nestjs@^9.10.1 @bull-board/express@^9.10.1
```

Trong `AppModule` không thể `imports` theo điều kiện runtime của `ConfigService`, nên dùng `process.env.BULL_BOARD_ENABLED === 'true'` **chỉ ở đây** (ngoại lệ có chú thích, vì `@Module` decorator chạy trước DI): `...(process.env.BULL_BOARD_ENABLED === 'true' && process.env.NODE_ENV !== 'production' ? [BullBoardModule.forRoot({ route: '/admin/queues', adapter: ExpressAdapter })] : [])` và trong `NotificationsModule` tương tự `BullBoardModule.forFeature({ name: NOTIFICATION_EMAIL_QUEUE, adapter: BullMQAdapter })`. Route `/admin/queues` nằm **ngoài** `JwtAuthGuard`? Không — `APP_GUARD` áp cho controller Nest, còn Bull Board gắn middleware Express riêng nên **không có auth** → chỉ bật ở dev (`NODE_ENV !== production` bắt buộc trong điều kiện). Kiểm chứng: `curl -s -o /dev/null -w '%{http_code}' http://localhost:8017/admin/queues` → 200 khi bật, 404 khi tắt. Rủi ro tương thích `@bull-board/express` với Express 5 chưa xác minh (fact sheet) — nếu lỗi boot thì bỏ bước này, dùng `redis-cli` như Bước 8.

### [x] Bước 14 – Kiểm tra tổng, chạy 2 process, cập nhật trạng thái (0.75 giờ)

```bash
npm run lint
npm run build
npm test                        # xanh; coverage theo cổng D46; *.processor.ts, *.listener.ts vẫn tính coverage
npm run test:cov -- src/modules/notifications   # xem riêng jobs/, templates/ ≥ 80
npm run test:e2e
npx prisma validate
python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py docs/api
git status --short              # KHÔNG gộp Dockerfile/README.md/docker-compose*.yml đang sửa sẵn (README mục 5) — trừ dòng docker-compose.yml/README.md phần này thêm: tách hunk bằng git add -p
```

Kiểm tay 2 process (D25; mặc định **cùng process**: `NOTIFICATION_WORKER_ENABLED=true` cho dev và compose):

```bash
# Terminal 1 — API không chạy worker
NOTIFICATION_WORKER_ENABLED=false PORT=8017 npm run start:dev
# Terminal 2 — worker (vẫn phục vụ HTTP ở port khác vì cùng AppModule; chấp nhận)
NOTIFICATION_WORKER_ENABLED=true PORT=8018 npm run start:dev
```

Comment `@U-000001` qua API :8017 → log :8017 `disabled (NOTIFICATION_WORKER_ENABLED=false)`, không có `Job ... completed`; log :8018 có `send#send:<id>` completed và scheduler `Digest scheduler upserted`. Tắt Terminal 2 bằng Ctrl+C khi đang có job → log đóng worker gọn, không stack trace. Digest tay: tạm `NOTIFICATION_DIGEST_CRON="*/1 * * * *"`, bật `PUT preferences [{ CARD_UPDATED, EMAIL, true }]` cho admin, Member sửa title card admin tạo → sau ≤ 1 phút admin nhận 1 mail digest có 1 dòng, `email_sent_at` set; phút tiếp theo không có mail (không còn dòng chưa gửi); đọc dòng trước phút chạy → không có mail. Trả cron về `0 8 * * *`.

Xong: đổi mọi `### [ ]` → `### [x]`, tick "Case cần cover", cập nhật `## Progress Summary`, đổi `Trạng thái` phần 08 trong README mục 2 thành `Done`. Commit trong `BE/`: `feat: notification email queue (BullMQ) and digest`, `feat: notification preferences API`, `feat: COMMENT_MENTIONED and MEMBER_ROLE_CHANGED notifications`, `test: notification preferences e2e with redis container`, `chore: remove shared/queue stub`.

## Case cần cover

### Queue, kết nối Redis, cấu hình

- [x] [unit] `BREVO_API_KEY` trống (`isConfigured=false`) → `BullEmailNotifier` không enqueue; nếu job đã có trong queue (đổi env giữa chừng) → processor `skipped: PROVIDER_NOT_CONFIGURED`, job **completed**, không retry, `ZCARD failed` không tăng.
- [x] [unit] Brevo trả lỗi tạm (provider ném `EMAIL_SERVICE_UNAVAILABLE` 503) → job fail, BullMQ retry theo `attempts: 3`, backoff exponential 5s/10s/20s → hết retry vào `failed`; worker tiếp tục xử lý job khác, process không crash; `@OnWorkerEvent('failed')` log 3 lần.
- [x] [unit] Job retry sau khi mail đã gửi (lần 1 gửi ok nhưng `markEmailSent` lỗi, hoặc job bị requeue) → `emailSentAt` khác null → `skipped: ALREADY_SENT`, không gửi đôi; riêng nhánh "gửi ok, mark lỗi" → job completed + `logger.error`, chấp nhận dòng đó có thể vào digest ngày sau (ghi Rủi ro).
- [x] [unit] Redis down khi `dispatch()` → `queue.add` reject hoặc treo → `notify` resolve sau ≤ 2s, `logger.error`, **không** ném; notification đã ghi DB và socket đã publish trước đó (thứ tự README 4.7).
- [x] [tay] Redis down lúc boot → app vẫn lên (BullMQ connect lazy, retry nền), `GET /health` báo `redis: down`, `upsertDigestScheduler` log error không throw; Redis lên lại → worker tự reconnect và xử lý job tồn (kiểm bằng `docker stop be_02_redis_dev` 30s rồi start).
- [x] [tay] Job scheduler `digest` sau restart nhiều lần vẫn **1** scheduler (`redis-cli ZCARD bull:notification-email:repeat` = 1, `upsertJobScheduler` idempotent theo id); đổi `NOTIFICATION_DIGEST_CRON` rồi restart → pattern mới thay pattern cũ.
- [x] [tay] `NOTIFICATION_DIGEST_CRON=abc` → boot không crash, log `Cannot upsert digest scheduler "abc"`; API hoạt động bình thường.
- [x] [tay] `NOTIFICATION_EMAIL_ENABLED=false` → không enqueue, scheduler bị `removeJobScheduler`, job tồn trong queue → `skipped: EMAIL_DISABLED`.
- [x] [unit] `NOTIFICATION_WORKER_ENABLED=maybe` → Joi fail lúc boot với message rõ; `''`/thiếu → default `true`.
- [x] [tay] `NOTIFICATION_WORKER_ENABLED=false` → process không gọi `worker.run()`, không có job nào chuyển `active` từ process này (`redis-cli LLEN bull:notification-email:wait` tăng cho tới khi process worker chạy).
- [x] [tay] Worker và API cùng process (mặc định) → job xử lý trong ≤ 1s sau khi comment; `Ctrl+C` giữa lúc gửi → `worker.close()` chờ job xong rồi thoát (SIGTERM graceful qua `enableShutdownHooks`).
- [x] [tay] 2 process cùng `NOTIFICATION_WORKER_ENABLED=true` → mỗi job chỉ được 1 worker xử lý (BullMQ lock); không có mail đôi.
- [x] [unit] `jobId` `send:<id>` trùng (notify gọi 2 lần) → chỉ 1 job (`queue.add` lần 2 trả job cũ, không tạo mới).
- [x] [unit] Job name lạ trong queue → `UnrecoverableError`, vào `failed` ngay, không retry.
- [x] [unit] `queue.on('error')` được đăng ký → lỗi kết nối đi qua `Logger`, không `console.error` thô, không unhandled.
- [x] [tay] `git rm -r src/shared/queue` → `npm run build`, `npm test` xanh, không import nào còn trỏ tới.

### Job `send` (email tức thì)

- [x] [unit] `COMMENT_MENTIONED` + default (`EMAIL: true`) → enqueue → gửi 1 mail, subject chứa `cardCode`, `emailSentAt` set.
- [x] [unit] User đã `PUT (COMMENT_MENTIONED, EMAIL, false)` → không enqueue; nếu job đã có → `PREFERENCE_OFF`.
- [x] [unit] User tắt EMAIL **sau** khi enqueue nhưng **trước** khi xử lý → processor re-check → `PREFERENCE_OFF`, không gửi.
- [x] [unit] Notification bị xóa mềm (`DELETE /me/notifications/:id`) trước khi job chạy → `findByIdForEmail` null → `NOT_FOUND`, không gửi.
- [x] [unit] Người nhận `isActive=false` hoặc `deletedAt` set → `RECIPIENT_INACTIVE`.
- [x] [unit] Type `BOARD_INVITED` lọt vào job (không thể qua notifier, chỉ khi ai đó add tay) → `UNSUPPORTED_TYPE` (D07).
- [x] [unit] Type digest (`CARD_ASSIGNED`…) → `notify` **không** enqueue `send`; digest lo.
- [x] [unit] `sendEmail` ok + `markEmailSent` ok → `{ sent: 1 }`; `markEmailSent` trả `0` (race: process khác vừa mark) → vẫn completed, log warn.
- [x] [unit] Email đích lấy từ `recipient.email` của record, không từ payload.

### Job `digest`

- [x] [unit] Không có dòng đủ điều kiện → return sớm, không gửi, không query preference.
- [x] [unit] User có dòng chưa đọc nhưng không bật EMAIL type nào → bỏ qua, **không** set `emailSentAt` (để nếu bật sau, dòng còn trong cửa sổ 24h vẫn được gom).
- [x] [unit] User bật EMAIL cho `CARD_UPDATED`, có 2 `CARD_UPDATED` + 1 `CARD_COMMENTED` (tắt) → 1 mail gồm đúng 2 dòng; chỉ 2 id được mark.
- [x] [unit] User bị deactivate (`isActive=false`) → query đã lọc bằng `recipient: { isActive: true, deletedAt: null }` → không gửi.
- [x] [unit] Dòng đã đọc (`readAt` set) trước giờ digest → không gom (đúng nghĩa "chưa đọc").
- [x] [unit] Dòng đã có `emailSentAt` (gửi tức thì hoặc digest hôm trước) → không gom → digest và email tức thì cho cùng notification **không** gửi 2 lần; thêm nữa type `COMMENT_MENTIONED` không nằm trong `EMAIL_DIGEST_TYPES`.
- [x] [unit] Dòng tạo > 24h trước → không gom (cửa sổ `EMAIL_DIGEST_WINDOW_HOURS`); ghi Rủi ro về dòng lọt cửa sổ khi digest fail 1 ngày.
- [x] [unit] 2 user, gửi user A lỗi → user B vẫn gửi và mark; job throw → retry → lần 2 chỉ còn A (B đã mark).
- [x] [unit] User có 60 dòng → mail 50 dòng + "và 10 thông báo khác", nhưng **cả 60** id được mark (đã "báo" qua dòng tổng).
- [x] [tay] Digest chạy đúng 08:00 `Asia/Ho_Chi_Minh` (kiểm bằng `redis-cli ZRANGE bull:notification-email:delayed 0 -1 WITHSCORES` → timestamp = 01:00 UTC hôm sau).
- [x] [tay] Restart worker giữa hai lần digest → không chạy bù lần đã qua (BullMQ scheduler chỉ tính lần kế tiếp) — chấp nhận, ghi Rủi ro.

### Preferences API

- [x] [e2e] GET không cookie → 401; cookie hết hạn → 410.
- [x] [e2e] GET lần đầu → đúng 19 item, thứ tự enum, `IN_APP` đều `true`, `EMAIL` chỉ `COMMENT_MENTIONED` `true`, không có `(BOARD_INVITED, EMAIL)`; body top-level `{ items, total }` (không `item`).
- [x] [e2e] PUT 1 item → merge đúng, DB 1 dòng; PUT lại cùng cặp giá trị khác → DB vẫn 1 dòng (unique upsert), giá trị mới.
- [x] [e2e] PUT 19 item → 200; 20 item → 400; `items: []` → 400 (README 4.5 "1..19"), DB không đổi.
- [x] [e2e] `type`/`channel` không thuộc enum → 400 (message mảng class-validator); `enabled` là string/number/thiếu → 400; item có field lạ → 400; body có field lạ → 400; `items` không phải mảng → 400.
- [x] [e2e] Trùng cặp trong cùng body → 400 `NOTIFICATION_PREFERENCE_INVALID`, DB không đổi (validate trước khi upsert).
- [x] [e2e] `(BOARD_INVITED, EMAIL)` → 400 `NOTIFICATION_PREFERENCE_INVALID`; `(BOARD_INVITED, IN_APP)` → 200.
- [x] [e2e] User B PUT không đổi kết quả GET của user A (userId từ token).
- [x] [e2e] Đặt `(CARD_ASSIGNED, IN_APP, false)` rồi gán card cho user → **không** có dòng notification (03 lọc IN_APP), nên cũng không có email (D09).
- [x] [unit] Preference EMAIL mặc định: chỉ `COMMENT_MENTIONED` bật; 8 type còn lại tắt; `BOARD_INVITED` không có cặp EMAIL — chốt theo README `DEFAULT_PREFERENCES`, test bằng `getMerged` không row.
- [x] [tay] Swagger `/docs` tag `notifications` có `GET/PUT /api/v1/me/notification-preferences`, schema `PreferenceItemDto` enum đầy đủ; `check_api_docs.py` OK, không `_id`.
- [x] [tay] 2 tab: tab A PUT, tab B GET (refetch) thấy giá trị mới — REST là nguồn sự thật, không cần socket.
- [x] [unit] Đồng thời 2 PUT cùng user cùng cặp → cả hai 200, dòng cuối thắng, không lỗi P2002 (upsert).

### Mention (`COMMENT_MENTIONED`)

- [x] [unit] Mention member active → 1 dòng `COMMENT_MENTIONED`, payload có `commentExcerpt`, `commentId`; người đó **không** nhận thêm `CARD_COMMENTED`.
- [x] [unit] Mention non-member / member đã rời board (`deletedAt`) / user inactive / userCode không tồn tại → lọc hết; nếu còn 0 → chỉ `CARD_COMMENTED` cho card recipients.
- [x] [unit] Tự mention (`actorUserId`) → rule 1 loại; trùng code nhiều lần → 1 dòng; `u-000002` (thường) → khớp `U-000002`.
- [x] [unit] Mention 25 code → chỉ 20 code đầu được lookup (`MENTION_MAX_PER_COMMENT`).
- [x] [unit] Assignee của card được mention → chỉ `COMMENT_MENTIONED` (ưu tiên), không `CARD_COMMENTED`; người tạo card không được mention → `CARD_COMMENTED` như cũ.
- [x] [unit] Lỗi ở nhánh mention (DB lookup ném) → vẫn dispatch `CARD_COMMENTED`, log error.
- [x] [unit] `mentionedUserCodes` chứa email-like không thể xảy ra (regex 02) nhưng nếu có chuỗi lạ → lookup không khớp → bỏ.
- [x] [tay] Sửa comment thêm `@U-000001` → **không** có thông báo (02 không emit khi update) — chốt, ghi Rủi ro và openQuestion.
- [x] [tay] Comment chỉ có attachment (`excerpt ''`) và không mention → hành vi 03 giữ nguyên.
- [x] [unit] Mention người **không** phải member → `excerpt` (có thể nhạy cảm) không bao giờ được ghi cho họ (bảo mật, README 02 case).
- [x] [unit] Email `COMMENT_MENTIONED` chứa `commentExcerpt` có `<script>` → HTML escape (`&lt;script&gt;`), link đúng `/project/{boardId}/issues/{cardId}`.

### Role (`MEMBER_ROLE_CHANGED`)

- [x] [unit] Đổi role member khác → 1 dòng cho `targetUserId`, payload `oldRole/newRole/boardTitle/boardCode/actorDisplayName`, `boardId` set, `cardId` null.
- [x] [tay] Cùng role → `BoardsService` early-return, không event, không dòng.
- [x] [unit] Actor tự đổi role → resolver loại → không dòng.
- [x] [unit] Target đã rời board giữa lúc emit và listener (race) → `findActiveMembers` không thấy → không dòng.
- [x] [unit] Board không tồn tại (race xóa board) → không dòng, log debug.
- [x] [unit] Emitter gửi `oldRole === newRole` (không xảy ra với code hiện tại) → vẫn dispatch; chấp nhận.
- [x] [tay] `MEMBER_ROLE_CHANGED` mặc định `EMAIL false` → không email; user bật EMAIL → đi digest (không tức thì).

### Template, bảo mật, i18n

- [x] [unit] Mọi field payload (`cardTitle`, `boardTitle`, `commentExcerpt`, `actorDisplayName`, `fromColumn`, `toColumn`) qua `escapeHtml`: `<`, `>`, `&`, `"`, `'` bị escape; không có `dangerouslySet`-kiểu chèn thô.
- [x] [unit] `invitationToken` trong link qua `encodeURIComponent`; `boardId/cardId` là số từ DB (không từ payload).
- [x] [unit] Ngôn ngữ email: user chưa có setting ngôn ngữ (không có cột) → luôn `vi` (D20); `EmailLocale = 'vi'` nên TS chặn truyền giá trị khác.
- [x] [unit] Footer luôn có link `/settings?tab=notifications` (không token; user phải đăng nhập — chấp nhận, ghi openQuestion về unsubscribe không đăng nhập).
- [x] [unit] Sender name/email lấy từ `app.mailSenderName/Email` qua `BrevoEmailProvider` (không đổi).
- [x] [unit] `actorDisplayName` undefined (hệ thống) → "Ai đó"; `CARD_DUE_SOON/OVERDUE` (phần 10) render được ngay không sửa template.
- [x] [tay] Mail hiển thị được trên Gmail web (inline style, không CSS ngoài, không ảnh remote).

### e2e, test, hạ tầng

- [x] [e2e] `global-setup` khởi Redis container; `AppModule` với `BullModule` init không treo; `app.close()` không rò handle (`--detectOpenHandles` sạch).
- [x] [e2e] `NOTIFICATION_WORKER_ENABLED=false` trong e2e → không job nào chạy, không mail mock được gọi (`mockEmailProvider.sendEmail` 0 lần trong suite preferences).
- [x] [unit] Jest root và e2e đều transform `@nestjs/bullmq`, `@nestjs/bull-shared` (ESM) — quên → `Cannot use import statement outside a module`.
- [x] [unit] `npm run test:cov`: `jobs/*.ts`, `templates/*.ts`, `notification-preferences.*` ≥ 80% statements; tổng module notification ≥ 85/80 và global không thấp hơn baseline (D46).
- [x] [tay] `npm run build` + `node dist/main.js` (không ts-node) chạy được với `require(esm)` của `@nestjs/bullmq` trên Node 22/24 (Docker `node:22-alpine` phải ≥ 22.12 — đã là điều kiện từ phần 02).

## Test

### [x] Unit

- `jobs/notification-email.processor.spec.ts` — bảng case Bước 8 (send/digest/scheduler/lifecycle) với `EMAIL_PROVIDER` mock.
- `jobs/bull-email-notifier.spec.ts` — Bước 7 (enqueue/skip/timeout/không throw).
- `templates/notification-email.template.spec.ts` — Bước 6 (10 type, escape, link, digest cap).
- `notification-preferences.service.spec.ts`, `dto/notification-preference.dto.spec.ts`, `repositories/notification-preferences.repository.spec.ts` — Bước 5, 9.
- `repositories/notifications.repository.spec.ts` bổ sung 3 method — Bước 5.
- `notifications.listener.spec.ts` bổ sung mention + `onMemberRoleChanged` — Bước 10, 11.
- `notifications.module.spec.ts` smoke DI với queue token override — Bước 4.
- `config/notification.config.spec.ts` (nhỏ): `parseBoolean` với `'true'/'TRUE'/' false '/''/undefined`; default cron/timezone.
- Chạy: `npm test -- src/modules/notifications src/config` và `npm run test:cov`.

### [x] E2E / kiểm tra tay

- `npm run test:e2e -- test/e2e/notification-preferences.e2e-spec.ts` và toàn bộ `npm run test:e2e` (Docker: Postgres + Redis container).
- Kiểm tay Bước 8 (3 nhánh Brevo: trống / sai / thật), Bước 10 (mention), Bước 11 (role), Bước 14 (2 process, digest cron 1 phút, graceful shutdown).
- Swagger `/docs` Try it out GET/PUT preferences; `check_api_docs.py`.
- Bull Board (nếu làm Bước 13) hoặc `redis-cli` xem `wait/active/completed/failed/delayed/repeat` của `bull:notification-email`.

## Tiêu chí hoàn thành

- [x] Mention `@userCode` member active → `COMMENT_MENTIONED` in-app + 1 email Brevo trong ≤ 5s (khi có `BREVO_API_KEY`), không kèm `CARD_COMMENTED` cho cùng người; mention sai/non-member/tự mention → không có gì.
- [x] Đổi role → `MEMBER_ROLE_CHANGED` cho đúng người; cùng role / tự đổi → không.
- [x] Job Brevo lỗi retry 3 lần backoff 5/10/20s rồi `failed`; job chạy lại sau khi đã gửi không gửi đôi; Brevo chưa cấu hình không retry vô hạn; Redis down không làm fail request và không mất dòng notification.
- [x] Digest 08:00 `Asia/Ho_Chi_Minh` gửi 1 mail/user chỉ khi user bật EMAIL cho type có dòng chưa đọc trong 24h; mặc định không ai nhận digest; dòng đã gửi tức thì không lặp trong digest.
- [x] `GET/PUT /v1/me/notification-preferences` đúng README 4.5 (19 item, 400 `NOTIFICATION_PREFERENCE_INVALID`, upsert unique); Swagger + `docs/api/notifications.md` khớp và pass `check_api_docs.py`.
- [x] `NOTIFICATION_WORKER_ENABLED` tách được worker/API; graceful shutdown không cắt job đang gửi.
- [x] `src/shared/queue` đã xóa; 8 env mới có trong `.env.example`, Joi, `notification.config.ts`, `docker-compose.yml`.
- [x] `npm run lint`, `npm run build`, `npm test`, `npm run test:e2e`, `npx prisma validate` xanh; coverage đạt cổng D46; spec cũ không bị phá.
- [x] Mọi case ở "Case cần cover" đã tick; README mục 2 phần 08 = `Done`; 8 contract change của phần này đã ghi vào README (xem dòng `Đã xử lý`).

## Rủi ro và ghi chú riêng phần này

- **`@nestjs/bullmq@12.0.0` và `@nestjs/bull-shared@12.0.0` là ESM-only** (đã xác minh `"type": "module"` trong tarball; README 4.9 chưa ghi). Runtime dựa vào `require(esm)` (Node ≥ 22.12, đã là điều kiện của phần 02); Jest cần `transformIgnorePatterns` ở **cả** root và `test/jest-e2e.json` (e2e của phần 04 có thể đang đỏ vì `EventEmitterModule` ESM nếu 04 chưa sửa `jest-e2e.json` — kiểm ở Bước 2). **Fallback CJS**: `npm i @nestjs/bullmq@11.0.5` (không có `type: module`, peer `@nestjs/core ^10 || ^11`, cùng API `WorkerHost`/`@Processor(name, opts)`/`forRootAsync`) — khi đó cập nhật D27.
- **Worker luôn được khởi tạo** (kể cả `workerEnabled=false`) vì `BullRegistrar.onModuleInit` tạo `Worker` cho mọi `@Processor`; `autorun:false` chỉ không chạy vòng lấy job. Hệ quả: process API-only vẫn giữ 1 connection blocking rảnh + 1 connection Queue tới Redis — chấp nhận (D25 không tạo entrypoint mới). Muốn không tạo Worker thì phải đăng ký `NotificationEmailProcessor` theo điều kiện `process.env` trong `@Module` — không làm ở phần này.
- **Thứ tự lifecycle**: `this.worker` chỉ chắc chắn có ở `onApplicationBootstrap` (không dùng `onModuleInit` trong processor). `worker.run()` trả promise resolve khi worker đóng → `void ...catch()`, không `await`.
- **Idempotency gửi mail chỉ "gần đúng"**: cửa sổ gửi-ok-nhưng-mark-lỗi (DB rớt đúng lúc) → dòng có `emailSentAt` null có thể vào digest ngày sau (đã gửi tức thì rồi) — nhận thêm 1 dòng trong digest, không phải mail riêng. Muốn chặt hơn: "claim trước" (`updateMany emailSentAt` trước khi gửi, revert khi gửi lỗi) — đổi sang mất-mail-khi-crash-giữa-claim-và-gửi; không làm.
- **Cửa sổ digest 24h cứng**: digest fail cả 3 attempt trong 1 ngày → dòng ngày đó lọt (không có cơ chế bù). Nếu cần, phần 10 đổi `since` = `max(now − 24h, lastSuccessfulDigestAt)` lưu Redis.
- **Scheduler không chạy bù**: worker tắt qua giờ 08:00 → bỏ lần đó (BullMQ tính lần kế tiếp). Chấp nhận cho đồ án.
- **`BrevoEmailProvider.isConfigured` là private** → notifier/processor suy từ `app.brevoApiKey`; nếu sau này provider đổi cách cấu hình phải sửa 2 chỗ. Cách sạch hơn (thêm `isConfigured()` vào `EmailProvider` interface) đụng `mockEmailProvider` e2e và 2 module khác — không làm.
- **`BrevoEmailProvider` ném cùng một `EMAIL_SERVICE_UNAVAILABLE` cho mọi lỗi** (4xx key sai lẫn 5xx tạm) → không phân biệt được lỗi vĩnh viễn để `UnrecoverableError`; chấp nhận retry 3 lần cả với key sai (tối đa 35s/job).
- **Không có bảng dịch `changedFields`/role ở BE** → email `CARD_UPDATED` in key kỹ thuật (`title, dueDate`) và role `PM/MEMBER`; FE dịch đầy đủ hơn. Có thể thêm map tiếng Việt nhỏ trong template nếu người dùng muốn.
- **Email chỉ tiếng Việt** (D20); `EmailLocale = 'vi'`. Thêm `en` = thêm bảng text + cột locale user (ngoài phạm vi).
- **Mention khi sửa comment không tạo thông báo** (02 chốt `update` không emit) — người dùng thêm `@` khi edit sẽ không báo được ai; ghi openQuestion.
- **Unsubscribe không token**: footer trỏ `/settings?tab=notifications` cần đăng nhập; tab key `notifications` do phần 09 đặt — 09 phải dùng đúng `?tab=notifications` (README 4.8 `NotificationsTab.tsx`, pattern `?tab=` của `settings/page.tsx`).
- **Bull Board không có auth** (middleware Express ngoài `APP_GUARD`) → chỉ dev; tương thích Express 5 chưa xác minh.
- **e2e giữ mock `RedisService`** (node-redis) nhưng BullMQ nối Redis container thật — hai client độc lập; `GET /health` trong e2e báo `redis: up` từ mock, không phản ánh container.
- **`items: []` → 400** theo README (1..19); task gốc gợi "rỗng → không đổi" — plan theo README; xem openQuestion.
- **Coverage**: `*.processor.ts`, `*.listener.ts` tính coverage (không exclude) — spec Bước 8/10/11 phải phủ nhánh skip; nếu `test:cov` báo thiếu, thêm case thay vì exclude.
- **`docker-compose.yml` và `README.md` đang có thay đổi chưa commit** của người khác → sửa của phần này (env `NOTIFICATION_WORKER_ENABLED`, bỏ chữ `queue`) phải `git add -p` tách hunk hoặc phối hợp trước.
- **`ConfigKey` enum có key lệch sẵn** (`APP_MAIL_SENDER_EMAIL = 'app.mail.senderEmail'` ≠ `app.mailSenderEmail`) → không dùng `ConfigKey` cho mail; plan gọi `'app.mailSenderName'` trực tiếp.

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README 4.8 dòng `templates/notification-email.template.ts` (chữ ký mới + `renderDigestEmail`, `escapeHtml`, `buildNotificationLink`); (2) nhận → README 4.8 hai dòng repository; (3) nhận → README 4.8 khối hằng số `notification.constants.ts`; (4) nhận → README 4.9 bảng "Package ESM-only" (bổ sung D27) và `test/jest-e2e.json` trong 4.8; (5) nhận → README 4.8 "Queue và job" + D43 (`onApplicationBootstrap`, `upsertJobScheduler`); (6) nhận → README 4.3 dòng `COMMENT_MENTIONED`; (7) nhận → README 4.8 (`notification.config.spec.ts`, `notifications.module.spec.ts`, `global-setup.ts`/`global-teardown.ts`); (8) nhận → README 4.8 ghi chú `.env.example` cho `NOTIFICATION_WORKER_ENABLED`.

1. README 4.8 dòng `templates/notification-email.template.ts # 08 renderEmail(type, payload, locale='vi') → { subject, html }` → đề xuất `renderEmail(input: EmailRenderInput, ctx: EmailRenderContext, locale = 'vi')` và thêm `renderDigestEmail(inputs, ctx, locale)`, `escapeHtml`, `buildNotificationLink`; lý do: link cần `boardId/cardId/invitationId` (không có trong payload) và `frontendUrl`.
2. README 4.8 dòng `repositories/notifications.repository.ts ... 08: markEmailSent, findUnreadForDigest` → thêm `findByIdForEmail` và `notificationEmailSelect`/`NotificationEmailRecord` (cần `recipient.email/isActive/deletedAt`); `notification-preferences.repository.ts` 08 thêm `findByUsers` bên cạnh `upsertMany`.
3. README 4.8 `notification.constants.ts` → thêm `NOTIFICATION_JOB_DEFAULT_OPTIONS`, `EMAIL_DIGEST_SCHEDULER_ID`, `EMAIL_DIGEST_WINDOW_HOURS = 24`, `EMAIL_DIGEST_MAX_ITEMS = 50`, `EMAIL_DIGEST_TYPES`, `EMAIL_ENQUEUE_TIMEOUT_MS = 2000`, `MENTION_MAX_PER_COMMENT = 20`, `PREFERENCE_PAIR_COUNT`, `emailSendJobId()`, `normalizeUserCode()`, `isUnsupportedPair()`.
4. README 4.9 / D27: ghi rõ `@nestjs/bullmq@12` + `@nestjs/bull-shared@12` ESM-only → bắt buộc thêm vào `transformIgnorePatterns` của **root và `test/jest-e2e.json`** (kèm ts-jest `allowJs`); ghi fallback `@nestjs/bullmq@11.0.5` (CJS). Đồng thời ghi `test/jest-e2e.json` vào danh sách file phần 02 hoặc 04 (đang thiếu).
5. README 4.8 "Queue và job": ghi rõ `EMAIL_DIGEST` đăng ký bằng `queue.upsertJobScheduler(EMAIL_DIGEST_SCHEDULER_ID, { pattern, tz }, { name: 'digest', data: {} })` từ process có `workerEnabled`; `emailEnabled=false` → `removeJobScheduler`. Ghi rõ đoạn "Processor khai báo `@Processor(QUEUE, { autorun: false })` và chỉ `this.worker.run()` trong `onModuleInit`" → đổi `onModuleInit` thành **`onApplicationBootstrap`** (worker được tạo ở `BullRegistrar.onModuleInit`, đã xác minh).
6. README 4.3 dòng `COMMENT_MENTIONED`: ghi "so khớp `userCode` sau `toUpperCase()`; tối đa 20 mention/comment; mention khi sửa comment không tạo thông báo".
7. README 4.8 danh sách file: thêm `src/config/notification.config.spec.ts`, `src/modules/notifications/notifications.module.spec.ts` (08), và `test/e2e/global-setup.ts`/`global-teardown.ts` (08 sửa: Redis container) — hiện D26 nói e2e 08+ dùng Redis thật nhưng chưa liệt kê file.
8. README 4.8 env: `.env.example` nên ghi comment cho `NOTIFICATION_WORKER_ENABLED` (mặc định `true` = cùng process); D25 bổ sung "process API-only vẫn tạo Worker rảnh (autorun:false), chấp nhận".

## Progress Summary

- **Tasks Completed:** 14/14 (Bước 13 Bull Board tùy chọn: bỏ qua, để phần 10)
- **Status:** Done (13/10/2026)
- **Verification:** `@nestjs/bullmq@12.0.0`, `bullmq@5.81.5`, devDep `testcontainers@12.2.0`; `require('@nestjs/bullmq')` chạy trên Node 24; `npm run build` pass; `npm test` 67 suite / 953 test pass (mới: `notification.config.spec`, `templates/*.spec`, `jobs/*.spec` ×2, `dto/notification-preference.dto.spec`, `notification-preferences.service.spec`, `repositories/notification-preferences.repository.spec`; bổ sung listener/resolver/repository/module spec); `npm run test:e2e` 3 suite / 44 test pass exit 0 với container Postgres + Redis (`notification-preferences.e2e-spec.ts` 8 case); `check_api_docs.py` OK, không `_id`. Kiểm tra tay trên `node dist/main.js` + DB/Redis dev: boot log `Digest scheduler upserted "0 8 * * *" (Asia/Ho_Chi_Minh)` + `worker started`, `ZCARD bull:notification-email:repeat` = 1; member comment `@u-000001 ... @U-999999 ... a@b.com` → admin nhận đúng 1 `COMMENT_MENTIONED` (có `comment_id`, không kèm `CARD_COMMENTED`), code thường/không tồn tại/email bị bỏ; `PATCH members/8 {PM}` → 1 `MEMBER_ROLE_CHANGED` (MEMBER→PM), gọi lại PM → không thêm; `GET /me/notification-preferences` 19 item, EMAIL bật chỉ `COMMENT_MENTIONED`; `PUT` `(CARD_UPDATED, EMAIL, true)` → merge đúng; `(BOARD_INVITED, EMAIL)` → 400 `NOTIFICATION_PREFERENCE_INVALID`. Nhánh Brevo (b) `BREVO_API_KEY=invalid`: job `send-<id>` fail 3 lần (`attempt 1..3`, backoff 5/10/20s) rồi `ZCARD failed` = 1, `email_sent_at` vẫn null, API vẫn phục vụ bình thường. Nhánh (c) key thật và digest cron 1 phút: không chạy để không gửi mail thật từ môi trường dev (để phần 11 chạy khi có hộp thư test). Dữ liệu dev và key Redis đã dọn sau kiểm tra.
- **Ghi chú (lệch contract phải ghi README mục 6):** (1) **BullMQ 5 cấm `:` trong custom jobId** (`Custom Id cannot contain :`) → `emailSendJobId` = `send-<id>` thay vì `send:<id>` của README 4.8. (2) Phần 03 đặt `findForUsers(userIds, type, channel)` + `isChannelEnabled(row, type, channel)`; phần 08 thêm `findByUser(userId)`, `findByUsers(userIds)` trả `PreferenceEntry[]` và helper `isEnabled(rows, type, channel)` dùng chung cho email/getMerged — giữ cả hai. (3) `RecipientsResolver.resolveBoardRecipients(boardId, actorUserId, candidates)` được thêm làm wrapper public của rule 1–4 cho mention; `handleCommentCreated` dùng `excludeUserIds` của 03 để trừ người đã nhận `COMMENT_MENTIONED`. (4) `NotificationsModule` provide lại `EMAIL_PROVIDER` (BrevoEmailProvider) → log boot có 3 dòng `Brevo email provider initialised` (3 instance: auth, invitations, notifications) — đúng README 4.7. (5) `markSentSafely` log `warn` khi `updateMany` đổi ít dòng hơn kỳ vọng (race với process khác).