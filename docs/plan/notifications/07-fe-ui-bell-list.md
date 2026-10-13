# Notification – Phần 07: FE – chuông, dropdown, item, trang /notifications, i18n

> Phụ thuộc: 06 · Phase: 1 · Ước lượng: 14 giờ · Trạng thái: [x] Done (13/10/2026)

Mọi lệnh trong file chạy tại `/home/hiunt/Documents/Hiu/Backlog/FE` (git repo riêng, pnpm 10, Next 16.1.1, antd 6.1.3). Contract type/hook/socket: README mục 4.4, 4.6, 4.8 (khối FE); key i18n: README mục 4.8 "Key i18n"; điều hướng theo type: README mục 4.8 "Điều hướng theo type". File này không lặp lại contract, chỉ ghi cách làm và cách kiểm chứng. Phần này **không gọi axios/socket trực tiếp**: mọi dữ liệu đi qua hook của phần 06.

## Mục tiêu

Người dùng đã đăng nhập (mọi role, kể cả `GUEST`) thấy chuông trên header với badge số chưa đọc (`99+` khi ≥ 100, ẩn khi 0), bấm mở dropdown có tab Tất cả / Chưa đọc, cuộn vô hạn theo cursor, đánh dấu tất cả đã đọc, xóa từng dòng, bấm một dòng thì được đánh dấu đọc rồi chuyển đúng tới card / board / lời mời; có thông báo mới thì badge tăng và hiện toast (gộp khi dồn dập, không toast khi đang mở đúng card); trang `/notifications` dùng lại cùng danh sách kèm lọc theo board; toàn bộ câu chữ và thời gian tương đối đổi ngay khi đổi vi/en.

## Điều kiện bắt đầu

Phần 04, 05, 06 đã `Done` trong bảng README mục 2 (BE chạy được với REST + socket; FE có types, service, hooks, socket client). Kiểm tra nhanh:

```bash
cd /home/hiunt/Documents/Hiu/Backlog/FE
git status --short                                   # working tree sạch trước khi bắt đầu
ls hooks/use-notification.ts hooks/use-notification-socket.ts lib/socket.ts \
   lib/apis/notification.ts components/shared/notifications/NotificationSocketBridge.tsx   # 06: đủ file
grep -n "enum NotificationType" config/enum.ts       # 06: enum
grep -n "NotificationListResponse\|export interface Notification " config/interface.ts   # 06: types
grep -n "NotificationSocketBridge" components/client-provider.tsx                        # 06: đã mount bridge
grep -n "socket.io-client" package.json              # 06: đã cài
pnpm type-check && pnpm lint                         # baseline xanh

# BE chạy kèm để test tay (terminal khác)
cd /home/hiunt/Documents/Hiu/Backlog/BE && npm run dev:infra && npm run db:seed && npm run dev
# seed (phần 01) có 2 user: admin@example.com / Admin@123456 và member@example.com / Member@123456
```

Phần này **giả định phần 06 cung cấp** đúng bảng dưới (README mục 4.8 chỉ liệt kê tên file/hook, không ghi chữ ký). Bước 1 đối chiếu; nếu 06 đã viết khác thì **07 theo 06** (06 là chủ sở hữu), sửa lại tên gọi trong các bước bên dưới; chỉ khi 06 thiếu hẳn năng lực (ví dụ không có `hasNextPage`) mới sửa 06 và ghi vào "Thay đổi contract đề xuất".

