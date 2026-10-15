# Notification – Phần 02: BE – Domain events và điểm emit trong cards/comments/invitations/boards

> Phụ thuộc: 01 · Phase: 1 · Ước lượng: 8 giờ · Trạng thái: [x] Done (13/10/2026)

## Mục tiêu

Sau phần này, mọi hành động nghiệp vụ cần thông báo (gán assignee, sửa card, đổi cột, comment, mời/chấp nhận lời mời, đổi role) đều phát **đúng một** domain event có tên và payload theo README mục 4.2, phát **sau khi DB đã ghi xong** và **không bao giờ làm fail request gốc**. Chưa có listener nào xử lý (phần 03); người dùng chưa thấy gì thay đổi, nhưng log dev có dòng `No listener registered for <event>` mỗi khi emit — đó là cách kiểm chứng tay của phần này.

## Điều kiện bắt đầu

- Phần 01 đã `Done` trong bảng README mục 2 (schema/migration không được phần này đụng tới, nhưng thứ tự làm phải giữ để `@prisma/client` đã có enum `NotificationType` khi phần 03 bắt đầu ngay sau).
- Kiểm tra nhanh, chạy trong `/home/hiunt/Documents/Hiu/Backlog/BE`:

```bash
node -v                         # >= 22.12 (dev hiện tại v24.14.1); cần cho require(esm), xem Bước 1
npx prisma validate             # pass
npm run build                   # pass
npx jest src/modules/cards src/modules/comments/comments.service.spec.ts \
  src/modules/invitations/invitations.service.spec.ts src/modules/boards/boards.service.spec.ts
# baseline đo lúc viết plan: 5 suite / 129 test pass — 5 spec này sẽ bị sửa ở Bước 8
git status --short              # 4 file Dockerfile/README.md/docker-compose*.yml đang sửa, KHÔNG gộp vào commit phần này
```

## Phạm vi

### Làm

- Cài `@nestjs/event-emitter@^12.0.1`; thêm package vào allow-list `transformIgnorePatterns` của jest (package ESM-only); `EventEmitterModule.forRoot(...)` trong `AppModule` với options README mục 4.2.
- Tạo `src/modules/notifications/notification-events.ts` đúng nguyên văn README mục 4.2 (hằng `NOTIFICATION_EVENTS`, interface payload cho **toàn bộ 10 event** kể cả `card.due-soon`/`card.overdue`/`member.role-changed`/`user.session-ended` dùng sau, `COMMENT_EXCERPT_LENGTH`, `MENTION_REGEX`) + hai export bổ sung: `NOTIFICATION_EVENT_EMITTER_OPTIONS` và helper `emitNotificationEvent()` (typed + try/catch). Xem "Thay đổi contract đề xuất".
- `CardHistoryService.recordCardUpdate` trả `Promise<string[]>` (key của delta) theo D03.
- Inject `EventEmitter2` vào `CardsService`, `CommentsService`, `InvitationsService`, `BoardsService`; emit 7 event Phase 1–2: `card.assigned` (create), `card.updated` (update, một event duy nhất mang `changes`), `card.status-changed` (move), `comment.created`, `invitation.created`, `invitation.accepted`, `member.role-changed`.
- `src/modules/comments/comments.utils.ts`: `buildCommentExcerpt()`, `parseMentionedUserCodes()`.
- Sửa 5 spec hiện có cho constructor mới; viết unit test spy `emit` cho từng nhánh (emit đúng tên + payload, và **không** emit ở nhánh không đổi); test "listener throw → request vẫn thành công".

### Không làm (thuộc phần khác — ghi số phần)

- Listener, `RecipientsResolver`, ghi bảng `notifications`, lọc actor/member/preference → **03**.
- `NotificationsModule`, `notification-payload.types.ts`, `notification.constants.ts` → **03**.
- Emit `user.session-ended` từ `AuthService.logout` / `MeService.changePassword` → **05** (interface `UserSessionEndedEvent` vẫn khai báo ở phần này).
- Xử lý `mentionedUserCodes` (lookup `userCode`, lọc member) → **08**. Phần này chỉ parse và gửi danh sách thô.
- Emit `card.due-soon` / `card.overdue` từ cron → **10**.
- Thông báo khi xóa member (`DELETE /boards/:id/members/:userId`), xóa card, resend/revoke/decline lời mời, `bindPendingByEmail` → **không làm** (README mục 3, D31).
- Env var mới, Prisma schema, docs/api, Swagger → không có gì ở phần này.

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `package.json`, `package-lock.json` | Sửa | dependency `@nestjs/event-emitter@^12.0.1`; `jest.transformIgnorePatterns` thêm `@nestjs/event-emitter` |
| `src/app.module.ts` | Sửa | `EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS)` |
| `src/modules/notifications/notification-events.ts` | Mới | Contract README 4.2 + `NOTIFICATION_EVENT_EMITTER_OPTIONS` + `emitNotificationEvent()` |
| `src/modules/notifications/notification-events.spec.ts` | Mới | Test helper nuốt lỗi, options khớp README, smoke `EventEmitterModule` + listener ném lỗi |
| `src/modules/cards/card-history.service.ts` | Sửa | `recordCardUpdate(): Promise<string[]>` |
| `src/modules/cards/card-history.service.spec.ts` | Sửa | Assert giá trị trả về (`[]`, key delta, vẫn trả key khi ghi comment lỗi) |
| `src/modules/cards/cards.service.ts` | Sửa | Inject `EventEmitter2`; `toCardEventSnapshot()`, `emitCardUpdated()`; emit ở `create`/`update`/`move` |
| `src/modules/cards/cards.service.spec.ts` | Sửa | Constructor 7 tham số; `recordCardUpdate.mockResolvedValue([])`; test emit/không emit |
| `src/modules/comments/comments.utils.ts` | Mới | `buildCommentExcerpt`, `parseMentionedUserCodes` |
| `src/modules/comments/comments.utils.spec.ts` | Mới | Test excerpt và regex mention |
| `src/modules/comments/comments.service.ts` | Sửa | Inject `EventEmitter2`; dùng `boardId` từ `ensureCardAccessible`; emit `comment.created` |
| `src/modules/comments/comments.service.spec.ts` | Sửa | Constructor 4 tham số; test emit |
| `src/modules/invitations/invitations.service.ts` | Sửa | Inject `EventEmitter2`; emit `invitation.created` (trước email), `invitation.accepted` |
| `src/modules/invitations/invitations.service.spec.ts` | Sửa | Constructor 7 tham số; test emit/thứ tự với email |
| `src/modules/boards/boards.service.ts` | Sửa | Inject `EventEmitter2`; emit `member.role-changed` trong `updateMemberRole` |
| `src/modules/boards/boards.service.spec.ts` | Sửa | Constructor 4 tham số; thêm `describe('updateMemberRole')` |

Không sửa: `cards.module.ts`, `comments.module.ts`, `invitations.module.ts`, `boards.module.ts` (EventEmitterModule là global, `EventEmitter2` inject được ở mọi nơi không cần import), repository nào cả (emit không bao giờ đặt trong repository), `board-members.service.ts` (không có luồng đổi role thật đi qua đây — xem README bảng "Điểm emit").

## Các bước thực hiện

### [x] Bước 1 – Cài `@nestjs/event-emitter`, cấu hình jest, đăng ký `EventEmitterModule` trong `AppModule`

Chạy trong `BE/`:

```bash
npm i @nestjs/event-emitter@^12.0.1
node -e "const m = require('@nestjs/event-emitter'); console.log(typeof m.EventEmitter2, typeof m.EventEmitterModule.forRoot)"
# kỳ vọng in: function function
```

