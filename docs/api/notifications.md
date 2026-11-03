# Notifications API

All notification endpoints require an authenticated user via the `accessToken` cookie or a Bearer token
and only ever return notifications that belong to the current user. The user id always comes from the
token; no endpoint accepts a user id from the client.

Notes shared by all endpoints:

- Responses go through the global response envelope. `GET /v1/me/notifications` returns
  `{ items, total, nextCursor, unreadCount }` unchanged (paginated branch); every other endpoint returns `{ "item": ... }`.
- `unreadCount` is always the global unread total of the current user, regardless of filters.
- Dates are ISO 8601 timestamps (`readAt`, `createdAt` are strings, never Date objects).
- Rows belonging to another user are reported as `404 NOTIFICATION_NOT_FOUND`, never `403`, so ids cannot be probed.
- The backend never renders sentences. FE maps `type` to an i18n key (`notifications.text.<TYPE>`) and interpolates `payload`.
  Switching the UI language does not require a new request.
- `payload` is a snapshot taken when the event happened: it stays renderable after the card, board or actor changed or was removed.
  Navigating to a card or board that was deleted afterwards returns 404 from that endpoint; FE should toast, not crash, and still mark the row read.
- A new comment only notifies the users it mentions with `@userCode` (`COMMENT_MENTIONED`); there is no generic "new comment" notification.
- `actor` is `null` for system notifications (due-date reminders) or when the actor account was hard deleted.
  FE shows `payload.actorDisplayName` and falls back to the `notifications.unknownActor` key.
- Before the Socket.IO channel exists, FE keeps tabs in sync by refetching `unread-count` and the first page on window focus.
  Do not poll on an interval shorter than 30 seconds.

## NotificationDto

```json
{
  "id": 152,
  "type": "CARD_ASSIGNED",
  "actor": { "id": 3, "displayName": "Member", "avatar": null },
  "boardId": 1,
  "cardId": 87,
  "commentId": null,
  "invitationId": null,
  "payload": {
    "boardTitle": "PIPC Board",
    "boardCode": "PIPC",
    "cardCode": "PIPC-2",
    "cardTitle": "Fix login",
    "actorDisplayName": "Member"
  },
  "readAt": null,
  "createdAt": "2026-09-26T08:12:00.000Z"
}
```

Field notes:

| Field        | Type                                                   | Nullable | Notes                                                                                  |
| ------------ | ------------------------------------------------------ | -------- | -------------------------------------------------------------------------------------- |
| id           | number                                                 | no       | Notification id.                                                                       |
| type         | `CARD_ASSIGNED \| CARD_UPDATED \| CARD_STATUS_CHANGED \| COMMENT_MENTIONED \| BOARD_INVITED \| INVITATION_ACCEPTED \| MEMBER_ROLE_CHANGED \| CARD_DUE_SOON \| CARD_OVERDUE` | no | Drives the i18n key and the navigation target. |
| actor        | `{ id, displayName, avatar }`                          | yes      | Live user data; `null` for system rows or a hard-deleted actor.                        |
| boardId      | number                                                 | yes      | Board the row belongs to.                                                              |
| cardId       | number                                                 | yes      | Set for `CARD_*` and comment types.                                                    |
| commentId    | number                                                 | yes      | Set for `COMMENT_MENTIONED`. Navigation only; the comment may already be deleted. |
| invitationId | number                                                 | yes      | Set for `BOARD_INVITED` and `INVITATION_ACCEPTED`.                                     |
| payload      | object                                                 | no       | Snapshot keyed by `type`, see the payload table below.                                 |
| readAt       | string                                                 | yes      | `null` while unread.                                                                   |
| createdAt    | string                                                 | no       | Ordering key together with `id`.                                                       |

Payload keys per type (`boardTitle`, `boardCode` are always present; `actorDisplayName` is absent for system rows):

