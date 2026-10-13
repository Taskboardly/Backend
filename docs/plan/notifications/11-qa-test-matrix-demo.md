# Notification – Phần 11: QA – ma trận test toàn bộ, edge case chéo phần, kịch bản demo bảo vệ đồ án

> Phụ thuộc: 07 (cập nhật lại sau 09, 10) · Phase: 1→3 · Ước lượng: 10 giờ (README mục 2 đã cập nhật; gồm 2 giờ script hiệu năng/reset demo; Bước 10 vitest tùy chọn +1.5 giờ) · Trạng thái: [ ] Chưa bắt đầu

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

### [ ] Bước 1 – Chốt baseline và cổng "xanh" (0.5 giờ)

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

### [ ] Bước 2 – Bảng lệnh test tự động theo phần và cổng theo phase (1 giờ)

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

### [ ] Bước 3 – Script reset demo, user QA, fan-out, bulk, latency, security (2 giờ)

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

### [ ] Bước 6 – Checklist bảo mật (1 giờ)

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

### [ ] Bước 7 – Hiệu năng: hành động → badge, fan-out 50, list 10k (1 giờ)

Mục tiêu và cách đo trên máy dev (BE Docker hoặc `start:dev`, Postgres Docker, cùng máy):

| Phép đo | Cách đo | Mục tiêu | Kết quả (điền) |
| --- | --- | --- | --- |
| P1 Hành động → `notification.new` (p50/p95, 20 lần) | `npm run demo:latency -- 20` | p95 < 1000 ms (README roadmap "< 1 s"); dự kiến 50–200 ms local | p50 ___ ms · p95 ___ ms · max ___ ms |
| P2 Hành động → badge đổi trên FE | Chrome tab admin: Performance › Record; member gán card; đo từ request `PUT /cards` (tab member, cột Time) tới frame WS `notification.unread-count` (Network › WS › Messages, cột Time) | < 1 s | ___ ms |
| P3 Fan-out 50 người | `npm run demo:seed-fanout`; mở `node scripts/socket-smoke.mjs <token qa-fanout-01>` + 4 token khác (5 socket mẫu); admin comment trên `PIPC-1` (`POST /cards/{id}/comments`) và ghi giờ; đếm `SELECT count(*) FROM notifications WHERE comment_id=<id>` = 51 (50 + member nếu đã comment); thời gian = log `dispatch` cuối − giờ request (nếu 03 log `type recipients ms`), hoặc `max(created_at) - min(created_at)` + thời gian socket cuối nhận | toàn bộ 51 dòng ghi + 5 socket mẫu nhận < 2 s; request `POST` không chậm hơn khi chưa fan-out (listener async) | ghi DB ___ ms · socket cuối ___ ms · `POST` ___ ms |
| P4 Số query khi fan-out | `docker exec be_02_postgres psql ... -c "ALTER SYSTEM SET log_min_duration_statement=0; SELECT pg_reload_conf();"` → làm P3 → `docker logs be_02_postgres 2>&1 \| grep -c 'SELECT COUNT'`; tắt lại (`RESET`) | ghi nhận: 1 `createManyAndReturn` + N `countUnread` (N+1 có chủ ý, README 4.7) — con số đưa vào Q&A "scale" | ___ query |
| P5 List 10k dòng | `npm run demo:seed-bulk`; `for i in $(seq 1 30); do curl -s -o /dev/null -w '%{time_total}\n' -b /tmp/cj 'http://localhost:8017/api/v1/me/notifications?limit=50'; done \| sort -n \| awk '{a[NR]=$1} END {print "p50",a[int(NR*0.5)],"p95",a[int(NR*0.95)]}'` | p95 < 200 ms; `unread-count` < 50 ms; trang sâu (cursor lấy từ trang 20) không chậm hơn trang 1 (cursor, không offset) | list p50 ___ · p95 ___ · unread-count ___ · trang 20 ___ |
| P6 EXPLAIN 10k | `EXPLAIN (ANALYZE, BUFFERS) SELECT ... WHERE recipient_user_id=<id> AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 51;` và `COUNT(*) ... read_at IS NULL` | `Index Scan using idx_notifications_recipient_created`, không `Sort`; `idx_notifications_recipient_unread`; actual time < 5 ms | ___ |
| P7 FE 10k | dropdown cuộn 5 trang (250 item) mượt; trang `/notifications` cuộn 20 trang; reconnect socket sau đó → `invalidateQueries` refetch toàn bộ page đã load (06 risk) — đo số request | không đóng băng UI; ghi số request refetch để quyết `maxPages` | ___ request |
| P8 Handshake | `socket-smoke.mjs` in `connected` sau bao lâu từ khi chạy (thêm `console.time`) | < 300 ms | ___ ms |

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
| Scale thế nào? | Ghi DB trước, socket là tín hiệu → mất socket không mất dữ liệu; nhiều instance: `@socket.io/redis-adapter` (Phase 3, `SOCKET_REDIS_ADAPTER_ENABLED`); email/cron qua BullMQ, worker tách bằng `NOTIFICATION_WORKER_ENABLED`; DB: index `(recipient, created_at desc, id desc)` + cursor pagination (không offset), cleanup 90 ngày; số đo P5/P6 10k dòng p95 ___ ms. Điểm tối ưu tiếp: N+1 `countUnread` khi fan-out (P4), partial index unread. |
| Mất socket có mất thông báo không? | Không: DB là nguồn sự thật; reconnect → `invalidateQueries`, focus → refetch; socket chỉ giảm độ trễ. |
| Chống spam? | Rule người nhận (README 4.3): loại actor, dedupe, chỉ member active, gộp nhiều field thành 1 dòng (D02), preference IN_APP/EMAIL, email chỉ tức thì cho mention, còn lại digest tắt mặc định. |
| Bảo mật? | JWT verify ở handshake (cookie → `auth.token` → Bearer), room theo `userId` từ token; REST 404 cho id của người khác (D13), DTO whitelist, rate limit 100/phút/IP, payload render qua i18n không `innerHTML`, log không có token. Giới hạn: handshake không qua throttler (đặt ở proxy). |
| Đảm bảo không trùng email? | jobId `send:${notificationId}` idempotent, retry 3 lần exponential; `emailSentAt` đánh dấu. |
| Test? | ___ unit test / ___ suite (baseline 558/43), e2e REST + socket bằng testcontainers Postgres thật, coverage module notification ___%/___%. |
| Vì sao cursor thay offset? | Dòng mới chèn đầu liên tục làm offset trùng/sót; cursor `(createdAt, id)` ổn định, dùng đúng index. |
| Múi giờ due-date? | `Card.dueDate` là `@db.Date`; cron `Asia/Ho_Chi_Minh` cố định (D22); ghi giới hạn đa múi giờ. |
| Vì sao không dùng `@nestjs/schedule`? | Cron trong process → chạy N lần khi N instance; BullMQ repeatable job chỉ chạy 1 lần nhờ Redis. |
| Logout ở một thiết bị ngắt socket mọi thiết bị? | Đúng (room theo user, caveat 05); cách thu hẹp bằng `accessTokenHash` đã ghi ở README mục 7 "Đã cân nhắc và hoãn". |

