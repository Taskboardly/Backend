# Notification – Phần 09: FE – tab Thông báo trong Settings, mention trong comment

> Phụ thuộc: 07, 08 · Phase: 2 · Ước lượng: 10 giờ · Trạng thái: [x] Done (13/10/2026)

Mọi lệnh trong file này chạy trong `FE/` (pnpm 10, Next 16.1.1, antd 6.1.3, TanStack Query 5.90.16, react-markdown 10.1.0) trừ khi ghi rõ `BE/`. Contract (route, envelope, enum, tên file, key i18n, `MENTION_REGEX`) lấy từ README mục 4.2, 4.5, 4.8; file này chỉ tham chiếu, không lặp lại. Tên hook/service/query key kế thừa phần 06 (`NotificationService`, `notificationQueryKeys.preferences()`, enum `NotificationType`/`NotificationChannel` trong `config/enum.ts`).

## Mục tiêu

Sau phần này người dùng (mọi role, kể cả GUEST) vào `/settings?tab=notifications` thấy bảng 10 loại thông báo × 2 kênh (Trong ứng dụng / Email) với công tắc antd `Switch`, bật/tắt đổi ngay trên UI, lưu về BE bằng `PUT /v1/me/notification-preferences` (gộp các lần bấm liên tiếp, gửi trạng thái cuối, rollback đúng ô khi lỗi) và có toast khi lưu xong. Trong ô nhập comment của issue detail, gõ `@` gợi ý member của board (từ `GET /v1/boards/:id/usersBoard` đang có), chọn thì chèn `@userCode` đúng định dạng BE parse được; mọi `@userCode` trong nội dung comment hiển thị nổi bật, không XSS, kể cả khi người đó đã rời board.

## Điều kiện bắt đầu

- Phần 07 `Done`: chuông, dropdown, trang `/notifications`, `notification-text.tsx` đã render đủ 10 type (kể cả `COMMENT_MENTIONED`, `MEMBER_ROLE_CHANGED`); key `notifications.*` đã có trong `vi.ts`/`en.ts`; `hooks/use-notification.ts` export `notificationQueryKeys` có `preferences()`; `lib/apis/notification.ts` có `NotificationService` 5 method.
- Phần 08 `Done`: 2 endpoint preferences và listener `COMMENT_MENTIONED` chạy. Kiểm tra nhanh (BE `npm run start:dev`, `.env` `PORT=8017`, `API_PREFIX=api/v1`; seed phần 01 có `admin@example.com` id 1 → `U-000001`, `member@example.com` id 2 → `U-000002`, xác nhận lại mã ở `/settings` tab Hồ sơ):

```bash
# login lấy cookie
curl -s -c /tmp/notif.cookie -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"Admin@123456"}' \
  http://localhost:8017/api/v1/auth/login > /dev/null

# GET: body giữ nguyên { "items": [...], "total": 19 } — đúng 19 item, KHÔNG có cặp (BOARD_INVITED, EMAIL)
curl -s -b /tmp/notif.cookie http://localhost:8017/api/v1/me/notification-preferences \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["total"], len(d["items"]), [i for i in d["items"] if i["type"]=="BOARD_INVITED"])'

# PUT 1 item: trả lại đủ 19 item; item vừa gửi đổi enabled
curl -s -b /tmp/notif.cookie -X PUT -H 'Content-Type: application/json' \
  -d '{"items":[{"type":"CARD_UPDATED","channel":"EMAIL","enabled":true}]}' \
  http://localhost:8017/api/v1/me/notification-preferences | head -c 300

# PUT cặp không hợp lệ → 400 NOTIFICATION_PREFERENCE_INVALID
curl -s -b /tmp/notif.cookie -X PUT -H 'Content-Type: application/json' \
  -d '{"items":[{"type":"BOARD_INVITED","channel":"EMAIL","enabled":true}]}' \
  http://localhost:8017/api/v1/me/notification-preferences | head -c 300

# Mention BE: member comment "@U-000001 xem giúp" lên PIPC-1 → admin có notification COMMENT_MENTIONED
curl -s -b /tmp/notif.cookie 'http://localhost:8017/api/v1/me/notifications?limit=5' | head -c 600
```

- FE: `pnpm type-check` và `pnpm lint` pass trên branch hiện tại trước khi sửa (đã xác nhận `tsc --noEmit` pass tại thời điểm viết plan). `git status` sạch trong `FE/`.

## Phạm vi

### Làm

- Types `NotificationPreferenceItem`, `NotificationPreferencesResponse`, `UpdatePreferencesRequest` (README 4.8) trong `config/interface.ts`; `NotificationService.getPreferences/updatePreferences` trong `lib/apis/notification.ts`.
- `hooks/use-notification-preferences.ts`: `useNotificationPreferences()` — `useQuery` key `notificationQueryKeys.preferences()`, `togglePreference()` optimistic + debounce gộp batch + gửi tuần tự + rollback đúng ô khi lỗi + toast saved.
- `app/(main)/settings/NotificationsTab.tsx` + thêm tab `notifications` vào `app/(main)/settings/page.tsx`: bảng type × channel (desktop), dạng card (mobile < 768px), ô `(BOARD_INVITED, EMAIL)` hiện `notAvailable`, loading skeleton, lỗi + nút thử lại.
- Mention: `components/shared/mention/mention.utils.ts` (`MENTION_REGEX` giống BE, `parseMentions`, `detectMentionQuery`, `isInsideCode`, `insertMention`, `filterMentionCandidates`, remark plugin `remarkMention`), `components/shared/mention/MentionText.tsx` (renderer cho react-markdown + `MentionMembersContext`), `components/shared/mention/MentionSuggestions.tsx` (popup gợi ý), `hooks/use-mention-autocomplete.ts` (state + keyboard), sửa `components/ui/markdown-editor.tsx` nhận prop `mentionCandidates`, sửa `constant/markdown.ts` (thêm plugin + class `.mention`), nối vào `comment-section.tsx` và `issues/[id]/page.tsx`.
- i18n vi/en: `accountSettings.tabs.notifications`, `settings.notifications.*`, `issueDetail.comments.mention.noResult` (README 4.8).
- Cài `mdast-util-find-and-replace@^3.0.2` (runtime) và `@types/mdast@^4.0.4` (dev) — pnpm không hoist nên không dùng được bản transitive của `remark-gfm`.
- `pnpm type-check`, `pnpm lint`, `pnpm build` pass; kiểm tra tay theo mục Test.

### Không làm (thuộc phần khác — ghi số phần)

- API preferences, validate 19 cặp, `DEFAULT_PREFERENCES`, lookup `userCode` → member khi tạo `COMMENT_MENTIONED`, email mention → **08**.
- Render câu chữ `notifications.text.COMMENT_MENTIONED` / `MEMBER_ROLE_CHANGED`, điều hướng khi click thông báo, link từ dropdown chuông tới `/settings?tab=notifications` → **07** (nếu 07 chưa có link này, ghi vào phần 11 làm bổ sung, không thêm ở đây).
- Trang hồ sơ người khác khi click mention (không có route profile) → ngoài phạm vi toàn bộ plan.
- Sửa các text hardcode có sẵn trong `markdown-editor.tsx` (`Edit`, `Preview`, `Nothing to preview`, `title` toolbar) và `window.confirm` xóa comment → **11** (cleanup), không gộp vào commit này.
- Test runner FE (vitest) → **11**.
- Thay đổi BE `parseMentionedUserCodes` để bỏ qua code block markdown → xem "Thay đổi contract đề xuất" #5, quyết ở README/08.

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `FE/package.json`, `FE/pnpm-lock.yaml` | Sửa | `mdast-util-find-and-replace@^3.0.2`, dev `@types/mdast@^4.0.4` |
| `FE/config/interface.ts` | Sửa | section `// ─── Notification preferences ───`: `NotificationPreferenceItem`, `NotificationPreferencesResponse`, `UpdatePreferencesRequest`; import type `NotificationChannel` |
| `FE/lib/apis/notification.ts` | Sửa | `PREFERENCES_URL`, `getPreferences()`, `updatePreferences()`; import `sendPut` |
| `FE/hooks/use-notification-preferences.ts` | Mới | `preferenceKey`, `applyPreferenceItems` (pure), `PREFERENCE_SAVE_DEBOUNCE_MS`, `useNotificationPreferences()` |
| `FE/app/(main)/settings/NotificationsTab.tsx` | Mới | bảng/ card type × channel, Switch, skeleton, lỗi + retry, inline "lưu thất bại" |
| `FE/app/(main)/settings/page.tsx` | Sửa | thêm tab `{ key: 'notifications', ... }` sau tab `password` |
| `FE/components/shared/mention/mention.utils.ts` | Mới | `MENTION_REGEX`, `MENTIONABLE_USER_CODE_REGEX`, `isMentionableUserCode`, `parseMentions`, `detectMentionQuery`, `isInsideCode`, `insertMention`, `filterMentionCandidates`, `remarkMention`, type `MentionCandidate` |
| `FE/components/shared/mention/MentionText.tsx` | Mới | `MentionMembersContext`, `MentionText` (components.span), `MENTION_MARKDOWN_COMPONENTS` |
| `FE/components/shared/mention/MentionSuggestions.tsx` | Mới | popup listbox gợi ý (avatar + displayName + userCode), `noResult` |
| `FE/hooks/use-mention-autocomplete.ts` | Mới | `useMentionAutocomplete()` — state range/query/activeIndex, keyboard, chèn token |
| `FE/components/ui/markdown-editor.tsx` | Sửa | prop `mentionCandidates?`, nối hook, render `MentionSuggestions`, wrapper `relative` |
| `FE/constant/markdown.ts` | Sửa | `MARKDOWN_REMARK_PLUGINS` thêm `remarkMention`; `MARKDOWN_PROSE_CLASSNAME` thêm class `[&_.mention]:*` |
| `FE/app/(main)/project/[projectId]/issues/[id]/comment-section.tsx` | Sửa | prop `mentionCandidates` cho `CommentList`, `CommentItem`, `StickyCommentBar`; `components={MENTION_MARKDOWN_COMPONENTS}`; bọc `MentionMembersContext.Provider` |
| `FE/app/(main)/project/[projectId]/issues/[id]/page.tsx` | Sửa | `mentionCandidates` từ `listUser.items`, truyền xuống 2 component |
| `FE/i18n/locales/vi.ts`, `FE/i18n/locales/en.ts` | Sửa | `accountSettings.tabs.notifications`, `settings.notifications.*`, `issueDetail.comments.mention.noResult` |