| Type                  | Extra payload keys                                                      |
| --------------------- | ----------------------------------------------------------------------- |
| `CARD_ASSIGNED`       | `cardCode`, `cardTitle`                                                 |
| `CARD_UPDATED`        | `cardCode`, `cardTitle`, `changedFields: string[]` (history delta keys) |
| `CARD_STATUS_CHANGED` | `cardCode`, `cardTitle`, `fromColumn`, `toColumn` (raw column titles)   |
| `COMMENT_MENTIONED`   | `cardCode`, `cardTitle`, `commentExcerpt` (max 120 chars)               |
| `BOARD_INVITED`       | `role`, `invitationToken` (open `/invitations/{invitationToken}`)       |
| `INVITATION_ACCEPTED` | `role`                                                                  |
| `MEMBER_ROLE_CHANGED` | `oldRole`, `newRole`                                                    |
| `CARD_DUE_SOON`       | `cardCode`, `cardTitle`, `dueDate` (`YYYY-MM-DD`)                       |
| `CARD_OVERDUE`        | `cardCode`, `cardTitle`, `dueDate`, `daysOverdue`                       |

## GET /v1/me/notifications

### Summary

Cursor-paginated notifications of the current user, newest first (`createdAt desc, id desc`).

### Auth

- Required: yes
- Mechanism: `accessToken` cookie or `Authorization: Bearer <accessToken>`
- Permission: any authenticated user; only own rows are returned

### Request

Path params: none.

Query params:

| Param      | Type    | Required | Default | Notes                                                                                       |
| ---------- | ------- | -------- | ------- | ------------------------------------------------------------------------------------------- |
| cursor     | string  | no       | —       | `nextCursor` of the previous page (base64url, max 128 chars). Empty string = first page.    |
| limit      | number  | no       | 20      | Integer 1..50. Values above 50 are rejected, not clamped.                                   |
| unreadOnly | boolean | no       | false   | Send `true` or `1`. Any other value is treated as `false`.                                  |
| boardId    | number  | no       | —       | Integer >= 1. A board the user does not belong to simply yields an empty page, not an error. |

Body: none.

Validation: unknown query fields are rejected with `400`; `limit` must be an integer in `1..50`; `boardId` must be an integer >= 1;
a cursor that cannot be decoded returns `400` with `errorCode: NOTIFICATION_INVALID_CURSOR`.

### Success Response

Status: `200 OK`

```json
{
  "items": [
    {
      "id": 152,
      "type": "CARD_ASSIGNED",
      "actor": { "id": 3, "displayName": "Member", "avatar": null },
      "boardId": 1,
      "cardId": 87,
      "commentId": null,
      "invitationId": null,
      "payload": {
        "boardTitle": "PIPC Board",
        "boardCode": "PIPC",
        "cardCode": "PIPC-2",
        "cardTitle": "Fix login",
        "actorDisplayName": "Member"
      },
      "readAt": null,
      "createdAt": "2026-09-26T08:12:00.000Z"
    }
  ],
  "total": 42,
  "nextCursor": "MjAyNi0wOS0yNlQwODoxMjowMC4wMDBafDE1Mg",
  "unreadCount": 5
}
```

Field notes:

| Field       | Type              | Nullable | Notes                                                                                         |
| ----------- | ----------------- | -------- | --------------------------------------------------------------------------------------------- |
| items       | NotificationDto[] | no       | At most `limit` rows.                                                                         |
| total       | number            | no       | Rows matching the filters (`unreadOnly`, `boardId`), ignoring the cursor. Same on every page. |
| nextCursor  | string            | yes      | Pass back as `cursor` to load the next page; `null` on the last page.                         |
| unreadCount | number            | no       | Global unread total, independent of filters. Use it for the badge.                            |

A row created between two page loads never appears on a later page (the cursor only moves backwards in time);
FE sees it on the next refetch of the first page.

### Error Responses

| Status | When                                            | Response notes                                                   |
| ------ | ----------------------------------------------- | ---------------------------------------------------------------- |
| 400    | `limit` outside `1..50`, bad `boardId`, unknown query field | class-validator `message` array, no `errorCode`.     |
| 400    | Cursor cannot be decoded                        | `errorCode: NOTIFICATION_INVALID_CURSOR`.                        |
| 401    | Missing or invalid token                        | `errorCode: INVALID_TOKEN`.                                      |
| 410    | Access token expired                            | `errorCode: INVALID_TOKEN`; FE refreshes the token and retries.  |

### FE Integration

- Interface: `NotificationListResponse { items: Notification[]; total: number; nextCursor: string | null; unreadCount: number }`
- API function: `lib/apis/notification.ts` → `NotificationService.getList(params)`
- Query key: `['notifications', 'list', { boardId, unreadOnly }]` (infinite query, `pageParam = cursor`)
- Invalidate after mutation: none (this is the query the mutations invalidate)
- Screens: header bell dropdown, `/notifications`

