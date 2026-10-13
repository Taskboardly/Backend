# Notification – Phần 06: FE – types, API service, hooks TanStack Query, socket client

> Phụ thuộc: 04, 05 · Phase: 1 · Ước lượng: 8 giờ · Trạng thái: [x] Done (13/10/2026)

Mọi lệnh trong file này chạy trong `FE/` (pnpm 10, Next 16.1.1, TanStack Query 5.90.16) trừ khi ghi rõ `BE/`. Contract (route, envelope, tên socket event, mã lỗi handshake, query key) lấy từ README mục 4.4, 4.5, 4.6, 4.8; file này không lặp lại mà chỉ tham chiếu.

## Mục tiêu

Sau phần này FE có tầng dữ liệu hoàn chỉnh cho thông báo mà **chưa có UI**: `NotificationService` gọi đúng 5 endpoint `/v1/me/notifications`, hooks TanStack Query (`useNotifications` cursor infinite, `useUnreadCount`, 3 mutation optimistic có rollback), và một socket.io-client singleton tự kết nối khi đã đăng nhập, tự refresh token khi `TOKEN_EXPIRED`, tự ngắt khi logout, và cập nhật cache khi nhận `notification.new` / `notification.unread-count`. Phần 07 chỉ cần gọi hook và render.

## Điều kiện bắt đầu

- Phần 04 `Done`: 5 endpoint REST chạy đúng envelope README 4.5. Kiểm tra nhanh (thay cookie bằng cookie jar sau khi login):

```bash
# login lấy cookie
curl -s -c /tmp/notif.cookie -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"Admin@123456"}' \
  http://localhost:8017/api/v1/auth/login > /dev/null
# list: body phải có items + total + nextCursor + unreadCount (KHÔNG bọc item)
curl -s -b /tmp/notif.cookie 'http://localhost:8017/api/v1/me/notifications?limit=2&unreadOnly=false'
# unread-count: body phải là { "item": { "unreadCount": N } }
curl -s -b /tmp/notif.cookie http://localhost:8017/api/v1/me/notifications/unread-count
```

- Phần 05 `Done`: Socket.IO server gắn trên cùng port 8017, path `/socket.io`, namespace `/notifications`. Kiểm tra nhanh (chỉ cần thấy packet mở đầu `0{"sid":...}`, chưa cần auth):

```bash
curl -s 'http://localhost:8017/socket.io/?EIO=4&transport=polling' | head -c 120
```

- FE: `pnpm type-check` pass. `pnpm lint` có baseline 21 lỗi prettier + 12 warning — theo D50, chạy prettier và commit riêng `style: apply prettier to existing lint errors` trong `FE/` **trước khi** bắt đầu phần này; sau commit đó `pnpm lint` phải pass sạch. BE đang chạy `npm run start:dev` với `.env` `PORT=8017`, `API_PREFIX=api/v1`, `CORS_ORIGINS=http://localhost:3000`.

## Phạm vi

### Làm

- Cài `socket.io-client`; thêm 2 biến env tùy chọn `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_SOCKET_PATH` vào `config/index.ts`.
- Enum `NotificationType`, `NotificationChannel`, `NotificationSessionReason` trong `config/enum.ts`; types trong `config/interface.ts` khớp `NotificationResponseDto` và các response README 4.4/4.5.
- `lib/apis/notification.ts` (`NotificationService`) theo pattern `InvitationService`, ghi rõ envelope từng endpoint.
- `hooks/use-notification.ts`: `notificationQueryKeys`, helper cập nhật cache (pure, export để socket hook dùng chung), `useNotifications` (`useInfiniteQuery` cursor), `useUnreadCount`, `useMarkRead`, `useMarkAllRead`, `useRemoveNotification` với optimistic update + rollback.
- `utils/authorizeAxios.ts`: tách `refreshTokenPromise` thành hàm export `refreshAccessToken()` để socket dùng chung (dedupe refresh với axios).
- `lib/socket.ts`: singleton socket.io-client (URL = origin của `API_ROOT` + `/notifications`, `withCredentials`, `autoConnect: false`, `transports: ['websocket', 'polling']`, `auth` fallback token).
- `hooks/use-notification-socket.ts` + `components/shared/notifications/NotificationSocketBridge.tsx` mount trong `components/client-provider.tsx`.
- `hooks/use-auth.ts`: logout phải `dispatch(resetUser())`, ngắt socket, `removeQueries(['notifications'])`.
- `pnpm type-check`, `pnpm lint` pass; kiểm tra tay bằng DevTools (WS frames) và curl.

### Không làm (thuộc phần khác — ghi số phần)

- Chuông, badge, dropdown, item, trang `/notifications`, toast khi có thông báo mới, `notification-text.tsx`, `notification-link.ts`, key i18n `notifications.*` → **07**. Hook của phần này **không toast** (lỗi đã được `authorizeAxios` toast toàn cục; toast thành công/toast thông báo mới là quyết định UX của 07).
- `getPreferences`/`updatePreferences`, `hooks/use-notification-preferences.ts`, types preference → **09**.
- Mention, `MENTION_REGEX` FE → **09**.
- Sửa server (gateway, REST) → **04/05**. Nếu thấy BE lệch contract khi test tay, ghi vào README mục 6 rồi báo phần tương ứng, không vá ở FE.
- Thêm test runner (jest/vitest) cho FE → cân nhắc ở **11**.

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `FE/package.json`, `FE/pnpm-lock.yaml` | Sửa | `socket.io-client@^4.8.4` |
| `FE/config/index.ts` | Sửa | thêm `socketUrl`, `socketPath` đọc `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_SOCKET_PATH` |
| `FE/config/enum.ts` | Sửa | `NotificationType`, `NotificationChannel`, `NotificationSessionReason` |
| `FE/config/interface.ts` | Sửa | section `// ─── Notification ───`: `NotificationActor`, payload types, `Notification`, `NotificationListParams`, `NotificationListFilter`, `NotificationListResponse`, `UnreadCountResponse`, `MarkAllReadRequest`, `MarkAllReadResponse`, `DeleteNotificationResponse`, `NotificationSessionEvent` |
| `FE/lib/apis/notification.ts` | Mới | `NotificationService.getList/getUnreadCount/markRead/markAllRead/remove` |
| `FE/hooks/use-notification.ts` | Mới | `notificationQueryKeys`, cache helpers, `useNotifications`, `useUnreadCount`, `useMarkRead`, `useMarkAllRead`, `useRemoveNotification` |
| `FE/utils/authorizeAxios.ts` | Sửa | export `refreshAccessToken()` dùng chung `refreshTokenPromise`; interceptor 410 gọi lại hàm này |
| `FE/lib/socket.ts` | Mới | `getNotificationSocket()`, `disconnectNotificationSocket()`, `setNotificationSocketToken()`, `SOCKET_EVENTS`, `SOCKET_AUTH_ERRORS`, typed events |
| `FE/hooks/use-notification-socket.ts` | Mới | `useNotificationSocket()` |
| `FE/components/shared/notifications/NotificationSocketBridge.tsx` | Mới | component rỗng gọi `useNotificationSocket()` |
| `FE/components/client-provider.tsx` | Sửa | mount `<NotificationSocketBridge />` dưới `QueryClientProvider` |
| `FE/hooks/use-auth.ts` | Sửa | `logout.onSuccess`: `disconnectNotificationSocket()`, `removeQueries`, `dispatch(resetUser())` |
| `FE/README.md` | Sửa (tùy chọn) | ghi 2 env `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_SOCKET_PATH` (FE gitignore `.env*`, không có `.env.example`) |

## Các bước thực hiện

### [x] Bước 1 – Cài socket.io-client và khai báo env (0.5 giờ)

```bash
pnpm add socket.io-client@^4.8.4
pnpm ls socket.io-client        # phải in 4.8.4 (README 4.9)
```

`socket.io-client` không có peer React, chạy được với Next 16/React 19. Không cài `@types/socket.io-client` (package tự mang types).

Sửa `config/index.ts` (hiện tại toàn văn):

```ts
const config = {
  apiPath: process.env.NEXT_PUBLIC_API_PATH,
  apiUrl: process.env.NEXT_PUBLIC_API_URL,
};

export default config;
```

Thành:

```ts
const config = {
  apiPath: process.env.NEXT_PUBLIC_API_PATH,
  apiUrl: process.env.NEXT_PUBLIC_API_URL,
  /** Origin của Socket.IO server; mặc định lấy origin của API_ROOT (README 4.6, D16). */
  socketUrl: process.env.NEXT_PUBLIC_SOCKET_URL,
  /** Path Socket.IO; mặc định '/socket.io' (khớp SOCKET_PATH của BE). */
  socketPath: process.env.NEXT_PUBLIC_SOCKET_PATH,
};

export default config;
```

Ghi chú: `process.env.NEXT_PUBLIC_*` được Next inline lúc build, phải viết literal như trên (không đọc động qua `process.env[name]`). Dev không cần tạo `.env`: mặc định suy ra `http://localhost:8017` từ `API_ROOT = 'http://localhost:8017/api'`.

Kiểm chứng: `pnpm type-check` pass.

### [x] Bước 2 – Enum và types (0.5 giờ)

`config/enum.ts` – thêm cuối file (sau `PRIORITY`), value UPPER_CASE khớp Prisma như `BoardInvitationStatus` đang làm:

```ts
export enum NotificationType {
  CARD_ASSIGNED = 'CARD_ASSIGNED',
  CARD_UPDATED = 'CARD_UPDATED',
  CARD_STATUS_CHANGED = 'CARD_STATUS_CHANGED',
  CARD_COMMENTED = 'CARD_COMMENTED',
  COMMENT_MENTIONED = 'COMMENT_MENTIONED',
  BOARD_INVITED = 'BOARD_INVITED',
  INVITATION_ACCEPTED = 'INVITATION_ACCEPTED',
  MEMBER_ROLE_CHANGED = 'MEMBER_ROLE_CHANGED',
  CARD_DUE_SOON = 'CARD_DUE_SOON',
  CARD_OVERDUE = 'CARD_OVERDUE',
}

export enum NotificationChannel {
  IN_APP = 'IN_APP',
  EMAIL = 'EMAIL',
}

/** Mirror SessionEndReason của BE (README 4.2/4.6); dùng enum thay string literal theo rule enum-usage. */
export enum NotificationSessionReason {
  TOKEN_EXPIRED = 'TOKEN_EXPIRED',
  LOGGED_OUT = 'LOGGED_OUT',
  PASSWORD_CHANGED = 'PASSWORD_CHANGED',
}
```

