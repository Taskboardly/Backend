# Notification – Phần 11: QA – ma trận test toàn bộ, edge case chéo phần, kịch bản demo bảo vệ đồ án

> Phụ thuộc: 07 (cập nhật lại sau 09, 10) · Phase: 1→3 · Ước lượng: 10 giờ (README mục 2 đã cập nhật; gồm 2 giờ script hiệu năng/reset demo; Bước 10 vitest tùy chọn +1.5 giờ) · Trạng thái: [x] Done (13/10/2026) — phần tự động + script; ma trận tay/diễn tập demo: xem Progress Summary

Phần này không thêm tính năng. Nó chốt **cách kiểm chứng** toàn bộ tính năng Notification: lệnh test tự động theo từng phần, ma trận test tay 10 type × kênh × vai trò, edge case chéo phần, checklist bảo mật, đo hiệu năng, kịch bản demo 5–7 phút và bộ số liệu đưa vào báo cáo. Bug tìm được ghi vào file phần tương ứng (01–10), không sửa trong phần này.

## Mục tiêu

Khi xong: (1) một dev khác chạy được toàn bộ bộ test BE/FE bằng lệnh ghi sẵn và biết mục nào phải xanh ở Phase 1/2/3; (2) mọi ô trong ma trận 10 type × (IN_APP, EMAIL) × (ADMIN, PM, MEMBER, GUEST) đã được tick với kết quả mong đợi; (3) có script `npm run demo:reset` đưa DB về trạng thái demo trong < 5 giây, script đo latency/fan-out/10k dòng, script bảo mật; (4) kịch bản demo bảo vệ (2 trình duyệt, 2 tài khoản) đã diễn tập ít nhất 2 lần kèm phương án fallback khi socket lỗi; (5) bảng số liệu (số test, coverage module notification, latency p50/p95, fan-out 50, list 10k) đã điền để đưa vào báo cáo.

## Điều kiện bắt đầu

Phần 01–07 `Done` trong README mục 2 (Phase 1). Mục Phase 2/3 của ma trận chỉ chạy sau khi 08–09 / 10 `Done`; các ô đó để trống tới lúc đó.

Lệnh xác nhận nhanh (chạy trong `BE/` trừ khi ghi khác):

```bash
# BE xanh
npx prisma validate && npx prisma migrate status          # "Database schema is up to date"
npm test                                                  # ≥ 43 suite, ≥ 558 test (baseline trước notification), thêm suite của 02–05
npx tsc --noEmit -p tsconfig.json
# Server + dữ liệu seed (01) đang chạy
docker ps --format '{{.Names}} {{.Status}}' | grep be_02_   # be_02_api, be_02_postgres, be_02_redis "Up"
curl -s -c /tmp/cj -H 'Content-Type: application/json' -d '{"email":"admin@example.com","password":"Admin@123456"}' http://localhost:8017/api/v1/auth/login -o /dev/null -w '%{http_code}\n'   # 200
curl -s -b /tmp/cj http://localhost:8017/api/v1/me/notifications/unread-count   # {"item":{"unreadCount":2}} với seed 01 sạch
# FE
cd ../FE && pnpm type-check && pnpm build   # type-check pass; build pass (lint xem baseline bên dưới)
```

**Baseline đo tại thời điểm viết plan (trước khi có phần 01):**

| Chỉ số | Giá trị | Ghi chú |
| --- | --- | --- |
| `npm test` (BE) | 43 suite / 558 test pass, 29.7 s | `TEST_SUITES.md` ghi 39/486 — stale |
| `npx jest --coverage` (BE) | statements 60.27%, branches 51.25%, functions 51%, lines 60.19% | **thấp hơn `coverageThreshold` 80/75/80/80** → `npm run test:cov` exit 1 từ trước; controller/config/health/redis 0% |
| `npx tsc --noEmit` (BE) | pass, 6.3 s | |
| `pnpm type-check` (FE) | pass, 2.4 s | |
| `pnpm lint` (FE) | **21 lỗi prettier + 12 warning ở 19 file** (VersionForm, StatusCreateForm, ProfileTab, Column.tsx, authorizeAxios.ts…) | đều `--fix` được; không liên quan notification |
| `check_api_docs.py docs/api` | `API docs OK: 7 file(s)` | |
| Hạ tầng | Docker 29.3; `be_02_api` 8017→3000, `be_02_postgres` 5432, `be_02_redis` 6379 (từ `docker-compose.yml`); không có `psql`/`redis-cli` local | dùng `docker exec be_02_postgres psql -U postgres -d be_02`, `docker exec be_02_redis redis-cli` |
| `.env` BE | `API_PREFIX=api/v1`, `CORS_ORIGINS=http://localhost:3000`, `JWT_ACCESS_EXPIRES_IN=14d`, `BREVO_API_KEY` có giá trị | route thật `http://localhost:8017/api/v1/...` |

Hai baseline đỏ (coverage threshold, FE lint) đã được chốt trong README: cổng coverage là **D46** (module notification ≥ 85/80, global không thấp hơn baseline) và cổng lint FE là **D50** (commit prettier riêng trước phần 06). Bước 1 chỉ còn việc đo và ghi số baseline, không phải chờ quyết định.

Chạy BE cho QA: **chọn một** trong hai, không chạy cả hai (trùng cổng 8017): (a) `docker compose up -d --build api` sau mỗi lần đổi code (1–2 phút, log qua `docker logs -f be_02_api`); (b) `docker stop be_02_api && npm run start:dev` (hot reload, log ở `logs/app.log`). Script `demo:*` nối Postgres qua `POSTGRES_HOST=localhost:5432` nên chạy được với cả hai.

## Phạm vi

### Làm

- Bảng lệnh test tự động cho từng phần 01–10 và cổng kiểm tra theo Phase 1/2/3; danh sách regression (spec cũ, hành vi cũ) phải giữ.
- Script QA/demo trong `src/database/seed/qa/` (reset demo, user PM/GUEST, fan-out 50, 10k dòng) và `scripts/` (latency, security), npm script `demo:*`.
- Ma trận test tay 10 type × kênh × vai trò với bước tạo dữ liệu (UI + API) và kết quả mong đợi.
- Edge case chéo phần: card/board/comment/invitation bị xóa, member rời board, user deactivate, 2 tab, mất mạng, token hết hạn giữa phiên, đổi ngôn ngữ, Redis/Brevo/Postgres down, đồng thời.
- Checklist bảo mật: IDOR `/me/notifications`, XSS payload, rate limit, socket không auth, lộ field.
- Đo hiệu năng: hành động → badge (< 1 s), fan-out 50 người, list 10k dòng; ghi p50/p95.
- Kịch bản demo 5–7 phút, fallback, câu hỏi phản biện + trả lời, bộ số liệu báo cáo.
- (Tùy chọn) vitest cho helper pure FE.

### Không làm (thuộc phần khác — ghi số phần)

- Sửa code tính năng khi tìm ra bug → ghi vào "Case cần cover" của phần 01–10 tương ứng và sửa ở đó.
- Viết lại e2e REST/socket (04, 05), preferences e2e (08), cron (10) — phần này chỉ **chạy** và gộp kết quả.
- Load test hàng nghìn socket đồng thời, pentest chuyên sâu, CI pipeline (repo không có `.github/`).
- Slide/báo cáo đồ án — chỉ cung cấp số liệu và câu trả lời phản biện.
- Web Push, đo trên production thật (`trello-api-0gbu.onrender.com`).

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `BE/docs/plan/notifications/11-qa-test-matrix-demo.md` | Sửa | File này: tick case, điền bảng số liệu ở Bước 7/9 |
| `BE/src/database/seed/qa/qa-prisma.ts` | Mới | `withPrisma(fn)` tạo `PrismaClient` + `PrismaPg` giống `seed.ts` |
| `BE/src/database/seed/qa/qa-users.ts` | Mới | hằng `QA_USERS` (pm/guest), `ensureQaUsers(prisma)` idempotent |
| `BE/src/database/seed/qa/reset-demo.ts` | Mới | xóa notification/preference user QA, board `DEMO*`, comment fan-out, đưa `PIPC-1/2` về trạng thái seed, chạy lại `db:seed` |
| `BE/src/database/seed/qa/seed-fanout.ts` | Mới | 50 user `qa-fanout-NN@example.com` MEMBER của `PIPC`, mỗi người 1 comment trên `PIPC-1` |
| `BE/src/database/seed/qa/seed-bulk-notifications.ts` | Mới | 10.000 notification cho admin, `createMany` theo lô 1.000, `payload.qa = 'bulk'` |
| `BE/scripts/notification-latency.mjs` | Mới | đo hành động → `notification.new` bằng `socket.io-client` + `fetch`, in p50/p95/max |
| `BE/scripts/notification-security.sh` | Mới | IDOR, whitelist, cursor hỏng, 401, rate limit 429, XSS payload, socket không auth |
| `BE/scripts/socket-smoke.mjs` | Dùng lại | từ phần 05 Bước 8 (không sửa) |
| `BE/package.json` | Sửa | scripts `demo:reset`, `demo:seed-fanout`, `demo:seed-bulk`, `demo:latency`, `demo:security` |
| `BE/TEST_SUITES.md` | Sửa | cập nhật số suite/test và mục notification sau khi chốt số liệu |
| `BE/docs/testing/README.md` | Sửa | thêm dòng trỏ tới file này làm "phase 6 – notifications" |
| `BE/.env.example`, `BE/.env` | Sửa (tạm) | `CORS_ORIGINS` thêm `http://localhost:3001` cho FE dự phòng khi demo (Bước 8) |
| `FE/package.json`, `FE/vitest.config.ts`, `FE/hooks/use-notification.test.ts` | Mới (tùy chọn, Bước 10) | vitest cho helper pure |

Không đụng `Dockerfile`, `README.md` (BE), `docker-compose*.yml` đang dirty; `.env` chỉ đổi tạm và trả lại.

## Các bước thực hiện

### [x] Bước 1 – Chốt baseline và cổng "xanh" (0.5 giờ)

1. Chạy lại bảng baseline ở "Điều kiện bắt đầu" **sau** khi 01–07 xong, ghi vào Bước 9 cột "Sau Phase 1".
2. Coverage: `npm run test:cov` fail `coverageThreshold` từ trước phần 01 (60/51 so với 80/75). Không dùng exit code này làm cổng — cổng là D46, đo bằng lệnh dưới:

```bash
# coverage riêng module notification, bỏ qua threshold global (exit code không quan trọng, đọc số)
npx jest --coverage src/modules/notifications \
  --collectCoverageFrom='src/modules/notifications/**/*.ts' \
  --collectCoverageFrom='!src/**/*.module.ts' --collectCoverageFrom='!src/**/*.dto.ts' \
  --collectCoverageFrom='!src/**/decorators/*-swagger.decorator.ts' \
  --coverageReporters=text-summary --coverageDirectory=/tmp/cov-notifications
# kỳ vọng: statements ≥ 85%, branches ≥ 80% (mục tiêu modules/**/services trong docs/testing/README.md)
npx jest --coverage --coverageReporters=text-summary --coverageDirectory=/tmp/cov-global 2>&1 | grep -E 'Statements|Branches'
# kỳ vọng: không thấp hơn baseline 60.27% / 51.25% (file mới đều có spec nên phải tăng)
```

3. FE lint: 21 lỗi prettier có sẵn. Hai cách, chọn một và ghi vào Bước 9: (a) commit riêng trong `FE/` `style: apply prettier to existing lint errors` bằng `pnpm eslint --fix .` **trước** khi tính lỗi của 06/07 (khuyến nghị, lỗi đều auto-fix); (b) giữ nguyên và dùng cổng "không có lỗi mới": `pnpm lint 2>&1 | grep -E '^/' | sed 's#.*/FE/##' | sort > /tmp/lint-after.txt` rồi `diff` với danh sách 19 file baseline.
4. Kiểm chứng: bảng baseline có đủ 8 dòng "Sau Phase 1"; quyết định (a)/(b) đã ghi.

### [x] Bước 2 – Bảng lệnh test tự động theo phần và cổng theo phase (1 giờ)

Chạy trong `BE/` (npm) hoặc `FE/` (pnpm). Cột "Kỳ vọng" là điều kiện tick.

| Phần | Lệnh | Kỳ vọng |
| --- | --- | --- |
| 01 | `npx prisma validate && npx prisma migrate status`; `npm run db:seed && npm run db:seed`; `npm test` | up to date; seed lần 2 không lỗi, không tạo trùng (3 notification, 1 preference); 43 suite cũ pass |
| 02 | `npm test -- src/modules/cards src/modules/comments src/modules/invitations src/modules/boards src/modules/notifications/notification-events.spec.ts` | 5 spec sửa constructor pass (`cards.service.spec.ts`, `card-history.service.spec.ts`, `comments.service.spec.ts`, `invitations.service.spec.ts`, `boards.service.spec.ts`); `notification-events.spec.ts`, `comments.utils.spec.ts` pass |
| 03 | `npm test -- src/modules/notifications` | `notifications.service.spec.ts`, `notifications.listener.spec.ts`, `recipients.resolver.spec.ts`, `repositories/*.spec.ts` pass |
| 04 | `npm test -- src/modules/notifications/cursor.codec.spec.ts src/modules/notifications/dto`; `npm run test:e2e -- notifications.e2e-spec` (Docker) | cursor 14 biến thể hỏng → 400; e2e 5 endpoint xanh theo nhãn [e2e] của phần 04 |
| 05 | `npm test -- src/modules/notifications/notifications.gateway.spec.ts src/modules/notifications/socket src/modules/auth src/modules/me`; `npm run test:e2e -- notifications-socket` | handshake 4 mã lỗi, timer `TOKEN_EXPIRED`, `user.session-ended`; e2e 10 case phần 05 Bước 8 |
| 06 | `cd FE && pnpm type-check && pnpm lint && pnpm build` | pass (lint theo quyết định Bước 1) |
| 07 | như 06 + kiểm tra tay Bước 4 (cột IN_APP) | 6 type Phase 1 hiển thị đúng vi/en |
| 08 | `npm test -- src/modules/notifications/jobs src/modules/notifications/notification-preferences src/modules/notifications/templates`; `npm run test:e2e -- notification-preferences` (Redis testcontainers, D26) | processor retry 3 lần; `PUT` preferences 19 item; `(BOARD_INVITED, EMAIL)` → 400 `NOTIFICATION_PREFERENCE_INVALID` |
| 09 | như 06 + `hooks/use-notification-preferences.ts`, mention autocomplete kiểm tay | |
| 10 | `npm test -- src/modules/notifications/jobs/notification-cron`; kiểm tay 2 instance nếu README câu hỏi #2 = có | due-soon/overdue/cleanup đúng theo D22/D23 |
| Toàn bộ BE | `npm run lint && npm run build && npm test && npm run test:e2e` rồi 2 lệnh coverage ở Bước 1 | tất cả exit 0 (trừ `test:cov` — xem Bước 1) |
| Docs | `python3 /home/hiunt/Documents/Hiu/Backlog/.codex/skills/api-docs-contract/scripts/check_api_docs.py docs/api` | `API docs OK: 8 file(s)` (thêm `notifications.md`), không `_id` |

Cổng theo phase (điều kiện để tuyên bố Phase "xong" trong báo cáo):

| Phase | Phải pass | Bổ sung so với phase trước |
| --- | --- | --- |
| 1 | dòng 01–07 + Toàn bộ BE + Docs; ma trận Bước 4 cột IN_APP cho 6 type `CARD_ASSIGNED`, `CARD_UPDATED`, `CARD_STATUS_CHANGED`, `CARD_COMMENTED`, `BOARD_INVITED`, `INVITATION_ACCEPTED`; Bước 5 nhóm A–D; Bước 6 toàn bộ; Bước 7 latency; Bước 8 diễn tập | — |
| 2 | dòng 08–09; ma trận thêm `COMMENT_MENTIONED`, `MEMBER_ROLE_CHANGED` và **toàn bộ cột EMAIL**; Bước 5 nhóm E (Redis/Brevo down); Bước 6 thêm XSS trong email | tab `/settings?tab=notifications`; Bull Board (nếu `BULL_BOARD_ENABLED=true`) |
| 3 | dòng 10; ma trận thêm `CARD_DUE_SOON`, `CARD_OVERDUE`; Bước 7 fan-out với Redis adapter; kiểm 2 instance (nếu có) | metric socket ở `GET /v1/status`; cleanup 90 ngày |

Regression bắt buộc sau mỗi phần (không chỉ sau phase):

- 43 spec cũ pass, tổng test ≥ 558; 5 spec đổi constructor (02) và 3 spec auth/me (05) pass.
- Hành vi cũ không đổi: `PUT /cards/:id` vẫn ghi comment SYSTEM (history) — kiểm `GET /cards/:cardId/comments` có `type: 'SYSTEM'`; `POST /boards/:id/invitations` vẫn gửi email (Brevo log) và vẫn trả 503 khi Brevo lỗi; `PUT /boards/supports/moving_card` vẫn cập nhật `position`; `DELETE /auth/logout` vẫn clear cookie; `PUT /me/password` vẫn 204.
- FE cũ: đăng nhập/đăng xuất, Kanban kéo thả, sửa issue, đăng comment kèm file, chấp nhận lời mời ở `/invitations/[token]`, tab `/settings` profile/password — chạy tay 1 lượt sau 07 và sau 09.
- `scripts/smoke-test.sh http://localhost:8017/api/v1` pass (script mặc định `/v1` sai prefix — phải truyền URL).

Kiểm chứng bước này: bảng trên đã chạy hết cho Phase hiện tại, không ô nào đỏ chưa có bug ghi ở phần tương ứng.

### [x] Bước 3 – Script reset demo, user QA, fan-out, bulk, latency, security (2 giờ)

Đặt script TypeScript trong `src/database/seed/qa/` để hưởng path alias, `tsc` check và đã bị loại khỏi coverage (`"!src/database/seed/**"`). Script `.mjs`/`.sh` đặt cạnh `scripts/smoke-test.sh`. Thêm vào `package.json` `scripts` (sau `"db:seed"`):

```json
"demo:reset": "ts-node -r tsconfig-paths/register src/database/seed/qa/reset-demo.ts",
"demo:seed-fanout": "ts-node -r tsconfig-paths/register src/database/seed/qa/seed-fanout.ts",
"demo:seed-bulk": "ts-node -r tsconfig-paths/register src/database/seed/qa/seed-bulk-notifications.ts",
"demo:latency": "node scripts/notification-latency.mjs",
"demo:security": "bash scripts/notification-security.sh"
```

**3a. `qa-prisma.ts`** — copy đúng cách `seed.ts` tạo client:

```ts
import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { buildPostgresUrl } from '@config/database-url.util';

export async function withPrisma<T>(fn: (prisma: PrismaClient) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: buildPostgresUrl() });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    return await fn(prisma);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}
```

**3b. `qa-users.ts`** — PM và GUEST cho ma trận vai trò (seed 01 chỉ có ADMIN `admin@example.com` và MEMBER `member@example.com`):

```ts
import { BoardMemberRole, PrismaClient } from '@prisma/client';
import { hashPassword } from '@common/utils/crypto.util';
import { buildUserCode } from '@common/utils/user-code.util';

export const QA_USERS = [
  { email: 'pm@example.com', displayName: 'PM', password: 'Pm@123456', role: BoardMemberRole.PM },
  { email: 'guest@example.com', displayName: 'Guest', password: 'Guest@123456', role: BoardMemberRole.GUEST },
] as const;

export async function ensureQaUsers(prisma: PrismaClient, boardCode = 'PIPC'): Promise<void> {
  const board = await prisma.board.findUniqueOrThrow({ where: { boardCode }, select: { id: true } });
  for (const qa of QA_USERS) {
    const user = await prisma.user.upsert({
      where: { email: qa.email },
      update: {},
      create: { email: qa.email, displayName: qa.displayName, password: await hashPassword(qa.password), isActive: true },
    });
    if (!user.userCode) {
      await prisma.user.update({ where: { id: user.id }, data: { userCode: buildUserCode(user.id) } });
    }
    await prisma.boardMember.upsert({
      where: { boardId_userId: { boardId: board.id, userId: user.id } },
      update: { role: qa.role, deletedAt: null }, // reset về đúng role sau các test đổi role / gỡ member
      create: { boardId: board.id, userId: user.id, role: qa.role },
    });
    console.log(`✓ QA user ${qa.email} (${qa.role})`);
  }
}
```

**3c. `reset-demo.ts`** — mục tiêu < 5 giây, chạy được nhiều lần, không đụng dữ liệu ngoài tập QA:

```ts
import { execSync } from 'node:child_process';
import { withPrisma } from './qa-prisma';
import { ensureQaUsers, QA_USERS } from './qa-users';

const SEED_EMAILS = ['admin@example.com', 'member@example.com', ...QA_USERS.map((u) => u.email)];

withPrisma(async (prisma) => {
  const users = await prisma.user.findMany({
    where: { OR: [{ email: { in: SEED_EMAILS } }, { email: { startsWith: 'qa-fanout-' } }] },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);

  // 1. Notification + preference của mọi user QA (gồm 10k bulk và fan-out)
  await prisma.notification.deleteMany({ where: { OR: [{ recipientUserId: { in: userIds } }, { actorUserId: { in: userIds } }] } });
  await prisma.notificationPreference.deleteMany({ where: { userId: { in: userIds } } });

  // 2. Board tạo trong lúc demo (boardCode bắt đầu bằng DEMO), xóa con → cha, không dựa vào cascade
  const boardIds = (await prisma.board.findMany({ where: { boardCode: { startsWith: 'DEMO' } }, select: { id: true } })).map((b) => b.id);
  if (boardIds.length > 0) {
    const cardIds = (await prisma.card.findMany({ where: { boardId: { in: boardIds } }, select: { id: true } })).map((c) => c.id);
    await prisma.attachment.deleteMany({ where: { OR: [{ cardId: { in: cardIds } }, { comment: { cardId: { in: cardIds } } }] } });
    await prisma.comment.deleteMany({ where: { cardId: { in: cardIds } } });
    await prisma.card.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.column.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.issueType.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.version.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.boardInvitation.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.boardMember.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.board.deleteMany({ where: { id: { in: boardIds } } });
  }

  // 3. PIPC: xóa comment QA (fan-out + comment demo của user QA), lời mời PENDING của user QA, đưa card về trạng thái seed
  const board = await prisma.board.findUniqueOrThrow({ where: { boardCode: 'PIPC' }, select: { id: true } });
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' }, select: { id: true } });
  const columns = await prisma.column.findMany({ where: { boardId: board.id, deletedAt: null }, select: { id: true, title: true } });
  const col = (title: string) => columns.find((c) => c.title === title)?.id;
  await prisma.comment.deleteMany({ where: { card: { boardId: board.id }, userId: { in: userIds }, type: 'USER' } });
  await prisma.boardInvitation.deleteMany({ where: { boardId: board.id, email: { in: SEED_EMAILS } } });
  await prisma.card.update({ where: { boardId_cardNumber: { boardId: board.id, cardNumber: 1 } }, data: { columnId: col('To Do'), assigneeUserId: admin.id, dueDate: null, deletedAt: null } });
  await prisma.card.update({ where: { boardId_cardNumber: { boardId: board.id, cardNumber: 2 } }, data: { columnId: col('In Progress'), assigneeUserId: admin.id, dueDate: null, deletedAt: null } });

  // 4. User QA (pm/guest) và role đúng
  await ensureQaUsers(prisma);
  console.log('✓ reset demo data');
}).then(() => {
  // 5. Seed lại 3 notification mẫu + preference (01, idempotent) — seed.ts tự chạy main() khi import nên gọi qua npm
  execSync('npm run db:seed', { stdio: 'inherit' });
});
```

Lưu ý: `reset-demo.ts` **không** xóa user (giữ id/userCode ổn định cho câu chữ demo `@U-0000xx`); không đụng board/user khác trên DB dev. Nếu phần 08/10 thêm bảng (ví dụ digest state), thêm `deleteMany` tương ứng vào mục 1.

**3d. `seed-fanout.ts`** — `CARD_COMMENTED` gửi cho card recipients ∪ những ai đã comment `USER` trên card (README 4.3), nên 50 người comment trước là cách tạo fan-out 50 tự nhiên:

```ts
const N = Number(process.argv[2] ?? 50);
// với i = 1..N: email `qa-fanout-${String(i).padStart(2, '0')}@example.com`, displayName `Fanout ${i}`, password 'Qa@123456'
// upsert user (isActive: true) + userCode; boardMember upsert MEMBER của PIPC (update: { deletedAt: null })
// nếu chưa có comment { cardId: PIPC-1, userId, content: 'qa-fanout', type: USER, deletedAt: null } → commentsRepository không dùng được ngoài Nest → prisma.comment.create trực tiếp
// in: `✓ fanout users: N, comments on PIPC-1: N`
```

**3e. `seed-bulk-notifications.ts`** — 10.000 dòng cho admin, payload đúng key bắt buộc của `CARD_UPDATED` (README 4.4) để FE render được, thêm `qa: 'bulk'` để reset nhận diện:

```ts
const TOTAL = Number(process.argv[2] ?? 10_000);
const CHUNK = 1_000;
const DAY = 86_400_000;
// admin, member, board PIPC, card PIPC-1 lấy từ DB
for (let offset = 0; offset < TOTAL; offset += CHUNK) {
  const data = Array.from({ length: Math.min(CHUNK, TOTAL - offset) }, (_, i) => {
    const createdAt = new Date(Date.now() - Math.floor(Math.random() * 90 * DAY));
    return {
      recipientUserId: admin.id, actorUserId: member.id, type: NotificationType.CARD_UPDATED,
      boardId: board.id, cardId: card.id,
      payload: { qa: 'bulk', boardTitle: 'PIPC Board', boardCode: 'PIPC', cardCode: 'PIPC-1', cardTitle: card.title, actorDisplayName: 'Member', changedFields: ['title'] },
      readAt: (offset + i) % 10 < 3 ? new Date(createdAt.getTime() + 3_600_000) : null, // 30% đã đọc
      createdAt,
    };
  });
  await prisma.notification.createMany({ data });
}
// in: `✓ bulk notifications: TOTAL (unread ≈ 70%)`
```

`createMany` của Prisma tự điền `updatedAt` (`@updatedAt`), không cần truyền. Chạy lại script tạo thêm 10k nữa — dùng `npm run demo:reset` để dọn.

**3f. `scripts/notification-latency.mjs`** — cần `socket.io-client` là devDependency BE (đã có trong README 4.9 từ phần 05; nếu chưa cài: `npm i -D socket.io-client@^4.8.4`). Node 24 có `fetch` và `Headers.getSetCookie()`:

```js
// node scripts/notification-latency.mjs [runs=20] [cardCode=PIPC-1]
import { io } from 'socket.io-client';

const API = process.env.API_URL ?? 'http://localhost:8017/api/v1';
const ORIGIN = new URL(API).origin; // http://localhost:8017 — không dùng API_ROOT có /api (README 4.6, D16)
const [runs = '20', cardCode = 'PIPC-1'] = process.argv.slice(2);

const login = async (email, password) => {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const body = await res.json(); // ResponseInterceptor bọc { item }
  return { cookie, user: body.item ?? body };
};
const api = (path, cookie, init = {}) => fetch(`${API}${path}`, { ...init, headers: { 'Content-Type': 'application/json', cookie, ...(init.headers ?? {}) } });
const waitFor = (socket, type) => new Promise((resolve) => {
  const handler = (n) => { if (n.type === type) { socket.off('notification.new', handler); resolve(Date.now()); } };
  socket.on('notification.new', handler);
});
const pct = (arr, p) => [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))];

const admin = await login('admin@example.com', 'Admin@123456');
const member = await login('member@example.com', 'Member@123456');
const boards = await (await api('/boards', admin.cookie)).json();
const board = (boards.items ?? boards).find((b) => b.boardCode === cardCode.split('-')[0]);
const cards = await (await api(`/boards/${board.id}/cards?limit=100`, admin.cookie)).json();
const card = cards.items.find((c) => c.cardCode === cardCode);

const socket = io(`${ORIGIN}/notifications`, { path: process.env.SOCKET_PATH ?? '/socket.io', transports: ['websocket'], extraHeaders: { cookie: admin.cookie } });
await new Promise((res, rej) => { socket.once('connect', res); socket.once('connect_error', rej); });

const eventMs = []; const requestMs = [];
for (let i = 0; i < Number(runs); i++) {
  // reset: member gán cho chính mình → admin (người tạo) nhận CARD_UPDATED (changes.assigneeUserId) — chờ hết event này rồi mới đo
  const resetDone = waitFor(socket, 'CARD_UPDATED');
  await api(`/cards/${card.id}`, member.cookie, { method: 'PUT', body: JSON.stringify({ assigneeUserId: member.user.id }) });
  await resetDone;
  // đo: member gán cho admin → admin nhận CARD_ASSIGNED
  const got = waitFor(socket, 'CARD_ASSIGNED');
  const t0 = Date.now();
  const res = await api(`/cards/${card.id}`, member.cookie, { method: 'PUT', body: JSON.stringify({ assigneeUserId: admin.user.id }) });
  requestMs.push(Date.now() - t0);
  if (res.status !== 200) throw new Error(`PUT /cards/${card.id} → ${res.status}`);
  eventMs.push((await got) - t0);
}
console.log(JSON.stringify({ runs: eventMs.length, request_ms: { p50: pct(requestMs, 50), p95: pct(requestMs, 95) }, action_to_event_ms: { p50: pct(eventMs, 50), p95: pct(eventMs, 95), max: Math.max(...eventMs) } }, null, 2));
socket.close();
```

`PUT /cards/:id` có `@UseMultipleFilesUpload` (multer) nhưng vẫn nhận JSON vì multer bỏ qua request không phải multipart và body-parser JSON của Nest đã parse body; nếu nhận 400 do DTO thì đổi sang `FormData` với field `assigneeUserId`. Không đo `PUT /boards/supports/moving_card` vì cần `prevCards/nextCards` (bắt buộc chứa `currentCardId`, `MOVE_CARD_MISSING_CURRENT`).

**3g. `scripts/notification-security.sh`** — bash + curl như `smoke-test.sh`; chi tiết assertion ở Bước 6. Khung:

```bash
#!/usr/bin/env bash
set -uo pipefail
BASE="${1:-http://localhost:8017/api/v1}"
J=$(mktemp -d); trap 'rm -rf "$J"' EXIT
login() { curl -s -c "$J/$1" -H 'Content-Type: application/json' -d "{\"email\":\"$2\",\"password\":\"$3\"}" "$BASE/auth/login" -o /dev/null; }
expect() { # expect <label> <expected_status> <curl args...>
  local label="$1" want="$2"; shift 2
  local got; got=$(curl -s -o "$J/body" -w '%{http_code}' "$@")
  [[ "$got" == "$want" ]] && echo "✓ $label → $got" || { echo "✗ $label → $got (expected $want)"; head -c 300 "$J/body"; echo; FAIL=$((FAIL+1)); }
}
FAIL=0
login admin admin@example.com Admin@123456
login member member@example.com Member@123456
ADMIN_NOTIF_ID=$(curl -s -b "$J/admin" "$BASE/me/notifications?limit=1" | python3 -c 'import sys,json; print(json.load(sys.stdin)["items"][0]["id"])')
# ... các expect ở Bước 6 ...
exit $FAIL
```

Kiểm chứng bước này:

```bash
npx tsc --noEmit -p tsconfig.json && npx eslint src/database/seed/qa
npm run demo:reset          # < 5 s; cuối log có "🌱 Seed completed successfully!"
curl -s -b /tmp/cj http://localhost:8017/api/v1/me/notifications/unread-count   # {"item":{"unreadCount":2}}
npm run demo:seed-fanout && docker exec be_02_postgres psql -U postgres -d be_02 -Atc "SELECT count(*) FROM comments WHERE content='qa-fanout' AND deleted_at IS NULL;"   # 50
npm run demo:seed-bulk   && docker exec be_02_postgres psql -U postgres -d be_02 -Atc "SELECT count(*) FROM notifications WHERE payload->>'qa'='bulk';"   # 10000
npm run demo:reset && docker exec be_02_postgres psql -U postgres -d be_02 -Atc "SELECT count(*) FROM notifications WHERE payload->>'qa'='bulk';"   # 0
npm run demo:latency -- 5   # in JSON p50/p95, không lỗi
```