### Examples

Request:

```bash
curl -s -b cookies.txt 'http://localhost:8017/api/v1/me/notifications?limit=2&unreadOnly=true'
```

Response:

```json
{
  "items": [],
  "total": 0,
  "nextCursor": null,
  "unreadCount": 0
}
```

## GET /v1/me/notifications/unread-count

### Summary

Global unread total of the current user (badge value).

### Auth

- Required: yes
- Mechanism: `accessToken` cookie or Bearer token
- Permission: any authenticated user

### Request

Path params: none.

Query params: none.

Body: none.

Validation: none.

### Success Response

Status: `200 OK`

```json
{
  "item": {
    "unreadCount": 5
  }
}
```

Field notes:

| Field       | Type   | Nullable | Notes                                   |
| ----------- | ------ | -------- | --------------------------------------- |
| unreadCount | number | no       | Rows with `readAt = null`, not deleted. |

### Error Responses

| Status | When                     | Response notes            |
| ------ | ------------------------ | ------------------------- |
| 401    | Missing or invalid token | `errorCode: INVALID_TOKEN`. |
| 410    | Access token expired     | FE refreshes and retries. |

### FE Integration

- Interface: `UnreadCountResponse { unreadCount: number }` (after `unwrapItem`)
- API function: `NotificationService.getUnreadCount()`
- Query key: `['notifications', 'unread-count']`, `refetchOnWindowFocus: true`
- Invalidate after mutation: none (the mutations return the fresh `unreadCount`; write it into this cache)
- Screens: header bell badge

### Examples

Request:

```bash
curl -s -b cookies.txt http://localhost:8017/api/v1/me/notifications/unread-count
```

Response:

```json
{ "item": { "unreadCount": 5 } }
```

## PATCH /v1/me/notifications/:id/read

### Summary

Mark one notification as read. Idempotent: an already-read row is returned unchanged with its original `readAt`.

### Auth

- Required: yes
- Mechanism: `accessToken` cookie or Bearer token
- Permission: owner of the notification only

### Request

Path params:

| Param | Type   | Notes                                   |
| ----- | ------ | --------------------------------------- |
| id    | number | Notification id. Non-numeric → `400`.   |

Query params: none.

Body: none.

Validation: `id` must be a numeric string (`ParseIntPipe`); ids outside `1..2147483647` are reported as `404`.

### Success Response

Status: `200 OK`

```json
{
  "item": {
    "id": 152,
    "type": "CARD_ASSIGNED",
    "actor": { "id": 3, "displayName": "Member", "avatar": null },
    "boardId": 1,
    "cardId": 87,
    "commentId": null,
    "invitationId": null,
    "payload": {
      "boardTitle": "PIPC Board",
      "boardCode": "PIPC",
      "cardCode": "PIPC-2",
      "cardTitle": "Fix login",
      "actorDisplayName": "Member"
    },
    "readAt": "2026-09-26T09:00:00.000Z",
    "createdAt": "2026-09-26T08:12:00.000Z"
  }
}
```

Field notes: see `NotificationDto`. `readAt` is set on the first call and never changes afterwards.

### Error Responses

| Status | When                                                        | Response notes                                   |
| ------ | ----------------------------------------------------------- | ------------------------------------------------ |
| 400    | `id` is not a numeric string                                | Nest `ParseIntPipe` message, no `errorCode`.     |
| 401    | Missing or invalid token                                    | `errorCode: INVALID_TOKEN`.                      |
| 404    | Row does not exist, belongs to another user, or was deleted | `errorCode: NOTIFICATION_NOT_FOUND`.             |
| 410    | Access token expired                                        | FE refreshes and retries.                        |

### FE Integration

- Interface: `Notification` (after `unwrapItem`)
- API function: `NotificationService.markRead(id)`
- Query key: none
- Invalidate after mutation: `['notifications']`; also patch the row in the list cache and decrement the unread cache optimistically
- Screens: bell dropdown item click, `/notifications` row click

### Examples

Request:

```bash
curl -s -b cookies.txt -X PATCH http://localhost:8017/api/v1/me/notifications/152/read
```

