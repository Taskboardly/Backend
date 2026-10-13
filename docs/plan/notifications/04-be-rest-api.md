# Notification – Phần 04: BE – REST API /v1/me/notifications

> Phụ thuộc: 03 · Phase: 1 · Ước lượng: 8 giờ · Trạng thái: [x] Done (13/10/2026)

Mọi lệnh trong file chạy tại `/home/hiunt/Documents/Hiu/Backlog/BE` (git repo riêng, branch `dev`). Contract endpoint, DTO, cursor, ErrorCode: xem README mục 4.4, 4.5; envelope: README mục 4.5 + D10–D14. File này không lặp lại contract, chỉ ghi cách làm và cách kiểm chứng.

## Mục tiêu

FE gọi được 5 endpoint `GET /v1/me/notifications`, `GET /v1/me/notifications/unread-count`, `PATCH /v1/me/notifications/:id/read`, `POST /v1/me/notifications/read-all`, `DELETE /v1/me/notifications/:id` bằng cookie `accessToken`, nhận đúng body sau `ResponseInterceptor` như bảng README mục 4.5, phân trang cursor ổn định, chỉ thấy thông báo của chính mình. Swagger `/docs` và `docs/api/notifications.md` mô tả đúng shape thực tế; e2e chạy trên Postgres testcontainers pass.

## Điều kiện bắt đầu

Phần 01, 02, 03 đã `Done` trong bảng README mục 2. Kiểm tra nhanh:

```bash
npx prisma validate
grep -n "model Notification " prisma/schema.prisma            # 01: có model
ls src/modules/notifications/notifications.module.ts \
   src/modules/notifications/notifications.service.ts \
   src/modules/notifications/repositories/notifications.repository.ts \
   src/modules/notifications/notification-payload.types.ts \
   src/modules/notifications/ports                          # 03: có đủ file
grep -n "'notifications'" test/e2e/db-reset.helper.ts        # 01: đã thêm bảng vào TABLES
grep -n "NotificationsModule" src/app.module.ts              # 03: đã import vào AppModule
npm test -- src/modules/notifications                        # spec của 03 xanh
npm run build                                                # baseline xanh
docker info > /dev/null && echo "docker ok"                  # e2e cần Docker
```

Phần này **giả định phần 03 cung cấp** (theo README mục 4.8, dòng `notifications.service.ts # 03` và `repositories/notifications.repository.ts # 03`). Bước 1 đối chiếu và chốt chữ ký; nếu 03 đã viết khác thì sửa về đúng bảng này (đây là contract nội bộ giữa 03 và 04):

| Thành phần (03) | Chữ ký phần 04 cần | Ghi chú |
| --- | --- | --- |
| `notificationSelect`, `NotificationRecord` | `export const notificationSelect = {...} satisfies Prisma.NotificationSelect; export type NotificationRecord = Prisma.NotificationGetPayload<{ select: typeof notificationSelect }>` | README mục 4.4; có `actor { id, displayName, avatar }`, `createdAt`, `readAt`, `payload` |
| `NotificationsRepository.findPage` | `findPage(recipientUserId: number, opts: { take: number; unreadOnly: boolean; boardId?: number; after?: NotificationCursor }): Promise<{ items: NotificationRecord[]; total: number }>` | `after` là cursor **đã decode** (`{ createdAt: Date; id: number }`); `total` đếm theo filter, **không** áp cursor |
| `NotificationsRepository.countUnread` | `countUnread(recipientUserId: number): Promise<number>` | `WHERE recipient_user_id = ? AND read_at IS NULL AND deleted_at IS NULL` |
| `NotificationsRepository.findOwnedById` | `findOwnedById(recipientUserId: number, id: number): Promise<NotificationRecord \| null>` | `where: { id, recipientUserId, deletedAt: null }` |
| `NotificationsRepository.markRead` | `markRead(recipientUserId: number, id: number): Promise<number>` | `updateMany({ where: { id, recipientUserId, readAt: null, deletedAt: null }, data: { readAt: new Date() } })` → trả `count` |
| `NotificationsRepository.markAllRead` | `markAllRead(recipientUserId: number, boardId?: number): Promise<number>` | `updateMany({ where: { recipientUserId, readAt: null, deletedAt: null, ...(boardId !== undefined ? { boardId } : {}) } })` → `count` |
| `NotificationsRepository.softDelete` | `softDelete(recipientUserId: number, id: number): Promise<number>` | `updateMany({ where: { id, recipientUserId, deletedAt: null }, data: { deletedAt: new Date() } })` → `count` |
| `NotificationsService.toResponse` | `private toResponse(record: NotificationRecord): NotificationResponseDto` | `readAt`/`createdAt` → `toISOString()`; `payload as unknown as NotificationPayload` |
| `NOTIFICATION_PUBLISHER` | `NotificationPublisher.publishUnreadCount(userId, unreadCount)` no-op | README mục 4.7; 04 gọi sau markRead/markAllRead/remove |
| `test/factories/notification.factory.ts` | `makeNotificationRecord(over?)` | dùng trong spec của 04 |

Ownership luôn nằm trong `where` của `updateMany` (không tách `find` rồi `update`) để chống race giữa hai tab và chống IDOR.

## Phạm vi

### Làm

- `NotificationsController` (`@Controller('me/notifications')`, D15) với 5 endpoint, `@CurrentUser() user: JwtPayload`, không nhận `userId` từ client.
- `ListNotificationsQueryDto`, `MarkAllReadDto` (class-validator + class-transformer, boolean từ query string theo README mục 4.5).
- `cursor.codec.ts` (`encodeCursor`/`decodeCursor`) + xử lý cursor hỏng → 400 `NOTIFICATION_INVALID_CURSOR`.
- Response DTO có `@ApiProperty` (`NotificationActorDto`, `NotificationResponseDto`, `NotificationListResponseDto`, `UnreadCountResponseDto`, `MarkAllReadResponseDto`, `DeleteNotificationResponseDto`).
- Hoàn thiện `NotificationsService.list/markRead/markAllRead/remove/unreadCount` để controller gọi trực tiếp; gọi `publishUnreadCount` sau khi ghi.
- `ErrorCode` + `ERROR_MESSAGES` nhóm `// Notification`.
- `decorators/notifications-swagger.decorator.ts` theo pattern `me-swagger.decorator.ts`.
- `docs/api/notifications.md` (5 endpoint) pass `check_api_docs.py`.
- e2e `test/e2e/notifications.e2e-spec.ts` (file e2e đầu tiên của repo) + sửa `test/e2e/create-app.ts` để có envelope/filter thật và không bị throttle.
- Unit: `cursor.codec.spec.ts`, `dto/notification.dto.spec.ts`, bổ sung case cho `notifications.service.spec.ts`.

### Không làm (thuộc phần khác — ghi số phần)

- Schema, migration, seed, `db-reset.helper.ts` (01).
- Emit event, listener, `RecipientsResolver`, `dispatch()`, `NotificationContextRepository`, ports no-op, module wiring cơ bản (03).
- Socket.IO, `publishUnreadCount` thật, `notification.session` (05).
- `GET/PUT /v1/me/notification-preferences`, `NotificationPreferencesController`, `NOTIFICATION_PREFERENCE_INVALID` được **khai báo** ở đây (cùng nhóm enum) nhưng chỉ dùng ở 08.
- FE service/hook/UI (06, 07). Cache Redis cho `unreadCount`, partial index (10).
- Không viết controller spec (repo không có pattern `*.controller.spec.ts`; controller được phủ bằng e2e).

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `src/common/exceptions/error-code.ts` | Sửa | Thêm nhóm `// Notification` (3 code) |
| `src/common/constants/error-code.constant.ts` | Sửa | Thêm 3 message (Record exhaustive) |
| `src/modules/notifications/cursor.codec.ts` | Mới | `NotificationCursor`, `encodeCursor`, `decodeCursor` |
| `src/modules/notifications/cursor.codec.spec.ts` | Mới | roundtrip, cursor hỏng, biên |
| `src/modules/notifications/dto/notification.dto.ts` | Mới | `ListNotificationsQueryDto`, `MarkAllReadDto`, hằng `NOTIFICATION_LIST_DEFAULT_LIMIT=20`, `NOTIFICATION_LIST_MAX_LIMIT=50` |
| `src/modules/notifications/dto/notification.dto.spec.ts` | Mới | validate bằng `plainToInstance` + `validate` (pattern `comment.dto.spec.ts`) |
| `src/modules/notifications/dto/notification-response.dto.ts` | Mới hoặc Sửa | 6 class DTO có `@ApiProperty`; nếu 03 đã tạo `NotificationActorDto`/`NotificationResponseDto` thì chỉ thêm decorator + 4 class còn lại |
| `src/modules/notifications/notifications.service.ts` | Sửa | `list` dùng `decodeCursor`/`encodeCursor`; `markRead`/`markAllRead`/`remove`/`unreadCount` trả DTO đúng README; `publishUnreadCountSafely` |
| `src/modules/notifications/notifications.service.spec.ts` | Sửa | Thêm describe cho 5 method REST |
| `src/modules/notifications/notifications.controller.ts` | Mới | 5 route |
| `src/modules/notifications/decorators/notifications-swagger.decorator.ts` | Mới | `ApiNotificationsControllerDocs` + 5 hàm `Api...Docs` |
| `src/modules/notifications/notifications.module.ts` | Sửa | Thêm `controllers: [NotificationsController]` |
| `test/e2e/create-app.ts` | Sửa | Đăng ký `HttpExceptionFilter`, `ResponseInterceptor`; override `ThrottlerStorage` |
| `test/e2e/notifications.e2e-spec.ts` | Mới | e2e 5 endpoint |
| `docs/api/notifications.md` | Mới | 5 endpoint theo `docs/api/README.md` |
| `docs/plan/notifications/README.md` | Sửa | Đổi `Trạng thái` phần 04 khi xong; ghi mục 6 nếu đổi contract |