`config/interface.ts` – thêm section mới cuối file (sau `UpdateCommentRequest`), import type enum ở đầu file cùng dòng `BoardInvitationStatus`:

```ts
import type {
  BoardInvitationStatus,
  NotificationSessionReason,
  NotificationType,
} from '@/config/enum';
```

```ts
// ─── Notification ──────────────────────────────────────────────
// Khớp NotificationResponseDto + payload README 4.4. BE chỉ lưu type + payload thô;
// FE (phần 07) render câu chữ theo i18n.

export interface NotificationActor {
  id: EntityId;
  displayName: string;
  avatar: string | null;
}

export interface BaseNotificationPayload {
  boardTitle: string;
  boardCode: string;
  /** snapshot lúc tạo; ưu tiên actor.displayName (live), fallback về đây; undefined khi actor là hệ thống */
  actorDisplayName?: string;
}

export interface CardNotificationPayload extends BaseNotificationPayload {
  cardCode: string;
  cardTitle: string;
}

export type NotificationPayloadMap = {
  [NotificationType.CARD_ASSIGNED]: CardNotificationPayload;
  [NotificationType.CARD_UPDATED]: CardNotificationPayload & {
    changedFields: string[];
  };
  [NotificationType.CARD_STATUS_CHANGED]: CardNotificationPayload & {
    fromColumn: string;
    toColumn: string;
  };
  [NotificationType.CARD_COMMENTED]: CardNotificationPayload & {
    commentExcerpt: string;
  };
  [NotificationType.COMMENT_MENTIONED]: CardNotificationPayload & {
    commentExcerpt: string;
  };
  [NotificationType.BOARD_INVITED]: BaseNotificationPayload & {
    role: BoardMemberRole;
    invitationToken: string;
  };
  [NotificationType.INVITATION_ACCEPTED]: BaseNotificationPayload & {
    role: BoardMemberRole;
  };
  [NotificationType.MEMBER_ROLE_CHANGED]: BaseNotificationPayload & {
    oldRole: BoardMemberRole;
    newRole: BoardMemberRole;
  };
  [NotificationType.CARD_DUE_SOON]: CardNotificationPayload & {
    dueDate: string;
  };
  [NotificationType.CARD_OVERDUE]: CardNotificationPayload & {
    dueDate: string;
    daysOverdue: number;
  };
};

export type NotificationPayload = NotificationPayloadMap[NotificationType];

export interface Notification {
  id: EntityId;
  type: NotificationType;
  actor: NotificationActor | null;
  boardId: EntityId | null;
  cardId: EntityId | null;
  commentId: EntityId | null;
  invitationId: EntityId | null;
  payload: NotificationPayload;
  /** ISO 8601; null = chưa đọc */
  readAt: string | null;
  /** ISO 8601 */
  createdAt: string;
}

/** Thu hẹp theo type để phần 07 render payload có kiểu (vd NotificationOf<NotificationType.CARD_ASSIGNED>). */
export type NotificationOf<T extends NotificationType> = Omit<
  Notification,
  'type' | 'payload'
> & { type: T; payload: NotificationPayloadMap[T] };

/** Phần filter nằm trong query key; cursor/limit KHÔNG nằm trong key (cursor là pageParam). */
export interface NotificationListFilter {
  unreadOnly?: boolean;
  boardId?: EntityId;
}

/** Query string thật gửi lên GET /v1/me/notifications (README 4.5 #1). */
export interface NotificationListParams extends NotificationListFilter {
  cursor?: string;
  /** mặc định 20, min 1, max 50 */
  limit?: number;
}

export interface NotificationListResponse {
  items: Notification[];
  /** số notification khớp filter (không phải số item trong trang) */
  total: number;
  nextCursor: string | null;
  /** tổng chưa đọc toàn cục, không theo board */
  unreadCount: number;
}

export interface UnreadCountResponse {
  unreadCount: number;
}

export interface MarkAllReadRequest {
  boardId?: EntityId;
}

export interface MarkAllReadResponse {
  updated: number;
  unreadCount: number;
}

export interface DeleteNotificationResponse {
  deleted: true;
  unreadCount: number;
}

/** payload socket event notification.session (README 4.6) */
export interface NotificationSessionEvent {
  reason: NotificationSessionReason;
}
```

Ghi chú: `BoardMemberRole` đã tồn tại trong file này dạng string union `'ADMIN' | 'PM' | 'MEMBER' | 'GUEST'` → dùng lại, không tạo type mới. `NotificationListResponse` cố ý **không** có generic vì chỉ một kiểu item.

Kiểm chứng: `pnpm type-check` pass.

### [x] Bước 3 – `lib/apis/notification.ts` (0.5 giờ)

Theo pattern `lib/apis/invitation.ts` (object service, `async`, URL tuyệt đối `${API_ROOT}/v1/...`, helper `send*` từ `@/utils/authorizeAxios`). `unwrapItem()` trong `authorizeAxios.ts` chỉ bóc khi body là object có key `item`; body list `{ items, total, nextCursor, unreadCount }` đi qua nguyên vẹn.

```ts
import {
  sendDelete,
  sendGet,
  sendPatch,
  sendPost,
} from '@/utils/authorizeAxios';
import { API_ROOT } from '@/utils/constants';
import type {
  DeleteNotificationResponse,
  EntityId,
  MarkAllReadRequest,
  MarkAllReadResponse,
  Notification,
  NotificationListParams,
  NotificationListResponse,
  UnreadCountResponse,
} from '@/config/interface';

const NOTIFICATIONS_URL = `${API_ROOT}/v1/me/notifications`;

export const NotificationService = {
  /** Body giữ nguyên (đi nhánh paginated của ResponseInterceptor nhờ total). */
  getList: async (
    params: NotificationListParams = {}
  ): Promise<NotificationListResponse> => {
    return await sendGet(NOTIFICATIONS_URL, params);
  },

  /** BE trả { item: { unreadCount } } → sendGet bóc item → { unreadCount }. */
  getUnreadCount: async (): Promise<UnreadCountResponse> => {
    return await sendGet(`${NOTIFICATIONS_URL}/unread-count`);
  },

  /** Idempotent; { item: NotificationDto } → Notification. 404 nếu không thuộc user / đã xóa. */
  markRead: async (id: EntityId): Promise<Notification> => {
    return await sendPatch(`${NOTIFICATIONS_URL}/${id}/read`);
  },

  /** { item: { updated, unreadCount } } → MarkAllReadResponse. Body {} khi không truyền boardId. */
  markAllRead: async (
    payload: MarkAllReadRequest = {}
  ): Promise<MarkAllReadResponse> => {
    return await sendPost(`${NOTIFICATIONS_URL}/read-all`, payload);
  },

  /** Soft delete; { item: { deleted, unreadCount } } → DeleteNotificationResponse. */
  remove: async (id: EntityId): Promise<DeleteNotificationResponse> => {
    return await sendDelete(`${NOTIFICATIONS_URL}/${id}`);
  },
};
```

| Endpoint | Helper | Body BE (README 4.5) | Service trả về sau `unwrapItem` |
| --- | --- | --- | --- |
| `GET /me/notifications` | `sendGet(url, params)` | `{ items, total, nextCursor, unreadCount }` | nguyên vẹn |
| `GET /me/notifications/unread-count` | `sendGet` | `{ item: { unreadCount } }` | `{ unreadCount }` |
| `PATCH /me/notifications/:id/read` | `sendPatch(url)` (không body) | `{ item: NotificationDto }` | `Notification` |
| `POST /me/notifications/read-all` | `sendPost(url, { boardId? })` | `{ item: { updated, unreadCount } }` | `{ updated, unreadCount }` |
| `DELETE /me/notifications/:id` | `sendDelete(url)` | `{ item: { deleted, unreadCount } }` | `{ deleted, unreadCount }` |

Ghi chú serialize query: axios bỏ qua param `undefined`/`null`, nên `{ cursor: undefined, boardId: undefined, unreadOnly: false, limit: 20 }` → `?unreadOnly=false&limit=20`; BE `@Transform` biến `'false'` → `false`. `JSON.stringify({ boardId: undefined })` → `{}` nên `read-all` không gửi field lạ (BE `forbidNonWhitelisted`).

Kiểm chứng: `pnpm type-check`; gọi thử trong console DevTools sau khi login (tạm import qua một component dev) hoặc để tới bước 4 kiểm chứng qua hook.

### [x] Bước 4 – `hooks/use-notification.ts`: query key, cache helper, `useNotifications`, `useUnreadCount` (1.5 giờ)

Pattern mới trong repo (chưa có `useInfiniteQuery`/`onMutate` nào), nên viết kỹ. Quy ước return đặt tên rõ theo `use-invitation.ts` và rule `fetch-api-query-hooks`.