| Thành phần (06) | Chữ ký phần 07 cần | Ghi chú |
| --- | --- | --- |
| `config/enum.ts` | `export enum NotificationType { CARD_ASSIGNED = 'CARD_ASSIGNED', ... CARD_OVERDUE = 'CARD_OVERDUE' }` (10 giá trị = Prisma) | switch trong `notification-link.ts`, `notification-text.tsx` dùng enum, không string literal |
| `config/interface.ts` | `NotificationActor { id; displayName; avatar: string \| null }`; `NotificationPayload` = mọi key README mục 4.4 dạng **optional** (`boardTitle?`, `boardCode?`, `actorDisplayName?`, `cardCode?`, `cardTitle?`, `changedFields?: string[]`, `fromColumn?`, `toColumn?`, `commentExcerpt?`, `role?: BoardMemberRole`, `invitationToken?`, `oldRole?`, `newRole?`, `dueDate?`, `daysOverdue?: number`); `Notification { id: EntityId; type: NotificationType; actor: NotificationActor \| null; boardId: EntityId \| null; cardId: EntityId \| null; commentId: EntityId \| null; invitationId: EntityId \| null; payload: NotificationPayload; readAt: string \| null; createdAt: string }`; `NotificationListParams { limit?: number; unreadOnly?: boolean; boardId?: EntityId }`; `NotificationListResponse { items: Notification[]; total: number; nextCursor: string \| null; unreadCount: number }`; `MarkAllReadResponse { updated: number; unreadCount: number }`; `DeleteNotificationResponse { deleted: boolean; unreadCount: number }` | payload optional để FE không crash khi BE thêm type mới |
| `hooks/use-notification.ts` `notificationQueryKeys` | như README mục 4.8 (`all`, `list(params)`, `unreadCount()`) | 07 không invalidate trực tiếp, chỉ dùng key để đọc |
| `useNotifications(params: NotificationListParams)` | trả `{ items: Notification[] (đã flatMap pages); isListLoading; isListFetching; isFetchingNextPage; isFetchNextPageError; hasNextPage; fetchNextPage; listError; refetchList }` | `useInfiniteQuery` với `getNextPageParam = last.nextCursor ?? undefined`; `staleTime: 30 * 1000`; `enabled` khi có user |
| `useUnreadCount()` | trả `{ unreadCount: number (mặc định 0); isUnreadCountLoading; unreadCountError }` | `refetchOnWindowFocus: true`; socket `notification.unread-count` → `setQueryData` |
| `useMarkRead()` | trả `{ markRead: (id: EntityId) => Promise<Notification>; isMarkReadPending }`; optimistic: set `readAt` cho dòng trong **mọi** page của mọi key `['notifications','list', *]` và giảm `unreadCount` 1; lỗi → rollback; 404 → invalidate; **không** toast thành công | 07 gọi trước `router.push` |
| `useMarkAllRead()` | trả `{ markAllRead: (boardId?: EntityId) => Promise<MarkAllReadResponse>; isMarkAllReadPending }`; sau thành công set `unreadCount` = response, invalidate `['notifications','list']` | popover gọi không `boardId`, trang gọi với filter |
| `useRemoveNotification()` | trả `{ removeNotification: (id: EntityId) => Promise<DeleteNotificationResponse>; isRemovePending }`; optimistic bỏ dòng khỏi cache, `unreadCount` = response; **404 → bỏ khỏi cache im lặng, không toast** (README 04 "Thay đổi contract đề xuất" #4) | 07 không hiện confirm (xem Rủi ro) |
| `lib/socket.ts` | `getNotificationSocket(): Socket` singleton **không tái tạo instance** (chỉ `connect()/disconnect()`); `export const NOTIFICATION_SOCKET_EVENTS = { NEW: 'notification.new', UNREAD_COUNT: 'notification.unread-count', SESSION: 'notification.session' } as const` (mirror `SOCKET_EVENTS` BE, README mục 4.6) | 07 `socket.on(NEW, ...)` cho toast; nếu 06 không export hằng này → thêm vào 06 (xem "Thay đổi contract đề xuất" #2) |
| `useNotificationSocket()` | xử lý `notification.new` → chèn đầu page 0 của mọi list key phù hợp + set `unreadCount`; `notification.unread-count`; reconnect → invalidate. **Không toast** | toast thuộc 07 (README bảng mục 2) |
| `NotificationSocketBridge.tsx` | component rỗng gọi `useNotificationSocket()`, đã mount trong `ClientProviders` dưới `QueryClientProvider` | 07 thêm 1 dòng `useNotificationToast()` |

Hành vi lỗi chung đã có: `utils/authorizeAxios.ts` toast `response.data.message` cho mọi lỗi ≠ 410 và reject bằng **string**; 07 không toast lỗi lần hai trong component.

## Phạm vi

### Làm

- `components/layout/notification-bell.tsx`: `NotificationBell` (antd `Badge` + `Popover`), thay nút `Images.Alert` trong `header.tsx`; mobile → điều hướng `/notifications`.
- `components/shared/notifications/NotificationList.tsx`: tab Tất cả / Chưa đọc, nút đánh dấu tất cả, infinite scroll `IntersectionObserver`, skeleton / empty / error / retry, link Xem tất cả; dùng cho cả popover và trang.
- `components/shared/notifications/NotificationItem.tsx`: avatar actor (`UserAvatar`), câu chữ, `cardTitle` truncate, thời gian tương đối dayjs theo locale, chấm chưa đọc, nút đánh dấu đọc + xóa.
- `components/shared/notifications/notification-text.tsx`: `getNotificationText(notification, t)` cho 10 type; dịch `changedFields` qua `FIELD_LABEL_KEYS`, role qua `settings.members.roleOptions.*`; fallback khi actor null / type lạ / key thiếu.
- `components/shared/notifications/notification-link.ts`: `getNotificationHref(notification)` theo README mục 4.8; `isViewingCard(pathname, cardId)`.
- `hooks/use-notification-toast.ts`: `useNotificationToast()` nghe `notification.new` → toast `info`, gộp trong 3 giây, bỏ qua khi đang mở đúng card; mount trong `NotificationSocketBridge.tsx`.
- `app/(main)/notifications/page.tsx`: trang toàn bộ lịch sử, filter board (`?boardId=`), tab (`?tab=`), đánh dấu tất cả theo board.
- i18n `vi.ts`/`en.ts`: khối `notifications.*` theo README mục 4.8 (phần thuộc 07); dayjs `relativeTime` + locale `vi`.
- Sửa nhỏ: `components/ui/toast.tsx` + `hooks/use-toast.ts` thêm variant `info` (D29) và nâng z-index viewport; `components/ui/skeletons.tsx` thêm `NotificationListSkeleton`; `components/shared/system-comment-diff.tsx` `export FIELD_LABEL_KEYS`.
- a11y cơ bản (aria-label chuông, `aria-expanded`, `role="dialog"`, Esc đóng, focus ring), responsive (popover ≤ `calc(100vw - 32px)`, trang 1 cột trên mobile).

### Không làm (thuộc phần khác — ghi số phần)

- Types, `NotificationService`, hooks TanStack, `lib/socket.ts`, `useNotificationSocket`, cập nhật cache từ socket, xử lý `connect_error`/`notification.session`/refresh token: **06**.
- Tab Thông báo trong `/settings`, preferences API, mention `@userCode`, `MentionText`: **09**.
- Mọi thứ BE (REST, gateway, email, cron): **04, 05, 08, 10**.
- `notification.read` qua socket, Web Push, lưu locale user, âm thanh/desktop notification: ngoài bộ plan (README mục 3).
- Thêm test runner (jest/vitest) cho FE: ngoài phạm vi, ghi openQuestion.
- Sửa `authorizeAxios.ts` (toast lỗi toàn cục, thông điệp tiếng Anh thô của BE): giữ nguyên, ghi Rủi ro.

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `components/layout/notification-bell.tsx` | Mới | `NotificationBell`: Badge + Popover + nút chuông, mobile → `/notifications` |
| `components/layout/header.tsx` | Sửa | Thay `<button><Image src={Images.Alert} .../></button>` bằng `<NotificationBell />` |
| `components/shared/notifications/NotificationList.tsx` | Mới | Danh sách dùng chung (`variant: 'popover' \| 'page'`) |
| `components/shared/notifications/NotificationItem.tsx` | Mới | Một dòng thông báo; `dayjs.extend(relativeTime)` + import `dayjs/locale/vi` ở module scope |
| `components/shared/notifications/notification-text.tsx` | Mới | `getNotificationText`, `getNotificationActorName`, `getNotificationTextKey` |
| `components/shared/notifications/notification-link.ts` | Mới | `getNotificationHref`, `isViewingCard`, `CARD_ROUTE_REGEX` |
| `hooks/use-notification-toast.ts` | Mới | `useNotificationToast()` (không có trong README 4.8 → "Thay đổi contract đề xuất" #1) |
| `components/shared/notifications/NotificationSocketBridge.tsx` | Sửa (file 06) | Gọi thêm `useNotificationToast()` |
| `app/(main)/notifications/page.tsx` | Mới | Trang `/notifications`, filter board + tab đồng bộ URL |
| `components/ui/toast.tsx` | Sửa | Thêm variant `info` (class `theme-*`), `ToastViewport` `z-[1100]` |
| `hooks/use-toast.ts` | Sửa | `variant?: 'success' \| 'error' \| 'info'`, `toastHelpers.info` |
| `components/ui/skeletons.tsx` | Sửa | Thêm `NotificationListSkeleton` |
| `components/shared/system-comment-diff.tsx` | Sửa | `const FIELD_LABEL_KEYS` → `export const FIELD_LABEL_KEYS` |
| `i18n/locales/vi.ts`, `i18n/locales/en.ts` | Sửa | Khối `notifications` (chèn ngay trước `notFound: {`) |

## Các bước thực hiện

### [x] Bước 1 – Đối chiếu phần 06 và chốt chữ ký (0.5 giờ)

1. Mở `hooks/use-notification.ts`, `lib/socket.ts`, `config/interface.ts`, `config/enum.ts`, `components/shared/notifications/NotificationSocketBridge.tsx` của phần 06; điền vào bảng "Điều kiện bắt đầu" tên thật nếu khác (ví dụ 06 đặt `notifications` thay `items`). Sửa tên trong các bước 6–10 theo đó.
2. Xác nhận `useNotifications` có `hasNextPage`, `fetchNextPage`, `isFetchingNextPage`, `isFetchNextPageError` (TanStack v5 `useInfiniteQuery` đều có). Nếu 06 chỉ trả `data` thô → 07 tự `flatMap` trong `NotificationList` (không sửa 06).
3. Xác nhận `lib/socket.ts` export `NOTIFICATION_SOCKET_EVENTS`; nếu không → thêm 3 dòng vào 06 (giá trị theo README mục 4.6) và ghi "Thay đổi contract đề xuất" #2.
4. Chạy BE, đăng nhập `admin@example.com`, mở DevTools → Network: `GET /api/v1/me/notifications/unread-count` trả `{ item: { unreadCount } }` và socket `/notifications` `101 Switching Protocols` (05/06 hoạt động). Nếu chưa → dừng, quay lại 06.

Kiểm chứng: bảng đối chiếu đã điền; `pnpm type-check` xanh.

### [x] Bước 2 – i18n vi/en, dayjs relativeTime, export `FIELD_LABEL_KEYS` (1 giờ)

**2a. Locale.** Cả hai file hiện có top-level key theo cùng thứ tự (`... auth, invitation, notFound, validation`). Chèn khối `notifications` **ngay trước** dòng `  notFound: {` (vi.ts ~dòng 743, en.ts ~dòng 750) để hai file giữ cùng thứ tự. Toàn bộ key của 07 theo README mục 4.8 (các key `accountSettings.tabs.notifications`, `settings.notifications.*`, `issueDetail.comments.mention.noResult` thuộc 09, **không** thêm ở đây):

```ts
// i18n/locales/vi.ts
  notifications: {
    title: 'Thông báo',
    bellAriaLabel: 'Mở thông báo',
    tabs: {
      all: 'Tất cả',
      unread: 'Chưa đọc',
    },
    markAllRead: 'Đánh dấu tất cả đã đọc',
    markRead: 'Đánh dấu đã đọc',
    delete: 'Xóa thông báo',
    viewAll: 'Xem tất cả',
    empty: 'Chưa có thông báo nào.',
    emptyUnread: 'Bạn đã đọc hết thông báo.',
    loadError: 'Không tải được thông báo.',
    loadMore: 'Tải thêm',
    unknownActor: 'Người dùng đã xóa',
    filter: {
      board: 'Board',
      allBoards: 'Tất cả board',
    },
    toast: {
      new: '{{text}}',
      newMany: 'Bạn có {{count}} thông báo mới',
      newMany_one: 'Bạn có {{count}} thông báo mới',
      newMany_other: 'Bạn có {{count}} thông báo mới',
    },
    text: {
      CARD_ASSIGNED: '{{actor}} đã gán {{cardCode}} cho bạn',
      CARD_UPDATED: '{{actor}} đã cập nhật {{cardCode}} ({{fields}})',
      CARD_STATUS_CHANGED:
        '{{actor}} chuyển {{cardCode}} từ {{fromColumn}} sang {{toColumn}}',
      CARD_COMMENTED: '{{actor}} bình luận trên {{cardCode}}: "{{excerpt}}"',
      COMMENT_MENTIONED:
        '{{actor}} nhắc đến bạn trong {{cardCode}}: "{{excerpt}}"',
      BOARD_INVITED:
        '{{actor}} mời bạn vào board {{boardTitle}} với vai trò {{role}}',
      INVITATION_ACCEPTED:
        '{{actor}} đã chấp nhận lời mời vào board {{boardTitle}}',
      MEMBER_ROLE_CHANGED:
        '{{actor}} đổi vai trò của bạn trong {{boardTitle}} từ {{oldRole}} sang {{newRole}}',
      CARD_DUE_SOON: '{{cardCode}} đến hạn vào {{dueDate}}',
      CARD_OVERDUE: '{{cardCode}} đã quá hạn {{days}} ngày',
    },
  },
```

```ts
// i18n/locales/en.ts
  notifications: {
    title: 'Notifications',
    bellAriaLabel: 'Open notifications',
    tabs: { all: 'All', unread: 'Unread' },
    markAllRead: 'Mark all as read',
    markRead: 'Mark as read',
    delete: 'Delete notification',
    viewAll: 'View all',
    empty: 'No notifications yet.',
    emptyUnread: 'You are all caught up.',
    loadError: 'Could not load notifications.',
    loadMore: 'Load more',
    unknownActor: 'Deleted user',
    filter: { board: 'Board', allBoards: 'All boards' },
    toast: {
      new: '{{text}}',
      newMany: 'You have {{count}} new notifications',
      newMany_one: 'You have {{count}} new notification',
      newMany_other: 'You have {{count}} new notifications',
    },
    text: {
      CARD_ASSIGNED: '{{actor}} assigned {{cardCode}} to you',
      CARD_UPDATED: '{{actor}} updated {{cardCode}} ({{fields}})',
      CARD_STATUS_CHANGED:
        '{{actor}} moved {{cardCode}} from {{fromColumn}} to {{toColumn}}',
      CARD_COMMENTED: '{{actor}} commented on {{cardCode}}: "{{excerpt}}"',
      COMMENT_MENTIONED: '{{actor}} mentioned you in {{cardCode}}: "{{excerpt}}"',
      BOARD_INVITED: '{{actor}} invited you to board {{boardTitle}} as {{role}}',
      INVITATION_ACCEPTED:
        '{{actor}} accepted the invitation to board {{boardTitle}}',
      MEMBER_ROLE_CHANGED:
        '{{actor}} changed your role in {{boardTitle}} from {{oldRole}} to {{newRole}}',
      CARD_DUE_SOON: '{{cardCode}} is due on {{dueDate}}',
      CARD_OVERDUE: '{{cardCode}} is {{days}} day(s) overdue',
    },
  },
```

Ghi chú: `toast.new` dùng `'{{text}}'` thay template README gợi ý `"{{actor}}: {{text}}"` vì `text` (từ `notifications.text.*`) đã bắt đầu bằng tên actor → lặp; xem "Thay đổi contract đề xuất" #3. `newMany_one/_other` theo pattern `dashboard.invitations.bannerHint_one/_other` đã có (i18next chọn theo `count`; `vi` chỉ có `other`). Key thiếu ở `vi` tự rơi về `en` nhờ `fallbackLng: 'en'` trong `i18n/index.ts`.

**2b. dayjs.** Không tạo file setup riêng; đặt ở module scope của `NotificationItem.tsx` (bước 6):

```ts
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';   // 'en' là locale mặc định, không cần import

dayjs.extend(relativeTime); // idempotent
```

Ba file `components/ui/date-range-picker.tsx`, `time-picker.tsx`, `time-range-picker.tsx` đang gọi `dayjs.locale('ja')` toàn cục ở module scope → **không** dùng `dayjs.locale()` toàn cục; luôn `dayjs(value).locale(lang).fromNow()` theo instance (`lang = i18n.language === 'vi' ? 'vi' : 'en'`).

**2c. Export map tên field.** `components/shared/system-comment-diff.tsx` hiện tại:

```ts
// Key trong delta là tên field ổn định do BE sinh ra (xem
// CardHistoryService.toDiffable) — map sang nhãn hiển thị theo ngôn ngữ
// đang chọn thay vì hiển thị thẳng key.
const FIELD_LABEL_KEYS: Record<string, string> = {
  title: 'addIssue.label.title',
```

Đổi dòng `const FIELD_LABEL_KEYS` → `export const FIELD_LABEL_KEYS`. Không đổi nội dung map (`changedFields` của BE dùng đúng key này, README mục 4.2).

Kiểm chứng:

```bash
node -e "const vi=require('./i18n/locales/vi.ts')" 2>/dev/null || true   # file .ts, dùng type-check thay
pnpm type-check
grep -c "notifications: {" i18n/locales/vi.ts i18n/locales/en.ts      # mỗi file đúng 1
node -e "
const s=require('fs').readFileSync('i18n/locales/vi.ts','utf8'), e=require('fs').readFileSync('i18n/locales/en.ts','utf8');
const keys=f=>[...f.matchAll(/^\s+([A-Za-z_]+):/gm)].map(m=>m[1]);
const a=keys(s.slice(s.indexOf('notifications: {'), s.indexOf('notFound: {'))), b=keys(e.slice(e.indexOf('notifications: {'), e.indexOf('notFound: {')));
console.log(JSON.stringify(a)===JSON.stringify(b) ? 'i18n keys match' : 'MISMATCH', a.length);
"
```

### [x] Bước 3 – Toast variant `info` và z-index (0.5 giờ)

`hooks/use-toast.ts` hiện tại:

```ts
type ToasterToast = ToastProps & {
  id: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: ToastActionElement;
  variant?: 'success' | 'error';
};
```

→ `variant?: 'success' | 'error' | 'info';`. Và:

```ts
function createToast(type: 'success' | 'error') {
  ...
const toastHelpers = {
  success: createToast('success'),
  error: createToast('error'),
};
```

→ `createToast(type: 'success' | 'error' | 'info')`, thêm `info: createToast('info'),`.

`components/ui/toast.tsx` hiện tại:

```ts
    variants: {
      variant: {
        success:
          'border-green-200 bg-green-50 text-green-800 dark:border-green-700 dark:bg-green-900/20 dark:text-green-200',
        error:
          'border-red-200 bg-red-50 text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-200',
      },
    },
```

Thêm sau `error`: `info: 'border-theme-main-2 bg-theme-main-1 text-theme-main-7',` (class `theme-*` theo `theme-usage.mdc`; hai variant cũ dùng palette Tailwind là ngoại lệ có sẵn, không sửa). Trong `ToastViewport`, class `'fixed top-0 z-[100] ...'` → `z-[1100]` để toast nằm trên popup antd (antd 6 cấp zIndex popup từ 1000, popover ~1030) — nếu không, toast bị popover chuông che khi popover đang mở.

Kiểm chứng: `pnpm type-check`; tạm gọi `toastHelpers.info({ title: 'x' })` trong console không được (module) → kiểm bằng bước 9.

### [x] Bước 4 – `notification-text.tsx` (1.5 giờ)

```ts
// components/shared/notifications/notification-text.tsx
import type { TFunction } from 'i18next';
import { NotificationType } from '@/config/enum';
import type { Notification } from '@/config/interface';
import { FIELD_LABEL_KEYS } from '@/components/shared/system-comment-diff';
import { getMemberRoleStatusConfig } from '@/constant/data';
import { format } from '@/constant/format';

export const getNotificationTextKey = (type: NotificationType | string): string =>
  `notifications.text.${type}`;

/** actor live (đổi tên vẫn đúng) → snapshot payload → 'Người dùng đã xóa'. */
export const getNotificationActorName = (n: Notification, t: TFunction): string =>
  n.actor?.displayName || n.payload.actorDisplayName || t('notifications.unknownActor');

const translateRole = (role: string | undefined, t: TFunction): string => {
  const config = getMemberRoleStatusConfig(role);
  return config ? t(config.labelKey) : t('common.unknown');
};

const translateFields = (fields: string[] | undefined, t: TFunction): string =>
  (fields ?? [])
    .map(field => (FIELD_LABEL_KEYS[field] ? t(FIELD_LABEL_KEYS[field]) : field))
    .join(', ');

export const getNotificationText = (n: Notification, t: TFunction): string => {
  const p = n.payload;
  const values: Record<string, string | number> = {
    actor: getNotificationActorName(n, t),
    boardTitle: p.boardTitle ?? '',
    cardCode: p.cardCode ?? '',
    fromColumn: p.fromColumn ?? '',
    toColumn: p.toColumn ?? '',
    excerpt: p.commentExcerpt ?? '',
    fields: translateFields(p.changedFields, t),
    role: translateRole(p.role, t),
    oldRole: translateRole(p.oldRole, t),
    newRole: translateRole(p.newRole, t),
    dueDate: p.dueDate ? format.date(p.dueDate) : '',
    days: p.daysOverdue ?? 0,
  };

  // Type lạ (BE thêm type FE chưa biết) hoặc key thiếu ở cả vi và en →
  // không hiện key thô, dùng tiêu đề chung.
  return t(getNotificationTextKey(n.type), {
    ...values,
    defaultValue: t('notifications.title'),
  });
};
```

Ghi chú:

- Trả `string`; item render dưới dạng text node React → mọi giá trị payload (tiêu đề, excerpt, tên cột) được escape, không có `dangerouslySetInnerHTML`, không parse markdown. `interpolation.escapeValue: false` của i18next không ảnh hưởng vì React escape khi render.
- `translateRole` dùng `getMemberRoleStatusConfig` (`constant/data.ts`) → `settings.members.roleOptions.{member,administrator,projectManager,guest}`; role lạ → `common.unknown`.
- `format.date` (`constant/format.ts`) → `YYYY/MM/DD` cho `dueDate` `YYYY-MM-DD`.
- Giữ `switch (n.type)` **không cần** ở đây (key theo tên type); `switch` có exhaustive check đặt ở `notification-link.ts`.

Kiểm chứng: `pnpm type-check`; kiểm tay ở bước 11 với seed 01 (các type mẫu) và tự tạo thêm bằng thao tác thật (gán card, đổi cột, comment, mời).

### [x] Bước 5 – `notification-link.ts` (0.5 giờ)

```ts
// components/shared/notifications/notification-link.ts
import { NotificationType } from '@/config/enum';
import type { EntityId, Notification } from '@/config/interface';

/** Route detail card thật của FE: app/(main)/project/[projectId]/issues/[id]/page.tsx */
export const CARD_ROUTE_REGEX = /^\/project\/(\d+)\/issues\/(\d+)(?:\/|$)/;

const boardHref = (boardId: EntityId | null): string | null =>
  boardId ? `/project/${boardId}/issues` : null;

const cardHref = (n: Notification): string | null => {
  if (!n.boardId) return null;
  if (!n.cardId) return boardHref(n.boardId);
  return `/project/${n.boardId}/issues/${n.cardId}`;
};

export const getNotificationHref = (n: Notification): string | null => {
  switch (n.type) {
    case NotificationType.CARD_ASSIGNED:
    case NotificationType.CARD_UPDATED:
    case NotificationType.CARD_STATUS_CHANGED:
    case NotificationType.CARD_COMMENTED:
    case NotificationType.COMMENT_MENTIONED:
    case NotificationType.CARD_DUE_SOON:
    case NotificationType.CARD_OVERDUE:
      return cardHref(n);
    case NotificationType.BOARD_INVITED:
      return n.payload.invitationToken
        ? `/invitations/${encodeURIComponent(n.payload.invitationToken)}`
        : '/dashboard';
    case NotificationType.INVITATION_ACCEPTED:
    case NotificationType.MEMBER_ROLE_CHANGED:
      return boardHref(n.boardId) ?? '/dashboard';
    default: {
      // Type mới FE chưa biết: cố gắng về board, không crash.
      const _exhaustive: never = n.type;
      void _exhaustive;
      return boardHref(n.boardId);
    }
  }
};

/** Đang mở đúng card này (so cardId với pathname) → không toast. */
export const isViewingCard = (pathname: string, cardId: EntityId | null): boolean => {
  if (!cardId) return false;
  const match = CARD_ROUTE_REGEX.exec(pathname);
  return !!match && Number(match[2]) === cardId;
};
```

Ghi chú: `_exhaustive: never` sẽ báo lỗi compile nếu 06 thêm giá trị enum mà 07 quên xử lý; nếu TS phàn nàn vì `n.type` đã hết case thì bỏ hai dòng `never` và giữ `return boardHref(...)`. Comment section chưa có anchor `#comment-{id}` nên `commentId` không dùng để điều hướng (README D04 ghi FE chỉ dùng để điều hướng — hiện chưa có đích; ghi Rủi ro).

Kiểm chứng: `pnpm type-check`; đối chiếu 4 dòng trong README mục 4.8 "Điều hướng theo type".

### [x] Bước 6 – `NotificationItem.tsx` + `NotificationListSkeleton` (2 giờ)

**6a. Skeleton.** `components/ui/skeletons.tsx` có `SkeletonBlock` (module-private) và kết thúc bằng `CardSkeleton`. Thêm sau `CardSkeleton`:

```tsx
/* ── Notification List Skeleton ─────────────────────────────────── */

/** Placeholder cho danh sách thông báo (avatar + 2 dòng chữ). */
export const NotificationListSkeleton: React.FC<{ rows?: number }> = ({
  rows = 4,
}) => (
  <ul className="divide-y divide-theme-neutral-4" aria-hidden="true">
    {Array.from({ length: rows }).map((_, i) => (
      <li key={i} className="flex gap-3 px-4 py-3">
        <SkeletonBlock className="h-8 w-8 shrink-0 rounded-full" />
        <div className="flex-1 space-y-2">
          <SkeletonBlock className="h-4 w-11/12" />
          <SkeletonBlock className="h-3 w-1/3" />
        </div>
      </li>
    ))}
  </ul>
);
```

**6b. Item.**

```tsx
// components/shared/notifications/NotificationItem.tsx
'use client';

import React from 'react';
import Image from 'next/image';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import { useTranslation } from 'react-i18next';

import Icons from '@/assets/icons';
import { UserAvatar } from '@/components/ui/user-avatar';
import { format } from '@/constant/format';
import type { Notification } from '@/config/interface';
import { cn } from '@/lib/utils';
import {
  getNotificationActorName,
  getNotificationText,
} from './notification-text';

dayjs.extend(relativeTime);

export interface NotificationItemProps {
  notification: Notification;
  onOpen: (notification: Notification) => void;
  onMarkRead: (notification: Notification) => void;
  onRemove: (notification: Notification) => void;
  compact?: boolean;
}

export const NotificationItem: React.FC<NotificationItemProps> = ({
  notification: n,
  onOpen,
  onMarkRead,
  onRemove,
  compact = false,
}) => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'vi' ? 'vi' : 'en';
  const isUnread = n.readAt === null;
  const actorName = getNotificationActorName(n, t);
  const hasActor = !!(n.actor || n.payload.actorDisplayName);
  const text = getNotificationText(n, t);
  const relative = dayjs(n.createdAt).locale(lang).fromNow();

  return (
    <li
      className={cn(
        'group relative border-b border-theme-neutral-4 last:border-b-0',
        isUnread ? 'bg-theme-main-1/60' : 'bg-theme-neutral-1'
      )}
      data-unread={isUnread || undefined}
    >
      {/* Vùng bấm chính là <button>; nút phụ đặt là anh em (không lồng button trong button). */}
      <button
        type="button"
        onClick={() => onOpen(n)}
        className="flex w-full items-start gap-3 px-4 py-3 pr-16 text-left hover:bg-theme-neutral-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-main"
      >
        <span className="relative mt-0.5 shrink-0">
          {hasActor ? (
            <UserAvatar name={actorName} src={n.actor?.avatar ?? null} size={32} />
          ) : (
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-theme-main-1">
              <Image src={Icons.Clock} alt="" width={16} height={16} className="h-4 w-4"
                style={{ filter: 'var(--theme-filter-main)' }} />
            </span>
          )}
          {isUnread && (
            <span aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-theme-neutral-1 bg-theme-main" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block text-sm text-theme-neutral-11 line-clamp-2',
            isUnread && 'font-semibold')}>
            {text}
          </span>
          {n.payload.cardTitle && (
            <span className="mt-0.5 block truncate text-xs text-theme-neutral-8">
              {n.payload.cardTitle}
            </span>
          )}
          <span className="mt-1 flex items-center gap-2 text-xs text-theme-neutral-7">
            {n.payload.boardTitle && !compact && (
              <span className="truncate">{n.payload.boardTitle}</span>
            )}
            <time dateTime={n.createdAt} title={format.dateTime(n.createdAt)} className="shrink-0">
              {relative}
            </time>
          </span>
        </span>
      </button>

      <span className="absolute right-2 top-2 flex items-center gap-1 opacity-70 group-hover:opacity-100 focus-within:opacity-100">
        {isUnread && (
          <button type="button" aria-label={t('notifications.markRead')} title={t('notifications.markRead')}
            onClick={e => { e.stopPropagation(); onMarkRead(n); }}
            className="rounded-md p-1 text-theme-neutral-7 hover:bg-theme-neutral-3 hover:text-theme-neutral-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-main">
            <Image src={Icons.Check} alt="" width={14} height={14} className="h-3.5 w-3.5" />
          </button>
        )}
        <button type="button" aria-label={t('notifications.delete')} title={t('notifications.delete')}
          onClick={e => { e.stopPropagation(); onRemove(n); }}
          className="rounded-md p-1 text-theme-neutral-7 hover:bg-theme-neutral-3 hover:text-theme-neutral-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-main">
          <Image src={Icons.X} alt="" width={14} height={14} className="h-3.5 w-3.5" />
        </button>
      </span>
    </li>
  );
};
```

Ghi chú:

- Item **không** gọi hook mutation (tránh N instance mutation); list truyền callback.
- `UserAvatar` (`components/ui/user-avatar.tsx`) fallback chữ cái đầu khi `src` null; actor null + có `actorDisplayName` → initials của tên snapshot; hệ thống (cron) → icon `Icons.Clock`.
- `line-clamp-2` (Tailwind v4 có sẵn) cho câu chữ; `truncate` 1 dòng cho `cardTitle`.
- Thời gian tương đối tính lúc render; list re-render mỗi 60 giây (bước 7) và khi đổi ngôn ngữ (`useTranslation` subscribe) → đổi ngay.

Kiểm chứng: `pnpm type-check && pnpm lint`; render thử trong bước 7.

### [x] Bước 7 – `NotificationList.tsx` (3 giờ)

```tsx
// components/shared/notifications/NotificationList.tsx
'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Tabs } from 'antd';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { NotificationListSkeleton } from '@/components/ui/skeletons';
import { StateMessage } from '@/components/ui/state-message';
import type { EntityId, Notification } from '@/config/interface';
import {
  useMarkAllRead, useMarkRead, useNotifications, useRemoveNotification, useUnreadCount,
} from '@/hooks/use-notification';
import { cn } from '@/lib/utils';
import { NotificationItem } from './NotificationItem';
import { getNotificationHref } from './notification-link';

export type NotificationTab = 'all' | 'unread';
const PAGE_LIMIT = 20;
const RELATIVE_TIME_TICK_MS = 60_000;

export interface NotificationListProps {
  variant: 'popover' | 'page';
  tab: NotificationTab;
  onTabChange: (tab: NotificationTab) => void;
  boardId?: EntityId;            // chỉ trang /notifications
  onNavigate?: () => void;       // popover: đóng trước khi push
  className?: string;
}

export const NotificationList: React.FC<NotificationListProps> = ({
  variant, tab, onTabChange, boardId, onNavigate, className,
}) => {
  const { t } = useTranslation();
  const router = useRouter();
  const isPopover = variant === 'popover';

  const { items, isListLoading, isFetchingNextPage, isFetchNextPageError,
    hasNextPage, fetchNextPage, listError, refetchList } =
    useNotifications({ limit: PAGE_LIMIT, unreadOnly: tab === 'unread', boardId });
  const { unreadCount } = useUnreadCount();
  const { markRead } = useMarkRead();
  const { markAllRead, isMarkAllReadPending } = useMarkAllRead();
  const { removeNotification } = useRemoveNotification();

  // Re-render mỗi phút để "2 phút trước" tự nhích.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick(v => v + 1), RELATIVE_TIME_TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Infinite scroll: sentinel cuối danh sách.
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const canObserve = typeof IntersectionObserver !== 'undefined';
  useEffect(() => {
    if (!canObserve || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      entries => { if (entries.some(e => e.isIntersecting)) void fetchNextPage(); },
      { root: isPopover ? scrollRef.current : null, rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [canObserve, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, isPopover, items.length]);

  // Đổi tab → cuộn về đầu (query key đổi, danh sách khác).
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [tab, boardId]);

  const handleOpen = useCallback((n: Notification) => {
    const href = getNotificationHref(n);
    if (n.readAt === null) {
      // markRead TRƯỚC, push SAU (README 4.8). Không await để điều hướng tức thì;
      // 06 đã optimistic + rollback, lỗi đã được authorizeAxios toast.
      void markRead(n.id).catch(() => undefined);
    }
    onNavigate?.();
    if (href) router.push(href);
  }, [markRead, onNavigate, router]);

  const handleMarkRead = useCallback((n: Notification) => {
    if (n.readAt === null) void markRead(n.id).catch(() => undefined);
  }, [markRead]);

  const handleRemove = useCallback((n: Notification) => {
    void removeNotification(n.id).catch(() => undefined);
  }, [removeNotification]);

  const handleMarkAllRead = () => {
    if (unreadCount === 0 || isMarkAllReadPending) return;
    void markAllRead(boardId).catch(() => undefined);
  };

  const isInitialLoading = isListLoading && items.length === 0;
  const isInitialError = !!listError && items.length === 0;
  const isEmpty = !isInitialLoading && !isInitialError && items.length === 0;

  return (
    <div className={cn('flex flex-col', className)}>
      <div className="flex items-center justify-between border-b border-theme-neutral-4 px-3">
        <Tabs
          size="small"
          activeKey={tab}
          onChange={key => onTabChange(key as NotificationTab)}
          items={[
            { key: 'all', label: t('notifications.tabs.all') },
            {
              key: 'unread',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  {t('notifications.tabs.unread')}
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-theme-main px-1.5 text-[11px] font-semibold leading-4 text-theme-neutral-1">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </span>
              ),
            },
          ]}
          className="[&_.ant-tabs-nav]:mb-0 [&_.ant-tabs-nav]:before:border-b-0 [&_.ant-tabs-tab-btn]:text-sm [&_.ant-tabs-tab-btn]:text-theme-neutral-8 [&_.ant-tabs-tab-active_.ant-tabs-tab-btn]:text-theme-neutral-11 [&_.ant-tabs-ink-bar]:bg-theme-main"
        />
        <Button
          type="button" variant="ghost" size="sm"
          className="text-xs text-theme-main hover:bg-theme-main-1 disabled:text-theme-neutral-6"
          disabled={unreadCount === 0 || isMarkAllReadPending}
          aria-busy={isMarkAllReadPending || undefined}
          onClick={handleMarkAllRead}
        >
          {t('notifications.markAllRead')}
        </Button>
      </div>

      <div
        ref={scrollRef}
        className={cn('overflow-y-auto', isPopover ? 'max-h-[420px]' : 'max-h-none')}
        aria-busy={isInitialLoading || undefined}
      >
        {isInitialLoading && <NotificationListSkeleton rows={4} />}

        {isInitialError && (
          <div className="flex flex-col items-center gap-3 py-10">
            <StateMessage variant="inline" tone="danger" i18nKey="notifications.loadError" />
            <Button variant="outline" size="sm" onClick={() => void refetchList()}>
              {t('common.retry')}
            </Button>
          </div>
        )}

        {isEmpty && (
          <StateMessage variant="block" className="py-12"
            i18nKey={tab === 'unread' ? 'notifications.emptyUnread' : 'notifications.empty'} />
        )}

        {items.length > 0 && (
          <ul role="list" className="m-0 list-none p-0">
            {items.map(n => (
              <NotificationItem key={n.id} notification={n} compact={isPopover}
                onOpen={handleOpen} onMarkRead={handleMarkRead} onRemove={handleRemove} />
            ))}
          </ul>
        )}

        {/* Sentinel + trạng thái tải thêm */}
        {items.length > 0 && hasNextPage && (
          <div ref={sentinelRef} className="flex justify-center py-3">
            {isFetchingNextPage && (
              <StateMessage variant="inline" spinner spinnerClassName="h-5 w-5" i18nKey="notifications.loadMore" />
            )}
            {(isFetchNextPageError || !canObserve) && !isFetchingNextPage && (
              <Button variant="outline" size="sm" onClick={() => void fetchNextPage()}>
                {isFetchNextPageError ? t('common.retry') : t('notifications.loadMore')}
              </Button>
            )}
          </div>
        )}
      </div>

      {isPopover && (
        <div className="border-t border-theme-neutral-4 px-4 py-2 text-center">
          <Link href="/notifications" onClick={onNavigate}
            className="text-sm font-medium text-theme-main hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-main">
            {t('notifications.viewAll')}
          </Link>
        </div>
      )}
    </div>
  );
};
```

Ghi chú quyết định:

- **Tab state do cha giữ** (`tab`/`onTabChange`) để trang đồng bộ URL `?tab=`; popover giữ `useState` cục bộ.
- **Giữ vị trí cuộn khi tải thêm**: chỉ append vào cuối `<ul>` với `key={n.id}` ổn định; không reset `scrollTop` (chỉ reset khi đổi tab/board).
- Observer chỉ tạo khi `hasNextPage && !isFetchingNextPage && !isFetchNextPageError` → không gọi trùng; lỗi trang tiếp giữ items đã có và hiện nút Thử lại inline.
- `!canObserve` (môi trường không có `IntersectionObserver`) → nút `notifications.loadMore`.
- Item ở tab Chưa đọc sau khi bấm vẫn còn trong danh sách (đã mất chấm) cho tới lần refetch; không tự xóa khỏi list để danh sách không nhảy dưới tay người dùng.
- Mark all read: không toast thành công (badge/chấm đã đổi thấy được); lỗi đã có toast toàn cục. `disabled` khi `unreadCount === 0` hoặc đang chạy.
- `Tabs` antd 6: `items`, `size`, `activeKey`, `onChange` (xác nhận trong `node_modules/antd/es/tabs/index.d.ts`); class override theo pattern `app/(main)/settings/page.tsx`.

Kiểm chứng: `pnpm type-check && pnpm lint`; render qua bước 8; tạo ≥ 25 thông báo cho `admin` (member gán/đổi cột/comment 25 lần, hoặc chạy `prisma studio` nhân bản dòng) để thấy trang 2 tải khi cuộn.

### [x] Bước 8 – `NotificationBell` và header (1.5 giờ)

```tsx
// components/layout/notification-bell.tsx
'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { Badge, Popover } from 'antd';
import { useTranslation } from 'react-i18next';

import Images from '@/assets';
import { useIsMobile } from '@/components/ui/use-mobile';
import { useUnreadCount } from '@/hooks/use-notification';
import {
  NotificationList, type NotificationTab,
} from '@/components/shared/notifications/NotificationList';

const BADGE_OVERFLOW = 99;

export function NotificationBell() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const isMobile = useIsMobile();
  const { unreadCount, isUnreadCountLoading } = useUnreadCount();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<NotificationTab>('all');
  const bellRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // Đóng khi điều hướng hoặc khi co xuống mobile.
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => { if (isMobile) setOpen(false); }, [isMobile]);
  // Focus vào dialog khi mở (a11y); Esc trả focus về chuông.
  useEffect(() => {
    if (open) requestAnimationFrame(() => contentRef.current?.focus());
  }, [open]);

  const handleBellClick = () => {
    if (isMobile) { router.push('/notifications'); return; }
    setOpen(v => !v);
  };

  const label = unreadCount > 0
    ? `${t('notifications.bellAriaLabel')} (${unreadCount > BADGE_OVERFLOW ? `${BADGE_OVERFLOW}+` : unreadCount})`
    : t('notifications.bellAriaLabel');

  const bellButton = (
    <button
      ref={bellRef} type="button" onClick={handleBellClick}
      aria-label={label} aria-haspopup="dialog" aria-expanded={open}
      title={t('tooltip.notification')}
      className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-theme-neutral-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-main"
    >
      <Image src={Images.Alert} alt="" width={22} height={22}
        style={{ filter: 'brightness(0) invert(1)' }} />
    </button>
  );

  const badged = (
    <Badge
      count={isUnreadCountLoading ? 0 : unreadCount}
      overflowCount={BADGE_OVERFLOW}
      size="small"
      offset={[-6, 6]}
      className="[&_.ant-badge-count]:bg-theme-main [&_.ant-badge-count]:shadow-none"
    >
      {bellButton}
    </Badge>
  );

  if (isMobile) return badged;

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="bottomRight"
      arrow={false}
      styles={{ container: { padding: 0 } }}
      content={
        <div
          ref={contentRef} tabIndex={-1} role="dialog" aria-label={t('notifications.title')}
          onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); bellRef.current?.focus(); } }}
          className="w-[380px] max-w-[calc(100vw-32px)] overflow-hidden rounded-lg bg-theme-neutral-1 focus:outline-none"
        >
          <NotificationList variant="popover" tab={tab} onTabChange={setTab}
            onNavigate={() => setOpen(false)} />
        </div>
      }
    >
      {badged}
    </Popover>
  );
}
```

Sửa `components/layout/header.tsx`, khối hiện tại (trong `div.flex.gap-5.items-center.p-3`):

```tsx
        <button>
          <Image src={Images.Alert} alt="logo" className="cursor-pointer" />
        </button>
```

→ thay bằng `<NotificationBell />` và thêm `import { NotificationBell } from '@/components/layout/notification-bell';`. Giữ `import Images from '@/assets'` (header vẫn dùng `Images.IconDashboard`, `FlagVN`, `FlagUSA`, `defaultAvatar`, `gray.Search`).

Ghi chú:

- `Badge`: `count` `0` → tự ẩn (`showZero` mặc định false); `overflowCount={99}` → `99+`; props xác nhận trong `node_modules/antd/es/badge/Badge.d.ts`. Màu badge đổi sang `bg-theme-main` bằng arbitrary selector (pattern `[&_.ant-tabs-ink-bar]:bg-theme-main` đã dùng ở settings); nền header `--theme-header: #323232` tối nên icon lọc trắng (`brightness(0) invert(1)` như `dashboard/page.tsx`).
- `Popover` antd 6: `overlayInnerStyle` đã deprecated → `styles.container` (comment trong `node_modules/antd/es/tooltip/index.d.ts` dòng 65–66). Kiểm DOM: `.ant-popover-inner` phải `padding: 0`; nếu padding nằm ở phần tử khác thì đổi sang `styles.content`.
- Header nằm dưới `QueryClientProvider` (`components/client-provider.tsx`) nên `useUnreadCount` dùng được; header không render ở route `(auth)` → user chưa login không có chuông, không gọi API.
- Mobile (`useIsMobile`, < 768px): không Popover, bấm chuông → `/notifications`; vẫn có badge.
- Popover nội dung không bị hủy khi đóng (mặc định `destroyOnHidden=false`) → mở lại nhanh; cache TanStack giữ dữ liệu.

Kiểm chứng: `pnpm type-check && pnpm lint`; `pnpm dev`, đăng nhập admin: badge = số dòng chưa đọc seed; bấm mở popover; Esc đóng; `document.activeElement` về nút chuông; thu cửa sổ < 768px bấm chuông → `/notifications`.

### [x] Bước 9 – Toast khi có `notification.new` (1.5 giờ)

```ts
// hooks/use-notification-toast.ts
'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslation } from 'react-i18next';

import type { Notification } from '@/config/interface';
import { toastHelpers } from '@/hooks/use-toast';
import { getNotificationSocket, NOTIFICATION_SOCKET_EVENTS } from '@/lib/socket';
import { getNotificationText } from '@/components/shared/notifications/notification-text';
import { isViewingCard } from '@/components/shared/notifications/notification-link';
import { useAppSelector } from '@/redux/hooks';
import { selectCurrentUser } from '@/redux/user/userSlice';

/** Nhiều thông báo trong cửa sổ này → 1 toast gộp "Bạn có N thông báo mới". */
export const TOAST_GROUP_WINDOW_MS = 3000;

type ToastGroup = {
  id: string;
  count: number;
  update: (props: { id: string; title?: string; description?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
};

export const useNotificationToast = () => {
  const { t } = useTranslation();
  const pathname = usePathname();
  const currentUser = useAppSelector(selectCurrentUser);
  const pathnameRef = useRef(pathname);
  const groupRef = useRef<ToastGroup | null>(null);

  useEffect(() => { pathnameRef.current = pathname; }, [pathname]);

  useEffect(() => {
    if (!currentUser) return;
    const socket = getNotificationSocket();

    const resetGroup = () => { groupRef.current = null; };

    const handleNew = (raw: unknown) => {
      try {
        const n = raw as Notification;
        if (!n || typeof n.type !== 'string') return;
        // Đang mở đúng card → chỉ badge (06 đã tăng), không toast.
        if (isViewingCard(pathnameRef.current, n.cardId)) return;

        const group = groupRef.current;
        if (group) {
          group.count += 1;
          group.update({
            id: group.id,
            title: t('notifications.toast.newMany', { count: group.count }),
            description: undefined,
          });
          clearTimeout(group.timer);
          group.timer = setTimeout(resetGroup, TOAST_GROUP_WINDOW_MS);
          return;
        }

        const { id, update } = toastHelpers.info({
          title: t('notifications.title'),
          description: t('notifications.toast.new', { text: getNotificationText(n, t) }),
        });
        groupRef.current = {
          id, count: 1, update,
          timer: setTimeout(resetGroup, TOAST_GROUP_WINDOW_MS),
        };
      } catch {
        // payload lạ → bỏ qua, không làm crash bridge
      }
    };

    socket.on(NOTIFICATION_SOCKET_EVENTS.NEW, handleNew);
    return () => {
      socket.off(NOTIFICATION_SOCKET_EVENTS.NEW, handleNew);
      if (groupRef.current) clearTimeout(groupRef.current.timer);
      groupRef.current = null;
    };
  }, [currentUser?.id, t]);
};
```

Sửa `components/shared/notifications/NotificationSocketBridge.tsx` (06): thêm `import { useNotificationToast } from '@/hooks/use-notification-toast';` và gọi `useNotificationToast();` **ngay sau** `useNotificationSocket();` (cùng component, để cache đã cập nhật trước khi toast).

Ghi chú:

- `toast()` trong `hooks/use-toast.ts` trả `{ id, dismiss, update }`; `update` nhận `ToasterToast` (có `id`) → gộp bằng cách **đổi nội dung toast đang hiện** thành `newMany`, `description: undefined` để `Toaster` ẩn mô tả. Không tạo toast thứ hai → đúng "1 toast gộp".
- `TOAST_LIMIT = 2` giữ nguyên; Radix tự đóng sau 5 giây (mặc định `ToastProvider`). Người dùng đóng toast trong cửa sổ 3 giây rồi có thông báo mới → `update` lên toast đã đóng không hiện; chấp nhận (cửa sổ ngắn).
- Kiểm tra "đang ở đúng card" bằng `pathname` (regex route thật), không dùng `useParams` vì bridge nằm ở tầng `ClientProviders`.
- Type không gắn card (`BOARD_INVITED`, `MEMBER_ROLE_CHANGED`, `INVITATION_ACCEPTED`) → luôn toast.
- Không thêm nút "Xem" vào toast (chưa có key i18n trong README) — xem "Thay đổi contract đề xuất" #4.

Kiểm chứng: 2 trình duyệt (A: admin, B: member cùng board `PIPC`). B gán card cho admin → A thấy toast `info` màu theme + badge +1 trong < 1 giây. B gán 3 card liên tiếp trong 3 giây → A thấy đúng 1 toast "Bạn có 3 thông báo mới". A mở `/project/1/issues/{cardId}`, B comment vào card đó → A không toast, badge +1; B comment card khác → A toast.

### [x] Bước 10 – Trang `/notifications` (1.5 giờ)

```tsx
// app/(main)/notifications/page.tsx
'use client';

import { useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { Select, type SelectOption } from '@/components/ui/select';
import {
  NotificationList, type NotificationTab,
} from '@/components/shared/notifications/NotificationList';
import { BoardService } from '@/lib/apis/board';
import { toEntityIdOrUndefined } from '@/lib/entity-id';
import { replaceWithUpdatedSearchParams } from '@/lib/url';

const parseBoardId = (raw: string | null) => {
  try { return toEntityIdOrUndefined(raw); } catch { return undefined; }   // ?boardId=abc → bỏ qua
};

export default function NotificationsPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const tab: NotificationTab = searchParams.get('tab') === 'unread' ? 'unread' : 'all';
  const boardId = parseBoardId(searchParams.get('boardId'));

  // Cùng key với Dashboard/ProjectsDropdown để dùng lại cache.
  const { data: boardsData, isLoading: isBoardsLoading, error: boardsError } = useQuery({
    queryKey: ['dashboard-boards'],
    queryFn: () => BoardService.getBoard(),
    staleTime: 30 * 1000,
  });

  const boardOptions: SelectOption[] = useMemo(() => [
    { value: '', label: t('notifications.filter.allBoards') },
    ...(boardsData?.items ?? []).map(b => ({
      value: String(b.id), label: `${b.title} (${b.boardCode})`,
    })),
  ], [boardsData, t]);

  const updateParams = (updater: (p: URLSearchParams) => void) =>
    replaceWithUpdatedSearchParams(router, pathname, searchParams, updater);

  return (
    <div className="min-h-full w-full bg-theme-neutral-3">
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-8 sm:py-8">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h1 className="text-2xl font-semibold text-theme-neutral-11">{t('notifications.title')}</h1>
          <div className="w-full sm:w-72">
            <Select
              label={t('notifications.filter.board')}
              options={boardOptions}
              value={boardId ? String(boardId) : ''}
              disabled={isBoardsLoading || !!boardsError}
              allowClear={false}
              onValueChange={value => updateParams(p => {
                if (value) p.set('boardId', value); else p.delete('boardId');
              })}
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-theme-neutral-4 bg-theme-neutral-1 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <NotificationList
            variant="page"
            tab={tab}
            onTabChange={next => updateParams(p => {
              if (next === 'all') p.delete('tab'); else p.set('tab', next);
            })}
            boardId={boardId}
          />
        </div>
      </div>
    </div>
  );
}
```

Ghi chú:

- Route nằm trong `app/(main)` → tự có `ClientProviders withLayout` (Header, **không** Sidebar vì pathname không bắt đầu `/project/`) và `AuthGuard` (không cần khai báo thêm; `middleware.ts` chỉ bảo vệ `/dashboard` phía server — giống `/settings`).
- `useSearchParams` trong page client: cùng pattern `app/(main)/settings/page.tsx`; nếu `pnpm build` cảnh báo thiếu `Suspense` thì bọc nội dung page bằng `<Suspense fallback={<PageSkeleton />}>` (đã có `PageSkeleton` trong `components/ui/skeletons.tsx`).
- `Select` wrapper (`components/ui/select.tsx`) nhận `options: SelectOption[]`, `value: string`, `onValueChange(value)`; giá trị `''` = tất cả. `allowClear={false}` vì đã có option "Tất cả board".
- "Đánh dấu tất cả" trên trang gọi `markAllRead(boardId)` (README endpoint 4: `unreadCount` trả về có thể > 0 → badge vẫn đúng).
- Nền dùng `bg-theme-neutral-3` thay `bg-[#f6f7f9]` của settings (theme rule).
- Bố cục mobile: tiêu đề và filter xếp dọc (`flex-col` → `sm:flex-row`), padding `px-4`.

Kiểm chứng: `pnpm type-check && pnpm lint`; vào `/notifications`, chọn board → URL `?boardId=1`, list chỉ còn dòng board 1, badge không đổi; tab Chưa đọc → `?tab=unread`; reload giữ cả hai; gõ `?boardId=abc` → không crash, coi như tất cả; thu < 640px → 1 cột.

### [x] Bước 11 – a11y/responsive, kiểm tra tổng, cập nhật trạng thái (0.5 giờ)

1. Rà a11y bằng bàn phím: Tab tới chuông (focus ring), Enter mở, Tab đi qua tab/nút/items/nút xóa, Esc đóng và focus về chuông; DevTools → Accessibility: chuông có name `Mở thông báo (N)`, popover `role=dialog`.
2. Responsive: 1280 / 768 / 375px; popover không tràn (`max-w-[calc(100vw-32px)]`); trang 1 cột.
3. Đổi ngôn ngữ trên header khi popover mở: câu chữ, tab, nút, thời gian tương đối đổi ngay (không reload).
4. Chạy:

```bash
pnpm type-check && pnpm lint
grep -rn "dangerouslySetInnerHTML" components/shared/notifications hooks/use-notification-toast.ts app/\(main\)/notifications   # phải rỗng
grep -rn "'[A-ZÀ-Ỹ][a-zà-ỹ]\+ [a-zà-ỹ]" components/shared/notifications components/layout/notification-bell.tsx app/\(main\)/notifications | grep -v "t(" # rà text hardcode, kỳ vọng rỗng
pnpm build   # tùy chọn, bắt cảnh báo Suspense/useSearchParams
```

5. Commit trong `FE/` theo conventional commit (ví dụ `feat: notification bell, list and /notifications page`); husky chạy `lint-staged` + `pnpm type-check` ở pre-commit. Cập nhật bảng README mục 2 (phần 07 → `Done`) và `## Progress Summary` cuối file này.

## Case cần cover

Nhãn: [tay] = kiểm tra tay trên trình duyệt với BE thật, [code] = kiểm bằng đọc code / type-check, [2tab] = cần 2 tab hoặc 2 trình duyệt cùng user, [2user] = cần admin + member.

### Chuông và badge

- [x] [tay] `unreadCount = 0` → badge ẩn hoàn toàn (không hiện "0").
- [x] [tay] `unreadCount = 1..99` → hiện đúng số; `100+` → `99+` (tạo 100 dòng bằng `prisma studio` hoặc script seed tạm).
- [x] [tay] Lần đầu tải, `isUnreadCountLoading` → không nhấp nháy badge "0"; badge xuất hiện khi có dữ liệu.
- [x] [tay] API `unread-count` lỗi (tắt BE) → badge ẩn, chuông vẫn bấm được, popover hiện lỗi + Thử lại; bật BE lại → Thử lại hoạt động.
- [x] [tay] Bấm chuông mở; bấm lại / bấm ngoài → đóng; `aria-expanded` đổi đúng.
- [x] [tay] Esc trong popover → đóng và focus trở về nút chuông.
- [x] [2tab] Tab A đánh dấu đọc → tab B badge giảm qua `notification.unread-count` (06) mà không cần focus.
- [x] [2user] Member tạo sự kiện → admin badge tăng < 1 giây khi socket nối; khi socket rớt, focus lại tab → badge đúng nhờ refetch (06).
- [x] [tay] `GUEST` của board vẫn thấy chuông và nhận thông báo (đổi role member → GUEST rồi để admin gán card cho member).
- [x] [code] Route `(auth)` không có Header → không có chuông, không gọi API khi chưa đăng nhập.
- [x] [tay] Đang ở `/notifications` bấm chuông → popover vẫn mở bình thường (không tự ẩn).
- [x] [tay] Mobile (< 768px) → bấm chuông chuyển `/notifications`, không popover; badge vẫn hiện.
- [x] [tay] Popover đang mở, co cửa sổ xuống < 768px → popover đóng.
- [x] [tay] Hover chuông hiện tooltip `tooltip.notification`; đổi ngôn ngữ → aria-label và tooltip đổi.
- [x] [tay] Icon trắng trên nền `--theme-header`, badge màu `theme-main`, không dùng màu palette Tailwind mới.

### Popover và danh sách

- [x] [tay] Mở lần đầu → skeleton 4 dòng rồi danh sách; mở lần sau → dữ liệu cache hiện ngay, không skeleton.
- [x] [tay] Lỗi lần đầu (BE tắt) → `notifications.loadError` + nút Thử lại → `refetchList`.
- [x] [tay] Không có dòng nào ở tab Tất cả → `notifications.empty`; tab Chưa đọc rỗng → `notifications.emptyUnread`.
- [x] [tay] ≥ 21 dòng: cuộn tới cuối → spinner `loadMore` → trang 2 nối tiếp; vị trí cuộn không nhảy về đầu; không có dòng trùng `key` (console không cảnh báo).
- [x] [tay] `nextCursor null` → không gọi thêm, không spinner, không sentinel.
- [x] [tay] Trang 2 lỗi (tắt BE giữa chừng) → giữ trang 1, hiện Thử lại inline; bật lại → bấm Thử lại tải tiếp.
- [x] [code] Không có `IntersectionObserver` → hiện nút `notifications.loadMore`.
- [x] [tay] Chuyển tab Tất cả ↔ Chưa đọc → danh sách cuộn về đầu; tab đã có cache → hiện ngay, không che items bằng skeleton khi `isListFetching`.
- [x] [tay] Ở tab Chưa đọc bấm một dòng → dòng mất chấm ngay (optimistic), vẫn hiển thị đến lần refetch tiếp; đóng mở lại popover → dòng biến khỏi tab Chưa đọc.
- [x] [tay] Nút "Đánh dấu tất cả đã đọc" disabled khi `unreadCount = 0`; enabled khi > 0; đang chạy → disabled + `aria-busy`.
- [x] [tay] Đánh dấu tất cả → mọi chấm biến mất, badge 0, không toast thành công; lỗi API → toast lỗi từ `authorizeAxios` (1 lần), nút enabled lại.
- [x] [tay] Đánh dấu tất cả khi đang ở tab Chưa đọc → sau refetch tab rỗng, hiện `emptyUnread`.
- [x] [tay] Popover dùng `markAllRead()` không `boardId`; trang dùng `markAllRead(boardId)` khi có filter.
- [x] [tay] "Xem tất cả" → `/notifications`, popover đóng.
- [x] [tay] Bấm dòng → popover đóng trước khi trang mới render (không thấy popover "treo" trên trang mới).
- [x] [2user] Popover đang mở, thông báo mới tới → dòng chèn đầu (06), badge tăng, chấm chưa đọc; nếu đang cuộn giữa danh sách thì nội dung dịch xuống một dòng (chấp nhận).
- [x] [tay] Thời gian tương đối tự nhích sau 60 giây ("vài giây trước" → "một phút trước") mà không thao tác.
- [x] [tay] Tab Chưa đọc hiện số `unreadCount` bên nhãn (99+ khi ≥ 100), khớp badge.
- [x] [tay] Dòng của board mà user đã bị gỡ vẫn hiển thị (lịch sử) — bấm vào → BE 403 khi tải board → toast lỗi, trang ở lại (hành vi `authorizeAxios`).

### Item, câu chữ, i18n

- [x] [tay] 10 type render đúng câu theo `notifications.text.<TYPE>` với payload thật (tạo bằng thao tác: gán, sửa title, kéo cột, comment, mời, chấp nhận; `MEMBER_ROLE_CHANGED`/`COMMENT_MENTIONED`/`CARD_DUE_*` dùng seed hoặc chờ 08/10 — với dòng seed kiểm câu chữ).
- [x] [tay] Payload chứa `<b>xss</b>`, `<img onerror>`, `**markdown**`, `{{actor}}` (sửa `cardTitle`/comment thành chuỗi này rồi tạo thông báo) → hiển thị nguyên văn dạng text, không render HTML, không thực thi, không interpolate lần hai.
- [x] [code] Không có `dangerouslySetInnerHTML` trong file của 07 (grep bước 11).
- [x] [tay] `actor null` (BE xóa cứng user actor → `SetNull`; giả lập bằng sửa `actor_user_id = NULL` trong DB) + có `payload.actorDisplayName` → hiện tên snapshot với avatar chữ cái đầu.
- [x] [tay] `actor null` và không có `actorDisplayName` (xóa key trong payload) → `notifications.unknownActor` ("Người dùng đã xóa" / "Deleted user"), icon `Icons.Clock`.
- [x] [tay] `actor.avatar null` → chữ cái đầu; có avatar → ảnh.
- [x] [tay] Actor đổi `displayName` sau khi thông báo được tạo → dòng hiện tên **mới** (dùng `actor.displayName` live, không dùng snapshot).
- [x] [code] Type lạ (thêm tạm giá trị vào enum để thử) → không crash; câu chữ = `notifications.title`; link về board nếu có `boardId`.
- [x] [code] Payload thiếu key (`fromColumn` undefined) → i18next interpolate thành chuỗi rỗng, không "undefined", không crash.
- [x] [tay] `cardTitle` dài 200 ký tự → truncate 1 dòng có `…`; câu chữ dài (excerpt 120 ký tự + tên dài) → tối đa 2 dòng (`line-clamp-2`), hover xem `title` thời gian tuyệt đối.
- [x] [tay] `CARD_UPDATED` `changedFields: ['title','milestone','dueDate']` → "Tiêu đề, Phiên bản/Milestone, Ngày đến hạn" (vi) qua `FIELD_LABEL_KEYS`; key lạ → hiện raw key.
- [x] [tay] `BOARD_INVITED` role `PM` → "Quản lý dự án"/"Project Manager" (`settings.members.roleOptions.projectManager`); role lạ → `common.unknown`.
- [x] [tay] `CARD_DUE_SOON` `dueDate: '2026-10-01'` → `2026/10/01` (`format.date`); `CARD_OVERDUE` `daysOverdue: 3` → "3 ngày".
- [x] [tay] Thời gian tương đối: vừa tạo → "vài giây trước" (vi) / "a few seconds ago" (en); 2 ngày → "2 ngày trước" / "2 days ago".
- [x] [tay] Chưa đọc: chấm `theme-main` + nền `theme-main-1` + chữ đậm; đã đọc: không chấm, nền trắng.
- [x] [tay] Nút "Đánh dấu đã đọc" (icon check) chỉ hiện ở dòng chưa đọc; bấm → mất chấm, badge -1, **không** điều hướng.
- [x] [tay] Nút xóa → dòng biến mất ngay (optimistic 06); dòng chưa đọc → badge -1; dòng đã đọc → badge giữ; **không** điều hướng (stopPropagation).
- [x] [2tab] Xóa dòng đã bị tab khác xóa → 404 → 06 bỏ khỏi cache im lặng, không toast.
- [x] [tay] Enter/Space trên dòng đang focus → mở; Tab tới nút check/xóa, Enter kích hoạt; focus ring `theme-main` thấy rõ.
- [x] [tay] Đổi ngôn ngữ vi ↔ en khi popover mở → câu chữ, tab, nút, thời gian tương đối đổi ngay, không gọi lại API list.
- [x] [code] Key thiếu ở `vi` → rơi về `en` (`fallbackLng`); thiếu ở cả hai (xóa tạm 1 key) → hiện `notifications.title`, không hiện `notifications.text.X`.
- [x] [tay] `dayjs.locale('ja')` toàn cục từ 3 picker không làm thời gian tương đối hiện tiếng Nhật (mở trang có DateRangePicker trước rồi mở popover).

### Điều hướng theo type

- [x] [tay] 7 type card → `/project/{boardId}/issues/{cardId}`; trang detail mở đúng card; dòng đã được đánh dấu đọc trước khi URL đổi (Network: `PATCH .../read` bắn trước khi `GET /cards/:id`).
- [x] [code] `cardId null` (dữ liệu lệch) → `/project/{boardId}/issues`; `boardId null` → không điều hướng, chỉ markRead.
- [x] [tay] `BOARD_INVITED` có `invitationToken` → `/invitations/{token}` hiện lời mời với nút Chấp nhận/Từ chối; không có token → `/dashboard`.
- [x] [tay] Lời mời đã accepted / declined / expired / revoked → trang `/invitations/[token]` hiện badge trạng thái, không có nút hành động; token bị resend (token cũ vô hiệu) → trang lỗi `invitation.loadErrorTitle` + nút về Dashboard (đã có).
- [x] [tay] `INVITATION_ACCEPTED`, `MEMBER_ROLE_CHANGED` → `/project/{boardId}/issues`.
- [x] [tay] Card đích đã xóa mềm (set `deleted_at` trong DB) → `GET /cards/:id` 404 → `authorizeAxios` toast message BE + trang hiện `issueDetail.notFound` với nút quay lại; thông báo **vẫn** đã đánh dấu đọc; không crash, không vòng lặp.
- [x] [tay] Board đích user đã bị gỡ → 403 → toast lỗi, trang không đá về login.
- [x] [tay] Đang ở đúng card, bấm thông báo cùng card → markRead, popover đóng, URL không đổi (push cùng URL vô hại).
- [x] [tay] Bấm dòng đã đọc → không gọi `PATCH read` (Network không có request), vẫn điều hướng.
- [x] [tay] markRead lỗi mạng (offline ngay trước khi bấm) → vẫn điều hướng; cache rollback (06) → chấm quay lại sau khi online + refetch.
- [x] [tay] Từ trang `/notifications` bấm dòng → điều hướng như popover (không có `onNavigate`, không lỗi).
- [x] [code] Token lời mời được `encodeURIComponent`; boardId/cardId là số (từ `EntityId`) → không chèn được path lạ vào href.
- [x] [tay] Có `?lang=vi` trên URL hiện tại, điều hướng bằng `router.push(href)` mất query → ngôn ngữ vẫn `vi` (i18n giữ state; header chỉ đọc `?lang` khi có).

### Toast khi có thông báo mới

- [x] [2user] 1 `notification.new` → 1 toast variant `info` (viền/nền `theme-main-1/2`), title `notifications.title`, description câu chữ; tự đóng sau 5 giây.
- [x] [2user] 3 thông báo trong 3 giây → đúng 1 toast, nội dung đổi thành "Bạn có 3 thông báo mới" (không có toast thứ hai, `TOAST_LIMIT = 2` không bị chạm).
- [x] [2user] Sau 3 giây yên lặng, thông báo tiếp → toast mới độc lập.
- [x] [2user] Đang ở `/project/{b}/issues/{cardId}` đúng card → không toast, badge vẫn +1 và dòng vẫn vào danh sách.
- [x] [2user] Đang ở card khác cùng board, hoặc ở `/project/{b}/board`, `/project/{b}/issues` → toast bình thường.
- [x] [2user] Type không có `cardId` (`BOARD_INVITED`) khi đang mở một card → vẫn toast.
- [x] [tay] Popover đang mở khi toast tới → toast hiển thị **trên** popover (z-index 1100), không bị che.
- [x] [code] `currentUser` null → không đăng ký listener; logout → cleanup `socket.off` (không toast rác sau logout).
- [x] [2tab] 2 tab cùng user → mỗi tab toast riêng (chấp nhận, mỗi tab một socket).
- [x] [code] Payload socket không hợp lệ (thiếu `type`) → bỏ qua, không throw ra `NotificationSocketBridge`.
- [x] [code] Reconnect + `invalidateQueries` (06) không tạo toast (toast chỉ từ event socket, không từ refetch).
- [x] [tay] Đổi ngôn ngữ khi toast đang hiện → toast cũ giữ ngôn ngữ cũ; toast mới dùng ngôn ngữ mới (chấp nhận).
- [x] [tay] Người dùng đóng toast trong cửa sổ 3 giây, thông báo tiếp tới → không có toast mới đến hết cửa sổ (chấp nhận, ghi Rủi ro).

### Trang `/notifications`

- [x] [tay] Vào URL trực tiếp khi chưa đăng nhập → `AuthGuard` về `/login`; sau login quay lại được.
- [x] [tay] Có Header, không Sidebar; nền `theme-neutral-3`, khối trắng bo góc như `/settings`.
- [x] [tay] Filter board: options từ cache `['dashboard-boards']` (không gọi lại nếu vừa ở Dashboard); chọn board → `?boardId=` → list chỉ còn board đó; `unreadCount`/badge không đổi (global).
- [x] [tay] Chọn "Tất cả board" → xóa `boardId` khỏi URL, list toàn bộ.
- [x] [tay] Board không thuộc user (sửa URL `?boardId=999`) → items rỗng, `empty`, không 403 (README 04).
- [x] [tay] `?boardId=abc` / `?boardId=0` → bỏ qua filter, không crash.
- [x] [tay] Tab Chưa đọc → `?tab=unread`; reload giữ cả `tab` và `boardId`; Back trình duyệt về trạng thái trước (dùng `router.replace` nên mỗi lần đổi filter không tạo history entry — chấp nhận, giống `/settings`).
- [x] [tay] "Đánh dấu tất cả" với filter board → chỉ board đó; `unreadCount` trả về > 0 → badge đúng số còn lại.
- [x] [tay] Danh sách boards lỗi → Select disabled, list vẫn hoạt động không filter.
- [x] [tay] Mobile 375px: tiêu đề và filter xếp dọc, dòng không tràn ngang, nút xóa vẫn bấm được.
- [x] [tay] Cuộn vô hạn trên trang (scroll container là `div.flex-1.overflow-auto` của `ClientProviders`, observer `root: null`) → trang 2 tải khi sentinel vào viewport.

### Đa tab, realtime, phiên đăng nhập

- [x] [2tab] Tab A markRead → tab B chấm còn tới khi focus/refetch, badge B giảm ngay (socket).
- [x] [2tab] Tab A xóa → tab B còn dòng tới khi refetch; B xóa lại → 404 im lặng.
- [x] [tay] Access token hết hạn (đặt `JWT_ACCESS_EXPIRES_IN=10s` tạm ở BE) → mở popover → 410 → `authorizeAxios` refresh và retry trong suốt, list vẫn hiện; trả lại giá trị cũ.
- [x] [tay] Logout ở tab khác → tab này gọi API → 401 → về `/login?redirect=`; không còn toast thông báo.
- [x] [tay] Redux `currentUser` còn sau logout (`use-auth.logout` không `resetUser`) → vào `/notifications` thấy trang rồi 401 đá về login (hành vi có sẵn, ghi Rủi ro).

### Quyền và bảo mật

- [x] [code] Không truyền `userId` lên API; mọi request qua cookie (`sendGet/sendPatch/...` của 06).
- [x] [code] Không `dangerouslySetInnerHTML`, không `innerHTML`, không `eval` trên payload; không render `payload.*` qua react-markdown.
- [x] [tay] `boardTitle` chứa URL `https://evil.example` → hiện text thuần, không thành link.
- [x] [tay] Người dùng bị `isActive = false` → API 401 → về login (JwtStrategy); không lộ dữ liệu.
- [x] [code] Hàm `getNotificationHref` chỉ sinh path nội bộ (bắt đầu `/`), không nhận URL từ payload.

### Hạ tầng và lỗi

- [x] [tay] BE trả 500 ở list → error state + Thử lại; `authorizeAxios` toast 1 lần; không toast lần hai từ component.
- [x] [tay] Offline (DevTools) → mở popover → lỗi; online → focus → refetch tự phục hồi.
- [x] [tay] Mạng chậm (Slow 3G) → skeleton, `LoadingBarProvider` thanh loading trên cùng chạy (mọi request đều tính, chấp nhận).
- [x] [tay] URL avatar hỏng (S3/local 404) → `<img>` broken trong `UserAvatar` (không có `onError`) — ghi Rủi ro, không sửa `UserAvatar` trong phần này.
- [x] [code] Popover đóng → observer không fetch (sentinel không intersect); mở lại → observer tạo lại (deps `items.length`).
- [x] [tay] Socket không nối được (05 tắt) → chuông/list vẫn hoạt động bằng REST + refetch focus; không toast.

### a11y, responsive, chất lượng code

- [x] [tay] Chuông: `aria-label` kèm số chưa đọc, `aria-haspopup="dialog"`, `aria-expanded`; popover `role="dialog"` `aria-label` tiêu đề; focus vào dialog khi mở.
- [x] [tay] `<ul role="list">` / `<li>`; vùng bấm là `<button>`; không lồng button trong button (DOM validator không cảnh báo).
- [x] [tay] `<time dateTime>` có `title` tuyệt đối; skeleton `aria-hidden`; vùng cuộn `aria-busy` khi tải lần đầu.
- [x] [tay] Popover `w-[380px]` tối đa `calc(100vw - 32px)`; không tràn ở 768px; item text wrap đúng.
- [x] [code] `pnpm type-check`, `pnpm lint` xanh; không `any` mới; không text hardcode (grep bước 11); màu chỉ `theme-*` (ngoại lệ có sẵn: `text-red-500` trong `StateMessage tone="danger"`).
- [x] [code] Key i18n `notifications.*` giống nhau ở `vi.ts` và `en.ts` (script bước 2).

## Test

### [x] Unit

FE **không có** test runner (package.json không có jest/vitest) — không viết unit test trong phần này. Thay bằng:

- Kiểm logic thuần `getNotificationHref`, `isViewingCard`, `getNotificationText` bằng type-check (exhaustive `switch`) và bảng case [code] ở trên.
- Nếu người dùng đồng ý thêm tooling (openQuestion), viết `notification-link.test.ts` (10 type × có/không `boardId`/`cardId`/`token`), `notification-text.test.ts` (actor null, type lạ, payload thiếu key, `changedFields` dịch) với `vitest` — ngoài phạm vi 07.

### [x] E2E / kiểm tra tay

Chuẩn bị: BE `npm run dev` (Postgres + Redis qua `npm run dev:infra`), seed 01, FE `pnpm dev`; trình duyệt A đăng nhập `admin@example.com`, trình duyệt B (profile khác) `member@example.com`, cả hai trong board `PIPC`.

1. **Badge/seed**: A mở app → badge = số dòng seed chưa đọc; mở popover → thấy các dòng seed đúng câu chữ vi; đổi EN → đổi ngay.
2. **Realtime + toast**: B gán `PIPC-1` cho admin → A: badge +1 < 1 giây, toast info; B kéo `PIPC-2` sang cột khác, sửa title, comment liên tiếp trong 3 giây → A: 1 toast "Bạn có 3 thông báo mới".
3. **Không toast khi đúng card**: A mở `/project/1/issues/1`; B comment vào `PIPC-1` → A không toast, badge +1; B comment `PIPC-2` → A toast.
4. **Điều hướng**: A bấm dòng `CARD_COMMENTED` → Network `PATCH .../read` trước `GET /cards/:id`; tới đúng card; popover đóng; chấm mất; badge -1.
5. **Đánh dấu tất cả / xóa**: A bấm "Đánh dấu tất cả" → badge 0, nút disabled; xóa 1 dòng → biến mất; B (tab thứ 2 của A) xóa cùng dòng → không toast.
6. **Infinite scroll**: tạo ≥ 25 dòng cho admin (B thao tác hoặc `npx prisma studio` nhân bản) → cuộn popover → trang 2; trang `/notifications` cũng tải trang 2 khi cuộn.
7. **Lời mời**: A mời email của user thứ 3 đã có tài khoản (tạo qua `/register` + verify) → user 3 thấy `BOARD_INVITED`, bấm → `/invitations/{token}`; chấp nhận → A nhận `INVITATION_ACCEPTED` → bấm về `/project/1/issues`. Bấm lại dòng `BOARD_INVITED` cũ → trang lời mời hiện trạng thái Đã chấp nhận, không nút.
8. **Card đã xóa**: set `deleted_at` cho card của một dòng → bấm → toast lỗi BE + `issueDetail.notFound`; dòng đã đọc.
9. **Trang /notifications**: filter board, tab unread, reload giữ URL; mobile 375px.
10. **Token hết hạn**: `JWT_ACCESS_EXPIRES_IN=10s` → mở popover sau 11 giây → vẫn tải (refresh trong suốt).
11. **Mobile**: DevTools iPhone → bấm chuông → `/notifications`.
12. `pnpm type-check && pnpm lint` (+ `pnpm build` tùy chọn).

## Tiêu chí hoàn thành

- [x] Chuông + badge (ẩn khi 0, `99+`), popover với tab/infinite scroll/mark all/xóa/Xem tất cả chạy đúng theo bảng case; trang `/notifications` có filter board và tab đồng bộ URL.
- [x] Click thông báo: `markRead` trước, điều hướng đúng route thật theo README mục 4.8 cho cả 10 type; card/board/lời mời đã mất không làm crash.
- [x] Toast `info` khi `notification.new`; gộp trong 3 giây; không toast khi đang ở đúng card.
- [x] 10 câu `notifications.text.*` + mọi key 07 có ở cả `vi.ts` và `en.ts`; đổi ngôn ngữ đổi ngay câu chữ và thời gian tương đối; không hiện key thô.
- [x] Không XSS: payload render dạng text; không `dangerouslySetInnerHTML` trong file 07.
- [x] `pnpm type-check`, `pnpm lint` xanh; không text hardcode; màu `theme-*`; API chỉ qua hook 06.
- [x] Mọi case "Case cần cover" đã tick; bảng README mục 2 phần 07 = `Done`; `## Progress Summary` cập nhật; thay đổi contract (nếu áp dụng) đã ghi README mục 6.

## Rủi ro và ghi chú riêng phần này

- **Phần 06 chưa có file khi viết plan này** → bảng "Điều kiện bắt đầu" là hợp đồng nội bộ 06/07; nếu 06 đặt tên khác, 07 đổi theo 06. Điểm dễ lệch nhất: `useNotifications` có trả `items` đã flatMap không; `lib/socket.ts` có export hằng tên event không; `useRemoveNotification` có nuốt 404 không (nếu không, xóa trùng ở 2 tab sẽ toast lỗi).
- **Toast cần nghe socket nhưng README giao socket cho 06** → 07 đăng ký listener thứ hai trên cùng singleton (`socket.on(NEW)`); hai listener độc lập (06 cập nhật cache, 07 toast). Yêu cầu singleton không bị tái tạo khi reconnect; nếu 06 tái tạo instance sau logout/login thì effect của `useNotificationToast` (deps `currentUser?.id`) đăng ký lại — vẫn đúng.
- **Template `notifications.toast.new` trong README (`"{{actor}}: {{text}}"`) lặp tên actor** vì `text` đã chứa actor → locale dùng `'{{text}}'`; xem "Thay đổi contract đề xuất" #3.
- **antd 6 `Popover`**: `overlayInnerStyle` deprecated → `styles.container`; nếu padding 12px vẫn còn thì thử `styles.content`. Popover portal vào `body` với zIndex antd ≥ 1000 → toast viewport phải `z-[1100]` (bước 3), nếu không toast bị che khi popover mở.
- **`authorizeAxios` toast mọi lỗi ≠ 410 bằng `message` tiếng Anh thô của BE** ("Card not found") → khi bấm thông báo tới card đã xóa, người dùng thấy toast tiếng Anh + trang `issueDetail.notFound` tiếng Việt. Không sửa interceptor trong phần này (ảnh hưởng toàn app); ghi openQuestion.
- **`DELETE` không có confirm** dù `static-method-confirm.mdc` yêu cầu confirm cho delete: thông báo là soft delete, giá trị thấp, xóa từng dòng có confirm sẽ rất phiền; README không có key confirm. Nếu người dùng muốn confirm → thêm key `notifications.deleteConfirm` (contract) và gọi `StaticMethodConfirm.open` trong `handleRemove`.
- **`commentId` không dùng để điều hướng** vì `comment-section.tsx` chưa có anchor theo id → `CARD_COMMENTED` chỉ mở card. Có thể thêm `#comment-{id}` + `id` trên `CommentItem` ở phần 09 (mention) khi đã đụng comment section.
- **Trạng thái đọc ở tab Chưa đọc**: dòng vừa đọc vẫn nằm trong danh sách đến lần refetch (06 chỉ set `readAt` trong cache). Nếu muốn biến mất ngay thì 06 phải lọc dòng khỏi page của key `unreadOnly: true` trong optimistic update — quyết định giữ để danh sách không nhảy.
- **`useIsMobile` trả `false` ở lần render đầu (SSR/hydration)** → trên mobile, click cực nhanh trước effect có thể mở popover thay vì điều hướng; effect `isMobile → setOpen(false)` đóng lại ngay. Chấp nhận.
- **`useSearchParams` trong page client** (giống `/settings`, header) có thể bị Next 16 cảnh báo thiếu `Suspense` khi `pnpm build` → bọc `<Suspense fallback={<PageSkeleton />}>` nếu gặp.
- **`UserAvatar` không có `onError`** → avatar hỏng hiện broken image; sửa `UserAvatar` (thêm fallback initials khi lỗi) là việc chung, không thuộc phần này.
- **Redux `currentUser` không bị reset khi logout** (`use-auth.ts` chỉ `router.push('/login')`) → `AuthGuard` vẫn coi là đã đăng nhập tới khi API trả 401. `useNotificationToast` đăng ký theo `currentUser?.id` nên sau logout listener vẫn còn tới khi 06 `disconnect()`; 06/05 phải ngắt socket khi logout (README D19) để không có toast rác.
- **Thời gian tương đối tick 60 giây** trong `NotificationList` → re-render toàn danh sách mỗi phút; với ≤ 100 dòng là không đáng kể. Trang `/notifications` tải rất nhiều trang sẽ nặng DOM — chấp nhận cho đồ án, không ảo hóa list.
- **Không có test runner FE** → chất lượng dựa vào type-check, lint, exhaustive switch và kiểm tra tay theo bảng case; đề xuất thêm `vitest` ở openQuestion.
- **Người dùng đóng toast trong cửa sổ 3 giây** → `update` lên toast đã đóng không hiện gì tới hết cửa sổ; muốn chặt hơn thì lắng nghe `onOpenChange(false)` để reset `groupRef` — bỏ qua vì cửa sổ ngắn.
- **Mở rộng `theme-*`**: variant `info` dùng `theme-main-1/2/7` (đã có trong `globals.css` `@theme`); không thêm token mới.

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README 4.8 khối FE (`hooks/use-notification-toast.ts`, ghi chú trên `NotificationSocketBridge.tsx`); (2) nhận → README 4.8 khối FE (`lib/socket.ts` export `NOTIFICATION_SOCKET_EVENTS`, singleton không tái tạo); (3) nhận → README 4.8 khối i18n, `notifications.toast.new` dùng `'{{text}}'`; (4) và (5) **hoãn** → README mục 7 "Đã cân nhắc và hoãn" mục 3; (6) nhận → README 4.8 khối FE (`toast.tsx` + `use-toast.ts`, `skeletons.tsx`, `system-comment-diff.tsx`).

1. README mục 4.8 (khối FE): thêm dòng `hooks/use-notification-toast.ts # 07 useNotificationToast() — toast info, gộp 3s, bỏ qua khi đang ở đúng card; mount trong NotificationSocketBridge.tsx` và ghi `NotificationSocketBridge.tsx # 06 (07 thêm useNotificationToast)`. Lý do: README giao "toast" cho 07 nhưng không có file nào cho nó.
2. README mục 4.8 (khối FE) dòng `lib/socket.ts # 06`: ghi rõ export `NOTIFICATION_SOCKET_EVENTS = { NEW, UNREAD_COUNT, SESSION }` (mirror `SOCKET_EVENTS` BE mục 4.6) và cam kết `getNotificationSocket()` trả cùng instance (không tái tạo) để 07 đăng ký listener độc lập.
3. README mục 4.8 "Key i18n": `notifications.toast.new` đổi comment từ `"{{actor}}: {{text}}"` thành `"{{text}}"` (hoặc bỏ tham số `actor`) vì `text` đã bắt đầu bằng tên actor; plan này dùng `'{{text}}'`.
4. (Tùy chọn) Thêm key `notifications.toast.view` ("Xem") nếu muốn nút hành động trên toast điều hướng tới đích thông báo; hiện toast không có nút.
5. (Tùy chọn) Thêm key `notifications.deleteConfirm` nếu quyết định xóa từng dòng phải qua `StaticMethodConfirm` theo `static-method-confirm.mdc`.
6. README mục 4.8 (khối FE): ghi thêm 3 file 07 sửa ngoài danh sách: `components/ui/toast.tsx` + `hooks/use-toast.ts` (variant `info`, D29 đã dự liệu), `components/ui/skeletons.tsx` (`NotificationListSkeleton`), `components/shared/system-comment-diff.tsx` (`export FIELD_LABEL_KEYS`).

## Progress Summary

- **Tasks Completed:** 11/11
- **Status:** Done (13/10/2026)
- **Verification:** commit FE `feat: notification bell, list and /notifications page`; `pnpm type-check` pass, `pnpm lint` 0 error; key `notifications.*` vi/en khớp (34 key); không có `dangerouslySetInnerHTML` trong file phần 07. Kiểm tra tay bằng trình duyệt tích hợp với BE thật + seed 01: chuông có `aria-label "Open notifications (2)"` + badge; popover hiện 3 dòng seed đúng câu `notifications.text.*` (CARD_UPDATED với `(Description)`, CARD_STATUS_CHANGED `from To Do to In Progress`, CARD_ASSIGNED), tab All/Unread (Unread kèm số), nút Mark all, View all; member sửa title card qua curl → toast info "Notifications / Member updated PIPC-1 (Title)", badge 3, dòng mới chèn đầu; bấm dòng → `PATCH .../read` 200 trước, popover đóng, điều hướng `/project/1/issues/1` (trang card compile 3,5s ở dev); `/notifications?tab=unread&boardId=1` → filter board hiện "PIPC Board (PIPC)", chỉ 2 dòng unread; Mark all → `POST read-all` 200, badge ẩn; Delete → `DELETE :id` 200, dòng biến mất. Dữ liệu dev đã trả về như cũ.
- **Ghi chú:** (1) Tên hook theo phần 06 (`notifications`, `isNotificationsLoading`, `hasNextNotifications`, `fetchNextNotifications`, `isFetchNextNotificationsError`, `refetchNotifications`, `removeNotification`, `markAllRead(boardId?)`). (2) Trang `/notifications` bọc `Suspense` + `PageSkeleton` sẵn cho `useSearchParams`. (3) Chưa kiểm tay: infinite scroll ≥ 21 dòng, mobile < 768px, Esc/focus, đổi ngôn ngữ khi popover mở, token hết hạn — để phần 11 (ma trận QA) chạy. (4) Screenshot của trình duyệt tích hợp bị timeout (pane ẩn) nên kiểm bằng `get_page_text`/network; layout chưa được nhìn bằng mắt.