Lệnh `node -e` trên chính là kiểm chứng `require(esm)`: bản 12.0.1 là **ESM-only** (`"type": "module"`, `exports["."]` chỉ có `default`), trong khi BE biên dịch `module: commonjs`. Node ≥ 22.12 (Docker `node:22-alpine`) và Node 24 (dev) `require()` được module ESM không có top-level await, nên chạy được; TypeScript với `moduleResolution: node` bỏ qua `exports` và đọc `types` nên compile bình thường. Nếu lệnh trên lỗi `ERR_REQUIRE_ESM` → Node quá cũ, xem "Rủi ro" (fallback `@nestjs/event-emitter@3.1.0`).

Jest chạy CJS nên phải cho ts-jest transform package này (cùng cách `jsondiffpatch` đang được xử lý). Sửa `package.json` → `jest.transformIgnorePatterns`, dòng hiện tại:

```json
"/node_modules/(?!(jsondiffpatch|@dmsnell)/)",
```

đổi thành:

```json
"/node_modules/(?!(jsondiffpatch|@dmsnell|@nestjs/event-emitter)/)",
```

`src/app.module.ts` hiện tại (dòng 41–47):

```ts
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 100,
      },
    ]),
    CommonModule,
```

Chèn ngay sau `ThrottlerModule.forRoot([...])`:

```ts
import { EventEmitterModule } from '@nestjs/event-emitter';
import { NOTIFICATION_EVENT_EMITTER_OPTIONS } from '@modules/notifications/notification-events';
// ...
    EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS),
```

`forRoot()` mặc định `global: true` (xác minh trong `node_modules/@nestjs/event-emitter/dist/event-emitter.module.js`: `global: options?.global ?? true`) → không import gì thêm ở các feature module. Bước này chưa compile được cho tới khi Bước 2 tạo file `notification-events.ts`; làm Bước 1 và 2 liền nhau rồi mới `npm run build`.

Kiểm chứng sau Bước 2: `npm run build` pass; `npm run start:dev` khởi động không lỗi DI, `curl -s http://localhost:8017/api/v1/health` trả `status: ok`.

### [x] Bước 2 – Tạo `notification-events.ts` (contract + helper emit an toàn)

Tạo `src/modules/notifications/notification-events.ts`. Phần thân **chép nguyên văn** block TypeScript ở README mục 4.2 (từ `import { BoardMemberRole }` đến `MENTION_REGEX`), không đổi tên, không bỏ event nào (10 event, kể cả `card.due-soon`, `card.overdue`, `user.session-ended` dùng ở phần 05/10). Thêm vào cuối file hai export bổ sung:

```ts
import { Logger } from '@nestjs/common';
import type { EventEmitter2, EventEmitterModuleOptions } from '@nestjs/event-emitter';

/** Truyền vào EventEmitterModule.forRoot() ở AppModule; spec kiểm tra khớp README 4.2. */
export const NOTIFICATION_EVENT_EMITTER_OPTIONS: EventEmitterModuleOptions = {
  wildcard: false,
  delimiter: '.',
  maxListeners: 20,
  verboseMemoryLeak: true,
  ignoreErrors: true,
};

const logger = new Logger('NotificationEvents');

/**
 * Cách duy nhất module nghiệp vụ phát event. Gọi SAU khi await repository
 * trả về (ngoài $transaction). Không bao giờ ném: lỗi từ emitter/listener
 * chỉ được log để request gốc luôn thành công. Trả về kết quả của
 * EventEmitter2.emit — false = chưa có listener (bình thường ở phần 02).
 */
export function emitNotificationEvent<K extends NotificationEventName>(
  emitter: EventEmitter2,
  event: K,
  payload: NotificationEventPayloads[K],
): boolean {
  try {
    const delivered = emitter.emit(event, payload);
    if (!delivered) {
      logger.debug(`No listener registered for ${event}`);
    }
    return delivered;
  } catch (error) {
    logger.error(
      `Failed to emit ${event}`,
      error instanceof Error ? error.stack : String(error),
    );
    return false;
  }
}
```

Lý do có helper: (a) `NotificationEventPayloads[K]` ép đúng kiểu payload theo tên event ngay tại chỗ gọi — đây là người dùng duy nhất của interface `NotificationEventPayloads` trong Phase 1; (b) một chỗ try/catch thay cho 4 service; (c) `emit()` của eventemitter2 là **đồng bộ** — listener đăng ký bằng `@OnEvent` được Nest bọc `async` + try/catch (`suppressErrors ?? true`, xác minh trong `dist/event-subscribers.loader.js`) nên không ném ngược, nhưng listener đăng ký tay bằng `.on()` hoặc emitter hỏng thì có; helper chặn nốt lớp này. File này import `Logger` và **type** của `@nestjs/event-emitter`, không import module Nest nào → không tạo circular dependency (README 4.2).

Kiểm chứng: `npm run build` pass; `npx eslint src/modules/notifications/notification-events.ts src/app.module.ts` không lỗi.

### [x] Bước 3 – `CardHistoryService.recordCardUpdate` trả `changedFields`

`src/modules/cards/card-history.service.ts` hiện tại (dòng 41–51):

```ts
  async recordCardUpdate(
    cardId: number,
    actorUserId: number,
    before: CardSnapshot,
    after: CardSnapshot,
  ): Promise<void> {
    const delta = differ.diff(this.toDiffable(before), this.toDiffable(after));

    if (!delta) {
      return;
    }
```

Đổi thành `Promise<string[]>`; `return;` → `return [];`; sau `if (!delta)` thêm `const changedFields = Object.keys(delta).filter((key) => key !== '_t');` (delta top-level của jsondiffpatch với object phẳng là object có key = field đổi; lọc `_t` chỉ là phòng hờ); giữ nguyên khối `try { commentsRepository.create(... CommentType.SYSTEM) } catch { logger.error }` rồi `return changedFields;` **ngoài** try/catch — lỗi ghi comment SYSTEM vẫn nuốt, nhưng field đổi vẫn trả về để `CardsService` emit. Key trả về đúng bộ `toDiffable`: `title, description, priority, status, assignee, issueType, milestone, startDate, dueDate, estimatedHours, actualHours` (FE đã có map `FIELD_LABEL_KEYS` cho đúng bộ key này trong `components/shared/system-comment-diff.tsx`). Cập nhật JSDoc: "trả về danh sách field đã đổi; `[]` khi không có delta".

Sửa `card-history.service.spec.ts`: 3 test hiện có giữ nguyên, thêm assert trên giá trị trả về:

- `it('should return an empty array when nothing changed')` → `await expect(...).resolves.toEqual([])`.
- `it('should return the changed field keys')` → đổi `title` + `priority` → kết quả có đúng 2 phần tử `['title', 'priority']` (dùng `expect.arrayContaining` + `toHaveLength(2)` vì thứ tự key không cam kết).
- `it('should still return changed fields when writing the SYSTEM comment fails')` → `commentsRepository.create.mockRejectedValue(new Error('db down'))` → resolves `['title']`, không throw.

Kiểm chứng: `npx jest src/modules/cards/card-history.service.spec.ts`.

### [x] Bước 4 – `CardsService`: emit `card.assigned` / `card.updated` / `card.status-changed`

Import: `import { EventEmitter2 } from '@nestjs/event-emitter';` (import giá trị, không `import type`, vì Nest cần metadata constructor) và `import { CardEventSnapshot, NOTIFICATION_EVENTS, emitNotificationEvent } from '@modules/notifications/notification-events';`.

Constructor hiện tại (dòng 38–45) có 6 tham số kết thúc bằng `private readonly cardHistoryService: CardHistoryService,` → thêm tham số **thứ 7** `private readonly eventEmitter: EventEmitter2,` (đặt cuối để spec chỉ phải thêm 1 đối số).

Thêm 2 private method (đặt cạnh `toCardResponse`):

