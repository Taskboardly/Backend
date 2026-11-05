# Kế hoạch triển khai tính năng Notification

Bộ plan này tách plan gốc (đã duyệt) thành 11 phần nhỏ, mỗi phần một file, làm tuần tự để không bỏ sót case. File này là **index + contract chung**: mọi tên event, enum, DTO, endpoint, socket event, tên file, env var, ErrorCode, key i18n dùng trong 11 file phần đều phải lấy từ đây. Không phần nào tự đổi contract; muốn đổi thì sửa README trước (ghi vào mục 6), rồi mới sửa code.

Repo: `/home/hiunt/Documents/Hiu/Backlog` (không phải git repo). BE là git repo riêng tại `BE/` (NestJS 11.1.20, Prisma 6.19.3, branch `dev`), FE là git repo riêng tại `FE/` (Next 16.1.1, React 19, antd 6, TanStack Query 5, pnpm). Lệnh git chạy trong từng repo con.

## 1. Mục tiêu và cách dùng bộ plan

### Mục tiêu

Người dùng nhận thông báo in-app realtime (chuông + badge + danh sách), email cho việc quan trọng, và thông báo due-date theo lịch, khi có việc liên quan trực tiếp đến mình trên board. Không spam mọi thay đổi.

### Cách dùng

1. Làm **từng phần theo thứ tự** trong bảng mục 2. Mỗi phần một phiên làm việc; đầu phiên đọc README này + file phần đó, không cần đọc các phần khác.
2. Trong file phần, mỗi việc là heading `### [ ] ...`. Làm xong việc nào thì đổi thành `### [x] ...` ngay trong file phần đó. Cuối file phần có `## Progress Summary` cập nhật `Tasks Completed` và `Status`.
3. **Điều kiện chuyển phần**: mọi heading trong file phần đã `[x]`; mọi case trong "Case cần cover" của phần đã tick; tiêu chí hoàn thành chung (mục 5) pass; không còn "contract change request" chưa xử lý. Sau đó đổi cột `Trạng thái` của phần trong bảng mục 2 thành `Done`.
4. Nếu khi làm phát hiện contract sai hoặc thiếu: **không tự sửa lệch**. Ghi vào cuối file phần mục `## Thay đổi contract đề xuất`, sửa README (mục 4 + mục 6 Sổ quyết định), rồi mới làm tiếp.
5. Phần nào có `Phụ thuộc` thì chỉ bắt đầu khi các phần phụ thuộc đã `Done`. Các phần không phụ thuộc nhau có thể làm song song (04 và 05 sau 03; 08 song song với 06/07).
6. Ước lượng tính bằng giờ làm việc thực, không ghi ngày tháng tuyệt đối.

## 2. Bảng index

| Phần | File | Nội dung | Phụ thuộc | Phase | Ước lượng (giờ) | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | [01-be-prisma-schema.md](./01-be-prisma-schema.md) | BE – Prisma schema, migration `add_notifications`, seed dev, dbdiagram | không | 1 | 5 | Done |
| 02 | [02-be-domain-events.md](./02-be-domain-events.md) | BE – `@nestjs/event-emitter`, `notification-events.ts`, điểm emit trong cards/comments/invitations/boards | 01 | 1 | 8 | Done |
| 03 | [03-be-notifications-core.md](./03-be-notifications-core.md) | BE – `NotificationsModule` core: listener, `RecipientsResolver`, service, repository, port no-op | 01, 02 | 1 | 12 | Done |
| 04 | [04-be-rest-api.md](./04-be-rest-api.md) | BE – REST `/v1/me/notifications` (5 endpoint), cursor, DTO, Swagger, docs/api, e2e | 03 | 1 | 8 | Done |
| 05 | [05-be-websocket-gateway.md](./05-be-websocket-gateway.md) | BE – Socket.IO gateway namespace `/notifications`, auth qua cookie, thay port publisher | 03 | 1 | 10 | Done |
| 06 | [06-fe-data-layer.md](./06-fe-data-layer.md) | FE – types, `NotificationService`, hooks TanStack Query, socket client | 04, 05 | 1 | 8 | Done |
| 07 | [07-fe-ui-bell-list.md](./07-fe-ui-bell-list.md) | FE – chuông, dropdown, item, trang `/notifications`, toast, i18n | 06 | 1 | 14 | Done |
| 08 | [08-be-email-queue-preferences.md](./08-be-email-queue-preferences.md) | BE – BullMQ, email Brevo, digest, preferences API, `COMMENT_MENTIONED`, `MEMBER_ROLE_CHANGED` | 03, 04 | 2 | 16 | Done |
| 09 | [09-fe-preferences-mention.md](./09-fe-preferences-mention.md) | FE – tab Thông báo trong `/settings`, mention `@userCode` trong comment | 07, 08 | 2 | 10 | Done |
| 10 | [10-cron-scale-ops.md](./10-cron-scale-ops.md) | Phase 3 – cron due-soon/overdue, cleanup, Redis adapter Socket.IO, Bull Board, vận hành, docs | 05, 08 | 3 | 14 | Done |
| 11 | [11-qa-test-matrix-demo.md](./11-qa-test-matrix-demo.md) | QA – ma trận test toàn bộ, edge case chéo phần, kịch bản demo bảo vệ đồ án | 07 (chạy lại ma trận sau 09, 10) | 1→3 | 10 | Done (tự động + API; diễn tập demo và ma trận UI tay còn lại — xem Progress Summary) |

Tổng ước lượng: ~115 giờ. Phase 1 = phần 01–07 (in-app realtime dùng được ngay), Phase 2 = 08–09, Phase 3 = 10. Phần 11 viết sau khi Phase 1 chạy được và cập nhật sau mỗi phase.

Thứ tự làm trong Phase 1: schema → events → core → REST (test bằng Swagger) → gateway → FE data layer → FE UI. FE có thể bắt đầu phần 06 phần REST ngay khi 04 xong, phần socket chờ 05.

**Trạng thái contract (26/09/2026)**: 63 đề xuất trong mục `Thay đổi contract đề xuất` của 10 file phần (01, 02, 04–11) đã xử lý xong và ghi vào mục 4, 5, 6 (quyết định mới D32–D51, và D23 được sửa lại). Không còn đề xuất nào chờ; các phần được phép bắt đầu theo thứ tự trên. Mỗi file phần có dòng `Đã xử lý` ghi kết quả từng đề xuất.

## 3. Quyết định kiến trúc đã chốt

- **Modular monolith, không microservice.** Toàn bộ nằm trong `BE/src`, deploy 1 process; tách được sau vì ranh giới rõ.
- **Ranh giới module**: module nghiệp vụ (`cards`, `comments`, `invitations`, `boards`, `auth`, `me`) chỉ `eventEmitter.emit(...)` với tên event và payload trong `notification-events.ts`. Chúng **không** import `NotificationsModule`. `NotificationsModule` **không** import service/repository của module khác; dữ liệu bổ sung (board title, tên cột, displayName actor, danh sách member) lấy bằng `PrismaService` (global) qua `NotificationContextRepository` của chính nó. Ngoại lệ được phép: `UsersModule` (để dùng `UsersService.findByIdForAuth` khi auth socket) và `JwtModule.register({})` (vì `AuthModule` không export gì).
- **Port nội bộ** (mục 4.7): `NOTIFICATION_PUBLISHER` (socket) và `EMAIL_NOTIFIER` (queue). Phần 03 cài no-op, phần 05/08 thay implementation; service không đổi.
- **Emit sau khi ghi DB thành công, ngoài `$transaction`.** Lỗi ở listener/notification không làm fail request gốc (listener `async` + try/catch + log).
- **Ghi DB trước, phát tín hiệu sau.** `NotificationsService.dispatch()` ghi `notifications` rồi mới publish socket và enqueue email. Mất socket/queue không mất dữ liệu.
- **REST là nguồn sự thật, socket là tín hiệu.** FE cập nhật cache từ socket nhưng refetch khi reconnect/focus.
- **Worker BullMQ chạy được như process riêng từ cùng codebase**: cùng `AppModule`, bật/tắt worker bằng env `NOTIFICATION_WORKER_ENABLED`. Không tạo entrypoint mới trong plan này.
- **BE chỉ lưu `type` + `payload` thô; FE render câu chữ theo ngôn ngữ hiện tại** (cùng cách `components/shared/system-comment-diff.tsx` làm với delta).
- **Cron dùng BullMQ repeatable job**, không dùng `@nestjs/schedule` (chỉ 1 instance chạy job khi scale).
- **Không làm**: Web Push, thông báo khi xóa member/xóa card, `notification.read` qua socket (REST đủ), lưu locale user (email mặc định `vi`).

## 4. Contract chung

### 4.1 Prisma

Thêm vào `BE/prisma/schema.prisma` (enum khai báo đầu file cùng các enum khác; model đặt cuối file). Convention: field camelCase + `@map("snake_case")`, bảng `@@map("plural_snake")`, index `idx_<table>_<cols>`, unique `uq_<table>_<cols>`.

```prisma
enum NotificationType {
  CARD_ASSIGNED
  CARD_UPDATED
  CARD_STATUS_CHANGED
  COMMENT_MENTIONED
  BOARD_INVITED
  INVITATION_ACCEPTED
  MEMBER_ROLE_CHANGED
  CARD_DUE_SOON
  CARD_OVERDUE
}

enum NotificationChannel {
  IN_APP
  EMAIL
}

model Notification {
  id              Int              @id @default(autoincrement())
  recipientUserId Int              @map("recipient_user_id")
  actorUserId     Int?             @map("actor_user_id")
  type            NotificationType
  boardId         Int?             @map("board_id")
  cardId          Int?             @map("card_id")
  commentId       Int?             @map("comment_id")
  invitationId    Int?             @map("invitation_id")
  payload         Json             @default("{}")
  readAt          DateTime?        @map("read_at")
  emailSentAt     DateTime?        @map("email_sent_at")
  createdAt       DateTime         @default(now()) @map("created_at")
  updatedAt       DateTime         @updatedAt @map("updated_at")
  deletedAt       DateTime?        @map("deleted_at")

  recipient User   @relation("NotificationRecipient", fields: [recipientUserId], references: [id], onDelete: Cascade)
  actor     User?  @relation("NotificationActor", fields: [actorUserId], references: [id], onDelete: SetNull)
  board     Board? @relation(fields: [boardId], references: [id], onDelete: Cascade)
  card      Card?  @relation(fields: [cardId], references: [id], onDelete: Cascade)

  @@index([recipientUserId, createdAt(sort: Desc), id(sort: Desc)], map: "idx_notifications_recipient_created")
  @@index([recipientUserId, readAt, deletedAt], map: "idx_notifications_recipient_unread")
  @@index([boardId], map: "idx_notifications_board_id")
  @@index([cardId], map: "idx_notifications_card_id")
  @@map("notifications")
}

model NotificationPreference {
  id        Int                 @id @default(autoincrement())
  userId    Int                 @map("user_id")
  type      NotificationType
  channel   NotificationChannel
  enabled   Boolean             @default(true)
  createdAt DateTime            @default(now()) @map("created_at")
  updatedAt DateTime            @updatedAt @map("updated_at")

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([userId, type, channel], map: "uq_notification_preferences_user_type_channel")
  @@map("notification_preferences")
}
```

Relation ngược phải thêm:

```prisma
// model User
notificationsReceived   Notification[]           @relation("NotificationRecipient")
notificationsActed      Notification[]           @relation("NotificationActor")
notificationPreferences NotificationPreference[]

// model Board
notifications Notification[]

// model Card
notifications Notification[]
```

Quyết định FK:

- `boardId`, `cardId`: **có FK, `onDelete: Cascade`** (theo plan gốc). Hiện không có endpoint xóa cứng board/card nên thực tế không kích hoạt.
- `commentId`, `invitationId`: **không FK, chỉ là cột `Int?`**. Lý do: (a) comment bị xóa cứng theo cascade từ card, lời mời có thể bị revoke/xóa, nhưng thông báo là bản ghi lịch sử cần giữ (payload đã có snapshot để FE render); (b) không phải thêm relation ngược vào `Comment`/`BoardInvitation`; (c) FE chỉ dùng hai id này để điều hướng, không join.
- Index `idx_notifications_recipient_created` phục vụ cursor `(createdAt desc, id desc)`; `idx_notifications_recipient_unread` phục vụ `COUNT(*) WHERE recipient_user_id = ? AND read_at IS NULL AND deleted_at IS NULL`. Partial index (`WHERE read_at IS NULL`) là tối ưu tùy chọn ở phần 10, viết SQL tay trong migration nếu đo thấy chậm.
- Migration (D32): **không** dùng `npx prisma migrate dev` (DB dev đang drift, `migrate dev` sẽ đòi reset). Sinh SQL bằng `npx prisma migrate diff --from-schema-datamodel <schema trước khi thêm model> --to-schema-datamodel prisma/schema.prisma --script` rồi lưu vào `prisma/migrations/20260926000000_add_notifications/migration.sql`, apply bằng `npx prisma migrate deploy`. SQL sinh ra phải có `CREATE TYPE "NotificationType"`, `CREATE TYPE "NotificationChannel"`; kiểu thời gian `TIMESTAMP(3)` như các bảng hiện có.
- Lịch sử migration phải **replay được trên DB rỗng** (D33): phần 01 ghi no-op cho `20260521000000_move_users_to_postgresql` và thêm bản ghi migration thiếu ở local `20260628000000_add_board_workflow_settings`; kiểm bằng `prisma migrate deploy` trên database trắng trước khi đóng phần 01.
- Seed dev (`src/database/seed/seed.ts`): thêm user thứ hai `member@example.com` / `Member@123456` (displayName `Member`, `isActive: true`, role `MEMBER` của board `PIPC`); tạo vài notification mẫu cho `admin@example.com` với actor là `Member`; idempotent bằng cách **kiểm tra tồn tại theo `(recipientUserId, type, cardId)` trước khi tạo** (bảng không có unique tự nhiên nên không dùng `upsert`); một preference mẫu `(admin, CARD_UPDATED, EMAIL, enabled: false)` bằng `upsert` theo `userId_type_channel`. Phần 11 dùng đúng hai user này cho demo.
- e2e: thêm `notifications`, `notification_preferences` (và `attachments` đang thiếu) vào `TABLES` của `test/e2e/db-reset.helper.ts`.

### 4.2 Domain events

File duy nhất khai báo tên event và payload: `BE/src/modules/notifications/notification-events.ts`. Module nghiệp vụ import từ đây (import 1 file thuần TypeScript, không import module Nest → không tạo circular dependency).

File này export thêm 2 thứ (D36): `NOTIFICATION_EVENT_EMITTER_OPTIONS` (dùng cho `EventEmitterModule.forRoot(...)` trong `AppModule`) và helper `emitNotificationEvent(emitter, event, payload)` — typed theo `NotificationEventPayloads`, nuốt lỗi và log. Quy tắc "module nghiệp vụ chỉ emit" đọc là **chỉ gọi `emitNotificationEvent`**, không gọi thẳng `eventEmitter.emit`.

```ts
import { BoardMemberRole } from '@prisma/client';

export const NOTIFICATION_EVENTS = {
  CARD_ASSIGNED: 'card.assigned',
  CARD_UPDATED: 'card.updated',
  CARD_STATUS_CHANGED: 'card.status-changed',
  CARD_DUE_SOON: 'card.due-soon',
  CARD_OVERDUE: 'card.overdue',
  COMMENT_CREATED: 'comment.created',
  INVITATION_CREATED: 'invitation.created',
  INVITATION_ACCEPTED: 'invitation.accepted',
  MEMBER_ROLE_CHANGED: 'member.role-changed',
  BOARD_MEMBER_REMOVED: 'board.member-removed',
  USER_SESSION_ENDED: 'user.session-ended',
} as const;

export type NotificationEventName =
  (typeof NOTIFICATION_EVENTS)[keyof typeof NOTIFICATION_EVENTS];

/** Snapshot card mà emitter đã có trong tay (từ cardDetailSelect), không query thêm. */
export interface CardEventSnapshot {
  cardId: number;
  boardId: number;
  cardCode: string;
  title: string;
  columnId: number;
  assigneeUserId: number | null;
  /** card.createdBy?.id ?? card.registeredByUserId ?? null (cardDetailSelect không có scalar createdByUserId) */
  createdByUserId: number | null;
}

export interface FieldChange<T> {
  from: T;
  to: T;
}

export interface CardAssignedEvent {
  card: CardEventSnapshot;
  actorUserId: number;
  assigneeUserId: number;
}

export interface CardUpdatedEvent {
  /** snapshot SAU khi update */
  card: CardEventSnapshot;
  actorUserId: number;
  changes: {
    assigneeUserId?: FieldChange<number | null>;
    columnId?: FieldChange<number>;
    /** key của delta CardHistoryService.toDiffable: title, description, priority, status, assignee, issueType, milestone, startDate, dueDate, estimatedHours, actualHours */
    changedFields: string[];
  };
}

export interface CardStatusChangedEvent {
  card: CardEventSnapshot;
  actorUserId: number;
  fromColumnId: number;
  toColumnId: number;
}

/** Dùng chung cho card.due-soon và card.overdue; actor = null (hệ thống). */
export interface CardDueEvent {
  card: CardEventSnapshot;
  /** YYYY-MM-DD, lấy từ Card.dueDate (@db.Date) */
  dueDate: string;
  /** 0 với due-soon; số ngày quá hạn với overdue */
  daysOverdue: number;
}

export interface CommentCreatedEvent {
  commentId: number;
  cardId: number;
  /** lấy từ giá trị trả về của cardsService.ensureCardAccessible */
  boardId: number;
  actorUserId: number;
  /** tối đa COMMENT_EXCERPT_LENGTH (120) ký tự, đã gộp khoảng trắng, thêm "…" nếu bị cắt */
  excerpt: string;
  /** parse bằng MENTION_REGEX, đã dedupe; phần 03 bỏ qua, phần 08 xử lý */
  mentionedUserCodes: string[];
}

export interface InvitationCreatedEvent {
  invitationId: number;
  boardId: number;
  boardTitle: string;
  boardCode: string;
  inviteeUserId: number;
  invitedByUserId: number;
  role: BoardMemberRole;
  token: string;
}

export interface InvitationAcceptedEvent {
  invitationId: number;
  boardId: number;
  boardTitle: string;
  boardCode: string;
  /** người chấp nhận = actor */
  inviteeUserId: number;
  /** BoardInvitation.invitedByUserId là Int? (SetNull) → có thể null */
  invitedByUserId: number | null;
  role: BoardMemberRole;
}

export interface MemberRoleChangedEvent {
  boardId: number;
  targetUserId: number;
  actorUserId: number;
  oldRole: BoardMemberRole;
  newRole: BoardMemberRole;
}

export type SessionEndReason = 'TOKEN_EXPIRED' | 'LOGGED_OUT' | 'PASSWORD_CHANGED';

export interface UserSessionEndedEvent {
  userId: number;
  reason: Exclude<SessionEndReason, 'TOKEN_EXPIRED'>;
}

export interface NotificationEventPayloads {
  [NOTIFICATION_EVENTS.CARD_ASSIGNED]: CardAssignedEvent;
  [NOTIFICATION_EVENTS.CARD_UPDATED]: CardUpdatedEvent;
  [NOTIFICATION_EVENTS.CARD_STATUS_CHANGED]: CardStatusChangedEvent;
  [NOTIFICATION_EVENTS.CARD_DUE_SOON]: CardDueEvent;
  [NOTIFICATION_EVENTS.CARD_OVERDUE]: CardDueEvent;
  [NOTIFICATION_EVENTS.COMMENT_CREATED]: CommentCreatedEvent;
  [NOTIFICATION_EVENTS.INVITATION_CREATED]: InvitationCreatedEvent;
  [NOTIFICATION_EVENTS.INVITATION_ACCEPTED]: InvitationAcceptedEvent;
  [NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED]: MemberRoleChangedEvent;
  [NOTIFICATION_EVENTS.USER_SESSION_ENDED]: UserSessionEndedEvent;
}

export const COMMENT_EXCERPT_LENGTH = 120;
/** @userCode, không bắt email (a@b.com) nhờ lookbehind; userCode thật có dạng U-000001 */
export const MENTION_REGEX = /(?<![\w@.])@([A-Za-z0-9_-]{2,32})/g;
```

#### Điểm emit (emitter gửi gì)

Emitter chỉ gửi **id + snapshot đã có trong tay**. Không query thêm để lấy boardTitle, tên cột, displayName.

| Event | File / hàm | Điều kiện emit | Vị trí chèn |
| --- | --- | --- | --- |
| `card.assigned` | `CardsService.create` | `card.assigneeUserId !== null && card.assigneeUserId !== user.userId` | sau `await this.cardsRepository.create(...)`, trước `return` |
| `card.updated` | `CardsService.update` | có ít nhất một trong: `changedFields.length > 0`, assignee đổi, column đổi | sau `recordCardUpdate(...)`, trước `return this.toCardResponse(updated)`; so `card` (trước) với `updated` (sau) |
| `card.status-changed` | `CardsService.move` | `dto.prevColumnId !== dto.nextColumnId` | sau `await this.cardsRepository.move(dto)` |
| `comment.created` | `CommentsService.create` | luôn (chỉ đi qua đây với type `USER`) | sau `await this.commentsRepository.create(...)`; `boardId` lấy từ giá trị trả về của `ensureCardAccessible` (hiện đang bị bỏ) |
| `invitation.created` | `InvitationsService.createForBoard` | `invitation.inviteeUserId !== null` | sau `handleInvitationConflict(...)`, **trước** `sendInvitationEmail(...)` để email lỗi (503) không làm mất notification |
| `invitation.accepted` | `InvitationsService.accept` | `accepted !== null` | sau check null, trước `return` |
| `member.role-changed` | `BoardsService.updateMemberRole` (**không phải** `board-members.service.ts`) | đã qua early-return "role không đổi" | sau `await this.boardsRepository.updateMemberRole(...)` |
| `user.session-ended` | `AuthService.logout` (`LOGGED_OUT`), `MeService.changePassword` (`PASSWORD_CHANGED`) | phần 05 | sau khi revoke/đổi mật khẩu thành công |
| `board.member-removed` | `BoardsService.removeMember` | luôn (chỉ tới đây khi đã qua guard self/PM/last-admin) | sau `await this.boardsRepository.softDeleteMember(...)`; payload `{ boardId, boardTitle, targetUserId, actorUserId }`. **Không tạo notification** — chỉ gateway lắng nghe (mục 4.6) để đẩy người bị gỡ ra khỏi board đang mở |
| `card.due-soon`, `card.overdue` | `jobs/notification-cron.processor.ts` | phần 10 | trong job handler, mỗi card 1 event |

Ghi rõ ngữ nghĩa snapshot (D37), để 02 và 03 không viết lệch:

- `card.updated`: `card` là snapshot **sau** khi đã ghi DB; `changes.assigneeUserId` so theo **id trước/sau** (không lấy từ delta của `CardHistoryService`), `changes.changedFields` mới lấy từ key của delta.
- `card.status-changed`: `card.columnId` trong snapshot = `toColumnId` (trạng thái sau), `fromColumnId` nằm ở field riêng.
- `member.role-changed`: emitter **vẫn emit** khi actor đổi role của chính mình; việc loại actor là việc của listener (mục 4.3 quy tắc 1), không phải của emitter.
- `comment.created`: `mentionedUserCodes` parse trên **toàn bộ** `content`, kể cả mention nằm trong code block markdown (D44). FE khi highlight thì bỏ qua code block, nên một mention viết trong code block sẽ tạo thông báo mà không được tô sáng; chấp nhận, không thêm bước strip code ở BE.

Quyết định bắt buộc cho `cards.update` đổi nhiều field: emit **một** `card.updated` duy nhất mang `changes`. Không emit `card.assigned`/`card.status-changed` từ `update`. Listener suy ra `NotificationType` theo ưu tiên `CARD_ASSIGNED > CARD_STATUS_CHANGED > CARD_UPDATED`, mỗi người nhận đúng 1 dòng cho 1 request:

```txt
newAssignee = changes.assigneeUserId?.to
if newAssignee != null && newAssignee != actorUserId:
    CARD_ASSIGNED → newAssignee
others = {card.assigneeUserId, card.createdByUserId} − {actorUserId, newAssignee đã nhận CARD_ASSIGNED} − null
if changes.columnId:            CARD_STATUS_CHANGED → others
else if changedFields.length:   CARD_UPDATED → others
```

`changedFields` lấy từ delta của `CardHistoryService`: đổi `recordCardUpdate(...)` từ `Promise<void>` sang `Promise<string[]>` (trả key của delta, `[]` nếu không có delta; vẫn nuốt lỗi ghi comment SYSTEM). Chi tiết ở phần 02. Cập nhật chỉ attachments không tạo delta → không emit.

#### Listener bổ sung gì

`NotificationsListener` nhận event, gọi `NotificationContextRepository` (PrismaService) để lấy: `board { title, boardCode }`, tên cột `fromColumn`/`toColumn` (1 query `column.findMany({ where: { id: { in } } })`), `actorDisplayName` (1 query `user.findUnique`), và với `comment.created`: card (`cardCode, title, assigneeUserId, createdByUserId, registeredByUserId`) + danh sách `userId` distinct đã comment type `USER` trên card. Sau đó gọi `RecipientsResolver` rồi `NotificationsService.dispatch()`.

Cấu hình: `EventEmitterModule.forRoot({ wildcard: false, delimiter: '.', maxListeners: 20, verboseMemoryLeak: true, ignoreErrors: true })` trong `AppModule`. Listener dùng `@OnEvent(NOTIFICATION_EVENTS.X, { async: true, suppressErrors: true })` **và** bọc thân hàm bằng try/catch + `this.logger.error(...)`. Option `suppressErrors` cần xác minh trong typings sau khi cài; nếu không có thì try/catch là đủ.

### 4.3 Rule người nhận

Bảng người nhận theo type. "Card recipients" = `{ assigneeUserId (sau), createdByUserId }`.

| Type | Người nhận | Actor | Phase | Ghi chú |
| --- | --- | --- | --- | --- |
| `CARD_ASSIGNED` | assignee mới | người gán | 1 | từ `card.assigned` (create) hoặc nhánh ưu tiên của `card.updated` |
| `CARD_UPDATED` | card recipients | người sửa | 1 | assignee cũ bị gỡ không nhận gì (mặc định) |
| `CARD_STATUS_CHANGED` | card recipients | người sửa/kéo | 1 | từ `card.status-changed` (move) hoặc nhánh `columnId` của `card.updated` |
| `COMMENT_MENTIONED` | user có `userCode` ∈ `mentionedUserCodes` | người comment | 2 | phải là member active của board; so khớp `userCode` sau `toUpperCase()`; tối đa `MENTION_MAX_PER_COMMENT = 20` mention mỗi comment; **sửa** comment không tạo thông báo mention mới |
| `BOARD_INVITED` | `inviteeUserId` | người mời | 1 | **không** kiểm tra member (chưa là member) |
| `INVITATION_ACCEPTED` | `invitedByUserId` | người chấp nhận | 1 | `invitedByUserId` null → không tạo gì |
| `MEMBER_ROLE_CHANGED` | `targetUserId` | người đổi role | 2 | tự đổi role mình → không tạo (rule loại actor) |
| `CARD_DUE_SOON` | assignee | null (hệ thống) | 3 | card không có assignee → bỏ qua |
| `CARD_OVERDUE` | assignee ∪ member role `ADMIN` hoặc `PM` của board | null | 3 | hằng `OVERDUE_MANAGER_ROLES = [ADMIN, PM]` trong `notification.constants.ts` (D23 sửa). Cùng giá trị với `BOARD_MANAGER_ROLES` của `board-access.service` nhưng **khai báo lại tại chỗ**, không import, để giữ ranh giới module ở mục 3 |

Quy tắc chung áp cho mọi type (thứ tự thực hiện trong `RecipientsResolver` → `NotificationsService`):

1. Loại `actorUserId` khỏi tập người nhận.
2. Loại `null`, dedupe theo `userId` (một người vừa là assignee vừa là người tạo chỉ nhận 1 dòng).
3. Với type gắn board (mọi type trừ `BOARD_INVITED`): chỉ giữ user còn là member active của board (`BoardMember.deletedAt IS NULL`) **và** `User.isActive = true AND User.deletedAt IS NULL`. Query 1 lần `boardMember.findMany({ where: { boardId, userId: { in }, deletedAt: null, user: { isActive: true, deletedAt: null } }, select: { userId: true, role: true } })`. `BOARD_INVITED` chỉ kiểm tra user active.
4. `GUEST` vẫn nhận (GUEST xem được board).
5. Lọc preference `IN_APP` (mục 4.5 Preferences): `isEnabled(userId, type, IN_APP) === false` → bỏ người đó. Không có dòng in-app → không có gì để gửi email cho người đó (email chỉ gửi theo dòng đã ghi).
6. Tập rỗng → không ghi, không publish, log debug.

Quyết định mặc định cho câu hỏi mở ở plan gốc (áp dụng đề xuất, "có thể đổi" trong mục 6): `CARD_UPDATED` gửi cả assignee và người tạo; GUEST nhận; mention theo `@userCode`; cron theo `Asia/Ho_Chi_Minh`; email digest tắt mặc định; deploy khác domain vẫn chạy được nhờ fallback `auth.token`.

### 4.4 Payload, NotificationDto, cursor

File: `BE/src/modules/notifications/notification-payload.types.ts`. Payload là snapshot tại thời điểm sự kiện để FE render được kể cả khi card/board đổi tên hay bị xóa.

```ts
import { BoardMemberRole, NotificationType } from '@prisma/client';

export interface BaseNotificationPayload {
  boardTitle: string;
  boardCode: string;
  /** snapshot; FE ưu tiên actor.displayName (live), fallback về đây; undefined khi actor là hệ thống */
  actorDisplayName?: string;
}

export interface CardNotificationPayload extends BaseNotificationPayload {
  cardCode: string;
  cardTitle: string;
}

export interface NotificationPayloadMap {
  CARD_ASSIGNED: CardNotificationPayload;
  CARD_UPDATED: CardNotificationPayload & { changedFields: string[] };
  CARD_STATUS_CHANGED: CardNotificationPayload & { fromColumn: string; toColumn: string };
  COMMENT_MENTIONED: CardNotificationPayload & { commentExcerpt: string };
  BOARD_INVITED: BaseNotificationPayload & { role: BoardMemberRole; invitationToken: string };
  INVITATION_ACCEPTED: BaseNotificationPayload & { role: BoardMemberRole };
  MEMBER_ROLE_CHANGED: BaseNotificationPayload & { oldRole: BoardMemberRole; newRole: BoardMemberRole };
  CARD_DUE_SOON: CardNotificationPayload & { dueDate: string };
  CARD_OVERDUE: CardNotificationPayload & { dueDate: string; daysOverdue: number };
}

export type NotificationPayload = NotificationPayloadMap[NotificationType];
```

Key bắt buộc theo type (FE dựa vào đây để viết `notification-text.tsx`):

| Type | Key bắt buộc trong `payload` | Cột id kèm theo |
| --- | --- | --- |
| `CARD_ASSIGNED` | `boardTitle, boardCode, cardCode, cardTitle, actorDisplayName` | `boardId, cardId` |
| `CARD_UPDATED` | + `changedFields: string[]` | `boardId, cardId` |
| `CARD_STATUS_CHANGED` | + `fromColumn, toColumn` | `boardId, cardId` |
| `COMMENT_MENTIONED` | + `commentExcerpt` | `boardId, cardId, commentId` |
| `BOARD_INVITED` | `boardTitle, boardCode, role, invitationToken, actorDisplayName` | `boardId, invitationId` |
| `INVITATION_ACCEPTED` | `boardTitle, boardCode, role, actorDisplayName` | `boardId, invitationId` |
| `MEMBER_ROLE_CHANGED` | `boardTitle, boardCode, oldRole, newRole, actorDisplayName` | `boardId` |
| `CARD_DUE_SOON` | `boardTitle, boardCode, cardCode, cardTitle, dueDate` | `boardId, cardId` |
| `CARD_OVERDUE` | + `daysOverdue` | `boardId, cardId` |

`invitationToken` được lưu vì người nhận chính là invitee (đã được `GET /v1/me/invitations` trả token). Nếu lời mời bị resend (token mới) thì link cũ vô hiệu; trang `/invitations/[token]` hiện đã xử lý token không hợp lệ. Resend **không** emit lại `invitation.created`.

`NotificationDto` (response REST và payload socket `notification.new`):

```ts
export class NotificationActorDto { id: number; displayName: string; avatar: string | null; }

export class NotificationResponseDto {
  id: number;
  type: NotificationType;
  actor: NotificationActorDto | null;
  boardId: number | null;
  cardId: number | null;
  commentId: number | null;
  invitationId: number | null;
  payload: NotificationPayload;
  readAt: string | null;   // ISO 8601
  createdAt: string;       // ISO 8601
}
```

Repository select dùng chung: `notificationSelect = { id, recipientUserId, actorUserId, type, boardId, cardId, commentId, invitationId, payload, readAt, emailSentAt, createdAt, actor: { select: { id, displayName, avatar } } } satisfies Prisma.NotificationSelect`. `NotificationRecord = Prisma.NotificationGetPayload<{ select: typeof notificationSelect }>`. Service map bằng `toResponse(record)`; `recipientUserId` và `emailSentAt` **không** ra ngoài DTO.

Cursor (file `cursor.codec.ts`):

- `encodeCursor({ createdAt: Date, id: number }) = Buffer.from(\`${createdAt.toISOString()}|${id}\`).toString('base64url')`.
- `decodeCursor(raw: string)`: base64url → split `|` → `createdAt` phải là ISO hợp lệ, `id` là số nguyên dương; sai → `BusinessException(ErrorCode.NOTIFICATION_INVALID_CURSOR, HttpStatus.BAD_REQUEST)`.
- Sắp xếp `orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]`; điều kiện trang tiếp: `OR: [{ createdAt: { lt } }, { createdAt: { equals }, id: { lt } }]`; lấy `take: limit + 1`, nếu dư 1 thì `nextCursor = encodeCursor(items[limit - 1])`, ngược lại `null`.

### 4.5 REST endpoints

Route thực tế = `http://localhost:8017/api/v1/...` (env `API_PREFIX=api/v1`; docs viết tắt `/v1/...`). Controller: `notifications.controller.ts` với `@Controller('me/notifications')` (5 endpoint, phần 04) và `notification-preferences.controller.ts` với `@Controller('me/notification-preferences')` (2 endpoint, phần 08). Cả hai dùng `@CurrentUser() user: JwtPayload`, không nhận `userId` từ client. `JwtAuthGuard` global áp dụng; token hết hạn → 410 (FE tự refresh).

`ResponseInterceptor` global: object có `items: []` + `total: number` → giữ nguyên (không cắt field thừa); object khác → bọc `{ item: ... }`. FE `unwrapItem()` bóc `{ item }`. Cột "Service trả" là giá trị handler return; "Body thực tế" là thứ FE nhận.

| # | Method + path | Query / body | Service trả | Body thực tế FE nhận | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | `GET /v1/me/notifications` | `cursor?: string`, `limit?: number` (mặc định 20, min 1, max 50), `unreadOnly?: boolean` (mặc định false), `boardId?: number` | `{ items: NotificationDto[], total, nextCursor, unreadCount }` | **giữ nguyên** (đi nhánh paginated nhờ `total`) → FE nhận `{ items, total, nextCursor, unreadCount }` | 200 |
| 2 | `GET /v1/me/notifications/unread-count` | — | `{ unreadCount: number }` | `{ item: { unreadCount } }` → sau `unwrapItem`: `{ unreadCount }` | 200 |
| 3 | `PATCH /v1/me/notifications/:id/read` | — | `NotificationDto` (idempotent) | `{ item: NotificationDto }` → `NotificationDto` | 200 |
| 4 | `POST /v1/me/notifications/read-all` | body `{ boardId?: number }` | `{ updated: number, unreadCount: number }` | `{ item: {...} }` → `{ updated, unreadCount }` | 200 (`@HttpCode(HttpStatus.OK)`) |
| 5 | `DELETE /v1/me/notifications/:id` | — | `{ deleted: true, unreadCount: number }` (soft delete) | `{ item: {...} }` → `{ deleted, unreadCount }` | 200 |
| 6 | `GET /v1/me/notification-preferences` | — | `{ items: PreferenceItem[], total }` (đủ mọi cặp type × channel hợp lệ, đã merge default) | giữ nguyên | 200 |
| 7 | `PUT /v1/me/notification-preferences` | body `{ items: PreferenceItem[] }` (1..17 phần tử, không trùng cặp) | như GET | giữ nguyên | 200 |