### [ ] Bước 9 – Số liệu cho báo cáo, cập nhật tài liệu (0.5 giờ)

Điền bảng (cột "Sau Phase N" theo phase bảo vệ):

| Chỉ số | Baseline | Sau Phase 1 | Sau Phase 2 | Sau Phase 3 | Lệnh |
| --- | --- | --- | --- | --- | --- |
| Suite / test unit BE | 43 / 558 | | | | `npm test 2>&1 \| grep -E 'Suites|Tests:'` |
| File e2e / test e2e | 0 / 0 | | | | `npm run test:e2e 2>&1 \| grep -E 'Suites|Tests:'` |
| Coverage global (stmts/branches) | 60.27 / 51.25 | | | | Bước 1 lệnh 2 |
| Coverage `src/modules/notifications` | — | | | | Bước 1 lệnh 1 (mục tiêu ≥ 85/80) |
| FE type-check / lint | pass / 21 lỗi | | | | `pnpm type-check; pnpm lint` |
| Số type / endpoint REST / socket event / domain event | — | 6 / 5 / 3 / 8 | 8 / 7 / 3 / 9 | 10 / 7 / 3 / 10 | README 4.1–4.6 |
| P1 latency p50/p95 (ms) | — | | | | `npm run demo:latency -- 20` |
| P3 fan-out 50 (ms) | — | | | | Bước 7 |
| P5 list 10k p95 (ms) | — | | | | Bước 7 |
| Ô ma trận tay pass / tổng | — | ___ / 6 type × 2 kênh × biến thể | | | Bước 4 |
| Edge case pass / tổng | — | ___ / (A–D) | ___ / (+E) | ___ / (+F) | Bước 5 |
| Checklist bảo mật pass | — | ___ / ___ | | | Bước 6 |

Tài liệu:

- `TEST_SUITES.md`: sửa dòng đầu (39/486 → số thật), thêm mục "Notifications" liệt kê spec mới theo file của README 4.8.
- `docs/testing/README.md`: thêm dòng bảng `| 11-qa-test-matrix-demo.md (docs/plan/notifications) | Ma trận test tính năng Notification, e2e socket, hiệu năng | Trung bình |`.
- README plan mục 2: `Trạng thái` phần 11 → `Done` (Phase 1) và ghi chú "cập nhật lại sau 09, 10"; `## Progress Summary` cuối file này.
- Commit `BE/`: `test: add notification QA scripts and demo reset` (gồm `src/database/seed/qa/*`, `scripts/notification-*.{mjs,sh}`, `package.json`, `TEST_SUITES.md`, `docs/testing/README.md`, file plan này); không gộp 4 file dirty sẵn có; `.env` không commit (gitignore).

