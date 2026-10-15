# Notification – Phần 03: BE – NotificationsModule core: listener, RecipientsResolver, service, repository

> Phụ thuộc: 01, 02 · Phase: 1 · Ước lượng: 12 giờ · Trạng thái: [x] Done (13/10/2026)

## Mục tiêu

Khi phần này xong, mỗi domain event mà phần 02 đã emit (`card.assigned`, `card.updated`, `card.status-changed`, `comment.created`, `invitation.created`, `invitation.accepted`) sinh ra đúng số dòng trong bảng `notifications`: đúng người nhận (loại actor, dedupe, chỉ member active + user active, tôn trọng preference `IN_APP`), đúng `type` theo ưu tiên README, `payload` là snapshot đủ để FE render. Hai port `NOTIFICATION_PUBLISHER` và `EMAIL_NOTIFIER` chạy bằng implementation no-op (chỉ log) để phần 05/08 thay vào mà không sửa service. Chưa có REST, chưa có socket; kiểm chứng bằng DB và log.

## Điều kiện bắt đầu

- Phần 01 `Done`: model `Notification`, `NotificationPreference`, enum `NotificationType`, `NotificationChannel` đã có trong `prisma/schema.prisma`, migration đã apply, Prisma Client đã generate.
- Phần 02 `Done`: `@nestjs/event-emitter` đã cài, `EventEmitterModule.forRoot(...)` đã có trong `AppModule`, file `src/modules/notifications/notification-events.ts` đã tồn tại đúng contract README mục 4.2, 4 spec service đã sửa constructor vẫn xanh.
- Kiểm tra nhanh (chạy trong `BE/`):

```bash
npx prisma validate
grep -c "NotificationCreateManyAndReturnArgs" node_modules/.prisma/client/index.d.ts   # > 0
ls node_modules/@nestjs/event-emitter/package.json
test -f src/modules/notifications/notification-events.ts && echo OK
grep -n "EventEmitterModule.forRoot" src/app.module.ts
grep -n "@nestjs/event-emitter" package.json                       # dependency + jest.transformIgnorePatterns (02: package ESM-only)
grep -n "NOTIFICATION_EVENT_EMITTER_OPTIONS\|emitNotificationEvent" src/modules/notifications/notification-events.ts
npm test -- notification-events cards.service comments.service invitations.service boards.service
```

Nếu lệnh `grep -c` trả `0` thì chạy `npm run prisma:generate` rồi kiểm tra lại.

## Phạm vi

### Làm

- `NotificationsModule` (providers, exports, no `imports`), đăng ký vào `AppModule`.
- `notification.constants.ts`, `notification-payload.types.ts`, 2 port + 2 no-op implementation trong `ports/`.
- `NotificationContextRepository` (đọc dữ liệu bổ sung qua `PrismaService`), `NotificationPreferencesRepository` (chỉ đọc), `NotificationsRepository` (ghi + đọc, mọi query đều ràng `recipientUserId`).
- `RecipientsResolver`: rule người nhận cho 6 type phase 1 + `MEMBER_ROLE_CHANGED` (1 dòng, phần 08 chỉ cần gọi), có tham số `excludeUserIds` để phần 08 loại người đã nhận `COMMENT_MENTIONED`.
- `NotificationsService.dispatch()` đầy đủ + `toResponse()` + `countUnread()`.
- `NotificationsListener`: 6 handler phase 1.
- `dto/notification-response.dto.ts` với `NotificationActorDto`, `NotificationResponseDto` (port `publishNew` cần kiểu này; xem ghi chú lệch contract ở cuối file).
- Unit test cho resolver, service, listener, 3 repository, module wiring, no-op port; factory `test/factories/notification.factory.ts`.

### Không làm (thuộc phần khác — ghi số phần)

- REST controller, DTO query, Swagger, `cursor.codec.ts`, `ErrorCode.NOTIFICATION_*`, `docs/api/notifications.md`, e2e → **04**. Phần này chỉ viết method repository (`findPage`, `markRead`, `markAllRead`, `softDelete`) để 04 gọi; method service tương ứng (`list`, `markRead`, `markAllRead`, `remove`) viết ở 04 vì cần cursor codec + ErrorCode.
- Gateway Socket.IO, `WsAuthService`, thay `NOTIFICATION_PUBLISHER` → **05**.
- BullMQ, email, `EmailNotifier` thật, `NotificationPreferencesRepository.upsertMany`, preferences API, xử lý `mentionedUserCodes` (`COMMENT_MENTIONED`), listener cho `member.role-changed` → **08**.
- Cron due-soon/overdue, cleanup, Redis adapter → **10**.
- Seed dữ liệu notification mẫu → đã thuộc **01**.

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `src/modules/notifications/notifications.module.ts` | Mới | providers + exports, 2 port no-op |
| `src/modules/notifications/notifications.module.spec.ts` | Mới | smoke test DI wiring (pattern `attachments.module.spec.ts`) |
| `src/modules/notifications/notification.constants.ts` | Mới | `DEFAULT_PREFERENCES`, `EMAIL_UNSUPPORTED_TYPES`, `EMAIL_IMMEDIATE_TYPES`, `CARD_COMMENTED_MAX_RECIPIENTS`, `DISPATCH_CHUNK_SIZE`, `SOCKET_*`, `userRoom`, tên queue/job (README 4.5, 4.6, 4.8) |
| `src/modules/notifications/notification-payload.types.ts` | Mới | đúng README 4.4 |
| `src/modules/notifications/ports/notification-publisher.port.ts` | Mới | `NOTIFICATION_PUBLISHER`, interface `NotificationPublisher` |
| `src/modules/notifications/ports/email-notifier.port.ts` | Mới | `EMAIL_NOTIFIER`, interface `EmailNotifier` |
| `src/modules/notifications/ports/noop-notification-publisher.ts` | Mới | `NoopNotificationPublisher` (logger.debug) |
| `src/modules/notifications/ports/noop-email-notifier.ts` | Mới | `NoopEmailNotifier` (logger.debug) |
| `src/modules/notifications/ports/noop-ports.spec.ts` | Mới | 1 spec cho cả 2 no-op để giữ function coverage |
| `src/modules/notifications/dto/notification-response.dto.ts` | Mới | `NotificationActorDto`, `NotificationResponseDto` (04 bổ sung 4 DTO còn lại) |
| `src/modules/notifications/repositories/notification-context.repository.ts` | Mới | `findCardContext`, `findBoardContext`, `findColumnTitles`, `findActorSnapshot`, `findActiveMembers`, `findActiveUsers`, `findCommenterUserIds`, `findActiveUsersByUserCodes`, `findActiveMembersByRole` |
| `src/modules/notifications/repositories/notification-context.repository.spec.ts` | Mới | `mockDeep<PrismaService>()` |
| `src/modules/notifications/repositories/notification-preferences.repository.ts` | Mới | `findForUsers(userIds, type, channel)` (chỉ đọc) |
| `src/modules/notifications/repositories/notification-preferences.repository.spec.ts` | Mới | |
| `src/modules/notifications/repositories/notifications.repository.ts` | Mới | `notificationSelect`, `NotificationRecord`, `createManyAndReturn`, `findPage`, `countUnread`, `findOwnedById`, `markRead`, `markAllRead`, `softDelete` |
| `src/modules/notifications/repositories/notifications.repository.spec.ts` | Mới | |
| `src/modules/notifications/recipients.resolver.ts` | Mới | rule người nhận |
| `src/modules/notifications/recipients.resolver.spec.ts` | Mới | |
| `src/modules/notifications/notifications.service.ts` | Mới | `dispatch`, `countUnread`, `toResponse` |
| `src/modules/notifications/notifications.service.spec.ts` | Mới | |
| `src/modules/notifications/notifications.listener.ts` | Mới | 6 `@OnEvent` |
| `src/modules/notifications/notifications.listener.spec.ts` | Mới | |
| `test/factories/notification.factory.ts` | Mới | `makeNotificationRecord`, `makeCardContext`, `makeCardEventSnapshot` |
| `src/app.module.ts` | Sửa | thêm `NotificationsModule` vào `imports` |

Không sửa file nào của module khác. Không cài package mới (mọi thứ phần này cần đã có: `@nestjs/event-emitter` từ 02, `@nestjs/swagger`, `jest-mock-extended`).

## Các bước thực hiện

### [x] Bước 1 – Skeleton: constants, payload types, ports no-op, DTO, module rỗng, đăng ký AppModule

Tạo thư mục `src/modules/notifications/{ports,dto,repositories}`.

`notification.constants.ts` (copy nguyên văn từ README 4.5 và 4.6, thêm 2 hằng của phần này):

```ts
import { NotificationChannel, NotificationType } from '@prisma/client';

export const DEFAULT_PREFERENCES: Record<NotificationType, Record<NotificationChannel, boolean>> = {
  CARD_ASSIGNED: { IN_APP: true, EMAIL: false },
  CARD_UPDATED: { IN_APP: true, EMAIL: false },
  CARD_STATUS_CHANGED: { IN_APP: true, EMAIL: false },
  CARD_COMMENTED: { IN_APP: true, EMAIL: false },
  COMMENT_MENTIONED: { IN_APP: true, EMAIL: true },
  BOARD_INVITED: { IN_APP: true, EMAIL: false },
  INVITATION_ACCEPTED: { IN_APP: true, EMAIL: false },
  MEMBER_ROLE_CHANGED: { IN_APP: true, EMAIL: false },
  CARD_DUE_SOON: { IN_APP: true, EMAIL: false },
  CARD_OVERDUE: { IN_APP: true, EMAIL: false },
};
export const EMAIL_UNSUPPORTED_TYPES: NotificationType[] = ['BOARD_INVITED'];
export const EMAIL_IMMEDIATE_TYPES: NotificationType[] = ['COMMENT_MENTIONED'];

/** Trần số người nhận CARD_COMMENTED sau khi gộp card recipients + người đã comment; vượt → cắt và log warn. */
export const CARD_COMMENTED_MAX_RECIPIENTS = 50;
/** Số dòng mỗi lần createManyAndReturn khi fan-out lớn. */
export const DISPATCH_CHUNK_SIZE = 100;

export const SOCKET_NAMESPACE = '/notifications';
export const SOCKET_EVENTS = { NEW: 'notification.new', UNREAD_COUNT: 'notification.unread-count', SESSION: 'notification.session' } as const;
export const SOCKET_AUTH_ERRORS = { UNAUTHORIZED: 'UNAUTHORIZED', TOKEN_EXPIRED: 'TOKEN_EXPIRED', USER_INACTIVE: 'USER_INACTIVE', TOO_MANY_CONNECTIONS: 'TOO_MANY_CONNECTIONS' } as const;
export const userRoom = (userId: number): string => `user:${userId}`;

export const NOTIFICATION_EMAIL_QUEUE = 'notification-email';
export const NOTIFICATION_CRON_QUEUE = 'notification-cron';
export const NOTIFICATION_JOBS = { EMAIL_SEND: 'send', EMAIL_DIGEST: 'digest', DUE_SOON: 'due-soon', OVERDUE: 'overdue', CLEANUP: 'cleanup' } as const;
```