Ngữ nghĩa:

- `total` (endpoint 1) = số notification chưa xóa của user khớp filter (`unreadOnly`, `boardId`). `unreadCount` luôn là **tổng chưa đọc toàn cục** (không theo board) để badge đồng bộ.
- `unreadCount` = `COUNT(*) WHERE recipient_user_id = ? AND read_at IS NULL AND deleted_at IS NULL`.
- `list` và `unreadCount` **không** lọc theo `card.deletedAt` / `board.deletedAt` (D34): thông báo là bản ghi lịch sử, payload đã snapshot đủ để render. Hai truy vấn phải giống nhau ở điểm này để `total` và badge không lệch. FE điều hướng tới card/board đã xóa thì nhận 404 và toast, không crash.
- Endpoint 3: không tìm thấy **hoặc thuộc user khác hoặc đã soft delete** → 404 `NOTIFICATION_NOT_FOUND` (không trả 403 để tránh lộ tồn tại). Đã đọc rồi → trả nguyên, không đổi `readAt`.
- Endpoint 4: `updateMany({ where: { recipientUserId, readAt: null, deletedAt: null, boardId? }, data: { readAt: now } })`; `unreadCount` trả sau khi update (có thể > 0 khi truyền `boardId`).
- Endpoint 5: `deletedAt = now()`; 404 như endpoint 3. Xóa lại dòng đã xóa → **404, không idempotent**; FE bỏ dòng khỏi cache im lặng, không toast lỗi cho nhánh này.
- Endpoint 6/7: `PreferenceItem = { type: NotificationType; channel: NotificationChannel; enabled: boolean }`. Cặp `(BOARD_INVITED, EMAIL)` **không tồn tại** (email lời mời đã do `InvitationsService` gửi) → GET không trả, PUT gửi lên → 400 `NOTIFICATION_PREFERENCE_INVALID`. Vậy GET trả đúng 17 item.
- Mọi endpoint: `id` qua `@Param('id', ParseIntPipe)`; DTO dùng `class-validator` với `whitelist + forbidNonWhitelisted` (field lạ → 400).

Boolean từ query string (chưa có tiền lệ trong repo, `enableImplicitConversion` không bật):

```ts
@IsOptional()
@Transform(({ value }) => value === true || value === 'true' || value === '1')
@IsBoolean()
unreadOnly = false;
```

Giữ nguyên transform **lenient** này (D35): mọi giá trị lạ (`TRUE`, `yes`, chuỗi rỗng) → `false`, không trả 400. Khác với `limit`/`boardId` sai → 400, nhưng đổi sang strict sẽ kéo theo 04 và 06 viết lại; FE luôn gửi `'true'`/`'false'` nên nhánh lạ chỉ xảy ra khi gọi tay.

Preferences (`notification.constants.ts`):

```ts
export const DEFAULT_PREFERENCES: Record<NotificationType, Record<NotificationChannel, boolean>> = {
  CARD_ASSIGNED:       { IN_APP: true, EMAIL: false },
  CARD_UPDATED:        { IN_APP: true, EMAIL: false },
  CARD_STATUS_CHANGED: { IN_APP: true, EMAIL: false },
  COMMENT_MENTIONED:   { IN_APP: true, EMAIL: true },
  BOARD_INVITED:       { IN_APP: true, EMAIL: false }, // EMAIL không hỗ trợ, xem EMAIL_UNSUPPORTED_TYPES
  INVITATION_ACCEPTED: { IN_APP: true, EMAIL: false },
  MEMBER_ROLE_CHANGED: { IN_APP: true, EMAIL: false },
  CARD_DUE_SOON:       { IN_APP: true, EMAIL: false },
  CARD_OVERDUE:        { IN_APP: true, EMAIL: false },
};
export const EMAIL_UNSUPPORTED_TYPES: NotificationType[] = ['BOARD_INVITED'];
/** gửi mail ngay khi tạo; các type EMAIL bật còn lại đi digest hằng ngày */
export const EMAIL_IMMEDIATE_TYPES: NotificationType[] = ['COMMENT_MENTIONED'];
```

`isEnabled(userId, type, channel) = row?.enabled ?? DEFAULT_PREFERENCES[type][channel]`. Bảng chỉ lưu dòng do PUT tạo (upsert theo `userId_type_channel`), không có dòng = default.

ErrorCode mới (thêm cả `ErrorCode` enum và `ERROR_MESSAGES`, Record exhaustive nên thiếu là lỗi compile):

```ts
// src/common/exceptions/error-code.ts — nhóm mới
// Notification
NOTIFICATION_NOT_FOUND = 'NOTIFICATION_NOT_FOUND',
NOTIFICATION_INVALID_CURSOR = 'NOTIFICATION_INVALID_CURSOR',
NOTIFICATION_PREFERENCE_INVALID = 'NOTIFICATION_PREFERENCE_INVALID',

// src/common/constants/error-code.constant.ts
[ErrorCode.NOTIFICATION_NOT_FOUND]: 'Notification not found',
[ErrorCode.NOTIFICATION_INVALID_CURSOR]: 'Notification cursor is invalid',
[ErrorCode.NOTIFICATION_PREFERENCE_INVALID]: 'Notification preference item is invalid',
```

Docs API: `BE/docs/api/notifications.md` theo `docs/api/README.md` (mỗi endpoint `## METHOD /v1/path` với đủ `### Summary / Auth / Request / Success Response / Error Responses / FE Integration`). **Chỉ dùng camelCase**, không nhắc tên cột DB (`recipient_user_id`, `board_id`...) vì script check coi `_id` là lỗi. Kiểm tra: `python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py /home/hiunt/Documents/Hiu/Backlog/BE/docs/api`. Swagger: `decorators/notifications-swagger.decorator.ts` theo pattern `me-swagger.decorator.ts` (`authDocs` + `ApiItemResponse`/`ApiListResponse`).

### 4.6 Socket.IO

| Thuộc tính | Giá trị |
| --- | --- |
| Server | Gắn vào cùng HTTP server/port của Nest (adapter mặc định `@nestjs/platform-socket.io`). **Không** chịu `setGlobalPrefix` |
| URL client | `\`${new URL(API_ROOT).origin}/notifications\`` → dev `http://localhost:8017/notifications`. **Không phải** `http://localhost:8017/api/notifications` (phần sau host bị socket.io-client hiểu là namespace) |
| Namespace | `/notifications` (`SOCKET_NAMESPACE`) |
| Path | `/socket.io` (env `SOCKET_PATH`, FE `NEXT_PUBLIC_SOCKET_PATH`) |
| CORS + path | `{ origin: app.corsOrigins (dev rỗng → true), credentials: true }` và `path` đặt trong `SocketIoAdapter.createIOServer` (`socket/socket-io.adapter.ts`, gắn bằng `app.useWebSocketAdapter` trong `main.ts`), **không** trong decorator; decorator chỉ còn `{ namespace: SOCKET_NAMESPACE }`. Lý do: decorator được đánh giá trước khi `.env` nạp xong nên không đọc được config (D38) |
| Transports | client `['websocket', 'polling']`, `withCredentials: true`, `autoConnect: false` |
| Auth handshake | Thứ tự server thử: (1) cookie `accessToken` từ `handshake.headers.cookie` (parse bằng package `cookie`); (2) `handshake.auth.token`; (3) header `Authorization: Bearer`. Verify `jwtService.verifyAsync(token, { secret: config.getOrThrow('jwt.accessSecret') })` → `usersService.findByIdForAuth(userId)` phải tồn tại và `isActive`. Thành công → `socket.data.user = { userId, email, exp }`, `socket.join(userRoom(userId))` |
| Vị trí verify | Middleware namespace đăng ký trong `afterInit(server)`: `server.use((socket, next) => ...)`; lỗi → `next(new Error(code))` → client nhận `connect_error` với `err.message === code` |
| Mã lỗi handshake (`connect_error.message`) | `UNAUTHORIZED` (không có/sai token), `TOKEN_EXPIRED` (hết hạn), `USER_INACTIVE`, `TOO_MANY_CONNECTIONS` (vượt `SOCKET_MAX_SOCKETS_PER_USER`), `SERVER_ERROR` (lỗi hạ tầng lúc handshake: DB down, thiếu secret — D39) |
| Room | `user:{userId}` (`userRoom(userId)`) |
| Server → client `notification.new` | `NotificationResponseDto` |
| Server → client `notification.unread-count` | `{ unreadCount: number }` — gửi sau mọi thay đổi (tạo, markRead, readAll, delete) để mọi tab đồng bộ |
| Server → client `notification.session` | `{ reason: 'TOKEN_EXPIRED' \| 'LOGGED_OUT' \| 'PASSWORD_CHANGED' }` — gửi ngay trước khi server `socket.disconnect(true)` |
| Server → client `board.member-removed` | `{ boardId: number; boardTitle: string }` — gateway `@OnEvent('board.member-removed')` emit tới room `user:{targetUserId}`, **không** ngắt socket (user vẫn đăng nhập). FE đang ở `/project/{boardId}` → `window.location.replace('/403')`; tab khác → invalidate `['dashboard-boards']`/`['boards']` để danh sách không còn board đó |
| Client → server | **không có** trong bộ plan này |
| Hết hạn token giữa phiên | Sau handshake, server đặt `setTimeout((exp*1000) - now)` → emit `notification.session { reason: 'TOKEN_EXPIRED' }` rồi disconnect; clear timer khi socket disconnect |
| Logout / đổi mật khẩu | Gateway `@OnEvent('user.session-ended')` → emit `notification.session { reason }` tới room rồi `server.in(room).disconnectSockets(true)`. `AuthService.logout` chỉ emit khi `RefreshTokenRepository.revokeByHash` thực sự revoke một session — chữ ký đổi thành `Promise<{ userId: number } \| null>`; logout không kèm cookie refresh → không emit (D40) |
| FE xử lý | `connect_error` `TOKEN_EXPIRED` hoặc `notification.session` `TOKEN_EXPIRED` → gọi `GET /v1/auth/refresh_token` (dedupe) rồi `socket.connect()`; `SERVER_ERROR` → thử lại 1 lần sau 5–10 giây hoặc khi tab focus; `UNAUTHORIZED`/`USER_INACTIVE`/refresh lỗi → `socket.disconnect()` và không reconnect (tránh storm); `LOGGED_OUT`/`PASSWORD_CHANGED` → không reconnect; `reconnect` → `invalidateQueries(['notifications'])` |
| Giới hạn | `SOCKET_MAX_SOCKETS_PER_USER` (mặc định 10) đếm `server.in(room).fetchSockets()`; socket.io-client reconnect mặc định (backoff 1s→5s) |
| Log | connect/disconnect ở mức `log` kèm `userId`, `socket.id`, reason; lỗi auth ở mức `warn` |
| Scale | phần 10: `@socket.io/redis-adapter` với 2 client node-redis (`RedisService` phải expose `duplicate()`), bật bằng `SOCKET_REDIS_ADAPTER_ENABLED=true` |

Hằng số BE (`notification.constants.ts`):

```ts
export const SOCKET_NAMESPACE = '/notifications';
export const SOCKET_EVENTS = {
  NEW: 'notification.new',
  UNREAD_COUNT: 'notification.unread-count',
  SESSION: 'notification.session',
  BOARD_MEMBER_REMOVED: 'board.member-removed',
} as const;
export const SOCKET_AUTH_ERRORS = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  USER_INACTIVE: 'USER_INACTIVE',
  TOO_MANY_CONNECTIONS: 'TOO_MANY_CONNECTIONS',
  SERVER_ERROR: 'SERVER_ERROR',
} as const;
export const userRoom = (userId: number): string => `user:${userId}`;
```