## Các bước thực hiện

### [x] Bước 1 – Đối chiếu API phần 03 và chốt chữ ký (0.5 giờ)

Mở `notifications.service.ts`, `repositories/notifications.repository.ts`, `dto/` của phần 03 và so với bảng "Điều kiện bắt đầu". Ghi lại lệch (nếu có) vào "Rủi ro và ghi chú" của file này rồi sửa **về phía bảng** (không sửa bảng cho khớp code). Điểm hay lệch:

- 03 viết `list()` nhận cursor thô `string` → chuyển việc decode vào bước 6 (service gọi `decodeCursor`), repository chỉ nhận `after` đã decode.
- 03 viết `markRead`/`softDelete` kiểu `findFirst` rồi `update` → đổi sang `updateMany` có `recipientUserId` trong `where` (bảng trên).
- 03 chưa có `NotificationResponseDto` (README ghi file này thuộc 04) mà `dispatch()` đang trả record thô cho publisher → bước 5 tạo DTO và 03 map bằng `toResponse`.

Kiểm chứng: `npx tsc --noEmit -p tsconfig.json` xanh sau khi sửa chữ ký (chưa thêm file mới).

### [x] Bước 2 – ErrorCode và ERROR_MESSAGES (0.25 giờ)

`src/common/exceptions/error-code.ts` hiện kết thúc:

```ts
  // Board Invitation
  INVITATION_NOT_FOUND = 'INVITATION_NOT_FOUND',
  ...
  USER_ALREADY_MEMBER = 'USER_ALREADY_MEMBER',
  INVITATION_INVALID_OR_EXPIRED = 'INVITATION_INVALID_OR_EXPIRED',
}
```

Chèn trước dấu `}` đóng enum, sau `INVITATION_INVALID_OR_EXPIRED`:

```ts

  // Notification
  NOTIFICATION_NOT_FOUND = 'NOTIFICATION_NOT_FOUND',
  NOTIFICATION_INVALID_CURSOR = 'NOTIFICATION_INVALID_CURSOR',
  NOTIFICATION_PREFERENCE_INVALID = 'NOTIFICATION_PREFERENCE_INVALID',
```

`src/common/constants/error-code.constant.ts` hiện kết thúc:

```ts
  [ErrorCode.INVITATION_INVALID_OR_EXPIRED]:
    'Invitation is invalid or has expired',
  [ErrorCode.USER_ALREADY_MEMBER]: 'User is already a board member',
};
```

Chèn trước `};`:

```ts

  // Notification
  [ErrorCode.NOTIFICATION_NOT_FOUND]: 'Notification not found',
  [ErrorCode.NOTIFICATION_INVALID_CURSOR]: 'Notification cursor is invalid',
  [ErrorCode.NOTIFICATION_PREFERENCE_INVALID]:
    'Notification preference item is invalid',
```

Kiểm chứng: `npx tsc --noEmit -p tsconfig.json` (thiếu message → lỗi compile vì `Record<ErrorCode, string>`); `npm test -- src/common` vẫn xanh.

### [x] Bước 3 – cursor.codec.ts + spec (1 giờ)

Tạo `src/modules/notifications/cursor.codec.ts`:

```ts
import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';

export interface NotificationCursor {
  createdAt: Date;
  id: number;
}

const SEPARATOR = '|';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const POSITIVE_INT_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_CURSOR_LENGTH = 128;
const MAX_INT32 = 2_147_483_647;

const invalidCursor = () =>
  new BusinessException(
    ErrorCode.NOTIFICATION_INVALID_CURSOR,
    HttpStatus.BAD_REQUEST,
  );

export const encodeCursor = (cursor: NotificationCursor): string =>
  Buffer.from(
    `${cursor.createdAt.toISOString()}${SEPARATOR}${cursor.id}`,
  ).toString('base64url');

/**
 * base64url("<ISO 8601>|<id>") → { createdAt, id }.
 * Buffer.from(raw, 'base64url') bỏ qua ký tự lạ thay vì ném lỗi, nên phải
 * kiểm tra regex trước; ISO phải round-trip đúng để chặn "2026-13-99".
 */
export const decodeCursor = (raw: string): NotificationCursor => {
  if (
    raw.length === 0 ||
    raw.length > MAX_CURSOR_LENGTH ||
    !BASE64URL_PATTERN.test(raw)
  ) {
    throw invalidCursor();
  }

  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const separatorIndex = decoded.indexOf(SEPARATOR);
  if (
    separatorIndex <= 0 ||
    separatorIndex !== decoded.lastIndexOf(SEPARATOR)
  ) {
    throw invalidCursor();
  }

  const isoPart = decoded.slice(0, separatorIndex);
  const idPart = decoded.slice(separatorIndex + 1);
  const createdAt = new Date(isoPart);
  if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== isoPart) {
    throw invalidCursor();
  }

  if (!POSITIVE_INT_PATTERN.test(idPart)) {
    throw invalidCursor();
  }
  const id = Number(idPart);
  if (id > MAX_INT32) {
    throw invalidCursor();
  }

  return { createdAt, id };
};
```

Spec `cursor.codec.spec.ts` (describe `cursor.codec` → `encodeCursor` / `decodeCursor`, style `it('should ... when ...')`):

- roundtrip: `decodeCursor(encodeCursor({ createdAt: new Date('2026-09-26T08:12:00.000Z'), id: 152 }))` bằng input; encode ra chuỗi chỉ gồm `[A-Za-z0-9_-]`, không có `=`.
- cursor hỏng → ném `BusinessException` status 400, `errorCode NOTIFICATION_INVALID_CURSOR` (assert theo pattern `me.service.spec.ts`/`invitations.service.spec.ts`: `expect(() => decodeCursor(x)).toThrow(BusinessException)` rồi bắt `error.getStatus()`/`error.getResponse()`): `''`, `'abc'` (không có `|`), `'%%%'` (ký tự ngoài base64url), base64url của `'2026-13-99T00:00:00.000Z|1'`, `'2026-09-26T08:12:00Z|1'` (ISO không round-trip vì thiếu `.000`), `'2026-09-26T08:12:00.000Z|0'`, `'...|-1'`, `'...|1.5'`, `'...|abc'`, `'...|1|2'`, `'|1'`, `'...|'`, `'...|99999999999'` (> Int32), chuỗi 129 ký tự.
- `id` biên hợp lệ: `1` và `2147483647`.

Kiểm chứng: `npm test -- src/modules/notifications/cursor.codec.spec.ts`.

### [x] Bước 4 – DTO query/body + spec (1 giờ)

Tạo `src/modules/notifications/dto/notification.dto.ts`:

```ts
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export const NOTIFICATION_LIST_DEFAULT_LIMIT = 20;
export const NOTIFICATION_LIST_MAX_LIMIT = 50;

/** `?cursor=` (rỗng) coi như không gửi → trang đầu. */
const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' ? undefined : value;

export class ListNotificationsQueryDto {
  @ApiPropertyOptional({
    example: 'MjAyNi0wOS0yNlQwODoxMjowMC4wMDBafDE1Mg',
    maxLength: 128,
    description: 'Giá trị `nextCursor` của trang trước (base64url). Bỏ trống để lấy trang đầu.',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(128)
  cursor?: string;

  @ApiPropertyOptional({ example: 20, default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(NOTIFICATION_LIST_MAX_LIMIT)
  limit = NOTIFICATION_LIST_DEFAULT_LIMIT;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description: "Chỉ trả thông báo chưa đọc. Nhận 'true' hoặc '1'; giá trị khác → false.",
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  unreadOnly = false;

  @ApiPropertyOptional({ example: 1, minimum: 1, description: 'Lọc theo board.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  boardId?: number;
}

export class MarkAllReadDto {
  @ApiPropertyOptional({
    example: 1,
    minimum: 1,
    description: 'Chỉ đánh dấu thông báo của board này. Bỏ trống = tất cả board.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  boardId?: number;
}
```