```ts
  /** Snapshot cho payload event: chỉ id + field đã có trong cardDetailSelect, không query thêm. */
  private toCardEventSnapshot(
    card: CardRecord,
    columnId: number = card.columnId,
  ): CardEventSnapshot {
    return {
      cardId: card.id,
      boardId: card.boardId,
      cardCode: card.cardCode,
      title: card.title,
      columnId,
      assigneeUserId: card.assigneeUserId,
      // cardDetailSelect không có scalar createdByUserId; create() luôn set
      // createdByUserId = registeredByUserId = userId nên fallback là đúng.
      createdByUserId: card.createdBy?.id ?? card.registeredByUserId ?? null,
    };
  }

  /**
   * D02: một request update = tối đa MỘT event card.updated mang toàn bộ
   * thay đổi; listener (phần 03) chọn NotificationType theo ưu tiên.
   */
  private emitCardUpdated(
    actorUserId: number,
    before: CardRecord,
    after: CardRecord,
    changedFields: string[],
  ): void {
    const assigneeChanged = before.assigneeUserId !== after.assigneeUserId;
    const columnChanged = before.columnId !== after.columnId;

    if (!assigneeChanged && !columnChanged && changedFields.length === 0) {
      return;
    }

    emitNotificationEvent(this.eventEmitter, NOTIFICATION_EVENTS.CARD_UPDATED, {
      card: this.toCardEventSnapshot(after),
      actorUserId,
      changes: {
        ...(assigneeChanged
          ? {
              assigneeUserId: {
                from: before.assigneeUserId,
                to: after.assigneeUserId,
              },
            }
          : {}),
        ...(columnChanged
          ? { columnId: { from: before.columnId, to: after.columnId } }
          : {}),
        changedFields,
      },
    });
  }
```

So sánh assignee theo **id** (không theo `changedFields` chứa `assignee`, vì delta so `displayName`: hai user trùng tên đổi cho nhau sẽ không có key `assignee` nhưng id vẫn đổi). `changedFields` vẫn có thể chứa `status`/`assignee` song song với `changes.columnId`/`changes.assigneeUserId` — đúng contract, listener tự dùng.

**`create`** — hiện tại (dòng 84–85):

```ts
    const card = await this.cardsRepository.create(dto, user.userId, prepared);
    return this.toCardResponse(card);
```

Chèn giữa hai dòng:

```ts
    if (card.assigneeUserId !== null && card.assigneeUserId !== user.userId) {
      emitNotificationEvent(this.eventEmitter, NOTIFICATION_EVENTS.CARD_ASSIGNED, {
        card: this.toCardEventSnapshot(card),
        actorUserId: user.userId,
        assigneeUserId: card.assigneeUserId,
      });
    }
```

Tự gán mình khi tạo → **không emit** (theo contract; người tạo = actor, không còn ai khác cần biết).

**`update`** — hiện tại (dòng 142–149):

```ts
    await this.cardHistoryService.recordCardUpdate(
      id,
      user.userId,
      card,
      updated,
    );

    return this.toCardResponse(updated);
```

Đổi thành:

```ts
    const changedFields = await this.cardHistoryService.recordCardUpdate(
      id,
      user.userId,
      card,
      updated,
    );

    this.emitCardUpdated(user.userId, card, updated, changedFields);

    return this.toCardResponse(updated);
```

`card` là snapshot **trước** (từ `ensureCardVisibleToUser`, dòng 99), `updated` là snapshot **sau** (dòng 137); `cardsRepository.update` đã commit `$transaction` nội bộ trước khi `await` trả về, attachments cũng đã ghi → emit ở đây là "sau khi ghi DB thành công". Sau emit chỉ còn `toCardResponse` (map thuần) nên không có đường fail-sau-emit.

**`move`** — hiện tại (dòng 199–201):

```ts
    await this.cardsRepository.move(dto);

    return { updateResult: 'Successfully!' };
```

Chèn giữa:

```ts
    if (dto.prevColumnId !== dto.nextColumnId) {
      emitNotificationEvent(
        this.eventEmitter,
        NOTIFICATION_EVENTS.CARD_STATUS_CHANGED,
        {
          card: this.toCardEventSnapshot(card, dto.nextColumnId),
          actorUserId: user.userId,
          fromColumnId: dto.prevColumnId,
          toColumnId: dto.nextColumnId,
        },
      );
    }
```

`card` ở đây là record đọc trước khi move (dòng 167) nên `card.columnId === dto.prevColumnId` (đã kiểm ở dòng 191); snapshot lấy trạng thái **sau** bằng cách override `columnId = dto.nextColumnId`. `move` không gọi `CardHistoryService` (giữ nguyên hiện trạng, không thêm SYSTEM comment ở phần này).

Kiểm chứng: `npm run build`; `npx jest src/modules/cards/cards.service.spec.ts` (sau khi sửa spec ở Bước 8 — có thể sửa constructor trong spec ngay ở bước này để chạy được).

### [x] Bước 5 – `CommentsService`: `comments.utils.ts` + emit `comment.created`

Tạo `src/modules/comments/comments.utils.ts` (cùng convention `attachments/attachments.utils.ts`):

```ts
import {
  COMMENT_EXCERPT_LENGTH,
  MENTION_REGEX,
} from '@modules/notifications/notification-events';

const ELLIPSIS = '…';

/**
 * Gộp mọi khoảng trắng (kể cả xuống dòng) thành 1 space, trim, cắt theo
 * code point để không vỡ emoji/ký tự có dấu, thêm "…" nếu bị cắt.
 * Kết quả luôn <= maxLength ký tự. Không strip markdown (FE render text thuần).
 */
export function buildCommentExcerpt(
  content: string,
  maxLength: number = COMMENT_EXCERPT_LENGTH,
): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);

  if (chars.length <= maxLength) {
    return normalized;
  }

  return `${chars.slice(0, maxLength - 1).join('').trimEnd()}${ELLIPSIS}`;
}

/**
 * Danh sách @userCode THÔ theo thứ tự xuất hiện, đã dedupe, giữ nguyên
 * hoa/thường. Không kiểm tra tồn tại/member — đó là việc của listener (08).
 * Dùng matchAll thay cho .test()/.exec() vì MENTION_REGEX có cờ g (lastIndex).
 */
export function parseMentionedUserCodes(content: string): string[] {
  const codes = Array.from(content.matchAll(MENTION_REGEX), (match) => match[1]);
  return [...new Set(codes)];
}
```

`src/modules/comments/comments.service.ts` — constructor (dòng 30–34) thêm tham số **thứ 4** `private readonly eventEmitter: EventEmitter2,`. Hàm `create` hiện tại (dòng 42–46 và 61–68):

```ts
    await this.cardsService.ensureCardAccessible(
      user,
      cardId,
      BOARD_CONTRIBUTOR_ROLES,
    );
    // ...
    const comment = await this.commentsRepository.create(
      cardId,
      user.userId,
      content,
      prepared,
    );

    return this.toResponse(comment);
```

Sửa: dòng 42 thành `const boardId = await this.cardsService.ensureCardAccessible(` (giá trị trả về là `boardId: number`, hiện đang bị bỏ). Chèn giữa `const comment = ...` và `return`:

```ts
    emitNotificationEvent(this.eventEmitter, NOTIFICATION_EVENTS.COMMENT_CREATED, {
      commentId: comment.id,
      cardId,
      boardId,
      actorUserId: user.userId,
      excerpt: buildCommentExcerpt(content),
      mentionedUserCodes: parseMentionedUserCodes(content),
    });
```

Chỉ `CommentsService.create` đi qua đây và luôn tạo type `USER` (tham số `type` mặc định của `CommentsRepository.create`); comment `SYSTEM` do `CardHistoryService` gọi thẳng repository nên không bao giờ emit `comment.created`. `content` đã `trim()` ở dòng 48; comment chỉ có attachment → `content === ''` → vẫn emit với `excerpt: ''`, `mentionedUserCodes: []`. `update`/`remove` comment: không emit.

Kiểm chứng: `npx jest src/modules/comments`.

### [x] Bước 6 – `InvitationsService`: emit `invitation.created` và `invitation.accepted`

Constructor (dòng 32–40) thêm tham số **thứ 7** sau `emailProvider`: `private readonly eventEmitter: EventEmitter2,`.