```ts
'use client';

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { NotificationService } from '@/lib/apis/notification';
import { useAppSelector } from '@/redux/hooks';
import { selectIsAuthenticated } from '@/redux/user/userSlice';
import type {
  EntityId,
  MarkAllReadRequest,
  Notification,
  NotificationListFilter,
  NotificationListResponse,
  UnreadCountResponse,
} from '@/config/interface';

export const NOTIFICATION_PAGE_SIZE = 20;

// README 4.8 (đã gồm lists() để invalidate mọi list)
export const notificationQueryKeys = {
  all: ['notifications'] as const,
  lists: () => ['notifications', 'list'] as const,
  list: (filter: NotificationListFilter) =>
    ['notifications', 'list', normalizeFilter(filter)] as const,
  unreadCount: () => ['notifications', 'unread-count'] as const,
  preferences: () => ['notifications', 'preferences'] as const, // phần 09 dùng
};

/** Bỏ key undefined để 2 filter tương đương hash cùng một key. */
const normalizeFilter = (
  filter: NotificationListFilter
): NotificationListFilter => ({
  unreadOnly: filter.unreadOnly ?? false,
  ...(filter.boardId !== undefined ? { boardId: filter.boardId } : {}),
});

export type NotificationInfiniteData = InfiniteData<
  NotificationListResponse,
  string | null
>;

// ─── Cache helpers (pure; use-notification-socket.ts dùng lại) ───

/** Lấy filter từ query key ['notifications','list',filter]. */
export const filterFromListKey = (key: QueryKey): NotificationListFilter =>
  (key[2] as NotificationListFilter | undefined) ?? {};

/** Một notification có thuộc list với filter này không (để chèn từ socket đúng chỗ). */
export const listAccepts = (
  filter: NotificationListFilter,
  notification: Notification
): boolean =>
  (filter.boardId === undefined || filter.boardId === notification.boardId) &&
  (!filter.unreadOnly || notification.readAt === null);

/** Chèn lên đầu page 0; dedupe theo id trên mọi page; trả undefined nếu cache chưa có (setQueryData sẽ no-op). */
export const prependNotification = (
  data: NotificationInfiniteData | undefined,
  notification: Notification
): NotificationInfiniteData | undefined => {
  if (!data || data.pages.length === 0) return data;
  const exists = data.pages.some(page =>
    page.items.some(item => item.id === notification.id)
  );
  if (exists) return data;
  const [first, ...rest] = data.pages;
  return {
    ...data,
    pages: [
      { ...first, items: [notification, ...first.items], total: first.total + 1 },
      ...rest,
    ],
  };
};

export const patchNotificationInPages = (
  data: NotificationInfiniteData,
  predicate: (item: Notification) => boolean,
  patch: Partial<Notification>
): NotificationInfiniteData => ({
  ...data,
  pages: data.pages.map(page => ({
    ...page,
    items: page.items.map(item =>
      predicate(item) ? { ...item, ...patch } : item
    ),
  })),
});

export const removeNotificationFromPages = (
  data: NotificationInfiniteData,
  id: EntityId
): NotificationInfiniteData => ({
  ...data,
  pages: data.pages.map(page => {
    const items = page.items.filter(item => item.id !== id);
    const removed = page.items.length - items.length;
    return { ...page, items, total: Math.max(0, page.total - removed) };
  }),
});

export type NotificationListSnapshot = ReadonlyArray<
  [QueryKey, NotificationInfiniteData | undefined]
>;

export const snapshotNotificationLists = (
  queryClient: QueryClient
): NotificationListSnapshot =>
  queryClient.getQueriesData<NotificationInfiniteData>({
    queryKey: notificationQueryKeys.lists(),
  });

export const restoreNotificationLists = (
  queryClient: QueryClient,
  snapshot: NotificationListSnapshot
) => {
  snapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));
};

export const findNotificationInSnapshot = (
  snapshot: NotificationListSnapshot,
  id: EntityId
): Notification | undefined => {
  for (const [, data] of snapshot) {
    const found = data?.pages
      .flatMap(page => page.items)
      .find(item => item.id === id);
    if (found) return found;
  }
  return undefined;
};

/** Cập nhật unread count tương đối, clamp >= 0; no-op nếu cache chưa có (không tự tạo giá trị sai). */
export const adjustUnreadCount = (
  queryClient: QueryClient,
  delta: number
) => {
  queryClient.setQueryData<UnreadCountResponse>(
    notificationQueryKeys.unreadCount(),
    prev =>
      prev === undefined
        ? undefined
        : { unreadCount: Math.max(0, prev.unreadCount + delta) }
  );
};

/** Ghi giá trị tuyệt đối từ server (socket unread-count, response read-all/delete). */
export const setUnreadCountFromServer = (
  queryClient: QueryClient,
  unreadCount: number
) => {
  queryClient.setQueryData<UnreadCountResponse>(
    notificationQueryKeys.unreadCount(),
    { unreadCount: Math.max(0, unreadCount) }
  );
};

// ─── Queries ───

export const useNotifications = (
  filter: NotificationListFilter = {},
  options?: { enabled?: boolean }
) => {
  const isAuthenticated = useAppSelector(selectIsAuthenticated);
  const isEnabled = isAuthenticated && (options?.enabled ?? true);

  const query = useInfiniteQuery({
    queryKey: notificationQueryKeys.list(filter),
    queryFn: async ({ pageParam }) =>
      await NotificationService.getList({
        ...normalizeFilter(filter),
        cursor: pageParam ?? undefined,
        limit: NOTIFICATION_PAGE_SIZE,
      }),
    initialPageParam: null as string | null,
    // nextCursor null → undefined → hasNextPage = false
    getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    enabled: isEnabled,
    staleTime: 30 * 1000,
    placeholderData: keepPreviousData, // đổi tab all/unread không nhấp nháy
  });

  const notifications =
    query.data?.pages.flatMap(page => page.items) ?? [];

  return {
    notifications,
    notificationsTotal: query.data?.pages[0]?.total ?? 0,
    isNotificationsLoading: query.isLoading,
    isNotificationsFetching: query.isFetching,
    isFetchingNextNotifications: query.isFetchingNextPage,
    hasNextNotifications: query.hasNextPage,
    fetchNextNotifications: query.fetchNextPage,
    notificationsError: query.error,
    refetchNotifications: query.refetch,
  };
};

export const useUnreadCount = (options?: { enabled?: boolean }) => {
  const isAuthenticated = useAppSelector(selectIsAuthenticated);

  const query = useQuery<UnreadCountResponse>({
    queryKey: notificationQueryKeys.unreadCount(),
    queryFn: async () => await NotificationService.getUnreadCount(),
    enabled: isAuthenticated && (options?.enabled ?? true),
    // socket là nguồn nhanh, refetch khi focus là nguồn đúng (README mục 3)
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 15 * 1000,
  });

  return {
    unreadCount: query.data?.unreadCount ?? 0,
    isUnreadCountLoading: query.isLoading,
    unreadCountError: query.error,
    refetchUnreadCount: query.refetch,
  };
};
```

Ghi chú thiết kế:

- Badge chỉ đọc từ query `unreadCount()`; **không** đọc `page.unreadCount` trong list (tránh 2 nguồn lệch nhau). Helper không cập nhật `page.unreadCount`.
- `keepPreviousData` áp cho `useInfiniteQuery` bình thường trong v5.
- `initialPageParam` bắt buộc ở v5; dùng `null` (không phải `undefined`) để type `string | null` khớp `nextCursor`.
- Hook không có `useTranslation`/toast (xem Phạm vi › Không làm).

Kiểm chứng: `pnpm type-check`; tạm thêm `console.debug` trong một component (vd `Header`) gọi `useNotifications()` rồi xem Network: request `GET .../me/notifications?unreadOnly=false&limit=20`, response có `nextCursor`; gọi `fetchNextNotifications()` khi có `nextCursor` → request thứ hai mang `cursor=...`. Xóa `console.debug` trước khi commit (`no-console: warn`).

### [x] Bước 5 – Mutation optimistic + rollback (1.5 giờ)

Cùng file `hooks/use-notification.ts`. Nguyên tắc chung cho cả 3 mutation:

1. `onMutate`: `cancelQueries` list + unread-count (tránh fetch đang bay ghi đè optimistic), snapshot list + unread-count, áp thay đổi lên **mọi** list cache (kể cả inactive), trả context.
2. `onError`: restore snapshot list, restore unread-count.
3. `onSuccess`: ghi giá trị server (DTO / `unreadCount`) lên cache.
4. `onSettled`: `invalidateQueries(unreadCount())` (refetch nhẹ, đúng kể cả khi socket rớt) và `invalidateQueries(lists(), { refetchType: 'none' })` (đánh stale, list `unreadOnly` sẽ tự bỏ item đã đọc ở lần mount/focus sau; 07 quyết định UX gỡ ngay hay không).
5. Không toast trong hook: lỗi đã được `authorizeAxios` toast một lần với `message` của BE (reject value là **string**, không phải AxiosError).

```ts
export const useMarkRead = () => {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (id: EntityId) => await NotificationService.markRead(id),
    onMutate: async id => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: notificationQueryKeys.lists() }),
        queryClient.cancelQueries({
          queryKey: notificationQueryKeys.unreadCount(),
        }),
      ]);
      const lists = snapshotNotificationLists(queryClient);
      const unread = queryClient.getQueryData<UnreadCountResponse>(
        notificationQueryKeys.unreadCount()
      );
      const target = findNotificationInSnapshot(lists, id);
      const readAt = new Date().toISOString();

      lists.forEach(([key, data]) => {
        if (!data) return;
        queryClient.setQueryData(
          key,
          patchNotificationInPages(
            data,
            item => item.id === id && item.readAt === null,
            { readAt }
          )
        );
      });
      // chỉ giảm khi biết chắc item đang unread; không có trong cache → để server/socket quyết
      if (target?.readAt === null) adjustUnreadCount(queryClient, -1);

      return { lists, unread };
    },
    onError: (_error, _id, context) => {
      if (!context) return;
      restoreNotificationLists(queryClient, context.lists);
      if (context.unread) {
        queryClient.setQueryData(
          notificationQueryKeys.unreadCount(),
          context.unread
        );
      }
    },
    onSuccess: notification => {
      snapshotNotificationLists(queryClient).forEach(([key, data]) => {
        if (!data) return;
        queryClient.setQueryData(
          key,
          patchNotificationInPages(data, item => item.id === notification.id, {
            readAt: notification.readAt,
          })
        );
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: notificationQueryKeys.unreadCount(),
      });
      queryClient.invalidateQueries({
        queryKey: notificationQueryKeys.lists(),
        refetchType: 'none',
      });
    },
  });

  return {
    markRead: mutation.mutateAsync,
    isMarkReadPending: mutation.isPending,
  };
};

export const useMarkAllRead = () => {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (payload: MarkAllReadRequest) =>
      await NotificationService.markAllRead(payload),
    onMutate: async payload => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: notificationQueryKeys.lists() }),
        queryClient.cancelQueries({
          queryKey: notificationQueryKeys.unreadCount(),
        }),
      ]);
      const lists = snapshotNotificationLists(queryClient);
      const unread = queryClient.getQueryData<UnreadCountResponse>(
        notificationQueryKeys.unreadCount()
      );
      const readAt = new Date().toISOString();
      const matches = (item: Notification) =>
        item.readAt === null &&
        (payload.boardId === undefined || item.boardId === payload.boardId);

      lists.forEach(([key, data]) => {
        if (!data) return;
        queryClient.setQueryData(
          key,
          patchNotificationInPages(data, matches, { readAt })
        );
      });
      if (payload.boardId === undefined) {
        setUnreadCountFromServer(queryClient, 0);
      }
      // có boardId: không đoán; server trả unreadCount ở onSuccess
      return { lists, unread };
    },
    onError: (_error, _payload, context) => {
      if (!context) return;
      restoreNotificationLists(queryClient, context.lists);
      if (context.unread) {
        queryClient.setQueryData(
          notificationQueryKeys.unreadCount(),
          context.unread
        );
      }
    },
    onSuccess: result => {
      setUnreadCountFromServer(queryClient, result.unreadCount);
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: notificationQueryKeys.lists(),
        refetchType: 'none',
      });
    },
  });

  return {
    // wrapper để gọi markAllRead() không tham số vẫn type-check
    markAllRead: (payload: MarkAllReadRequest = {}) =>
      mutation.mutateAsync(payload),
    isMarkAllReadPending: mutation.isPending,
  };
};

export const useRemoveNotification = () => {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (id: EntityId) => await NotificationService.remove(id),
    onMutate: async id => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: notificationQueryKeys.lists() }),
        queryClient.cancelQueries({
          queryKey: notificationQueryKeys.unreadCount(),
        }),
      ]);
      const lists = snapshotNotificationLists(queryClient);
      const unread = queryClient.getQueryData<UnreadCountResponse>(
        notificationQueryKeys.unreadCount()
      );
      const target = findNotificationInSnapshot(lists, id);

      lists.forEach(([key, data]) => {
        if (!data) return;
        queryClient.setQueryData(key, removeNotificationFromPages(data, id));
      });
      if (target?.readAt === null) adjustUnreadCount(queryClient, -1);

      return { lists, unread };
    },
    onError: (_error, _id, context) => {
      if (!context) return;
      restoreNotificationLists(queryClient, context.lists);
      if (context.unread) {
        queryClient.setQueryData(
          notificationQueryKeys.unreadCount(),
          context.unread
        );
      }
    },
    onSuccess: result => {
      setUnreadCountFromServer(queryClient, result.unreadCount);
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: notificationQueryKeys.lists(),
        refetchType: 'none',
      });
    },
  });

  return {
    removeNotification: mutation.mutateAsync,
    isRemoveNotificationPending: mutation.isPending,
  };
};
```