Quyết định chốt (không đổi contract, chỉ làm rõ):

- `limit > 50` → **400** (`@Max`), không clamp — theo pattern `PaginationQueryDto` (`@Max(100)`) và README "max 50". `limit=abc`, `limit=1.5`, `limit=` (rỗng → `Number('') = 0` → `@Min(1)`) → 400.
- `unreadOnly`: transform đúng nguyên văn README mục 4.5; `'false'`, `'0'`, `''`, `'TRUE'`, `'yes'` đều thành `false` (xem "Thay đổi contract đề xuất" nếu muốn strict).
- Field lạ (`?foo=1`, body `{ x: 1 }`) → 400 do `forbidNonWhitelisted` global (main.ts và `create-app.ts`).

Spec `dto/notification.dto.spec.ts` copy helper `validateDto`/`expectValid`/`expectInvalid` từ `comment.dto.spec.ts`. Case: default (`{}` → `limit 20`, `unreadOnly false`, `cursor undefined`, `boardId undefined`); `limit: '5'` → 5 số; `limit: '50'` hợp lệ; `limit: '51'` invalid field `limit` constraint `max`; `limit: '0'`, `'abc'`, `''`, `'1.5'` invalid; `unreadOnly: 'true' | '1' | true` → `true`; `'false' | '0' | '' | 'TRUE'` → `false`; `cursor: ''` → `undefined` và hợp lệ; `cursor: 'a'.repeat(129)` invalid; `cursor: 123` (số) invalid; `boardId: '2'` → 2; `boardId: '0' | 'abc'` invalid; field lạ invalid. `MarkAllReadDto`: `{}` hợp lệ; `{ boardId: 1 }`; `{ boardId: null }` hợp lệ (`@IsOptional` bỏ qua null → service coi là tất cả); `{ boardId: 'x' }`, `{ boardId: 0 }`, `{ extra: 1 }` invalid.

Kiểm chứng: `npm test -- src/modules/notifications/dto`.

### [x] Bước 5 – Response DTO có `@ApiProperty` (0.5 giờ)

File `src/modules/notifications/dto/notification-response.dto.ts` (nếu 03 đã tạo hai class đầu thì giữ tên/field, chỉ thêm decorator và 4 class còn lại):

```ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationType } from '@prisma/client';
import { NotificationPayload } from '../notification-payload.types';

export class NotificationActorDto {
  @ApiProperty({ example: 3 })
  id: number;

  @ApiProperty({ example: 'Member' })
  displayName: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: null })
  avatar: string | null;
}

export class NotificationResponseDto {
  @ApiProperty({ example: 152 })
  id: number;

  @ApiProperty({ enum: NotificationType, example: NotificationType.CARD_ASSIGNED })
  type: NotificationType;

  @ApiPropertyOptional({ type: () => NotificationActorDto, nullable: true })
  actor: NotificationActorDto | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1 })
  boardId: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 87 })
  cardId: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: null })
  commentId: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: null })
  invitationId: number | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Snapshot theo type (README mục 4.4). FE render câu chữ từ type + payload.',
    example: {
      boardTitle: 'PIPC Board',
      boardCode: 'PIPC',
      cardCode: 'PIPC-2',
      cardTitle: 'Fix login',
      actorDisplayName: 'Member',
    },
  })
  payload: NotificationPayload;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true, example: null })
  readAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', example: '2026-09-26T08:12:00.000Z' })
  createdAt: string;
}

export class NotificationListResponseDto {
  @ApiProperty({ type: [NotificationResponseDto] })
  items: NotificationResponseDto[];

  @ApiProperty({ example: 42, description: 'Số thông báo chưa xóa khớp filter (unreadOnly, boardId).' })
  total: number;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'MjAyNi0wOS0yNlQwODoxMjowMC4wMDBafDE1Mg' })
  nextCursor: string | null;

  @ApiProperty({ example: 5, description: 'Tổng chưa đọc toàn cục, không phụ thuộc filter.' })
  unreadCount: number;
}

export class UnreadCountResponseDto {
  @ApiProperty({ example: 5 })
  unreadCount: number;
}

export class MarkAllReadResponseDto {
  @ApiProperty({ example: 3, description: 'Số dòng vừa chuyển sang đã đọc.' })
  updated: number;

  @ApiProperty({ example: 0 })
  unreadCount: number;
}

export class DeleteNotificationResponseDto {
  @ApiProperty({ example: true })
  deleted: true;

  @ApiProperty({ example: 4 })
  unreadCount: number;
}
```

`readAt`/`createdAt` là `string` ISO (README mục 4.4), khác `InvitationResponseDto` dùng `Date`; `toResponse` gọi `toISOString()` như `UserResponseDto` đang làm.

Kiểm chứng: `npx tsc --noEmit -p tsconfig.json`.

### [x] Bước 6 – Hoàn thiện service cho REST (1 giờ)

Trong `notifications.service.ts` (03 đã có constructor inject `NotificationsRepository`, `@Inject(NOTIFICATION_PUBLISHER) publisher`, `@Inject(EMAIL_NOTIFIER)`, `logger = new Logger(NotificationsService.name)`), viết/sửa 5 method về skeleton này:

```ts
async list(
  userId: number,
  query: ListNotificationsQueryDto,
): Promise<NotificationListResponseDto> {
  const after = query.cursor ? decodeCursor(query.cursor) : undefined; // 400 nếu hỏng
  const [{ items, total }, unreadCount] = await Promise.all([
    this.notificationsRepository.findPage(userId, {
      take: query.limit + 1,
      unreadOnly: query.unreadOnly,
      boardId: query.boardId,
      after,
    }),
    this.notificationsRepository.countUnread(userId),
  ]);

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  const last = page[page.length - 1];

  return {
    items: page.map((record) => this.toResponse(record)),
    total,
    nextCursor:
      hasMore && last
        ? encodeCursor({ createdAt: last.createdAt, id: last.id })
        : null,
    unreadCount,
  };
}

async unreadCount(userId: number): Promise<UnreadCountResponseDto> {
  return { unreadCount: await this.notificationsRepository.countUnread(userId) };
}

async markRead(userId: number, id: number): Promise<NotificationResponseDto> {
  const changed = await this.notificationsRepository.markRead(userId, id); // 0 nếu đã đọc / không sở hữu / đã xóa
  const record = await this.notificationsRepository.findOwnedById(userId, id);
  if (!record) {
    throw new BusinessException(ErrorCode.NOTIFICATION_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  if (changed > 0) {
    await this.publishUnreadCountSafely(userId);
  }
  return this.toResponse(record); // đã đọc trước đó → trả nguyên, readAt không đổi
}

async markAllRead(userId: number, boardId?: number): Promise<MarkAllReadResponseDto> {
  const updated = await this.notificationsRepository.markAllRead(userId, boardId);
  const unreadCount = await this.notificationsRepository.countUnread(userId);
  if (updated > 0) {
    await this.publishUnreadCountSafely(userId, unreadCount);
  }
  return { updated, unreadCount };
}

async remove(userId: number, id: number): Promise<DeleteNotificationResponseDto> {
  const deleted = await this.notificationsRepository.softDelete(userId, id);
  if (deleted === 0) {
    throw new BusinessException(ErrorCode.NOTIFICATION_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  const unreadCount = await this.notificationsRepository.countUnread(userId);
  await this.publishUnreadCountSafely(userId, unreadCount);
  return { deleted: true, unreadCount };
}

/** Publisher lỗi không được làm fail request REST (README mục 3). */
private async publishUnreadCountSafely(userId: number, unreadCount?: number): Promise<void> {
  try {
    const count = unreadCount ?? (await this.notificationsRepository.countUnread(userId));
    await this.publisher.publishUnreadCount(userId, count);
  } catch (error) {
    this.logger.warn(`publishUnreadCount failed for user ${userId}: ${String(error)}`);
  }
}
```

Repository `findPage` (điều kiện trang tiếp theo README mục 4.4; `total` **không** áp `after`):

```ts
const where: Prisma.NotificationWhereInput = {
  recipientUserId,
  deletedAt: null,
  ...(opts.unreadOnly ? { readAt: null } : {}),
  ...(opts.boardId !== undefined ? { boardId: opts.boardId } : {}),
};
const pageWhere: Prisma.NotificationWhereInput = opts.after
  ? {
      AND: [
        where,
        {
          OR: [
            { createdAt: { lt: opts.after.createdAt } },
            { createdAt: opts.after.createdAt, id: { lt: opts.after.id } },
          ],
        },
      ],
    }
  : where;
const [total, items] = await this.prisma.$transaction([
  this.prisma.notification.count({ where }),
  this.prisma.notification.findMany({
    where: pageWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: opts.take,
    select: notificationSelect,
  }),
]);
return { total, items };
```

Chốt hành vi:

- `markRead` không `find` trước rồi `update`: `updateMany` có `readAt: null` trong `where` nên hai tab bấm cùng lúc chỉ một tab đổi `readAt`; tab kia nhận `changed = 0` và vẫn trả 200 với record đã đọc.
- `remove` với dòng đã soft delete → `count 0` → **404** (README 4.5 "404 như endpoint 3"), không idempotent 200. FE: 404 khi DELETE nghĩa là dòng đã biến mất ở tab khác → bỏ khỏi cache, không toast lỗi (ghi vào docs/api để phần 06 làm đúng).
- `markAllRead(boardId)` với board user không phải member hoặc không tồn tại → `updated 0`, 200 (không 404, không lộ board).
- Không lọc theo card/board đã soft delete: payload là snapshot, FE xử lý điều hướng (card detail trả 404 → FE toast).
- `id` không nằm trong `1..2_147_483_647` (ví dụ `id=0`, `-1` qua `ParseIntPipe`, hoặc `99999999999`) → trả 404 sớm trong service (`isValidId(id)`) trước khi chạm Prisma, vì giá trị vượt Int32 làm Prisma ném lỗi → 500.

Unit test bổ sung vào `notifications.service.spec.ts` (mock `NotificationsRepository`, `NotificationPublisher` bằng `mock<T>()`; record từ `makeNotificationRecord`): `list` không cursor → `findPage` nhận `take 21`, `after undefined`; có cursor hợp lệ → `after` đúng `{ createdAt, id }`; cursor hỏng → 400 và **không** gọi repository; 21 record trả về → 20 item + `nextCursor` = encode của item thứ 20; 20 record → `nextCursor null`; `unreadCount` lấy từ `countUnread`, `total` từ `findPage`; `markRead` changed 1 → publish 1 lần; changed 0 nhưng record tồn tại → không publish, `readAt` giữ nguyên; record null → 404 `NOTIFICATION_NOT_FOUND`; `markAllRead` updated 0 → không publish; `remove` 0 → 404; publisher ném lỗi → request vẫn thành công và `logger.warn` được gọi; `readAt`/`createdAt` là chuỗi ISO.

Kiểm chứng: `npm test -- src/modules/notifications/notifications.service.spec.ts`.

### [x] Bước 7 – Controller và đăng ký module (0.5 giờ)

Tạo `src/modules/notifications/notifications.controller.ts`:

```ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { JwtPayload } from '@/types/jwt-payload.type';
import {
  ApiDeleteNotificationDocs,
  ApiListNotificationsDocs,
  ApiMarkAllNotificationsReadDocs,
  ApiMarkNotificationReadDocs,
  ApiNotificationsControllerDocs,
  ApiUnreadCountDocs,
} from './decorators/notifications-swagger.decorator';
import { ListNotificationsQueryDto, MarkAllReadDto } from './dto/notification.dto';
import { NotificationsService } from './notifications.service';

@ApiNotificationsControllerDocs()
@Controller('me/notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @ApiListNotificationsDocs()
  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListNotificationsQueryDto,
  ) {
    return this.notificationsService.list(user.userId, query);
  }

  @ApiUnreadCountDocs()
  @Get('unread-count')
  unreadCount(@CurrentUser() user: JwtPayload) {
    return this.notificationsService.unreadCount(user.userId);
  }

  @ApiMarkNotificationReadDocs()
  @Patch(':id/read')
  markRead(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.notificationsService.markRead(user.userId, id);
  }

  @ApiMarkAllNotificationsReadDocs()
  @HttpCode(HttpStatus.OK)
  @Post('read-all')
  markAllRead(
    @CurrentUser() user: JwtPayload,
    @Body() dto: MarkAllReadDto,
  ) {
    return this.notificationsService.markAllRead(user.userId, dto.boardId);
  }

  @ApiDeleteNotificationDocs()
  @Delete(':id')
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.notificationsService.remove(user.userId, id);
  }
}
```

Ghi chú: `JwtAuthGuard` global (`APP_GUARD` trong `CommonModule`) bảo vệ mọi route, không cần `@UseGuards`; không dùng `BoardRolesGuard` (route không có `:id` là boardId). `POST read-all` không body → `ValidationPipe` biến `undefined` thành `{}` (`toEmptyIfNil`) nên vẫn hợp lệ. `ParseIntPipe` với `abc`/`1.5` → 400 Nest mặc định (không có `errorCode`).

`notifications.module.ts` (03): thêm `import { NotificationsController } from './notifications.controller';` và `controllers: [NotificationsController],` vào `@Module({...})`.

Kiểm chứng: `npm run start:dev` rồi `curl -i http://localhost:8017/api/v1/me/notifications` → 401 body `{ statusCode: 401, errorCode: 'INVALID_TOKEN', ... }` (route đã đăng ký và guard chạy). Nếu 03 có `notifications.module.spec.ts` (pattern `attachments.module.spec.ts`) thì thêm `expect(moduleRef.get(NotificationsController)).toBeInstanceOf(NotificationsController)`.

### [x] Bước 8 – Swagger decorator (0.5 giờ)

Tạo `src/modules/notifications/decorators/notifications-swagger.decorator.ts` theo `me-swagger.decorator.ts` (copy nguyên mảng `authDocs`):

```ts
export function ApiNotificationsControllerDocs() {
  return applyDecorators(ApiTags('notifications'));
}

export function ApiListNotificationsDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'List my notifications',
      description:
        'Cursor-paginated notifications of the current user, newest first. ' +
        'Response is NOT wrapped in { item }: { items, total, nextCursor, unreadCount }.',
    }),
    ...authDocs,
    ApiOkResponse({ description: 'Notifications page.', type: NotificationListResponseDto }),
    ApiBadRequestResponse({
      description: 'Invalid query (limit out of 1..50, malformed cursor → errorCode NOTIFICATION_INVALID_CURSOR).',
      type: ApiErrorResponseDto,
    }),
  );
}
// ApiUnreadCountDocs      → ApiItemResponse(UnreadCountResponseDto)
// ApiMarkNotificationReadDocs → ApiParam({ name: 'id', type: Number, example: 152 }), ApiItemResponse(NotificationResponseDto), ApiBadRequestResponse (id không phải số), ApiNotFoundResponse ('Notification not found, belongs to another user, or already deleted.')
// ApiMarkAllNotificationsReadDocs → ApiItemResponse(MarkAllReadResponseDto), ApiBadRequestResponse (body sai)
// ApiDeleteNotificationDocs → ApiParam id, ApiItemResponse(DeleteNotificationResponseDto), ApiBadRequestResponse, ApiNotFoundResponse
```

Query param của list hiển thị từ `@ApiPropertyOptional` trên `ListNotificationsQueryDto` (cách `ListCommentsQueryDto` đang dùng) — không khai thêm `ApiQuery` để tránh trùng. Shape bọc `{ item }` do `ApiItemResponse` sinh; shape list do `NotificationListResponseDto` mô tả đúng envelope giữ nguyên (D10).

Kiểm chứng: `npm run start:dev`; mở `http://localhost:8017/docs` thấy tag `notifications` với 5 route; `curl -s http://localhost:8017/docs-json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(Object.keys(j.paths).filter(p=>p.includes('notifications')));console.log(JSON.stringify(j.paths['/api/v1/me/notifications/unread-count'].get.responses['200'].content['application/json'].schema))})"` → 5 path và schema `{ item: $ref UnreadCountResponseDto }`.

### [x] Bước 9 – docs/api/notifications.md (1 giờ)

Tạo `docs/api/notifications.md` theo `docs/api/README.md` + template `.codex/skills/api-docs-contract/references/api-contract-format.md`; mẫu gần nhất: `docs/api/status.md` (đủ Field notes + Examples) và `docs/api/cards.md` (bảng query params). Viết tiếng Anh như các file cùng thư mục. Khung:

```md
# Notifications API

All notification endpoints require an authenticated user via `accessToken` cookie or Bearer token
and only ever return notifications that belong to the current user.

Notes shared by all endpoints:

- Responses go through the global response envelope. `GET /v1/me/notifications` returns
  `{ items, total, nextCursor, unreadCount }` unchanged; every other endpoint returns `{ "item": ... }`.
- `unreadCount` is always the global unread total of the current user, regardless of filters.
- Dates are ISO 8601 timestamps.
- Notification rows belonging to another user are reported as `404 NOTIFICATION_NOT_FOUND`, never `403`.

## GET /v1/me/notifications
### Summary / ### Auth / ### Request (Query params table: cursor, limit, unreadOnly, boardId) /
### Success Response (JSON đầy đủ 1 item + total + nextCursor + unreadCount; Field notes) /
### Error Responses (400 limit/cursor with errorCode, 401, 410) /
### FE Integration (Interface `NotificationListResponse`, API function `lib/apis/notification.ts -> NotificationService.getList`,
    Query key `['notifications', 'list', params]`, Invalidate none, Screens header bell, `/notifications`) / ### Examples (curl với cookie jar)

## GET /v1/me/notifications/unread-count      → Success `{ "item": { "unreadCount": 5 } }`
## PATCH /v1/me/notifications/:id/read        → Success `{ "item": { ...NotificationDto, "readAt": "..." } }`; idempotent
## POST /v1/me/notifications/read-all         → Body `{ "boardId": 1 }` optional; Success `{ "item": { "updated": 3, "unreadCount": 0 } }`
## DELETE /v1/me/notifications/:id            → Success `{ "item": { "deleted": true, "unreadCount": 4 } }`; 404 when already deleted
```