**`createForBoard`** — hiện tại (dòng 72–91):

```ts
    const invitation = await this.handleInvitationConflict(() =>
      this.invitationsRepository.create({ /* ... */ }),
    );

    await this.sendInvitationEmail({
      board,
      inviter,
      // ...
    });
```

Chèn **giữa** `handleInvitationConflict(...)` và `sendInvitationEmail(...)`:

```ts
    if (invitation.inviteeUserId !== null) {
      emitNotificationEvent(
        this.eventEmitter,
        NOTIFICATION_EVENTS.INVITATION_CREATED,
        {
          invitationId: invitation.id,
          boardId: invitation.boardId,
          boardTitle: invitation.board.title,
          boardCode: invitation.board.boardCode,
          inviteeUserId: invitation.inviteeUserId,
          invitedByUserId: inviter.id,
          role: invitation.role,
          token: invitation.token,
        },
      );
    }
```

Điều kiện dựa trên **giá trị đã ghi** `invitation.inviteeUserId` (repository trả `invitationSelect` có `token`, `board { id, title, boardCode }`), tức chỉ khi invitee tồn tại **và** `isActive` (dòng 76). Đặt trước email là cố ý: `sendInvitationEmail` `await` Brevo và ném `EMAIL_SERVICE_UNAVAILABLE` (503) làm fail request, nhưng dòng invitation đã nằm trong DB và `GET /me/invitations` đã thấy — notification in-app phản ánh đúng dữ liệu. Đây là đường fail-sau-emit **duy nhất** của phần này, ghi rõ trong "Rủi ro".

**`accept`** — hiện tại (dòng 235–242):

```ts
    if (!accepted) {
      throw new BusinessException(
        ErrorCode.INVITATION_INVALID_OR_EXPIRED,
        HttpStatus.FORBIDDEN,
      );
    }

    return this.toInvitationResponse(accepted);
```

Chèn giữa:

```ts
    emitNotificationEvent(
      this.eventEmitter,
      NOTIFICATION_EVENTS.INVITATION_ACCEPTED,
      {
        invitationId: accepted.id,
        boardId: accepted.boardId,
        boardTitle: accepted.board.title,
        boardCode: accepted.board.boardCode,
        inviteeUserId: user.userId,
        invitedByUserId: accepted.invitedByUserId,
        role: accepted.role,
      },
    );
```

`invitationsRepository.accept` chạy `$transaction` (updateMany + `boardMember.upsert`) và trả record sau commit → emit ở đây là ngoài transaction. `accepted.invitedByUserId` là `number | null` (schema `Int?` `onDelete: SetNull`) → emit cả khi null; listener (03) bỏ qua. Không emit ở `resend`, `revoke`, `decline`, `bindPendingByEmail` (D31).

Kiểm chứng: `npx jest src/modules/invitations`.

### [x] Bước 7 – `BoardsService.updateMemberRole`: emit `member.role-changed`

Điểm móc thật là `boards.service.ts` (route `PATCH /boards/:id/members/:userId`, `@BoardRoles(...BOARD_MANAGER_ROLES)`), **không phải** `board-members.service.ts` (`BoardMembersService.updateRole` hiện không được luồng nào gọi). Constructor (dòng 40–44) thêm tham số **thứ 4** `private readonly eventEmitter: EventEmitter2,`.

Hiện tại (dòng 312–317):

```ts
    const updated = await this.boardsRepository.updateMemberRole(
      member.id,
      dto.role,
    );

    return { userId: updated.userId, role: updated.role };
```

Chèn giữa:

```ts
    emitNotificationEvent(
      this.eventEmitter,
      NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED,
      {
        boardId,
        targetUserId,
        actorUserId: user.userId,
        oldRole: member.role,
        newRole: updated.role,
      },
    );
```

Early-return `member.role === dto.role` (dòng 301–303) đứng trước nên "đổi sang role cũ" không tới được emit. Admin tự đổi role mình: emitter **vẫn emit** (`targetUserId === actorUserId`), listener rule 1 loại actor → 0 notification. Chốt như vậy để emitter giữ một quy tắc duy nhất "đổi role thật = emit", không nhân bản logic loại actor. `removeMember` không emit.

Kiểm chứng: `npx jest src/modules/boards/boards.service.spec.ts`.

### [x] Bước 8 – Sửa spec hiện có và viết unit test mới

Mọi spec dùng `mock<EventEmitter2>()` từ `jest-mock-extended`, và `eventEmitter.emit.mockReturnValue(true)` trong `beforeEach` (tránh log debug "No listener" làm nhiễu output). Đặt tên theo `docs/testing/README.md`: `it('should <behavior> when <condition>')`.

**Spec hiện có phải sửa để compile:**

| Spec | Sửa |
| --- | --- |
| `cards.service.spec.ts` | `new CardsService(..., cardHistoryService, eventEmitter)`; dòng 35 `recordCardUpdate.mockResolvedValue(undefined)` → `mockResolvedValue([])` (nếu quên, `changedFields.length` ném `TypeError` ở mọi test update) |
| `card-history.service.spec.ts` | Thêm assert giá trị trả về (Bước 3) |
| `comments.service.spec.ts` | `new CommentsService(commentsRepository, cardsService, attachmentsService, eventEmitter)` |
| `invitations.service.spec.ts` | `new InvitationsService(..., emailProvider, eventEmitter)` |
| `boards.service.spec.ts` | `new BoardsService(boardsRepository, boardAccessService, boardMembersService, eventEmitter)` với `boardMembersService = mock<BoardMembersService>()` (hiện là `mock()` không kiểu) |

**Test mới — `cards.service.spec.ts`** (`describe('create')`, `describe('update')`, `describe('move')`):

- create: assignee `7`, actor `42` → `emit` gọi 1 lần với `('card.assigned', { card: { cardId, boardId, cardCode, title, columnId, assigneeUserId: 7, createdByUserId }, actorUserId: 42, assigneeUserId: 7 })`.
- create: không assignee → `emit` không gọi. create: assignee = actor (`42`) → không gọi.
- create: `createdBy: null`, `registeredByUserId: 42` → `card.createdByUserId === 42` (fallback).
- update: before `assigneeUserId: null` → after `7`, `recordCardUpdate` resolve `['assignee']` → 1 lần `card.updated`, `changes.assigneeUserId = { from: null, to: 7 }`, `changedFields: ['assignee']`, không có `changes.columnId`.
- update: `1 → 2`, `2 → null`, `7 → 42` (gán cho chính actor) → mỗi case đúng 1 `card.updated` với `from/to` tương ứng (không có `card.assigned`).
- update: assignee đổi id nhưng `recordCardUpdate` trả `[]` (trùng displayName) → vẫn emit với `changes.assigneeUserId`, `changedFields: []`.
- update: `columnId 3 → 4`, `recordCardUpdate` → `['status']` → 1 `card.updated` với `changes.columnId = { from: 3, to: 4 }`; **không** có event `card.status-changed`.
- update: đổi title + assignee + column cùng lúc → `emit` gọi **đúng 1 lần**, `changes` có cả 3 phần.
- update: before/after giống nhau, `recordCardUpdate` → `[]` → `emit` không gọi (delta rỗng, chỉ attachments).
- update: thứ tự gọi — `cardsRepository.update.mock.invocationCallOrder[0] < cardHistoryService.recordCardUpdate.mock.invocationCallOrder[0] < eventEmitter.emit.mock.invocationCallOrder[0]` (emit sau khi DB ghi và sau history).
- update: `cardsRepository.update` reject → không emit (đã có test "should not record history when the update itself fails", thêm assert `emit` not called).
- update: `eventEmitter.emit.mockImplementation(() => { throw new Error('listener boom') })` → `await expect(service.update(...)).resolves.toBeDefined()`; tương tự cho `create` và `move`.
- move: `prevColumnId 10 → nextColumnId 20` → 1 `card.status-changed` với `fromColumnId: 10, toColumnId: 20, card.columnId: 20`; `emit` sau `cardsRepository.move` (invocationCallOrder).
- move: `prevColumnId === nextColumnId` (setup `setupColumns()` cho cùng id) → không emit.
- move: `cardsRepository.move` reject → không emit.