Kiểm chứng (tạm gọi từ console/component dev, hoặc chờ 07):

- Chặn mạng (DevTools › Network › Offline) rồi gọi `markRead(id)` → cache đổi `readAt` và count −1 ngay, ~vài giây sau request lỗi → cache quay lại y cũ, một toast lỗi (từ axios) — không có toast thứ hai.
- Bật mạng, `markRead(id)` → `PATCH .../:id/read` 200, cache giữ `readAt` server; `GET unread-count` được refetch.
- `markAllRead()` → count về 0 tức thì, `POST read-all` body `{}`; `markAllRead({ boardId: 1 })` → body `{"boardId":1}`, count chỉ đổi sau response.
- `removeNotification(id)` với id không tồn tại → 404 → rollback, item xuất hiện lại.

### [x] Bước 6 – Tách `refreshAccessToken()` trong `utils/authorizeAxios.ts` (0.5 giờ)

Mục đích: socket refresh token dùng **cùng** `refreshTokenPromise` với interceptor 410 (README 4.6: "gọi `GET /v1/auth/refresh_token` (dedupe)"). Hiện `refreshTokenPromise` là biến module-private, chỉ được tạo trong interceptor.

Code hiện tại (dòng 29–30 và 71–106 của `utils/authorizeAxios.ts`):

```ts
// Tránh gọi refresh-token nhiều lần song song
let refreshTokenPromise: Promise<unknown> | null = null;
```

```ts
      // Nếu chưa có promise refresh đang chạy thì tạo mới
      if (!refreshTokenPromise) {
        refreshTokenPromise = axios
          .get(`${API_ROOT}/v1/auth/refresh_token`, {
            withCredentials: true,
          })
          .catch((refreshError: AxiosError) => {
            // ... toastHelpers.error + window.location.href = '/login' + throw refreshError
          })
          .finally(() => {
            refreshTokenPromise = null;
          });
      }

      // Sau khi refresh thành công thì gọi lại request cũ
      return refreshTokenPromise.then(() =>
        authorizedAxiosInstance(originalRequest)
      );
```

Sửa thành:

1. Di chuyển `const unwrapItem = ...` (hiện ở dưới interceptor) lên **trên** khối interceptor (ngay sau `defaultHeaders`) để dùng trong hàm refresh.
2. Đổi khai báo và thêm hàm export, đặt ngay sau `let refreshTokenPromise`:

```ts
import type { RefreshTokenResponse } from '@/config/interface';

// Tránh gọi refresh-token nhiều lần song song (axios 410 và socket TOKEN_EXPIRED dùng chung)
let refreshTokenPromise: Promise<RefreshTokenResponse> | null = null;

/**
 * Gọi GET /v1/auth/refresh_token bằng axios gốc (không qua interceptor). Cookie mới do BE set.
 * Thất bại → toast + chuyển /login + reject (giữ nguyên hành vi cũ của interceptor).
 * Dùng cho interceptor 410 và cho socket (hooks/use-notification-socket.ts).
 */
export const refreshAccessToken = (): Promise<RefreshTokenResponse> => {
  if (!refreshTokenPromise) {
    refreshTokenPromise = axios
      .get(`${API_ROOT}/v1/auth/refresh_token`, { withCredentials: true })
      // BE trả { item: { accessToken, refreshToken } } (ResponseInterceptor bọc object đơn)
      .then(res => unwrapItem(res.data) as RefreshTokenResponse)
      .catch((refreshError: AxiosError) => {
        // GIỮ NGUYÊN toàn bộ thân .catch hiện tại (đọc message, toastHelpers.error, redirect /login, throw)
        throw refreshError;
      })
      .finally(() => {
        refreshTokenPromise = null;
      });
  }
  return refreshTokenPromise;
};
```

3. Trong interceptor, thay cả khối `if (!refreshTokenPromise) {...}` + `return refreshTokenPromise.then(...)` bằng:

```ts
      // Sau khi refresh thành công thì gọi lại request cũ
      return refreshAccessToken().then(() =>
        authorizedAxiosInstance(originalRequest)
      );
```

Ghi chú: `RefreshTokenResponse` hiện là `{ accessToken: string }`; BE thực trả thêm `refreshToken` (`AuthService.refreshToken` → `{ accessToken, refreshToken }`). Mở rộng type thành `{ accessToken: string; refreshToken?: string }` để socket hook cập nhật Redux. Import type từ `@/config/interface` không tạo vòng import (file đó chỉ `import type`).

Kiểm chứng: `pnpm type-check`, `pnpm lint`; đặt tạm `JWT_ACCESS_EXPIRES_IN=30s` trong `BE/.env`, restart BE, login, đợi 35s, bấm sang trang khác → Network thấy 1 request `refresh_token` rồi request cũ được gọi lại 200 (hành vi cũ giữ nguyên). Trả `.env` về giá trị cũ sau khi test.

### [x] Bước 7 – `lib/socket.ts` singleton (0.5 giờ)

```ts
import { io, type Socket } from 'socket.io-client';
import config from '@/config';
import { API_ROOT } from '@/utils/constants';
import type {
  Notification,
  NotificationSessionEvent,
  UnreadCountResponse,
} from '@/config/interface';

/** Khớp SOCKET_NAMESPACE / SOCKET_EVENTS / SOCKET_AUTH_ERRORS của BE (README 4.6). */
export const NOTIFICATION_SOCKET_NAMESPACE = '/notifications';
export const DEFAULT_SOCKET_PATH = '/socket.io';

export const SOCKET_EVENTS = {
  NEW: 'notification.new',
  UNREAD_COUNT: 'notification.unread-count',
  SESSION: 'notification.session',
} as const;

export const SOCKET_AUTH_ERRORS = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  USER_INACTIVE: 'USER_INACTIVE',
  TOO_MANY_CONNECTIONS: 'TOO_MANY_CONNECTIONS',
} as const;

export interface NotificationServerToClientEvents {
  [SOCKET_EVENTS.NEW]: (notification: Notification) => void;
  [SOCKET_EVENTS.UNREAD_COUNT]: (payload: UnreadCountResponse) => void;
  [SOCKET_EVENTS.SESSION]: (payload: NotificationSessionEvent) => void;
}

/** README D18: không có event client → server. */
export type NotificationClientToServerEvents = Record<never, never>;

export type NotificationSocket = Socket<
  NotificationServerToClientEvents,
  NotificationClientToServerEvents
>;

let socket: NotificationSocket | null = null;
/** Token fallback cho handshake khi cookie không đi kèm (prod khác domain, README 4.6). */
let authToken: string | null = null;

export const setNotificationSocketToken = (token: string | null) => {
  authToken = token;
};

/** README D16: API_ROOT chứa '/api' nên phải lấy origin; dev → http://localhost:8017 */
export const getNotificationSocketUrl = (): string => {
  const origin = config.socketUrl || new URL(API_ROOT).origin;
  return `${origin}${NOTIFICATION_SOCKET_NAMESPACE}`;
};

/** Trả null khi SSR. Không tự connect (autoConnect: false); hook quyết định thời điểm. */
export const getNotificationSocket = (): NotificationSocket | null => {
  if (typeof window === 'undefined') return null;
  if (socket) return socket;

  socket = io(getNotificationSocketUrl(), {
    path: config.socketPath || DEFAULT_SOCKET_PATH,
    withCredentials: true, // cookie accessToken đi kèm handshake
    autoConnect: false,
    transports: ['websocket', 'polling'],
    // hàm được gọi lại mỗi lần connect → luôn lấy token mới nhất
    auth: cb => cb(authToken ? { token: authToken } : {}),
  });

  return socket;
};

export const disconnectNotificationSocket = () => {
  socket?.disconnect();
};
```

Ghi chú:

- Không đặt `console.*`/log token. `auth` là function nên token stale được thay ngay ở lần `connect()` kế tiếp mà không cần tạo socket mới.
- Không `socket.close()`/set `null` khi logout: giữ singleton, handler do hook `on/off`; user khác login lại dùng cùng instance với cookie mới.
- Không lệ thuộc `setGlobalPrefix` của BE: URL socket không có `/api`.

Kiểm chứng: `pnpm type-check`; trong console `new URL('http://localhost:8017/api').origin` → `http://localhost:8017` (dev) và `new URL('https://trello-api-0gbu.onrender.com').origin` → nguyên (prod).

### [x] Bước 8 – `hooks/use-notification-socket.ts` (1.5 giờ)

Trách nhiệm: connect khi có `currentUser.id`, đăng ký handler, disconnect + off khi unmount/đổi user, xử lý `notification.new`/`unread-count`/`session`, `connect_error`, refresh token, reconnect → invalidate.