### [ ] Bước 10 – (Tùy chọn, 1.5 giờ) vitest cho helper pure FE

FE không có test runner (package.json không có jest/vitest). Chỉ làm nếu còn thời gian; phần 06 đã viết helper pure và export để test được.

```bash
cd FE && pnpm add -D vitest@^3 @vitest/coverage-v8@^3
```

`vitest.config.ts` (root FE, alias `@` = root, environment `node`, include `**/*.test.ts`), script `"test": "vitest run"`. Spec đầu tiên `hooks/use-notification.test.ts` theo danh sách hành vi ở phần 06 mục "Test › Unit": `prependNotification`, `listAccepts`, `patchNotificationInPages`, `removeNotificationFromPages`, `adjustUnreadCount`, `setUnreadCountFromServer`, `notificationQueryKeys.list({})` deep-equal `list({ boardId: undefined })`, `getNotificationSocketUrl()` với `API_ROOT` dev/prod. Thêm `components/shared/notifications/notification-link.test.ts` (`getNotificationHref` cho 10 type, `BOARD_INVITED` fallback `/dashboard`), Phase 2: `components/shared/mention/mention.utils.test.ts` (`MENTION_REGEX` không bắt email, dedupe). `pnpm test` pass; thêm vào Bước 2 dòng 06/07/09. `vitest.config.ts` nằm trong ignore của ESLint (`*.config.ts`) nên không ảnh hưởng lint.

## Case cần cover

Nhãn: [P1]/[P2]/[P3] phase áp dụng; [auto] có test tự động ở phần khác; [tay] kiểm tay theo bước ở trên.

**Test theo phase và cổng kiểm tra**

- [ ] [P1] Xong 01–07 → mọi dòng 01–07 + "Toàn bộ BE" + Docs ở Bước 2 xanh; ma trận Bước 4 tick 6 type Phase 1 cột IN_APP; Bước 5 A–D; Bước 6; Bước 7 P1/P2/P5/P6; Bước 8 diễn tập 2 lần → được tuyên bố "Phase 1 hoàn thành".
- [ ] [P2] Xong 08–09 → bổ sung dòng 08–09; ma trận thêm `COMMENT_MENTIONED`, `MEMBER_ROLE_CHANGED`, toàn bộ cột EMAIL; Bước 5 nhóm E; XSS email; Bull retry 3 lần rồi `failed`.
- [ ] [P3] Xong 10 → dòng 10; ma trận `CARD_DUE_SOON`, `CARD_OVERDUE`; Bước 5 nhóm F; P3/P4 với Redis adapter; 2 instance nếu có.
- [ ] [P1] `npm run test:cov` fail `coverageThreshold` từ baseline → không dùng exit code làm cổng; dùng 2 lệnh coverage Bước 1, ghi số và đối chiếu cổng D46 (module notification ≥ 85/80, global ≥ baseline). Nâng `coverageThreshold.global` lên 80/75 là việc ngoài bộ plan (README mục 7).
- [ ] [P1] FE `pnpm lint` có 21 lỗi sẵn → theo D50 commit `style: apply prettier to existing lint errors` trước phần 06; sau đó cổng là lint pass sạch. Ghi kết quả ở Bước 9.
- [ ] [P1][auto] `npm test` chạy trên máy chưa `prisma generate` sau khi đổi schema → lỗi type Prisma Client → chạy `npx prisma generate` rồi `npx jest --clearCache` (ghi trong TEST_SUITES.md).
- [ ] [P1][auto] `npm run test:e2e` không có Docker → `global-setup.ts` fail khi start container → thông báo rõ "cần Docker"; không coi là bug.
- [ ] [P2][auto] e2e phần 08 cần Redis testcontainers (D26) → nếu `redis:7-alpine` chưa pull, lần đầu chậm > 60 s → tăng `testTimeout` hoặc pull trước (`docker pull redis:7-alpine`).

**Regression**