**`comments.service.spec.ts`:**

- create `content: 'Hello @U-000001 and @U-000002'`, `ensureCardAccessible` → `9`, record `id: 5` → `emit('comment.created', { commentId: 5, cardId: 1, boardId: 9, actorUserId: 7, excerpt: 'Hello @U-000001 and @U-000002', mentionedUserCodes: ['U-000001', 'U-000002'] })`.
- create chỉ có file, `content` undefined → emit với `excerpt: ''`, `mentionedUserCodes: []`.
- create bị `BadRequestException` (không content, không file) → không emit; `ensureCardAccessible` reject → không emit; `commentsRepository.create` reject → không emit.
- `emit` ném → request vẫn resolve.
- `update`/`remove` → không gọi `emit`.

**`comments.utils.spec.ts`:** excerpt — chuỗi ngắn giữ nguyên; `'  a \n\n b  '` → `'a b'`; chuỗi 300 ký tự → độ dài `Array.from(result).length === 120` và kết thúc `…`; chuỗi 120 ký tự đúng → không có `…`; chuỗi toàn emoji 200 ký tự → không vỡ surrogate (`result` không chứa `�`, mỗi phần tử `Array.from` là 1 emoji); `''` → `''`. mention — `'@U-000001 rồi @U-000002'` → 2 code đúng thứ tự; lặp `@U-000001` 2 lần → 1; `'mail a@b.com'` → `[]`; `'@@U-000001'` → `[]`; `'x@U-000001'` → `[]`; `'(@U-000001)'`, `'\n@U-000001'` → match; `'@U'` → `[]` (min 2), `'@Ux'` → `['Ux']`; `'@u-000001'` → `['u-000001']` (giữ hoa/thường); gọi 2 lần liên tiếp cùng input → kết quả giống nhau (regex `g` không rò `lastIndex`).

**`invitations.service.spec.ts`:**

- createForBoard: `usersService.findByEmail` → user `id: 5, isActive: true`, `invitationsRepository.create` → `makeInvitationRecord({ id: 11, inviteeUserId: 5, token: 'tok' })` → `emit('invitation.created', { invitationId: 11, boardId: 1, boardTitle: 'Backlog Board', boardCode: 'BLB', inviteeUserId: 5, invitedByUserId: 1, role: 'MEMBER', token: 'tok' })`; thứ tự `emit` **trước** `emailProvider.sendEmail` (invocationCallOrder).
- createForBoard: `findByEmail` → null (chưa đăng ký) hoặc user `isActive: false` → record `inviteeUserId: null` → không emit (2 test).
- createForBoard: `sendEmail` reject `BusinessException(EMAIL_SERVICE_UNAVAILABLE, 503)` → request reject **nhưng** `emit` đã gọi 1 lần.
- createForBoard: `invitationsRepository.create` ném P2002 → `INVITATION_ALREADY_PENDING`, không emit.
- accept: `accept` → `makeInvitationRecord({ id: 11, invitedByUserId: 3, inviteeUserId: 10, role: 'PM', status: 'ACCEPTED' })`, user `10` → `emit('invitation.accepted', { invitationId: 11, boardId: 1, boardTitle, boardCode, inviteeUserId: 10, invitedByUserId: 3, role: 'PM' })`.
- accept: `invitedByUserId: null` → vẫn emit với `invitedByUserId: null`.
- accept: repository trả null (`INVITATION_INVALID_OR_EXPIRED`) → không emit; `ensureInvitationBelongsToUser`/`ensureInvitationStatusValid` ném → không emit.
- `resend`, `revoke`, `decline`, `bindPendingByEmail` → không gọi `emit`.

**`boards.service.spec.ts`** — thêm `describe('updateMemberRole')`:

- `getActiveMember` → `{ id: 3, boardId: 1, userId: 8, role: 'MEMBER', ... }`, `dto.role: 'PM'`, `boardsRepository.updateMemberRole` → `{ userId: 8, role: 'PM' }`, actor `7` → `emit('member.role-changed', { boardId: 1, targetUserId: 8, actorUserId: 7, oldRole: 'MEMBER', newRole: 'PM' })`; kết quả `{ userId: 8, role: 'PM' }`.
- role không đổi (`MEMBER → MEMBER`) → trả `{ userId, role }`, **không** gọi repository, không emit.
- actor tự đổi role mình (`targetUserId === user.userId`, ADMIN → PM, `countActiveAdmins` → 2) → **vẫn emit** (chốt: listener loại actor).
- ADMIN cuối cùng đổi xuống (`countActiveAdmins` → 1) → `CANNOT_REMOVE_LAST_ADMIN`, không emit.
- member không tồn tại/đã soft delete (`getActiveMember` → null) → `BOARD_MEMBER_NOT_FOUND`, không emit.
- `removeMember` → không emit.

**`notification-events.spec.ts`:**

- `NOTIFICATION_EVENT_EMITTER_OPTIONS` `toEqual({ wildcard: false, delimiter: '.', maxListeners: 20, verboseMemoryLeak: true, ignoreErrors: true })` (chặn drift với README 4.2).
- `NOTIFICATION_EVENTS` có đúng 10 giá trị, không trùng.
- `emitNotificationEvent` với `new EventEmitter2(NOTIFICATION_EVENT_EMITTER_OPTIONS)` thật: không listener → trả `false`; có listener `.on()` bình thường → `true` và listener nhận đúng payload; listener `.on()` ném đồng bộ → **không throw**, trả `false`, `Logger.prototype.error` được gọi (spy `jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)`).
- Smoke Nest: `Test.createTestingModule({ imports: [EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS)], providers: [ThrowingListener] })` với `ThrowingListener` có `@OnEvent(NOTIFICATION_EVENTS.CARD_ASSIGNED) handle() { this.calls += 1; throw new Error('boom'); }`; `await moduleRef.init()`; `await moduleRef.get(EventEmitterReadinessWatcher).waitUntilReady()`; `moduleRef.get(EventEmitter2).emit(...)` không throw và trả `true`; sau `await new Promise(setImmediate)` thì `calls === 1`; `await moduleRef.close()`. Test này đồng thời là canary cho `transformIgnorePatterns` (nếu quên Bước 1 sẽ lỗi `Cannot use import statement outside a module`).

Kiểm chứng: `npm test` — toàn bộ 43 suite cũ + 3 suite mới pass; `npm run test:cov` đạt cổng coverage D46 (module `src/modules/notifications/**` ≥ 85/80, global không thấp hơn baseline 60.27/51.25/51/60.19).

### [x] Bước 9 – Kiểm tra tổng và kiểm tra tay

```bash
npm run lint          # eslint --fix, không còn error (warn no-floating-promises không áp dụng vì emit đồng bộ)
npm run build
npm test
npm run test:cov
npm run dev:infra && npm run dev
```

Kiểm tra tay qua Swagger `http://localhost:8017/docs` (login `admin@example.com` / `Admin@123456`, board `PIPC` từ seed; cần user thứ hai `member@example.com` từ seed phần 01 để có assignee ≠ actor):

1. `PUT /api/v1/cards/{id}` với `assigneeUserId` = id của `member` → response 200, log có `[NotificationEvents] No listener registered for card.updated`.
2. Gọi lại đúng body đó → 200, **không** có dòng log mới (delta rỗng, assignee không đổi).
3. `PUT /api/v1/boards/supports/moving_card` sang cột khác → log `card.status-changed`; cùng cột → không log.
4. `POST /api/v1/cards/{id}/comments` với `content: "xin chào @U-000002"` → log `comment.created`.
5. `POST /api/v1/boards/{id}/invitations` email `member@example.com` (đã là member → 409, không log) và một email chưa đăng ký → 201, **không** log `invitation.created`.
6. `PATCH /api/v1/boards/{id}/members/{memberUserId}` `{ "role": "PM" }` → log `member.role-changed`; gọi lại `PM` → không log.