Bắt buộc: chỉ camelCase (`recipientUserId`, `boardId`), **không** viết tên cột `recipient_user_id`, `board_id`, `card_id` ở bất kỳ đâu trong file vì script check coi chuỗi con `_id` là lỗi. Curl ví dụ dùng prefix thật `http://localhost:8017/api/v1/...` (heading vẫn `/v1/...` theo rule); ghi `Invalidate after mutation: ['notifications']` cho 3 mutation; ghi rõ DELETE 404 = đã xóa ở tab khác → FE bỏ khỏi cache im lặng.

Kiểm chứng: `python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py /home/hiunt/Documents/Hiu/Backlog/BE/docs/api` in `API docs OK: 8 file(s)`; `grep -c "_id" docs/api/notifications.md` → 0.

### [x] Bước 10 – e2e với testcontainers (1.5 giờ)

**10a. Sửa `test/e2e/create-app.ts`** để body e2e giống production và không bị throttle. Hiện tại:

```ts
    .overrideProvider(RedisService)
    .useValue(mockRedisService)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1');
  app.enableVersioning({ type: VersioningType.URI });
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
```

Chèn trước `.compile()`:

```ts
    .overrideProvider(ThrottlerStorage)
    .useValue(noopThrottlerStorage)
```

với, ở đầu file:

```ts
import { ThrottlerStorage } from '@nestjs/throttler';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import { ResponseInterceptor } from '@common/interceptors/response.interceptor';

/**
 * ThrottlerGuard là APP_GUARD `useClass` → Nest đăng ký dưới token
 * `APP_GUARD (UUID: ...)` (xem @nestjs/core/scanner.js insertProvider), nên
 * overrideGuard(ThrottlerGuard) KHÔNG có tác dụng. Override storage để mọi
 * request đều được coi là hit đầu tiên (limit 100/phút và login 5/phút không
 * làm suite e2e đỏ khi chạy dồn từ 127.0.0.1).
 */
const noopThrottlerStorage: ThrottlerStorage = {
  increment: async () => ({
    totalHits: 1,
    timeToExpire: 60_000,
    isBlocked: false,
    timeToBlockExpire: 0,
  }),
};
```

Chèn trước `await app.init();`:

```ts
  app.useGlobalFilters(app.get(HttpExceptionFilter));
  app.useGlobalInterceptors(new ResponseInterceptor());
```

(`HttpExceptionFilter` được `CommonModule` export; `app.get` mặc định `strict: false`. Không đăng ký `TimeoutInterceptor` để test không phụ thuộc 30s.)

**10b. Tạo `test/e2e/notifications.e2e-spec.ts`.** Khung:

```ts
import { INestApplication } from '@nestjs/common';
import { BoardMemberRole, BoardType, NotificationType, Prisma } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '@database/prisma/prisma.service';
import { hashPassword } from '@common/utils/crypto.util';
import { ErrorCode } from '@common/exceptions/error-code';
import { encodeCursor } from '@modules/notifications/cursor.codec';
import { createE2EApp } from './create-app';
import { resetDatabase } from './db-reset.helper';

type Agent = ReturnType<typeof request.agent>;

const API = '/api/v1';
const PASSWORD = 'Password@123';

describe('Notifications REST (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Agent;   // người nhận thông báo
  let other: Agent;   // user khác, dùng test IDOR
  let ownerId: number;
  let otherId: number;
  let boardId: number;
  let cardId: number;

  const loginAgent = async (email: string): Promise<Agent> => {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post(`${API}/auth/login`)
      .send({ email, password: PASSWORD })
      .expect(200)
      .expect('set-cookie', /accessToken=/);
    return agent; // agent giữ cookie accessToken/refreshToken cho các request sau
  };

  const createNotification = (over: Partial<Prisma.NotificationUncheckedCreateInput> = {}) =>
    prisma.notification.create({
      data: {
        recipientUserId: ownerId,
        actorUserId: otherId,
        type: NotificationType.CARD_ASSIGNED,
        boardId,
        cardId,
        payload: {
          boardTitle: 'PIPC Board',
          boardCode: 'PIPC',
          cardCode: 'PIPC-1',
          cardTitle: 'Card 1',
          actorDisplayName: 'Member',
        },
        ...over,
      },
    });

  beforeAll(async () => {
    app = await createE2EApp();
    prisma = app.get(PrismaService);
    await resetDatabase(app);

    const password = await hashPassword(PASSWORD);
    const [ownerUser, otherUser] = await Promise.all([
      prisma.user.create({ data: { email: 'owner@example.com', displayName: 'Owner', password, isActive: true, userCode: 'U-000001' } }),
      prisma.user.create({ data: { email: 'other@example.com', displayName: 'Member', password, isActive: true, userCode: 'U-000002' } }),
    ]);
    ownerId = ownerUser.id;
    otherId = otherUser.id;

    const board = await prisma.board.create({
      data: {
        title: 'PIPC Board', boardCode: 'PIPC', type: BoardType.PRIVATE,
        members: { create: [{ userId: ownerId, role: BoardMemberRole.ADMIN }, { userId: otherId, role: BoardMemberRole.MEMBER }] },
        columns: { create: [{ title: 'To Do', statusColor: 'BLUE', position: 0 }] },
      },
      include: { columns: true },
    });
    boardId = board.id;
    const card = await prisma.card.create({
      data: { boardId, columnId: board.columns[0].id, cardNumber: 1, cardCode: 'PIPC-1', title: 'Card 1', createdByUserId: ownerId, registeredByUserId: ownerId },
    });
    cardId = card.id;

    // Login đúng 2 lần cho cả suite (POST /auth/login có @RateLimit(5)); storage throttler
    // đã override nên không bắt buộc, nhưng giữ để suite vẫn xanh nếu ai bỏ override.
    owner = await loginAgent('owner@example.com');
    other = await loginAgent('other@example.com');
  });

  beforeEach(async () => {
    await prisma.notification.deleteMany(); // giữ user/board/cookie, chỉ dọn bảng notifications
  });

  afterAll(async () => {
    await app.close();
  });

  // describe theo endpoint, mỗi it = 1 case trong "Case cần cover" có nhãn [e2e]
});
```

Điểm phải kiểm trong e2e:

- Envelope: list → `body.items`, `body.total`, `body.nextCursor`, `body.unreadCount` ở **top-level** (không có `body.item`); 4 endpoint còn lại → `body.item.*`. Lỗi → `body.statusCode`, `body.errorCode`, `body.requestId`, `body.path` (theo `ApiErrorResponseDto`).
- Không cookie → 401 `INVALID_TOKEN`. Cookie của `other` PATCH/DELETE dòng của `owner` → 404 `NOTIFICATION_NOT_FOUND` và DB không đổi (`readAt`/`deletedAt` vẫn null).
- Sắp xếp ổn định: tạo 3 dòng cùng `createdAt: new Date('2026-01-01T00:00:00.000Z')` bằng `createMany`, `limit=2` → trang 1 id giảm dần `[id3, id2]`, `nextCursor` = `encodeCursor({ createdAt, id: id2 })`, trang 2 = `[id1]`, `nextCursor null`, không trùng/không sót.
- Cursor hỏng (`cursor=@@@`, `cursor=` + base64url của `'x|1'`) → 400 `NOTIFICATION_INVALID_CURSOR`; `cursor=` (rỗng) → 200 trang đầu.
- `limit=51` → 400 (`message` mảng có chuỗi chứa `limit`); `limit=abc` → 400; `limit=50` → 200.
- `unreadOnly=true` chỉ trả `readAt null`, `total` = số chưa đọc; `unreadCount` giữ nguyên tổng chưa đọc dù `unreadOnly=false`/`boardId` lọc; `unreadOnly=1` giống `true`; `unreadOnly=false`/thiếu → cả hai loại.
- `boardId=<board khác>` → `items []`, `total 0`, `unreadCount` vẫn tổng; `boardId=abc` → 400; `?foo=1` → 400.
- PATCH read lần 1 → `readAt` string ISO; lần 2 → 200, `readAt` **bằng** lần 1; `unread-count` giảm 1 sau lần 1, không đổi sau lần 2.
- read-all không body → `updated` = số chưa đọc, `unreadCount 0`; có `boardId` → chỉ board đó, `unreadCount` > 0 khi còn dòng board khác; gọi lại → `updated 0`; body `{ boardId: 'x' }` → 400.
- DELETE dòng chưa đọc → `deleted true`, `unreadCount` giảm; DELETE lại → 404; dòng đã xóa không còn trong list; PATCH read dòng đã xóa → 404.
- `id=abc` → 400 (ParseIntPipe, không có `errorCode`); `id=0` → 404; `id=99999999999` → 404 (không 500).
- Không lọc dòng có `cardId` của card đã `deletedAt` (update card `deletedAt` bằng Prisma rồi list vẫn thấy).
- `actor` null khi `actorUserId: null` (thông báo hệ thống); payload trả nguyên như đã ghi.