Cookie: dev FE `:3000` và BE `:8017` cùng site `localhost` (cookie không phân biệt port) nên cookie `SameSite=Lax` đi kèm handshake. Prod khác domain đã có `SameSite=None; Secure`; nếu trình duyệt chặn third-party cookie thì FE truyền `auth: { token }` (token có trong body login/refresh, đang lưu ở Redux `currentUser.accessToken`; phần 06 cập nhật token này khi refresh). Server ưu tiên cookie vì luôn mới nhất.

Giới hạn đã chấp nhận của việc cập nhật token (D41): phần 06 chỉ cập nhật `currentUser.accessToken` ở **nhánh socket tự refresh**, không làm ở nhánh axios bắt 410 (tránh vòng import `authorizeAxios` ↔ store). Hệ quả: sau một refresh do REST kích hoạt, socket vẫn dùng cookie (luôn mới) nên không ảnh hưởng Phase 1; chỉ môi trường chặn third-party cookie mới cần token mới, và ở đó socket tự refresh.

### 4.7 Port nội bộ và token DI

File `BE/src/modules/notifications/ports/`:

```ts
// ports/notification-publisher.port.ts
export const NOTIFICATION_PUBLISHER = Symbol('NOTIFICATION_PUBLISHER');
export interface NotificationPublisher {
  publishNew(recipientUserId: number, notification: NotificationResponseDto): Promise<void>;
  publishUnreadCount(recipientUserId: number, unreadCount: number): Promise<void>;
  disconnectUser(userId: number, reason: SessionEndReason): Promise<void>;
}

// ports/email-notifier.port.ts
export const EMAIL_NOTIFIER = Symbol('EMAIL_NOTIFIER');
export interface EmailNotifier {
  /** quyết định gửi ngay / để digest / bỏ qua theo preference EMAIL; không throw */
  notify(notification: NotificationRecord): Promise<void>;
}
```

| Token | Phần 03 | Thay ở | Implementation |
| --- | --- | --- | --- |
| `NOTIFICATION_PUBLISHER` | `NoopNotificationPublisher` (`ports/noop-notification-publisher.ts`, chỉ `logger.debug`) | 05 | `{ provide: NOTIFICATION_PUBLISHER, useExisting: NotificationsGateway }` |
| `EMAIL_NOTIFIER` | `NoopEmailNotifier` (`ports/noop-email-notifier.ts`) | 08 | `{ provide: EMAIL_NOTIFIER, useClass: BullEmailNotifier }` (`jobs/bull-email-notifier.ts`, `@InjectQueue(NOTIFICATION_EMAIL_QUEUE)`) |
| `EMAIL_PROVIDER` (đã có, `src/providers/brevo.provider.ts`) | — | 08 | provide lại `{ provide: EMAIL_PROVIDER, useClass: BrevoEmailProvider }` trong `NotificationsModule` như `InvitationsModule` đang làm; e2e override |

`NotificationsService.dispatch(command: DispatchCommand): Promise<void>`:

```ts
export interface DispatchCommand<T extends NotificationType = NotificationType> {
  type: T;
  actorUserId: number | null;
  boardId: number | null;
  cardId?: number | null;
  commentId?: number | null;
  invitationId?: number | null;
  /** đã qua RecipientsResolver: loại actor, dedupe, lọc member/active */
  candidateUserIds: number[];
  payload: NotificationPayloadMap[T];
}
```

Luồng: lọc preference `IN_APP` → `notificationsRepository.createManyAndReturn(rows)` (Prisma 6.19 trên Postgres, kèm `select: notificationSelect`) → với mỗi record: `publisher.publishNew(...)`, `publisher.publishUnreadCount(userId, await countUnread(userId))`, `emailNotifier.notify(record)`; mỗi bước bọc try/catch riêng. `markRead/markAllRead/softDelete` cũng gọi `publishUnreadCount` sau khi ghi. Sau khi publish xong, `dispatch()` ghi 1 dòng `logger.debug` dạng `dispatch type=<T> recipients=<n> ms=<t>` (chỉ id/type/số đếm, **không** ghi payload) — phần 11 dùng dòng này đo độ trễ, phần 10 dùng cho vận hành (D45).

Chữ ký chốt giữa 03 và 04 (D42), để hai phần không viết lệch:

```ts
// repositories/notifications.repository.ts — phần 03
findPage(userId: number, params: { after?: NotificationCursor; limit: number; unreadOnly: boolean; boardId?: number }): Promise<{ items: NotificationRecord[]; total: number }>;
// notifications.service.ts — khung ở 03, hoàn thiện ở 04 (gọi decodeCursor/encodeCursor)
list(userId: number, query: ListNotificationsQueryDto): Promise<NotificationListResponseDto>;
```

`findPage` nhận cursor **đã decode**; việc decode/encode và lỗi `NOTIFICATION_INVALID_CURSOR` thuộc service (04). `NotificationActorDto`, `NotificationResponseDto` và hàm `toResponse` sinh ở **03** (vì `dispatch()` và `publishNew` đã cần DTO); 04 chỉ thêm `@ApiProperty` và các response DTO bọc ngoài.

### 4.8 Tên file, queue, job, env, i18n

#### BE (`BE/src`)

```txt
src/modules/notifications/
  notifications.module.ts                       # 03 (05, 08, 10 sửa providers/imports)
  notifications.module.spec.ts                  # 05 (08, 10 bổ sung: kiểm provider được thay đúng)
  notifications.controller.ts                   # 04  @Controller('me/notifications')
  notification-preferences.controller.ts        # 08  @Controller('me/notification-preferences')
  notifications.service.ts                      # 03  dispatch, list, markRead, markAllRead, remove, unreadCount
  notifications.service.spec.ts                 # 03
  notification-preferences.service.ts           # 08  getMerged, update
  notifications.listener.ts                     # 03  @OnEvent cho từng event (08 thêm mention/role, 10 thêm due)
  notifications.listener.spec.ts                # 03
  notifications.gateway.ts                      # 05  @WebSocketGateway({ namespace: SOCKET_NAMESPACE }) — cors/path nằm ở adapter
  notifications.gateway.spec.ts                 # 05
  notification-metrics.service.ts               # 10  số liệu queue + socket cho GET /v1/status
  recipients.resolver.ts                        # 03
  recipients.resolver.spec.ts                   # 03
  notification-events.ts                        # 02  (mục 4.2) + NOTIFICATION_EVENT_EMITTER_OPTIONS, emitNotificationEvent
  notification-events.spec.ts                   # 02
  notification-payload.types.ts                 # 03  (mục 4.4)
  notification.constants.ts                     # 03  DEFAULT_PREFERENCES, EMAIL_*_TYPES, SOCKET_*, userRoom, queue/job names
                                                # 08 thêm: NOTIFICATION_JOB_DEFAULT_OPTIONS, EMAIL_DIGEST_SCHEDULER_ID,
                                                #   EMAIL_DIGEST_WINDOW_HOURS=24, EMAIL_DIGEST_MAX_ITEMS=50, EMAIL_DIGEST_TYPES,
                                                #   EMAIL_ENQUEUE_TIMEOUT_MS=2000, MENTION_MAX_PER_COMMENT=20, PREFERENCE_PAIR_COUNT,
                                                #   emailSendJobId(), normalizeUserCode(), isUnsupportedPair()
                                                # 10 thêm: DUE_SOON_WINDOW_DAYS=1, OVERDUE_REMIND_EVERY_DAYS=3,
                                                #   OVERDUE_REMIND_MAX_DAYS=30, OVERDUE_MANAGER_ROLES=[ADMIN,PM], DUE_CARDS_BATCH_SIZE=500,
                                                #   CLEANUP_BATCH_SIZE=1000, CLEANUP_MAX_BATCHES=200, CLEANUP_BATCH_PAUSE_MS=50,
                                                #   QUEUE_METRICS_TIMEOUT_MS=1500, BULL_BOARD_ROUTE='/queues'
  cursor.codec.ts                               # 04
  cursor.codec.spec.ts                          # 04
  socket/socket-io.adapter.ts                   # 05  createIOServer: cors + path; gắn bằng app.useWebSocketAdapter trong main.ts
  socket/socket-io.adapter.spec.ts              # 05
  socket/redis-io.adapter.ts                    # 10  @socket.io/redis-adapter, bật bằng SOCKET_REDIS_ADAPTER_ENABLED
  socket/ws-auth.service.ts                     # 05  extractToken(handshake) + verify (không đặt trong src/common để tránh threshold 90/85)
  socket/ws-auth.service.spec.ts                # 05
  ports/notification-publisher.port.ts          # 03
  ports/email-notifier.port.ts                  # 03
  ports/noop-notification-publisher.ts          # 03
  ports/noop-email-notifier.ts                  # 03
  dto/notification.dto.ts                       # 04  ListNotificationsQueryDto, MarkAllReadDto
  dto/notification.dto.spec.ts                  # 04
  dto/notification-response.dto.ts              # 03  NotificationActorDto, NotificationResponseDto, toResponse (dispatch/publishNew cần)
                                                # 04  thêm @ApiProperty + NotificationListResponseDto, UnreadCountResponseDto,
                                                #     MarkAllReadResponseDto, DeleteNotificationResponseDto
  dto/notification-preference.dto.ts            # 08  PreferenceItemDto, UpdatePreferencesDto, PreferencesResponseDto
  dto/notification-metrics.dto.ts               # 10
  decorators/notifications-swagger.decorator.ts # 04 (08 thêm preferences)
  repositories/notifications.repository.ts      # 03  notificationSelect, createManyAndReturn, findPage(userId, { after?, limit, unreadOnly, boardId }),
                                                #     countUnread, findOwnedById, markRead, markAllRead, softDelete
                                                # 08: markEmailSent, findUnreadForDigest, findByIdForEmail, notificationEmailSelect/NotificationEmailRecord
                                                # 10: hardDeleteReadOlderThan, findCardIdsNotifiedSince
  repositories/notifications.repository.spec.ts # 03
  repositories/notification-preferences.repository.ts   # 03 (đọc) / 08 (upsertMany, findByUsers)
  repositories/notification-context.repository.ts       # 03  findBoardContext, findCardContext, findColumnTitles, findActorSnapshot,
                                                        #     findActiveMembers(boardId, userIds), findActiveMembersByRole,
                                                        #     findCommenterUserIds, findActiveUsersByUserCodes
                                                        # 10: dueCardSelect, findDueCardsBatch, findLastColumnIdByBoard
  jobs/bull-email-notifier.ts                   # 08
  jobs/notification-email.processor.ts          # 08  @Processor(NOTIFICATION_EMAIL_QUEUE) jobs send/digest
  jobs/notification-cron.processor.ts           # 10  @Processor(NOTIFICATION_CRON_QUEUE) jobs due-soon/overdue/cleanup
  jobs/notification-cron.scheduler.ts           # 10  upsertJobScheduler cho due-soon/overdue/cleanup trong onApplicationBootstrap
  jobs/due-date.util.ts                         # 10
  jobs/due-date-reminder.service.ts             # 10
  jobs/notification-cleanup.service.ts          # 10
  jobs/bull-board.setup.ts                      # 10  import động @bull-board/api + /express, mount /queues
  templates/notification-email.template.ts      # 08  renderEmail(input: EmailRenderInput, ctx: EmailRenderContext, locale = 'vi') → { subject, html };
                                                #     renderDigestEmail(inputs, ctx, locale), escapeHtml, buildNotificationLink
src/config/socket.config.ts                     # 05  registerAs('socket', ...)
src/config/notification.config.ts               # 08  registerAs('notification', ...)
src/config/notification.config.spec.ts          # 08
src/common/utils/cors.util.ts                   # 05 (+ .spec.ts)  dùng chung cho HTTP và socket adapter
src/main.ts                                     # 05 sửa  app.useWebSocketAdapter(new SocketIoAdapter(...)); 10 sửa: mount Bull Board
src/database/seed/seed.ts                       # 01 sửa
src/database/seed/qa/qa-prisma.ts               # 11
src/database/seed/qa/qa-users.ts                # 11
src/database/seed/qa/reset-demo.ts              # 11
src/database/seed/qa/seed-fanout.ts             # 11
src/database/seed/qa/seed-bulk-notifications.ts # 11
src/common/exceptions/error-code.ts             # 04 sửa
src/common/constants/error-code.constant.ts     # 04 sửa
src/modules/comments/comments.utils.ts          # 02 (+ .spec.ts)  excerpt + parse mention, tách khỏi service để test
test/e2e/db-reset.helper.ts                     # 01 sửa
test/e2e/create-app.ts                          # 05 sửa  dùng cùng adapter với main.ts
test/e2e/global-setup.ts, global-teardown.ts    # 08 sửa  thêm container Redis (D26)
test/jest-e2e.json                              # 02 sửa  transformIgnorePatterns cho package ESM-only
test/e2e/notifications.e2e-spec.ts              # 04
test/e2e/notifications-socket.e2e-spec.ts       # 05
test/e2e/notification-preferences.e2e-spec.ts   # 08
test/factories/notification.factory.ts          # 03
scripts/socket-smoke.mjs                        # 05 (tùy chọn)
scripts/notification-latency.mjs                # 11
scripts/notification-security.sh                # 11
package.json                                    # 02 sửa (transformIgnorePatterns), 11 sửa (npm script demo:*)
docs/api/notifications.md                       # 04 (08, 10 bổ sung)
docs/api/status.md                              # 10 sửa  GET /v1/status trả thêm notifications
docs/ops/notifications-runbook.md               # 10
docs/dbdiagram.dbml                             # 01 sửa
TEST_SUITES.md, docs/testing/README.md          # 11 sửa  thêm mục notification
```