- [ ] [P1][auto] 43 spec cũ pass sau 02 (5 spec đổi constructor: `cards.service.spec.ts` có `recordCardUpdate.mockResolvedValue([])`), sau 05 (`auth.service.spec.ts`, `me.service.spec.ts`, `refresh-token.repository.spec.ts`); tổng test ≥ 558.
- [ ] [P1][tay] `PUT /cards/:id` vẫn tạo comment `type: 'SYSTEM'` với delta (history không bị đổi khi `recordCardUpdate` trả `string[]`); FE `SystemCommentDiff` render như cũ.
- [ ] [P1][tay] `POST /boards/:id/invitations` vẫn gửi email lời mời và trả 503 khi Brevo lỗi; `GET /me/invitations` vẫn trả `token`; banner `/dashboard` vẫn hoạt động.
- [ ] [P1][tay] `PUT /boards/supports/moving_card` vẫn cập nhật `position` đúng sau reload (Kanban).
- [ ] [P1][tay] `DELETE /auth/logout` vẫn clear 2 cookie và 200; `PUT /me/password` vẫn 204; `GET /auth/refresh_token` vẫn rotate session.
- [ ] [P1][tay] Đăng comment kèm file, sửa/xóa comment, sửa issue với attachment, tạo issue ở `/add-issue` — không lỗi mới (multer + emit không xung đột).
- [ ] [P1][tay] Đăng ký → verify → login (`bindPendingByEmail` không emit, D31) — luồng auth không đổi.
- [ ] [P1][tay] `scripts/smoke-test.sh http://localhost:8017/api/v1` pass (default `/v1` sai prefix, phải truyền URL).
- [ ] [P1][auto] `npm run build` pass và `node dist/main.js` khởi động được (kể cả `require(esm)` của `@nestjs/event-emitter@12` trên Node 22 image — 02 risk).
- [ ] [P1][tay] `GET /api/v1/health` vẫn `{ item: { status, services } }`; `GET /api/v1/status` (P3 thêm metric) vẫn bị bọc `{ item }` — `docs/api/status.md` cập nhật.

**Demo fallback, reset, hai trình duyệt**

- [ ] [P1][tay] Socket lỗi lúc bảo vệ → Alt+Tab ≥ 15 s rồi focus → `useUnreadCount` refetch (`refetchOnWindowFocus`) cập nhật badge; nói "REST là nguồn sự thật".
- [ ] [P1][tay] FE dự phòng `:3001` với `NEXT_PUBLIC_NOTIFICATION_POLL_MS=3000` → badge cập nhật ≤ 3 s không cần socket; CORS BE đã có `http://localhost:3001`; sau bảo vệ trả `.env` về.
- [ ] [P1][tay] FE chết → Swagger + `scripts/socket-smoke.mjs` in `new <TYPE>`/`unread N` ở terminal thay UI.
- [ ] [P1][tay] `npm run demo:reset` < 5 s, chạy 3 lần liên tiếp không lỗi; sau reset: `unreadCount` admin = 2, `PIPC-1` To Do assignee admin, `PIPC-2` In Progress, board `DEMO*` không còn, pm/guest role đúng, không còn comment `qa-fanout`, không còn `payload.qa='bulk'`.
- [ ] [P1][tay] `demo:reset` không đụng user/board khác trên DB dev (đếm `users`, `boards` không thuộc tập QA trước/sau bằng nhau).
- [ ] [P1][tay] Chrome (admin) + Firefox (member): cả 2 nhận đúng thông báo của mình, không lẫn phiên; mỗi trình duyệt 2 tab đồng bộ badge; đóng 1 tab không ảnh hưởng tab kia.
- [ ] [P1][tay] Chrome ẩn danh thay Firefox → cookie same-site `localhost` vẫn đi kèm handshake (cùng site, khác port).
- [ ] [P1][tay] Diễn tập theo mốc thời gian Bước 8 xong trong ≤ 7 phút, 2 lần liên tiếp, có ghi hình lần 2.
- [ ] [P1][tay] Bảng Q&A đã đọc lại với số liệu Bước 9 điền vào chỗ `___`.

**Email**

- [ ] [P2][tay] Key thật: mention → mail tới hộp thư tester < 1 phút; Brevo Transactional Logs có bản ghi; `emailSentAt` khác null; HTML đã escape payload.
- [ ] [P2][tay] Không có key: boot log `BREVO_API_KEY is not configured`; `NOTIFICATION_EMAIL_ENABLED=false` → notifier log "skip", không job; `=true` → job fail 503 ×3 → `failed`, in-app không ảnh hưởng.
- [ ] [P2][tay] Key sai: giống không key nhưng lỗi ở `sendTransacEmail` (log `Failed to send email to <email>: ...`), request mời board 503, `BOARD_INVITED` vẫn có.
- [ ] [P2][tay] Tắt EMAIL cho `COMMENT_MENTIONED` ở settings → mention không tạo job; bật lại → có.
- [ ] [P2][tay] Bật EMAIL cho `CARD_UPDATED` → không gửi ngay; chạy `digest` → 1 mail gộp các dòng `emailSentAt IS NULL` từ lần digest trước; chạy digest lần 2 ngay → không mail (không còn dòng chưa gửi).
- [ ] [P2][tay] Preference `(BOARD_INVITED, EMAIL)` không có trong GET (19 item), PUT → 400 `NOTIFICATION_PREFERENCE_INVALID`; UI hiển thị `settings.notifications.notAvailable`.
- [ ] [P2][tay] Email chứa link đúng `FRONTEND_URL` (`http://localhost:3000/project/{b}/issues/{c}`), mở được khi đã login.
- [ ] [P2][tay] Job `send` cho notification đã bị soft delete/hard delete trước khi worker chạy → job kết thúc không lỗi (skip), không mail.