## POST /v1/me/notifications/read-all

### Summary

Mark every unread notification of the current user as read, optionally only those of one board.

### Auth

- Required: yes
- Mechanism: `accessToken` cookie or Bearer token
- Permission: any authenticated user

### Request

Path params: none.

Query params: none.

Body (optional):

```json
{ "boardId": 1 }
```

| Field   | Type   | Required | Notes                                                                            |
| ------- | ------ | -------- | -------------------------------------------------------------------------------- |
| boardId | number | no       | Integer >= 1. Omit or `null` for all boards. A board the user is not in → `updated: 0`. |

Validation: unknown fields are rejected; `boardId` must be an integer >= 1 when present. Sending no body is allowed.

### Success Response

Status: `200 OK`

```json
{
  "item": {
    "updated": 3,
    "unreadCount": 0
  }
}
```

Field notes:

| Field       | Type   | Nullable | Notes                                                                                  |
| ----------- | ------ | -------- | -------------------------------------------------------------------------------------- |
| updated     | number | no       | Rows that changed from unread to read in this call (`0` when nothing was pending).     |
| unreadCount | number | no       | Global unread total after the update; can be greater than `0` when `boardId` was given or a new row arrived meanwhile. FE must use this value, never assume `0`. |

### Error Responses

| Status | When                     | Response notes                               |
| ------ | ------------------------ | -------------------------------------------- |
| 400    | Invalid `boardId` or unknown body field | class-validator `message` array.  |
| 401    | Missing or invalid token | `errorCode: INVALID_TOKEN`.                  |
| 410    | Access token expired     | FE refreshes and retries.                    |

### FE Integration

- Interface: `MarkAllReadResponse { updated: number; unreadCount: number }` (after `unwrapItem`)
- API function: `NotificationService.markAllRead(boardId?)`
- Query key: none
- Invalidate after mutation: `['notifications']`
- Screens: bell dropdown "Mark all as read", `/notifications`

### Examples

Request:

```bash
curl -s -b cookies.txt -X POST -H 'Content-Type: application/json' -d '{}' \
  http://localhost:8017/api/v1/me/notifications/read-all
```

Response:

```json
{ "item": { "updated": 3, "unreadCount": 0 } }
```

## DELETE /v1/me/notifications/:id

### Summary

Soft delete one notification of the current user. Not idempotent: deleting a row that is already gone returns `404`.

### Auth

- Required: yes
- Mechanism: `accessToken` cookie or Bearer token
- Permission: owner of the notification only

### Request

Path params:

| Param | Type   | Notes                                 |
| ----- | ------ | ------------------------------------- |
| id    | number | Notification id. Non-numeric → `400`. |

Query params: none.

Body: none.

Validation: `id` must be a numeric string; ids outside `1..2147483647` are reported as `404`.

### Success Response

Status: `200 OK`

```json
{
  "item": {
    "deleted": true,
    "unreadCount": 4
  }
}
```

Field notes:

| Field       | Type    | Nullable | Notes                                                          |
| ----------- | ------- | -------- | -------------------------------------------------------------- |
| deleted     | boolean | no       | Always `true` on success.                                      |
| unreadCount | number  | no       | Global unread total after the delete (unchanged for read rows). |

### Error Responses

| Status | When                                                              | Response notes                                   |
| ------ | ----------------------------------------------------------------- | ------------------------------------------------ |
| 400    | `id` is not a numeric string                                      | Nest `ParseIntPipe` message, no `errorCode`.     |
| 401    | Missing or invalid token                                          | `errorCode: INVALID_TOKEN`.                      |
| 404    | Row does not exist, belongs to another user, or was already deleted | `errorCode: NOTIFICATION_NOT_FOUND`. A 404 here usually means another tab already removed the row: drop it from the cache silently, do not toast. |
| 410    | Access token expired                                              | FE refreshes and retries.                        |

### FE Integration

- Interface: `DeleteNotificationResponse { deleted: true; unreadCount: number }` (after `unwrapItem`)
- API function: `NotificationService.remove(id)`
- Query key: none
- Invalidate after mutation: `['notifications']`; handle `404` in `useRemoveNotification` by removing the row from the cache without an error toast
- Screens: `/notifications` row menu

### Examples

Request:

```bash
curl -s -b cookies.txt -X DELETE http://localhost:8017/api/v1/me/notifications/152
```

Response:

```json
{ "item": { "deleted": true, "unreadCount": 4 } }
```

## WebSocket /notifications

Realtime channel (Socket.IO) that pushes the same `NotificationDto` the REST API returns. REST stays the source of
truth: FE refetches on every `connect`/`reconnect` and uses the socket only as a signal.

| Item | Value |
| --- | --- |
| URL | `${new URL(API_ROOT).origin}/notifications` → dev `http://localhost:8017/notifications`, prod `wss://<api-host>/notifications`. Never use `API_ROOT` directly (it contains `/api`, which socket.io-client would read as a namespace). |
| Path | `/socket.io` (`SOCKET_PATH` on BE must equal `NEXT_PUBLIC_SOCKET_PATH` on FE). |
| Client options | `{ path, withCredentials: true, transports: ['websocket', 'polling'], autoConnect: false, auth: { token } }`. `auth.token` is `currentUser.accessToken` from the login/refresh body and is only a fallback when the cookie is not sent (other domain, third-party cookies blocked); the server prefers the cookie. |
| Handshake | Token lookup order: `accessToken` cookie → `auth.token` → `Authorization: Bearer`. One JWT verification plus one user lookup; success joins the room of the user. |
| Server → client `notification.new` | `NotificationDto` (same shape as REST, not wrapped in `item`). |
| Server → client `notification.unread-count` | `{ unreadCount: number }` after every create, mark read, read-all and delete, on every tab. |
| Server → client `notification.session` | `{ reason: 'TOKEN_EXPIRED' \| 'LOGGED_OUT' \| 'PASSWORD_CHANGED' }`, always right before the server disconnects the socket. |
| Server → client `board.member-removed` | `{ boardId: number; boardTitle: string }` sent to the removed user right after `DELETE /v1/boards/:id/members/:userId` succeeds. The socket stays connected. FE on `/project/{boardId}` should leave to `/403` immediately; other tabs refetch the board list. |
| Client → server | None. Unknown events are ignored; payloads above 1 MB close the connection. |
| `connect_error.message` | `UNAUTHORIZED` · `TOKEN_EXPIRED` · `USER_INACTIVE` · `TOO_MANY_CONNECTIONS` · `SERVER_ERROR` · `Invalid namespace` (socket.io) · `xhr poll error` / `websocket error` (transport: wrong CORS, server down). |
| `socket.active` after `connect_error` | `false` when the middleware rejected (the five codes above and `Invalid namespace`) → no automatic reconnect, FE must call `socket.connect()`; `true` for transport errors → socket.io reconnects with backoff (1s → 5s). |
| `disconnect` reason | `io server disconnect` (server-side: TOKEN_EXPIRED / LOGGED_OUT / PASSWORD_CHANGED, preceded by `notification.session`) → no automatic reconnect; `ping timeout` / `transport close` / `transport error` → automatic reconnect; `io client disconnect` (FE called `disconnect()`). |
| What FE should do | `TOKEN_EXPIRED` (connect_error or session) → `GET /v1/auth/refresh_token` (deduped with the axios refresh promise) → update `currentUser.accessToken` → `socket.connect()`. `UNAUTHORIZED` / `USER_INACTIVE` / refresh failure → `disconnect()` and stop. `LOGGED_OUT` / `PASSWORD_CHANGED` → do not reconnect. `TOO_MANY_CONNECTIONS` / `SERVER_ERROR` → retry once after 5–10 s or on tab focus. Set a finite `reconnectionAttempts` (for example 20). |
| Cache sync | `invalidateQueries(['notifications'])` on both `connect` and `reconnect` (after a manual `socket.connect()` only `connect` fires). Events missed while disconnected are recovered by the refetch. |
| Heartbeat | Socket.IO defaults (`pingInterval` 25 s, `pingTimeout` 20 s). FE sends no heartbeat of its own. |
| Limits | 10 sockets per user per instance (`SOCKET_MAX_SOCKETS_PER_USER`). A socket that lost its network can still be counted for up to 45 s. |
| Security | No client → server event, so the client cannot join rooms; the server never trusts a user id from the client; the DTO never contains the recipient id or email-sent timestamp. |
| Multiple instances | Set `SOCKET_REDIS_ADAPTER_ENABLED=true` on every instance so an event dispatched on instance A reaches a client connected to instance B (Redis pub/sub adapter). Polling transport then needs sticky sessions on the load balancer. See `docs/ops/notifications-runbook.md`. |
| Reverse proxy (prod) | nginx: `proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_read_timeout 60s;` (longer than the 45 s ping cycle). Production cookies are `SameSite=None; Secure`, so HTTPS/WSS is required. |