Kiểm chứng: `npm run test:e2e -- test/e2e/notifications.e2e-spec.ts` (lần đầu kéo image `postgres:16-alpine`; `testTimeout 60000`). Toàn bộ: `npm run test:e2e`.

### [x] Bước 11 – Kiểm tra tổng và cập nhật trạng thái (0.25 giờ)

```bash
npm run lint
npm run build
npm test                       # xanh; coverage theo cổng D46, không đọc exit code của test:cov
npm run test:e2e
python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py docs/api
```

Smoke tay (server dev + DB seed của 01 có `admin@example.com`/`Admin@123456` và notification mẫu):

```bash
curl -s -c /tmp/cj -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"Admin@123456"}' http://localhost:8017/api/v1/auth/login > /dev/null
curl -s -b /tmp/cj 'http://localhost:8017/api/v1/me/notifications?limit=2'            # { items, total, nextCursor, unreadCount }
curl -s -b /tmp/cj  http://localhost:8017/api/v1/me/notifications/unread-count          # { item: { unreadCount } }
curl -s -b /tmp/cj -X PATCH http://localhost:8017/api/v1/me/notifications/1/read        # { item: NotificationDto }
curl -s -b /tmp/cj -X POST -H 'Content-Type: application/json' -d '{}' http://localhost:8017/api/v1/me/notifications/read-all
curl -s -b /tmp/cj -X DELETE http://localhost:8017/api/v1/me/notifications/1            # { item: { deleted, unreadCount } }
curl -s -b /tmp/cj 'http://localhost:8017/api/v1/me/notifications?cursor=xxx'          # 400 NOTIFICATION_INVALID_CURSOR
```

Xong: đổi mọi heading `### [ ]` → `### [x]`, tick "Case cần cover", cập nhật `## Progress Summary`, đổi `Trạng thái` phần 04 trong README mục 2 thành `Done`. Commit trong `BE/` (`feat: notifications REST API /me/notifications`, `test: notifications e2e`), không gộp 4 file đang sửa sẵn (`Dockerfile`, `README.md`, `docker-compose*.yml`).

## Case cần cover

Nhãn: [unit] = spec, [e2e] = `notifications.e2e-spec.ts`, [tay] = kiểm tra tay/Swagger, [FE] = ghi vào docs/api để phần 06/07 xử lý.

### Query và validation

- [x] [unit][e2e] Không truyền gì → `limit 20`, `unreadOnly false`, không cursor, không boardId → trang đầu 20 dòng mới nhất.
- [x] [unit][e2e] `limit=50` → 200; `limit=51` → 400 (không clamp), `message` là mảng lỗi class-validator, không có `errorCode`.
- [x] [unit][e2e] `limit=0`, `limit=-1`, `limit=abc`, `limit=1.5`, `limit=` (rỗng) → 400.
- [x] [unit][e2e] `unreadOnly=true` và `unreadOnly=1` → chỉ dòng `readAt null`; `unreadOnly=false`, `unreadOnly=0`, thiếu → tất cả.
- [x] [unit] `unreadOnly=TRUE`, `unreadOnly=yes`, `unreadOnly=` → `false` (theo transform README; ghi rõ cho FE luôn gửi `'true'`).
- [x] [unit][e2e] `boardId=2` → chỉ dòng `boardId = 2`; `boardId=0`, `boardId=abc` → 400; `boardId` của board user không thuộc → `items []`, `total 0`, không 403/404.
- [x] [unit][e2e] Query lạ `?foo=1` hoặc `?userId=5` → 400 (`forbidNonWhitelisted`); không có cách truyền `userId` từ client.
- [x] [unit][e2e] `cursor=` (rỗng) → coi như không có → trang đầu.
- [x] [unit][e2e] `cursor` không decode được (`@@@`, `abc`, thiếu `|`, ISO sai, id `0`/âm/thập phân/chữ, hai dấu `|`, dài > 128) → 400 `NOTIFICATION_INVALID_CURSOR`, không chạm DB.
- [x] [unit] Cursor hợp lệ về format nhưng do user tự ghép (`createdAt` tương lai hoặc `id` không tồn tại) → 200, trả trang tính từ vị trí đó (không lộ dữ liệu user khác vì `recipientUserId` luôn trong `where`).
- [x] [unit] Body `read-all` `{}` / không body / `{ boardId: null }` → tất cả board; `{ boardId: 'x' }`, `{ boardId: 0 }`, `{ extra: 1 }` → 400.
- [x] [e2e] `:id` = `abc`, `1.5` → 400 Nest `ParseIntPipe` (message "Validation failed (numeric string is expected)", không `errorCode`); FE coi mọi 400 ở PATCH/DELETE là lỗi lập trình.

### List và cursor

- [x] [unit][e2e] Có `limit + 1` dòng → trả `limit` dòng, `nextCursor` = encode của dòng cuối trang; đúng `limit` dòng → `nextCursor null`; 0 dòng → `items []`, `total 0`, `nextCursor null`, `unreadCount 0`.
- [x] [e2e] Nhiều dòng cùng `createdAt` → sắp `id desc`, phân trang không trùng/không sót giữa 2 trang (tie-break id).
- [x] [unit] Điều kiện trang tiếp: `createdAt < cursor.createdAt OR (createdAt = cursor.createdAt AND id < cursor.id)`; `total` **không** áp cursor (giống nhau ở mọi trang).
- [x] [e2e] `total` phụ thuộc filter (`unreadOnly`, `boardId`); `unreadCount` **không** phụ thuộc filter (badge đúng).
- [x] [e2e] `unreadOnly=true` không có `boardId` → `total === unreadCount`.
- [x] [e2e] Dòng đã soft delete (`deletedAt` khác null) không xuất hiện trong list, không tính vào `total`/`unreadCount`.
- [x] [e2e] Dòng của user khác không bao giờ xuất hiện dù cùng board.
- [x] [e2e] Dòng gắn card/board đã soft delete vẫn được trả (payload snapshot); [FE] điều hướng tới card 404 thì toast, không crash.
- [x] [e2e] `actorUserId null` → `actor: null`; [FE] hiển thị `payload.actorDisplayName`, fallback key `notifications.unknownActor`.
- [x] [e2e] `readAt`/`createdAt` là chuỗi ISO 8601 (`Z`), không phải object Date/epoch.
- [x] [unit] Thông báo mới được tạo giữa lúc lấy trang 1 và trang 2 → không lọt vào trang 2 (cursor theo `createdAt` cũ hơn), FE thấy nó ở lần refetch trang đầu; không có dòng nào bị trùng như offset pagination.
- [x] [e2e] Sau `read-all`, list `unreadOnly=true` rỗng nhưng list mặc định vẫn đủ dòng (đã đọc không bị ẩn).

### unread-count

- [x] [e2e] Body `{ item: { unreadCount } }`; bằng số dòng `readAt null AND deletedAt null` của user.
- [x] [e2e] Giảm đúng 1 sau PATCH read dòng chưa đọc; không đổi sau PATCH dòng đã đọc; giảm sau DELETE dòng chưa đọc; không đổi sau DELETE dòng đã đọc.
- [x] [tay] Polling khi tab focus (FE `refetchOnWindowFocus`) ~1 request/lần focus, cộng list và mutation vẫn dưới `ThrottlerGuard` 100 req/phút/IP; không thêm `@RateLimit` chặt hơn cho 2 GET này; [FE] không polling định kỳ dưới 30s.
- [x] [tay] Nhiều tab cùng user cùng IP: chỉ tab được focus refetch; 5 tab × vài lần focus/phút vẫn xa 100.

### PATCH :id/read

- [x] [unit][e2e] Dòng chưa đọc của mình → 200 `{ item: NotificationDto }`, `readAt` được set, `publishUnreadCount` gọi 1 lần.
- [x] [unit][e2e] Đã đọc rồi → 200 idempotent, `readAt` **không đổi** (so sánh bằng chuỗi), không publish.
- [x] [unit][e2e] Dòng của user khác → 404 `NOTIFICATION_NOT_FOUND` (không 403, chống dò id); DB không đổi.
- [x] [unit][e2e] Dòng không tồn tại, dòng đã soft delete → 404.
- [x] [unit] `id` ≤ 0 hoặc > 2147483647 → 404 sớm, không để Prisma ném lỗi → 500.
- [x] [unit] Hai request đồng thời cho cùng dòng (2 tab) → chỉ 1 `updateMany` đổi `readAt`, cả hai nhận 200 cùng `readAt`.
- [x] [unit] Publisher ném lỗi → vẫn 200, `logger.warn`.