Xóa: `src/shared/queue/queue.module.ts`, `src/shared/queue/queue.service.ts` (dead code) ở phần 08.

#### Queue và job (BullMQ)

```ts
export const NOTIFICATION_EMAIL_QUEUE = 'notification-email';
export const NOTIFICATION_CRON_QUEUE = 'notification-cron';
export const NOTIFICATION_JOBS = {
  EMAIL_SEND: 'send',          // data: { notificationId: number }; jobId `send:${notificationId}` (idempotent)
  EMAIL_DIGEST: 'digest',      // repeatable theo NOTIFICATION_DIGEST_CRON; data: {}
  DUE_SOON: 'due-soon',        // repeatable theo NOTIFICATION_DUE_CRON
  OVERDUE: 'overdue',          // repeatable theo NOTIFICATION_DUE_CRON
  CLEANUP: 'cleanup',          // repeatable theo NOTIFICATION_CLEANUP_CRON
} as const;
```

Job option mặc định (`NOTIFICATION_JOB_DEFAULT_OPTIONS`): `attempts: 3`, `backoff: { type: 'exponential', delay: 5000 }`, `removeOnComplete: 100`, `removeOnFail: 1000`.

Processor khai báo `@Processor(QUEUE, { autorun: false })` và gọi `this.worker.run()` trong **`onApplicationBootstrap`** khi `notification.workerEnabled` (D43). Không dùng `onModuleInit`: getter `WorkerHost.worker` ném lỗi trước khi `BullExplorer.onModuleInit` tạo worker — đã xác minh trên `@nestjs/bullmq@12.0.0`. Áp dụng cho cả processor email (08) và cron (10). Process chỉ chạy API vẫn tạo Worker rảnh vì `autorun: false`; chấp nhận (D25).

Job lặp lại đăng ký bằng `Queue.upsertJobScheduler(schedulerId, { pattern, tz }, { name, data })`, **không** dùng `queue.add(..., { repeat })` (D43): `digest` trong `NotificationEmailScheduler` (08), `due-soon` / `overdue` / `cleanup` trong `NotificationCronScheduler.onApplicationBootstrap` (10), `schedulerId` = tên job. Chỉ process có `workerEnabled` mới đăng ký; `notification.emailEnabled = false` → `removeJobScheduler(EMAIL_DIGEST_SCHEDULER_ID)`.

#### Env var mới

```txt
# Socket (phần 05, 10)
SOCKET_PATH=/socket.io
SOCKET_MAX_SOCKETS_PER_USER=10
SOCKET_REDIS_ADAPTER_ENABLED=false

# Notification (phần 08, 10)
NOTIFICATION_EMAIL_ENABLED=true
NOTIFICATION_WORKER_ENABLED=true
NOTIFICATION_DIGEST_CRON=0 8 * * *
NOTIFICATION_DUE_CRON=0 8 * * *
NOTIFICATION_CLEANUP_CRON=0 3 * * 0
NOTIFICATION_CRON_TIMEZONE=Asia/Ho_Chi_Minh
NOTIFICATION_RETENTION_DAYS=90
BULL_BOARD_ENABLED=false
```

`.env.example` ghi comment cho `NOTIFICATION_WORKER_ENABLED`: mặc định `true` = worker chạy chung process API; đặt `false` cho instance chỉ phục vụ HTTP khi tách worker. Bull Board mount tại `/queues` (ngoài `API_PREFIX`), chỉ bật khi `BULL_BOARD_ENABLED=true` và luôn kiểm `accessToken` qua cookie hoặc Bearer; production để `false`.

Mỗi key: thêm vào `.env.example`, `src/config/validation.config.ts` (Joi, có default, không `required`), `registerAs` tương ứng (`socket.path`, `socket.maxSocketsPerUser`, `socket.redisAdapterEnabled`, `notification.emailEnabled`, `notification.workerEnabled`, `notification.digestCron`, `notification.dueCron`, `notification.cleanupCron`, `notification.cronTimezone`, `notification.retentionDays`, `notification.bullBoardEnabled`), export trong `src/config/index.ts`, thêm vào `load` của `ConfigModule`, và `environment` của service `api` trong `docker-compose.yml`. Redis dùng lại `redis.host`/`redis.port`. `ConfigKey` enum: thêm key tùy chọn (`SOCKET_PATH = 'socket.path'`...), không bắt buộc dùng.

FE env (tùy chọn, không có file `.env` trong repo): `NEXT_PUBLIC_SOCKET_URL` (mặc định `new URL(API_ROOT).origin`), `NEXT_PUBLIC_SOCKET_PATH` (mặc định `/socket.io`), `NEXT_PUBLIC_NOTIFICATION_POLL_MS` (mặc định `0` = tắt; > 0 thì `useUnreadCount` nhận `refetchInterval` — dự phòng khi demo hoặc môi trường không mở được WebSocket). Khi demo FE ở cổng khác, thêm cổng đó vào `CORS_ORIGINS` của BE (ví dụ `http://localhost:3001`).

#### FE (`FE/`)

```txt
config/enum.ts                                   # 06  enum NotificationType, NotificationChannel (value UPPER_CASE = Prisma),
                                                 #     NotificationSessionReason (mirror SessionEndReason BE, theo rule enum-usage)
config/interface.ts                              # 06  NotificationActor, Notification, NotificationPayload, NotificationPayloadMap,
                                                 #     NotificationOf<T>, NotificationListParams, NotificationListFilter,
                                                 #     NotificationListResponse, UnreadCountResponse, MarkAllReadRequest,
                                                 #     MarkAllReadResponse, DeleteNotificationResponse, NotificationSessionEvent;
                                                 #     RefreshTokenResponse thêm refreshToken?: string (BE thực trả)
                                                 # 09: NotificationPreferenceItem, NotificationPreferencesResponse, UpdatePreferencesRequest
lib/apis/notification.ts                         # 06  NotificationService.getList(filter)/getUnreadCount/markRead/markAllRead/remove; 09: getPreferences/updatePreferences
lib/socket.ts                                    # 06  getNotificationSocket() singleton (luôn trả cùng instance, không tái tạo),
                                                 #     disconnectNotificationSocket(), NOTIFICATION_SOCKET_EVENTS = { NEW, UNREAD_COUNT, SESSION },
                                                 #     SOCKET_AUTH_ERRORS (as const, mirror BE mục 4.6)
utils/authorizeAxios.ts                          # 06 sửa  export refreshAccessToken(), dedupe bằng refreshTokenPromise
hooks/use-auth.ts                                # 06 sửa  logout: resetUser + disconnect socket + removeQueries(['notifications'])
hooks/use-notification.ts                        # 06  notificationQueryKeys, useNotifications (useInfiniteQuery), useUnreadCount, useMarkRead, useMarkAllRead, useRemoveNotification
hooks/use-notification-socket.ts                 # 06  useNotificationSocket()
hooks/use-notification-toast.ts                  # 07  useNotificationToast() — toast info, gộp 3 giây, bỏ qua khi đang mở đúng card
hooks/use-notification-preferences.ts            # 09  useNotificationPreferences() + preferenceKey, applyPreferenceItems, PREFERENCE_SAVE_DEBOUNCE_MS
hooks/use-mention-autocomplete.ts                # 09
components/shared/notifications/NotificationSocketBridge.tsx  # 06  gọi useNotificationSocket, mount trong ClientProviders dưới QueryClientProvider (07 thêm useNotificationToast)
components/layout/notification-bell.tsx          # 07  NotificationBell (thay nút Images.Alert trong header.tsx)
components/shared/notifications/NotificationList.tsx          # 07
components/shared/notifications/NotificationItem.tsx          # 07
components/shared/notifications/notification-text.tsx         # 07  getNotificationText(notification, t): ReactNode
components/shared/notifications/notification-link.ts          # 07  getNotificationHref(notification): string | null
components/ui/toast.tsx, hooks/use-toast.ts      # 07 sửa  thêm variant info (D29)
components/ui/skeletons.tsx                      # 07 sửa  NotificationListSkeleton
components/shared/system-comment-diff.tsx        # 07 sửa  export FIELD_LABEL_KEYS để notification-text dùng lại
app/(main)/notifications/page.tsx                # 07
app/(main)/settings/page.tsx                     # 09 sửa  thêm tab Thông báo
app/(main)/settings/NotificationsTab.tsx         # 09  (file anh em ProfileTab.tsx/PasswordTab.tsx; không dùng _components/)
components/shared/mention/mention.utils.ts       # 09  MENTION_REGEX giống BE, parseMentions, MentionCandidate, detectMentionQuery,
                                                 #     isInsideCode, insertMention, filterMentionCandidates, isMentionableUserCode, remarkMention
components/shared/mention/MentionText.tsx        # 09  render @userCode nổi bật trong react-markdown; export MentionMembersContext, MENTION_MARKDOWN_COMPONENTS
components/shared/mention/MentionSuggestions.tsx # 09
components/ui/markdown-editor.tsx                # 09 sửa: prop tùy chọn mentionCandidates?: MentionCandidate[], autocomplete @userCode
constant/markdown.ts                             # 09 sửa: remarkMention + class .mention
app/(main)/project/[projectId]/issues/[id]/comment-section.tsx, issues/[id]/page.tsx  # 09 sửa: truyền mentionCandidates, components
i18n/locales/vi.ts, i18n/locales/en.ts           # 07, 09
```

Query key FE:

```ts
export const notificationQueryKeys = {
  all: ['notifications'] as const,
  /** prefix để invalidate / getQueriesData mọi list bất kể filter */
  lists: () => ['notifications', 'list'] as const,
  list: (filter: NotificationListFilter) => ['notifications', 'list', filter] as const,
  unreadCount: () => ['notifications', 'unread-count'] as const,
  preferences: () => ['notifications', 'preferences'] as const,
};
```

Điều hướng theo type (route có thật của FE): card → `/project/${boardId}/issues/${cardId}`; board / role → `/project/${boardId}/issues`; `BOARD_INVITED` → `/invitations/${payload.invitationToken}` (fallback `/dashboard`); `INVITATION_ACCEPTED` → `/project/${boardId}/issues`. `markRead` trước, `router.push` sau.

#### Key i18n (thêm cả `vi.ts` và `en.ts`)