**Thực thể bị xóa / rời / deactivate (chi tiết ở Bước 5 A)**

- [ ] [P1] Card xóa mềm qua xóa cột → item còn, click → 404 toast, markRead OK, badge đúng.
- [ ] [P1] Board xóa mềm (SQL) → click → 404 toast; list không lọc.
- [ ] [P1] Comment xóa mềm → item còn, mở card OK.
- [ ] [P1] Lời mời revoke → `/invitations/{token}` báo không hợp lệ; resend không dòng mới; decline không tạo `INVITATION_ACCEPTED`.
- [ ] [P1] Member bị gỡ → không nhận sự kiện mới; item cũ đọc được; click → 403 toast.
- [ ] [P1] User `isActive=false` → REST 401, handshake `USER_INACTIVE`, không nhận mới; item cũ giữ trong DB.
- [ ] [P1] Actor xóa cứng (container tạm) → `actor: null` → `notifications.unknownActor`.
- [ ] [P1] Assignee cũ bị gỡ khi đổi assignee → không nhận gì (D24) — xác nhận không có dòng cho A khi `A → B`.
- [ ] [P1] Board chỉ có 1 member (người tạo) → mọi hành động không tạo dòng nào (actor bị loại).

**Đa tab, đồng thời, mạng, token (Bước 5 B, C)**

- [ ] [P1] 2 tab nhận cùng lúc; markRead tab 1 → badge tab 2 giảm; markAll khi có dòng mới → badge = `unreadCount` server.
- [ ] [P1] 2 PATCH đồng thời cùng id → 2×200, `readAt` giống nhau.
- [ ] [P1] Logout tab 1 → tab 2 `LOGGED_OUT` về `/login`; login user khác không thấy cache cũ.
- [ ] [P1] Offline 60 s → online: reconnect + refetch → không thiếu, không trùng.
- [ ] [P1] `JWT_ACCESS_EXPIRES_IN=30s`: REST 410 → refresh → retry vô hình; socket `TOKEN_EXPIRED` → **1** `refresh_token` → reconnect; refresh fail → `/login`, không storm. Trả `14d`.
- [ ] [P1] BE restart → client reconnect backoff → refetch; không mất dữ liệu.
- [ ] [P1] Socket thứ 11 cùng user → `TOO_MANY_CONNECTIONS`, 10 tab cũ sống.
- [ ] [P1] StrictMode: 1 WS/tab, badge +1 đúng.

**i18n**

- [ ] [P1] vi ↔ en đổi câu chữ, tab, nút, thời gian tương đối, role, `changedFields` (`addIssue.label.*`) không gọi API.
- [ ] [P1] Mọi key README 4.8 có ở cả `vi.ts` và `en.ts` (`grep -c "notifications\." i18n/locales/vi.ts` = `en.ts`); không text hardcode trong `components/shared/notifications/*` (`grep -rn "'[A-Za-zÀ-ỹ ]\{4,\}'" --include=*.tsx components/shared/notifications | grep -v "t('"` rỗng).
- [ ] [P1] Số nhiều/`{{count}}` ở `notifications.toast.newMany` đúng cả 2 ngôn ngữ; `99+` khi badge > 99 (seed-bulk tạo 7.000 unread → badge `99+`).
- [ ] [P1] `dueDate` (P3) hiển thị theo `format.date` `YYYY/MM/DD` của FE, không phải ISO thô.
- [ ] [P1] Reload về `en` (hiện trạng FE, không phải bug phần này).

**Hạ tầng down (Bước 5 E)**

- [ ] [P1] Redis down → chỉ `/health` đỏ; notification bình thường.
- [ ] [P2] Redis down → in-app OK, enqueue fail log warn, request 2xx; Redis lên → job mới chạy; ghi giới hạn mất job trong lúc down.
- [ ] [P2] Brevo down/sai key → job retry 3 (5 s/10 s/20 s) → `failed`; in-app OK; lời mời 503 nhưng `BOARD_INVITED` có.
- [ ] [P1] Postgres down → 500 + `requestId`, log error, không lộ stack; lên lại → OK.
- [ ] [P2] Worker tắt → job `waiting`; bật → chạy.
- [ ] [P3] Redis adapter tắt với 2 instance → mất realtime chéo instance (đúng kỳ vọng ghi docs); bật → nhận.

**Bảo mật (Bước 6)**