Dòng log debug này sẽ tự biến mất khi phần 03 đăng ký listener (`emit` trả `true`).

## Case cần cover

**Cards – create**

- [x] Tạo card có `assigneeUserId` ≠ actor → emit `card.assigned` 1 lần, `assigneeUserId` = assignee, `card.createdByUserId` = actor.
- [x] Tạo card không assignee → không emit.
- [x] Tạo card tự gán mình (`assigneeUserId === user.userId`) → không emit (contract), không có event nào khác.
- [x] Tạo card fail (403 role, 404 column, 400 date range, upload lỗi, `$transaction` lỗi) → không emit (exception trước dòng emit).
- [x] `card.createdBy` null (dữ liệu cũ) → `createdByUserId` fallback `registeredByUserId`, cuối cùng `null`.

**Cards – update (một event `card.updated` duy nhất)**

- [x] assignee `null → A` → emit `card.updated` với `changes.assigneeUserId {null→A}`; listener (03) suy ra `CARD_ASSIGNED` cho A.
- [x] assignee `A → B` → emit với `{A→B}`; B nhận `CARD_ASSIGNED` ở phần 03; **A bị gỡ không nhận gì** (D24, mặc định; đổi thì thêm rule ở phần 03, emitter không cần đổi).
- [x] assignee `A → null` → không có `CARD_ASSIGNED`; vẫn emit `card.updated` với `{A→null}` và `changedFields` chứa `assignee` (người tạo card được báo `CARD_UPDATED` ở phần 03; A không nhận).
- [x] assignee `A → A` (gửi lại cùng id) → không có `changes.assigneeUserId`; nếu không đổi gì khác → không emit.
- [x] assignee `A → actor` (actor tự gán mình) → **vẫn emit** `card.updated` (người tạo card vẫn cần biết); listener loại actor nên actor không nhận `CARD_ASSIGNED`.
- [x] Hai assignee trùng `displayName` đổi cho nhau → delta không có `assignee`, `changedFields` có thể rỗng, nhưng `changes.assigneeUserId` vẫn có vì so theo id → emit.
- [x] `PUT /cards/:id` đổi `columnId` → emit `card.updated` với `changes.columnId {3→4}` (không emit `card.status-changed`); listener map thành `CARD_STATUS_CHANGED`. Cùng một hành động FE chỉ gọi một trong hai endpoint (`PUT /cards/:id` ở issue detail, `moving_card` ở Kanban) → không bao giờ 2 event cho 1 hành động.
- [x] Gửi `columnId` bằng cột hiện tại → `columnChanged` false, không có `changes.columnId`, không có `status` trong delta.
- [x] Đổi title + assignee + column + dueDate trong một request → `emit` đúng **1** lần, `changes` có `assigneeUserId`, `columnId`, `changedFields` gồm 4 key; không phải 3–4 event.
- [x] Request không đổi gì (body giống giá trị hiện tại) → delta undefined → `[]` → không emit.
- [x] Chỉ thêm/gỡ attachment → attachments không nằm trong `toDiffable` → không delta → không emit (giới hạn chấp nhận, ghi ở Rủi ro).
- [x] Chỉ đổi `description` (kể cả text dài đi qua text-diff) → `changedFields: ['description']` → emit.
- [x] Ghi comment SYSTEM (history) lỗi → `recordCardUpdate` nuốt lỗi, vẫn trả key → **vẫn emit** (notification không phụ thuộc history).
- [x] `cardsRepository.update` ném → không emit, không history.
- [x] `findActiveById` sau update trả null (card bị xóa giữa chừng) → 404 `CARD_NOT_FOUND`, không emit dù DB đã update (edge, chấp nhận).
- [x] Thứ tự bắt buộc: `cardsRepository.update` → attachments → `findActiveById` → `recordCardUpdate` → `emit` → `return`; emit không nằm trong callback `$transaction` của repository.

**Cards – move**

- [x] `prevColumnId !== nextColumnId` → emit `card.status-changed` với `fromColumnId/toColumnId`, `card.columnId = nextColumnId`, `card.assigneeUserId/createdByUserId` từ record trước move.
- [x] `prevColumnId === nextColumnId` (reorder cùng cột qua endpoint này) → không emit.
- [x] Mọi lỗi validate move (`COLUMN_NOT_FOUND`, `MOVE_CARD_*`) hoặc `cardsRepository.move` ném → không emit.
- [x] Move không ghi SYSTEM comment (hiện trạng) → không có `changedFields`; payload đủ để phần 03 không cần history.

**Comments**

- [x] Comment type `USER` có nội dung → emit `comment.created` với `commentId`, `cardId`, `boardId` (từ `ensureCardAccessible`), `actorUserId`, `excerpt`, `mentionedUserCodes`.
- [x] Comment type `SYSTEM` do `CardHistoryService` tạo qua repository → **không** emit (không đi qua `CommentsService.create`).
- [x] Comment chỉ có attachment, `content` rỗng/undefined → vẫn emit, `excerpt: ''`, `mentionedUserCodes: []`.
- [x] Không content, không file → 400, không emit. Card không tồn tại/đã soft delete → 404 trước emit. GUEST → 403 trước emit.
- [x] Nội dung > 120 ký tự → `excerpt` ≤ 120 ký tự (đếm code point), kết thúc `…`, xuống dòng/nhiều space gộp thành 1 space.
- [x] Nội dung tiếng Việt có dấu, emoji → cắt theo code point, không sinh ký tự lỗi.
- [x] Mention `@U-000001` không tồn tại / không phải member / tự mention chính mình → emitter **vẫn gửi danh sách thô**; listener (08) lọc tồn tại + member active + loại actor. Trách nhiệm chốt: emitter không query user.
- [x] Mention trùng nhiều lần → dedupe, giữ thứ tự xuất hiện. Hoa/thường giữ nguyên như gõ; normalize (nếu cần) là việc của phần 08.
- [x] Email trong comment (`a@b.com`) → không bị coi là mention (lookbehind). `@@U-1`, `x@U-1`, `@U` (1 ký tự) → không match.
- [x] Mention nằm trong code block markdown vẫn được parse (giới hạn chấp nhận, ghi Rủi ro).
- [x] `update`/`remove` comment → không emit.

**Invitations**

- [x] Mời email của user **đã đăng ký và active** → `inviteeUserId` ≠ null → emit `invitation.created` với `token`, `boardTitle`, `boardCode`, `role`, `invitedByUserId = inviter.id`.
- [x] Mời email chưa đăng ký hoặc user `isActive: false` → `inviteeUserId` null → **không** emit; khi người đó đăng ký + verify, `bindPendingByEmail` set `inviteeUserId` nhưng **không emit** (D31; họ thấy lời mời ở banner dashboard).
- [x] Người đó sau đó `accept` → **vẫn emit** `invitation.accepted` cho `invitedByUserId`.
- [x] Emit `invitation.created` xảy ra **trước** `sendInvitationEmail`; Brevo lỗi → request 503 nhưng event đã phát và invitation đã trong DB (fail-sau-emit cố ý).
- [x] Trùng lời mời PENDING (P2002 → 409) → không emit. Email đã là member active (409) → không emit. Board/inviter không tồn tại (404) → không emit.
- [x] `resend` (token mới) → không emit lại; token trong notification cũ có thể vô hiệu, FE `/invitations/[token]` đã xử lý token sai.
- [x] `accept` thành công → emit `invitation.accepted` với `inviteeUserId = user.userId`, `invitedByUserId` có thể null.
- [x] `accept` khi inviter đã bị xóa tài khoản (`invitedByUserId` null do SetNull) → payload `invitedByUserId: null`, listener bỏ qua.
- [x] `accept` khi inviter đã rời board (soft delete member) → `invitedByUserId` vẫn có giá trị; listener rule 3 (member active) loại inviter → 0 notification; emitter không kiểm tra.
- [x] `accept` lần 2 / hết hạn / REVOKED → `INVITATION_INVALID_OR_EXPIRED` (403), không emit. Sai người (`INVITATION_NOT_FOUND`, `INVITATION_EMAIL_MISMATCH`) → không emit.
- [x] `decline`, `revoke` → không emit.