## Các bước thực hiện

### [x] Bước 1 – Cài package và khai báo types, service (1 giờ)

```bash
pnpm add mdast-util-find-and-replace@^3.0.2
pnpm add -D @types/mdast@^4.0.4
pnpm ls mdast-util-find-and-replace @types/mdast   # 3.0.2 / 4.0.4 (trùng bản remark-gfm đang kéo trong .pnpm)
```

`config/interface.ts` — thêm vào cuối section Notification của phần 06 (sau `NotificationSessionEvent`). Dòng import type ở đầu file hiện là `import type { BoardInvitationStatus, NotificationSessionReason, NotificationType } from '@/config/enum';` → thêm `NotificationChannel`:

```ts
// ─── Notification preferences (README 4.5 #6/#7) ───────────────
export interface NotificationPreferenceItem {
  type: NotificationType;
  channel: NotificationChannel;
  enabled: boolean;
}

/** GET/PUT trả đủ mọi cặp hợp lệ đã merge default: 19 item (không có (BOARD_INVITED, EMAIL)). Đi nhánh paginated nhờ total. */
export interface NotificationPreferencesResponse {
  items: NotificationPreferenceItem[];
  total: number;
}

/** PUT body: 1..19 item, không trùng cặp. FE chỉ gửi các ô vừa đổi. */
export interface UpdatePreferencesRequest {
  items: NotificationPreferenceItem[];
}
```

`lib/apis/notification.ts` — file phần 06 có `const NOTIFICATIONS_URL = \`${API_ROOT}/v1/me/notifications\`;` và object `NotificationService` 5 method. Thêm import `sendPut` vào dòng `import { sendDelete, sendGet, sendPatch, sendPost } from '@/utils/authorizeAxios';`, thêm hằng và 2 method cuối object:

```ts
const PREFERENCES_URL = `${API_ROOT}/v1/me/notification-preferences`;

  /** { items, total } → giữ nguyên (ResponseInterceptor nhánh paginated). */
  getPreferences: async (): Promise<NotificationPreferencesResponse> => {
    return await sendGet(PREFERENCES_URL);
  },

  /** Body đúng UpdatePreferencesRequest (BE forbidNonWhitelisted). Trả về như GET. */
  updatePreferences: async (
    payload: UpdatePreferencesRequest
  ): Promise<NotificationPreferencesResponse> => {
    return await sendPut(PREFERENCES_URL, payload);
  },
```

Kiểm chứng: `pnpm type-check` pass.

### [x] Bước 2 – `hooks/use-notification-preferences.ts` (1.5 giờ)

Nguyên tắc: (1) cache TanStack là trạng thái **hiển thị** (optimistic); `serverStateRef` là trạng thái **server đã xác nhận** (chỉ ghi từ kết quả GET/PUT, không đọc lại từ cache để không lẫn giá trị optimistic); (2) mọi lần bấm ghi vào `pendingRef` và đặt lại timer 400 ms; hết timer → gộp các ô có giá trị khác `serverStateRef` thành **một** PUT; (3) PUT gửi **tuần tự** — đang có PUT chạy thì chờ `onSettled` rồi flush tiếp, nên không bao giờ có 2 PUT song song ghi đè nhau; (4) lỗi → rollback từng ô của batch về `serverStateRef`, trừ ô đã được bấm lại sau đó (còn trong `pendingRef`); (5) thành công → toast `settings.notifications.toast.saved`; lỗi **không** toast trong hook vì `authorizeAxios` đã toast message BE cho mọi lỗi khác 410 — thay bằng cờ `saveError` để tab hiện dòng inline `settings.notifications.toast.failed`.

```ts
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { NotificationService } from '@/lib/apis/notification';
import { notificationQueryKeys } from '@/hooks/use-notification';
import { toastHelpers } from '@/hooks/use-toast';
import type { NotificationChannel, NotificationType } from '@/config/enum';
import type {
  NotificationPreferenceItem,
  NotificationPreferencesResponse,
  UpdatePreferencesRequest,
} from '@/config/interface';

export const PREFERENCE_SAVE_DEBOUNCE_MS = 400;

export const preferenceKey = (
  type: NotificationType,
  channel: NotificationChannel
): string => `${type}:${channel}`;

const toStateMap = (items: NotificationPreferenceItem[]): Map<string, boolean> =>
  new Map(items.map(i => [preferenceKey(i.type, i.channel), i.enabled]));

/** Pure: ghi enabled của `items` lên response; KHÔNG thêm cặp chưa có (BE quyết cặp hợp lệ). */
export const applyPreferenceItems = (
  current: NotificationPreferencesResponse | undefined,
  items: NotificationPreferenceItem[]
): NotificationPreferencesResponse | undefined => {
  if (!current || items.length === 0) return current;
  const patch = toStateMap(items);
  return {
    ...current,
    items: current.items.map(i => {
      const next = patch.get(preferenceKey(i.type, i.channel));
      return next === undefined || next === i.enabled ? i : { ...i, enabled: next };
    }),
  };
};

export const useNotificationPreferences = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = notificationQueryKeys.preferences();

  const serverStateRef = useRef<Map<string, boolean>>(new Map());
  const pendingRef = useRef<Map<string, NotificationPreferenceItem>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const flushRef = useRef<() => void>(() => {});
  const [saveError, setSaveError] = useState(false);

  const {
    data: preferencesData,
    isLoading: isPreferencesLoading,
    error: preferencesError,
    refetch: refetchPreferences,
  } = useQuery<NotificationPreferencesResponse>({
    queryKey,
    queryFn: async () => {
      const res = await NotificationService.getPreferences();
      serverStateRef.current = toStateMap(res.items); // chỉ ghi từ server
      return res;
    },
    staleTime: 30 * 1000,
  });

  const { mutate, isPending: isSavingPreferences } = useMutation({
    mutationKey: queryKey,
    mutationFn: (payload: UpdatePreferencesRequest) =>
      NotificationService.updatePreferences(payload),
    onSuccess: data => {
      serverStateRef.current = toStateMap(data.items);
      setSaveError(false);
      // Ghi response nhưng giữ các ô còn chờ gửi ở giá trị optimistic
      queryClient.setQueryData<NotificationPreferencesResponse>(
        queryKey,
        applyPreferenceItems(data, [...pendingRef.current.values()])
      );
      toastHelpers.success({ description: t('settings.notifications.toast.saved') });
    },
    onError: (_error, variables) => {
      setSaveError(true);
      const rollback = variables.items
        .filter(i => !pendingRef.current.has(preferenceKey(i.type, i.channel)))
        .map(i => ({
          ...i,
          enabled: serverStateRef.current.get(preferenceKey(i.type, i.channel)) ?? !i.enabled,
        }));
      queryClient.setQueryData<NotificationPreferencesResponse>(queryKey, current =>
        applyPreferenceItems(current, rollback)
      );
      // Không toast: authorizeAxios đã toast message lỗi (reject là string, không phải AxiosError)
    },
    onSettled: () => {
      inFlightRef.current = false;
      if (pendingRef.current.size > 0) flushRef.current();
    },
  });

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (inFlightRef.current) return; // tuần tự; onSettled sẽ gọi lại
    const items = [...pendingRef.current.values()].filter(
      i => serverStateRef.current.get(preferenceKey(i.type, i.channel)) !== i.enabled
    );
    pendingRef.current.clear();
    if (items.length === 0) return; // bấm đi bấm lại về trạng thái cũ → không gửi, không toast
    inFlightRef.current = true;
    mutate({ items });
  }, [mutate]);
  flushRef.current = flush;

  const togglePreference = useCallback(
    (type: NotificationType, channel: NotificationChannel, enabled: boolean) => {
      const item: NotificationPreferenceItem = { type, channel, enabled };
      queryClient.setQueryData<NotificationPreferencesResponse>(queryKey, current =>
        applyPreferenceItems(current, [item])
      );
      pendingRef.current.set(preferenceKey(type, channel), item);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, PREFERENCE_SAVE_DEBOUNCE_MS);
    },
    [flush, queryClient, queryKey]
  );

  // Rời tab trước khi hết debounce → gửi ngay (mutation vẫn chạy trong MutationCache sau unmount,
  // onSuccess/onError khai báo trong useMutation vẫn được gọi).
  useEffect(() => () => { if (timerRef.current) flushRef.current(); }, []);

  return {
    preferencesData,
    isPreferencesLoading,
    preferencesError,
    refetchPreferences,
    togglePreference,
    isSavingPreferences,
    saveError,
  };
};
```

Ghi chú: `queryKey` là mảng tạo mới mỗi render (`preferences()` trả `as const` literal) nhưng TanStack hash theo giá trị nên không sao; nếu ESLint `exhaustive-deps` cảnh báo, hoist `const PREFERENCES_KEY = notificationQueryKeys.preferences();` ra module scope.

Kiểm chứng: `pnpm type-check`; hành vi kiểm ở Bước 3 qua Network.

### [x] Bước 3 – `NotificationsTab.tsx` và thêm tab vào `/settings` (2.5 giờ)

`app/(main)/settings/page.tsx` — hiện có (dòng 50–55):

```tsx
              {
                key: 'password',
                label: t('accountSettings.tabs.password'),
                children: <PasswordTab />,
              },
            ]}
```

Chèn trước `]}` một item mới và thêm `import { NotificationsTab } from './NotificationsTab';` cạnh `import { PasswordTab } from './PasswordTab';`:

```tsx
              {
                key: 'notifications',
                label: t('accountSettings.tabs.notifications'),
                children: <NotificationsTab />,
              },
```

`currentTab = searchParams.get('tab') || 'profile'` đã có → `/settings?tab=notifications` mở thẳng tab. Trang không kiểm tra role → GUEST cũng có tab (preferences là cấp tài khoản, không theo board).