```txt
notifications.title                     # "Thông báo"
notifications.bellAriaLabel
notifications.tabs.all
notifications.tabs.unread
notifications.markAllRead
notifications.markRead
notifications.delete
notifications.viewAll
notifications.empty
notifications.emptyUnread
notifications.loadError
notifications.loadMore
notifications.unknownActor              # khi actor null
notifications.filter.board
notifications.filter.allBoards
notifications.toast.new                 # "{{text}}" (1 thông báo; text đã bắt đầu bằng tên actor nên không truyền {{actor}})
notifications.toast.newMany             # "Bạn có {{count}} thông báo mới"
notifications.text.CARD_ASSIGNED        # {{actor}} đã gán {{cardCode}} cho bạn
notifications.text.CARD_UPDATED         # {{actor}} đã cập nhật {{cardCode}} ({{fields}})
notifications.text.CARD_STATUS_CHANGED  # {{actor}} chuyển {{cardCode}} từ {{fromColumn}} sang {{toColumn}}
notifications.text.COMMENT_MENTIONED    # {{actor}} nhắc đến bạn trong {{cardCode}}: "{{excerpt}}"
notifications.text.BOARD_INVITED        # {{actor}} mời bạn vào board {{boardTitle}} với vai trò {{role}}
notifications.text.INVITATION_ACCEPTED  # {{actor}} đã chấp nhận lời mời vào board {{boardTitle}}
notifications.text.MEMBER_ROLE_CHANGED  # {{actor}} đổi vai trò của bạn trong {{boardTitle}} từ {{oldRole}} sang {{newRole}}
notifications.text.CARD_DUE_SOON        # {{cardCode}} đến hạn vào {{dueDate}}
notifications.text.CARD_OVERDUE         # {{cardCode}} đã quá hạn {{days}} ngày
accountSettings.tabs.notifications      # label tab trong /settings (theo pattern accountSettings.tabs.*)
settings.notifications.title
settings.notifications.description
settings.notifications.channel.IN_APP
settings.notifications.channel.EMAIL
settings.notifications.type.<TYPE>      # 10 key, tên hiển thị từng type
settings.notifications.notAvailable     # ô (BOARD_INVITED, EMAIL)
settings.notifications.toast.saved
settings.notifications.toast.failed
issueDetail.comments.mention.noResult   # autocomplete rỗng
```

Toast cho mutation (D47): `markRead`, `markAllRead`, `remove` **không** toast khi thành công (UI đổi ngay tại chỗ); lỗi đã được interceptor của `authorizeAxios` toast. Vì vậy không có key `notifications.toast.markAllReadSuccess` / `notifications.toast.deleted`. Riêng tab Thông báo trong `/settings` hiển thị `settings.notifications.toast.failed` dưới dạng **dòng inline** trong tab, không toast, để không trùng toast lỗi của interceptor.

Không làm trong bộ plan này (đã cân nhắc và bỏ): nút hành động trên toast (`notifications.toast.view`), hộp xác nhận khi xóa từng dòng (`notifications.deleteConfirm`).

Tên field trong `changedFields` dịch bằng map sẵn có của `system-comment-diff.tsx` (`FIELD_LABEL_KEYS` → `addIssue.label.*`); role dịch bằng `settings.members.roleOptions.*`. Thời gian tương đối dùng `dayjs` plugin `relativeTime` + locale theo `i18n.language` (lưu ý 3 file picker đang `dayjs.locale('ja')` toàn cục → gọi `dayjs(x).locale(lang).fromNow()` tường minh).

### 4.9 Package cần cài

Khớp `@nestjs/core 11.1.20`, Node 22 (Docker) / 24 (dev), tsconfig `module: commonjs`.

```bash
# BE — phần 02
npm i @nestjs/event-emitter@^12.0.1
# BE — phần 05
npm i @nestjs/websockets@11.1.20 @nestjs/platform-socket.io@11.1.20 socket.io@^4.8.3 cookie@^1.1.1
npm i -D socket.io-client@^4.8.4                    # e2e socket + scripts/socket-smoke.mjs
# BE — phần 08
npm i @nestjs/bullmq@^12.0.0 bullmq@^5.81.5
# BE — phần 10
npm i @socket.io/redis-adapter@^8.3.0
npm i -D @bull-board/api@^9.10.1 @bull-board/express@^9.10.1   # import động trong jobs/bull-board.setup.ts
# FE — phần 06
pnpm add socket.io-client@^4.8.4
# FE — phần 09
pnpm add mdast-util-find-and-replace@^3.0.2
pnpm add -D @types/mdast@^4.0.4
```

Ghi chú: không cài `@nestjs/websockets@12` (peer core ^12); `bullmq@5.x` còn bundle `ioredis` (6.x phải cài `ioredis` riêng); `cookie@1.x` có types sẵn và CJS, không cài `@types/cookie` (deprecated) và không dùng `cookie@2` (ESM-only). Không cài `@bull-board/nestjs` (kéo theo peer Nest riêng); dùng `@bull-board/api` + `@bull-board/express` và import động. Sau khi cài, phần 05/08 đọc typings thật trong `node_modules` để xác nhận API (`afterInit(server).use`, `@Processor(..., { autorun })`, `BullModule.forRoot({ connection })`).

Package ESM-only — bắt buộc xử lý, không phải tùy chọn (D27 bổ sung):

| Package | Phần | Việc phải làm | Fallback CJS |
| --- | --- | --- | --- |
| `@nestjs/event-emitter@12` | 02 | Thêm vào `transformIgnorePatterns` của jest **root** và `test/jest-e2e.json`; yêu cầu Node ≥ 22.12 | `@nestjs/event-emitter@3.1.0` |
| `@nestjs/bullmq@12` + `@nestjs/bull-shared@12` | 08 | Thêm cả hai vào `transformIgnorePatterns` của **root và `test/jest-e2e.json`**, kèm `allowJs` cho ts-jest | `@nestjs/bullmq@11.0.5` |

Node dev phải ≥ 22.12 (Docker đang Node 22, dev Node 24 — đều đạt).

## 5. Tiêu chí hoàn thành chung cho mọi phần

Chạy trong `BE/` hoặc `FE/` tương ứng. Phần nào không đụng phía nào thì bỏ mục của phía đó.

- BE: `npm run lint` không lỗi; `npm run build` pass; `npx prisma validate` pass (phần có sửa schema); `npm test` pass; `npm run test:e2e` pass với phần có e2e (cần Docker).
- BE coverage (D46): **cổng là** coverage của `src/modules/notifications/**` ≥ 85% statements / 80% branches, **và** coverage global không thấp hơn baseline đo trước phần 01 (60.27 / 51.25 / 51 / 60.19). `coverageThreshold.global` trong `package.json` (80/75/80/80, `src/common/` 90/85) đang **fail sẵn từ trước bộ plan này**, nên không dùng làm cổng; giữ nguyên con số trong `package.json` và nâng dần theo `TEST_SUITES.md`. File mới `*.gateway.ts`, `*.listener.ts`, `*.processor.ts` vẫn tính coverage và phải có spec.
- BE (phần có sửa schema): lịch sử migration replay được trên database rỗng bằng `prisma migrate deploy` (D33).
- BE: không phá 43 spec hiện có; đổi constructor service (`CardsService`, `CommentsService`, `InvitationsService`, `BoardsService`) phải sửa spec khởi tạo `new Service(...)` tương ứng.
- BE docs: `docs/api/notifications.md` pass script `check_api_docs.py`; Swagger `/docs` hiển thị đúng endpoint; `docs/dbdiagram.dbml` khớp schema phần đã làm.
- FE: `pnpm type-check` pass; `pnpm lint` **không thêm lỗi mới** so với baseline (21 lỗi prettier + 12 warning có sẵn). Trước khi bắt đầu phần 06, chạy prettier và commit riêng `style: apply prettier to existing lint errors` trong `FE/`; sau commit đó cổng trở lại "`pnpm lint` pass". Mọi text qua `t()`; key i18n có ở cả `vi.ts` và `en.ts`; màu dùng class `theme-*`; API chỉ gọi trong `lib/apis/`, component không gọi axios.
- Hành vi: case trong "Case cần cover" của phần đã tick; test tay theo bước ghi trong phần.
- Tài liệu: cập nhật `Trạng thái` trong bảng mục 2 và `Progress Summary` cuối file phần; nếu đổi contract, đã ghi vào mục 6.
- Git: commit trong repo con (`BE/` hoặc `FE/`) theo conventional commit (`feat: ...`, `test: ...`); working tree BE hiện có 4 file đang sửa chưa commit (`Dockerfile`, `README.md`, `docker-compose*.yml`) — không gộp vào commit notification.

## 6. Sổ quyết định (Decision log)