- [ ] [P1] IDOR PATCH/DELETE id người khác → 404; id không tồn tại → 404; `abc` → 400.
- [ ] [P1] `?userId=`, `?recipientUserId=`, body `{ userId }` → 400 `forbidNonWhitelisted`.
- [ ] [P1] Cursor hỏng → 400 `NOTIFICATION_INVALID_CURSOR`; cursor giả hợp lệ → chỉ dữ liệu của mình.
- [ ] [P1] Không cookie → 401; `refreshToken` làm access → 401; Bearer hợp lệ → 200.
- [ ] [P1] Body không có `recipientUserId`, `emailSentAt`, hash, token (trừ `invitationToken` cho chính invitee).
- [ ] [P1] XSS title/comment/displayName/boardTitle → hiển thị text thuần ở toast, dropdown, `/notifications`; không alert; email escape (P2).
- [ ] [P1] 110 request/phút cùng IP → xuất hiện 429 `ThrottlerException: Too Many Requests` với `requestId`; FE polling focus không chạm 100.
- [ ] [P1] Socket không token/token giả/refresh token/root namespace → từ chối; `emit('hack')` bị bỏ qua; log không có JWT.
- [ ] [P1] CORS origin lạ không có allow-origin ở REST và polling `/socket.io/`.
- [ ] [P2] Mention chỉ resolve member active; autocomplete chỉ member của board.
- [ ] [P2] Preferences: 20 item / cặp trùng / cặp không hỗ trợ → 400; không sửa được của người khác.

**Hiệu năng (Bước 7)**

- [ ] [P1] P1 p95 < 1000 ms (20 lần); P2 tay < 1 s; P8 handshake < 300 ms.
- [ ] [P1] P5 list 10k p95 < 200 ms, `unread-count` < 50 ms, trang 20 không chậm hơn trang 1; P6 Index Scan không Sort.
- [ ] [P1] P7 dropdown 5 trang, `/notifications` 20 trang không đóng băng; ghi số request refetch khi reconnect.
- [ ] [P2] P3 fan-out 51 dòng ghi + socket mẫu < 2 s; `POST` comment không chậm hơn khi chưa có fan-out (listener async).
- [ ] [P2] P4 ghi số query (1 insert + N count) để đưa vào Q&A; đề xuất tối ưu ghi phần 10.
- [ ] [P3] Cleanup 10k dòng đã đọc cũ chạy < 5 s; unread giữ.
- [ ] [P1] Sau đo: `demo:reset` dọn sạch; `log_min_duration_statement` reset.

## Test

### [ ] Unit

Phần này không thêm spec BE (script trong `src/database/seed/qa/**` đã bị loại khỏi coverage; `.mjs`/`.sh` không qua jest). Yêu cầu chạy và ghi số:

- `npm test` → ghi suite/test vào Bước 9; phải ≥ 43/558 và gồm toàn bộ spec README 4.8 của các phần đã Done: `notification-events.spec.ts`, `comments.utils.spec.ts` (02); `notifications.service.spec.ts`, `notifications.listener.spec.ts`, `recipients.resolver.spec.ts`, `repositories/notifications.repository.spec.ts` (03); `cursor.codec.spec.ts`, `dto/notification.dto.spec.ts` (04); `notifications.gateway.spec.ts`, `socket/ws-auth.service.spec.ts`, `notifications.module.spec.ts` (05); jobs/templates/preferences spec (08); cron spec (10).
- 2 lệnh coverage Bước 1 → ghi số.
- `npx tsc --noEmit -p tsconfig.json && npx eslint src/database/seed/qa` pass.
- FE (tùy chọn Bước 10): `pnpm test` pass.

### [ ] E2E / kiểm tra tay

- `npm run test:e2e` toàn bộ (Docker): `notifications.e2e-spec.ts` (04), `notifications-socket.e2e-spec.ts` (05), `notification-preferences.e2e-spec.ts` (08) xanh; ghi số test e2e.
- `npm run demo:security` exit 0; `npm run demo:latency -- 20` in JSON; `npm run demo:reset` < 5 s.
- Ma trận Bước 4 (mỗi dòng, mỗi biến thể vai trò), edge case Bước 5, checklist tay Bước 6, phép đo Bước 7, diễn tập Bước 8 — tick trực tiếp trong file này.
- `scripts/smoke-test.sh http://localhost:8017/api/v1` pass (regression).

## Tiêu chí hoàn thành