### POST read-all

- [x] [unit][e2e] Không `boardId` → mọi dòng chưa đọc, chưa xóa của user → `{ item: { updated: n, unreadCount: 0 } }`.
- [x] [unit][e2e] Có `boardId` → chỉ board đó; `unreadCount` trả **sau** update, có thể > 0.
- [x] [unit][e2e] Không còn gì để đánh dấu → `updated 0`, 200, không publish.
- [x] [unit] `boardId` board không tồn tại/không phải member → `updated 0`, 200 (không lộ board).
- [x] [unit] Dòng đã đọc, đã xóa không bị đụng (`readAt` cũ giữ nguyên).
- [x] [unit] Thông báo mới tới đúng lúc read-all chạy → dòng mới (insert sau `updateMany`) vẫn chưa đọc, `unreadCount` trả 1 → hành vi đúng, FE không được tự set badge = 0 mà dùng `unreadCount` trả về.
- [x] [e2e] Status 200 (không 201) nhờ `@HttpCode(HttpStatus.OK)`.

### DELETE :id

- [x] [unit][e2e] Dòng chưa đọc → `{ item: { deleted: true, unreadCount } }`, `unreadCount` giảm 1, `deletedAt` set.
- [x] [unit][e2e] Dòng đã đọc → `unreadCount` không đổi.
- [x] [unit][e2e] Xóa lần 2 / dòng đã soft delete → 404 (không idempotent, theo README); [FE] 404 ở DELETE = đã xóa ở tab khác → bỏ khỏi cache, không toast.
- [x] [unit][e2e] Dòng của user khác → 404, DB không đổi.
- [x] [e2e] Dòng đã xóa không còn trong list, PATCH read → 404.

### Auth, quyền, bảo mật

- [x] [e2e] Không cookie/Bearer → 401 `INVALID_TOKEN` cho cả 5 route.
- [x] [tay] Access token hết hạn → 410 `INVALID_TOKEN` "Need to refresh token." (guard global); FE `authorizeAxios` tự refresh và retry.
- [x] [tay] User bị `isActive=false` sau khi login → 401 (JwtStrategy.validate), không đọc được thông báo.
- [x] [e2e] Bearer token trong header thay cookie → vẫn 200 (JwtStrategy hỗ trợ cả hai).
- [x] [unit] Mọi query repository có `recipientUserId = user.userId` trong `where`; không endpoint nào nhận `userId`/`recipientUserId` từ path/query/body.
- [x] [tay] Thông báo của board mà user đã bị gỡ khỏi vẫn đọc được (lịch sử); [FE] điều hướng vào board → 403 thì toast.
- [x] [tay] `payload` là JSON do BE ghi, FE render qua i18n interpolation (react-i18next `escapeValue: false`) — [FE] không dùng `dangerouslySetInnerHTML` với `payload.*`.
- [x] [tay] Mọi lỗi trả `requestId` để tra `logs/app.log`; message lỗi tiếng Anh (ERROR_MESSAGES), FE dịch theo `errorCode`, không hiển thị `message` thô.

### Envelope và tích hợp FE

- [x] [e2e] List không bị bọc `{ item }` (nhờ `total: number`), giữ nguyên `nextCursor`, `unreadCount`.
- [x] [e2e] 4 endpoint còn lại bị bọc `{ item }`; [FE] `unwrapItem` bóc đúng.
- [x] [tay] Swagger `/docs`: list hiển thị `NotificationListResponseDto` (items/total/nextCursor/unreadCount), 4 endpoint kia hiển thị `{ item: ... }` qua `ApiItemResponse`; `docs-json` có 5 path `/api/v1/me/notifications*`.
- [x] [tay] `docs/api/notifications.md` khớp Swagger từng field; pass `check_api_docs.py`; không chứa `_id`.
- [x] [FE] i18n: BE không trả câu chữ; FE map `type` → `notifications.text.<TYPE>` với `payload`; đổi ngôn ngữ không cần gọi lại API.
- [x] [FE] Đa tab trước khi có socket (05): tab B thấy thay đổi của tab A khi focus (refetch `unread-count` + trang đầu).

### Hạ tầng và lỗi

- [x] [tay] Postgres down → Prisma ném lỗi → 500 `Internal server error` kèm `requestId`, log `error` trong `HttpExceptionFilter`; không lộ stack.
- [x] [tay] Query chậm > 30s → 408 từ `TimeoutInterceptor` (không riêng phần này, chỉ xác nhận không bị nuốt).
- [x] [tay] Index `idx_notifications_recipient_created` được dùng cho list: `EXPLAIN ANALYZE` câu `findMany` với 10k dòng/user → Index Scan, không Seq Scan; `idx_notifications_recipient_unread` cho `countUnread`.
- [x] [unit] Publisher no-op (03) hay gateway (05) ném lỗi → REST vẫn 200.
- [x] [e2e] e2e chạy trên DB rỗng: `resetDatabase` TRUNCATE gồm `notifications` (01 đã thêm) không lỗi FK; migration `add_notifications` được `prisma migrate deploy` áp trong `global-setup.ts`.
- [x] [e2e] Throttler không làm suite đỏ: `ThrottlerStorage` override trong `create-app.ts`; login chỉ 2 lần/suite.

## Test

### [x] Unit

- `cursor.codec.spec.ts`: roundtrip, 14 biến thể cursor hỏng, biên `id` 1 và 2147483647, độ dài 128/129.
- `dto/notification.dto.spec.ts`: bảng case ở bước 4 cho `ListNotificationsQueryDto` và `MarkAllReadDto`.
- `notifications.service.spec.ts` (bổ sung vào spec của 03): 5 method REST theo danh sách ở bước 6; assert `BusinessException` bằng pattern `rejects.toBeInstanceOf` + `getStatus()`/`getResponse()`.
- `repositories/notifications.repository.spec.ts` (nếu 03 chưa phủ): `findPage` gọi `$transaction([count, findMany])` với `where` không cursor cho `count`, `pageWhere` có `OR` cho `findMany`, `orderBy [{createdAt:'desc'},{id:'desc'}]`, `take` đúng; `markRead`/`softDelete`/`markAllRead` dùng `updateMany` với `recipientUserId` trong `where` (mock `mockDeep<PrismaService>()` như `comments.repository.spec.ts`).
- Chạy: `npm test -- src/modules/notifications` và `npm run test:cov` để xác nhận cổng coverage D46 (module `src/modules/notifications/**` ≥ 85/80, global không thấp hơn baseline 60.27/51.25/51/60.19).

### [x] E2E / kiểm tra tay

- `npm run test:e2e -- test/e2e/notifications.e2e-spec.ts` (Docker chạy) xanh với đầy đủ case nhãn [e2e].
- Swagger: mở `/docs`, Authorize bằng cookie (đăng nhập trước ở tab khác cùng origin) hoặc Bearer, "Try it out" 5 endpoint; kiểm shape từng response đúng cột "Body thực tế FE nhận" README mục 4.5.
- Smoke curl ở bước 11.
- Postman/curl với cookie hết hạn (chỉnh `JWT_ACCESS_EXPIRES_IN=10s` tạm trong `.env` dev, login, chờ 11s) → 410; trả lại giá trị cũ.
- 2 tab trình duyệt sau khi 06/07 xong: đánh dấu đọc ở tab A, focus tab B → badge cập nhật qua refetch (chưa cần socket).

## Tiêu chí hoàn thành

- [x] 5 route trả đúng status và body theo README mục 4.5 (đã kiểm bằng e2e + Swagger).
- [x] `npm run lint`, `npm run build`, `npm test`, `npm run test:e2e` đều xanh; coverage đạt cổng coverage D46 (module `src/modules/notifications/**` ≥ 85/80, global không thấp hơn baseline 60.27/51.25/51/60.19); 43 spec cũ không bị phá.
- [x] `docs/api/notifications.md` pass `check_api_docs.py`, không chứa `_id`; Swagger và md cùng contract.
- [x] Mọi case ở "Case cần cover" đã tick; case [FE] đã ghi vào `docs/api/notifications.md` để 06/07 làm theo.
- [x] Không có `TODO`/`any` mới (`@typescript-eslint/no-explicit-any: error`); `payload` cast qua `unknown`.
- [x] Bảng README mục 2 phần 04 = `Done`; `## Progress Summary` cập nhật; contract change (nếu có) đã ghi README mục 6.

## Rủi ro và ghi chú riêng phần này