`notification-payload.types.ts`: copy nguyên văn README 4.4. Lưu ý TypeScript: `interface` không có index signature nên **không** gán thẳng được vào `Prisma.InputJsonValue`; chỗ ghi DB (Bước 4) cast `payload as unknown as Prisma.InputJsonValue`, chỗ đọc (Bước 6) cast `record.payload as NotificationPayload`. Không đổi `interface` thành `type` để giữ đúng contract.

`dto/notification-response.dto.ts` (class thuần có `@ApiProperty`, kiểu thời gian là `string` ISO theo README 4.4):

```ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NotificationType } from '@prisma/client';
import { NotificationPayload } from '../notification-payload.types';

export class NotificationActorDto {
  @ApiProperty({ example: 3 }) id: number;
  @ApiProperty({ example: 'Lan' }) displayName: string;
  @ApiPropertyOptional({ type: String, nullable: true }) avatar: string | null;
}

export class NotificationResponseDto {
  @ApiProperty({ example: 152 }) id: number;
  @ApiProperty({ enum: NotificationType }) type: NotificationType;
  @ApiPropertyOptional({ type: NotificationActorDto, nullable: true }) actor: NotificationActorDto | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) boardId: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) cardId: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) commentId: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) invitationId: number | null;
  @ApiProperty({ type: Object }) payload: NotificationPayload;
  @ApiPropertyOptional({ type: String, nullable: true, example: null }) readAt: string | null;
  @ApiProperty({ example: '2026-01-01T08:12:00.000Z' }) createdAt: string;
}
```

`ports/notification-publisher.port.ts` và `ports/email-notifier.port.ts`: copy nguyên văn README 4.7 (`SessionEndReason` import từ `../notification-events`, `NotificationRecord` import từ `../repositories/notifications.repository` — file này tạo ở Bước 4, tạm để import trước, TS chỉ báo lỗi tới khi Bước 4 xong).

`ports/noop-notification-publisher.ts`:

```ts
@Injectable()
export class NoopNotificationPublisher implements NotificationPublisher {
  private readonly logger = new Logger(NoopNotificationPublisher.name);
  publishNew(recipientUserId: number, notification: NotificationResponseDto): Promise<void> {
    // Chỉ log id, KHÔNG log payload (payload BOARD_INVITED có invitationToken).
    this.logger.debug(`publishNew user=${recipientUserId} notification=${notification.id} type=${notification.type}`);
    return Promise.resolve();
  }
  publishUnreadCount(recipientUserId: number, unreadCount: number): Promise<void> { this.logger.debug(`publishUnreadCount user=${recipientUserId} unread=${unreadCount}`); return Promise.resolve(); }
  disconnectUser(userId: number, reason: SessionEndReason): Promise<void> { this.logger.debug(`disconnectUser user=${userId} reason=${reason}`); return Promise.resolve(); }
}
```

`ports/noop-email-notifier.ts` tương tự: `notify(notification)` log `notification.id` + `type`, `return Promise.resolve()`.

`notifications.module.ts` (bản cuối của phần này; các bước sau chỉ thêm provider đã liệt kê):

```ts
@Module({
  // Không import module nghiệp vụ nào (README mục 3). PrismaModule là @Global nên
  // repository inject PrismaService trực tiếp. Phần 05 thêm JwtModule.register({}) + UsersModule.
  providers: [
    NotificationsService,
    NotificationsListener,
    RecipientsResolver,
    NotificationsRepository,
    NotificationPreferencesRepository,
    NotificationContextRepository,
    { provide: NOTIFICATION_PUBLISHER, useClass: NoopNotificationPublisher },
    { provide: EMAIL_NOTIFIER, useClass: NoopEmailNotifier },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
```

Sửa `src/app.module.ts` — code hiện tại (dòng 47–61):

```ts
    CommonModule,
    DatabaseModule,
    AuthModule,
    AttachmentsModule,
    BoardsModule,
    CardsModule,
    ColumnsModule,
    InvitationsModule,
    CommentsModule,
    IssueTypesModule,
    MeModule,
    UsersModule,
    VersionsModule,
    HealthModule,
  ],
```

Chèn `NotificationsModule,` sau `MeModule,` và thêm `import { NotificationsModule } from '@modules/notifications/notifications.module';` cạnh các import `@modules/*` (giữ thứ tự alphabet: sau `MeModule`, trước `UsersModule`). Phần 02 đã chèn `EventEmitterModule.forRoot(...)` vào cùng mảng này; không đụng dòng đó.

`notifications.module.spec.ts` (pattern `attachments.module.spec.ts`):

```ts
const moduleRef = await Test.createTestingModule({
  imports: [ConfigModule.forRoot({ isGlobal: true }), EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS), PrismaModule, NotificationsModule],
  // NOTIFICATION_EVENT_EMITTER_OPTIONS export từ ./notification-events (phần 02). Spec này chạy được vì 02 đã thêm
  // @nestjs/event-emitter (ESM-only) vào jest.transformIgnorePatterns.
})
  .overrideProvider(PrismaService).useValue(mockDeep<PrismaService>())
  .compile();
expect(moduleRef.get(NotificationsService)).toBeInstanceOf(NotificationsService);
expect(moduleRef.get(NotificationsListener)).toBeInstanceOf(NotificationsListener);
expect(moduleRef.get(NOTIFICATION_PUBLISHER)).toBeInstanceOf(NoopNotificationPublisher);
expect(moduleRef.get(EMAIL_NOTIFIER)).toBeInstanceOf(NoopEmailNotifier);
```

Kiểm chứng bước này (sau khi Bước 2–7 có class thật; ở thời điểm này chỉ cần file compile): `npx tsc --noEmit -p tsconfig.json` (chấp nhận lỗi import chưa tồn tại tới Bước 7), `npm test -- noop-ports`.

### [x] Bước 2 – NotificationContextRepository (đọc dữ liệu bổ sung, 1 query mỗi nhu cầu)

Pattern: `@Injectable() class ... { constructor(private readonly prisma: PrismaService) {} }` như `BoardAccessService`. Mọi hàm nhận mảng rỗng phải return sớm `[]`/`new Map()` không gọi Prisma (giống `CardsRepository.countCardsInColumn`).

```ts
export const cardContextSelect = {
  id: true, boardId: true, cardCode: true, title: true,
  assigneeUserId: true, createdByUserId: true, registeredByUserId: true,
  board: { select: { title: true, boardCode: true } },
} satisfies Prisma.CardSelect;
export type CardContext = Prisma.CardGetPayload<{ select: typeof cardContextSelect }>;

export type BoardContext = { id: number; title: string; boardCode: string };
export type ActorSnapshot = { id: number; displayName: string };
export type ActiveMember = { userId: number; role: BoardMemberRole };

@Injectable()
export class NotificationContextRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Card còn sống VÀ board còn sống; null → listener bỏ qua + warn. */
  findCardContext(cardId: number): Promise<CardContext | null> {
    return this.prisma.card.findFirst({
      where: { id: cardId, deletedAt: null, board: { deletedAt: null } },
      select: cardContextSelect,
    });
  }

  findBoardContext(boardId: number): Promise<BoardContext | null> {
    return this.prisma.board.findFirst({ where: { id: boardId, deletedAt: null }, select: { id: true, title: true, boardCode: true } });
  }

  /** Không lọc deletedAt: cột nguồn có thể vừa bị xóa mềm, vẫn cần tên để render. */
  async findColumnTitles(columnIds: number[]): Promise<Map<number, string>> {
    const ids = [...new Set(columnIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.column.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } });
    return new Map(rows.map((r) => [r.id, r.title]));
  }

  findActorSnapshot(userId: number | null): Promise<ActorSnapshot | null> {
    if (userId === null) return Promise.resolve(null);
    return this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, displayName: true } });
  }

  /** README 4.3 bước 3: member active của board VÀ user active. */
  findActiveMembers(boardId: number, userIds: number[]): Promise<ActiveMember[]> {
    if (userIds.length === 0) return Promise.resolve([]);
    return this.prisma.boardMember.findMany({
      where: { boardId, userId: { in: userIds }, deletedAt: null, user: { isActive: true, deletedAt: null } },
      select: { userId: true, role: true },
    });
  }

  /** Cho BOARD_INVITED (chưa là member): chỉ kiểm user active. */
  async findActiveUsers(userIds: number[]): Promise<number[]> {
    if (userIds.length === 0) return [];
    const rows = await this.prisma.user.findMany({ where: { id: { in: userIds }, isActive: true, deletedAt: null }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /**
   * userId distinct đã comment type USER chưa xóa trên card, mới nhất trước.
   * Dùng groupBy (SQL GROUP BY) thay findMany({ distinct }) vì distinct của Prisma
   * xử lý trong query engine, kết hợp take không đảm bảo thứ tự/số lượng.
   */
  async findCommenterUserIds(cardId: number, take: number): Promise<number[]> {
    const rows = await this.prisma.comment.groupBy({
      by: ['userId'],
      where: { cardId, deletedAt: null, type: CommentType.USER },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take,
    });
    return rows.map((r) => r.userId);
  }

  /** Phần 08 dùng cho mention. */
  findActiveUsersByUserCodes(userCodes: string[]): Promise<{ id: number; userCode: string | null }[]> {
    if (userCodes.length === 0) return Promise.resolve([]);
    return this.prisma.user.findMany({ where: { userCode: { in: userCodes }, isActive: true, deletedAt: null }, select: { id: true, userCode: true } });
  }

  /** Phần 10 dùng cho CARD_OVERDUE → PM. */
  findActiveMembersByRole(boardId: number, role: BoardMemberRole): Promise<ActiveMember[]> {
    return this.prisma.boardMember.findMany({
      where: { boardId, role, deletedAt: null, user: { isActive: true, deletedAt: null } },
      select: { userId: true, role: true },
    });
  }
}
```