Session behaviour:

- After the handshake the server schedules a disconnect at the token `exp`; the client receives `notification.session { reason: 'TOKEN_EXPIRED' }` first.
- `DELETE /v1/auth/logout` with a valid `refreshToken` cookie disconnects every socket of that user (all tabs of the browser) with `LOGGED_OUT`. Without the cookie nothing is emitted, so FE must also call `socket.disconnect()` on logout.
- `PUT /v1/me/password` with the correct current password disconnects every socket of the user with `PASSWORD_CHANGED`, including the tab that changed it. FE may reconnect immediately (the access token is still valid).

## Scheduled jobs

BullMQ job schedulers registered on boot by the instance with `NOTIFICATION_WORKER_ENABLED=true`. They only emit domain
events; recipients, preferences and the socket push follow the same path as user-triggered notifications. `actor` is `null`
for the rows they create.

| Job | Queue | Schedule (env) | Timezone | Rule | Idempotency |
| --- | --- | --- | --- | --- | --- |
| `due-soon` | `notification-cron` | `NOTIFICATION_DUE_CRON` (default `0 8 * * *`) | `NOTIFICATION_CRON_TIMEZONE` (default `Asia/Ho_Chi_Minh`) | Card not done, `dueDate` in `[today, today + 1]`, has an assignee → `CARD_DUE_SOON` to the assignee. A card can get one row on D−1 and one on D. | One row per `type + cardId` per local day (checked against the `notifications` table, read or soft-deleted rows count). |
| `overdue` | `notification-cron` | `NOTIFICATION_DUE_CRON` | same | Card not done, `dueDate < today`, `daysOverdue` ∈ {1, 4, 7, …} and ≤ 30 → `CARD_OVERDUE` to the assignee plus active `ADMIN`/`PM` members of the board (deduped). | same |
| `cleanup` | `notification-cron` | `NOTIFICATION_CLEANUP_CRON` (default `0 3 * * 0`) | same | Hard-delete rows created before `now − NOTIFICATION_RETENTION_DAYS` (default 90) that are read or soft-deleted, in batches of 1000 (max 200 batches per run). Unread, undeleted rows are kept forever. | Deleting is naturally idempotent. |
| `digest` | `notification-email` | `NOTIFICATION_DIGEST_CRON` | same | One email per user with the unread, not yet emailed rows of the last 24 h whose `EMAIL` preference is on. | `emailSentAt` is set once. |

Definitions:

- "Not done" = the card, its column and its board are not soft-deleted and the column is **not** the column with the highest
  `position` of the board. A board with a single column therefore never gets reminders, and a "Done" column placed in the middle is not recognised.
- `dueDate` is a calendar date (`YYYY-MM-DD`, Postgres `date`); "today" is the calendar day in `NOTIFICATION_CRON_TIMEZONE`
  at the moment the job runs, independent of the server timezone. `daysOverdue = today − dueDate`.
- Jobs can be inspected, promoted and retried in Bull Board (`/queues`, non-production only, see the runbook); the
  job `returnvalue` is a summary (`scanned`, `emitted`, `skippedDone`, `skippedNotified`, `deleted`, …).

## GET /v1/me/notification-preferences

### Summary

Every supported `(type, channel)` pair of the current user merged with the defaults. Pairs without a stored row take the default value.

### Auth

- Required: yes
- Mechanism: `accessToken` cookie or Bearer token
- Permission: any authenticated user

### Request

Path params: none.

Query params: none.

Body: none.

Validation: none.

### Success Response

Status: `200 OK`

```json
{
  "items": [
    { "type": "CARD_ASSIGNED", "channel": "IN_APP", "enabled": true },
    { "type": "CARD_ASSIGNED", "channel": "EMAIL", "enabled": false },
    { "type": "COMMENT_MENTIONED", "channel": "EMAIL", "enabled": true }
  ],
  "total": 19
}
```