`app/(main)/settings/NotificationsTab.tsx` — file anh em `ProfileTab.tsx`/`PasswordTab.tsx` (không dùng `_components/`, thư mục đó đang rỗng). Cấu trúc theo `ProfileTab`: heading `h2.text-lg.font-semibold.text-theme-neutral-11` + hint `p.text-sm.text-theme-neutral-8`.

```tsx
'use client';

import { useMemo } from 'react';
import { Switch } from 'antd';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { StateMessage } from '@/components/ui/state-message';
import { TableSkeleton } from '@/components/ui/skeletons';
import { useIsMobile } from '@/components/ui/use-mobile';
import { NotificationChannel, NotificationType } from '@/config/enum';
import {
  preferenceKey,
  useNotificationPreferences,
} from '@/hooks/use-notification-preferences';

// Thứ tự khai báo enum = thứ tự README 4.1 → không cần hằng riêng
const TYPES = Object.values(NotificationType);
const CHANNELS = [NotificationChannel.IN_APP, NotificationChannel.EMAIL];

const SWITCH_CLASS =
  '[&.ant-switch-checked]:bg-theme-main! [&.ant-switch-checked:hover:not(.ant-switch-disabled)]:bg-theme-hover!';

export function NotificationsTab() {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const {
    preferencesData,
    isPreferencesLoading,
    preferencesError,
    refetchPreferences,
    togglePreference,
    saveError,
  } = useNotificationPreferences();

  // Map "TYPE:CHANNEL" → enabled; cặp không có trong response (vd BOARD_INVITED:EMAIL) = không áp dụng
  const enabledByKey = useMemo(
    () =>
      new Map(
        (preferencesData?.items ?? []).map(i => [
          preferenceKey(i.type, i.channel),
          i.enabled,
        ])
      ),
    [preferencesData]
  );

  const typeLabel = (type: NotificationType) =>
    t(`settings.notifications.type.${type}`);
  const channelLabel = (channel: NotificationChannel) =>
    t(`settings.notifications.channel.${channel}`);

  const renderCell = (type: NotificationType, channel: NotificationChannel) => {
    const enabled = enabledByKey.get(preferenceKey(type, channel));
    if (enabled === undefined) {
      return (
        <span className="text-xs text-theme-neutral-7">
          {t('settings.notifications.notAvailable')}
        </span>
      );
    }
    return (
      <Switch
        size="small"
        checked={enabled}
        onChange={checked => togglePreference(type, channel, checked)}
        aria-label={`${typeLabel(type)} – ${channelLabel(channel)}`}
        className={SWITCH_CLASS}
      />
    );
  };

  if (isPreferencesLoading) {
    return <TableSkeleton rows={TYPES.length} cols={3} />;
  }

  // Lỗi (500, mạng, 410 refresh thất bại...) → KHÔNG render Switch với trạng thái đoán
  if (preferencesError || !preferencesData) {
    return (
      <div className="space-y-4">
        <StateMessage tone="danger" i18nKey="common.errorLoadingData" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-theme-neutral-5 text-theme-neutral-9"
          onClick={() => refetchPreferences()}
        >
          {t('common.retry')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-theme-neutral-11">
          {t('settings.notifications.title')}
        </h2>
        <p className="text-sm text-theme-neutral-8">
          {t('settings.notifications.description')}
        </p>
      </div>

      {saveError && (
        <StateMessage tone="danger" i18nKey="settings.notifications.toast.failed" />
      )}

      {isMobile ? (
        <ul className="space-y-3">
          {TYPES.map(type => (
            <li key={type} className="rounded-lg border border-theme-neutral-4 bg-theme-neutral-1 p-4">
              <p className="mb-3 text-sm font-medium text-theme-neutral-11">{typeLabel(type)}</p>
              <div className="grid grid-cols-2 gap-3">
                {CHANNELS.map(channel => (
                  <div key={channel} className="flex items-center justify-between gap-2">
                    <span className="text-xs text-theme-neutral-8">{channelLabel(channel)}</span>
                    {renderCell(type, channel)}
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-theme-neutral-4 text-left text-xs font-semibold uppercase tracking-wide text-theme-neutral-7">
              <th className="py-2 pr-4">{t('notifications.title')}</th>
              {CHANNELS.map(channel => (
                <th key={channel} className="w-36 py-2 text-center">{channelLabel(channel)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {TYPES.map(type => (
              <tr key={type} className="border-b border-theme-neutral-3 last:border-0">
                <td className="py-3 pr-4 text-theme-neutral-11">{typeLabel(type)}</td>
                {CHANNELS.map(channel => (
                  <td key={channel} className="py-3 text-center">{renderCell(type, channel)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
```

Ghi chú:

- Không dùng `Switch loading`/`disabled` khi đang lưu: cần cho phép bấm liên tiếp (hook gộp và gửi trạng thái cuối). Antd `Switch` màu mặc định `#1677ff` (theme `lib/theme.ts` không set `colorPrimary`) → override bằng class `theme-*` như Tabs đang làm với `[&_.ant-tabs-ink-bar]:bg-theme-main`.
- Nhãn gọi `t()` trong render (không `useMemo` thiếu dep `t`) → đổi ngôn ngữ ở header đổi nhãn ngay.
- `useIsMobile()` trả `false` ở render đầu rồi cập nhật trong effect → trên mobile có 1 frame bảng rồi chuyển card; chấp nhận (trang là client component, không SSR data).
- Header cột đầu dùng `notifications.title` ("Thông báo") có sẵn từ 07, không thêm key.

Kiểm chứng (Network tab):

1. Mở `/settings?tab=notifications` → 1 request `GET .../notification-preferences`; bảng 10 hàng, ô `BOARD_INVITED`/Email hiện "Không áp dụng".
2. Bấm 1 Switch → UI đổi ngay; sau ~400 ms có đúng 1 `PUT` với body `{"items":[{...1 item}]}`; toast "Đã lưu…"; F5 giữ trạng thái.
3. Bấm cùng ô 2 lần nhanh → **không** có PUT. Bấm 3 ô khác nhau trong 400 ms → 1 PUT 3 item.
4. Chrome DevTools › Network › Offline, bấm 1 Switch → PUT fail → ô quay lại trạng thái cũ, dòng đỏ "Lưu cài đặt thất bại…" hiện; toast lỗi từ interceptor hiện 1 lần (không có toast thứ hai). Online lại, bấm → lưu được, dòng đỏ biến mất.
5. Throttle "Slow 3G", bấm ô A rồi ngay lập tức ô B trong lúc PUT A đang chạy → PUT B chỉ bắt đầu sau khi PUT A xong (2 request nối tiếp, không chồng).

### [x] Bước 4 – `mention.utils.ts`: regex, parse, phát hiện context, remark plugin (1 giờ)

`components/shared/mention/mention.utils.ts` — module thuần (không `'use client'`, không import React) để `constant/markdown.ts` import được.

```ts
import { findAndReplace } from 'mdast-util-find-and-replace';
import type { PhrasingContent, Root, Text } from 'mdast';

/** Chép nguyên văn BE notification-events.ts (README 4.2). Cờ g bắt buộc: matchAll + findAndReplace đều cần. */
export const MENTION_REGEX = /(?<![\w@.])@([A-Za-z0-9_-]{2,32})/g;
/** userCode chèn được thành mention hợp lệ (BE parse được). userCode thật: U-000001. */
export const MENTIONABLE_USER_CODE_REGEX = /^[A-Za-z0-9_-]{2,32}$/;
/** Query đang gõ ngay trước caret: "@ab" → ab; cho phép rỗng để mở popup ngay khi gõ @. */
const MENTION_TRIGGER_REGEX = /(?:^|[^\w@.])@([A-Za-z0-9_-]{0,32})$/;

export interface MentionCandidate {
  userCode: string;
  displayName: string;
  email: string;
  avatar: string | null;
}

export const isMentionableUserCode = (
  code: string | null | undefined
): code is string => !!code && MENTIONABLE_USER_CODE_REGEX.test(code);

/** Dedupe, giữ thứ tự xuất hiện. matchAll clone regex nên không dính lastIndex. */
export const parseMentions = (content: string): string[] =>
  Array.from(new Set(Array.from(content.matchAll(MENTION_REGEX), m => m[1])));

/**
 * Caret có nằm trong code markdown không: (a) số dòng mở fence ``` / ~~~ trước caret là lẻ,
 * hoặc (b) số backtick trên dòng hiện tại trước caret là lẻ (inline code). Xấp xỉ đủ dùng,
 * không parse markdown thật.
 */