Spec (`mockDeep<PrismaService>()`, pattern `comments.repository.spec.ts`): mỗi hàm 1–2 test `toHaveBeenCalledWith` đúng `where/select`; test mảng rỗng → không gọi Prisma; `findCommenterUserIds` map `userId`; `findColumnTitles` dedupe id đầu vào và trả `Map`.

Kiểm chứng: `npm test -- notification-context.repository`.

### [x] Bước 3 – NotificationPreferencesRepository (chỉ đọc; ghi ở phần 08)

Bảng là deny-list/override (README D06): không có dòng = `DEFAULT_PREFERENCES[type][channel]`. Một query cho cả tập người nhận:

```ts
export type PreferenceRow = { userId: number; enabled: boolean };

@Injectable()
export class NotificationPreferencesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findForUsers(userIds: number[], type: NotificationType, channel: NotificationChannel): Promise<PreferenceRow[]> {
    if (userIds.length === 0) return Promise.resolve([]);
    return this.prisma.notificationPreference.findMany({
      where: { userId: { in: userIds }, type, channel },
      select: { userId: true, enabled: true },
    });
  }
}
```

Hàm merge default đặt ở service (Bước 6) để phần 08 tái dùng cho `EMAIL`:

```ts
export const isChannelEnabled = (row: PreferenceRow | undefined, type: NotificationType, channel: NotificationChannel): boolean =>
  row?.enabled ?? DEFAULT_PREFERENCES[type][channel];
```

(đặt trong `notification.constants.ts`, cạnh `DEFAULT_PREFERENCES`).

Spec: gọi đúng `where`/`select`; mảng rỗng không gọi Prisma. Kiểm chứng: `npm test -- notification-preferences.repository`.

### [x] Bước 4 – NotificationsRepository (ghi + đọc, mọi where ràng `recipientUserId`)

```ts
export const notificationActorSelect = { id: true, displayName: true, avatar: true } satisfies Prisma.UserSelect;

export const notificationSelect = {
  id: true, recipientUserId: true, actorUserId: true, type: true,
  boardId: true, cardId: true, commentId: true, invitationId: true,
  payload: true, readAt: true, emailSentAt: true, createdAt: true,
  actor: { select: notificationActorSelect },
} satisfies Prisma.NotificationSelect;

export type NotificationRecord = Prisma.NotificationGetPayload<{ select: typeof notificationSelect }>;

export type CreateNotificationRow = {
  recipientUserId: number;
  actorUserId: number | null;
  type: NotificationType;
  boardId: number | null;
  cardId?: number | null;
  commentId?: number | null;
  invitationId?: number | null;
  payload: Prisma.InputJsonValue;
};

/** Cursor ĐÃ decode. 04 (`cursor.codec.ts`) import kiểu này từ đây để không tạo phụ thuộc ngược 03 → 04. */
export type NotificationCursor = { createdAt: Date; id: number };

/** Chữ ký khớp bảng "contract nội bộ 03/04" trong 04-be-rest-api.md (Điều kiện bắt đầu). */
export type FindPageOptions = {
  /** số dòng lấy thật; 04 truyền `limit + 1` để biết còn trang sau */
  take: number;
  unreadOnly: boolean;
  boardId?: number;
  /** trang sau cursor này; undefined = trang đầu */
  after?: NotificationCursor;
};

@Injectable()
export class NotificationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Prisma 6.19 / Postgres: createManyAndReturn cho phép select relation (đã xác minh typings `...SelectCreateManyAndReturn` có `actor?: boolean | UserDefaultArgs`). */
  createManyAndReturn(rows: CreateNotificationRow[]): Promise<NotificationRecord[]> {
    if (rows.length === 0) return Promise.resolve([]);
    return this.prisma.notification.createManyAndReturn({ data: rows, select: notificationSelect });
  }

  countUnread(recipientUserId: number): Promise<number> {
    return this.prisma.notification.count({ where: { recipientUserId, readAt: null, deletedAt: null } });
  }

  async findPage(recipientUserId: number, opts: FindPageOptions): Promise<{ items: NotificationRecord[]; total: number }> {
    const baseWhere: Prisma.NotificationWhereInput = {
      recipientUserId, deletedAt: null,
      ...(opts.unreadOnly ? { readAt: null } : {}),
      ...(opts.boardId !== undefined ? { boardId: opts.boardId } : {}),
    };
    const pageWhere: Prisma.NotificationWhereInput = opts.after
      ? { ...baseWhere, OR: [
          { createdAt: { lt: opts.after.createdAt } },
          { createdAt: { equals: opts.after.createdAt }, id: { lt: opts.after.id } },
        ] }
      : baseWhere;
    const [total, items] = await this.prisma.$transaction([
      this.prisma.notification.count({ where: baseWhere }),          // total theo filter, KHÔNG áp cursor (README 4.5)
      this.prisma.notification.findMany({
        where: pageWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: opts.take,                                             // 04 truyền limit + 1
        select: notificationSelect,
      }),
    ]);
    return { total, items };
  }

  findOwnedById(recipientUserId: number, id: number): Promise<NotificationRecord | null> {
    return this.prisma.notification.findFirst({ where: { id, recipientUserId, deletedAt: null }, select: notificationSelect });
  }

  /**
   * Idempotent: chỉ set readAt khi còn null. Trả count (0 = đã đọc / không sở hữu / đã xóa);
   * 04 gọi tiếp findOwnedById để phân biệt "đã đọc" (trả record) và "không có" (404).
   */
  async markRead(recipientUserId: number, id: number): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { id, recipientUserId, deletedAt: null, readAt: null },
      data: { readAt: new Date() },
    });
    return result.count;
  }

  async markAllRead(recipientUserId: number, boardId?: number): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { recipientUserId, readAt: null, deletedAt: null, ...(boardId !== undefined ? { boardId } : {}) },
      data: { readAt: new Date() },
    });
    return result.count;
  }

  /** Trả count; 0 → 04 ném 404 NOTIFICATION_NOT_FOUND. */
  async softDelete(recipientUserId: number, id: number): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { id, recipientUserId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return result.count;
  }
}
```

Lý do dùng `updateMany` thay `update({ where: { id } })`: `update` chỉ nhận unique where nên không ràng được `recipientUserId`; `updateMany` ràng được và không ném P2025 khi không khớp — chống IDOR (README D13).

Spec (`mockDeep<PrismaService>()`): `createManyAndReturn` gọi đúng `{ data, select }` và mảng rỗng không gọi; `countUnread` đúng where; `findPage` không `after` / có `after` (`OR` đúng), `unreadOnly`, `boardId`, `take = opts.take`, `count` dùng `baseWhere` không cursor, `$transaction` 1 lần (mock như `comments.repository.spec.ts`: `prisma.$transaction.mockImplementation(async (ops) => Promise.all(ops as Promise<unknown>[]) as never)`); `markRead` gọi `updateMany` có `recipientUserId` + `readAt: null` trong `where` và trả `count` (không `find`); `markAllRead` có/không `boardId`, trả `count`; `softDelete` trả `count`.

Kiểm chứng: `npm test -- notifications.repository`.

### [x] Bước 5 – RecipientsResolver

Chỉ phụ thuộc `NotificationContextRepository`. Thứ tự áp rule đúng README 4.3 bước 1–4; bước 5 (preference) và 6 (tập rỗng) nằm ở service. Giữ thứ tự ứng viên khi dedupe (assignee → creator → commenter) để khi cắt trần vẫn ưu tiên đúng người.