Field notes:

| Field         | Type                 | Nullable | Notes                                                                                   |
| ------------- | -------------------- | -------- | --------------------------------------------------------------------------------------- |
| items[].type  | NotificationType     | no       | Ten types, in enum order.                                                               |
| items[].channel | `IN_APP \| EMAIL`  | no       | `(BOARD_INVITED, EMAIL)` is never returned: invitations already have their own email. |
| items[].enabled | boolean            | no       | Stored value or default. Defaults: every `IN_APP` on; `EMAIL` on only for `COMMENT_MENTIONED`. |
| total         | number               | no       | Always `19`.                                                                            |

Email behaviour: `COMMENT_MENTIONED` is sent immediately; every other type with `EMAIL` enabled is grouped into one daily digest (08:00 Asia/Ho_Chi_Minh) of the rows still unread. Disabling `IN_APP` for a type also stops its email, because no row is created.

### Error Responses

| Status | When                     | Response notes              |
| ------ | ------------------------ | --------------------------- |
| 401    | Missing or invalid token | `errorCode: INVALID_TOKEN`. |
| 410    | Access token expired     | FE refreshes and retries.   |

### FE Integration

- Interface: `NotificationPreferenceItem { type; channel; enabled }`, `NotificationPreferencesResponse { items; total }`
- API function: `lib/apis/notification.ts` → `NotificationService.getPreferences()`
- Query key: `['notifications', 'preferences']`
- Invalidate after mutation: none (PUT returns the merged list; write it with `setQueryData`)
- Screens: `/settings?tab=notifications`

### Examples

Request:

```bash
curl -s -b cookies.txt http://localhost:8017/api/v1/me/notification-preferences
```

## PUT /v1/me/notification-preferences

### Summary

Partial update of the current user's preferences. Pairs not included keep their current value. Returns the merged list exactly like GET.

### Auth

- Required: yes
- Mechanism: `accessToken` cookie or Bearer token
- Permission: any authenticated user

### Request

Path params: none.

Query params: none.

Body:

```json
{
  "items": [{ "type": "CARD_UPDATED", "channel": "EMAIL", "enabled": true }]
}
```

| Field           | Type             | Required | Notes                                                  |
| --------------- | ---------------- | -------- | ------------------------------------------------------ |
| items           | PreferenceItem[] | yes      | 1 to 17 items, no duplicated pair.                     |
| items[].type    | NotificationType | yes      | Enum value.                                            |
| items[].channel | `IN_APP \| EMAIL` | yes     | `(BOARD_INVITED, EMAIL)` is rejected.                  |
| items[].enabled | boolean          | yes      | JSON boolean; the string `"true"` is rejected.         |

Validation: unknown fields in the body or in an item are rejected; `items` must be an array of 1..19 valid items.

### Success Response

Status: `200 OK`

Same shape as `GET /v1/me/notification-preferences`.

### Error Responses

| Status | When                                            | Response notes                                   |
| ------ | ----------------------------------------------- | ------------------------------------------------ |
| 400    | Validation failed (enum, boolean, 0 or >17 items, unknown field) | class-validator `message` array.  |
| 400    | Duplicated pair in the body                     | `errorCode: NOTIFICATION_PREFERENCE_INVALID`.    |
| 400    | Unsupported pair `(BOARD_INVITED, EMAIL)`       | `errorCode: NOTIFICATION_PREFERENCE_INVALID`.    |
| 401    | Missing or invalid token                        | `errorCode: INVALID_TOKEN`.                      |
| 410    | Access token expired                            | FE refreshes and retries.                        |

### FE Integration

- Interface: `UpdatePreferencesRequest { items: NotificationPreferenceItem[] }`
- API function: `NotificationService.updatePreferences(payload)`
- Query key: none
- Invalidate after mutation: write the response into `['notifications', 'preferences']` (or invalidate it); debounce toggles before sending
- Screens: `/settings?tab=notifications`

### Examples

Request:

```bash
curl -s -b cookies.txt -X PUT -H 'Content-Type: application/json' \
  -d '{"items":[{"type":"CARD_UPDATED","channel":"EMAIL","enabled":true}]}' \
  http://localhost:8017/api/v1/me/notification-preferences
```