- **Ranh giới 03/04 trong README chưa nhất quán**: `dto/notification-response.dto.ts` được gán cho 04 nhưng `dispatch()`/`NotificationPublisher.publishNew(recipientUserId, NotificationResponseDto)` của 03 đã cần class này; `cursor.codec.ts` gán cho 04 nhưng `NotificationsService.list` (03) không thể phân trang nếu không có cursor. Plan này xử lý bằng bảng "Điều kiện bắt đầu" (03 giao repository nhận cursor đã decode; 04 sở hữu codec, DTO có `@ApiProperty` và hoàn thiện `list`). Xem "Thay đổi contract đề xuất" #1, #2.
- **`overrideGuard(ThrottlerGuard)` không có tác dụng trong e2e**: `CommonModule` đăng ký `{ provide: APP_GUARD, useClass: ThrottlerGuard }`; `@nestjs/core/scanner.js` `insertProvider` đổi token thành `APP_GUARD (UUID: ...)` nên `TestingModuleBuilder.override(ThrottlerGuard)` không tìm thấy provider. Override `ThrottlerStorage` (symbol export từ `@nestjs/throttler`, guard `@Inject(ThrottlerStorage)`) là cách không đụng code production. Nếu về sau muốn tắt throttle theo env thì thêm `skipIf` vào `ThrottlerModule.forRoot` — ngoài phạm vi phần này.
- **Login có `@RateLimit(5)` 5 lần/phút/IP**; e2e login trong `beforeAll` (2 lần) và chỉ `prisma.notification.deleteMany()` giữa các test, không TRUNCATE users để không phải login lại. Không dùng `resetDatabase` trong `beforeEach`.
- **`test/e2e/create-app.ts` hiện không đăng ký filter/interceptor** → body e2e trước đây là raw. Bước 10a thêm `HttpExceptionFilter` + `ResponseInterceptor` để kiểm envelope thật; đây là file e2e đầu tiên của repo nên không phá suite nào. `HttpExceptionFilter` ghi `logs/app.log` trong cwd khi test — chấp nhận.
- **`docs/api/README.md` ghi API server `http://localhost:8017/v1` và script check trỏ path cũ** — stale; `.env` thật `API_PREFIX=api/v1`. Curl trong `notifications.md` dùng `api/v1`; heading vẫn `/v1/...` theo rule. Không sửa README docs/api trong phần này (ghi openQuestion).
- **Swagger `docs-json` có prefix `/api/v1` trong `paths`** (SwaggerModule mặc định không `ignoreGlobalPrefix`) — lệnh kiểm chứng ở bước 8 dùng key đầy đủ.
- **`payload` là `Prisma.JsonValue`** → phải `as unknown as NotificationPayload` trong `toResponse` (cast trực tiếp bị TS chặn vì union chứa `string`/`number`).
- **`unreadOnly` transform lenient** (mọi giá trị ngoài `'true'|'1'|true` → false): giữ theo README; nếu FE gửi `unreadOnly=TRUE` sẽ nhận toàn bộ. Docs ghi rõ giá trị chấp nhận. Xem "Thay đổi contract đề xuất" #3.
- **`total` tốn 1 `COUNT` mỗi request** (3 query/list: count, findMany, countUnread). Với index hiện có là đủ cho đồ án; nếu đo chậm thì phần 10 cache `unreadCount` Redis TTL 60s (README) và có thể bỏ `total` khỏi count chính xác — nhưng `total` phải là `number` để giữ nhánh paginated (D10), nên không được bỏ field.
- **`DELETE` lần 2 → 404** có thể làm FE toast lỗi nếu 06 dùng interceptor toast mặc định của `authorizeAxios` (mọi lỗi ≠ 410 đều toast). Ghi rõ trong docs/api để 06 bắt 404 riêng ở `useRemoveNotification`.
- **Không có spec controller trong repo** → controller chỉ được phủ bằng e2e; `collectCoverageFrom` vẫn tính `notifications.controller.ts` (không bị exclude như `*.dto.ts`/`*-swagger.decorator.ts`). Controller chỉ có 5 dòng `return this.notificationsService.x(...)` nên ảnh hưởng coverage module nhỏ; nếu `npm run test:cov` báo thiếu, thêm spec mỏng `notifications.controller.spec.ts` gọi 5 method với `mock<NotificationsService>()` (5 test, 10 phút).
- **`bcrypt` 10 rounds trong e2e** (~100 ms/hash) và testcontainers khởi động ~10–20 s: `testTimeout 60000` đủ; `hashPassword` gọi 1 lần cho cả 2 user.
- **`docs/api/notifications.md` chỉ 5 endpoint**; phần 08 bổ sung 2 endpoint preferences vào cùng file (README: "1 file / domain").

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README 4.8, `dto/notification-response.dto.ts` tách rõ phần 03 và 04; (2) nhận → README 4.7 + D42 (chữ ký `findPage` và `list`); (3) **không áp dụng** → giữ transform lenient, ghi thành D35, các case `unreadOnly=TRUE/yes` trong file này giữ nguyên; (4) nhận → README 4.5 + D48 (DELETE dòng đã xóa → 404, FE bỏ cache im lặng).

1. README mục 4.8: dòng `dto/notification-response.dto.ts # 04 ...` → đề xuất `# 03 (NotificationActorDto, NotificationResponseDto, toResponse) / 04 thêm @ApiProperty + NotificationListResponseDto, UnreadCountResponseDto, MarkAllReadResponseDto, DeleteNotificationResponseDto`, vì `dispatch()` và `NotificationPublisher.publishNew` (03) đã cần `NotificationResponseDto`.
2. README mục 4.8: ghi rõ `NotificationsRepository.findPage` (03) nhận `after?: NotificationCursor` đã decode và trả `{ items, total }`; `NotificationsService.list(userId, query: ListNotificationsQueryDto)` hoàn thiện ở 04 (gọi `decodeCursor`/`encodeCursor`). Hiện README chỉ liệt kê tên method, không ghi chữ ký, dễ làm 03 và 04 viết lệch.
3. README mục 4.5 (tùy chọn): transform `unreadOnly` hiện lenient (mọi giá trị lạ → `false`). Đề xuất strict: chỉ nhận `'true' | 'false' | '1' | '0' | boolean`, giá trị khác giữ nguyên để `@IsBoolean` trả 400 — nhất quán với `limit`/`boardId` sai → 400. **Kết quả: không áp dụng** — giữ lenient, chốt thành D35.
4. README mục 4.5 bảng endpoint 5: ghi thêm "DELETE dòng đã xóa → 404, không idempotent; FE bỏ khỏi cache im lặng" để 06 không toast lỗi (hiện chỉ ghi "404 như endpoint 3").

## Progress Summary

- **Tasks Completed:** 11/11
- **Status:** Done (13/10/2026)
- **Verification:** `npm run build` pass; `npm test` 57 suite / 815 test pass (mới: `cursor.codec.spec.ts`, `dto/notification.dto.spec.ts`, `notifications.service.spec.ts` thêm 5 method REST); `npm run test:cov` `src/modules/notifications` 97.85/96.4/91.54/98.07, global 60.88/50.78/53.45/60.72; `npm run test:e2e -- test/e2e/notifications.e2e-spec.ts` 23 test pass trên `postgres:16-alpine` testcontainers (file e2e đầu tiên của repo), exit code 0; `check_api_docs.py docs/api` → `API docs OK: 8 file(s)`, `grep -c "_id" docs/api/notifications.md` = 0; smoke curl trên `node dist/main.js` + DB dev: 401 không cookie, list `{ items, total, nextCursor, unreadCount }` không bọc `item`, `unread-count` / `PATCH :id/read` / `read-all` / `DELETE :id` bọc `{ item }`, DELETE lần 2 → 404 `NOTIFICATION_NOT_FOUND`, `cursor=xxx` → 400 `NOTIFICATION_INVALID_CURSOR`; `docs-json` có đúng 5 path `/api/v1/me/notifications*` và schema `{ item: $ref UnreadCountResponseDto }`. Seed rows trên DB dev được trả về như cũ sau smoke.
- **Ghi chú:** (1) `test/jest-e2e.json` phải thêm `transformIgnorePatterns` cho `@nestjs/event-emitter` (ESM-only, phần 02 chỉ sửa `package.json`) và `allowJs` — nếu không `AppModule` import lỗi `Unexpected token 'export'`. (2) `PrismaService` chưa đóng `pg.Pool` và không có listener `error` → sau `globalTeardown` dừng container, pg ném `Unhandled 'error' event` làm jest exit 1 dù test xanh; đã sửa (`pool.on('error')` + `pool.end()` trong `onModuleDestroy`). (3) Hai lần login cùng user trong cùng giây sinh refresh token trùng (cùng payload + `iat`) → `P2002` trên `token_hash` → 500; lỗi có sẵn ngoài phạm vi, e2e chỉ login 1 lần/user và lấy `accessToken` từ body để test Bearer. (4) Coverage functions của module tụt xuống 91.5% vì controller/decorator Swagger chỉ được phủ bằng e2e — vẫn trên cổng 85/80.