```ts
export type CardUpdatedResolution = {
  /** người nhận CARD_ASSIGNED (0 hoặc 1 phần tử) */
  assigned: number[];
  /** CARD_STATUS_CHANGED nếu changes.columnId, else CARD_UPDATED nếu changedFields.length, else null */
  othersType: 'CARD_STATUS_CHANGED' | 'CARD_UPDATED' | null;
  others: number[];
};

export type CardCommentedInput = {
  boardId: number;
  actorUserId: number;
  assigneeUserId: number | null;
  createdByUserId: number | null;
  commenterUserIds: number[];
  /** phần 08: người đã nhận COMMENT_MENTIONED cho cùng comment */
  excludeUserIds?: number[];
};

@Injectable()
export class RecipientsResolver {
  private readonly logger = new Logger(RecipientsResolver.name);
  constructor(private readonly context: NotificationContextRepository) {}

  resolveCardAssigned(event: CardAssignedEvent): Promise<number[]> {
    return this.activeMembers(event.card.boardId, [event.assigneeUserId], event.actorUserId);
  }

  async resolveCardUpdated(event: CardUpdatedEvent): Promise<CardUpdatedResolution> {
    const { actorUserId, card, changes } = event;
    const newAssignee = changes.assigneeUserId?.to ?? null;
    const assignedCandidate = newAssignee !== null && newAssignee !== actorUserId ? newAssignee : null;
    const othersType = changes.columnId ? 'CARD_STATUS_CHANGED' : changes.changedFields.length > 0 ? 'CARD_UPDATED' : null;
    const othersCandidates = this.normalize([card.assigneeUserId, card.createdByUserId], actorUserId)
      .filter((id) => id !== assignedCandidate);
    // 1 query member cho cả hai nhóm
    const active = new Set((await this.context.findActiveMembers(card.boardId,
      this.normalize([assignedCandidate, ...othersCandidates], actorUserId))).map((m) => m.userId));
    return {
      assigned: assignedCandidate !== null && active.has(assignedCandidate) ? [assignedCandidate] : [],
      othersType,
      others: othersType ? othersCandidates.filter((id) => active.has(id)) : [],
    };
  }

  resolveCardStatusChanged(event: CardStatusChangedEvent): Promise<number[]> {
    return this.activeMembers(event.card.boardId, [event.card.assigneeUserId, event.card.createdByUserId], event.actorUserId);
  }

  async resolveCardCommented(input: CardCommentedInput): Promise<number[]> {
    const exclude = new Set(input.excludeUserIds ?? []);
    const candidates = this.normalize(
      [input.assigneeUserId, input.createdByUserId, ...input.commenterUserIds], input.actorUserId,
    ).filter((id) => !exclude.has(id));
    const members = await this.activeMembers(input.boardId, candidates, input.actorUserId);
    if (members.length > CARD_COMMENTED_MAX_RECIPIENTS) {
      this.logger.warn(`CARD_COMMENTED recipients truncated board=${input.boardId} from=${members.length} to=${CARD_COMMENTED_MAX_RECIPIENTS}`);
      return members.slice(0, CARD_COMMENTED_MAX_RECIPIENTS);
    }
    return members;
  }

  /** Không kiểm member (chưa là member); chỉ user active. */
  resolveBoardInvited(event: InvitationCreatedEvent): Promise<number[]> {
    const candidates = this.normalize([event.inviteeUserId], event.invitedByUserId);
    return this.context.findActiveUsers(candidates);
  }

  resolveInvitationAccepted(event: InvitationAcceptedEvent): Promise<number[]> {
    return this.activeMembers(event.boardId, [event.invitedByUserId], event.inviteeUserId);
  }

  /** Phần 08 gọi; viết sẵn vì chỉ 1 dòng. */
  resolveMemberRoleChanged(event: MemberRoleChangedEvent): Promise<number[]> {
    return this.activeMembers(event.boardId, [event.targetUserId], event.actorUserId);
  }

  /** Bước 1–2 README 4.3: loại null/undefined, loại actor, dedupe giữ thứ tự. */
  private normalize(candidates: Array<number | null | undefined>, actorUserId: number | null): number[] {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const id of candidates) {
      if (id === null || id === undefined || id === actorUserId || seen.has(id)) continue;
      seen.add(id); out.push(id);
    }
    return out;
  }

  /** Bước 3–4: chỉ member active + user active; GUEST vẫn giữ (không lọc role). Giữ thứ tự ứng viên. */
  private async activeMembers(boardId: number, candidates: Array<number | null | undefined>, actorUserId: number | null): Promise<number[]> {
    const ids = this.normalize(candidates, actorUserId);
    if (ids.length === 0) return [];
    const active = new Set((await this.context.findActiveMembers(boardId, ids)).map((m) => m.userId));
    return ids.filter((id) => active.has(id));
  }
}
```

Ghi chú quyết định trong bước này:

- `resolveCardCommented` nhận `commenterUserIds` từ listener (listener gọi `findCommenterUserIds(cardId, CARD_COMMENTED_MAX_RECIPIENTS + 1)`) thay vì tự query, để resolver test được thuần bằng mock 1 hàm `findActiveMembers`.
- Trần 50 áp lên **kết quả cuối** (sau lọc member), thứ tự ưu tiên assignee → creator → người comment mới nhất; cắt thì log `warn` kèm `boardId` + số lượng, không log danh sách userId.
- `resolveCardUpdated`: assignee mới bị gỡ (`changes.assigneeUserId.to === null`) không nhận gì (README D24); assignee cũ không nằm trong `card` (snapshot SAU) nên tự loại.
- Mention: phần 03 **không** dùng `mentionedUserCodes`; `excludeUserIds` để trống. Chốt cho phần 08: người vừa được mention vừa là assignee/creator/commenter → **chỉ nhận `COMMENT_MENTIONED`** (ưu tiên, đúng 1 dòng), listener 08 truyền id họ vào `excludeUserIds`.

Spec (`mock<NotificationContextRepository>()`, mặc định `findActiveMembers` trả mọi id truyền vào dưới dạng `{ userId, role: MEMBER }`) — đây là file test dày nhất phần này, xem danh sách case ở mục Test. Kiểm chứng: `npm test -- recipients.resolver`.

### [x] Bước 6 – NotificationsService.dispatch()

Constructor theo thứ tự (spec khởi tạo bằng `new NotificationsService(...)` đúng thứ tự này):

```ts
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly notificationsRepository: NotificationsRepository,
    private readonly preferencesRepository: NotificationPreferencesRepository,
    @Inject(NOTIFICATION_PUBLISHER) private readonly publisher: NotificationPublisher,
    @Inject(EMAIL_NOTIFIER) private readonly emailNotifier: EmailNotifier,
  ) {}

  /** README 4.7. Lỗi DB ném ra ngoài (listener bắt); lỗi publisher/email chỉ log. */
  async dispatch<T extends NotificationType>(command: DispatchCommand<T>): Promise<void> {
    const candidates = [...new Set(command.candidateUserIds)];          // phòng thủ, resolver đã dedupe
    if (candidates.length === 0) {
      this.logger.debug(`dispatch skipped type=${command.type}: no candidates`);
      return;
    }
    const recipientIds = await this.filterByChannel(candidates, command.type, NotificationChannel.IN_APP);
    if (recipientIds.length === 0) {
      this.logger.debug(`dispatch skipped type=${command.type}: IN_APP disabled for all candidates`);
      return;
    }
    const rows: CreateNotificationRow[] = recipientIds.map((recipientUserId) => ({
      recipientUserId,
      actorUserId: command.actorUserId,
      type: command.type,
      boardId: command.boardId,
      cardId: command.cardId ?? null,
      commentId: command.commentId ?? null,
      invitationId: command.invitationId ?? null,
      payload: command.payload as unknown as Prisma.InputJsonValue,
    }));
    for (const chunk of chunk(rows, DISPATCH_CHUNK_SIZE)) {
      const records = await this.notificationsRepository.createManyAndReturn(chunk);   // lỗi → ném lên
      for (const record of records) {
        await this.fanOut(record);
      }
    }
  }

  countUnread(userId: number): Promise<number> {
    return this.notificationsRepository.countUnread(userId);
  }

  /** Dùng chung cho IN_APP (03) và EMAIL (08). Giữ thứ tự userIds. */
  async filterByChannel(userIds: number[], type: NotificationType, channel: NotificationChannel): Promise<number[]> {
    const rows = await this.preferencesRepository.findForUsers(userIds, type, channel);
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    return userIds.filter((id) => isChannelEnabled(byUser.get(id), type, channel));
  }

  /** private theo contract nội bộ 03/04; spec kiểm qua tham số truyền vào publisher.publishNew. */
  private toResponse(record: NotificationRecord): NotificationResponseDto {
    return {
      id: record.id,
      type: record.type,
      actor: record.actor ? { id: record.actor.id, displayName: record.actor.displayName, avatar: record.actor.avatar } : null,
      boardId: record.boardId,
      cardId: record.cardId,
      commentId: record.commentId,
      invitationId: record.invitationId,
      payload: record.payload as unknown as NotificationPayload,
      readAt: record.readAt ? record.readAt.toISOString() : null,
      createdAt: record.createdAt.toISOString(),
    };
  }

  /** Mỗi bước bọc try/catch riêng: dòng đã ghi DB là sự thật, kênh phụ lỗi không được làm mất bước sau. */
  private async fanOut(record: NotificationRecord): Promise<void> {
    const dto = this.toResponse(record);
    try {
      await this.publisher.publishNew(record.recipientUserId, dto);
    } catch (error) {
      this.logError('publishNew', record, error);
    }
    try {
      const unreadCount = await this.notificationsRepository.countUnread(record.recipientUserId);   // tính SAU khi ghi
      await this.publisher.publishUnreadCount(record.recipientUserId, unreadCount);
    } catch (error) {
      this.logError('publishUnreadCount', record, error);
    }
    try {
      await this.emailNotifier.notify(record);
    } catch (error) {
      this.logError('emailNotifier.notify', record, error);
    }
  }

  private logError(step: string, record: NotificationRecord, error: unknown): void {
    this.logger.error(
      `${step} failed notification=${record.id} user=${record.recipientUserId} type=${record.type}`,
      error instanceof Error ? error.stack : String(error),
    );
  }
}
```

`chunk<T>(items: T[], size: number): T[][]` là helper thuần đặt cuối file (hoặc `common/utils/array.util.ts` nếu muốn tái dùng — nếu đặt trong `src/common/` thì phải có spec để giữ threshold 90/85). `DispatchCommand` khai báo trong file này đúng README 4.7.

Kiểu `record.payload` là `Prisma.JsonValue` (union có `string | number | ...`) nên cast thẳng bị TS chặn; dùng `as unknown as NotificationPayload` — chấp nhận được vì service là nơi duy nhất ghi payload.

Spec (`mock<NotificationsRepository>()`, `mock<NotificationPreferencesRepository>()`, `mock<NotificationPublisher>()`, `mock<EmailNotifier>()`; mặc định `findForUsers → []`, `createManyAndReturn` trả record theo `rows` truyền vào bằng `makeNotificationRecord`, `countUnread → 3`). Kiểm chứng: `npm test -- notifications.service`.

### [x] Bước 7 – NotificationsListener

Constructor: `(context: NotificationContextRepository, resolver: RecipientsResolver, service: NotificationsService)`. Mỗi handler = `@OnEvent(NOTIFICATION_EVENTS.X, { async: true, suppressErrors: true })` **và** bọc `safely()`; handler là hàm mỏng, logic nằm trong `handleX` để spec gọi thẳng không cần `EventEmitter2`.