### [ ] Bước 4 – Ma trận test tay 10 type × kênh × vai trò (2 giờ)

Tài khoản (sau `npm run demo:reset`): `admin@example.com`/`Admin@123456` (ADMIN, tạo và là assignee `PIPC-1`, `PIPC-2`), `member@example.com`/`Member@123456` (MEMBER), `pm@example.com`/`Pm@123456` (PM), `guest@example.com`/`Guest@123456` (GUEST). `userCode` xem ở `GET /api/v1/me` (dạng `U-000001`). Board `PIPC`; `boardId`, `cardId` lấy runtime từ URL FE `/project/{boardId}/issues/{cardId}`.

Quy ước kiểm tra một ô IN_APP (áp cho mọi dòng): người nhận đang mở FE ở tab khác → trong < 1 giây: toast (`notifications.toast.new`), badge chuông +1, dropdown có item mới với câu `notifications.text.<TYPE>` đúng biến (`{{actor}}`, `{{cardCode}}`…); `GET /me/notifications?limit=1` trả item với `type`, `payload` đủ key bắt buộc (README 4.4) và cột id (`boardId`, `cardId`, `commentId`, `invitationId`); click item → `PATCH .../read` rồi điều hướng đúng route (README 4.8); reload vẫn còn. Ô EMAIL: Phase 1 = không có gì (no-op, D08); Phase 2 = theo `DEFAULT_PREFERENCES` và toggle ở `/settings?tab=notifications`; "digest" = chạy job `digest` (Bull Board hoặc đặt tạm `NOTIFICATION_DIGEST_CRON=* * * * *`).

Quyền theo vai trò (từ `BOARD_MANAGER_ROLES = [ADMIN, PM]`, `BOARD_CONTRIBUTOR_ROLES = [ADMIN, PM, MEMBER]`):

| Vai trò | Có thể là actor của | 403 khi | Có thể nhận |
| --- | --- | --- | --- |
| ADMIN | mọi type trừ due (hệ thống) | — | mọi type trừ `CARD_OVERDUE` nhánh PM (chỉ khi là assignee) |
| PM | như ADMIN | — | mọi type; `CARD_OVERDUE` cả khi không phải assignee |
| MEMBER | card/comment types, accept lời mời | mời, đổi role | mọi type (BOARD_INVITED chỉ ở board chưa là member) |
| GUEST | chỉ accept lời mời | tạo/sửa/kéo card, comment, mời, đổi role | `CARD_ASSIGNED` (được gán), `CARD_UPDATED`/`STATUS`/`COMMENTED` nếu là assignee, `COMMENT_MENTIONED`, `MEMBER_ROLE_CHANGED`, `CARD_DUE_SOON` |

Ma trận (cột "Tạo dữ liệu": UI trước, API sau; "Biến thể vai trò" tick từng dòng con):