**Board member role**

- [x] Đổi role thật (`MEMBER → PM`) → emit `member.role-changed` với `oldRole/newRole/targetUserId/actorUserId/boardId` sau `boardsRepository.updateMemberRole`.
- [x] Đổi sang role hiện tại → early-return, không gọi repository, không emit.
- [x] Admin tự đổi role mình → emitter **vẫn emit**; listener loại actor → không notification. (Chốt: emitter không biết rule người nhận.)
- [x] ADMIN cuối cùng hạ cấp → 409 `CANNOT_REMOVE_LAST_ADMIN`, không emit.
- [x] Target không phải member hoặc đã soft delete → 404 `BOARD_MEMBER_NOT_FOUND`, không emit.
- [x] Actor không phải ADMIN/PM → `BoardRolesGuard` 403 trước service, không emit.
- [x] `DELETE /boards/:id/members/:userId` → không emit (ngoài phạm vi).
- [x] `BoardMembersService.updateRole` (không có caller thật) → không đụng; nếu sau này có luồng dùng nó phải tự emit.

**Emit, hạ tầng, đồng thời**

- [x] Mọi emit đặt sau `await repository...` đã trả về (repository tự đóng `$transaction`), không có `emit` trong repository hay trong callback `$transaction`; review bằng `grep -rn "emitNotificationEvent" src/modules` chỉ thấy trong 4 service.
- [x] Sau emit chỉ còn map response thuần (`toCardResponse`, `toResponse`, `toInvitationResponse`, literal) — ngoại lệ duy nhất là `invitation.created` trước email (cố ý).
- [x] Chưa có listener (phần 02) → `emit` trả `false`, log debug, request 200/201 bình thường.
- [x] Listener `@OnEvent` ném lỗi (đồng bộ hoặc async) → Nest wrapper `suppressErrors` (mặc định true) log `Logger('Event')`, `emit` không throw → request 200. Kiểm chứng bằng smoke spec.
- [x] Listener đăng ký tay `.on()` ném đồng bộ hoặc `emit` bị mock ném → helper try/catch nuốt, log error, request 200. Kiểm chứng bằng unit test 4 service.
- [x] Emit `error` event không có listener → `ignoreErrors: true` không crash process (không dùng trong code, chỉ là lưới an toàn).
- [x] Quên `EventEmitterModule.forRoot` → app fail ngay lúc bootstrap "Nest can't resolve dependencies of the CardsService (..., ?)" — phát hiện bằng `npm run start:dev`, không âm thầm.
- [x] Quên sửa `transformIgnorePatterns` → `notification-events.spec.ts` và 4 service spec fail `Cannot use import statement outside a module`.
- [x] Node < 22.12 → `require(esm)` lỗi lúc start; kiểm `node -v` và `docker run --rm node:22-alpine node -v`.
- [x] DB lỗi ở bất kỳ repository → exception trước emit → không emit (không có notification "ma").
- [x] Hai request update cùng card gần đồng thời → mỗi request emit 1 event với before/after của chính nó (before có thể stale vì read-then-write hiện có; hai người nhận có thể thấy 2 thông báo) — chấp nhận, không thêm lock.
- [x] Cùng actor mở 2 tab, gửi 2 request → 2 event độc lập (emitter không gộp; gộp theo thời gian là việc FE/phần 07).
- [x] Thứ tự event giữa 2 request khác nhau không được cam kết; payload tự đủ (snapshot) nên listener không cần thứ tự.

**Quyền, dữ liệu xóa mềm, bảo mật, i18n**

- [x] Mọi emit chỉ xảy ra sau khi kiểm quyền hiện có pass (`ensureRole`/`ensureMember`/`ensureCardAccessible`/`BoardRolesGuard`) → request 401/403/404/410 không sinh event.
- [x] Card `deletedAt != null` → `findActiveById`/`findActiveBoardId` trả null → 404 trước emit (update, move, comment).
- [x] Board bị soft delete (chưa có endpoint) → `ensureMember` 404 trước emit.
- [x] Payload không chứa email, password hash, refresh token; chỉ có id, `cardCode`, `title`, `excerpt`, `role`, và `token` lời mời (đi tới chính invitee — người vốn đã nhận token qua `/me/invitations`).
- [x] `excerpt` là nội dung người dùng gõ (có thể nhạy cảm) → chỉ được ghi cho người nhận đã qua lọc member ở phần 03; `mentionedUserCodes` thô phải được phần 08 lọc member để không lộ card cho người ngoài board.
- [x] `changedFields` là key tiếng Anh ổn định (`title, status, milestone, ...`) khớp `FIELD_LABEL_KEYS` FE; BE không dịch, không phụ thuộc `Accept-Language`.
- [x] `excerpt` giữ nguyên ngôn ngữ/markdown người dùng gõ; BE không dịch, không strip markdown.
- [x] Role trong payload là enum Prisma (`ADMIN|PM|MEMBER|GUEST`), FE dịch bằng `settings.members.roleOptions.*`.

## Test

### [x] Unit

- Sửa để compile và pass: `cards.service.spec.ts`, `card-history.service.spec.ts`, `comments.service.spec.ts`, `invitations.service.spec.ts`, `boards.service.spec.ts` (chi tiết Bước 8).
- Mới: `notification-events.spec.ts`, `comments.utils.spec.ts`.
- Lệnh: `npm test`; `npm run test:cov` đạt cổng coverage D46 (module `src/modules/notifications/**` ≥ 85/80, global không thấp hơn baseline 60.27/51.25/51/60.19) — `notification-events.ts` và `comments.utils.ts` có spec riêng nên global không tụt. Lưu ý `npm run test:cov` **exit 1** vì `coverageThreshold` trong `package.json` vốn đã fail từ baseline; đọc bảng số, không đọc exit code.

### [x] E2E / kiểm tra tay

- Phần này không thêm `*.e2e-spec.ts` (hạ tầng e2e chưa có spec nào; REST không đổi contract). `test/e2e/create-app.ts` import nguyên `AppModule` nên `EventEmitterModule` tự có trong e2e sau này, không cần Redis.
- Kiểm tra tay 6 bước ở Bước 9 qua Swagger, đối chiếu log `No listener registered for <event>`; đặc biệt bước 2 (gọi lại body cũ không sinh log) và bước 5 (email chưa đăng ký không sinh log).
- Kiểm tra tay lỗi listener: tạm thêm một provider `@OnEvent('card.updated') () => { throw new Error('x') }` vào bất kỳ module (không commit), `PUT /cards/:id` → vẫn 200, log có `[Event] x`. Xóa provider tạm trước khi commit.

## Tiêu chí hoàn thành

- [x] `npm run lint`, `npm run build`, `npm test`, `npm run test:cov` pass; `node -e "require('@nestjs/event-emitter')"` chạy được trên Node dev và trong image `node:22-alpine`.
- [x] `grep -rn "\.emit(" src/` chỉ ra đúng 1 dòng trong `notification-events.ts` (hiện tại `src/` chưa có `.emit(` nào; mọi emit đi qua `emitNotificationEvent`); `grep -rln "emitNotificationEvent(" src/modules` chỉ ra `notification-events.ts`, spec của nó và 4 service: cards, comments, invitations, boards.
- [x] Không file nào trong `src/modules/notifications/` ngoài `notification-events.ts` + spec (phần 03 mới tạo module).
- [x] `notification-events.ts` khớp README 4.2 từng tên (10 event, 11 interface/type, 2 hằng) + 2 export bổ sung đã ghi vào "Thay đổi contract đề xuất".
- [x] Mọi case trong "Case cần cover" đã tick; 6 bước kiểm tra tay đã làm.
- [x] Commit trong `BE/`: `feat: emit notification domain events from cards, comments, invitations and boards` (+ `package-lock.json`), không gộp 4 file đang sửa sẵn.
- [x] Cập nhật `Trạng thái` phần 02 trong README mục 2 và `Progress Summary` cuối file này.