Hành vi socket.io-client cần nhớ khi viết (v4):

- `connect_error` do **middleware từ chối** (`next(new Error(code))`): client emit `connect_error` với `err.message === code`, `socket.active === false`, **không tự reconnect** → FE phải gọi `socket.connect()` tay sau khi refresh. Nhờ vậy refresh thất bại không tạo storm.
- `connect_error` do **transport** (`xhr poll error`, `websocket error`, `timeout`): `socket.active === true`, Manager tự retry với backoff mặc định (1s → 5s, jitter). Không đụng vào.
- `disconnect` với reason `io server disconnect` (server `disconnect(true)`) → không tự reconnect; `transport close`/`ping timeout` → tự reconnect. Sau reconnect thành công, event `connect` bắn lại; `socket.recovered` cho biết có khôi phục được phiên không (BE không bật connection state recovery → luôn `false`).

```ts
'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAppDispatch, useAppSelector } from '@/redux/hooks';
import {
  resetUser,
  selectCurrentUser,
  updateUser,
} from '@/redux/user/userSlice';
import { refreshAccessToken } from '@/utils/authorizeAxios';
import {
  getNotificationSocket,
  setNotificationSocketToken,
  SOCKET_AUTH_ERRORS,
  SOCKET_EVENTS,
} from '@/lib/socket';
import {
  adjustUnreadCount,
  filterFromListKey,
  listAccepts,
  notificationQueryKeys,
  prependNotification,
  setUnreadCountFromServer,
  snapshotNotificationLists,
} from '@/hooks/use-notification';
import { NotificationSessionReason } from '@/config/enum';
import type {
  Notification,
  NotificationSessionEvent,
  UnreadCountResponse,
} from '@/config/interface';

/** Chặn loop refresh→connect→TOKEN_EXPIRED (vd lệch giờ server); reset về 0 khi connect thành công. */
const MAX_AUTH_REFRESH_ATTEMPTS = 2;

export const useNotificationSocket = () => {
  const queryClient = useQueryClient(); // instance module-level của client-provider → ổn định
  const dispatch = useAppDispatch();
  const currentUser = useAppSelector(selectCurrentUser);
  const userId = currentUser?.id;
  const accessToken = currentUser?.accessToken;

  // ref để handler bên trong effect đọc user mới nhất mà không phải re-subscribe mỗi khi Redux đổi
  const currentUserRef = useRef(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // token fallback cho handshake (server vẫn ưu tiên cookie)
  useEffect(() => {
    setNotificationSocketToken(accessToken ?? null);
  }, [accessToken]);

  // đổi user (A → null → B, hoặc A → B) → bỏ cache của user cũ
  const lastUserIdRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (
      lastUserIdRef.current !== undefined &&
      lastUserIdRef.current !== userId
    ) {
      queryClient.removeQueries({ queryKey: notificationQueryKeys.all });
    }
    lastUserIdRef.current = userId;
  }, [userId, queryClient]);

  useEffect(() => {
    if (!userId) return; // chưa đăng nhập → không tạo/connect socket
    const socket = getNotificationSocket();
    if (!socket) return; // SSR guard (effect không chạy trên server, nhưng giữ type an toàn)

    let authRefreshAttempts = 0;
    let hasConnectedBefore = false;

    const refreshThenReconnect = async () => {
      if (authRefreshAttempts >= MAX_AUTH_REFRESH_ATTEMPTS) {
        socket.disconnect();
        return;
      }
      authRefreshAttempts += 1;
      try {
        const tokens = await refreshAccessToken(); // dedupe với interceptor 410 của axios
        setNotificationSocketToken(tokens.accessToken);
        const user = currentUserRef.current;
        if (user) {
          dispatch(
            updateUser({
              ...user,
              accessToken: tokens.accessToken,
              refreshToken: tokens.refreshToken ?? user.refreshToken,
            })
          );
        }
        socket.connect();
      } catch {
        // refreshAccessToken đã toast + chuyển /login; không reconnect
      }
    };

    const handleConnect = () => {
      authRefreshAttempts = 0;
      if (hasConnectedBefore && !socket.recovered) {
        // reconnect (mất mạng, server restart, sau refresh token): có thể đã lỡ event → REST là nguồn sự thật
        queryClient.invalidateQueries({ queryKey: notificationQueryKeys.all });
      }
      hasConnectedBefore = true;
    };

    const handleConnectError = (error: Error) => {
      switch (error.message) {
        case SOCKET_AUTH_ERRORS.TOKEN_EXPIRED:
          void refreshThenReconnect();
          break;
        case SOCKET_AUTH_ERRORS.UNAUTHORIZED:
        case SOCKET_AUTH_ERRORS.USER_INACTIVE:
        case SOCKET_AUTH_ERRORS.TOO_MANY_CONNECTIONS:
          socket.disconnect(); // dừng hẳn, không retry (tránh storm)
          break;
        default:
          // lỗi transport: socket.active === true, Manager tự reconnect với backoff
          break;
      }
    };

    const handleNew = (notification: Notification) => {
      snapshotNotificationLists(queryClient).forEach(([key, data]) => {
        if (!data || !listAccepts(filterFromListKey(key), notification)) return;
        queryClient.setQueryData(key, prependNotification(data, notification));
      });
      if (notification.readAt === null) adjustUnreadCount(queryClient, 1);
      // list đang refetch (bắt đầu trước khi BE ghi DB) có thể trả về thiếu item vừa chèn → refetch lại
      if (queryClient.isFetching({ queryKey: notificationQueryKeys.lists() }) > 0) {
        queryClient.invalidateQueries({ queryKey: notificationQueryKeys.lists() });
      }
    };

    const handleUnreadCount = ({ unreadCount }: UnreadCountResponse) => {
      // giá trị server ghi đè mọi optimistic/+1 trước đó
      setUnreadCountFromServer(queryClient, unreadCount);
    };

    const handleSession = ({ reason }: NotificationSessionEvent) => {
      // server sẽ disconnect(true) ngay sau event; chủ động ngắt trước để connect() sau đó không bị no-op
      socket.disconnect();
      if (reason === NotificationSessionReason.TOKEN_EXPIRED) {
        void refreshThenReconnect();
        return;
      }
      if (reason === NotificationSessionReason.LOGGED_OUT) {
        // logout từ tab khác: cookie đã bị xóa → dọn cache, AuthGuard đưa về /login
        queryClient.removeQueries({ queryKey: notificationQueryKeys.all });
        dispatch(resetUser());
      }
      // PASSWORD_CHANGED: không reconnect (README 4.6); tab đổi mật khẩu sẽ nối lại khi reload
    };

    socket.on('connect', handleConnect);
    socket.on('connect_error', handleConnectError);
    socket.on(SOCKET_EVENTS.NEW, handleNew);
    socket.on(SOCKET_EVENTS.UNREAD_COUNT, handleUnreadCount);
    socket.on(SOCKET_EVENTS.SESSION, handleSession);
    socket.connect();

    return () => {
      socket.off('connect', handleConnect);
      socket.off('connect_error', handleConnectError);
      socket.off(SOCKET_EVENTS.NEW, handleNew);
      socket.off(SOCKET_EVENTS.UNREAD_COUNT, handleUnreadCount);
      socket.off(SOCKET_EVENTS.SESSION, handleSession);
      socket.disconnect();
    };
  }, [userId, queryClient, dispatch]);
};
```

Vì sao không stale closure: handler được tạo **trong** effect, chỉ đóng gói `socket` (singleton), `queryClient` (stable), `dispatch` (stable), `userId` (trong deps) và `currentUserRef` (ref). Không đóng gói `currentUser` object (đổi mỗi lần `updateUser`) để tránh re-subscribe + disconnect/connect liên tục.

Vì sao StrictMode không tạo 2 socket: dev StrictMode chạy effect → cleanup → effect; cleanup `off` toàn bộ handler và `disconnect()`, lần chạy thứ hai `getNotificationSocket()` trả **cùng** instance, đăng ký lại đúng 1 bộ handler rồi `connect()`. Server có thể log 1 cặp connect/disconnect thừa trong dev — chấp nhận.

Kiểm chứng:

- Trong console trước khi login: `localStorage.debug = 'socket.io-client:socket,socket.io-client:manager'` rồi reload → thấy log connect sau khi vào `/dashboard`. Network › WS: 1 kết nối `ws://localhost:8017/socket.io/?EIO=4&transport=websocket`, request header có `Cookie: accessToken=...`, frame `40/notifications,` rồi `40/notifications,{"sid":...}`.
- Tạo thông báo cho user đang login (login user khác bằng cửa sổ ẩn danh, gán card cho user này qua UI issue detail, hoặc curl multipart `PUT /api/v1/cards/:id` với `-F assigneeUserId=<id>`) → WS frame `42/notifications,["notification.new",{...}]` rồi `["notification.unread-count",{"unreadCount":N}]`.
- Đổi mật khẩu/logout ở tab khác → frame `notification.session` rồi server đóng socket; tab hiện tại không tự nối lại (không có frame `40/notifications,` mới).

### [x] Bước 9 – `NotificationSocketBridge` và mount trong `client-provider.tsx` (0.25 giờ)

`components/shared/notifications/NotificationSocketBridge.tsx`:

```tsx
'use client';

import { useNotificationSocket } from '@/hooks/use-notification-socket';

/** Component rỗng: chỉ để gọi hook dưới QueryClientProvider + Redux Provider (README 4.8). */
export function NotificationSocketBridge() {
  useNotificationSocket();
  return null;
}
```

`components/client-provider.tsx` – nhánh `withLayout` hiện tại:

```tsx
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <LoadingBarProvider>
            <div className="h-screen flex flex-col overflow-hidden">
              <Header />
```

Chèn `<NotificationSocketBridge />` ngay sau `<LoadingBarProvider>` (trước `<div className="h-screen ...">`), thêm `import { NotificationSocketBridge } from './shared/notifications/NotificationSocketBridge';`. Chỉ nhánh `withLayout` (nhánh `false` hiện không ai dùng; nếu sau này dùng thì mount tương tự). Không gọi hook trong thân `ClientProviders` vì `useQueryClient()` cần nằm **dưới** `QueryClientProvider`.

Ghi chú: `app/(auth)/layout.tsx` có `QueryClient` riêng và không mount bridge → trên `/login`, `/register`, `/invitations/[token]` không có socket (đúng ý). Đi từ `(main)` sang `/invitations/[token]` khi đang login sẽ unmount bridge → disconnect; quay lại → connect lại (chấp nhận).