Phần 02 đã xác minh trong `node_modules/@nestjs/event-emitter/dist/event-subscribers.loader.js`: wrapper của Nest bắt lỗi handler khi `suppressErrors ?? true`. Vẫn grep typings để chắc option có trong `OnEventOptions`: `grep -rn "suppressErrors" node_modules/@nestjs/event-emitter/dist/interfaces/` — không có thì bỏ option, `safely()` là đủ. `emit()` của eventemitter2 là đồng bộ (02 ghi rõ) nên `async: true` là bắt buộc để không kéo dài request gốc.

```ts
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger(NotificationsListener.name);

  constructor(
    private readonly context: NotificationContextRepository,
    private readonly resolver: RecipientsResolver,
    private readonly notificationsService: NotificationsService,
  ) {}

  @OnEvent(NOTIFICATION_EVENTS.CARD_ASSIGNED, { async: true, suppressErrors: true })
  onCardAssigned(event: CardAssignedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.CARD_ASSIGNED, () => this.handleCardAssigned(event));
  }
  // onCardUpdated, onCardStatusChanged, onCommentCreated, onInvitationCreated, onInvitationAccepted cùng mẫu

  async handleCardAssigned(event: CardAssignedEvent): Promise<void> {
    const ctx = await this.context.findCardContext(event.card.cardId);
    if (!ctx) return this.skip(NOTIFICATION_EVENTS.CARD_ASSIGNED, `card=${event.card.cardId} not found or board deleted`);
    const recipients = await this.resolver.resolveCardAssigned(event);
    if (recipients.length === 0) return;                 // actor là người nhận duy nhất → không query actor, không dispatch
    const actor = await this.context.findActorSnapshot(event.actorUserId);
    await this.notificationsService.dispatch({
      type: 'CARD_ASSIGNED', actorUserId: event.actorUserId, boardId: ctx.boardId, cardId: ctx.id,
      candidateUserIds: recipients,
      payload: this.cardPayload(ctx, event.card, actor),
    });
  }

  async handleCardUpdated(event: CardUpdatedEvent): Promise<void> {
    const ctx = await this.context.findCardContext(event.card.cardId);
    if (!ctx) return this.skip(NOTIFICATION_EVENTS.CARD_UPDATED, `card=${event.card.cardId}`);
    const { assigned, othersType, others } = await this.resolver.resolveCardUpdated(event);
    if (assigned.length === 0 && others.length === 0) return;
    const actor = await this.context.findActorSnapshot(event.actorUserId);
    const base = this.cardPayload(ctx, event.card, actor);
    if (assigned.length > 0) {
      await this.notificationsService.dispatch({ type: 'CARD_ASSIGNED', actorUserId: event.actorUserId, boardId: ctx.boardId, cardId: ctx.id, candidateUserIds: assigned, payload: base });
    }
    if (others.length > 0 && othersType === 'CARD_STATUS_CHANGED' && event.changes.columnId) {
      const titles = await this.context.findColumnTitles([event.changes.columnId.from, event.changes.columnId.to]);
      await this.notificationsService.dispatch({ type: 'CARD_STATUS_CHANGED', actorUserId: event.actorUserId, boardId: ctx.boardId, cardId: ctx.id, candidateUserIds: others,
        payload: { ...base, fromColumn: this.columnTitle(titles, event.changes.columnId.from), toColumn: this.columnTitle(titles, event.changes.columnId.to) } });
    } else if (others.length > 0 && othersType === 'CARD_UPDATED') {
      await this.notificationsService.dispatch({ type: 'CARD_UPDATED', actorUserId: event.actorUserId, boardId: ctx.boardId, cardId: ctx.id, candidateUserIds: others,
        payload: { ...base, changedFields: event.changes.changedFields } });
    }
  }

  async handleCardStatusChanged(event: CardStatusChangedEvent): Promise<void> {
    // ctx → recipients → (rỗng thì return) → actor + findColumnTitles([fromColumnId, toColumnId]) → dispatch CARD_STATUS_CHANGED
  }

  async handleCommentCreated(event: CommentCreatedEvent): Promise<void> {
    const ctx = await this.context.findCardContext(event.cardId);
    if (!ctx) return this.skip(NOTIFICATION_EVENTS.COMMENT_CREATED, `card=${event.cardId}`);
    const commenterUserIds = await this.context.findCommenterUserIds(event.cardId, CARD_COMMENTED_MAX_RECIPIENTS + 1);
    const recipients = await this.resolver.resolveCardCommented({
      boardId: ctx.boardId, actorUserId: event.actorUserId,
      assigneeUserId: ctx.assigneeUserId,
      createdByUserId: ctx.createdByUserId ?? ctx.registeredByUserId,
      commenterUserIds,
      // mentionedUserCodes: phần 08 xử lý; ở đây bỏ qua (README 4.2)
    });
    if (recipients.length === 0) return;
    const actor = await this.context.findActorSnapshot(event.actorUserId);
    await this.notificationsService.dispatch({
      type: 'CARD_COMMENTED', actorUserId: event.actorUserId, boardId: ctx.boardId, cardId: ctx.id, commentId: event.commentId,
      candidateUserIds: recipients,
      payload: { ...this.cardPayload(ctx, { cardCode: ctx.cardCode, title: ctx.title }, actor), commentExcerpt: event.excerpt },
    });
  }

  async handleInvitationCreated(event: InvitationCreatedEvent): Promise<void> {
    const board = await this.context.findBoardContext(event.boardId);
    if (!board) return this.skip(NOTIFICATION_EVENTS.INVITATION_CREATED, `board=${event.boardId}`);
    const recipients = await this.resolver.resolveBoardInvited(event);
    if (recipients.length === 0) return;
    const actor = await this.context.findActorSnapshot(event.invitedByUserId);
    await this.notificationsService.dispatch({
      type: 'BOARD_INVITED', actorUserId: event.invitedByUserId, boardId: event.boardId, invitationId: event.invitationId,
      candidateUserIds: recipients,
      payload: { boardTitle: event.boardTitle, boardCode: event.boardCode, role: event.role, invitationToken: event.token, actorDisplayName: actor?.displayName },
    });
  }

  async handleInvitationAccepted(event: InvitationAcceptedEvent): Promise<void> {
    // findBoardContext → resolveInvitationAccepted (invitedByUserId null → []) → actor = inviteeUserId →
    // dispatch INVITATION_ACCEPTED { boardTitle, boardCode, role, actorDisplayName }, invitationId
  }

  private cardPayload(ctx: CardContext, card: { cardCode: string; title: string }, actor: ActorSnapshot | null): CardNotificationPayload {
    return { boardTitle: ctx.board.title, boardCode: ctx.board.boardCode, cardCode: card.cardCode, cardTitle: card.title, actorDisplayName: actor?.displayName };
  }

  private columnTitle(titles: Map<number, string>, columnId: number): string {
    const title = titles.get(columnId);
    if (title === undefined) this.logger.warn(`column=${columnId} not found; payload uses empty title`);
    return title ?? '';
  }

  private skip(eventName: string, reason: string): void {
    this.logger.warn(`skip ${eventName}: ${reason}`);
  }

  private async safely(eventName: string, handler: () => Promise<void>): Promise<void> {
    try {
      await handler();
    } catch (error) {
      // Không log payload event (có thể chứa excerpt/token); chỉ tên event + stack.
      this.logger.error(`Failed to handle ${eventName}`, error instanceof Error ? error.stack : String(error));
    }
  }
}
```

Quyết định trong bước này:

- Payload `cardCode/cardTitle` cho `card.*` lấy từ **event snapshot** (đúng "snapshot tại thời điểm sự kiện"); `boardTitle/boardCode` lấy từ `ctx.board` (emitter không có). `comment.created` không có snapshot card nên lấy từ `ctx`.
- Thứ tự query: kiểm tồn tại → resolver (1 query member) → chỉ khi còn người nhận mới query actor/cột. Tổng query cho 1 event card thường: 1 (card+board) + 1 (member) + 1 (actor) [+1 cột] + 1 (preference) + 1 insert + N `countUnread`.
- Không có endpoint xóa cứng/mềm card hay board hiện tại; check `findCardContext` vẫn cần vì phần 10 (cleanup) và tương lai có thể có.
- `changedFields` trong payload `CARD_UPDATED` giữ **nguyên** key delta của 02 (kể cả `assignee` khi đổi assignee không đổi cột, kể cả `status` nếu có) — không lọc bớt. Lý do: `CARD_UPDATED` chỉ phát khi không đổi cột nên `status` thực tế không xuất hiện; `assignee` xuất hiện là đúng ("đã cập nhật (assignee, title)") và người nhận `CARD_ASSIGNED` đã bị loại khỏi `others` nên không trùng. Câu hỏi 02 để lại cho 03 chốt ở đây.
- `card.status-changed` từ `move`: dùng `event.fromColumnId/toColumnId`, **không** dùng `event.card.columnId` (02 ghi snapshot `columnId = nextColumnId`).

Spec: gọi thẳng `handleX(event)`; assert `dispatch` được gọi với `expect.objectContaining({ type, candidateUserIds, payload: expect.objectContaining({...}) })` hoặc `not.toHaveBeenCalled()`; test `safely` bằng `onCardAssigned` với `findCardContext.mockRejectedValue(new Error('db down'))` → resolves, `logger.error` được gọi (spy `Logger.prototype.error`). Kiểm chứng: `npm test -- notifications.listener`.

### [x] Bước 8 – Factory, chạy toàn bộ kiểm chứng, kiểm tra tay

`test/factories/notification.factory.ts` (pattern `card.factory.ts`, kiểu tự khai báo để không phụ thuộc Prisma runtime):