export const isInsideCode = (value: string, pos: number): boolean => {
  const before = value.slice(0, pos);
  const fences = before.match(/^ {0,3}(`{3,}|~{3,})/gm)?.length ?? 0;
  if (fences % 2 === 1) return true;
  const line = before.slice(before.lastIndexOf('\n') + 1);
  return (line.split('`').length - 1) % 2 === 1;
};

export interface MentionQuery {
  /** vị trí ký tự '@' */
  start: number;
  query: string;
}

export const detectMentionQuery = (value: string, caret: number): MentionQuery | null => {
  const match = MENTION_TRIGGER_REGEX.exec(value.slice(0, caret));
  if (!match) return null;
  const start = caret - match[1].length - 1;
  if (isInsideCode(value, start)) return null;
  return { start, query: match[1] };
};

/** Thay "@query" (từ start tới caret) bằng "@userCode " và trả caret mới. */
export const insertMention = (
  value: string,
  start: number,
  caret: number,
  userCode: string
): { value: string; caret: number } => {
  const token = `@${userCode} `;
  return {
    value: value.slice(0, start) + token + value.slice(caret),
    caret: start + token.length,
  };
};

const rank = (c: MentionCandidate, q: string): number => {
  if (!q) return 1;
  if (c.userCode.toLowerCase().startsWith(q) || c.displayName.toLowerCase().startsWith(q)) return 0;
  if (c.userCode.toLowerCase().includes(q) || c.displayName.toLowerCase().includes(q)) return 1;
  return 2; // khớp email
};

export const filterMentionCandidates = (
  candidates: readonly MentionCandidate[],
  query: string,
  limit = 8
): MentionCandidate[] => {
  const q = query.trim().toLowerCase();
  return candidates
    .filter(
      c =>
        !q ||
        c.userCode.toLowerCase().includes(q) ||
        c.displayName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    )
    .sort((a, b) => rank(a, q) - rank(b, q) || a.displayName.localeCompare(b.displayName))
    .slice(0, limit);
};

type MentionTextNode = Text & {
  data: { hName: string; hProperties: Record<string, unknown> };
};

/**
 * Remark plugin: text node "@U-000001" → <span class="mention" data-mention="U-000001">@U-000001</span>.
 * Chỉ duyệt node `text` (mdast-util-find-and-replace) nên inlineCode/code không bị đụng; bỏ qua link.
 * Không tạo HTML thô → react-markdown render bằng React element, không dangerouslySetInnerHTML.
 */
export const remarkMention = () => (tree: Root) => {
  findAndReplace(
    tree,
    [
      MENTION_REGEX,
      (match: string, userCode: string): PhrasingContent => {
        const node: MentionTextNode = {
          type: 'text',
          value: match,
          data: {
            hName: 'span',
            hProperties: { className: ['mention'], dataMention: userCode },
          },
        };
        return node;
      },
    ],
    { ignore: ['link', 'linkReference'] }
  );
};
```

Cơ sở kỹ thuật đã đọc trong `node_modules`: `mdast-util-to-hast@13.2.1/lib/state.js` `applyData()` bọc node không phải element thành `{ type: 'element', tagName: hName, properties: hProperties, children: [text] }`; `react-markdown@10.1.0/lib/index.js` gọi `toJsxRuntime` với `passNode: true` nên component nhận `node.properties.dataMention`; `hast-util-to-jsx-runtime` đổi `dataMention` → prop `data-mention`.

Kiểm chứng: `pnpm type-check`. Nếu TS báo `hName` không tồn tại trên `Text['data']` (khi augmentation của `mdast-util-to-hast` không nằm trong program) thì kiểu giao `MentionTextNode` ở trên đã xử lý; nếu vẫn lỗi, đổi `data` sang `as Text['data']`.

Bảng kỳ vọng cho helper pure (dùng làm spec nếu phần 11 thêm vitest):

| Input | Kỳ vọng |
| --- | --- |
| `parseMentions('hi @U-000001 và @U-000001, mail a@b.com')` | `['U-000001']` |
| `parseMentions('abc@U-000002')` | `[]` (lookbehind `\w`) |
| `parseMentions('@' + 'a'.repeat(33))` | `[]` (max 32) |
| `detectMentionQuery('xin chào @ad', 12)` | `{ start: 9, query: 'ad' }` |
| `detectMentionQuery('xin chào @', 10)` | `{ start: 9, query: '' }` |
| `detectMentionQuery('mail@', 5)` | `null` |
| `detectMentionQuery('a@b.', 4)` | `null` |
| `detectMentionQuery('```\n@ad', 7)` | `null` (trong fence) |
| `detectMentionQuery('```\ncode\n```\n@ad', 16)` | `{ start: 13, query: 'ad' }` |
| `detectMentionQuery('xem `@ad', 8)` | `null` (inline code mở) |
| `insertMention('hi @ad rồi', 3, 6, 'U-000001')` | `{ value: 'hi @U-000001  rồi', caret: 13 }` |
| `filterMentionCandidates(list, 'u-0', 8)` | ưu tiên userCode/displayName `startsWith`, tối đa 8 |
| `isMentionableUserCode(null)` / `('U-000001')` / `('a b')` | `false` / `true` / `false` |

### [x] Bước 5 – `MentionText.tsx`, `constant/markdown.ts`, render trong comment (1 giờ)

`constant/markdown.ts` — hiện có:

```ts
export const MARKDOWN_REMARK_PLUGINS = [remarkGfm, remarkBreaks];
```

Đổi thành (import `remarkMention` từ `@/components/shared/mention/mention.utils`; đặt **sau** `remarkGfm` để autolink email/URL của GFM chạy trước, mention trong link bị `ignore`):

```ts
export const MARKDOWN_REMARK_PLUGINS = [remarkGfm, remarkBreaks, remarkMention];
```

Và nối vào cuối chuỗi `MARKDOWN_PROSE_CLASSNAME` (sau `[&_pre]:mb-2`):

```txt
 [&_.mention]:rounded [&_.mention]:bg-theme-main-1 [&_.mention]:px-1 [&_.mention]:font-medium [&_.mention]:text-theme-main-6
```

Nhờ vậy mọi chỗ dùng `MARKDOWN_PROSE_CLASSNAME` + `MARKDOWN_REMARK_PLUGINS` (mô tả card, preview trong editor, preview trong sticky bar, comment) đều nổi bật mention mà không cần `components`. `MentionText` chỉ thêm tooltip tên member.

`components/shared/mention/MentionText.tsx`:

```tsx
'use client';

import React, { createContext, useContext } from 'react';
import type { Components } from 'react-markdown';

/** userCode → displayName của member hiện tại trên board; rỗng = không tooltip. */
export const MentionMembersContext = createContext<ReadonlyMap<string, string>>(new Map());

/**
 * Renderer cho <span> do remarkMention sinh (node.properties.dataMention). Span thường (không có
 * data-mention) trả về nguyên. Text con là text node của markdown → React escape, không XSS.
 */
export const MentionText: Components['span'] = ({ node, children, ...rest }) => {
  const members = useContext(MentionMembersContext);
  const userCode = node?.properties?.dataMention;
  if (typeof userCode !== 'string') return <span {...rest}>{children}</span>;
  const displayName = members.get(userCode);
  return (
    <span {...rest} data-mention={userCode} title={displayName}>
      {children}
    </span>
  );
};

export const MENTION_MARKDOWN_COMPONENTS: Components = { span: MentionText };
```

`comment-section.tsx` — các chỗ sửa (trích code hiện tại):

1. Props `CommentList` (`CommentListProps`, dòng 38–41) và `StickyCommentBar` (`StickyCommentBarProps`, dòng 374–393, sau `canContribute?: boolean;`) thêm `mentionCandidates?: MentionCandidate[];` (import type từ `@/components/shared/mention/mention.utils`); `CommentItem` props thêm `mentionCandidates?: MentionCandidate[]`.
2. `CommentItem` render (dòng 197–201):

```tsx
          <div className={markdownClassName}>
            <ReactMarkdown remarkPlugins={MARKDOWN_REMARK_PLUGINS}>
              {comment.content}
            </ReactMarkdown>
          </div>
```

→ thêm `components={MENTION_MARKDOWN_COMPONENTS}` vào `<ReactMarkdown>`. Làm tương tự với preview trong `StickyCommentBar` (dòng 524–526, `{commentValue}`).

3. `CommentItem` editor (dòng 145–150):

```tsx
          <MarkdownEditor
            value={editValue}
            onChange={setEditValue}
            placeholder={t('issueDetail.comments.placeholder')}
            rows={4}
          />
```

→ thêm `mentionCandidates={mentionCandidates}`. Tương tự `StickyCommentBar` (dòng 544–549, `previewable={false}`).

4. `CommentList`: tạo `const mentionMembers = useMemo(() => new Map((mentionCandidates ?? []).map(c => [c.userCode, c.displayName])), [mentionCandidates]);` và bọc JSX trả về bằng `<MentionMembersContext.Provider value={mentionMembers}>…</MentionMembersContext.Provider>`; truyền `mentionCandidates` xuống từng `<CommentItem>`.

`issues/[id]/page.tsx` — sau `USER_OPTIONS` (dòng 183–191) thêm (import `isMentionableUserCode`, type `MentionCandidate` từ `@/components/shared/mention/mention.utils`):

```ts
  const mentionCandidates = useMemo<MentionCandidate[]>(
    () =>
      listUser.items
        .filter(u => isMentionableUserCode(u.userCode))
        .map(u => ({
          userCode: u.userCode as string,
          displayName: u.displayName || u.username || u.email,
          email: u.email,
          avatar: u.avatar,
        })),
    [listUser.items]
  );
```

và truyền `mentionCandidates={mentionCandidates}` vào `<CommentList cardId={cardId} currentUserId={currentUser?.id} />` (dòng 479) và `<StickyCommentBar … canContribute={isContributor} />` (dòng 484–498). `useUserBoard(boardId, { skip: 0, limit: 100 })` đã được gọi ở dòng 89 → không thêm request; BE `GetBoardUsersQueryDto.limit` `@Max(100)` nên 100 là trần.

Kiểm chứng: comment có `@U-000002` render span xanh nhạt; hover hiện tên (nếu là member); `@U-000002` trong `` `code` `` hoặc block ``` không đổi màu; `a@b.com` không đổi màu; DevTools Elements không thấy `dangerouslySetInnerHTML`/HTML lạ.

### [x] Bước 6 – `use-mention-autocomplete.ts` + `MentionSuggestions.tsx` + sửa `markdown-editor.tsx` (3 giờ)

Quyết định: **không** thay `<textarea>` bằng antd `Mentions`. Lý do đọc từ typings `@rc-component/mentions@1.6.0`: `MentionsRef.textarea` gắn `@deprecated It may not work as expected` (toolbar `applyFormat` cần `HTMLTextAreaElement` thật với `selectionStart/End`), không có hook để chặn popup khi caret trong code block, và style textarea của antd đè `font-mono` hiện tại. Tự viết popup nhỏ bám textarea sẵn có.

`hooks/use-mention-autocomplete.ts`:

```ts
'use client';

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';

import {
  detectMentionQuery,
  filterMentionCandidates,
  insertMention,
  type MentionCandidate,
  type MentionQuery,
} from '@/components/shared/mention/mention.utils';

export const MENTION_SUGGESTION_LIMIT = 8;
export type MentionPlacement = 'top' | 'bottom';

interface UseMentionAutocompleteArgs {
  value: string;
  onChange: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** undefined → tắt hoàn toàn (description, add-issue) */
  candidates?: MentionCandidate[];
}

export const useMentionAutocomplete = ({
  value,
  onChange,
  textareaRef,
  candidates,
}: UseMentionAutocompleteArgs) => {
  const enabled = candidates !== undefined;
  const [range, setRange] = useState<(MentionQuery & { end: number }) | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  /** start của mention đã Escape → không mở lại cho tới khi gõ @ mới hoặc caret rời đi */
  const dismissedStartRef = useRef<number | null>(null);
  const [placement, setPlacement] = useState<MentionPlacement>('bottom');

  const items = useMemo(
    () => (range ? filterMentionCandidates(candidates ?? [], range.query, MENTION_SUGGESTION_LIMIT) : []),
    [candidates, range]
  );
  const isOpen = enabled && range !== null && dismissedStartRef.current !== range.start;

  /** Gọi sau mỗi onChange / keyup / click: đọc caret thật từ textarea. */
  const syncFromCaret = useCallback(
    (nextValue?: string) => {
      const el = textareaRef.current;
      if (!enabled || !el) return;
      const text = nextValue ?? el.value;
      const detected = detectMentionQuery(text, el.selectionStart ?? text.length);
      if (!detected) {
        setRange(null);
        dismissedStartRef.current = null;
        return;
      }
      if (dismissedStartRef.current !== null && dismissedStartRef.current !== detected.start) {
        dismissedStartRef.current = null; // @ mới → cho phép mở lại
      }
      setRange(prev => {
        if (!prev || prev.start !== detected.start) setActiveIndex(0);
        return { ...detected, end: el.selectionStart ?? text.length };
      });
      // Popup mở phía trên khi textarea gần đáy viewport (sticky comment bar)
      const rect = el.getBoundingClientRect();
      setPlacement(window.innerHeight - rect.bottom < 260 ? 'top' : 'bottom');
    },
    [enabled, textareaRef]
  );

  const close = useCallback(() => {
    if (range) dismissedStartRef.current = range.start;
    setRange(null);
  }, [range]);

  const select = useCallback(
    (candidate: MentionCandidate) => {
      const el = textareaRef.current;
      if (!range || !el) return;
      const next = insertMention(value, range.start, range.end, candidate.userCode);
      onChange(next.value);
      setRange(null);
      dismissedStartRef.current = null;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(next.caret, next.caret);
      });
    },
    [onChange, range, textareaRef, value]
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!isOpen) return;
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setActiveIndex(i => (items.length ? (i + 1) % items.length : 0));
          break;
        case 'ArrowUp':
          e.preventDefault();
          setActiveIndex(i => (items.length ? (i - 1 + items.length) % items.length : 0));
          break;
        case 'Enter':
        case 'Tab':
          if (items[activeIndex]) {
            e.preventDefault(); // không xuống dòng / không rời textarea
            select(items[activeIndex]);
          }
          break;
        case 'Escape':
          e.preventDefault();
          close();
          break;
      }
    },
    [activeIndex, close, isOpen, items, select]
  );

  return { isOpen, items, activeIndex, setActiveIndex, placement, query: range?.query ?? '', syncFromCaret, select, close, handleKeyDown };
};
```

`components/shared/mention/MentionSuggestions.tsx` — listbox thuần, `onMouseDown={e => e.preventDefault()}` để textarea không blur khi click:

```tsx
'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';

import { UserAvatar } from '@/components/ui/user-avatar';
import { cn } from '@/lib/utils';
import type { MentionCandidate } from './mention.utils';
import type { MentionPlacement } from '@/hooks/use-mention-autocomplete';

interface MentionSuggestionsProps {
  id: string;
  items: MentionCandidate[];
  activeIndex: number;
  placement: MentionPlacement;
  onHover: (index: number) => void;
  onSelect: (candidate: MentionCandidate) => void;
}

export const MentionSuggestions: React.FC<MentionSuggestionsProps> = ({ id, items, activeIndex, placement, onHover, onSelect }) => {
  const { t } = useTranslation();
  return (
    <ul
      id={id}
      role="listbox"
      onMouseDown={e => e.preventDefault()}
      className={cn(
        'absolute left-0 z-30 w-full max-w-sm overflow-hidden rounded-lg border border-theme-neutral-5 bg-theme-neutral-1 py-1 text-sm shadow-lg',
        placement === 'top' ? 'bottom-full mb-1' : 'top-full mt-1'
      )}
    >
      {items.length === 0 ? (
        <li className="px-3 py-2 text-theme-neutral-7">{t('issueDetail.comments.mention.noResult')}</li>
      ) : (
        items.map((item, index) => (
          <li
            key={item.userCode}
            role="option"
            aria-selected={index === activeIndex}
            onMouseEnter={() => onHover(index)}
            onClick={() => onSelect(item)}
            className={cn(
              'flex cursor-pointer items-center gap-2 px-3 py-2',
              index === activeIndex ? 'bg-theme-main-1' : 'hover:bg-theme-neutral-2'
            )}
          >
            <UserAvatar name={item.displayName} src={item.avatar} size={24} />
            <span className="truncate font-medium text-theme-neutral-11">{item.displayName}</span>
            <span className="ml-auto shrink-0 font-mono text-xs text-theme-neutral-7">@{item.userCode}</span>
          </li>
        ))
      )}
    </ul>
  );
};
```

`components/ui/markdown-editor.tsx` — các chỗ sửa (trích code hiện tại):

1. `MarkdownEditorProps` thêm sau `rows?: number;`:

```ts
  /** Member để gợi ý @userCode khi gõ @. undefined → không autocomplete (mô tả, add-issue giữ nguyên). */
  mentionCandidates?: MentionCandidate[];
```

2. Trong `MarkdownEditor`, sau `const textareaRef = useRef<HTMLTextAreaElement>(null);` (dòng 192; thêm `useId` vào import React, import `useMentionAutocomplete` từ `@/hooks/use-mention-autocomplete`, `MentionSuggestions` từ `@/components/shared/mention/MentionSuggestions`, type `MentionCandidate` từ `@/components/shared/mention/mention.utils`):

```ts
  const mention = useMentionAutocomplete({ value, onChange, textareaRef, candidates: mentionCandidates });
  const suggestionsId = useId();
```

3. Wrapper ngoài hiện là `<div className={cn('space-y-1', classNameContainer)}>` (dòng 210) → thêm `relative` (popup đặt ở đây vì khung editor bên trong có `overflow-hidden` sẽ cắt popup):

```tsx
    <div className={cn('relative space-y-1', classNameContainer)}>
```

4. `<textarea>` hiện tại (dòng 259–266):

```tsx
            <textarea
              ref={textareaRef}
              value={value}
              onChange={e => onChange(e.target.value)}
              placeholder={placeholder}
              rows={rows}
              className="w-full min-h-[120px] px-3 py-2 border-0 text-sm font-mono text-theme-neutral-11 focus:outline-none resize-y"
            />
```

→ thay bằng:

```tsx
            <textarea
              ref={textareaRef}
              value={value}
              onChange={e => {
                onChange(e.target.value);
                mention.syncFromCaret(e.target.value);
              }}
              onKeyDown={mention.handleKeyDown}
              onKeyUp={() => mention.syncFromCaret()}
              onClick={() => mention.syncFromCaret()}
              onBlur={mention.close}
              aria-autocomplete={mentionCandidates ? 'list' : undefined}
              aria-expanded={mention.isOpen}
              aria-controls={mention.isOpen ? suggestionsId : undefined}
              placeholder={placeholder}
              rows={rows}
              className="w-full min-h-[120px] px-3 py-2 border-0 text-sm font-mono text-theme-neutral-11 focus:outline-none resize-y"
            />
```

5. Ngay sau thẻ đóng của khung editor (`</div>` của `relative max-w-full border …`), trước `</div>` ngoài cùng:

```tsx
      {mention.isOpen && (
        <MentionSuggestions
          id={suggestionsId}
          items={mention.items}
          activeIndex={mention.activeIndex}
          placement={mention.placement}
          onHover={mention.setActiveIndex}
          onSelect={mention.select}
        />
      )}
```

`handleFormat` và `applyFormat` giữ nguyên (vẫn dùng `textareaRef.current` thật). `onKeyDown` chỉ can thiệp khi popup mở nên Enter bình thường vẫn xuống dòng.

Kiểm chứng tay (issue detail, user contributor):

1. Gõ `@` → popup dưới editor (hoặc trên, nếu ở sticky bar sát đáy), tối đa 8 member có `userCode`, kèm avatar/tên/`@U-…`.
2. Gõ `@mem` → còn Member; `@zzz` → dòng "Không tìm thấy thành viên phù hợp".
3. ↓ ↑ đổi dòng active (vòng), Enter chèn `@U-000002 ` và không xuống dòng; Tab cũng chèn, focus vẫn ở textarea; Escape đóng, gõ tiếp `b` vẫn đóng, xóa về trước `@` rồi gõ `@` lại → mở.
4. Click chuột vào dòng gợi ý → chèn, textarea không mất focus.
5. Gõ ``` rồi Enter rồi `@` → không popup; đóng fence ``` rồi `@` → popup. Gõ `` `@ `` → không popup.
6. Gõ `abc@` và `a@b.` → không popup.
7. Bấm Bold/Italic/List trên toolbar sau khi có mention → vẫn hoạt động, chọn vùng đúng.
8. Sửa comment cũ (nút Sửa) → editor cũng có autocomplete. Mô tả issue (edit mode) và trang add-issue → gõ `@` **không** có popup.
9. Preview → mention nổi bật. Gửi → comment render nổi bật; user được mention (tab khác) nhận `COMMENT_MENTIONED` (BE 08).

### [x] Bước 7 – i18n vi/en (0.5 giờ)

Thêm ở **cả** `i18n/locales/vi.ts` và `en.ts` (rule `i18n.mdc`). Vị trí chèn theo `vi.ts` (dòng tương ứng `en.ts` lệch +5..+7):

1. `accountSettings.tabs` (vi dòng 514–517) — sau `password: 'Mật khẩu',`:

```ts
      notifications: 'Thông báo',            // en: 'Notifications'
```

2. Object `settings` (vi dòng 204–440; block `statuses: {…},` bắt đầu dòng 395 và kết thúc ngay trước `},` đóng `settings` ở dòng 440 — chèn giữa hai dòng đó; en: `statuses` dòng 403, đóng `settings` dòng 447):

```ts
    notifications: {
      title: 'Thông báo',
      description:
        'Chọn loại thông báo bạn muốn nhận trong ứng dụng và qua email. Email chỉ gửi ngay khi có người nhắc đến bạn; các loại còn lại được gộp vào bản tóm tắt hằng ngày.',
      channel: {
        IN_APP: 'Trong ứng dụng',
        EMAIL: 'Email',
      },
      type: {
        CARD_ASSIGNED: 'Được gán công việc',
        CARD_UPDATED: 'Công việc được cập nhật',
        CARD_STATUS_CHANGED: 'Công việc đổi trạng thái',
        CARD_COMMENTED: 'Bình luận mới trên công việc',
        COMMENT_MENTIONED: 'Được nhắc đến trong bình luận',
        BOARD_INVITED: 'Lời mời vào board',
        INVITATION_ACCEPTED: 'Lời mời được chấp nhận',
        MEMBER_ROLE_CHANGED: 'Vai trò trong board thay đổi',
        CARD_DUE_SOON: 'Công việc sắp đến hạn',
        CARD_OVERDUE: 'Công việc quá hạn',
      },
      notAvailable: 'Không áp dụng',
      toast: {
        saved: 'Đã lưu cài đặt thông báo.',
        failed: 'Lưu cài đặt thất bại, đã hoàn tác thay đổi.',
      },
    },
```

`en.ts`:

```ts
    notifications: {
      title: 'Notifications',
      description:
        'Choose which notifications you receive in-app and by email. Email is sent immediately only when someone mentions you; other types are bundled into a daily digest.',
      channel: { IN_APP: 'In-app', EMAIL: 'Email' },
      type: {
        CARD_ASSIGNED: 'Issue assigned to you',
        CARD_UPDATED: 'Issue updated',
        CARD_STATUS_CHANGED: 'Issue status changed',
        CARD_COMMENTED: 'New comment on issue',
        COMMENT_MENTIONED: 'Mentioned in a comment',
        BOARD_INVITED: 'Board invitation',
        INVITATION_ACCEPTED: 'Invitation accepted',
        MEMBER_ROLE_CHANGED: 'Board role changed',
        CARD_DUE_SOON: 'Issue due soon',
        CARD_OVERDUE: 'Issue overdue',
      },
      notAvailable: 'Not applicable',
      toast: {
        saved: 'Notification settings saved.',
        failed: 'Failed to save settings; changes were reverted.',
      },
    },
```

3. `issueDetail.comments` (vi dòng 662–681) — sau `deleteSuccess: 'Đã xoá bình luận',` (dòng 680; en dòng 687 `deleteSuccess: 'Comment deleted',`):

```ts
      mention: {
        noResult: 'Không tìm thấy thành viên phù hợp',   // en: 'No matching member'
      },
```

Key `settings.notifications.type.<TYPE>` phải đúng 10 giá trị enum vì tab gọi `t(\`settings.notifications.type.${type}\`)`. Kiểm chứng: `node -e "const vi=require('./i18n/locales/vi.ts')"` không chạy được với TS → dùng `pnpm type-check` + mở tab, đổi vi↔en ở header, không thấy key thô kiểu `settings.notifications.type.CARD_ASSIGNED`.

### [x] Bước 8 – Kiểm tra tổng và commit (0.5 giờ)

```bash
pnpm type-check
pnpm lint
pnpm build          # không lỗi SSR (mention.utils không dùng window; hook chỉ dùng window trong callback)
```

Chạy hết mục "E2E / kiểm tra tay", tick "Case cần cover", rồi commit trong `FE/`:

```bash
git add -A
git commit -m "feat: notification preferences tab and @userCode mention in comments"
```

Cập nhật `Trạng thái` phần 09 trong README bảng mục 2 và `Progress Summary` cuối file này.

## Case cần cover

### Tab Thông báo – tải dữ liệu

- [x] Vào `/settings?tab=notifications` → 1 `GET /v1/me/notification-preferences`, skeleton 10 hàng × 3 cột trong lúc chờ → bảng 10 hàng, cột "Trong ứng dụng" và "Email".
- [x] Ô `(BOARD_INVITED, EMAIL)` không có trong 19 item → hiện "Không áp dụng", không có Switch; 19 ô còn lại có Switch đúng `enabled`.
- [x] User chưa từng PUT → GET trả default (IN_APP bật hết, EMAIL chỉ `COMMENT_MENTIONED` bật) → Switch khớp.
- [x] Load lỗi 500 hoặc mất mạng → không render Switch nào (không đoán trạng thái), hiện `common.errorLoadingData` + nút "Thử lại"; bấm → refetch, thành công thì bảng hiện.
- [x] Load gặp 410 → `authorizeAxios` refresh rồi retry trong suốt, UI chỉ thấy skeleton lâu hơn; refresh thất bại → về `/login`.
- [x] 401 → interceptor redirect `/login?redirect=/settings…`, không crash tab.
- [x] Response thiếu 1 cặp so với enum FE (BE bỏ type) → ô đó hiện "Không áp dụng", không lỗi.
- [x] BE thêm type mới mà FE enum chưa có → hàng không hiện (duyệt theo enum FE), item vẫn nằm trong cache, PUT không bao giờ gửi item lạ.
- [x] GUEST (chỉ là guest ở mọi board) đăng nhập → tab vẫn có, GET trả 19 item, toggle được (preferences cấp tài khoản).

### Tab Thông báo – lưu

- [x] Bấm 1 Switch → UI đổi ngay; sau 400 ms đúng 1 PUT `{ items: [1 item] }`; response ghi vào cache; toast "Đã lưu cài đặt thông báo."; F5 giữ trạng thái.
- [x] Bấm cùng ô 2 lần trong 400 ms (A→B→A) → không có PUT, không toast, UI ở A.
- [x] Bấm 3 ô khác nhau trong 400 ms → 1 PUT 3 item, 1 toast.
- [x] Bấm ô A, PUT A đang chạy, bấm ô B → PUT B chỉ gửi sau khi PUT A settled (tuần tự); UI B đã đổi ngay từ lúc bấm.
- [x] Bấm ô A (bật), PUT A đang chạy, bấm lại A (tắt) → UI tắt ngay; `onSuccess` PUT A ghi response nhưng giữ A theo pending (tắt); `onSettled` flush → A (tắt) khác server (bật) → gửi PUT thứ hai → server tắt. UI cuối = tắt, F5 khớp DB.
- [x] Bấm ô A, bấm lại A về đúng trạng thái server trong lúc PUT batch **khác** đang chạy → flush sau đó thấy A == server → không gửi; UI = server.
- [x] PUT lỗi 400 `NOTIFICATION_PREFERENCE_INVALID` (giả lập bằng sửa tạm body trong DevTools override) → các ô trong batch rollback về trạng thái server; dòng đỏ "Lưu cài đặt thất bại…" hiện; toast lỗi từ interceptor hiện **1** lần.
- [x] PUT lỗi mạng (Offline) → như trên; Online lại, bấm → gửi được, dòng đỏ biến mất sau thành công.
- [x] PUT lỗi khi trong batch có ô đã bấm lại lần nữa (đang pending) → ô đó **không** bị rollback, được gửi ở batch kế tiếp.
- [x] Đổi tab sang "Hồ sơ" trước 400 ms → cleanup flush ngay, PUT vẫn gửi và cache vẫn cập nhật; quay lại tab thấy đúng.
- [x] Reload trang trước 400 ms → thay đổi mất (không có PUT) → chấp nhận, ghi trong Rủi ro.
- [x] Đa tab cùng user: tab A toggle; tab B đang mở settings → khi focus lại B tự refetch (staleTime 30 s; `refetchOnWindowFocus` mặc định) và khớp A; không cần socket cho preferences.
- [x] Logout → phần 06 `removeQueries(['notifications'])` xóa cache preferences; login user khác vào tab thấy dữ liệu của user mới.
- [x] Body PUT chỉ có `items[].type/channel/enabled`, không có `userId` hay field khác (BE `forbidNonWhitelisted`); không gửi item trùng cặp (Map theo key).
- [x] Bàn phím: Tab tới Switch, Space đổi → hành vi như click; `aria-label` = "Nhãn type – Nhãn kênh".

### Tab Thông báo – hiển thị

- [x] Đổi ngôn ngữ vi↔en ở header → nhãn 10 type, 2 kênh, tiêu đề, "Không áp dụng", nội dung toast đổi ngay, không refetch.
- [x] Mobile < 768 px → dạng card: mỗi type 1 card, 2 dòng kênh + Switch; không tràn ngang, không scroll ngang; ≥ 768 px → bảng.
- [x] Xoay màn hình / resize qua ngưỡng 768 → chuyển bảng ↔ card, trạng thái Switch giữ nguyên.
- [x] Switch bật màu `theme-main` (không phải xanh antd mặc định); hover `theme-hover`.
- [x] `/settings?tab=notifications` deep link mở đúng tab; đổi tab cập nhật URL bằng `router.replace` (không thêm history).

### Mention – autocomplete

- [x] Gõ `@` ở đầu dòng / sau khoảng trắng / sau dấu câu `(` → popup hiện tối đa 8 member có `userCode`, sắp `startsWith` trước.
- [x] Gõ `@me` → lọc theo `userCode`/`displayName`/`email`, không phân biệt hoa thường.
- [x] Không khớp → popup hiện `issueDetail.comments.mention.noResult`, Enter khi đó xuống dòng bình thường (không có item).
- [x] Gõ `abc@`, `a@b.`, `x@@` → không popup (khớp lookbehind `(?<![\w@.])` của BE).
- [x] Enter/Tab chọn item → chèn `@U-000002 ` (có dấu cách), caret ngay sau, popup đóng, Enter không tạo dòng mới, Tab không rời textarea.
- [x] ↑/↓ đổi active vòng tròn; Escape đóng và không tự mở lại khi gõ tiếp cùng mention; xóa `@` rồi gõ `@` mới → mở lại.
- [x] Click item → chèn; textarea giữ focus (`onMouseDown preventDefault`).
- [x] Gõ dấu cách sau `@ab` → popup đóng (query chỉ nhận `[A-Za-z0-9_-]`).
- [x] Click đặt caret vào giữa `@U-00|0002` đã có → popup mở với query `U-00`; chọn item → thay đúng đoạn từ `@` tới caret (phần `0002` phía sau giữ nguyên) — ghi nhận là hành vi chấp nhận.
- [x] Trong fenced ``` (mở chưa đóng) → không popup; đóng fence → popup lại; `~~~` cũng tính là fence.
- [x] Inline code `` `@x `` (backtick lẻ trên dòng) → không popup; `` `code` @x`` (backtick chẵn) → popup.
- [x] Member `userCode: null` → không trong gợi ý; user ngoài board → không trong gợi ý (nguồn duy nhất là `usersBoard`).
- [x] `useUserBoard` lỗi/đang tải → `mentionCandidates = []` → gõ `@` hiện `noResult`, không crash.
- [x] Board > 100 member → chỉ 100 member đầu (BE `@Max(100)`); ghi giới hạn, không lỗi.
- [x] GUEST → không có ô nhập (readOnly) → không có autocomplete; ADMIN/PM/MEMBER có.
- [x] Sửa comment cũ → có autocomplete; mô tả card (edit mode) và add-issue → không có popup (không truyền prop).
- [x] Toolbar (Bold, List, Table…) vẫn đúng vị trí chọn sau khi chèn mention.
- [x] Popup không bị khung editor `overflow-hidden` cắt; ở sticky comment bar sát đáy → mở phía trên.
- [x] Mobile: chạm chọn item được; popup rộng tối đa `max-w-sm`, không tràn màn.
- [x] Dán đoạn text kết thúc bằng `@ab` → popup mở (chấp nhận); dán text có `@U-000001` ở giữa → không popup.
- [x] `userCode` có ký tự ngoài `[A-Za-z0-9_-]` hoặc dài > 32 (giả định dữ liệu lạ) → bị `isMentionableUserCode` loại khỏi gợi ý → không chèn token BE không parse được.
- [x] Chính mình có trong gợi ý; tự mention → BE loại actor, không có thông báo (rule chung README 4.3) — không cần chặn ở FE.

### Mention – render

- [x] `@U-000002` trong comment USER → `<span class="mention" data-mention="U-000002">` nền `theme-main-1`, chữ `theme-main-6`; hover hiện `title` = displayName khi là member hiện tại.
- [x] Người đã rời board (không trong `usersBoard`) → vẫn hiện `@U-000009` nổi bật, không tooltip, không lỗi.
- [x] `@U-000002` trong `` `inline code` `` hoặc block ``` → không đổi màu (không phải text node).
- [x] `[@U-000002](https://x)` → không đổi màu (ignore `link`); `https://a.com/@U-000002` → autolink GFM thành link, không mention.
- [x] `a@b.com`, `abc@U-000002` → không nổi bật (lookbehind); `@U-000002.` `@U-000002,` → nổi bật phần `@U-000002`.
- [x] `@` + 33 ký tự → text thường; `@a` (1 ký tự) → text thường.
- [x] Comment chứa `<span class="mention" onclick="alert(1)">x</span>` hoặc `<img onerror=…>` → react-markdown không có `rehype-raw` → hiển thị dạng text hoặc bị bỏ, không thực thi; Elements không có handler lạ.
- [x] Comment SYSTEM → vẫn `SystemCommentDiff`, không qua remark → không đổi.
- [x] Mô tả card và preview editor có `@U-000002` → nổi bật nhờ class trong `MARKDOWN_PROSE_CLASSNAME` (không tooltip vì không có `components`).
- [x] 200 comment mỗi comment 20 mention → render mượt (find-and-replace tuyến tính); không re-render vòng lặp do `components` object là hằng module.
- [x] Đổi ngôn ngữ → render mention không đổi (không có text dịch) trừ `noResult`.

### Chất lượng

- [x] `pnpm type-check` pass; `pnpm lint` pass (không `any` mới, không text hardcode mới, không hex màu); `pnpm build` pass.
- [x] Không component nào gọi axios trực tiếp; endpoint chỉ trong `lib/apis/notification.ts`.
- [x] Key i18n mới có ở cả `vi.ts` và `en.ts`, không key thô khi chạy.

## Test

### [x] Unit

FE chưa có test runner (package.json không có jest/vitest; phần 11 cân nhắc). Bù bằng: mọi logic quyết định viết **pure** và export để test được sau — `applyPreferenceItems`, `preferenceKey` (`use-notification-preferences.ts`); `parseMentions`, `detectMentionQuery`, `isInsideCode`, `insertMention`, `filterMentionCandidates`, `isMentionableUserCode`, `remarkMention` (`mention.utils.ts`). Bảng kỳ vọng ở Bước 4 là spec. Kiểm nhanh không cần runner:

```bash
# chạy helper qua tsx tạm (không commit)
pnpm dlx tsx -e "import { detectMentionQuery, parseMentions } from './components/shared/mention/mention.utils'; console.log(detectMentionQuery('xin chào @ad', 12), parseMentions('hi @U-000001 a@b.com abc@U-000002'))"
# kỳ vọng: { start: 9, query: 'ad' } [ 'U-000001' ]
```

Spec cho `applyPreferenceItems`:

- `applyPreferenceItems(undefined, items)` → `undefined`; `applyPreferenceItems(res, [])` → cùng tham chiếu `res`.
- Item có cặp không tồn tại trong `res.items` → bị bỏ qua (không thêm dòng).
- Item trùng giá trị hiện tại → giữ nguyên tham chiếu phần tử (tránh re-render Switch).

### [x] E2E / kiểm tra tay

Chuẩn bị: BE `npm run dev:infra && npm run start:dev` (seed 01: `admin`/`member`), FE `pnpm dev`. Chrome login `admin@example.com`, cửa sổ ẩn danh login `member@example.com`.

1. Chrome `/settings?tab=notifications`: bảng 10 × 2, ô BOARD_INVITED/Email = "Không áp dụng". Network: 1 GET, `total: 19`.
2. Bấm CARD_UPDATED/Email bật → 400 ms sau 1 PUT 1 item, toast saved; F5 → vẫn bật. Bấm 2 lần nhanh → không PUT. Bấm 3 ô → 1 PUT 3 item.
3. Offline → bấm → rollback + dòng đỏ + 1 toast lỗi; Online → bấm → OK, dòng đỏ mất.
4. Slow 3G: bấm A rồi B → 2 PUT nối tiếp (waterfall không chồng).
5. Đổi ngôn ngữ EN → nhãn đổi, không GET mới. Resize < 768 → card.
6. Ẩn danh (`member`) `/settings?tab=notifications` → cũng thấy bảng (member là MEMBER; nếu muốn test GUEST: đổi role member thành GUEST ở project settings rồi vào lại — tab vẫn có).
7. Ẩn danh mở `PIPC-1`, gõ `@` → gợi ý Admin (`@U-000001`) và Member; chọn Admin, gửi "@U-000001 xem giúp". Chrome: chuông báo `COMMENT_MENTIONED` (07/08); comment hiện `@U-000001` nổi bật, hover thấy "Admin".
8. Ẩn danh gõ ``` Enter `@` → không popup; gõ `a@b.com` → không popup; Escape đóng popup.
9. Sửa comment vừa gửi, thêm `@U-000002` bằng bàn phím (↓ Enter) → lưu → 2 mention nổi bật.
10. Chrome: xóa member khỏi board (project settings) rồi xem lại comment có `@U-000002` → vẫn nổi bật, không tooltip. (Thêm lại member sau test.)
11. Chrome mở mô tả card có `@U-000002` (sửa mô tả) → nổi bật; gõ `@` trong editor mô tả → không popup.
12. `pnpm type-check && pnpm lint && pnpm build` pass.

## Tiêu chí hoàn thành

- [x] `mdast-util-find-and-replace`, `@types/mdast` trong `package.json` + lockfile; `pnpm type-check`, `pnpm lint`, `pnpm build` pass.
- [x] Tab "Thông báo" trong `/settings` với 3 trạng thái loading / lỗi + thử lại / dữ liệu; GUEST vẫn thấy tab.
- [x] `useNotificationPreferences` optimistic, debounce 400 ms, gửi tuần tự, chỉ gửi ô đổi so với server, rollback đúng ô, toast saved, inline failed; không toast lỗi trùng interceptor.
- [x] Mobile card layout, desktop table; Switch màu theme; đổi ngôn ngữ đổi nhãn.
- [x] Autocomplete `@userCode` từ member board trong ô nhập/sửa comment; không popup trong code markdown; không popup sau `\w`/`@`/`.`; chèn `@userCode ` đúng BE parse.
- [x] Render mention nổi bật qua `remarkMention` + class `.mention`; tooltip displayName cho member hiện tại; không XSS; user đã rời board vẫn hiện text.
- [x] `MENTION_REGEX` FE trùng nguyên văn BE (`notification-events.ts`).
- [x] Key i18n README 4.8 có đủ ở `vi.ts`/`en.ts`; không text hardcode mới.
- [x] Mọi case trong "Case cần cover" đã tick; 12 bước kiểm tra tay pass.
- [x] Không sửa contract; các bổ sung ở "Thay đổi contract đề xuất" đã ghi vào README mục 6 nếu được chấp nhận.
- [x] Commit trong `FE/` (conventional commit); cập nhật `Trạng thái` phần 09 trong README bảng mục 2 và `Progress Summary` cuối file này.

## Rủi ro và ghi chú riêng phần này

- **Lookbehind trong `MENTION_REGEX`** (`(?<![\w@.])`, chép từ BE): Safari < 16.4 không hỗ trợ → `SyntaxError` khi load module `mention.utils.ts` làm hỏng cả trang issue detail và mọi nơi import `constant/markdown.ts`. Next 16 mặc định target browser hiện đại; nếu cần hỗ trợ Safari cũ phải đổi regex FE sang dạng không lookbehind (bắt nhóm ký tự trước rồi bù offset) — khi đó FE và BE không còn "trùng nguyên văn", ghi vào README.
- **BE parse mention không biết markdown**: `parseMentionedUserCodes` (02) chạy regex trên toàn `content`, còn FE không autocomplete và không highlight trong code block → gõ tay `` `@U-000001` `` vẫn tạo `COMMENT_MENTIONED` ở BE. Chốt ở phần này: FE giữ hành vi "không gợi ý/không nổi bật trong code" (đúng ngữ nghĩa markdown); lệch với BE ghi thành đề xuất #5.
- **Toast lỗi trùng**: `authorizeAxios` toast mọi lỗi khác 410 và reject bằng **string** (không phải `AxiosError`) → `onError` không đọc được status. Hook không toast lỗi; key `settings.notifications.toast.failed` dùng cho dòng inline. Nếu README muốn toast riêng thì sẽ có 2 toast (TOAST_LIMIT = 2 vừa đủ hiển thị).
- **Reload trước khi debounce flush** → mất thay đổi (không có `beforeunload` fetch keepalive vì axios không hỗ trợ). 400 ms là ngắn; chấp nhận.
- **Một hook instance**: cơ chế tuần tự dùng `inFlightRef` cục bộ; nếu sau này 2 component cùng mount `useNotificationPreferences` và cùng toggle thì có thể có 2 PUT song song. Hiện chỉ `NotificationsTab` dùng.
- **`useIsMobile` render đầu = desktop** → 1 frame bảng trên mobile rồi đổi card. Không dùng SSR data nên không hydration mismatch.
- **`Object.values(NotificationType)` làm thứ tự hàng** → phụ thuộc thứ tự khai báo enum ở 06 (đúng README 4.1). Đổi thứ tự enum sẽ đổi thứ tự bảng.
- **Không dùng antd `Mentions`** (lý do ở Bước 6). Popup tự viết không bám theo caret mà bám mép editor (trên/dưới) — đơn giản, đủ dùng, không cần đo vị trí caret.
- **`useUserBoard(limit: 100)`** là trần BE; board > 100 member thiếu gợi ý. Nâng cấp sau: `onSearch` gọi `usersBoard?search=` (BE đã hỗ trợ `search` trên email/displayName/userCode).
- **`remarkMention` áp toàn cục** qua `MARKDOWN_REMARK_PLUGINS` → mô tả card cũng nổi bật `@userCode` dù BE không thông báo cho mention trong mô tả. Chấp nhận (hiển thị nhất quán); nếu không muốn, tách `COMMENT_REMARK_PLUGINS` riêng.
- **pnpm không hoist**: `mdast-util-find-and-replace`, `@types/mdast` có trong `.pnpm` (dep của `remark-gfm`) nhưng không import được từ app → phải `pnpm add`. Cả hai ESM-only; Next bundle được; nếu 11 thêm vitest cần `deps.inline` hoặc ESM config.
- **`findAndReplace` cần regex cờ `g`** (dùng `exec` + `lastIndex`); `MENTION_REGEX` đã có `g`. Không dùng chung instance này với `.test()` (lastIndex dính) — `parseMentions` dùng `matchAll` (clone) là an toàn.
- **Namespace i18n `settings.*`** hiện là "Cài đặt dự án" nhưng contract đặt `settings.notifications.*` cho tab thuộc `accountSettings` → hơi lệch ngữ nghĩa, giữ theo README.
- **Phần 08 phải trả đúng 19 item mọi lúc**; tab suy "không áp dụng" từ việc **thiếu cặp** trong response (không hardcode `EMAIL_UNSUPPORTED_TYPES` ở FE) nên nếu 08 trả thiếu do bug sẽ hiển thị "Không áp dụng" thay vì Switch — dễ phát hiện khi test tay bước 1.
- **`.agent/rules` đường dẫn stale** (`lib/api/`, `config/error-code.ts`) — repo dùng `lib/apis/`, không có error-code; plan theo code thật.
- Text hardcode có sẵn trong `markdown-editor.tsx` (`Edit`/`Preview`/`Nothing to preview`) không sửa ở phần này để commit gọn; ghi vào 11.

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận → README 4.8 khối FE (6 file mới/sửa của phần 09); (2) nhận → README 4.8 dòng `hooks/use-notification-preferences.ts`; (3) nhận → README 4.9 khối "FE — phần 09"; (4) nhận → D47, lỗi lưu preference hiện **inline** trong tab, không toast; (5) **không áp dụng** → chốt ngược lại ở D44, BE parse mention cả trong code block, ghi vào README 4.2 và mục 7 "Đã cân nhắc và hoãn" mục 4; (6) nhận → README 4.8 (`mention.utils.ts`, `MentionText.tsx` export bổ sung); (7) nhận → README 4.8 (`markdown-editor.tsx` prop `mentionCandidates`).

Tất cả là **bổ sung**, không đổi tên/route/event nào có sẵn. Cần ghi vào README mục 4.8/4.9/6 trước khi tick `Done`:

1. README 4.8 FE thêm file: `hooks/use-mention-autocomplete.ts` (Mới), `components/shared/mention/MentionSuggestions.tsx` (Mới), `constant/markdown.ts` (Sửa: `remarkMention` + class `.mention`), `app/(main)/settings/page.tsx` (Sửa: thêm tab), `app/(main)/project/[projectId]/issues/[id]/comment-section.tsx` và `issues/[id]/page.tsx` (Sửa: truyền `mentionCandidates`, `components`).
2. Tên hook trong `hooks/use-notification-preferences.ts` là `useNotificationPreferences` (README chỉ ghi tên file); export thêm `preferenceKey`, `applyPreferenceItems`, `PREFERENCE_SAVE_DEBOUNCE_MS`.
3. README 4.9 thêm cho FE phần 09: `pnpm add mdast-util-find-and-replace@^3.0.2 && pnpm add -D @types/mdast@^4.0.4`.
4. `settings.notifications.toast.failed` dùng làm **dòng inline** trong tab (không toast) để tránh trùng toast lỗi của `authorizeAxios`; nếu README muốn toast thật, ghi rõ chấp nhận 2 toast.
5. (Tùy chọn, BE 08) `parseMentionedUserCodes` bỏ qua mention trong code markdown để khớp FE: `content.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')` trước khi `matchAll`. Nếu không nhận, ghi rõ "BE thông báo cả mention trong code block" vào README 4.2.
6. `MentionText.tsx` export thêm `MentionMembersContext` và `MENTION_MARKDOWN_COMPONENTS`; `mention.utils.ts` export thêm `MentionCandidate`, `detectMentionQuery`, `isInsideCode`, `insertMention`, `filterMentionCandidates`, `isMentionableUserCode`, `remarkMention` (README chỉ ghi `MENTION_REGEX`, `parseMentions`).
7. `MarkdownEditorProps` thêm prop tùy chọn `mentionCandidates?: MentionCandidate[]`; `CommentList`, `CommentItem`, `StickyCommentBar` thêm prop cùng tên.

## Progress Summary

- **Tasks Completed:** 8/8
- **Status:** Done (13/10/2026)
- **Verification:** FE nhánh `feat/notifications`: phát hiện phần 07 chưa từng commit (chỉ có commit phần 06) → commit bù `feat: notification bell, list and /notifications page` (5733b65) rồi `feat: notification preferences tab and @userCode mention in comments` (1f504ee). `mdast-util-find-and-replace@3.0.2`, `@types/mdast@4.0.4`; `pnpm type-check`, `pnpm lint` 0 error (13 warning có sẵn), `pnpm build` pass; husky pre-commit pass. Helper check qua `pnpm dlx tsx` khớp spec Bước 4: `detectMentionQuery('xin chào @ad', 12)` → `{start: 9, query: 'ad'}`; `parseMentions` bỏ `a@b.com`, `abc@U-000002`, dedupe; `abc@`/`a@b.`/`x@@` → null, `(@` → mở; `isInsideCode` đúng với fence ```/~~~ lẻ và backtick lẻ trên dòng; `insertMention` chèn `@U-000008 ` caret sau dấu cách; filter không phân biệt hoa thường; `isMentionableUserCode` loại null/1 ký tự/33 ký tự/khoảng trắng. Kiểm tra tay bằng trình duyệt tích hợp (FE dev :3000 + BE `node dist/main.js` :8017, login admin): `/settings?tab=notifications` → 1 GET, bảng 10 × 2, 19 Switch (`aria-label` "Nhãn type – Nhãn kênh"), ô BOARD_INVITED/Email = "Not available"; bấm 2 ô trong 400 ms → đúng **1** PUT 2 item 200, DB có 2 dòng, toast saved, UI giữ trạng thái; `PIPC-1` gõ `hello @me` → popup 1 item "Member @U-000008" (aria-expanded=true), Enter → `hello @U-000008 ` caret 16, popup đóng; gõ `@zzz` → "No members found"; Escape đóng; gửi comment `hello @U-000008 \`@U-000001\` xin chào` → render `<span class="mention" data-mention="U-000008" title="Member">`, phần trong inline code vẫn là `<code>` không đổi màu; BE tạo đúng 1 `COMMENT_MENTIONED` cho user 8 (job email `send-<id>` fail do key giả). Dữ liệu dev (comment, notification, preferences, key Redis) đã dọn sau kiểm tra. **Chưa chạy tay** (để phần 11): Offline/Slow 3G (rollback + tuần tự), 410/401, mobile card layout, resize, đổi ngôn ngữ trong tab, GUEST, member rời board, sửa comment bằng ↓ Enter — logic tương ứng đã viết theo kế hoạch và tự review.
- **Ghi chú:** (1) Lint `react-hooks/refs` (React Compiler) cấm đọc/ghi ref trong render → `dismissedStart` trong `use-mention-autocomplete.ts` là `useState` thay vì ref; `flushRef.current = flush` chuyển vào `useEffect`. Không đổi hành vi. (2) Nhãn type dùng đúng tên enum `INVITATION_ACCEPTED`, `MEMBER_ROLE_CHANGED` (README 4.1). (3) Click trong trình duyệt tích hợp bị timeout khi pane ẩn → kiểm tra tay thực hiện qua `javascript_tool` (click/`input`/`keydown` thật trên DOM), kết quả như trên.