| # | Type | Phase | Tạo dữ liệu (actor → hành động) | Người nhận mong đợi | IN_APP mong đợi | EMAIL mong đợi (Phase 2) | Biến thể vai trò |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `CARD_ASSIGNED` | 1 | member mở `/project/{b}/issues/{PIPC-2}` → field Assignee → Admin; hoặc Kanban `/project/{b}/board` `AssigneePicker`; API `PUT /api/v1/cards/{id}` `{"assigneeUserId":<admin>}` | admin | text `notifications.text.CARD_ASSIGNED` với `{{actor}}=Member`, `{{cardCode}}=PIPC-2`; click → `/project/{b}/issues/{id}` | mặc định tắt; bật → digest | [ ] pm gán → admin nhận · [ ] admin gán cho guest → guest nhận · [ ] guest gán → 403, không event · [ ] member gán cho chính mình → không ai nhận · [ ] gán `null` (gỡ) → không `CARD_ASSIGNED`, người tạo nhận `CARD_UPDATED` |
| 2 | `CARD_UPDATED` | 1 | member sửa title/description/dueDate `PIPC-1` (assignee = người tạo = admin); API `PUT /cards/{id}` `{"title":"..."}` | admin **1 dòng** (dedupe assignee+creator) | text có `{{fields}}` dịch từ `changedFields` qua `FIELD_LABEL_KEYS`; sửa 3 field → vẫn 1 item | tắt; bật → digest (seed có preference `(admin, CARD_UPDATED, EMAIL, false)` → bật lại ở settings mới nhận) | [ ] admin sửa card của mình → không ai nhận · [ ] pm sửa → admin nhận · [ ] guest sửa → 403 · [ ] chỉ thêm attachment → không có gì · [ ] gửi body y nguyên → không có gì |
| 3 | `CARD_STATUS_CHANGED` | 1 | member kéo `PIPC-2` In Progress → Resolved trên Kanban; API `PUT /boards/supports/moving_card`; hoặc issue detail đổi Status (`PUT /cards/{id}` `{"columnId":..}`) | admin | text có `{{fromColumn}}=In Progress`, `{{toColumn}}=Resolved`; đổi status + title cùng lúc qua `PUT` → **1** item `CARD_STATUS_CHANGED` (D02) | tắt; bật → digest | [ ] kéo trong cùng cột → không có gì · [ ] guest kéo → 403 · [ ] pm kéo → admin nhận · [ ] đổi assignee sang member + status cùng lúc → member nhận `CARD_ASSIGNED`, admin nhận `CARD_STATUS_CHANGED` (mỗi người 1) |
| 4 | `CARD_COMMENTED` | 1 | member comment "Hello" trên `PIPC-1`; API `POST /cards/{id}/comments` `{"content":"Hello"}` | admin (assignee+creator); sau đó pm comment → admin **và** member (đã comment) | text có `{{excerpt}}` ≤ 120 ký tự, cắt thêm "…" | tắt; bật → digest | [ ] guest comment → 403 · [ ] admin comment trên card mình, chưa ai comment → không ai nhận · [ ] excerpt 300 ký tự → cắt 120 + "…" · [ ] comment chỉ file không text → excerpt rỗng, vẫn tạo · [ ] comment SYSTEM (history) không bao giờ tạo `CARD_COMMENTED` |
| 5 | `COMMENT_MENTIONED` | 2 | member comment `@U-0000xx xem giúp` (userCode của admin, gõ `@` để autocomplete) | admin nhận `COMMENT_MENTIONED`, **không** nhận thêm `CARD_COMMENTED` cho cùng comment | text `notifications.text.COMMENT_MENTIONED`; `commentId` đúng | **gửi ngay** (`EMAIL_IMMEDIATE_TYPES`), subject/HTML từ `templates/notification-email.template.ts`, `emailSentAt` được set; tắt EMAIL type này → không gửi | [ ] mention guest → guest nhận · [ ] mention user không phải member → không có gì · [ ] mention chính mình → không có gì · [ ] mention 2 lần cùng người → 1 dòng · [ ] `a@b.com` trong comment → không bị coi là mention (lookbehind) |
| 6 | `BOARD_INVITED` | 1 | admin tạo board mới `Demo Board` (boardCode `DEMO1`) → `/project/{b2}/settings` tab Members → `InvitationCreatePopup` mời `member@example.com` role MEMBER; API `POST /boards/{b2}/invitations` `{"email":"member@example.com","role":"MEMBER"}` | member (invitee đã có tài khoản active) | text có `{{boardTitle}}`, `{{role}}` dịch `settings.members.roleOptions.*`; click → `/invitations/{payload.invitationToken}` | **không có kênh EMAIL trong hệ notification** (D07) — email lời mời do `InvitationsService` gửi: kiểm hộp thư/Brevo log; ô `(BOARD_INVITED, EMAIL)` ở settings hiển thị `settings.notifications.notAvailable` | [ ] pm mời → invitee nhận · [ ] member/guest mời → 403 · [ ] mời email chưa đăng ký → chỉ email, không in-app · [ ] mời user `isActive=false` → không in-app · [ ] resend → không dòng mới (D31) · [ ] Brevo lỗi → request 503 nhưng in-app **vẫn có** (emit trước email) |
| 7 | `INVITATION_ACCEPTED` | 1 | member (từ notification #6 hoặc banner `/dashboard`) mở `/invitations/{token}` → Accept; API `POST /invitations/{token}/accept` | admin (inviter) | text có `{{actor}}=Member`, `{{boardTitle}}`; click → `/project/{b2}/issues` | tắt; bật → digest | [ ] decline → không có gì · [ ] token hết hạn/revoked → 403, không có gì · [ ] inviter đã bị xóa cứng (`invitedByUserId` null) → không tạo (chỉ test được bằng SQL) |
| 8 | `MEMBER_ROLE_CHANGED` | 2 | admin `/project/{b}/settings` Members → `MemberRoleEditPopup` đổi member → PM; API `PATCH /boards/{b}/members/{userId}` `{"role":"PM"}` | member (target) | text có `{{oldRole}}=MEMBER`, `{{newRole}}=PM`; click → `/project/{b}/issues` | tắt; bật → digest | [ ] cùng role → early-return, không có gì · [ ] admin tự đổi role mình → không có gì · [ ] member đổi role → 403 · [ ] pm đổi guest → MEMBER → guest nhận · [ ] hạ role ADMIN cuối cùng → 400 `CANNOT_REMOVE_LAST_ADMIN` (`ensureNotLastAdmin`), không event |
| 9 | `CARD_DUE_SOON` | 3 | admin đặt `PIPC-1.dueDate` = ngày mai (`PUT /cards/{id}` `{"dueDate":"YYYY-MM-DD"}`), card ở cột không phải cột cuối; chạy job `due-soon` (Bull Board › Repeatable › run now, hoặc `NOTIFICATION_DUE_CRON=* * * * *` tạm) | assignee (admin) | `actor: null` → FE hiển thị không có `{{actor}}`; text có `{{dueDate}}` theo locale | tắt; bật → digest | [ ] card không assignee → không có gì · [ ] card ở cột cuối (`position` lớn nhất, D22) → không có gì · [ ] chạy job 2 lần cùng ngày → **không** trùng dòng (phần 10 phải đảm bảo; ghi bug nếu trùng) · [ ] assignee là guest → guest nhận |
| 10 | `CARD_OVERDUE` | 3 | `PIPC-2.dueDate` = hôm qua, assignee member; chạy job `overdue` | member (assignee) **và** pm (role PM), **không** admin (D23) | text có `{{days}}=1`; hai người mỗi người 1 dòng | tắt; bật → digest | [ ] card đã ở cột cuối → không có gì · [ ] PM đồng thời là assignee → 1 dòng · [ ] ngày kế tiếp chạy lại → dòng mới với `daysOverdue=2` (hành vi theo phần 10) |

Kiểm chứng SQL sau khi chạy hết ma trận Phase 1 (thay `<adminId>`):

```bash
docker exec be_02_postgres psql -U postgres -d be_02 -c "SELECT type, count(*) FROM notifications WHERE recipient_user_id=<adminId> AND deleted_at IS NULL GROUP BY type ORDER BY type;"
# Phase 1 kỳ vọng có đủ CARD_ASSIGNED, CARD_UPDATED, CARD_STATUS_CHANGED, CARD_COMMENTED, INVITATION_ACCEPTED (BOARD_INVITED nằm ở member)
```

Kiểm tra 2 trình duyệt / 2 tài khoản: Chrome profile thường = admin, Firefox (hoặc Chrome cửa sổ ẩn danh) = member. Cookie theo profile nên không lẫn phiên; cùng site `localhost` nên cookie `SameSite=Lax` đi kèm handshake ở cả hai. Mỗi trình duyệt mở thêm tab thứ hai cùng user để kiểm đồng bộ badge (`notification.unread-count`).

### [ ] Bước 5 – Edge case chéo phần (1 giờ)

Mỗi kịch bản: chuẩn bị → hành động → kỳ vọng FE/BE → lệnh kiểm. Nhóm A–D chạy ở Phase 1, E ở Phase 2+, F ở Phase 3.

**A. Thực thể bị xóa/thu hồi**

| # | Kịch bản | Bước | Kỳ vọng |
| --- | --- | --- | --- |
| A1 | Card xóa mềm | member tạo card `X` ở cột Resolved gán admin (→ `CARD_ASSIGNED`); admin `/project/{b}/settings` tab Statuses xóa cột Resolved (`DELETE /api/v1/boards/{b}/columns/{columnId}` → `ColumnsService` gọi `columnsRepository.softDeleteWithCards(columnId, boardId)`) | Notification vẫn trong list (không lọc theo `card.deletedAt`, ghi chú 01/04); click → `GET /cards/{id}` 404 → toast lỗi (interceptor), không crash, item đã `readAt`; badge đúng |
| A2 | Board xóa mềm | không có endpoint → `docker exec be_02_postgres psql ... -c "UPDATE boards SET deleted_at=now() WHERE board_code='DEMO1'"` | Item của board còn; click → `/project/{b2}/issues` → `GET /boards/{b2}` 404 → toast; list/badge không đổi; trả lại `deleted_at=NULL` |
| A3 | Comment xóa mềm | member comment → admin nhận; member `DELETE /comments/{id}` | Item còn, `commentId` trỏ comment đã xóa; click → mở card bình thường, không có anchor comment |
| A4 | Lời mời revoke / resend | admin mời pm vào `DEMO1` → pm có `BOARD_INVITED`; admin revoke (`DELETE /boards/{b2}/invitations/{invId}`) | pm click → `/invitations/{token}` hiện trạng thái REVOKED/không hợp lệ (trang hiện có xử lý); item còn, markRead OK. Resend: token mới, **không** dòng mới, link cũ vô hiệu (D31) |
| A5 | Member rời board | admin gỡ member khỏi `PIPC` (`DELETE /boards/{b}/members/{userId}`) | Item cũ của member vẫn đọc được; sự kiện mới trên `PIPC` → member **không** nhận (RecipientsResolver lọc member active); click item cũ → `GET /boards/{b}` 403 → toast, không redirect (interceptor 403 giữ trang). `npm run demo:reset` khôi phục |
| A6 | User deactivate | `npx prisma studio` đặt `isActive=false` cho pm (đang mở FE) | REST kế tiếp → 401 → `/login`; socket còn sống tới `exp` hoặc tới reload → handshake `USER_INACTIVE`, FE không reconnect; sự kiện mới → pm không nhận. Trả lại `isActive=true` |
| A7 | Actor xóa cứng | chỉ SQL trên container tạm (01 đã test cascade) | `actor: null` → FE `notifications.unknownActor` hoặc `payload.actorDisplayName` |

**B. Đa tab, đồng thời**

| # | Kịch bản | Kỳ vọng |
| --- | --- | --- |
| B1 | Admin mở 2 tab; member tạo sự kiện | cả 2 tab: toast + badge +1, Network mỗi tab 1 WS, không request REST thừa |
| B2 | Tab 1 markRead item; tab 2 | tab 2 badge giảm ngay (`notification.unread-count`), item trong list tab 2 vẫn "unread" tới refetch (chấp nhận, ghi 06); focus tab 2 → refetch → đồng bộ |
| B3 | 2 tab cùng PATCH read 1 item gần đồng thời | cả hai 200, `readAt` giống nhau, badge không âm |
| B4 | Tab 1 "Đánh dấu tất cả đã đọc" đúng lúc member tạo sự kiện mới | `unreadCount` trả từ server (0 hoặc 1) là giá trị badge — FE không tự set 0 |
| B5 | Tab 1 logout | tab 1 về `/login`, WS đóng; tab 2 nhận `notification.session LOGGED_OUT` → về `/login`, không reconnect |
| B6 | Login user khác trên cùng tab sau logout (không reload) | không thấy item/badge của user cũ dù 1 khung hình (`removeQueries(['notifications'])` ở 06) |
| B7 | React StrictMode dev | đúng 1 WS/tab, 1 `notification.new` → badge +1 (không +2) |

**C. Mạng, token, thời gian**

| # | Kịch bản | Bước | Kỳ vọng |
| --- | --- | --- | --- |
| C1 | Mất mạng | DevTools Network → Offline 60 s trên tab admin; member tạo 2 sự kiện; Online | Socket `ping timeout` rồi reconnect; `connect` → `invalidateQueries(['notifications'])` + TanStack `refetchOnReconnect` → badge +2, list có 2 item mới, không trùng; không toast cho sự kiện đã lỡ (chỉ refetch) |
| C2 | Token hết hạn giữa phiên | `.env` `JWT_ACCESS_EXPIRES_IN=30s`, restart BE, login lại; chờ > 30 s; member tạo sự kiện | REST: 410 → `refresh_token` → retry, người dùng không thấy gì; socket: `notification.session TOKEN_EXPIRED` → disconnect → **1** request `refresh_token` (dedupe với axios) → connect lại → nhận sự kiện kế tiếp. Trả `.env` về `14d` |
| C3 | Refresh token cũng hết hạn | xóa cookie `refreshToken` trong DevTools rồi chờ access hết hạn (C2) | REST 410 → refresh 401 → toast + `/login`; socket `TOKEN_EXPIRED` → refresh fail → không reconnect, không loop (Network không có storm) |
| C4 | BE restart (`docker compose restart api` hoặc Ctrl+C `start:dev`) | client `transport close` → reconnect backoff 1–5 s → `connect` → refetch; không mất dữ liệu (đã ghi DB) |
| C5 | Đổi giờ hệ thống / lệch giờ | không test tay; ghi giới hạn: `exp` so với `Date.now()` server |
| C6 | Đăng nhập ở thiết bị 2 rồi logout thiết bị 2 | thiết bị 1 cũng bị `LOGGED_OUT` (room theo user, caveat 05) — ghi rõ trong Q&A |

**D. Ngôn ngữ, hiển thị**

| # | Kịch bản | Kỳ vọng |
| --- | --- | --- |
| D1 | Header Select vi → en trong lúc dropdown mở | mọi câu `notifications.text.*`, tab "Tất cả/Chưa đọc", nút, thời gian tương đối (`dayjs(x).locale(lang).fromNow()`) đổi ngay; Network **không** có request REST mới (BE chỉ lưu `type + payload`) |
| D2 | Toast đến khi đang ở `en` | toast tiếng Anh; đổi sang `vi` → item trong list hiển thị tiếng Việt |
| D3 | Reload trang | i18n về `en` mặc định (không persist, hiện trạng FE) — không phải bug notification |
| D4 | `changedFields` chứa key lạ (BE thêm field mới) | FE hiển thị key thô (fallback `FIELD_LABEL_KEYS[key] ?? key`), không crash |
| D5 | `type` lạ (BE thêm type FE chưa biết) | item vẫn render với fallback text, không crash (07) |
| D6 | Actor có `displayName` rỗng/`avatar` null | fallback chữ cái đầu / `notifications.unknownActor` |
| D7 | Card title 50 ký tự + excerpt 120 ký tự + boardTitle 50 | item không tràn layout dropdown (`w` cố định, ellipsis) ở 1280×720 và 375 px |

**E. Hạ tầng down (Phase 2+ cho email/queue; Phase 1 chỉ E1, E4)**

| # | Kịch bản | Bước | Kỳ vọng |
| --- | --- | --- | --- |
| E1 | Redis down, Phase 1 | `docker stop be_02_redis`; tạo sự kiện | Không đổi gì (Redis chỉ dùng cho `HealthService.ping`); `GET /api/v1/health` → `services.redis: 'down'`, `status: 'error'`; REST/socket bình thường. `docker start be_02_redis` |
| E2 | Redis down, Phase 2 | như E1 rồi member mention admin | In-app **vẫn** tới ngay (ghi DB + publish trước, `emailNotifier.notify` bọc try/catch); enqueue email fail/chờ → log `warn`, request gốc vẫn 201; bật Redis lại → job mới chạy; job đã mất trong lúc down = mất email (ghi giới hạn; `emailSentAt` null giúp digest bù nếu phần 08 chọn) |
| E3 | Brevo down / sai key | đổi `BREVO_API_KEY=sai`, restart | Mention → in-app OK; job `send` ném 503 → retry 3 lần backoff 5 s/10 s/20 s → `failed` (Bull Board hoặc `docker exec be_02_redis redis-cli LLEN bull:notification-email:failed`); mời member → `POST /boards/{b}/invitations` **503** nhưng `BOARD_INVITED` vẫn có |
| E4 | Không có `BREVO_API_KEY` | xóa key, restart | Boot log `BREVO_API_KEY is not configured — email sending will be unavailable`; Phase 2: đặt `NOTIFICATION_EMAIL_ENABLED=false` → notifier bỏ qua và log; không có job fail |
| E5 | Email thật | key thật (đang có trong `.env`), `MAIL_SENDER_EMAIL` đã verify ở Brevo; đổi email của `admin` (Prisma Studio) sang hộp thư tester | Mention → mail tới trong < 1 phút, subject/HTML đúng template, text đã escape (Bước 6); Brevo dashboard › Transactional › Logs có bản ghi. Brevo có header sandbox `X-Sib-Sandbox: drop` (API v3) nhưng SDK `@getbrevo/brevo@5` chưa xác minh cách set → không dùng; dùng hộp thư thật của tester |
| E6 | Postgres down | `docker stop be_02_postgres`; thao tác | REST 500 `Internal server error` + `requestId`, log `error`; socket còn kết nối nhưng không có sự kiện; `docker start` → hoạt động lại, không có dòng lệch (không có sự kiện nào đã xảy ra) |
| E7 | Worker tắt (`NOTIFICATION_WORKER_ENABLED=false`) | mention | job nằm `waiting`, in-app vẫn có; bật worker → job chạy, `emailSentAt` set |

**F. Phase 3**

| # | Kịch bản | Kỳ vọng |
| --- | --- | --- |
| F1 | 2 instance BE (`PORT=8018` thứ hai, `SOCKET_REDIS_ADAPTER_ENABLED=true` cả hai) | client nối 8018, sự kiện tạo qua 8017 → vẫn nhận (README roadmap Phase 3); tắt adapter → không nhận |
| F2 | Cleanup 90 ngày | `npm run demo:seed-bulk` (30% đã đọc, createdAt tới 90 ngày) → chạy job `cleanup` → dòng **đã đọc** cũ hơn `NOTIFICATION_RETENTION_DAYS` bị xóa cứng, chưa đọc giữ; `unreadCount` không đổi |
| F3 | `GET /api/v1/status` | có metric số socket đang nối (bọc `{ item }` bởi interceptor — `docs/api/status.md` phải cập nhật) |

Kiểm chứng bước này: mọi dòng A–D đã tick ở Phase 1; E, F tick ở phase tương ứng; bug ghi vào phần liên quan với số dòng (ví dụ "A1 → phần 07").

### [x] Bước 6 – Checklist bảo mật (1 giờ)

Điền assertion vào `scripts/notification-security.sh` (khung ở Bước 3g). Chạy khi FE đóng (cùng IP 127.0.0.1 ảnh hưởng rate limit). `ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])` là global theo IP; login `@RateLimit(5)`.

```bash
# IDOR — member đụng notification của admin (D13: 404, không 403)
expect "IDOR PATCH read"     404 -b "$J/member" -X PATCH  "$BASE/me/notifications/$ADMIN_NOTIF_ID/read"
expect "IDOR DELETE"         404 -b "$J/member" -X DELETE "$BASE/me/notifications/$ADMIN_NOTIF_ID"
expect "id không tồn tại"    404 -b "$J/member" -X PATCH  "$BASE/me/notifications/999999999/read"
expect "id không phải số"    400 -b "$J/member" -X PATCH  "$BASE/me/notifications/abc/read"
# Whitelist DTO — không có đường truyền userId
expect "query userId"        400 -b "$J/member" "$BASE/me/notifications?userId=1"
expect "query recipientUserId" 400 -b "$J/member" "$BASE/me/notifications?recipientUserId=1"
expect "body read-all extra" 400 -b "$J/member" -X POST -H 'Content-Type: application/json' -d '{"userId":1}' "$BASE/me/notifications/read-all"
expect "cursor hỏng"         400 -b "$J/member" "$BASE/me/notifications?cursor=@@@"
expect "cursor giả hợp lệ"   200 -b "$J/member" "$BASE/me/notifications?cursor=$(printf '2099-01-01T00:00:00.000Z|1' | basenc --base64url -w0)"   # chỉ trả dòng của member
expect "boardId board lạ"    200 -b "$J/member" "$BASE/me/notifications?boardId=999999"   # items [] total 0, không 403/404
# Auth
expect "không cookie"        401 "$BASE/me/notifications"
expect "refreshToken thay access" 401 -H "Cookie: accessToken=$(grep refreshToken "$J/member" | awk '{print $7}')" "$BASE/me/notifications"
expect "Bearer hợp lệ"       200 -H "Authorization: Bearer $(grep -w accessToken "$J/member" | awk '{print $7}')" "$BASE/me/notifications/unread-count"
# Lộ field — body không có recipientUserId/emailSentAt/password/token (trừ invitationToken cho invitee)
curl -s -b "$J/admin" "$BASE/me/notifications?limit=5" | grep -Eq 'recipientUserId|emailSentAt|"password"|refreshToken' && { echo "✗ lộ field"; FAIL=$((FAIL+1)); } || echo "✓ không lộ field nội bộ"
# XSS payload — tạo dữ liệu độc; FE kiểm tay (bên dưới)
CARD_ID=$(curl -s -b "$J/admin" "$BASE/boards" | python3 -c '...lấy board PIPC...' ) # rồi GET /boards/{b}/cards để lấy id PIPC-1
expect "XSS title"           200 -b "$J/member" -X PUT -H 'Content-Type: application/json' -d '{"title":"<img src=x onerror=alert(1)>"}' "$BASE/cards/$CARD_ID"
expect "XSS comment"         201 -b "$J/member" -X POST -H 'Content-Type: application/json' -d '{"content":"<script>alert(1)</script> [x](javascript:alert(1)) @U-000001"}' "$BASE/cards/$CARD_ID/comments"
# Rate limit — chạy CUỐI vì khóa IP 60 s; 100/phút gồm cả các request phía trên
codes=$(for i in $(seq 1 110); do curl -s -o /dev/null -w '%{http_code}\n' -b "$J/member" "$BASE/me/notifications/unread-count"; done | sort | uniq -c)
echo "$codes"; echo "$codes" | grep -q ' 429$' && echo "✓ có 429 (ThrottlerException: Too Many Requests)" || { echo "✗ không có 429"; FAIL=$((FAIL+1)); }
# Socket không auth — dùng script phần 05
node scripts/socket-smoke.mjs '' 1 2>&1 | grep -q 'connect_error UNAUTHORIZED' && echo "✓ socket không token → UNAUTHORIZED" || { echo "✗ socket"; FAIL=$((FAIL+1)); }
node scripts/socket-smoke.mjs 'eyJhbGciOiJIUzI1NiJ9.e30.x' 1 2>&1 | grep -q 'connect_error UNAUTHORIZED' && echo "✓ token giả → UNAUTHORIZED"
```

Kiểm tay bổ sung (tick):

- [ ] **XSS render FE**: sau 2 payload trên, admin mở dropdown: text hiển thị nguyên văn `<img src=x onerror=alert(1)>`, không có alert, Elements chỉ có text node (React escape; `notification-text.tsx` không dùng `dangerouslySetInnerHTML` với `payload.*`); excerpt hiển thị `<script>alert(1)</script> [x](javascript:alert(1))` dạng text (không parse markdown trong notification). Trong card detail, comment render qua react-markdown: `<script>` thành text, link `javascript:` bị bỏ (mặc định react-markdown). Phase 2: email HTML từ `templates/notification-email.template.ts` phải escape → mã nguồn mail có `&lt;img` — nếu không → bug phần 08.
- [ ] **Mention không leo thang**: `@U-000001` trong comment chỉ tạo notification khi user là member active của board; không lộ danh sách user ngoài board qua autocomplete (nguồn `GET /boards/{b}/usersBoard` chỉ member).
- [ ] **Cookie**: `Set-Cookie` có `HttpOnly`, dev `SameSite=Lax`; `document.cookie` trong console không thấy `accessToken`.
- [ ] **CORS**: `curl -H 'Origin: http://evil.local' -I http://localhost:8017/api/v1/health` → không có `Access-Control-Allow-Origin: http://evil.local` khi `CORS_ORIGINS=http://localhost:3000`; polling `GET http://localhost:8017/socket.io/?EIO=4&transport=polling` với Origin lạ → không có header allow-origin (adapter 05).
- [ ] **Socket**: root namespace `/` bị từ chối; namespace `/foo` → `Invalid namespace`; client `socket.emit('hack', {...})` → không log, không crash; socket thứ 11 → `TOO_MANY_CONNECTIONS` (05 Bước 8 mục 5); handshake **không** qua ThrottlerGuard (risk 05, ghi Q&A).
- [ ] **Log**: `grep -c 'eyJ' logs/app.log` (hoặc `docker logs be_02_api`) = 0 — không có JWT trong log; log handshake chỉ `userId`, `socket.id`, `code`.
- [ ] **Swagger tắt ở production**: `NODE_ENV=production` → `/docs` 404 (không đổi trong phần này, xác nhận).
- [ ] **Preferences (Phase 2)**: `PUT /me/notification-preferences` với `items` 20 phần tử hoặc cặp trùng → 400; user chỉ sửa được của mình (không có `userId`).
- [ ] **Helmet**: response REST có `X-Content-Type-Options: nosniff`, `X-Frame-Options`; không áp cho `/socket.io/` (engine.io trước Express) — chấp nhận.

Kiểm chứng: `npm run demo:security` exit 0 (mọi `✓`), 9 mục tay tick; chạy lại `npm run demo:reset` để dọn title/comment độc.

### [x] Bước 7 – Hiệu năng: hành động → badge, fan-out 50, list 10k (1 giờ)

Mục tiêu và cách đo trên máy dev (BE Docker hoặc `start:dev`, Postgres Docker, cùng máy):

| Phép đo | Cách đo | Mục tiêu | Kết quả (điền) |
| --- | --- | --- | --- |
| P1 Hành động → `notification.new` (p50/p95, 20 lần) | `npm run demo:latency -- 20` | p95 < 1000 ms (README roadmap "< 1 s"); dự kiến 50–200 ms local | p50 **45** ms · p95 **66** ms · max 66 ms (20 lần, 13/10/2026, BE `node dist/main.js`, Postgres/Redis Docker cùng máy) |
| P2 Hành động → badge đổi trên FE | Chrome tab admin: Performance › Record; member gán card; đo từ request `PUT /cards` (tab member, cột Time) tới frame WS `notification.unread-count` (Network › WS › Messages, cột Time) | < 1 s | chưa đo tay bằng DevTools (socket → badge qua `setQueryData`, không có request thêm; P1 66 ms là cận trên phía server) |
| P3 Fan-out 50 người | `npm run demo:seed-fanout`; mở `node scripts/socket-smoke.mjs <token qa-fanout-01>` + 4 token khác (5 socket mẫu); admin comment trên `PIPC-1` (`POST /cards/{id}/comments`) và ghi giờ; đếm `SELECT count(*) FROM notifications WHERE comment_id=<id>` = 51 (50 + member nếu đã comment); thời gian = log `dispatch` cuối − giờ request (nếu 03 log `type recipients ms`), hoặc `max(created_at) - min(created_at)` + thời gian socket cuối nhận | toàn bộ 51 dòng ghi + 5 socket mẫu nhận < 2 s; request `POST` không chậm hơn khi chưa fan-out (listener async) | ghi DB: 50 dòng cùng 1 ms (`createManyAndReturn`), 36 ms sau request · socket mẫu: chưa mở 5 socket fan-out (kiểm 1 socket admin ở P1) · `POST` 18 ms |
| P4 Số query khi fan-out | `docker exec be_02_postgres psql ... -c "ALTER SYSTEM SET log_min_duration_statement=0; SELECT pg_reload_conf();"` → làm P3 → `docker logs be_02_postgres 2>&1 \| grep -c 'SELECT COUNT'`; tắt lại (`RESET`) | ghi nhận: 1 `createManyAndReturn` + N `countUnread` (N+1 có chủ ý, README 4.7) — con số đưa vào Q&A "scale" | 1 insert (`createManyAndReturn`) + 50 `countUnread` (log Postgres 151 dòng = 50 count × 3 dòng parse/bind/execute + 1 insert) |
| P5 List 10k dòng | `npm run demo:seed-bulk`; `for i in $(seq 1 30); do curl -s -o /dev/null -w '%{time_total}\n' -b /tmp/cj 'http://localhost:8017/api/v1/me/notifications?limit=50'; done \| sort -n \| awk '{a[NR]=$1} END {print "p50",a[int(NR*0.5)],"p95",a[int(NR*0.95)]}'` | p95 < 200 ms; `unread-count` < 50 ms; trang sâu (cursor lấy từ trang 20) không chậm hơn trang 1 (cursor, không offset) | list p50 11 ms · p95 14 ms · unread-count 6 ms · trang 20 p50 15 / p95 16 ms (10.002 dòng admin, 7.002 unread) |
| P6 EXPLAIN 10k | `EXPLAIN (ANALYZE, BUFFERS) SELECT ... WHERE recipient_user_id=<id> AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 51;` và `COUNT(*) ... read_at IS NULL` | `Index Scan using idx_notifications_recipient_created`, không `Sort`; `idx_notifications_recipient_unread`; actual time < 5 ms | list: Index Scan `idx_notifications_recipient_created`, không Sort, 0.18 ms · count unread: planner chọn Seq Scan (bảng 10k, 1.7 ms) — index unread chỉ có lợi khi bảng lớn hơn |
| P7 FE 10k | dropdown cuộn 5 trang (250 item) mượt; trang `/notifications` cuộn 20 trang; reconnect socket sau đó → `invalidateQueries` refetch toàn bộ page đã load (06 risk) — đo số request | không đóng băng UI; ghi số request refetch để quyết `maxPages` | chưa đo tay (FE trong trình duyệt tích hợp không cuộn được 20 trang) |
| P8 Handshake | `socket-smoke.mjs` in `connected` sau bao lâu từ khi chạy (thêm `console.time`) | < 300 ms | 11 ms (`handshake_ms` của demo:latency) |

Sau đo: `npm run demo:reset` (xóa 10k + fan-out), `ALTER SYSTEM RESET log_min_duration_statement`. Nếu P1 p95 > 1 s: kiểm `logs/app.log` xem listener có `await` gì thừa (ví dụ `findActorSnapshot` không cache) → bug phần 03.

### [ ] Bước 8 – Kịch bản demo bảo vệ 5–7 phút, fallback, Q&A (1 giờ)

**Chuẩn bị (T−30 phút)**

1. `cd BE && docker compose up -d` (hoặc `docker stop be_02_api && npm run start:dev`); `cd FE && pnpm dev` (`:3000`). Dự phòng: FE thứ hai `NEXT_PUBLIC_NOTIFICATION_POLL_MS=3000 pnpm dev -p 3001` (env đã có trong README 4.8; `.env` BE cần `CORS_ORIGINS=http://localhost:3000,http://localhost:3001` — sửa tạm, restart BE).
2. `npm run demo:reset` → kiểm `unread-count` = 2. Nếu Phase 3: đặt `PIPC-1.dueDate` = ngày mai để job due-soon có việc.
3. Trình duyệt A (Chrome, cửa sổ trái 50% màn hình, zoom 125%): login `admin` → `/project/{b}/issues`. Mở **tab A2** cùng cửa sổ: `/notifications`. Trình duyệt B (Firefox hoặc Chrome ẩn danh, phải màn hình): login `member` → `/project/{b}/issues/{PIPC-2}`.
4. Terminal (ẩn, kéo ra khi cần): `docker logs -f be_02_api | grep -i notif` (hoặc `tail -f logs/app.log`), tab Swagger `http://localhost:8017/docs` đã Authorize, Bull Board (Phase 2+, `BULL_BOARD_ENABLED=true`).
5. Tắt thông báo OS, đóng tab thừa, kiểm mic/màn chia sẻ. Diễn tập trọn kịch bản 2 lần, ghi hình lần cuối (`demo-backup.mp4`) làm fallback cuối.

**Thứ tự thao tác (mốc thời gian cộng dồn)**

| Mốc | Ai/tab | Thao tác | Chỉ cho hội đồng |
| --- | --- | --- | --- |
| 0:00–0:45 | A | Chỉ chuông badge **2** (seed), mở dropdown: 3 item, thời gian tương đối tiếng Việt, tab Tất cả/Chưa đọc; đổi ngôn ngữ en → câu chữ đổi ngay | "BE chỉ lưu `type + payload`, FE render theo ngôn ngữ — không gọi lại API" (Network trống) |
| 0:45–1:45 | B → A | B gán `PIPC-2` cho Admin (field Assignee) | A: toast + badge 3 **trong < 1 s**, tab A2 badge cũng 3; click item → mở đúng card, badge 2 |
| 1:45–2:45 | B → A | B comment "Đã sửa xong, anh review giúp"; B kéo `PIPC-2` sang Resolved trên Kanban | A nhận `CARD_COMMENTED` (excerpt) và `CARD_STATUS_CHANGED` "từ In Progress sang Resolved"; A "Đánh dấu tất cả đã đọc" → badge 0 ở cả 2 tab |
| 2:45–4:00 | A → B → A | A tạo board `Demo Board` (`DEMO1`), Settings › Members › mời `member@example.com` role MEMBER | B: toast `BOARD_INVITED` → click → `/invitations/{token}` → Accept → về board mới; A nhận `INVITATION_ACCEPTED` |
| 4:00–5:00 (Phase 2) | A → B; B → A | A đổi role member → PM ở `DEMO1`; B comment `@U-0000xx` (userCode admin) trên `PIPC-1` | B nhận `MEMBER_ROLE_CHANGED`; A nhận `COMMENT_MENTIONED` + email tới hộp thư (hoặc Bull Board job `send` completed); mở `/settings?tab=notifications` bật/tắt 1 ô |
| 5:00–5:45 (Phase 3) | Terminal/Bull Board | chạy job `due-soon` thủ công | A nhận `CARD_DUE_SOON` (actor hệ thống); `GET /api/v1/status` số socket đang nối = 3 |
| 5:45–7:00 | Slide | sơ đồ: request → service → `emit` → listener → resolver → DB → socket/queue; port `NOTIFICATION_PUBLISHER`/`EMAIL_NOTIFIER`; số liệu Bước 9 | Q&A |

Nếu chỉ demo Phase 1: dừng ở 4:00, dành 3 phút cho kiến trúc + số liệu + Q&A.

**Fallback**

| Sự cố | Xử lý tại chỗ | Chuẩn bị trước |
| --- | --- | --- |
| Socket không nối (`connect_error` trong console) | Nói "REST là nguồn sự thật, socket là tín hiệu" (README mục 3); Alt+Tab ra ngoài ≥ 15 s rồi quay lại → `refetchOnWindowFocus` cập nhật badge; hoặc chuyển sang FE `:3001` polling 3 s (`NEXT_PUBLIC_NOTIFICATION_POLL_MS`) | FE `:3001` đã chạy sẵn, CORS đã thêm |
| FE lỗi build/HMR | Dùng Swagger tạo sự kiện + `node scripts/socket-smoke.mjs <token admin> 2` in `new CARD_ASSIGNED`/`unread N` ở terminal (05 Bước 8) | token admin lấy từ body login Swagger |
| Dữ liệu lệch giữa 2 lần diễn tập | `npm run demo:reset` (< 5 s) rồi reload 2 trình duyệt | đã đo thời gian reset |
| BE chết | `docker compose up -d api` (30 s) hoặc `npm run start:dev`; socket tự reconnect, FE refetch | cả 2 cách đã thử |
| Postgres/Redis chết | `docker compose up -d postgres redis`; kiểm `GET /api/v1/health` | — |
| Mạng phòng bảo vệ không có internet | mọi thứ chạy `localhost`; chỉ email (Brevo) cần internet → nói rõ, chỉ Bull Board job `failed`/log thay hộp thư | tắt kỳ vọng email trong kịch bản |
| Mọi thứ hỏng | mở `demo-backup.mp4` | ghi hình lần diễn tập cuối |

**Câu hỏi phản biện dự kiến và câu trả lời ngắn**

| Câu hỏi | Trả lời |
| --- | --- |
| Vì sao Socket.IO, không SSE/long-polling/WebSocket thuần? | Cần server → client là chính, nhưng Socket.IO cho sẵn: reconnect có backoff, room theo user (`user:{id}`), namespace, fallback polling khi proxy chặn WS, adapter Redis để scale nhiều instance, tích hợp Nest `@WebSocketGateway`. SSE làm được một chiều nhưng không có room/adapter, giới hạn 6 kết nối HTTP/1.1 mỗi origin; polling tốn request và trễ theo chu kỳ. |
| Vì sao không microservice? | D01: đồ án 1 người, 1 process. Modular monolith: module nghiệp vụ chỉ `emit` event (file `notification-events.ts`), `NotificationsModule` không import service khác, giao tiếp ra ngoài qua port `NOTIFICATION_PUBLISHER`/`EMAIL_NOTIFIER`. Tách sau chỉ cần thay EventEmitter bằng message broker và giữ port. |
| Scale thế nào? | Ghi DB trước, socket là tín hiệu → mất socket không mất dữ liệu; nhiều instance: `@socket.io/redis-adapter` (Phase 3, `SOCKET_REDIS_ADAPTER_ENABLED`); email/cron qua BullMQ, worker tách bằng `NOTIFICATION_WORKER_ENABLED`; DB: index `(recipient, created_at desc, id desc)` + cursor pagination (không offset), cleanup 90 ngày; số đo P5/P6 10k dòng p95 14 ms (trang 20: 16 ms). Điểm tối ưu tiếp: N+1 `countUnread` khi fan-out (P4), partial index unread. |
| Mất socket có mất thông báo không? | Không: DB là nguồn sự thật; reconnect → `invalidateQueries`, focus → refetch; socket chỉ giảm độ trễ. |
| Chống spam? | Rule người nhận (README 4.3): loại actor, dedupe, chỉ member active, gộp nhiều field thành 1 dòng (D02), preference IN_APP/EMAIL, email chỉ tức thì cho mention, còn lại digest tắt mặc định. |
| Bảo mật? | JWT verify ở handshake (cookie → `auth.token` → Bearer), room theo `userId` từ token; REST 404 cho id của người khác (D13), DTO whitelist, rate limit 100/phút/IP, payload render qua i18n không `innerHTML`, log không có token. Giới hạn: handshake không qua throttler (đặt ở proxy). |
| Đảm bảo không trùng email? | jobId `send-${notificationId}` idempotent (D52), retry 3 lần exponential; `emailSentAt` đánh dấu. |
| Test? | 1033 unit test / 77 suite (baseline 558/43), 48 e2e / 4 file (REST, socket, preferences, cron) bằng testcontainers Postgres + Redis thật, coverage module notification 97.22% / 92.97%; FE vitest 27 test cho helper pure. |
| Vì sao cursor thay offset? | Dòng mới chèn đầu liên tục làm offset trùng/sót; cursor `(createdAt, id)` ổn định, dùng đúng index. |
| Múi giờ due-date? | `Card.dueDate` là `@db.Date`; cron `Asia/Ho_Chi_Minh` cố định (D22); ghi giới hạn đa múi giờ. |
| Vì sao không dùng `@nestjs/schedule`? | Cron trong process → chạy N lần khi N instance; BullMQ repeatable job chỉ chạy 1 lần nhờ Redis. |
| Logout ở một thiết bị ngắt socket mọi thiết bị? | Đúng (room theo user, caveat 05); cách thu hẹp bằng `accessTokenHash` đã ghi ở README mục 7 "Đã cân nhắc và hoãn". |

### [x] Bước 9 – Số liệu cho báo cáo, cập nhật tài liệu (0.5 giờ)

Điền bảng (cột "Sau Phase N" theo phase bảo vệ):

| Chỉ số | Baseline | Sau Phase 1 | Sau Phase 2 | Sau Phase 3 | Lệnh |
| --- | --- | --- | --- | --- | --- |
| Suite / test unit BE | 43 / 558 | (gộp, đo sau 10) | (gộp) | **77 / 1033** | `npm test 2>&1 \| grep -E 'Suites|Tests:'` |
| File e2e / test e2e | 0 / 0 | | | **4 / 48** (exit 0, testcontainers) | `npm run test:e2e 2>&1 \| grep -E 'Suites|Tests:'` |
| Coverage global (stmts/branches) | 60.27 / 51.25 | | | **69.55 / 58.78** (functions 61.38, lines 69.23) | Bước 1 lệnh 2 |
| Coverage `src/modules/notifications` | — | | | **97.22 / 92.97** (functions 92.3, lines 97.03; 380 test) | Bước 1 lệnh 1 (mục tiêu ≥ 85/80) |
| FE type-check / lint / test | pass / 21 lỗi | | | pass / 0 lỗi (13 warning sẵn) / vitest 4 file 27 test | `pnpm type-check; pnpm lint; pnpm test` |
| Số type / endpoint REST / socket event / domain event | — | 6 / 5 / 3 / 8 | 8 / 7 / 3 / 9 | 10 / 7 / 3 / 10 | README 4.1–4.6 |
| P1 latency p50/p95 (ms) | — | | | 45 / 66 (max 66, handshake 11) | `npm run demo:latency -- 20` |
| P3 fan-out 50 (ms) | — | | | 50 dòng ghi trong 1 ms, 36 ms sau request; POST 18 ms | Bước 7 |
| P5 list 10k p95 (ms) | — | | | 14 (unread-count 6, trang 20: 16) | Bước 7 |
| Ô ma trận tay pass / tổng | — | | | 10/10 type kiểm bằng API/e2e/socket probe; biến thể vai trò: 11 kiểm bằng API (scenario-e), còn lại chưa | Bước 4 |
| Edge case pass / tổng | — | | | A: 0/7 tay (A1–A6 có e2e/unit một phần); B: B1, B5 (phần 05/07); C: C4 (restart); D: D1 (đổi ngôn ngữ, phần 07); E: E1, E2, E3, E6-; F: F1, F2, F3 ✓ | Bước 5 |
| Checklist bảo mật pass | — | | | script 28 ✓ / 0 ✗ (sau sửa padding base64url); tay: CORS, helmet, socket, Bull Board ✓; XSS render FE/email chưa kiểm tay | Bước 6 |

Tài liệu:

- `TEST_SUITES.md`: sửa dòng đầu (39/486 → số thật), thêm mục "Notifications" liệt kê spec mới theo file của README 4.8.
- `docs/testing/README.md`: thêm dòng bảng `| 11-qa-test-matrix-demo.md (docs/plan/notifications) | Ma trận test tính năng Notification, e2e socket, hiệu năng | Trung bình |`.
- README plan mục 2: `Trạng thái` phần 11 → `Done` (Phase 1) và ghi chú "cập nhật lại sau 09, 10"; `## Progress Summary

- **Tasks Completed:** 8/10 tự động hoàn tất (Bước 1, 2, 3, 6, 7, 9 và Bước 10 tùy chọn; Bước 4/5 phần API + e2e); **chưa làm tay:** Bước 8 diễn tập demo 2 trình duyệt (cần người + ghi hình), phần UI của Bước 4/5/6 (mobile, offline, DevTools, hộp thư thật).
- **Status:** Done (13/10/2026) — phần tự động; các mục tay còn lại liệt kê bên dưới để người bảo vệ đồ án chạy trước buổi demo.
- **Verification (13/10/2026, BE `node dist/main.js` + Postgres/Redis Docker cùng máy):**
  - Bước 1/2: `npm run lint` (0 lỗi mới; lỗi `unbound-method`/`no-unsafe-*` ở spec cũ là baseline), `npm run build`, `npm test` **77 suite / 1033 test**, `npm run test:e2e` **4 file / 48 test** exit 0, `check_api_docs.py` 8 file OK, `npx prisma validate`, `docker compose config`; coverage module notification **97.22 / 92.97** (≥ D46 85/80), global **69.55 / 58.78** (> baseline 60.27 / 51.25); FE `pnpm type-check` + `pnpm lint` 0 lỗi + `pnpm build` pass; `scripts/smoke-test.sh http://localhost:8017/api/v1` 11/11.
  - Bước 3: `demo:reset` 2.6 s (ts-node ~2 s, wall 4.8 s), idempotent (chạy 4 lần), sau reset `unreadCount` = 2, PIPC-1 To Do / PIPC-2 In Progress assignee admin, pm/guest `U-000011`/`U-000012`, user/board ngoài tập QA giữ nguyên (9 user, 4 board); `demo:seed-fanout` 50 user + 50 comment; `demo:seed-bulk` 10.000 dòng trong 1,3 s (7.000 unread → badge `99+`); `demo:latency -- 20` in JSON; `demo:security` chạy được.
  - Bước 4 (qua API + socket probe + e2e, không qua UI): 10/10 type đã tạo và nhận đúng người: CARD_ASSIGNED (admin → guest ✓, pm → admin), CARD_UPDATED/STATUS/COMMENTED (phần 04–07), COMMENT_MENTIONED (member → pm nhận MENTIONED, admin creator nhận CARD_COMMENTED, không trùng), BOARD_INVITED/INVITATION_ACCEPTED (phần 05/08), MEMBER_ROLE_CHANGED (GUEST→MEMBER→GUEST 2 dòng, member đổi role → 403), CARD_DUE_SOON/OVERDUE (phần 10, e2e cron). Biến thể vai trò kiểm bằng API: guest sửa card/comment/mời → 403 không event; admin tự sửa card mình → không ai nhận; mời email chưa đăng ký → không in-app (request 503 vì key Brevo giả); member mời → 403. **Chưa kiểm tay trên UI** các cột "IN_APP mong đợi" (toast/badge/câu chữ từng type bằng 2 trình duyệt) và cột EMAIL với hộp thư thật.
  - Bước 5: A5/A8/A9 (resolver lọc member/actor — unit + e2e), B1/B5/B7 (phần 05/07 kiểm tay), C4 (BE restart, phần 05), D1/D2 (phần 07), E1–E3/E7 (phần 08/10), F1–F3 (phần 10: 2 instance, cleanup, `/status`). **Chưa:** A1–A4/A6/A7 trên UI, B2–B4/B6, C1–C3/C6, D3–D7 (mobile/tràn layout), E4–E6 (không có key/hộp thư/Postgres down).
  - Bước 6: `npm run demo:security` **28 kiểm tra ✓, 0 lỗi, exit 0** khi chạy đơn độc (phải cách lần login trước ≥ 60 s vì login `@RateLimit(5)` và IP 100/phút — chạy ngay sau script khác thì login 429 → hàng loạt 401 giả); sửa script: cursor giả phải base64url **không padding** (`tr -d '='`, codec từ chối `=`). Tay: CORS origin lạ, helmet, socket không token/token giả, Bull Board 401/404 ✓; **chưa:** XSS render trên FE/email, cookie HttpOnly trong DevTools, log không có JWT (grep nhanh `grep -c eyJ logs/app-*.log` nên làm trước demo).
  - Bước 7: P1 p50 45 / p95 66 / max 66 ms (handshake 11 ms); P3 50 dòng ghi cùng 1 ms, 36 ms sau request, POST 18 ms; P4 1 insert + 50 `countUnread`; P5 list p95 14 ms, unread-count 6 ms, trang 20 p95 16 ms; P6 Index Scan `idx_notifications_recipient_created` 0,18 ms, count unread Seq Scan 1,7 ms (bảng 10k); P8 11 ms. **Chưa:** P2 (DevTools), P7 (cuộn 20 trang).
  - Bước 10: FE `vitest@3.2.7` + `@vitest/coverage-v8`, `vitest.config.ts`, script `pnpm test`: 4 file / 27 test (`use-notification` helper, `notification-link` 10 type, `mention.utils`, `getNotificationSocketUrl`). Bổ sung thiếu của phần 06 theo README 4.8: `NEXT_PUBLIC_NOTIFICATION_POLL_MS` (`config.notificationPollMs`, `useUnreadCount` `refetchInterval`) cho FE dự phòng `:3001`.
  - Commit: FE `e589685 test: vitest for notification helpers and unread-count polling fallback`; BE `test: add notification QA scripts and demo reset` (gồm file này, `TEST_SUITES.md`, `docs/testing/README.md`, `.env.example`).
- **Việc tay còn lại trước buổi bảo vệ (checklist):** (1) `npm run demo:reset`, mở Chrome admin + Firefox member, đi hết ma trận Bước 4 cột IN_APP (toast/badge/câu chữ vi–en) và A1–A4, B2–B4, C1–C3, D7 trên UI; (2) hộp thư thật: đổi email admin, mention → mail (E5), digest; (3) `.env` `JWT_ACCESS_EXPIRES_IN=30s` cho C2/C3 rồi trả về; (4) FE dự phòng `NEXT_PUBLIC_NOTIFICATION_POLL_MS=3000 pnpm dev -p 3001` + `CORS_ORIGINS` thêm `:3001`; (5) diễn tập Bước 8 hai lần ≤ 7 phút, ghi `demo-backup.mp4`; (6) điền P2/P7 vào Bước 7.