## Rủi ro và ghi chú riêng phần này

- **`@nestjs/event-emitter@12` là ESM-only** (README 4.9 chỉ ghi "nếu cần"). Hệ quả đã xử lý: `require(esm)` cần Node ≥ 22.12 (dev 24.14.1 OK; kiểm `docker run --rm node:22-alpine node -v` trước khi build image — nếu < 22.12 thì pin `node:22.12-alpine` trở lên, nhưng `Dockerfile` đang có thay đổi chưa commit của người khác, phải phối hợp); jest cần `transformIgnorePatterns`; Node 22 có thể in `ExperimentalWarning` về `require(esm)` khi start — vô hại. **Fallback** nếu vướng: `npm i @nestjs/event-emitter@3.1.0` — CJS, peer `^10 || ^11`, cùng API (`forRoot` global mặc định, `OnEvent` với `suppressErrors ?? true` — đã xác minh trong tarball), không cần sửa jest; khi đó ghi lại D27.
- **Lệch README 4.2**: file `notification-events.ts` có thêm `NOTIFICATION_EVENT_EMITTER_OPTIONS` và `emitNotificationEvent`; README bảo đặt options literal trong `AppModule`. Lý do: một nguồn sự thật cho options (spec kiểm tra drift) và typed emit + try/catch một chỗ. Nếu không duyệt, thay bằng `this.eventEmitter.emit(...)` trực tiếp trong 4 service + options literal trong `AppModule`; test "emit ném → request 200" khi đó chỉ còn smoke spec Nest (không test được ở tầng service).
- **Lệch README bảng "Điểm emit"**: `card.status-changed` từ `move` ghi snapshot `columnId = nextColumnId` (trạng thái sau) — README không nói rõ; ghi vào contract change để phần 03 dùng `fromColumnId/toColumnId`, không dùng `card.columnId`.
- `emit()` đồng bộ: listener phần 03 phải là `async` (hoặc `@OnEvent(..., { async: true })`) để không kéo dài request; phần này không kiểm soát được, ghi vào phần 03.
- `changedFields` chứa cả `status`/`assignee` khi cột/assignee đổi → phần 03 khi tạo `CARD_UPDATED` payload có thể muốn loại 2 key này nếu đã tách thành `CARD_STATUS_CHANGED`/`CARD_ASSIGNED`; quyết định thuộc phần 03.
- Cập nhật chỉ attachments không tạo event; muốn có `CARD_ATTACHMENT_ADDED` phải thêm type mới (ngoài phạm vi).
- `excerpt` không strip markdown (`**bold**`, link, code block) và mention trong code block vẫn được parse — chấp nhận, FE render text thuần; nếu cần, thêm strip đơn giản ở `comments.utils.ts` sau.
- `MENTION_REGEX` có cờ `g`: chỉ dùng qua `matchAll`; không `.test()` ở nơi khác (BE và FE mirror ở phần 09).
- Emit `invitation.created` trước email là fail-sau-emit cố ý; nếu muốn "chỉ báo khi email đã gửi" thì đảo thứ tự và chấp nhận mất notification khi Brevo lỗi (ngược README).
- Thay đổi constructor 4 service làm 5 spec phải sửa (đã liệt kê); ai đang có branch khác chạm 4 service này sẽ conflict ở constructor — thông báo trước khi merge.
- Debug log `No listener registered for <event>` xuất hiện ở mọi mutation cho tới khi phần 03 xong; nếu thấy ồn, hạ xuống `verbose` — không xóa vì là công cụ kiểm chứng tay.
- `maxListeners: 20` là theo từng event; Phase 1–3 mỗi event có 1–2 listener (03 + 05 cho `user.session-ended`) nên còn xa ngưỡng.

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README 4.2 + D36; (2) nhận → README 4.9 bảng "Package ESM-only" (bổ sung D27), `test/jest-e2e.json` và `package.json` vào danh sách file 4.8; (3) nhận → README 4.2 phần "Ghi rõ ngữ nghĩa snapshot" + D37; (4) nhận → README 4.8 (`comments.utils.ts` + spec, `notification-events.spec.ts`); (5) nhận → README 4.2 (D37, gạch đầu dòng `member.role-changed`).

1. README 4.2: cho phép `notification-events.ts` có thêm 2 export `NOTIFICATION_EVENT_EMITTER_OPTIONS` và `emitNotificationEvent(emitter, event, payload)`; `AppModule` dùng `EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS)`; quy tắc "module nghiệp vụ chỉ emit" đọc là "chỉ gọi `emitNotificationEvent`".
2. README 4.9 / D27: ghi rõ `@nestjs/event-emitter@12` ESM-only → bắt buộc thêm `@nestjs/event-emitter` vào `jest.transformIgnorePatterns` và yêu cầu Node ≥ 22.12; ghi fallback `@3.1.0` (CJS).
3. README bảng "Điểm emit": `card.status-changed` — `card.columnId` trong snapshot = `toColumnId`; `card.updated` — snapshot là trạng thái sau (đã ghi) và `changes.assigneeUserId` so theo id, không theo delta.
4. README 4.8: thêm `src/modules/comments/comments.utils.ts` (+ `.spec.ts`) và `src/modules/notifications/notification-events.spec.ts` vào danh sách file phần 02.
5. README 4.3 dòng `MEMBER_ROLE_CHANGED` và "Điểm emit": ghi rõ emitter vẫn emit khi actor đổi role chính mình; việc loại actor thuộc listener (đã ngầm hiểu, nay ghi tường minh).

## Progress Summary

- **Tasks Completed:** 11/11
- **Status:** Done (13/10/2026)
- **Verification:** `@nestjs/event-emitter@12.0.1` (ESM-only) `require()` được trên Node 24.14.1; `transformIgnorePatterns` đã thêm; `npm run build` pass; `npm test` 47 suite / 640 test pass (2 suite mới `notification-events.spec.ts`, `comments.utils.spec.ts`; `attachments.module.spec.ts` phải import `EventEmitterModule.forRoot` vì các service đã inject `EventEmitter2` — đúng canary "quên forRoot → fail DI"); `grep "\.emit(" src/` chỉ ra `notification-events.ts`; `emitNotificationEvent(` chỉ xuất hiện ở `notification-events.ts` + spec + 4 service. Kiểm tra tay 6 bước bằng curl trên `node dist/main.js` (DB dev): `PUT /cards/1 {assigneeUserId: member}` → 1 dòng `No listener registered for card.updated`, gọi lại cùng body → không có dòng mới; `moving_card` sang cột khác → `card.status-changed`, cùng cột → không; `POST /cards/1/comments` → `comment.created`; mời `member@example.com` → 409 không log, mời email chưa đăng ký → 201 không log `invitation.created`; `PATCH members/8 {role: PM}` → `member.role-changed`, gọi lại `PM` → không log. Dữ liệu dev đã trả về như cũ sau kiểm tra.
- **Ghi chú:** `npm run lint` vẫn báo 1 lỗi có sẵn ở `invitations.service.ts` (`no-unsafe-enum-comparison` tại `ensureInvitationStatusValid`, tồn tại trước phần này) và các spec hiện có vốn đã có nhiều lỗi `no-unsafe-*`/`unbound-method` từ trước (cards spec: 149 lỗi baseline); file runtime mới/sửa và 2 spec mới không có lỗi lint. Coverage global sau phần này 55.83/45.47/47.57/55.62 (baseline ghi trong plan 60.27/51.25/51/60.19 là số cũ trước khi module AI được thêm; `src/modules/notifications/**` 100%).