- [ ] Bước 2 bảng lệnh chạy xanh cho mọi phần đã `Done`; regression list tick; không có bug mở chưa được ghi vào phần tương ứng.
- [ ] 5 npm script `demo:*` chạy được; `npm run demo:reset` idempotent < 5 s; `npx tsc --noEmit` và eslint pass cho `src/database/seed/qa`.
- [ ] Ma trận Bước 4: mọi ô của phase hiện tại tick (Phase 1: 6 type × IN_APP × biến thể vai trò; Phase 2 thêm EMAIL và 2 type; Phase 3 thêm 2 type).
- [ ] Bước 5 A–D (P1), E (P2), F (P3) tick; Bước 6 script exit 0 + 9 mục tay; Bước 7 bảng số điền đủ và đạt mục tiêu (hoặc bug đã ghi).
- [ ] Bước 8: diễn tập 2 lần ≤ 7 phút, có `demo-backup.mp4`, FE `:3001` dự phòng chạy được, bảng Q&A điền số.
- [ ] Bước 9: bảng số liệu điền cột phase hiện tại; `TEST_SUITES.md`, `docs/testing/README.md` cập nhật; README plan mục 2 phần 11 → `Done` (Phase 1) kèm ghi chú cập nhật sau 09/10.
- [ ] Contract change bên dưới đã được xử lý (duyệt → ghi README mục 5/4.8/6; từ chối → sửa plan này theo README).
- [ ] Commit trong `BE/` (`test: add notification QA scripts and demo reset`) không gộp 4 file dirty; `.env` đã trả về giá trị gốc (`JWT_ACCESS_EXPIRES_IN=14d`, `CORS_ORIGINS`, `BREVO_API_KEY`).

## Rủi ro và ghi chú riêng phần này

1. **Coverage threshold không đạt từ trước** (60.27/51.25 so với 80/75): `npm run test:cov` exit 1 trên baseline vì controller (11 file), `config/*`, `health`, `redis`, `upload`, `logger` gần 0%. Cổng đã chốt ở **D46**: đo module notification riêng (≥ 85/80) và global "không giảm"; không đọc exit code. Nếu hội đồng hỏi coverage, đưa số module notification và giải thích baseline.
2. **FE lint baseline đỏ** (21 lỗi prettier ở 19 file không liên quan): nếu không dọn trước, cổng "lint pass" của 06/07/09 không bao giờ xanh. Khuyến nghị commit style riêng (auto-fix) trước phần 06.
3. **`TEST_SUITES.md` stale** (39/486 so với 43/558) — cập nhật ở Bước 9, không phải lỗi notification.
4. **BE chạy trong Docker** (`be_02_api`) với image build từ code đã commit: sửa code mà không `--build` sẽ test nhầm bản cũ. Trước mỗi phiên QA xác nhận `docker compose ps` và giờ build, hoặc dùng `start:dev`.
5. **`scripts/smoke-test.sh` default `/v1`** lệch `.env` (`api/v1`) — luôn truyền URL; không sửa script trong phần này.
6. **Rate limit test khóa IP 60 s** → chạy cuối script, đóng FE khi chạy; nếu FE mở, 429 tới sớm hơn và có thể làm FE toast lỗi.
7. **`demo:latency` đo qua Node client, không qua trình duyệt** → bỏ qua thời gian render React; P2 đo tay bằng DevTools bù. Kết quả phụ thuộc máy; ghi cấu hình máy vào báo cáo.
8. **Fan-out 50 dùng `CARD_COMMENTED`** nên phụ thuộc rule "những ai đã comment USER" (README 4.3); nếu 03 giới hạn số commenter (ví dụ chỉ 20 người gần nhất) thì số dòng < 51 — đọc lại 03 trước khi kết luận.
9. **Brevo**: `.env` có key thật → test email sẽ gửi mail thật; đổi email `admin` sang hộp thư tester trước, hoặc dùng `NOTIFICATION_EMAIL_ENABLED=false`. Header sandbox `X-Sib-Sandbox: drop` chưa xác minh trong SDK v5 → không đưa vào kịch bản.
10. **Demo FE `:3001` polling** dùng `NEXT_PUBLIC_NOTIFICATION_POLL_MS` (README 4.8) và sửa `CORS_ORIGINS` tạm. Fallback cuối nếu vẫn hỏng: "focus lại tab sau ≥ 15 s" (staleTime của `useUnreadCount` ở 06) và Swagger + `socket-smoke.mjs`.
11. **Đổi `JWT_ACCESS_EXPIRES_IN=30s` yêu cầu restart BE và login lại**; quên trả về `14d` làm demo ngắt socket mỗi 30 s — đưa vào checklist T−30.
12. **`reset-demo.ts` xóa board `DEMO*` bằng `deleteMany` theo thứ tự con → cha** (không dựa FK cascade). Nếu 08/10 thêm bảng tham chiếu `boards`/`users` (ví dụ trạng thái digest), phải thêm vào script — ghi ở đầu file script.
13. **Idempotency cron** (`CARD_DUE_SOON` chạy 2 lần/ngày không trùng) đã chốt ở README **D51**: kiểm theo DB (`type + cardId` đã có dòng với `created_at ≥ đầu ngày` theo `NOTIFICATION_CRON_TIMEZONE`), ngày kế tiếp tạo dòng mới với `daysOverdue` mới. Ma trận #9/#10 khớp với quy tắc này.
14. **Phần 03, 07, 08, 09, 10 chưa có file plan** khi viết phần này; tên file/spec lấy theo README 4.8. Khi các phần đó viết xong, rà lại Bước 2 (lệnh) và Bước 4 (UI entry point) — đặc biệt tên component 07 (`NotificationBell`, `NotificationList`, `NotificationItem`) và tab 09 (`NotificationsTab.tsx`).
15. **README câu hỏi mở #2 (2 instance)**: F1 chỉ chạy nếu có; nếu không, Q&A "scale" trả lời bằng thiết kế + adapter đã code, không có số đo.

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** (1) nhận phương án (a) → README mục 5 + D46: cổng là `src/modules/notifications/**` ≥ 85/80 và global không thấp hơn baseline; câu chữ "giữ threshold" đã sửa ở mục 5 của README và ở các phần 02, 03, 04, 05, 08, 10 (mỗi file nay dẫn chiếu cổng D46); (2) nhận → README mục 5 + D50, và "Điều kiện bắt đầu" của phần 06 đã ghi commit prettier; (3) nhận → README 4.8 khối env FE (`NEXT_PUBLIC_NOTIFICATION_POLL_MS`, `CORS_ORIGINS` demo); (4) nhận → README 4.8 (5 file seed QA, 2 script, `package.json` script `demo:*`) và 4.9; (5) nhận → README mục 2, ước lượng phần 11 = 10 giờ, tổng ~115 giờ; (6) nhận → README 4.7 + D45 (`dispatch()` log debug); (7) **hết hiệu lực** → phần 10 đã viết xong; quy tắc idempotency và hành vi `daysOverdue` chốt ở **D51**, ma trận #9/#10 của file này khớp với D51, không phải sửa; (8) nhận → README 4.8 (`TEST_SUITES.md`, `docs/testing/README.md`).