```ts
export const makeNotificationRecord = (over: Partial<NotificationRecord> = {}): NotificationRecord => ({
  id: 1, recipientUserId: 2, actorUserId: 1, type: NotificationType.CARD_ASSIGNED,
  boardId: 1, cardId: 1, commentId: null, invitationId: null,
  payload: { boardTitle: 'Backlog Board', boardCode: 'BLB', cardCode: 'BLB-1', cardTitle: 'Sample card', actorDisplayName: 'User' },
  readAt: null, emailSentAt: null, createdAt: new Date('2026-01-01T00:00:00Z'),
  actor: { id: 1, displayName: 'User', avatar: null },
  ...over,
});
export const makeCardEventSnapshot = (over: Partial<CardEventSnapshot> = {}): CardEventSnapshot => ({
  cardId: 1, boardId: 1, cardCode: 'BLB-1', title: 'Sample card', columnId: 1, assigneeUserId: 2, createdByUserId: 3, ...over,
});
export const makeCardContext = (over: Partial<CardContext> = {}): CardContext => ({
  id: 1, boardId: 1, cardCode: 'BLB-1', title: 'Sample card', assigneeUserId: 2, createdByUserId: 3, registeredByUserId: 3,
  board: { title: 'Backlog Board', boardCode: 'BLB' }, ...over,
});
```

Chạy trong `BE/`:

```bash
npm run lint                 # 0 error (warning no-floating-promises: mọi promise trong listener/service đều await)
npm run build
npm test -- notifications    # 8 spec mới
npm run test:cov             # cổng D46: đọc bảng coverage của src/modules/notifications/** (>= 85/80), global không thấp hơn baseline; exit code bỏ qua
npx prisma validate
```

Kiểm tra tay (cần Docker):

1. `npm run dev:infra` → `npm run dev` → `npm run db:seed` (phần 01 đã thêm `member@example.com` / `Member@123456`, role `MEMBER` board `PIPC`).
2. Mở `http://localhost:8017/docs`, login `member@example.com`, `POST /api/v1/cards` với `{ boardId: <PIPC>, columnId: <To Do>, title: "Notif test", assigneeUserId: <id admin> }`.
3. Kiểm DB:

```bash
docker exec be_02_postgres_dev psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
 "select id, recipient_user_id, actor_user_id, type, board_id, card_id, payload from notifications order by id desc limit 5;"
```

   Mong đợi: 1 dòng `CARD_ASSIGNED`, `recipient_user_id` = admin, `actor_user_id` = member, payload có `boardTitle`, `boardCode`, `cardCode`, `cardTitle`, `actorDisplayName: "Member"`.
4. `PUT /api/v1/cards/:id` đổi `title` + `columnId` + `assigneeUserId` = member (chính actor) → mong đợi: admin (creator? không — creator là member; assignee cũ = admin không nằm trong card SAU) → **0 dòng mới** vì `others = {member(assignee mới = actor), member(creator)} − actor = ∅`. Đổi lại kịch bản: login admin, `PUT` card đó đổi `title` → member (creator + assignee) nhận **1** dòng `CARD_UPDATED` với `changedFields: ["title"]`.
5. Login admin, `POST /api/v1/cards/:id/comments` → member nhận 1 dòng `CARD_COMMENTED` có `commentExcerpt`, `comment_id` khác null.
6. Kiểm log `logs/app.log` có dòng `NoopNotificationPublisher` `publishNew ... publishUnreadCount user=<id> unread=<n>` (mức debug; nếu logger cấu hình không ghi debug, tạm đổi `debug` → `log` khi kiểm tra rồi trả lại, hoặc chấp nhận kiểm qua DB).
7. Tạo lời mời `POST /api/v1/boards/:id/invitations` cho email user đã active nhưng chưa là member (tạo user thứ 3 bằng `POST /api/v1/auth/register` + verify, hoặc set `is_active = true` bằng SQL) → user đó có 1 dòng `BOARD_INVITED`, payload có `invitationToken`, `invitation_id` khác null. Dùng token đó `POST /api/v1/invitations/:token/accept` → admin (người mời) có 1 dòng `INVITATION_ACCEPTED`.

## Case cần cover

Người nhận / actor / dedupe:

- [x] actor là người nhận duy nhất (tự gán mình khi tạo card, tự comment card mình tạo và mình là assignee) → resolver trả `[]`, listener `return` trước khi query actor, `dispatch` không được gọi, publisher không được gọi, không có dòng DB.
- [x] recipient đã rời board (`BoardMember.deletedAt != null`) → `findActiveMembers` không trả → bị loại, không có dòng.
- [x] recipient còn là member nhưng `User.isActive = false` hoặc `User.deletedAt != null` → bị loại (điều kiện `user: { isActive: true, deletedAt: null }` trong cùng query).
- [x] một người vừa là assignee vừa là creator vừa đã comment → đúng 1 dòng (`normalize` dedupe giữ vị trí đầu).
- [x] người nhận có role `GUEST` → vẫn nhận (không lọc role).
- [x] `card.createdByUserId` null (creator bị xóa → SetNull) và/hoặc `assigneeUserId` null → rule chạy bình thường với tập còn lại; cả hai null → `[]`.
- [x] `comment.created` trên card mà `ctx.createdByUserId` null nhưng `registeredByUserId` có → dùng `registeredByUserId` làm creator.
- [x] `candidateUserIds` gửi vào `dispatch` có trùng (lỗi caller tương lai) → service dedupe phòng thủ, vẫn 1 dòng/người.

`card.updated` (ưu tiên `CARD_ASSIGNED > CARD_STATUS_CHANGED > CARD_UPDATED`, mỗi người đúng 1 dòng/request):

- [x] đổi assignee + cột + title cùng lúc, actor ≠ mọi người → assignee mới nhận **1** `CARD_ASSIGNED`; creator nhận **1** `CARD_STATUS_CHANGED` (có `fromColumn/toColumn`); không ai nhận `CARD_UPDATED`.
- [x] đổi assignee + title (không đổi cột) → assignee mới `CARD_ASSIGNED`; creator `CARD_UPDATED` với `changedFields` chứa `title` và `assignee`.
- [x] chỉ đổi assignee → assignee mới `CARD_ASSIGNED`; creator `CARD_UPDATED` (`changedFields = ["assignee"]`).
- [x] assignee mới chính là actor (`changes.assigneeUserId.to === actorUserId`) → không có `CARD_ASSIGNED`; creator nhận `CARD_UPDATED`/`CARD_STATUS_CHANGED` theo rule.
- [x] gỡ assignee (`to: null`) → không ai nhận `CARD_ASSIGNED`; assignee cũ không nhận gì (D24); creator nhận `CARD_UPDATED` (`changedFields` có `assignee`).
- [x] assignee mới đồng thời là creator → chỉ **1** dòng `CARD_ASSIGNED`, không thêm `CARD_UPDATED` (loại khỏi `others`).
- [x] chỉ đổi cột qua `PUT /cards/:id` → assignee + creator nhận `CARD_STATUS_CHANGED`; `findColumnTitles` gọi đúng `[from, to]`.
- [x] `changes = { changedFields: [] }` không assignee/column (phần 02 không emit, nhưng resolver vẫn phải an toàn) → `othersType = null`, `others = []`, không dispatch.
- [x] `changedFields` chỉ có `description` → creator + assignee nhận `CARD_UPDATED`, payload `changedFields: ["description"]`.
- [x] `card.status-changed` từ `move` với `fromColumnId === toColumnId` (phần 02 không emit; resolver không cần check) — listener vẫn tạo nếu nhận được; ghi rõ emitter chịu trách nhiệm điều kiện này.

`comment.created`:

- [x] danh sách người đã comment chỉ lấy comment `type = USER`, `deletedAt = null`; comment `SYSTEM` (history) không tạo người nhận → assert `groupBy` where có `type: CommentType.USER`.
- [x] card có 60 người đã comment + assignee + creator → kết quả cắt còn đúng 50, assignee và creator ở đầu danh sách (được giữ), `logger.warn` được gọi 1 lần; `findCommenterUserIds` được gọi với `take = 51`.
- [x] người comment đã rời board → loại; người comment là actor → loại.
- [x] `excerpt` rỗng (comment chỉ có attachment) → vẫn tạo `CARD_COMMENTED`, `commentExcerpt: ""`.
- [x] mention (phần 03): `mentionedUserCodes` khác rỗng → **bỏ qua**, không tạo `COMMENT_MENTIONED`, người được mention nếu đồng thời là assignee vẫn nhận `CARD_COMMENTED`.
- [x] mention (chốt cho phần 08, viết test sẵn trên resolver): `excludeUserIds` chứa id người được mention → họ **không** nhận `CARD_COMMENTED` (chỉ nhận `COMMENT_MENTIONED` từ 08); `excludeUserIds` chứa actor hoặc id không thuộc tập → không ảnh hưởng.
- [x] mention userCode không tồn tại / không phải member / tự mention / trùng → thuộc 08 (`findActiveUsersByUserCodes` đã có ở 03, test rỗng + where đúng).

Invitation:

- [x] `invitation.created` với `inviteeUserId === invitedByUserId` (tự mời mình; thực tế bị 409 trước khi emit nhưng resolver vẫn phải an toàn) → `[]`, không tạo.
- [x] `invitation.created` cho user `isActive = false` (không xảy ra vì `createForBoard` chỉ set `inviteeUserId` khi active, nhưng user có thể bị khóa giữa lúc emit và listener) → `findActiveUsers` loại → không tạo.
- [x] `invitation.created` **không** kiểm member (invitee chưa là member) → `findActiveMembers` không được gọi.
- [x] `invitation.created` payload có `invitationToken = event.token` và `role`; `invitationId` được ghi vào cột; `boardId` ghi; `cardId/commentId` null.
- [x] `invitation.accepted` với `invitedByUserId = null` → không tạo, không query member.
- [x] `invitation.accepted` người mời đã rời board / bị khóa → loại.
- [x] `invitation.accepted` actor = `inviteeUserId`; nếu (bất thường) `invitedByUserId === inviteeUserId` → loại.
- [x] resend lời mời không emit → không có dòng thứ 2 (thuộc 02, ghi để QA biết).

Dữ liệu xóa / race:

- [x] board đã bị xóa mềm giữa lúc emit và lúc listener chạy → `findCardContext`/`findBoardContext` trả null → `logger.warn` "skip ..." và không dispatch.
- [x] card đã bị xóa mềm giữa lúc emit và listener chạy → như trên.
- [x] cột `from` đã bị xóa mềm trước khi listener chạy → `findColumnTitles` không lọc `deletedAt` nên vẫn có tên; nếu bị xóa cứng → `fromColumn: ""` + `warn`, vẫn tạo dòng.
- [x] actor user không tìm thấy (`findActorSnapshot` null) → `actorDisplayName: undefined`, `actorUserId` vẫn ghi, vẫn tạo dòng.
- [x] hai event cho cùng card đến gần nhau (2 request update song song) → không khóa, không gộp; chấp nhận 2 dòng độc lập cho mỗi người nhận. Ghi rõ trong ghi chú, không test.
- [x] listener nhận event khi module chưa init xong (khởi động) → `@OnEvent` chỉ được đăng ký ở `onApplicationBootstrap` của `EventEmitterModule`, HTTP chưa `listen` trước đó nên không có request nào emit; nếu có emit sớm thì EventEmitter2 không có listener → bỏ qua, không crash. Không cần code; ghi chú.

Preference / port / hạ tầng:

- [x] preference `(user, type, IN_APP, enabled: false)` → user bị loại khỏi `rows`, không ghi DB, publisher không gọi cho user đó; user khác trong cùng event vẫn nhận.
- [x] preference `(user, type, EMAIL, enabled: false)` nhưng `IN_APP` không có dòng (default true) → vẫn ghi DB; `emailNotifier.notify` vẫn được gọi với record (quyết định gửi mail hay không thuộc `EmailNotifier` phần 08; no-op chỉ log).
- [x] tất cả người nhận đều tắt `IN_APP` → `createManyAndReturn` không được gọi, log debug.
- [x] `filterByChannel` giữ đúng thứ tự `userIds` đầu vào.
- [x] fan-out lớn: 250 người nhận → `createManyAndReturn` gọi 3 lần (100/100/50), `publishNew` gọi 250 lần, `publishUnreadCount` 250 lần với `countUnread` tính **sau** insert (assert thứ tự gọi bằng `mock.invocationCallOrder`).
- [x] `publisher.publishNew` throw → `logger.error`, vẫn gọi `publishUnreadCount` và `emailNotifier.notify`, `dispatch` resolve; dòng DB đã tồn tại (không rollback).
- [x] `countUnread` throw → log error, vẫn gọi `emailNotifier.notify`.
- [x] `emailNotifier.notify` throw → log error, `dispatch` resolve.
- [x] `createManyAndReturn` throw (DB down) → `dispatch` reject; listener `safely` bắt → `logger.error`, handler resolve; request gốc không bị ảnh hưởng (đã trả về từ trước vì `async: true`).
- [x] `createManyAndReturn` chunk 1 thành công, chunk 2 lỗi → chunk 1 đã fan-out xong, lỗi ném ra, không retry; ghi chú chấp nhận.
- [x] `findActiveMembers` throw trong resolver → lan lên listener → `safely` log, không crash process.
- [x] `unreadCount` gửi kèm publisher = số chưa đọc **toàn cục** của user sau khi ghi (không theo board).

Repository / bảo mật:

- [x] `markRead(userA, id của userB)` → `updateMany` không khớp, trả `0`; 04 gọi `findOwnedById` → null → 404, không lộ tồn tại.
- [x] `markRead` lần 2 trên dòng đã đọc (hoặc 2 tab bấm cùng lúc) → where `readAt: null` chỉ khớp 1 lần, lần sau trả `0`, `readAt` giữ nguyên; 04 vẫn trả record qua `findOwnedById` (idempotent).
- [x] `softDelete` dòng đã xóa hoặc của user khác → `0`.
- [x] `markAllRead(user, boardId)` chỉ update dòng của board đó; không `boardId` → mọi dòng chưa đọc của user; board user không thuộc → `0`, không lỗi.
- [x] `findPage` có `after` → điều kiện `OR` đúng; `total` dùng `baseWhere` không cursor; `take = opts.take` (04 truyền `limit + 1`).
- [x] `findPage` với `unreadOnly` + `boardId` → cả hai điều kiện trong where.
- [x] Không có query nào trong `NotificationsRepository` thiếu `recipientUserId` (review + spec assert `where` đầy đủ).
- [x] payload không được log ở bất kỳ mức nào trong listener/service/no-op (`invitationToken`, `commentExcerpt` là dữ liệu nhạy cảm/riêng tư); log chỉ id/type/count.
- [x] `DispatchCommand.candidateUserIds` chỉ đến từ resolver; service không nhận `userId` từ ngoài HTTP.

i18n / đa tab / format:

- [x] BE không sinh câu chữ; payload chỉ chứa key ổn định: `changedFields` là key của `CardHistoryService.toDiffable` (`title, description, priority, status, assignee, issueType, milestone, startDate, dueDate, estimatedHours, actualHours`), `fromColumn/toColumn` là tên cột thô, `role/oldRole/newRole` là enum Prisma.
- [x] `toResponse` trả `readAt/createdAt` là chuỗi ISO 8601 (không `Date`) để socket/REST đồng nhất; `actor` null khi `actorUserId` null.
- [x] `toResponse` không lộ `recipientUserId`, `emailSentAt`.
- [x] đa tab: mỗi dòng chỉ gọi `publishUnreadCount` 1 lần với số toàn cục; phần 05 phát tới room `user:{id}` để mọi tab đồng bộ — phần 03 chỉ đảm bảo số đúng.
- [x] `payload` là `Json` Prisma: object có `undefined` (ví dụ `actorDisplayName` undefined) → Prisma bỏ key khi serialize; FE đọc `actorDisplayName` có thể thiếu → contract đã ghi `?`.

## Test

### [x] Unit

Khởi tạo bằng `new X(mock<Dep>(), ...)` đúng thứ tự constructor (pattern `me.service.spec.ts`, `comments.service.spec.ts`); repository dùng `mockDeep<PrismaService>()` (pattern `comments.repository.spec.ts`); factory import đường dẫn tương đối `'../../../test/factories/notification.factory'`. Naming `describe('<Class>') → describe('<method>') → it('should <behavior> when <condition>')`.

| Spec | Case tối thiểu |
| --- | --- |
| `recipients.resolver.spec.ts` | `resolveCardAssigned`: loại actor; assignee rời board → `[]`; user inactive → `[]`; GUEST giữ. `resolveCardUpdated`: 6 tổ hợp (assignee+cột+title; assignee+title; chỉ assignee; assignee = actor; gỡ assignee; assignee mới = creator) + `changedFields: []` không type + `findActiveMembers` gọi **1** lần với union id. `resolveCardStatusChanged`: dedupe assignee = creator; cả hai null → `[]`. `resolveCardCommented`: SYSTEM không tính (nhận `commenterUserIds` đã lọc — assert ở context spec); dedupe 3 vai; cắt 50 + warn + thứ tự ưu tiên; `excludeUserIds`; actor loại. `resolveBoardInvited`: tự mời → `[]` không gọi `findActiveUsers`; inactive → `[]`; không gọi `findActiveMembers`. `resolveInvitationAccepted`: `invitedByUserId` null → `[]` không query; inviter rời board → `[]`. `resolveMemberRoleChanged`: tự đổi role → `[]`. |
| `notifications.service.spec.ts` | `dispatch`: candidates rỗng → không gọi repo/publisher; tất cả tắt IN_APP → không insert; 1 người tắt → rows loại đúng người; rows map đúng (`cardId ?? null`...); chunk 250 → 3 lần; thứ tự `createManyAndReturn` → `publishNew` → `countUnread` → `publishUnreadCount` → `notify`; `publishNew` throw vẫn chạy tiếp; `countUnread` throw vẫn `notify`; `notify` throw vẫn resolve; `createManyAndReturn` throw → reject; dedupe candidates. `filterByChannel`: default IN_APP true khi không có dòng; `enabled: false` loại; giữ thứ tự. `toResponse` (assert qua tham số `publishNew`): ISO string, actor null, không có `recipientUserId`/`emailSentAt`. `countUnread` delegate. |
| `notifications.listener.spec.ts` | mỗi `handleX`: ctx null → `warn` + không dispatch; recipients rỗng → không gọi `findActorSnapshot`/`dispatch`; happy path assert `dispatch` với `type`, id cột đúng, `payload` đúng key bắt buộc README 4.4. `handleCardUpdated`: 2 dispatch (ASSIGNED + STATUS_CHANGED) với `findColumnTitles([from, to])`; nhánh UPDATED có `changedFields`; cột thiếu → `''` + warn. `handleCommentCreated`: `findCommenterUserIds(cardId, 51)`, `createdByUserId ?? registeredByUserId`, `commentId` ghi, `mentionedUserCodes` bị bỏ qua. `handleInvitationCreated`: payload có `invitationToken`; `handleInvitationAccepted`: actor = invitee. `onCardAssigned` khi handler throw → resolve + `Logger.prototype.error` spy được gọi, không throw. |
| `notifications.repository.spec.ts` | như Bước 4. |
| `notification-context.repository.spec.ts` | như Bước 2; thêm `findCommenterUserIds` assert `groupBy` với `type: CommentType.USER`, `deletedAt: null`, `take`, `orderBy _max.createdAt desc`. |
| `notification-preferences.repository.spec.ts` | where/select đúng; rỗng không gọi. |
| `notifications.module.spec.ts` | DI graph resolve; 2 port là no-op class. |
| `ports/noop-ports.spec.ts` | 4 method resolve `undefined`, không throw. |

Lệnh: `npm test -- notifications` rồi `npm run test:cov` (kiểm tra `src/modules/notifications/**` ≥ 85/80 theo `docs/testing/README.md` cho `modules/**/services`, global vẫn ≥ 80/75/80/80).

### [x] E2E / kiểm tra tay

Không có e2e ở phần này (e2e đầu tiên viết ở 04 khi có REST để quan sát). Kiểm tra tay theo Bước 8 mục 1–7; tick khi cả 7 kịch bản cho đúng số dòng và đúng `type`/`payload`.

## Tiêu chí hoàn thành