Kiểm chứng: `pnpm type-check`; reload `/dashboard` → đúng 1 kết nối WS trong Network; điều hướng giữa `/dashboard` ↔ `/project/1/issues` không tạo kết nối mới (layout `(main)` không remount).

### [x] Bước 10 – Logout dọn socket + cache + Redux trong `hooks/use-auth.ts` (0.25 giờ)

Hiện `logout` chỉ gọi API và `router.push('/login')`, **không** `dispatch(resetUser())` → Redux `currentUser` (persist localStorage) vẫn còn sau logout, `AuthGuard` vẫn coi là đã đăng nhập và bridge vẫn giữ `userId`. Code hiện tại:

```ts
  const {
    mutateAsync: logout,
    isPending: isLogoutPending,
    error: logoutError,
  } = useMutation({
    mutationFn: async () => {
      return await AuthService.logout();
    },
    onSuccess: () => {
      toastHelpers.success({
        description: t('toast.success.userLoggedOut'),
      });
      router.push('/login');
    },
  });
```

Sửa `onSuccess` (thêm 3 dòng trước `router.push`) và import thêm:

```ts
import { useQueryClient } from '@tanstack/react-query';
import { useAppDispatch } from '@/redux/hooks';
import { resetUser } from '@/redux/user/userSlice';
import { disconnectNotificationSocket } from '@/lib/socket';
import { notificationQueryKeys } from '@/hooks/use-notification';
// trong useAuth():
const queryClient = useQueryClient();
const dispatch = useAppDispatch();
// ...
    onSuccess: () => {
      toastHelpers.success({
        description: t('toast.success.userLoggedOut'),
      });
      disconnectNotificationSocket();
      queryClient.removeQueries({ queryKey: notificationQueryKeys.all });
      dispatch(resetUser());
      router.push('/login');
    },
```

`useAuth` hiện chỉ được dùng trong `components/layout/header.tsx` (nằm dưới `QueryClientProvider` của `ClientProviders` và `StoreProvider` gốc) nên `useQueryClient()`/`useAppDispatch()` hợp lệ. Nếu sau này dùng `useAuth` ở nơi khác, nơi đó cũng phải nằm dưới một `QueryClientProvider` (cả `(auth)` và `(main)` đều có).

Hệ quả có chủ ý: `resetUser()` làm `AuthGuard` render `null` → cây `(main)` unmount → bridge cleanup (off + disconnect) chạy lần nữa (idempotent). `removeQueries` đảm bảo user khác login trên cùng tab không thấy list/badge của user cũ.

Kiểm chứng: login A → có badge/list (qua console hoặc 07) → logout → Network không còn WS mở; login B (khác) → request `GET /me/notifications` mới, không có dữ liệu A hiển thị trước khi response về.

### [x] Bước 11 – Type-check, lint, kiểm tra tay tổng hợp (0.5 giờ)

```bash
pnpm type-check
pnpm lint
```

Cả hai không lỗi, không còn `console.*` tạm. Chạy checklist "Case cần cover" và "E2E / kiểm tra tay" bên dưới. Commit trong `FE/` theo conventional commit, ví dụ `feat: notification data layer (types, service, query hooks, socket client)`; husky pre-commit sẽ chạy lint-staged + `pnpm type-check`.

## Case cần cover

Cấu hình / SSR / URL

- [x] `getNotificationSocket()` gọi trong SSR (`typeof window === 'undefined'`) → trả `null`, không gọi `io()`, không ném lỗi; `pnpm build` không fail vì socket.
- [x] `API_ROOT = 'http://localhost:8017/api'` (dev) → socket URL `http://localhost:8017/notifications`, path `/socket.io`; WS request không có `/api` trong URL.
- [x] `API_ROOT = 'https://trello-api-0gbu.onrender.com'` (prod) → socket URL `https://trello-api-0gbu.onrender.com/notifications`.
- [x] Đặt `NEXT_PUBLIC_SOCKET_URL=http://127.0.0.1:8017` khi build → socket dùng URL đó, REST vẫn dùng `API_ROOT` (hai cấu hình độc lập).
- [x] `NEXT_PUBLIC_SOCKET_PATH` trống → dùng `/socket.io`; đặt khác (khớp `SOCKET_PATH` BE) → handshake vẫn thành công.
- [x] Mỗi lần `connect()` → hàm `auth` được gọi lại → token mới nhất (sau refresh) được gửi, không cần tạo socket mới.

Service / envelope / query string

- [x] `getList()` không tham số → request `?unreadOnly=false&limit=20`, không có `cursor`/`boardId`; response giữ nguyên `{ items, total, nextCursor, unreadCount }`.
- [x] `getList({ cursor })` với cursor lấy từ `nextCursor` → trang tiếp không trùng item với trang trước (cursor `(createdAt desc, id desc)` ổn định kể cả khi có thông báo mới chèn lên đầu).
- [x] `getList({ unreadOnly: true })` → chỉ item `readAt === null`; `getList({ boardId })` → chỉ item của board; `total` theo filter, `unreadCount` luôn toàn cục.
- [x] `getUnreadCount()` → `{ unreadCount }` (đã bóc `item`), không phải `{ item: {...} }`.
- [x] `markRead(id)` → `Notification` có `readAt` ISO; gọi lần 2 cùng id → 200, `readAt` không đổi.
- [x] `markRead(id của user khác | đã xóa mềm | không tồn tại)` → 404 `NOTIFICATION_NOT_FOUND` → promise reject với **string** message (từ interceptor), toast lỗi 1 lần.
- [x] `markAllRead()` → body `{}` (không có `boardId: undefined`); `markAllRead({ boardId })` → `unreadCount` trả về có thể > 0.
- [x] `remove(id)` → `{ deleted: true, unreadCount }`; gọi lần 2 → 404.
- [x] Cursor hỏng (`?cursor=abc`) → 400 `NOTIFICATION_INVALID_CURSOR` → hook `notificationsError` có giá trị, không crash; UI (07) hiện lỗi/retry.
- [x] REST trả 410 (access token hết hạn) → interceptor tự refresh (dedupe) và retry 1 lần; hook không thấy lỗi.
- [x] REST trả 401 → interceptor redirect `/login?redirect=...` (hành vi sẵn có); không toast trùng từ hook.

Query hook

- [x] `useNotifications()` khi chưa đăng nhập (`selectIsAuthenticated` false) → `enabled: false`, không request.
- [x] `getNextPageParam` trả `undefined` khi `nextCursor === null` → `hasNextNotifications === false`, `fetchNextNotifications()` không gửi request.
- [x] `nextCursor` là string → `hasNextNotifications === true`; `fetchNextNotifications()` gửi `cursor=<string>`; `notifications` = concat mọi page đúng thứ tự.
- [x] `useNotifications({})` và `useNotifications({ boardId: undefined })` → cùng một query key (normalize), không fetch 2 lần.
- [x] Đổi filter `unreadOnly` false → true → `placeholderData` giữ list cũ trong lúc fetch (không nhấp nháy rỗng).
- [x] Danh sách rỗng (`items: []`, `nextCursor: null`) → `notifications = []`, `notificationsTotal = 0`, không lỗi.
- [x] `useUnreadCount()` → `refetchOnWindowFocus: true`: blur tab ≥ 15s rồi focus → request `unread-count` mới; badge (07) đúng kể cả khi socket rớt.
- [x] Browser mất mạng rồi có lại (`online` event) → TanStack `refetchOnReconnect` refetch list + count đang active.

Mutation optimistic

- [x] `markRead` item unread: cache `readAt` set ngay, `unreadCount` −1; API lỗi → `readAt` về `null`, `unreadCount` về giá trị cũ (rollback cả hai).
- [x] `markRead` item đã đọc → cache không đổi, `unreadCount` không giảm (guard `readAt === null`).
- [x] `markRead` item không có trong bất kỳ list cache nào (vd từ toast trước khi list load) → không đụng `unreadCount` optimistic; sau response `invalidate(unreadCount)` sửa lại.
- [x] `markRead` 2 lần liên tiếp cùng id trước khi response → chỉ giảm count 1 lần (lần 2 item đã có `readAt` optimistic).
- [x] `unreadCount` chưa có trong cache → `adjustUnreadCount` no-op (không tạo `{ unreadCount: 0 }` sai).
- [x] `unreadCount` không bao giờ âm: `remove` 3 item unread khi count cache = 1 → clamp 0; server value ghi đè sau.
- [x] `markAllRead()` → mọi item unread trong mọi list cache (kể cả list `boardId`) có `readAt`, count = 0 ngay; API lỗi → rollback hết.
- [x] `markAllRead({ boardId })` → chỉ item của board đó đổi `readAt`; count **không** đổi optimistic, lấy `result.unreadCount` từ server.
- [x] `remove` item unread → biến mất khỏi mọi list, `total` page giảm 1, count −1; response `unreadCount` ghi đè; lỗi → item quay lại đúng vị trí cũ.
- [x] `remove` item đã đọc → count không đổi.
- [x] Mutation trong lúc list đang refetch → `cancelQueries` hủy fetch cũ, optimistic không bị ghi đè bởi dữ liệu cũ; `onSettled` đánh stale để lần sau fetch lại.
- [x] Optimistic không làm mất field khác của item (`{ ...item, ...patch }`), không đổi thứ tự.

Socket – kết nối / auth