Các đề xuất dưới đây giữ lại để tra cứu lý do; kết quả xử lý ở dòng trên.

1. **README mục 5 "giữ coverage threshold (global 80/75/80/80, `src/common/` 90/85)"**: baseline thật 60.27/51.25/51/60.19 nên `npm run test:cov` fail từ trước phần 01. Đề xuất một trong: (a) cổng = coverage `src/modules/notifications/**` ≥ 85/80 **và** global không thấp hơn baseline (mặc định plan này dùng); (b) hạ `coverageThreshold.global` trong `package.json` về 60/50/50/60 và `src/common/` về 60/40, nâng dần theo TEST_SUITES.md; (c) thêm exclude `!src/**/*.controller.ts`, `!src/config/**`, `!src/common/upload/**`, `!src/shared/**` vào `collectCoverageFrom` rồi đo lại. Các phần 01–05 đang ghi "giữ threshold" cần sửa câu chữ theo quyết định.
2. **README mục 5 "FE `pnpm lint` pass"**: baseline 21 lỗi prettier + 12 warning. Đề xuất commit `style: apply prettier to existing lint errors` trong `FE/` **trước** phần 06 (ghi vào "Điều kiện bắt đầu" của 06), hoặc đổi cổng thành "không thêm lỗi mới".
3. **README 4.8 FE (06/07)**: thêm env tùy chọn `NEXT_PUBLIC_NOTIFICATION_POLL_MS` (mặc định `0` = tắt) → `useUnreadCount` nhận `refetchInterval` khi > 0. Dùng cho FE dự phòng khi demo và cho môi trường không mở được WebSocket (plan gốc mục 9 cũng ghi "polling tạm khi focus"). Kèm `CORS_ORIGINS` demo có `http://localhost:3001`.
4. **README 4.8 BE**: thêm `src/database/seed/qa/{qa-prisma,qa-users,reset-demo,seed-fanout,seed-bulk-notifications}.ts`, `scripts/notification-latency.mjs`, `scripts/notification-security.sh`, npm script `demo:*`; README 4.9 BE `npm i -D socket.io-client@^4.8.4` (05 đã đề xuất #4, phần này dùng lại).
5. **README mục 2**: ước lượng phần 11 8 → 10 giờ (+1.5 tùy chọn vitest); ghi "Phụ thuộc 07; chạy lại ma trận sau 09, 10".
6. **README 4.7 / phần 03**: `NotificationsService.dispatch()` log 1 dòng `debug` `dispatch type=<T> recipients=<n> ms=<t>` sau khi publish xong — phục vụ P3/P4 và vận hành; nếu 03 đã có thì bỏ.
7. **Phần 10**: định nghĩa idempotency cho `CARD_DUE_SOON`/`CARD_OVERDUE` khi job chạy lại trong ngày, và hành vi `daysOverdue` ngày kế tiếp (dòng mới hay cập nhật). Ma trận #9/#10 đang giả định "không trùng trong ngày, dòng mới ngày sau".
8. **Tài liệu**: `TEST_SUITES.md` và `docs/testing/README.md` thêm mục notification (không phải contract, ghi để README 4.8 liệt kê file "Sửa").

## Progress Summary

- **Tasks Completed:** 0/10 (Bước 10 tùy chọn)
- **Status:** Not Started
- **Verification:** —