| # | Quyết định | Lý do | Có thể đổi |
| --- | --- | --- | --- |
| D01 | Modular monolith, không microservice | Đồ án 1 người, 1 process; ranh giới module + port đủ để tách sau | Không (đã chốt với người dùng) |
| D02 | `cards.update` emit **một** `card.updated` mang `changes`; listener chọn type theo ưu tiên | Tránh 3 thông báo cho 1 hành động; emitter đơn giản | Không |
| D03 | `changedFields` lấy bằng cách đổi `recordCardUpdate` trả `Promise<string[]>` | Tính diff 1 lần, không lộ `differ`; sửa nhỏ nhất | Có (có thể tách `computeDelta`) |
| D04 | `commentId`, `invitationId` không FK | Giữ lịch sử khi comment/lời mời bị xóa; payload đã snapshot | Có |
| D05 | Thêm `updatedAt` cho `Notification`, `createdAt` cho `NotificationPreference` | Theo convention mọi bảng domain | Có |
| D06 | Preference = bảng override; không có dòng = `DEFAULT_PREFERENCES` | Cho phép default khác nhau theo channel (IN_APP bật, EMAIL tắt) | Có |
| D07 | `(BOARD_INVITED, EMAIL)` không tồn tại trong hệ notification | `InvitationsService` đã gửi email lời mời; tránh 2 mail | Có (nếu muốn gom về notification) |
| D08 | Email tức thì chỉ `COMMENT_MENTIONED`; còn lại digest, tắt mặc định | Theo đề xuất plan gốc, giảm spam | Có |
| D09 | IN_APP tắt → không ghi dòng → không email cho dòng đó | Đơn giản: email dựa trên dòng đã ghi | Có (cần ghi dòng ẩn) |
| D10 | List trả `{ items, total, nextCursor, unreadCount }` | `total` số để `ResponseInterceptor` đi nhánh paginated, field thừa được giữ | Không |
| D11 | Object đơn (`unread-count`, `read-all`, `delete`) chấp nhận bị bọc `{ item }`; FE `unwrapItem` bóc | Không sửa interceptor global | Không |
| D12 | `DELETE` trả `{ deleted: true, unreadCount }` thay `{ deleteResult }` | FE cần `unreadCount` để đồng bộ badge ngay | Có |
| D13 | 404 `NOTIFICATION_NOT_FOUND` cho cả trường hợp thuộc user khác | Chống IDOR, không lộ tồn tại | Không |
| D14 | Cursor `base64url("ISO|id")`, sort `(createdAt desc, id desc)` | Ổn định khi cùng `createdAt` | Không |
| D15 | Controller `@Controller('me/notifications')` và `@Controller('me/notification-preferences')` | Rõ ràng, không đụng `MeController` | Có |
| D16 | Socket URL = origin của `API_ROOT` + namespace `/notifications`, path `/socket.io` | `API_ROOT` chứa `/api`, không dùng làm URL socket được | Không |
| D17 | Auth handshake: cookie → `auth.token` → Bearer; verify trong middleware namespace | Nest không chạy guard ở handshake; `connect_error.message` mang mã lỗi | Không |
| D18 | Không có event client → server | Tránh rủi ro `APP_GUARD` (`JwtAuthGuard`/`ThrottlerGuard`) áp lên context ws; REST đủ | Có (Phase 3+) |
| D19 | Logout/đổi mật khẩu ngắt socket qua event `user.session-ended` | Giữ `AuthModule`/`MeModule` không import gateway | Có |
| D20 | Không lưu locale user; email mặc định `vi` | Schema `User` không có locale; ngoài phạm vi | Có |
| D21 | `ws-auth.service.ts` đặt trong `modules/notifications/socket/`, không trong `src/common/guards` | Tránh threshold coverage 90/85 của `src/common/` | Có |
| D22 | Cron BullMQ repeatable, timezone `Asia/Ho_Chi_Minh`; "card chưa xong" = không ở cột có `position` lớn nhất của board | Schema không có cờ done; định nghĩa đơn giản, ghi rõ giới hạn | Có |
| D23 | `CARD_OVERDUE` gửi thêm cho member role `ADMIN` **và** `PM`; hằng `OVERDUE_MANAGER_ROLES = [ADMIN, PM]` khai báo trong `notification.constants.ts`, không import `BOARD_MANAGER_ROLES` của `board-access.service` | Người dùng yêu cầu "PM/ADMIN"; board nhỏ và seed dev thường chỉ có ADMIN nên bản cũ gần như không gửi cho ai. Khai báo lại để `NotificationsModule` không phụ thuộc file của module khác (mục 3) | Có (đổi 1 dòng hằng) |
| D24 | Assignee cũ bị gỡ không nhận thông báo | Ngoài phạm vi plan gốc | Có |
| D25 | Worker tách bằng `NOTIFICATION_WORKER_ENABLED` + `autorun: false`, không tạo entrypoint mới | Cùng codebase, ít file | Có |
| D26 | e2e phần 08+ chạy Redis thật bằng testcontainers (`redis:7-alpine`) | Không phải mock BullMQ; `AppModule` import nguyên | Có |
| D27 | Version: `@nestjs/websockets@11.1.20`, `event-emitter@^12`, `bullmq@^5.81.5`, `cookie@^1.1.1` | Khớp peer với core 11.1.20; tránh ESM-only | Có (nếu nâng Nest 11.2.6) |
| D28 | Seed thêm user `member@example.com` / `Member@123456` | Seed hiện chỉ 1 user, cần actor ≠ recipient | Có |
| D29 | Toast thông báo mới dùng `toastHelpers.success` | `use-toast.ts` chỉ có `success`/`error` | Có (thêm variant `info` ở phần 07) |
| D30 | `MENTION_REGEX` có lookbehind `(?<![\w@.])` | Không bắt email trong comment | Có |
| D31 | Resend lời mời không emit `invitation.created`; `bindPendingByEmail` (user đăng ký sau khi được mời) không emit | Giữ phạm vi; user mới thấy lời mời ở banner dashboard | Có |
| D32 | Migration sinh bằng `prisma migrate diff ... --script` rồi `prisma migrate deploy`, không `migrate dev` | DB dev đang drift, `migrate dev` đòi reset dữ liệu | Có (khi DB dev sạch) |
| D33 | Lịch sử migration phải replay được trên DB rỗng; phần 01 ghi no-op `20260521000000_move_users_to_postgresql` và bổ sung `20260628000000_add_board_workflow_settings` | Không có điều kiện này thì CI và máy mới không dựng được DB | Không |
| D34 | `list` và `unreadCount` **không** lọc theo `card.deletedAt` / `board.deletedAt`; FE xử lý 404 khi điều hướng | Thông báo là bản ghi lịch sử, payload đã snapshot; hai truy vấn phải đồng bộ để badge không lệch | Có (phải đổi cả hai cùng lúc) |
| D35 | Giữ transform `unreadOnly` lenient (giá trị lạ → `false`, không 400) | Đổi sang strict kéo theo 04 và 06 viết lại; FE luôn gửi `'true'`/`'false'` | Có |
| D36 | `notification-events.ts` export thêm `NOTIFICATION_EVENT_EMITTER_OPTIONS` và `emitNotificationEvent(emitter, event, payload)`; module nghiệp vụ chỉ gọi helper này | Typed theo `NotificationEventPayloads`, nuốt lỗi tại một chỗ | Có |
| D37 | Chốt ngữ nghĩa snapshot: `card.updated` là trạng thái sau và so assignee theo id; `card.status-changed` có `columnId = toColumnId`; `member.role-changed` vẫn emit khi actor tự đổi role mình | 02 và 03 đọc cùng một định nghĩa, tránh lệch | Không |
| D38 | `cors` và `path` của Socket.IO đặt trong `SocketIoAdapter.createIOServer`, không trong `@WebSocketGateway` | Decorator được đánh giá trước khi `.env` nạp xong | Không |
| D39 | Thêm mã handshake `SERVER_ERROR` cho lỗi hạ tầng | FE phân biệt "thử lại sau" với `UNAUTHORIZED` ("dừng hẳn") | Có |
| D40 | `AuthService.logout` chỉ emit `user.session-ended` khi `revokeByHash` thực sự revoke; chữ ký trả `{ userId } \| null` | Logout không có cookie refresh thì không có session nào để ngắt | Có |
| D41 | FE chỉ cập nhật `currentUser.accessToken` ở nhánh socket tự refresh, không ở nhánh axios bắt 410 | Tránh vòng import `authorizeAxios` ↔ store; socket luôn ưu tiên cookie | Có |
| D42 | Chốt chữ ký `NotificationsRepository.findPage` (nhận cursor đã decode) và `NotificationsService.list`; `NotificationResponseDto` + `toResponse` sinh ở phần 03 | `dispatch()` và `publishNew` cần DTO trước khi có REST | Không |
| D43 | Worker gọi `worker.run()` trong `onApplicationBootstrap`; job lặp đăng ký bằng `Queue.upsertJobScheduler`, không `add(..., { repeat })` | Getter `WorkerHost.worker` ném lỗi ở `onModuleInit` (xác minh trên `@nestjs/bullmq@12.0.0`); scheduler mới là API được hỗ trợ của BullMQ 5 | Không |
| D44 | BE parse mention trên toàn bộ `content`, kể cả trong code block markdown | Không thêm bước strip code ở BE; FE chỉ khác ở việc tô sáng | Có |
| D45 | `dispatch()` ghi 1 dòng `logger.debug` `dispatch type=... recipients=... ms=...`, không chứa payload | Đo độ trễ ở phần 11 và vận hành ở phần 10 | Có |
| D46 | Cổng coverage BE = `src/modules/notifications/**` ≥ 85/80 **và** global không thấp hơn baseline 60.27/51.25/51/60.19; không dùng `coverageThreshold.global` làm cổng | Threshold trong `package.json` đang fail sẵn từ trước bộ plan | Có (khi đã nâng được global) |
| D47 | Không toast khi `markRead`/`markAllRead`/`remove` thành công; lỗi lưu preference hiện inline trong tab, không toast | UI đã đổi ngay; tránh 2 toast chồng với interceptor | Có |
| D48 | `DELETE` dòng đã xóa → 404, **không** idempotent; FE bỏ khỏi cache im lặng | Giữ nguyên ngữ nghĩa 404 của endpoint 3; FE không toast nhánh này | Có |
| D49 | Bull Board dùng `@bull-board/api` + `@bull-board/express` import động, mount `/queues` ngoài `API_PREFIX`, kiểm `accessToken`; không cài `@bull-board/nestjs` | Tránh peer dependency Nest riêng của gói nestjs | Có |
| D50 | FE chạy prettier và commit `style: apply prettier to existing lint errors` **trước** phần 06; tới đó cổng lint là "không thêm lỗi mới" | Baseline có sẵn 21 lỗi prettier + 12 warning, không phải do bộ plan này | Không |
| D51 | Cron due-date: `due-soon` quét cửa sổ [hôm nay, ngày mai]; `overdue` nhắc vào ngày quá hạn 1, 4, 7… tối đa 30 ngày; idempotency kiểm theo DB (`type + cardId` đã có dòng với `created_at ≥ đầu ngày` theo `NOTIFICATION_CRON_TIMEZONE`), không dùng Redis SETNX; ngày kế tiếp tạo **dòng mới** với `daysOverdue` mới | Job chạy lại trong ngày không tạo trùng; không cần state ngoài DB; `daysOverdue` là dữ liệu của từng lần nhắc | Có |
| D52 | `emailSendJobId(id)` = `send-<id>` (dấu `-`), không phải `send:<id>` như 4.8 ghi | BullMQ 5.81 từ chối custom jobId chứa `:` (`Custom Id cannot contain :`) — phát hiện khi kiểm tra tay phần 08 | Có (13/10/2026) |
| D53 | **Bỏ `CARD_COMMENTED`**: comment chỉ tạo `COMMENT_MENTIONED` cho người được `@userCode`; còn 9 type, preferences 17 cặp; enum DB tạo lại bằng migration `20261013120000_remove_card_commented` (xóa dòng cũ của type này); bỏ `CARD_COMMENTED_MAX_RECIPIENTS`, `findCommenterUserIds`, `resolveCardCommented`; FE bỏ enum/i18n/link | Yêu cầu người dùng 13/10/2026: thông báo mọi comment quá ồn, chỉ cần khi được nhắc tên. Các file phần 03/07/08/11 vẫn ghi `CARD_COMMENTED` theo lịch sử — đọc theo D53 | Có (13/10/2026) |
| D54 | FE render mention trong comment là `@displayName` (member hiện tại của board; không biết → giữ `@userCode`, `title` hiện mã), mention trùng userCode người đang đăng nhập → class `mention-self` tô đỏ. Markdown lưu trong DB vẫn là `@userCode` (BE parse không đổi) | Yêu cầu người dùng 13/10/2026: dễ đọc hơn mã, và thấy ngay khi mình được nhắc | Có (13/10/2026) |

## 7. Câu hỏi còn mở cần người dùng chốt

Chỉ những điểm không thể mặc định an toàn; mọi thứ khác đã có mặc định ở mục 6.

1. **Prod deploy FE và BE cùng domain hay khác domain?** Ảnh hưởng runbook phần 10 và việc FE có bắt buộc gửi `auth.token` hay chỉ dựa cookie. Mặc định hiện tại: hỗ trợ cả hai (cookie trước, token fallback), nhưng cần biết để test đúng nhánh.
2. **Khi bảo vệ đồ án có demo chạy 2 instance BE không?** Nếu không, phần 10 chỉ cần viết code Redis adapter + tài liệu, không cần kiểm chứng 2 instance thật.
3. **Có `BREVO_API_KEY` dùng được ở môi trường dev/demo không?** Không có thì phần 08 chỉ test với `EMAIL_PROVIDER` mock và demo email bằng log.
4. **Có muốn gom email lời mời (`InvitationsService.sendInvitationEmail`) vào hệ notification không?** Mặc định giữ nguyên (D07). Nếu gom thì bỏ `EMAIL_UNSUPPORTED_TYPES` và chuyển template sang `templates/`.
5. **Có nâng toàn bộ Nest lên 11.2.6 trước khi làm không?** Mặc định giữ 11.1.20 và cài `@nestjs/websockets@11.1.20`.

### Đã cân nhắc và hoãn (không chặn việc bắt đầu)

Bốn đề xuất từ các file phần được ghi nhận nhưng **không** đưa vào contract Phase 1–3. Muốn làm thì mở lại ở đây trước, đừng tự thêm khi code.

1. `UserSessionEndedEvent` thêm `accessTokenHash?: string` để logout chỉ ngắt socket của đúng thiết bị gọi logout (phần 05). Hiện logout ngắt mọi socket của user trên mọi thiết bị; chấp nhận cho đồ án.
2. Cho phép một lần `refresh → connect` với reason `PASSWORD_CHANGED` để tab vừa đổi mật khẩu không mất realtime tới khi reload (phần 06). Hiện tab đó im cho tới khi reload.
3. Nút "Xem" trên toast thông báo (`notifications.toast.view`) và hộp xác nhận khi xóa từng thông báo (`notifications.deleteConfirm`) (phần 07).
4. BE bỏ qua mention nằm trong code block markdown để khớp FE (phần 08). Đã chốt ngược lại ở D44.

### Việc ngoài bộ plan (ghi nhận, làm riêng)

- Dọn drift database dev: cột `users.role`, `boards.workflow_settings`, enum `Role` có trong DB nhưng không khớp lịch sử migration.
- Bổ sung migration còn thiếu ở local: `20260628000000_add_board_workflow_settings`.
- Nâng dần `coverageThreshold.global` trong `BE/package.json` về mức ghi trong `TEST_SUITES.md` (xem D46).