- [x] `npm run lint` không lỗi; `npm run build` pass; `npx prisma validate` pass.
- [x] `npm test` xanh, 43 spec cũ không đổi; `npm run test:cov` đạt cổng coverage D46 (module `src/modules/notifications/**` ≥ 85/80, global không thấp hơn baseline 60.27/51.25/51/60.19).
- [x] `NotificationsModule` không `imports` module nghiệp vụ nào; grep `from '@modules/` trong `src/modules/notifications/` chỉ thấy import kiểu/`notification-events` nội bộ (không có `cards/`, `comments/`, `boards/`, `invitations/`).
- [x] Module nghiệp vụ không import gì từ `@modules/notifications` ngoài `notification-events` (grep `@modules/notifications/` trong `src/modules/{cards,comments,invitations,boards,auth,me}` → chỉ `notification-events`).
- [x] 7 kịch bản kiểm tra tay ở Bước 8 đúng.
- [x] Mọi case trong "Case cần cover" đã tick (case ghi "ghi chú, không test" tick khi đã ghi vào Rủi ro).
- [x] Mọi tên file/hàm/port khớp README 4.7, 4.8; lệch duy nhất (`dto/notification-response.dto.ts` tạo ở 03) đã ghi vào README mục 6 trước khi đổi trạng thái.
- [x] Cập nhật bảng README mục 2 dòng 03 → `Done`; Progress Summary dưới đây cập nhật.

## Rủi ro và ghi chú riêng phần này

- **Lệch contract 1 — vị trí `dto/notification-response.dto.ts`**: README 4.8 gán file này cho phần 04, nhưng `NotificationPublisher.publishNew(recipientUserId, notification: NotificationResponseDto)` (README 4.7, phần 03) và `NotificationsService.toResponse()` cần class này ngay. Plan này tạo file ở 03 với 2 class `NotificationActorDto`, `NotificationResponseDto`; 04 bổ sung `NotificationListResponseDto`, `UnreadCountResponseDto`, `MarkAllReadResponseDto`, `DeleteNotificationResponseDto`. Cần sửa dòng tương ứng trong README 4.8 (`# 03 (04 bổ sung)`).
- **Lệch contract 2 — `notifications.service.ts` ở README ghi "dispatch, list, markRead, markAllRead, remove, unreadCount" cho 03**: `list/markRead/markAllRead/remove` phụ thuộc `cursor.codec.ts` và `ErrorCode.NOTIFICATION_NOT_FOUND` (đều 04) nên phần này chỉ viết `dispatch`, `countUnread`, `filterByChannel`, `toResponse`; repository đã có đủ method cho 04. Đề nghị README ghi `# 03 dispatch/countUnread; 04 list/markRead/markAllRead/remove`.
- **Lệch contract 3 — `NotificationContextRepository` không có hàm `findActiveUsers(userIds)`** trong README 4.8 (chỉ có `findActiveMembers`, `findActiveUsersByUserCodes`); `BOARD_INVITED` cần kiểm user active không qua member → thêm hàm này. Đồng thời `findCommenterUserIds` nhận thêm tham số `take`.
- **Lệch contract 4 — README 4.8 chỉ liệt kê tên method của `notifications.repository.ts`, không ghi chữ ký** → 03 và 04 dễ viết lệch. Đề nghị README ghi: `findPage(recipientUserId, { take, unreadOnly, boardId?, after?: NotificationCursor }) → { items, total }`, `markRead/markAllRead/softDelete → Promise<number>` (count), `NotificationCursor` export từ repository. Phần 04 đã đề xuất cùng nội dung (#2 trong "Thay đổi contract đề xuất" của 04).
- **Payload `interface` vs `Prisma.InputJsonValue`**: interface không có index signature nên phải cast khi ghi; nếu sau này muốn bỏ cast thì đổi `interface` → `type` trong `notification-payload.types.ts` (đổi contract, ghi README 6).
- **`suppressErrors` của `@OnEvent`**: phần 02 đã xác minh hành vi mặc định (`?? true`) trong `dist/event-subscribers.loader.js`; typings `OnEventOptions` grep lại khi làm Bước 7. `safely()` là lớp bảo vệ chính; option chỉ là lớp phụ. `@nestjs/event-emitter@12.0.1` peer `@nestjs/core ^11 || ^12` (kiểm bằng `npm view`); 02 ghi package là ESM-only và đã xử lý `transformIgnorePatterns` — spec module wiring của 03 phụ thuộc việc đó.
- **Khớp contract nội bộ 03/04**: 04-be-rest-api.md (Điều kiện bắt đầu) chốt chữ ký `findPage(userId, { take, unreadOnly, boardId?, after? })`, `markRead/markAllRead/softDelete → Promise<number>`, `toResponse` private, `payload as unknown as NotificationPayload`. Plan này đã viết đúng bảng đó; kiểu `NotificationCursor` export từ `notifications.repository.ts` để `cursor.codec.ts` (04) import xuôi chiều.
- **N query `countUnread` khi fan-out lớn**: 250 người nhận = 250 `COUNT` có index `idx_notifications_recipient_unread`; chấp nhận ở phase 1. Nếu đo thấy chậm, phần 10 cân nhắc cache Redis `notif:unread:{userId}` (plan gốc mục 3).
- **Không idempotent, không retry**: chunk lỗi giữa đường để lại dòng đã ghi của chunk trước; 2 event trùng tạo 2 dòng. Không dùng khóa vì không có unique tự nhiên; ghi rõ cho QA (phần 11).
- **`findCardContext` lọc cả `board.deletedAt`**: đúng yêu cầu "board hoặc card đã bị xóa → bỏ qua" bằng 1 query; hiện chưa có endpoint xóa board/card nên nhánh này chỉ chạy được trong unit test.
- **Cột thiếu → `fromColumn: ''`**: FE (07) cần fallback khi chuỗi rỗng; ghi vào README key i18n nếu muốn hiển thị "(đã xóa)".
- **`groupBy` + `orderBy _max`**: cần Prisma ≥ 4.x, đã có 6.19.3; nếu typings `orderBy: { _max: { createdAt } }` báo lỗi thì thay bằng `findMany({ distinct: ['userId'], orderBy: { createdAt: 'desc' }, take })` và chấp nhận rủi ro distinct trong engine.
- **Coverage**: `*.listener.ts` được tính; 8 spec trên đủ để `src/modules/notifications/**` vượt 85/80. Không loại file nào khỏi `collectCoverageFrom`.
- **Log không chứa payload**: `invitationToken` cho phép accept lời mời, `commentExcerpt` là nội dung riêng của board; mọi `logger.*` trong phần này chỉ ghi id/type/count. Reviewer kiểm bằng `grep -n "payload" src/modules/notifications/**/*.ts | grep -i logger` → rỗng.
- **`MEMBER_ROLE_CHANGED`**: event đã emit từ 02 nhưng chưa có listener ở 03 → EventEmitter2 bỏ qua (không lỗi). `resolveMemberRoleChanged` đã viết sẵn; 08 chỉ thêm handler + payload `{ boardTitle, boardCode, oldRole, newRole, actorDisplayName }`.
- **Thứ tự làm**: Bước 1 tạo import tới file chưa có (port import `NotificationRecord`); TS chỉ xanh sau Bước 4. Nếu muốn mỗi bước compile độc lập thì làm Bước 4 trước Bước 1.

## Thay đổi contract đề xuất

Không có. Phần 03 viết đúng contract README mục 4.2, 4.3, 4.4, 4.7 và không cần đổi gì.

Hai điểm liên quan được các phần khác chốt và phần 03 phải tuân theo: `NotificationActorDto`, `NotificationResponseDto` và `toResponse` sinh ở **phần 03** (D42, vì `dispatch()` và `publishNew` đã cần DTO), và `NotificationsRepository.findPage` nhận cursor **đã decode** với chữ ký ghi trong README 4.7. `dispatch()` ghi thêm 1 dòng `logger.debug` `dispatch type=... recipients=... ms=...` không chứa payload (D45).

## Progress Summary

- **Tasks Completed:** 8/8
- **Status:** Done (13/10/2026)
- **Verification:** `npm run build` pass; `npx eslint src/modules/notifications/**/*.ts` 0 lỗi ở file runtime; `npm test` 55 suite / 743 test pass (9 suite trong `src/modules/notifications`); `npm run test:cov`: `src/modules/notifications` 99.57/95.87/98.11/100, `ports` và `repositories` 100%, global 59.93/49.46/53.01/59.74 (cao hơn sau phần 02). Grep ranh giới: `src/modules/notifications/` không import `@modules/*` khác; các module nghiệp vụ chỉ import `notification-events`; không `logger` nào ghi `payload`. `suppressErrors` có trong `OnEventOptions` typings → dùng cùng `safely()`. Kiểm tra tay bằng curl trên `node dist/main.js` + DB dev: member tạo card gán admin → 1 `CARD_ASSIGNED` (recipient admin, actor member, payload đủ `boardTitle/boardCode/cardCode/cardTitle/actorDisplayName`); admin đổi title → member 1 `CARD_UPDATED` `changedFields: ["title"]`; admin comment → member 1 `CARD_COMMENTED` có `comment_id` + `commentExcerpt`; mời user thứ 3 (active, chưa là member) → 1 `BOARD_INVITED` có `invitationToken` + `invitation_id`; user 3 accept → admin 1 `INVITATION_ACCEPTED` (actor = user 3). Log có `NoopNotificationPublisher publishNew/publishUnreadCount`, `NoopEmailNotifier notify`, `NotificationsService dispatch type=... recipients=1 ms=~10`. Dữ liệu thử đã xóa, DB dev trả về trạng thái trước.
- **Ghi chú:** khi kiểm tra tay phát hiện lỗi có sẵn ở seed: bước 8 luôn ghi `nextCardNumber = 3` kể cả khi board PIPC đã có card tạo tay → `POST /cards` lỗi unique `card_code`. Đã sửa seed chỉ **tăng** không hạ (`Math.max`) trong commit `fix(seed)`, và sửa tay DB dev `next_card_number` về `max(card_number)+1`. Số thứ tự `notifications.id` trên DB dev nhảy lên ~2000 do lần EXPLAIN với 2.000 dòng ở phần 01 (sequence không rollback) — vô hại.