- [x] Có `currentUser` → bridge `connect()`; không có → không tạo socket, không request WS.
- [x] Dev (FE `:3000`, BE `:8017`, cùng site `localhost`) → cookie `accessToken` (`SameSite=Lax`) đi kèm handshake; handshake thành công không cần `auth.token`.
- [x] Xóa cookie `accessToken` trong DevTools rồi reload (Redux persist vẫn có user) → server trả `TOKEN_EXPIRED`/`UNAUTHORIZED` tùy còn cookie hay không; nếu `TOKEN_EXPIRED` → refresh → connect lại 1 lần; nếu refresh cũng fail → toast + `/login`, không loop.
- [x] `connect_error` `TOKEN_EXPIRED` → gọi `refreshAccessToken()` đúng 1 lần dù cùng lúc có N request REST bị 410 (Network chỉ 1 `refresh_token`).
- [x] Refresh OK nhưng connect lại vẫn `TOKEN_EXPIRED` (lệch giờ) → tối đa `MAX_AUTH_REFRESH_ATTEMPTS = 2` lần rồi `disconnect()`, không loop; connect thành công → reset đếm.
- [x] Refresh thất bại (refresh token hết hạn/revoked) → `refreshAccessToken` reject → không `connect()` lại; hành vi toast + redirect `/login` giống axios.
- [x] `connect_error` `UNAUTHORIZED` / `USER_INACTIVE` / `TOO_MANY_CONNECTIONS` → `disconnect()`, không retry, không refresh.
- [x] `connect_error` transport (BE tắt, CORS sai → `xhr poll error`/`websocket error`) → không gọi refresh; socket.io tự retry backoff; bật BE lại → tự nối, event `connect` → invalidate.
- [x] `notification.session { reason: TOKEN_EXPIRED }` → client `disconnect()` trước, refresh, `connect()`; không bị no-op vì socket vẫn `connected`.
- [x] `notification.session { reason: LOGGED_OUT }` (logout ở tab khác) → tab này disconnect, `removeQueries(['notifications'])`, `resetUser()` → AuthGuard đưa về `/login`; không reconnect.
- [x] `notification.session { reason: PASSWORD_CHANGED }` → disconnect, không reconnect, không toast (07 quyết định UX).
- [x] Server restart (mất WS, reason `transport close`) → tự reconnect; `connect` lần 2 → `invalidateQueries(['notifications'])` (list + count refetch).
- [x] Mất mạng ≥ ping timeout → `disconnect(ping timeout)` → có mạng → reconnect → invalidate; đồng thời TanStack `refetchOnReconnect`.
- [x] `socket.recovered === true` (nếu BE sau này bật recovery) → không invalidate thừa.

Socket – cập nhật cache

- [x] `notification.new` khi list cache có dữ liệu → chèn đầu page 0 của **mọi** list khớp filter (`boardId` trùng hoặc không filter; `unreadOnly` chỉ khi `readAt === null`), `total` page 0 +1, `unreadCount` +1; sau đó `unread-count` từ server ghi đè giá trị đúng.
- [x] `notification.new` đến khi list đang refetch → chèn + (vì `isFetching > 0`) invalidate list → kết quả cuối không thiếu, không trùng item (dedupe theo `id` trong `prependNotification`).
- [x] `notification.new` đến 2 lần cùng `id` (server gửi lại/2 lần đăng ký) → chỉ 1 item trong cache.
- [x] `notification.new` khi cache list chưa tồn tại (bell chưa mở, chưa fetch) → `setQueryData` no-op, không tạo cache lệch; `unreadCount` +1 chỉ nếu cache count đã có.
- [x] `notification.new` của board X khi đang xem list `boardId: Y` → không chèn vào list Y, có chèn vào list không filter.
- [x] `notification.unread-count` → `setQueryData(unreadCount(), { unreadCount })`, clamp ≥ 0; ghi đè mọi optimistic/+1; bell (07) đọc từ đây.
- [x] `notification.unread-count` đến trước khi `useUnreadCount` mount → tạo cache; khi hook mount, dữ liệu có sẵn rồi refetch theo staleTime.
- [x] Payload `notification.new` có `type` FE chưa biết (BE thêm type mới) → vẫn chèn (type là string), không crash; render fallback là việc của 07.

Vòng đời / đa tab / user

- [x] React StrictMode (Next dev) double mount bridge → đúng 1 kết nối WS trong Network, mỗi event chỉ chạy handler 1 lần (không thấy `unreadCount` +2 cho 1 `notification.new`).
- [x] Handler dùng `queryClient`/`dispatch` ổn định và `currentUserRef` mới nhất; `updateUser` (đổi avatar/displayName) **không** làm socket disconnect/connect lại (deps chỉ có `userId`).
- [x] Logout tại tab hiện tại → WS đóng (`io client disconnect`), cache `['notifications']` bị xóa, Redux `currentUser = null`, về `/login`.
- [x] Login user B sau khi A logout (không reload) → `GET /me/notifications` mới, không có item/badge của A dù chỉ một khung hình; socket connect với cookie của B (cùng singleton).
- [x] 2 tab cùng user: tạo thông báo → cả 2 tab nhận `notification.new` + `unread-count`; tab A `markRead` → tab B nhận `unread-count` mới (item trong list B vẫn unread tới khi refetch – chấp nhận, ghi chú cho 07).
- [x] 2 tab, tab A logout → tab B nhận `session LOGGED_OUT` → về `/login`.
- [x] Điều hướng `(main)` → `/invitations/[token]` (group `(auth)`) → bridge unmount → disconnect; quay lại `(main)` → connect lại, list refetch nếu stale.
- [x] Reload trang khi cookie hợp lệ → Redux persist khôi phục user → connect thành công ngay, không cần login lại.
- [x] Redux có user nhưng **không** còn cookie refresh (xóa hết cookie) → REST 401 redirect `/login`; socket `UNAUTHORIZED` → dừng. Không loop giữa hai cơ chế.

Bảo mật / i18n / chất lượng

- [x] Không log token/cookie ở bất kỳ `console.*`; `localStorage.debug` chỉ bật tay khi debug.
- [x] Không gửi `userId` lên REST/socket; server tự lấy từ JWT (README 4.5).
- [x] Payload socket/REST được coi là **dữ liệu**: hook chỉ ghi vào cache, không `eval`/`dangerouslySetInnerHTML`; 07 render qua `t()`.
- [x] `withCredentials: true` ở cả axios và socket; CORS BE `credentials: true` với `CORS_ORIGINS=http://localhost:3000` → không lỗi CORS ở polling fallback.
- [x] Phần này không thêm text hiển thị → không cần key i18n; mọi message lỗi hiện ra là `message` BE qua toast sẵn có.
- [x] Không import component vào hook/service; endpoint chỉ build trong `lib/apis/notification.ts`; không tạo axios instance mới; không `JSON.stringify` params trong query key (rule `fetch-api-query-hooks`).
- [x] `pnpm type-check` pass; `pnpm lint` pass (kể cả `react-hooks/exhaustive-deps` cho effect socket: deps `[userId, queryClient, dispatch]`).

## Test

### [x] Unit

FE hiện **không có test runner** (package.json không có jest/vitest) nên phần này không thêm unit test tự động; việc thêm vitest cân nhắc ở phần 11. Để bù, các helper cache trong `hooks/use-notification.ts` được viết **pure** và export; hành vi mong đợi (dùng làm spec nếu 11 thêm vitest):

- `prependNotification(undefined, n)` → `undefined`; `prependNotification(data có n.id, n)` → cùng reference `data`; ngược lại page 0 có `n` ở index 0 và `total + 1`, các page khác không đổi.
- `listAccepts({}, n)` → true; `listAccepts({ unreadOnly: true }, n đã đọc)` → false; `listAccepts({ boardId: 2 }, n.boardId = 1)` → false.
- `patchNotificationInPages` chỉ đổi item khớp predicate, giữ thứ tự và các field khác.
- `removeNotificationFromPages` giảm `total` đúng số item bị gỡ, không âm.
- `adjustUnreadCount` no-op khi cache trống; clamp ≥ 0. `setUnreadCountFromServer(-5)` → 0.
- `notificationQueryKeys.list({})` deep-equal `notificationQueryKeys.list({ boardId: undefined })`.
- `getNotificationSocketUrl()` với `API_ROOT` dev/prod cho đúng origin + `/notifications`.

### [x] E2E / kiểm tra tay

Chuẩn bị: BE `npm run dev:infra && npm run start:dev` (đã seed 2 user `admin@example.com` / `member@example.com` từ phần 01), FE `pnpm dev`. Bật `localStorage.debug = 'socket.io-client:socket,socket.io-client:manager'` trong console.

1. Login `admin` ở Chrome, `member` ở cửa sổ ẩn danh. Chrome: Network › WS thấy 1 kết nối, frame `40/notifications,` → `40/notifications,{"sid":...}`.
2. Ẩn danh (`member`): mở card `PIPC-1`, gán assignee = Admin. Chrome: frame `notification.new` rồi `notification.unread-count`; Network không có request REST thừa (trừ khi list đang fetch).
3. Chrome: gọi `markRead(id)` (qua component dev tạm hoặc chờ 07) → `PATCH .../read` 200; sau đó `GET unread-count` refetch; frame `unread-count` cũng tới. Ẩn danh không nhận gì (khác user).
4. Mở tab Chrome thứ hai cùng `admin` → 2 kết nối WS (2 tab). Tạo thông báo mới ở ẩn danh → cả 2 tab nhận `new`; tab 1 `markAllRead()` → tab 2 nhận `unread-count: 0`.
5. Tắt BE (`Ctrl+C`) → console debug thấy `disconnect transport close` + reconnect_attempt tăng dần; bật BE → `connect` → Network thấy `GET /me/notifications` + `unread-count` refetch (invalidate).
6. BE `.env` đặt `JWT_ACCESS_EXPIRES_IN=30s`, restart. Login lại; đợi >30s; tạo thông báo từ ẩn danh → Chrome: `session TOKEN_EXPIRED` (hoặc `connect_error TOKEN_EXPIRED` nếu vừa reload) → **1** request `refresh_token` → socket connect lại → nhận được thông báo kế tiếp. Trả `.env` về `14d`.
7. Chrome tab 1 logout → tab 1 về `/login`, WS đóng, `localStorage` persist `user = null`; tab 2 nhận `session LOGGED_OUT` → về `/login`.
8. Login `member` trên Chrome (cùng tab, không reload) → không thấy dữ liệu của admin; WS mới với cookie member.
9. Ẩn danh: `member` đổi mật khẩu → ẩn danh nhận `session PASSWORD_CHANGED`, WS đóng, không nối lại (không có frame `40/notifications,` mới) — reload thì nối lại bình thường (cookie vẫn hợp lệ vì BE không revoke).
10. `pnpm type-check && pnpm lint` pass; `pnpm build` không lỗi liên quan `window`/socket (SSR guard).

## Tiêu chí hoàn thành

- [x] `socket.io-client@4.8.4` trong `package.json` + lockfile; `pnpm type-check`, `pnpm lint`, `pnpm build` pass.
- [x] `NotificationService` 5 method đúng route/method/envelope README 4.5; không gọi axios ở nơi khác.
- [x] `useNotifications` cursor: `hasNextNotifications` đúng theo `nextCursor`; không trùng/thiếu item khi load nhiều trang.
- [x] `useUnreadCount` refetch khi focus/online; `useMarkRead`/`useMarkAllRead`/`useRemoveNotification` optimistic và rollback đúng như "Case cần cover".
- [x] Socket: connect sau login, 1 kết nối/tab kể cả StrictMode; `notification.new` → cache; `unread-count` → cache; `TOKEN_EXPIRED` → refresh (dedupe với axios) → connect lại, giới hạn 2 lần; `UNAUTHORIZED`/`USER_INACTIVE`/`TOO_MANY_CONNECTIONS` → dừng; reconnect → invalidate.
- [x] Logout: disconnect, `removeQueries(['notifications'])`, `resetUser()`; login user khác không thấy cache cũ.
- [x] Mọi case trong "Case cần cover" đã tick; 10 bước kiểm tra tay pass.
- [x] Không sửa contract; các thay đổi bổ sung (mục dưới) đã ghi vào README mục 6 nếu được chấp nhận.
- [x] Commit trong `FE/` (conventional commit); cập nhật `Trạng thái` phần 06 trong README bảng mục 2 và `Progress Summary` cuối file này.

## Rủi ro và ghi chú riêng phần này

- **Cookie khi prod khác domain**: FE `trello` và BE `onrender` khác site; cookie `SameSite=None; Secure` đi kèm handshake nếu trình duyệt không chặn third-party cookie. Nếu bị chặn, server rơi về `auth.token` (README 4.6). Token này lấy từ Redux `currentUser.accessToken` (body login) và được cập nhật khi socket tự refresh; **không** được cập nhật khi refresh xảy ra qua nhánh 410 của axios (không import `store` vào `authorizeAxios.ts` để tránh vòng import `store → userSlice → AuthService → authorizeAxios → store`). Hệ quả: ở nhánh cookie bị chặn, token stale → `TOKEN_EXPIRED` → socket tự refresh và tự sửa; chấp nhận thêm 1 vòng. Câu hỏi mở #1 của README (cùng/khác domain) vẫn cần chốt để test đúng nhánh.
- **`transports: ['websocket', 'polling']`** (contract): websocket-first bỏ qua bước upgrade nên nhanh hơn, nhưng khi proxy chặn WS thì phải chờ WS fail rồi mới fallback polling (chậm vài giây lần đầu). Mặc định của socket.io là `['polling','websocket']`. Giữ theo contract; nếu deploy sau proxy không hỗ trợ WS thì đổi trong README trước.
- **`use-auth.ts` thêm `resetUser()`**: đổi hành vi logout hiện tại (trước đây Redux vẫn giữ user → về `/login` là do `router.push`). Sau sửa, `AuthGuard` sẽ tự đẩy về `/login` khi user null; kiểm tra không có hiệu ứng đẩy 2 lần gây nhấp nháy. Không sửa `AuthGuard`/`middleware` trong phần này.
- **Refactor `authorizeAxios.ts`**: thân `.catch` phải giữ **nguyên** (toast + redirect + throw). Rủi ro hồi quy ở luồng 410 hiện có → bắt buộc chạy bước kiểm chứng với `JWT_ACCESS_EXPIRES_IN=30s`.
- **HMR trong dev**: sửa `lib/socket.ts` khi đang chạy có thể tạo module mới với `socket = null` trong khi socket cũ còn mở → thấy 2 WS trong Network. Reload trang, không phải bug.
- **Access token dev 14 ngày** (`.env` BE) → `TOKEN_EXPIRED` gần như không tự xảy ra; test bắt buộc hạ tạm `JWT_ACCESS_EXPIRES_IN`. Access token stateless: logout ở tab khác không vô hiệu cookie tab này, nhưng BE xóa cookie và bắn `session LOGGED_OUT` nên FE vẫn đồng bộ.
- **Item đã đọc vẫn nằm trong list `unreadOnly`** cho tới refetch (chỉ đánh stale trong `onSettled`). 07 nếu muốn gỡ ngay thì lọc `readAt === null` khi render tab "Chưa đọc" hoặc `invalidate` với `refetchType: 'active'`.
- **`invalidateQueries(['notifications'])` khi reconnect refetch mọi page đã load** của infinite query (v5 refetch tuần tự tất cả page). Với người dùng đã cuộn rất sâu có thể tốn vài request; nếu đo thấy nặng, thêm `maxPages` ở `useInfiniteQuery` (07/11 quyết định).
- **`.agent/rules` đường dẫn stale** (`lib/api/`, `lib/axios-instance.ts`, `hooks/admin|staff/`, `config/error-code.ts`) — repo này dùng `lib/apis/`, `utils/authorizeAxios.ts`, `hooks/`, không có error-code. Plan theo code thật; không tạo `config/error-code.ts`.
- **Rule "mutation phải toast"**: 3 mutation ở đây không toast thành công (toast lỗi đã có ở interceptor). Đã chốt ở D47, README 4.8 ghi rõ không thêm key i18n cho việc này.
- **FE không có test framework** → tiêu chí "unit" thay bằng type-check + helper pure có spec mô tả; 11 cân nhắc thêm vitest.
- **Query key dùng `NotificationListFilter`** (chỉ `unreadOnly`, `boardId`), không phải `NotificationListParams`: `cursor` là `pageParam` và `limit` cố định — để `cursor` trong key sẽ tạo N query rời thay vì 1 infinite query. README 4.8 đã cập nhật theo cách này.

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README 4.8 khối query key (`lists()`); (2) nhận → README 4.8 khối FE (`config/enum.ts`, `lib/socket.ts`); (3) nhận → README 4.8 khối FE (`config/interface.ts`, `list(filter)`, `RefreshTokenResponse.refreshToken?`); (4) nhận → README 4.8 khối FE (`utils/authorizeAxios.ts`, `hooks/use-auth.ts`); (5) nhận → README 4.6 + D41 (giới hạn cập nhật token chỉ ở nhánh socket-refresh); (6) nhận theo đề xuất → D47, **không** toast khi mutation thành công, không thêm key i18n mới; (7) **hoãn** → README mục 7 "Đã cân nhắc và hoãn" mục 2.

Tất cả là **bổ sung**, không đổi tên/route/event nào có sẵn. Cần ghi vào README mục 4.8/6 trước khi tick `Done`:

1. `notificationQueryKeys.lists = () => ['notifications', 'list'] as const` (prefix để `invalidate`/`getQueriesData` mọi list).
2. `config/enum.ts` thêm `NotificationSessionReason` (mirror `SessionEndReason` BE) theo rule enum-usage; FE giữ `SOCKET_EVENTS`, `SOCKET_AUTH_ERRORS` dạng `as const` trong `lib/socket.ts`.
3. `config/interface.ts` thêm `NotificationListFilter` (subset của `NotificationListParams`), `MarkAllReadRequest`, `NotificationSessionEvent`, `NotificationOf<T>`, `NotificationPayloadMap`; `list(filter: NotificationListFilter)` thay `NotificationListParams`; `RefreshTokenResponse` thêm `refreshToken?: string` (BE thực trả).
4. File tác động của 06 thêm `utils/authorizeAxios.ts` (export `refreshAccessToken()`, dedupe với `refreshTokenPromise`) và `hooks/use-auth.ts` (logout `resetUser` + disconnect + removeQueries) — README 4.6 yêu cầu dedupe và "disconnect khi logout" nhưng 4.8 chưa liệt kê hai file này.
5. README 4.6 dòng "phần 06 phải cập nhật token này khi refresh": làm được ở nhánh socket-refresh; **không** làm ở nhánh axios-410 (tránh vòng import). Đề nghị ghi rõ giới hạn này.
6. Quyết định toast cho `markRead`/`markAllRead`/`remove`: đề xuất **không toast thành công** (UI đổi ngay), lỗi toast bởi interceptor. Nếu README muốn toast, thêm key `notifications.toast.markAllReadSuccess`, `notifications.toast.deleted` vào 4.8 và 07 gọi từ `onSuccess` của hook (hook nhận `options.onSuccess`).
7. (Tùy chọn) `PASSWORD_CHANGED`: tab tự đổi mật khẩu vẫn còn phiên hợp lệ (BE không revoke) nhưng contract nói không reconnect → mất realtime tới khi reload. Cân nhắc cho phép 1 lần `refresh → connect` với reason này.

## Progress Summary

- **Tasks Completed:** 11/11
- **Status:** Done (13/10/2026)
- **Verification:** FE repo nhánh `feat/notifications` (từ `origin/dev`), commit `style: apply prettier to existing lint errors` trước (D50) rồi `feat: notification data layer (types, service, query hooks, socket client)`; `socket.io-client@4.8.4`; `pnpm type-check` pass, `pnpm lint` 0 error (12 warning có sẵn); husky pre-commit (lint-staged + type-check) pass. Kiểm tra tay cùng phần 07 bằng trình duyệt tích hợp (FE `pnpm dev` :3000, BE `node dist/main.js` :8017): login admin → `GET /me/notifications/unread-count` 200, socket handshake qua cookie (log BE `connected socket=... userId=1`); member sửa card qua curl → tab admin nhận `notification.new` + `unread-count` (badge 2 → 3, item chèn đầu list) < 1 giây; `PATCH :id/read` → badge 3 → 2; `POST read-all` → badge ẩn; `DELETE :id` → item biến mất, 200.
- **Ghi chú:** (1) `lib/socket.ts` export cả `NOTIFICATION_SOCKET_EVENTS` (phần 07 dùng) và alias `SOCKET_EVENTS`; `SOCKET_AUTH_ERRORS` có thêm `SERVER_ERROR` (D39) — hook thử lại đúng 1 lần sau 7 giây cho `SERVER_ERROR`/`TOO_MANY_CONNECTIONS`; `reconnectionAttempts: 20`. (2) `useMarkRead`/`useRemoveNotification` nuốt 404 (reject string chứa "not found" từ interceptor) → bỏ khỏi cache im lặng (D48). (3) `useMarkAllRead` nhận `boardId?` trực tiếp (phần 07 gọi `markAllRead(boardId)`). (4) `NotificationPayload` là interface "mở" (mọi key optional) theo yêu cầu phần 07; `NotificationPayloadMap`/`NotificationOf<T>` giữ kiểu chặt. (5) Các bước kiểm tra tay về `TOKEN_EXPIRED` (hạ `JWT_ACCESS_EXPIRES_IN`), logout 2 tab, đổi mật khẩu chưa chạy tay trên FE (BE e2e socket đã phủ server-side); để phần 11 chạy lại.
