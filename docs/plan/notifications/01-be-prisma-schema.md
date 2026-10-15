# Notification – Phần 01: BE – Prisma schema, migration, seed

> Phụ thuộc: không · Phase: 1 · Ước lượng: 5 giờ (README mục 2 đã cập nhật; 1 giờ trong đó là Bước 3 sửa lịch sử migration có sẵn, xem "Rủi ro") · Trạng thái: [x] Done (13/10/2026)

## Mục tiêu

Sau phần này DB dev và DB rỗng (e2e) đều có 2 bảng `notifications`, `notification_preferences` và 2 enum `NotificationType`, `NotificationChannel` đúng contract README mục 4.1; Prisma Client đã generate được các type này để phần 02/03 import từ `@prisma/client`. `npm run db:seed` chạy lại bao nhiêu lần cũng cho đúng 2 user (`admin@example.com`, `member@example.com`), 3 notification mẫu cho admin và 1 preference tắt email; `docs/dbdiagram.dbml` khớp schema.

## Điều kiện bắt đầu

Không phụ thuộc phần nào. Chạy trong `/home/hiunt/Documents/Hiu/Backlog/BE`:

```bash
# Postgres dev đang chạy: container `be_02_postgres` (docker compose up -d) hoặc `be_02_postgres_dev` (npm run dev:infra)
docker ps --format '{{.Names}} {{.Status}}' | grep postgres

# Lịch sử migration trên DB dev đã áp dụng hết (kỳ vọng: "23 migrations found" + "Database schema is up to date!")
npx prisma migrate status

# Baseline xanh trước khi sửa
npx prisma validate
npm run build
npm test
```

Kiểm tra `git status` trong `BE/`: 4 file đang sửa chưa commit (`Dockerfile`, `README.md`, `docker-compose.dev.yml`, `docker-compose.yml`) và thư mục `docs/plan/notifications/` chưa track. Không gộp 4 file đó vào commit của phần này (README mục 5).

Lưu ý quan trọng đã xác minh bằng cách chạy thử: `npx prisma migrate dev` **không dùng được** trên DB dev hiện tại (đòi reset) và `npx prisma migrate deploy` **thất bại trên DB rỗng** vì lịch sử migration có sẵn bị lỗi. Cả hai đều là lỗi có trước phần này; cách xử lý ở Bước 2 và Bước 3.

## Phạm vi

### Làm

- Thêm enum `NotificationType`, `NotificationChannel`; model `Notification`, `NotificationPreference`; relation ngược trong `User`, `Board`, `Card` (README 4.1, giữ nguyên từng dòng).
- Quyết định FK theo README: `recipientUserId` Cascade, `actorUserId` SetNull, `boardId`/`cardId` Cascade; `commentId`, `invitationId` chỉ là `Int?` không FK.
- Index: `idx_notifications_recipient_created (recipient_user_id, created_at DESC, id DESC)` cho cursor, `idx_notifications_recipient_unread (recipient_user_id, read_at, deleted_at)` cho unread count, `idx_notifications_board_id`, `idx_notifications_card_id`; unique `uq_notification_preferences_user_type_channel`.
- Migration `add_notifications` (SQL viết tay từ `prisma migrate diff`, timestamp tròn theo convention repo), apply bằng `prisma migrate deploy`; `prisma validate`, `prisma generate`, `npm run build`.
- Sửa lịch sử migration để `migrate deploy` chạy được trên DB rỗng (tiền đề cho e2e testcontainers của phần 04).
- Seed dev: user thứ hai `member@example.com`, 3 notification mẫu cho admin (idempotent bằng kiểm tra tồn tại), 1 preference `(admin, CARD_UPDATED, EMAIL, false)` bằng `upsert`.
- Thêm `notification_preferences`, `notifications`, `attachments` vào `TABLES` của `test/e2e/db-reset.helper.ts`.
- Cập nhật `docs/dbdiagram.dbml` (2 enum + 2 bảng + FK) và sửa luôn phần đã stale liên quan (`users.role`, `comments.type`, `attachments`).
- Hướng dẫn rollback migration khi dev.

### Không làm (thuộc phần khác — ghi số phần)

- `notification-events.ts`, cài `@nestjs/event-emitter`, điểm emit → phần 02.
- `NotificationsModule`, repository, `notificationSelect`, `createManyAndReturn`, resolver, listener, port no-op → phần 03.
- REST, DTO, cursor codec, `ErrorCode.NOTIFICATION_*`, `docs/api/notifications.md`, file e2e đầu tiên `test/e2e/notifications.e2e-spec.ts` → phần 04.
- Gateway, socket → phần 05. Preferences API và `DEFAULT_PREFERENCES` → phần 08. Partial index `WHERE read_at IS NULL`, job cleanup 90 ngày → phần 10.
- Dọn drift DB dev có sẵn (`users.role`, `boards.workflow_settings`, enum `Role`) — ngoài phạm vi, chỉ ghi nhận (xem "Rủi ro").

## File tác động

| File | Mới/Sửa | Nội dung |
| --- | --- | --- |
| `prisma/schema.prisma` | Sửa | 2 enum sau `enum CommentType`; 3 relation ngược (`User`, `Board`, `Card`); 2 model cuối file |
| `prisma/migrations/20260926000000_add_notifications/migration.sql` | Mới | SQL tạo enum, bảng, index, FK (Bước 2) |
| `prisma/migrations/20260521000000_move_users_to_postgresql/migration.sql` | Sửa | Đổi thành no-op để lịch sử replay được trên DB rỗng (Bước 3) |
| `src/database/seed/seed.ts` | Sửa | `MEMBER_USER`, helper `upsertSeedUser`, member `MEMBER` của board, 3 notification mẫu, 1 preference |
| `test/e2e/db-reset.helper.ts` | Sửa | Thêm `notification_preferences`, `notifications`, `attachments` vào `TABLES` |
| `docs/dbdiagram.dbml` | Sửa | Enum `notification_type`, `notification_channel`; Table `notifications`, `notification_preferences`; Ref; sửa stale |
| `README.md` (BE) | Sửa | Bảng "Seed tạo dữ liệu sau" thêm user Member, notification, preference (file đang dirty — stage riêng hunk) |
| `docs/plan/notifications/README.md` | Sửa | Cột `Trạng thái` phần 01 → `Done` khi xong; ghi contract change (mục 6) nếu được duyệt |

## Các bước thực hiện

### [x] Bước 1 – Thêm enum, model, relation ngược vào `prisma/schema.prisma` (30 phút)

1. Enum: chèn ngay **sau** khối `enum CommentType`, **trước** `enum StatusColor`. Code hiện tại (dòng 26–29):

```prisma
enum CommentType {
  USER
  SYSTEM
}
```

Chèn sau dòng `}` của khối trên hai enum `NotificationType`, `NotificationChannel` đúng nguyên văn README 4.1 (10 giá trị theo đúng thứ tự `CARD_ASSIGNED … CARD_OVERDUE`; thứ tự này là thứ tự trong `CREATE TYPE`, đổi sau sẽ tốn thêm migration).

2. Relation ngược `User`: code hiện tại (cuối `model User`):

```prisma
  invitationsSent      BoardInvitation[]     @relation("InvitationInvitedBy")
  comments             Comment[]

  @@map("users")
}
```

Chèn sau dòng `comments             Comment[]`:

```prisma
  notificationsReceived   Notification[]           @relation("NotificationRecipient")
  notificationsActed      Notification[]           @relation("NotificationActor")
  notificationPreferences NotificationPreference[]
```

3. Relation ngược `Board`: code hiện tại:

```prisma
  versions    Version[]
  invitations BoardInvitation[]

  @@index([deletedAt], map: "idx_boards_deleted_at")
```

Chèn sau `invitations BoardInvitation[]` dòng `notifications Notification[]`.

4. Relation ngược `Card`: code hiện tại:

```prisma
  comments     Comment[]
  attachments  Attachment[]

  @@unique([boardId, cardNumber], map: "uq_cards_board_card_number")
```

Chèn sau `attachments  Attachment[]` dòng `notifications Notification[]`.

5. Model: thêm `model Notification` và `model NotificationPreference` **cuối file**, sau `model Attachment { … }`, copy nguyên văn README 4.1 (kể cả `updatedAt` của `Notification` và `createdAt` của `NotificationPreference` — quyết định D05; `payload Json @default("{}")`; 4 `@@index` + `@@map`; `@@unique([userId, type, channel], map: "uq_notification_preferences_user_type_channel")`).

6. Format và kiểm chứng:

```bash
npx prisma format      # tự căn lề cột; sau format khối relation của User sẽ giãn cột cho khớp tên dài nhất, chấp nhận diff này
npx prisma validate    # kỳ vọng: "The schema at prisma/schema.prisma is valid"
git diff --stat prisma/schema.prisma
```

Đã xác minh: bản schema này `validate` pass trên Prisma 6.19.3; `sort: Desc` trong `@@index` được hỗ trợ (sinh `"created_at" DESC, "id" DESC`).

### [x] Bước 2 – Tạo migration `20260926000000_add_notifications` và apply lên DB dev (30 phút)

Vì sao không dùng `npx prisma migrate dev --name add_notifications` như README ghi: đã chạy thử, trên DB dev hiện tại lệnh này báo `The migration 20260521000000_move_users_to_postgresql was modified after it was applied. We need to reset …` (checksum trong `_prisma_migrations` là `a182158e…`, file hiện tại là `bc29fbc0…`), thêm nữa DB dev có migration `20260628000000_add_board_workflow_settings` đã apply nhưng **không có** trong thư mục `prisma/migrations`, và có drift (`users.role`, `boards.workflow_settings`). `migrate dev` sẽ đòi reset DB dev (đang có 6 user, 4 board, 25 card, 12 comment). Repo hiện chạy `npm run dev` = `prisma migrate deploy`, và đã có tiền lệ viết SQL tay với timestamp tròn (`20260729000000_add_user_code_unique`). Vậy làm như sau:

1. Sinh SQL từ diff **schema → schema** (không cần shadow DB, không đụng DB):

```bash
git stash push prisma/schema.prisma -m "notif-schema"          # lấy bản schema cũ ra tạm
cp prisma/schema.prisma /tmp/schema.old.prisma
git stash pop
mkdir -p prisma/migrations/20260926000000_add_notifications
npx prisma migrate diff \
  --from-schema-datamodel /tmp/schema.old.prisma \
  --to-schema-datamodel prisma/schema.prisma \
  --script > prisma/migrations/20260926000000_add_notifications/migration.sql
```

(Nếu không muốn stash: `git show HEAD:prisma/schema.prisma > /tmp/schema.old.prisma`.)

2. Mở file SQL, xóa dòng `Loaded Prisma config from prisma.config.ts.` nếu lọt vào (dòng này in ra stdout khi có `prisma.config.ts`), thêm 2 dòng comment đầu file theo tiền lệ repo, ví dụ:

```sql
-- Bảng notifications / notification_preferences cho tính năng Notification (docs/plan/notifications/README.md mục 4.1).
-- comment_id, invitation_id cố ý KHÔNG có FK: thông báo là bản ghi lịch sử, payload đã snapshot (quyết định D04).
```

3. Đối chiếu SQL với bản kỳ vọng dưới đây (đã sinh thử bằng chính lệnh trên với Prisma 6.19.3; phải khớp từng tên):

```sql
-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('CARD_ASSIGNED', 'CARD_UPDATED', 'CARD_STATUS_CHANGED', 'CARD_COMMENTED', 'COMMENT_MENTIONED', 'BOARD_INVITED', 'INVITATION_ACCEPTED', 'MEMBER_ROLE_CHANGED', 'CARD_DUE_SOON', 'CARD_OVERDUE');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL');

-- CreateTable
CREATE TABLE "notifications" (
    "id" SERIAL NOT NULL,
    "recipient_user_id" INTEGER NOT NULL,
    "actor_user_id" INTEGER,
    "type" "NotificationType" NOT NULL,
    "board_id" INTEGER,
    "card_id" INTEGER,
    "comment_id" INTEGER,
    "invitation_id" INTEGER,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "read_at" TIMESTAMP(3),
    "email_sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "type" "NotificationType" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_notifications_recipient_created" ON "notifications"("recipient_user_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "idx_notifications_recipient_unread" ON "notifications"("recipient_user_id", "read_at", "deleted_at");

-- CreateIndex
CREATE INDEX "idx_notifications_board_id" ON "notifications"("board_id");

-- CreateIndex
CREATE INDEX "idx_notifications_card_id" ON "notifications"("card_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_notification_preferences_user_type_channel" ON "notification_preferences"("user_id", "type", "channel");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Checklist đối chiếu: 2 `CREATE TYPE`; `payload JSONB NOT NULL DEFAULT '{}'`; mọi cột thời gian `TIMESTAMP(3)`; **không** có FK cho `comment_id`, `invitation_id`; 4 index `idx_*` + 1 unique `uq_*`; tên FK mặc định `<bảng>_<cột>_fkey` giống `attachments_card_id_fkey` đang có; **không** có dòng nào đụng bảng khác (`users`, `boards`) — nếu có nghĩa là đã diff nhầm từ DB thay vì từ schema cũ.

4. Apply lên DB dev và generate client:

```bash
npx prisma migrate deploy            # kỳ vọng: "1 migration found … Applying migration 20260926000000_add_notifications … All migrations have been successfully applied."
npx prisma migrate status            # kỳ vọng: "24 migrations found" + "Database schema is up to date!"
npx prisma generate
grep -c "NotificationType" node_modules/.prisma/client/index.d.ts   # > 0
npm run build                        # pass; chưa có code nào dùng type mới
```

5. Kiểm tra DB dev đã có dữ liệu không bị ảnh hưởng (migration chỉ `CREATE`, không `ALTER` bảng cũ):

```bash
docker exec be_02_postgres psql -U postgres -d be_02 -c "\d notifications"
docker exec be_02_postgres psql -U postgres -d be_02 -At -c "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM cards), (SELECT count(*) FROM notifications);"
# kỳ vọng: số users/cards như trước, notifications = 0
```

(Thay `-U postgres -d be_02` theo `POSTGRES_USER`/`POSTGRES_DB` trong `.env`; container dev-infra tên `be_02_postgres_dev`.)

Rollback khi dev (nếu cần làm lại Bước 1–2). Prisma không có down migration; hai cách:

```bash
# Cách A – phẫu thuật, giữ dữ liệu dev. down.sql là diff ngược (đã sinh thử, khớp bên dưới):
cat > /tmp/down_add_notifications.sql <<'SQL'
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_recipient_user_id_fkey";
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_actor_user_id_fkey";
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_board_id_fkey";
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_card_id_fkey";
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_user_id_fkey";
DROP TABLE "notifications";
DROP TABLE "notification_preferences";
DROP TYPE "NotificationType";
DROP TYPE "NotificationChannel";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20260926000000_add_notifications';
SQL
docker exec -i be_02_postgres psql -U postgres -d be_02 -v ON_ERROR_STOP=1 -1 < /tmp/down_add_notifications.sql
# rồi: git checkout prisma/schema.prisma; rm -rf prisma/migrations/20260926000000_add_notifications; npx prisma generate

# Cách B – reset toàn bộ DB dev (mất dữ liệu; chỉ chạy được SAU Bước 3 vì lịch sử hiện tại replay lỗi):
npx prisma migrate reset --force && npm run db:seed
```

### [x] Bước 3 – Sửa lịch sử migration để `migrate deploy` chạy được trên DB rỗng (45 phút, lỗi có sẵn)

Hiện trạng đã tái hiện trên container Postgres rỗng: `prisma migrate deploy` dừng ở `20260521000000_move_users_to_postgresql` với `ERROR: type "Role" already exists`. Nguyên nhân: hai thư mục cùng timestamp `20260521000000_add_users_table` và `20260521000000_move_users_to_postgresql` đều `CREATE TYPE "Role"` + `CREATE TABLE "users"`; Prisma chạy theo thứ tự tên nên `add_users_table` chạy trước, `move_users_to_postgresql` (bản copy của `init`) chạy sau và trùng. Hệ quả: `test/e2e/global-setup.ts` (testcontainers + `migrate deploy`) và `npx prisma migrate reset` đều không thể chạy — phần 04 sẽ không viết được e2e nếu không sửa ở đây.

Sửa tối thiểu, theo đúng tiền lệ `20260524010000_convert_user_ids_to_int/migration.sql` (đã là file chỉ có comment "No-op after resetting the development database"): thay toàn bộ nội dung `prisma/migrations/20260521000000_move_users_to_postgresql/migration.sql` bằng:

```sql
-- No-op. Nội dung cũ trùng với 20260521000000_add_users_table (cùng timestamp) và làm
-- `prisma migrate deploy` trên DB rỗng lỗi `type "Role" already exists`.
-- Giữ lại thư mục để cột migration_name trong _prisma_migrations của các DB đã apply không bị lệch.
```

Tác động đã kiểm chứng:

- `migrate deploy` trên DB **đã apply** (dev, Docker prod) không kiểm checksum → in `No pending migrations to apply`, không ảnh hưởng gì. Với `.env` hiện tại `npm run dev` dùng `prisma:deploy` nên luồng dev không đổi.
- `migrate dev` trên DB dev sẽ vẫn báo "modified after it was applied" — nhưng nó **đã** báo như vậy từ trước (checksum lệch sẵn), không phải hồi quy. Ai muốn dùng `migrate dev` phải reset DB dev (Cách B ở Bước 2) — ghi trong README BE mục "Reset database dev".
- Trên DB rỗng: 24 migration (23 + `add_notifications`) apply sạch, sau đó `migrate diff --from-url … --to-schema-datamodel prisma/schema.prisma` chỉ còn lệch có sẵn `users.role` / enum `Role` (lịch sử tạo cột này, không migration nào drop). Cột `users.role NOT NULL DEFAULT 'USER'` không cản Prisma insert user (có default) nên e2e vẫn chạy; dọn drift này là task riêng (xem "Rủi ro").

Commit riêng: `fix(prisma): make migration history replayable on an empty database`.

### [x] Bước 4 – Kiểm chứng migration trên DB rỗng (tương đương testcontainers e2e) (20 phút)

`npm run test:e2e` hiện in `No tests found, exiting with code 1` và **không** chạy `globalSetup` (chưa có `*.e2e-spec.ts`), nên kiểm chứng bằng container tạm, cùng image `postgres:16-alpine` mà `global-setup.ts` dùng:

```bash
docker run --rm -d --name notif_migrate_check -e POSTGRES_PASSWORD=postgres -e POSTGRES_USER=postgres -e POSTGRES_DB=check -p 55432:5432 postgres:16-alpine
until docker exec notif_migrate_check pg_isready -U postgres -d check >/dev/null 2>&1; do :; done

# prisma.config.ts gọi buildPostgresUrl() → ưu tiên DATABASE_URL nếu có, nên override được bằng env:
DATABASE_URL=postgresql://postgres:postgres@localhost:55432/check npx prisma migrate deploy
# kỳ vọng: 24 migration apply xong, "All migrations have been successfully applied."

DATABASE_URL=postgresql://postgres:postgres@localhost:55432/check npx prisma migrate diff \
  --from-url postgresql://postgres:postgres@localhost:55432/check \
  --to-schema-datamodel prisma/schema.prisma --exit-code
# kỳ vọng: KHÔNG có dòng nào nhắc notifications / notification_preferences / NotificationType.
# Chấp nhận (lệch có sẵn, không thuộc phần này): "[-] Removed enums - Role" và "[*] Changed the `users` table [-] Removed column `role`"; exit code 2 vì còn lệch đó.

docker exec notif_migrate_check psql -U postgres -d check -At -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL;"   # 24
docker rm -f notif_migrate_check
```

Nếu `migrate deploy` dừng ở `move_users_to_postgresql` → Bước 3 chưa xong. Nếu dừng ở `add_notifications` → xem lại SQL Bước 2.

### [x] Bước 5 – Kiểm chứng index phục vụ unread count và cursor bằng EXPLAIN (15 phút)

Bảng còn rỗng nên planner sẽ chọn Seq Scan; tắt `enable_seqscan` trong cùng phiên để ép nhìn index. Chạy trên DB dev sau Bước 2:

```bash
docker exec be_02_postgres psql -U postgres -d be_02 -c "SET enable_seqscan = off;
EXPLAIN (COSTS OFF) SELECT count(*) FROM notifications
WHERE recipient_user_id = 1 AND read_at IS NULL AND deleted_at IS NULL;"
# kỳ vọng: Bitmap Index Scan (hoặc Index Only Scan) on idx_notifications_recipient_unread
#          Index Cond: ((recipient_user_id = 1) AND (read_at IS NULL) AND (deleted_at IS NULL))

docker exec be_02_postgres psql -U postgres -d be_02 -c "SET enable_seqscan = off;
EXPLAIN (COSTS OFF) SELECT id FROM notifications
WHERE recipient_user_id = 1 AND deleted_at IS NULL
ORDER BY created_at DESC, id DESC LIMIT 21;"
# kỳ vọng: Limit -> Index Scan using idx_notifications_recipient_created, Index Cond: (recipient_user_id = 1),
#          Filter: (deleted_at IS NULL). KHÔNG có node Sort (index đã đúng chiều DESC, DESC).

docker exec be_02_postgres psql -U postgres -d be_02 -c "SET enable_seqscan = off;
EXPLAIN (COSTS OFF) SELECT id FROM notifications
WHERE recipient_user_id = 1 AND deleted_at IS NULL
  AND (created_at < '2026-09-26T00:00:00Z' OR (created_at = '2026-09-26T00:00:00Z' AND id < 100))
ORDER BY created_at DESC, id DESC LIMIT 21;"
# kỳ vọng: cùng Index Scan using idx_notifications_recipient_created, điều kiện cursor nằm ở Filter — chấp nhận
#          (index đã sắp đúng thứ tự, planner dừng sớm nhờ LIMIT).
```

Kết quả trên đã được kiểm chứng với 2.000 dòng thử trên Postgres 16: unread count đi `idx_notifications_recipient_unread` với cả ba điều kiện là Index Cond; list và list-có-cursor đi `idx_notifications_recipient_created` không có Sort. Với `unreadOnly=true` planner dùng `idx_notifications_recipient_created` + Filter `read_at IS NULL` — đủ tốt cho quy mô đồ án; partial index là việc của phần 10.

### [x] Bước 6 – Cập nhật `test/e2e/db-reset.helper.ts` (5 phút)

Code hiện tại:

```ts
const TABLES = [
  'comments',
  'cards',
  'board_invitations',
```

Chèn 3 tên bảng vào **đầu** mảng (bảng con trước, theo thứ tự đang dùng; `CASCADE` đã có nên thứ tự chỉ để dễ đọc):

```ts
const TABLES = [
  'notification_preferences',
  'notifications',
  'attachments',
  'comments',
  'cards',
  'board_invitations',
```

Kiểm chứng: `npx tsc --noEmit -p tsconfig.json` pass (file này nằm trong `include: test/**/*.ts`). Chạy thật sẽ do e2e đầu tiên ở phần 04.

### [x] Bước 7 – Seed: user `Member`, notification mẫu, preference mẫu (60 phút)

File `src/database/seed/seed.ts`. Nguyên tắc giữ nguyên: script standalone, `upsert` với `update: {}`, `console.log` dấu `✓`, `userCode` gán sau insert khi còn null.

1. Import: code hiện tại

```ts
import {
  PrismaClient,
  BoardType,
  BoardMemberRole,
  StatusColor,
} from '@prisma/client';
```

Thêm `NotificationType`, `NotificationChannel`, `Prisma` vào danh sách import.

2. Hằng: code hiện tại

```ts
const DEV_USER = {
  email: 'admin@example.com',
  displayName: 'Admin',
  password: 'Admin@123456',
} as const;
```

Chèn ngay sau:

```ts
const MEMBER_USER = {
  email: 'member@example.com',
  displayName: 'Member',
  password: 'Member@123456',
} as const;
```

3. Tách bước "1. Seed dev user" thành helper dùng chung cho 2 user. Code hiện tại (đầu `main()`):

```ts
    // 1. Seed dev user
    const hashedPassword = await hashPassword(DEV_USER.password);
    const user = await prisma.user.upsert({
      where: { email: DEV_USER.email },
      update: {},
      create: {
```

Thay toàn bộ khối từ `// 1. Seed dev user` tới dòng `console.log(\`✓ User: …\`)` bằng:

```ts
    // 1. Seed users (admin = recipient, member = actor của notification mẫu)
    const user = await upsertSeedUser(prisma, DEV_USER);
    const member = await upsertSeedUser(prisma, MEMBER_USER);
```

và thêm helper ở module scope (trên `main`), giữ nguyên logic cũ:

```ts
type SeedUser = { email: string; displayName: string; password: string };

async function upsertSeedUser(prisma: PrismaClient, data: SeedUser) {
  const user = await prisma.user.upsert({
    where: { email: data.email },
    update: {},
    create: {
      email: data.email,
      displayName: data.displayName,
      password: await hashPassword(data.password),
      isActive: true,
    },
  });
  // `userCode` sinh từ id nên phải gán sau khi có bản ghi; chỉ gán khi còn trống.
  if (!user.userCode) {
    await prisma.user.update({
      where: { id: user.id },
      data: { userCode: buildUserCode(user.id) },
    });
  }
  console.log(
    `✓ User: ${user.email} (id: ${user.id}, code: ${buildUserCode(user.id)})`,
  );
  return user;
}
```

4. Member của board: code hiện tại (bước 3)

```ts
    console.log(`✓ BoardMember: user ${user.id} → board ${board.id} (ADMIN)`);
```

Chèn sau dòng đó:

```ts
    await prisma.boardMember.upsert({
      where: { boardId_userId: { boardId: board.id, userId: member.id } },
      update: {},
      create: { boardId: board.id, userId: member.id, role: BoardMemberRole.MEMBER },
    });
    console.log(`✓ BoardMember: user ${member.id} → board ${board.id} (MEMBER)`);
```

5. Giữ lại card đã seed để tra id/cardCode/title. Code hiện tại trong vòng `for (const cardData of cardsData)`:

```ts
      console.log(`✓ Card: ${card.cardCode} - ${card.title} (id: ${card.id})`);
    }
```

Khai báo trước vòng lặp `const seededCards = new Map<number, { id: number; cardCode: string; title: string }>();` và chèn trước `console.log` trên: `seededCards.set(cardData.cardNumber, { id: card.id, cardCode: card.cardCode, title: card.title });`.

6. Notification mẫu: chèn **sau** bước "8. Update board nextCardNumber", trước `console.log('\n🌱 Seed completed successfully!')`:

```ts
    // 9. Seed notifications mẫu cho admin, actor là member.
    // Bảng không có unique tự nhiên nên KHÔNG dùng upsert; kiểm tra tồn tại theo
    // (recipientUserId, type, cardId) trước khi tạo để chạy lại không nhân đôi.
    const HOUR = 60 * 60 * 1000;
    const seedNotifications: Array<{
      type: NotificationType;
      cardNumber: number;
      extra: Prisma.InputJsonObject;
      readAt: Date | null;
      createdAgoMs: number;
    }> = [
      {
        type: NotificationType.CARD_ASSIGNED,
        cardNumber: 1,
        extra: {},
        readAt: null,
        createdAgoMs: 72 * HOUR,
      },
      {
        type: NotificationType.CARD_STATUS_CHANGED,
        cardNumber: 2,
        extra: { fromColumn: 'To Do', toColumn: 'In Progress' },
        readAt: null,
        createdAgoMs: 24 * HOUR,
      },
      {
        type: NotificationType.CARD_UPDATED,
        cardNumber: 2,
        extra: { changedFields: ['description'] },
        readAt: new Date(Date.now() - 1 * HOUR),
        createdAgoMs: 2 * HOUR,
      },
    ];

    for (const item of seedNotifications) {
      const card = seededCards.get(item.cardNumber);
      if (!card) {
        throw new Error(`Card #${item.cardNumber} not found`);
      }

      const existing = await prisma.notification.findFirst({
        where: { recipientUserId: user.id, type: item.type, cardId: card.id },
        select: { id: true },
      });
      if (existing) {
        console.log(`= Notification: ${item.type} on ${card.cardCode} exists (id: ${existing.id})`);
        continue;
      }

      // Key payload bắt buộc theo README 4.4: boardTitle, boardCode, cardCode, cardTitle, actorDisplayName (+ extra theo type)
      const created = await prisma.notification.create({
        data: {
          recipientUserId: user.id,
          actorUserId: member.id,
          type: item.type,
          boardId: board.id,
          cardId: card.id,
          payload: {
            boardTitle: board.title,
            boardCode: board.boardCode,
            cardCode: card.cardCode,
            cardTitle: card.title,
            actorDisplayName: member.displayName,
            ...item.extra,
          },
          readAt: item.readAt,
          createdAt: new Date(Date.now() - item.createdAgoMs),
        },
      });
      console.log(`✓ Notification: ${created.type} on ${card.cardCode} → ${user.email} (id: ${created.id})`);
    }

    // 10. Preference mẫu: admin tắt email cho CARD_UPDATED (README 4.1). Có unique nên dùng upsert.
    await prisma.notificationPreference.upsert({
      where: {
        userId_type_channel: {
          userId: user.id,
          type: NotificationType.CARD_UPDATED,
          channel: NotificationChannel.EMAIL,
        },
      },
      update: {},
      create: {
        userId: user.id,
        type: NotificationType.CARD_UPDATED,
        channel: NotificationChannel.EMAIL,
        enabled: false,
      },
    });
    console.log(`✓ NotificationPreference: ${user.email} CARD_UPDATED/EMAIL = false`);
```

Ghi chú: `createdAt` đặt lệch 72h/24h/2h để FE (phần 07) demo thời gian tương đối và để thứ tự `(createdAt desc, id desc)` không trùng; `update: {}` cho preference để nếu dev đã đổi qua UI (phần 09) thì seed lại không ghi đè.

7. Chạy và kiểm chứng idempotent:

```bash
npm run db:seed          # lần 1: 3 dòng "✓ Notification", 1 "✓ NotificationPreference"
npm run db:seed          # lần 2: 3 dòng "= Notification: … exists", không lỗi
docker exec be_02_postgres psql -U postgres -d be_02 -At -c "
SELECT (SELECT count(*) FROM users WHERE email IN ('admin@example.com','member@example.com')) AS users,
       (SELECT count(*) FROM board_members bm JOIN users u ON u.id = bm.user_id WHERE u.email='member@example.com' AND bm.role='MEMBER') AS member_rows,
       (SELECT count(*) FROM notifications) AS notifications,
       (SELECT count(*) FROM notifications WHERE read_at IS NULL AND deleted_at IS NULL) AS unread,
       (SELECT count(*) FROM notification_preferences) AS prefs;"
# kỳ vọng: 2 | 1 | 3 | 2 | 1  (nếu DB dev đã có notification khác thì so chênh lệch trước/sau)
docker exec be_02_postgres psql -U postgres -d be_02 -c "SELECT type, actor_user_id, card_id, read_at IS NULL AS unread, payload->>'cardCode' AS card FROM notifications ORDER BY created_at DESC, id DESC;"
npx tsc --noEmit -p tsconfig.json    # seed.ts nằm trong include src/**
npx eslint src/database/seed/seed.ts
```

Đăng nhập thử cả hai user qua `POST /api/v1/auth/login` (Swagger `/docs`) để chắc password hash đúng.

### [x] Bước 8 – Cập nhật `docs/dbdiagram.dbml` (30 phút)

File đang stale so với `schema.prisma` (còn `Enum role` + `users.role` đã bỏ; thiếu `comments.type`, bảng `attachments`, unique `users.user_code`). Vì tiêu chí chung yêu cầu dbdiagram khớp schema, sửa cả phần stale (nhỏ) trong cùng bước:

1. Thêm 2 enum sau `Enum status_color { … }` (giữ style snake_case của file):

```dbml
Enum notification_type {
  CARD_ASSIGNED
  CARD_UPDATED
  CARD_STATUS_CHANGED
  CARD_COMMENTED
  COMMENT_MENTIONED
  BOARD_INVITED
  INVITATION_ACCEPTED
  MEMBER_ROLE_CHANGED
  CARD_DUE_SOON
  CARD_OVERDUE
}

Enum notification_channel {
  IN_APP
  EMAIL
}

Enum comment_type {
  USER
  SYSTEM
}
```

2. Xóa `Enum role { USER ADMIN }` và dòng `role role [not null, default: "USER"]` trong `Table users`; sửa `user_code varchar(64)` → `user_code varchar(64) [unique, note: "uq_users_user_code, dạng U-000001"]`.

3. `Table comments`: thêm sau `content text [not null]` dòng `type comment_type [not null, default: "USER"]`.

4. Thêm `Table attachments` sau `Table comments` (cột theo `model Attachment`: `file_name, file_key, file_url, mime_type, file_size integer, card_id, comment_id, uploaded_by_user_id, created_at, deleted_at`; Indexes `(card_id, deleted_at) [name: "idx_attachments_card_deleted_at"]`, `(comment_id, deleted_at) [name: "idx_attachments_comment_deleted_at"]`).

5. Thêm 2 bảng mới sau `Table attachments`:

```dbml
Table notifications {
  id integer [pk, increment]
  recipient_user_id integer [not null]
  actor_user_id integer [note: "NULL khi actor là hệ thống (cron) hoặc user đã bị xóa cứng (SET NULL)"]
  type notification_type [not null]
  board_id integer
  card_id integer
  comment_id integer [note: "Không FK: giữ lịch sử khi comment bị xóa; FE chỉ dùng để điều hướng"]
  invitation_id integer [note: "Không FK: giữ lịch sử khi lời mời bị revoke/xóa"]
  payload jsonb [not null, default: '{}', note: "Snapshot: boardTitle, boardCode, cardCode, cardTitle, actorDisplayName, ... (README 4.4)"]
  read_at timestamptz [note: "NULL = chưa đọc"]
  email_sent_at timestamptz
  created_at timestamptz [not null, default: `now()`]
  updated_at timestamptz [not null, default: `now()`]
  deleted_at timestamptz [note: "Soft delete bởi người nhận"]

  Indexes {
    (recipient_user_id, created_at, id) [name: "idx_notifications_recipient_created", note: "created_at DESC, id DESC — cursor"]
    (recipient_user_id, read_at, deleted_at) [name: "idx_notifications_recipient_unread"]
    board_id [name: "idx_notifications_board_id"]
    card_id [name: "idx_notifications_card_id"]
  }
}

Table notification_preferences {
  id integer [pk, increment]
  user_id integer [not null]
  type notification_type [not null]
  channel notification_channel [not null]
  enabled boolean [not null, default: true]
  created_at timestamptz [not null, default: `now()`]
  updated_at timestamptz [not null, default: `now()`]

  Indexes {
    (user_id, type, channel) [unique, name: "uq_notification_preferences_user_type_channel"]
  }
}
```

6. Cuối file, dưới `// Foreign keys`, thêm:

```dbml
Ref: attachments.card_id > cards.id [delete: cascade]
Ref: attachments.comment_id > comments.id [delete: cascade]

Ref: notifications.recipient_user_id > users.id [delete: cascade]
Ref: notifications.actor_user_id > users.id [delete: set null]
Ref: notifications.board_id > boards.id [delete: cascade]
Ref: notifications.card_id > cards.id [delete: cascade]

Ref: notification_preferences.user_id > users.id [delete: cascade]
```

Kiểm chứng: dán toàn file vào <https://dbdiagram.io> (hoặc `npx -y @dbml/cli dbml2sql docs/dbdiagram.dbml --postgres > /dev/null`) không lỗi cú pháp; đếm bảng = 13 khớp `\dt` trên DB dev trừ `_prisma_migrations`. Kiểu `timestamptz` trong file vốn đã không khớp `TIMESTAMP(3)` thật của mọi bảng — giữ style file cho đồng nhất, ghi ở "Rủi ro".

### [x] Bước 9 – README BE, trạng thái plan, lint/test, commit (15 phút)

1. `README.md` (BE) bảng "Seed tạo dữ liệu sau": thêm 3 dòng `| User | member@example.com / Member@123456 (MEMBER của board PIPC) |`, `| Notifications | 3 thông báo mẫu cho admin (actor Member): CARD_ASSIGNED, CARD_STATUS_CHANGED chưa đọc; CARD_UPDATED đã đọc |`, `| NotificationPreference | admin tắt EMAIL cho CARD_UPDATED |`. Mục "Reset database dev": ghi thêm "`npx prisma migrate dev` đòi reset DB dev do lịch sử/checksum có sẵn; luồng thường dùng là `npm run prisma:deploy`". File đang có hunk sửa Docker chưa commit → `git add -p README.md` chỉ chọn hunk seed.
2. Kiểm tra cuối:

```bash
npm run lint
npm run build
npm test                 # 43 spec pass, coverage không đổi (seed nằm trong "!src/database/seed/**")
npx prisma validate && npx prisma migrate status
```

3. Commit trong `BE/` (working tree đang có 4 file dirty khác — add từng path):

```bash
git add prisma/migrations/20260521000000_move_users_to_postgresql/migration.sql
git commit -m "fix(prisma): make migration history replayable on an empty database"
git add prisma/schema.prisma prisma/migrations/20260926000000_add_notifications src/database/seed/seed.ts test/e2e/db-reset.helper.ts docs/dbdiagram.dbml
git add -p README.md
git commit -m "feat(notifications): add Notification schema, migration and dev seed"
git add docs/plan/notifications
git commit -m "docs(notifications): plan part 01 done"
```

4. Đổi `Trạng thái` phần 01 trong bảng README mục 2 thành `Done`; cập nhật `## Progress Summary` cuối file này.

## Case cần cover

Schema, FK, cascade (đã kiểm thử trên Postgres 16 với schema này):

- [x] Card bị xóa **cứng** (`DELETE FROM cards`) → mọi `notifications.card_id` trỏ tới nó bị xóa theo (FK `ON DELETE CASCADE`); hiện không có endpoint xóa cứng card (chỉ `softDeleteWithCards` của column và `deletedAt`), nên thực tế không kích hoạt.
- [x] Card xóa **mềm** (`cards.deleted_at != null`) → notification **vẫn còn**, không có trigger nào; phần 04 quyết định lọc: khuyến nghị **không** join lọc theo `card.deletedAt` trong `findPage`/`countUnread` (payload đã snapshot, list và badge dùng cùng `where` nên không lệch nhau, không tốn join); FE nhận 404 khi mở card → phần 07 xử lý. Nếu chọn lọc thì phải lọc **cả** `countUnread` cùng điều kiện, nếu không badge ≠ list.
- [x] Board xóa mềm (`boards.deleted_at != null`, hiện chưa có endpoint) → notification giữ nguyên, `boardId` vẫn trỏ board; điều hướng FE `/project/{boardId}/issues` sẽ 404 → ghi chú cho phần 07: bắt lỗi điều hướng, không crash, vẫn `markRead`.
- [x] Board xóa cứng → cascade xóa notification qua `notifications_board_id_fkey`; card của board cũng cascade → không còn dòng mồ côi.
- [x] Column xóa cứng → `cards.column_id` cascade xóa card → notification của card cascade theo; column soft delete (`softDeleteWithCards`) → không ảnh hưởng bảng notification.
- [x] User **recipient** bị xóa cứng → toàn bộ notification và preference của người đó bị xóa (Cascade). `UsersService.remove` hiện là **soft delete** (`isActive: false, deletedAt`) nên thực tế không kích hoạt; recipient soft-deleted vẫn giữ dữ liệu — phần 03 lọc `User.isActive = true AND deletedAt IS NULL` khi chọn người nhận mới, dữ liệu cũ không cần dọn.
- [x] User **actor** bị xóa cứng → `actor_user_id = NULL` (SetNull), dòng notification giữ nguyên; DTO `actor: null` → FE hiển thị `notifications.unknownActor` ("Người dùng đã xóa"), có thể dùng `payload.actorDisplayName` làm fallback.
- [x] Actor soft-deleted (`deletedAt != null`, hàng còn) → relation `actor` vẫn resolve `{ id, displayName, avatar }`; phần 03/04 chọn hiển thị tên cũ (mặc định) hay coi như null — mặc định giữ tên.
- [x] Comment xóa mềm sau khi đã có notification `CARD_COMMENTED` → `comment_id` còn trỏ tới comment `deleted_at != null`; không FK nên không lỗi; FE điều hướng tới card (không tới comment) → không cần lọc ở phần 04; ghi chú cho phần 07 không tìm anchor comment.
- [x] Comment xóa cứng (cascade từ card) → chỉ xảy ra cùng lúc card xóa cứng → notification đã cascade theo `card_id`; không còn `comment_id` mồ côi trỏ tới comment đã mất mà card còn.
- [x] Invitation bị revoke / expired / resend sau khi có `BOARD_INVITED` → status đổi hoặc token đổi, `invitation_id` không FK nên notification giữ nguyên; FE mở `/invitations/{payload.invitationToken}` → trang hiện có xử lý token không hợp lệ; resend không emit lại (D31).
- [x] Invitation xóa cứng (chưa có endpoint) → `invitation_id` mồ côi nhưng không lỗi FK; FE fallback `/dashboard`.
- [x] `recipient_user_id` bắt buộc NOT NULL → tạo notification không có người nhận bị DB từ chối (bảo vệ khi resolver trả rỗng mà service quên early-return).
- [x] `payload` mặc định `'{}'` → `INSERT` không truyền payload vẫn thành công và trả `{}` (đã test bằng `RETURNING payload`); FE luôn có object để đọc key, không `undefined`.
- [x] Giới hạn kích thước payload: DB không ràng buộc (JSONB tới ~255MB). Ràng buộc nằm ở phần 02/03: `excerpt` ≤ `COMMENT_EXCERPT_LENGTH = 120` ký tự (README 4.2; brief đề bài ghi 200 → lấy 120 theo contract), `changedFields` ≤ 11 key của `toDiffable`, `cardTitle` ≤ 50 (`Card.title VarChar(50)`), `boardTitle` ≤ 50 → một payload thực tế < 1 KB. Không lưu email, token khác ngoài `invitationToken` (chỉ người nhận thấy).
- [x] `updated_at NOT NULL` không có default SQL (Prisma `@updatedAt` set phía client) → insert bằng SQL tay (psql, e2e raw) **phải** truyền `updated_at`; insert qua Prisma Client không cần.
- [x] `created_at` có thể set tường minh (seed lệch giờ) → cursor `(created_at desc, id desc)` vẫn ổn định vì `id` là tiebreak.

Index và truy vấn:

- [x] `COUNT(*) WHERE recipient_user_id=? AND read_at IS NULL AND deleted_at IS NULL` → planner dùng `idx_notifications_recipient_unread` với cả 3 điều kiện là `Index Cond` (đã EXPLAIN, Bước 5).
- [x] `WHERE recipient_user_id=? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT n` → `Index Scan using idx_notifications_recipient_created`, **không** có node `Sort`.
- [x] Trang tiếp theo với `OR: [{ createdAt: { lt } }, { createdAt: { equals }, id: { lt } }]` → cùng index, điều kiện cursor ở `Filter`; chấp nhận.
- [x] `unreadOnly=true` list → planner có thể dùng `idx_notifications_recipient_created` + Filter `read_at IS NULL` hoặc unread index + Sort; cả hai đúng; partial index để phần 10.
- [x] `boardId` filter (`GET ?boardId=`) → `idx_notifications_board_id` hỗ trợ; kết hợp recipient → planner chọn 1 trong 2, chấp nhận.
- [x] Hai notification cùng `created_at` (createMany trong 1 ms, hoặc batch cron) → `id DESC` phân định, không trùng/thiếu khi phân trang.
- [x] Preference unique `(user_id, type, channel)` → insert trùng bị `P2002`; phần 08 dùng `upsert` theo `userId_type_channel` khi `PUT` nên không bao giờ gặp; seed cũng `upsert`.

Migration và hạ tầng:

- [x] Migration chạy trên DB dev **đã có dữ liệu** (6 user, 4 board, 25 card, 12 comment) → chỉ `CREATE`, không `ALTER` bảng cũ, không backfill; `count(*)` các bảng cũ không đổi; thời gian < 1 giây.
- [x] Migration chạy trên DB **rỗng** (`postgres:16-alpine`, giống `global-setup.ts`) → 24 migration apply sạch **sau Bước 3**; trước Bước 3 dừng ở `move_users_to_postgresql` (`type "Role" already exists`).
- [x] `migrate deploy` chạy lại lần 2 → `No pending migrations to apply`, idempotent.
- [x] `migrate deploy` trong Docker prod (`CMD npx prisma migrate deploy && node dist/main.js`) → cùng hành vi; Bước 3 không đổi checksum-check của deploy nên container cũ khởi động lại vẫn OK.
- [x] `npx prisma migrate dev` trên DB dev → vẫn đòi reset (lỗi có sẵn: checksum lệch, migration `20260628000000_add_board_workflow_settings` có trên DB nhưng thiếu local, drift `users.role`/`boards.workflow_settings`) → không dùng; ghi README.
- [x] Sau Bước 3, `npx prisma migrate reset --force` mới chạy được (replay 24 migration + tự chạy seed qua `prisma.config.ts migrations.seed`) → dùng làm Cách B rollback / làm mới DB dev.
- [x] Mất kết nối DB giữa `migrate deploy` → Prisma ghi dòng `_prisma_migrations` với `finished_at NULL` và báo P3009 ở lần sau; xử lý: `npx prisma migrate resolve --rolled-back 20260926000000_add_notifications` rồi `migrate deploy` lại; trước đó kiểm tra `\d notifications` — Postgres chạy chuỗi DDL gửi trong một lệnh như transaction ngầm nên thường không để lại bảng nửa chừng, nhưng nếu còn thì chạy down.sql (Cách A) trước.
- [x] Đổi tên/sắp lại thứ tự giá trị enum sau khi apply → cần migration `ALTER TYPE`, không được sửa file đã apply → đối chiếu kỹ 10 giá trị ở Bước 1 trước khi deploy.
- [x] Thêm giá trị enum sau này (ví dụ type mới) → `ALTER TYPE "NotificationType" ADD VALUE` (Prisma sinh tự động); không ảnh hưởng dữ liệu cũ.
- [x] Tên map snake_case (`recipient_user_id`, `read_at`, `email_sent_at`, `notification_preferences`), index `idx_*`, unique `uq_*`, FK `<table>_<col>_fkey` → đã đối chiếu với SQL sinh ra và với `pg_indexes`/`pg_constraint` (Bước 2, Bước 5).
- [x] Prisma Client sau `generate` → `NotificationType`, `NotificationChannel`, `Prisma.NotificationSelect`, `prisma.notification.createManyAndReturn` có trong `index.d.ts` (Prisma 6.19.3, Postgres) để phần 03 dùng.
- [x] Dev quên `npx prisma generate` sau khi pull → `npm run dev` đã gọi `prisma:generate` trước; `npm test` không cần DB nhưng cần client đã generate (spec import `@prisma/client`).

Seed:

- [x] Chạy `npm run db:seed` 2 lần liên tiếp → số notification và preference không tăng; log lần 2 in `= Notification … exists`.
- [x] Seed trên DB đã có notification khác của admin (do dev thao tác) → chỉ thêm dòng thiếu theo key `(recipientUserId, type, cardId)`; không xóa gì.
- [x] Seed khi user `member@example.com` đã tồn tại với password khác → `update: {}` giữ nguyên password cũ (giống admin hiện tại); đăng nhập `Member@123456` có thể fail → ghi rõ trong README là chỉ đúng với DB tạo từ seed.
- [x] Hai tiến trình seed chạy đồng thời → check-then-create không atomic, có thể tạo trùng; chấp nhận cho seed dev (không có unique tự nhiên, README 4.1); không chạy seed song song.
- [x] Seed trên DB đã reset (rỗng) → tạo đủ 2 user (id 1, 2 → `U-000001`, `U-000002`), member `MEMBER`, 3 notification, 1 preference; `nextCardNumber = 3`.
- [x] Card `PIPC-1`/`PIPC-2` thiếu (ai đó xóa) → `throw new Error('Card #n not found')`, exit code 1, không tạo notification mồ côi.
- [x] Payload seed có đủ key bắt buộc README 4.4 cho từng type (`CARD_STATUS_CHANGED` có `fromColumn/toColumn`; `CARD_UPDATED` có `changedFields`) → FE phần 07 render được ngay từ seed.
- [x] `readAt` của dòng "đã đọc" > `createdAt` của chính nó (đọc sau khi tạo) → dữ liệu hợp lý cho demo.
- [x] Seed không ghi `email_sent_at`, `deleted_at` → mặc định NULL; phần 08/04 mới đụng.

Quyền, bảo mật, đa tab, i18n (ghi để các phần sau tuân theo, bảng không tự đảm bảo):

- [x] Mọi truy vấn đọc/sửa notification phải có `recipientUserId = user.userId` trong `where` (phần 04); schema không có RLS → IDOR chặn ở repository; 404 `NOTIFICATION_NOT_FOUND` cho dòng của người khác (D13).
- [x] `payload.invitationToken` cho phép accept lời mời → chỉ lưu trên dòng của chính invitee; không log payload ra `app.log` ở mức `log` (phần 03).
- [x] Không có cột `unread_count` denormalize trên `users` → badge ở mọi tab luôn tính lại từ `COUNT` có index, không drift giữa tab; đổi lại mỗi lần đổi trạng thái tốn 1 COUNT (chấp nhận, README 4.5).
- [x] Payload lưu chuỗi thô (`fromColumn: 'To Do'`, `actorDisplayName`) không dịch → FE dịch câu theo `type` (`notifications.text.<TYPE>`), dữ liệu người dùng giữ nguyên ngôn ngữ gốc; không lưu locale trong bảng (D20).
- [x] `payload` là `Prisma.JsonValue` phía TypeScript → phần 03 cast sang `NotificationPayloadMap[T]` khi map DTO, không đọc key trực tiếp từ `JsonValue` mà không narrow.

Docs:

- [x] `docs/dbdiagram.dbml` parse được, có 13 bảng khớp `\dt` (trừ `_prisma_migrations`), không còn `Enum role`.
- [x] README BE bảng seed và mục reset cập nhật; không nhắc tên cột DB trong `docs/api/*` (không đụng ở phần này).

## Test

### [x] Unit

Phần này không thêm code runtime trong `src/` ngoài `seed.ts` (đã loại khỏi coverage bởi `"!src/database/seed/**"`), nên không có spec mới. Yêu cầu:

- `npm test` pass nguyên 43 suite, coverage global không giảm.
- `npx tsc --noEmit -p tsconfig.json` pass (bao gồm `test/e2e/db-reset.helper.ts` và `seed.ts`).
- `npx eslint src/database/seed/seed.ts test/e2e/db-reset.helper.ts` không lỗi (`no-explicit-any`, `no-floating-promises`).

### [x] E2E / kiểm tra tay

- [x] Bước 4: `migrate deploy` trên container `postgres:16-alpine` rỗng apply 24 migration; `migrate diff --from-url` không nhắc object notification.
- [x] Bước 5: 3 câu `EXPLAIN` cho kết quả index như kỳ vọng.
- [x] Bước 7: seed 2 lần, truy vấn đếm `2 | 1 | 3 | 2 | 1`; login được cả `admin@example.com` và `member@example.com` qua Swagger.
- [x] Cascade thử tay trên **container tạm** (không làm trên DB dev): insert 2 user + 1 notification (nhớ truyền `updated_at`), `DELETE` actor → `actor_user_id IS NULL`; `DELETE` recipient → notification biến mất; `INSERT` không payload → `payload = '{}'`.
- [x] `npm run test:e2e` vẫn in "No tests found" (chưa có spec) — e2e thật bắt đầu ở phần 04 và sẽ là lần đầu `global-setup.ts` chạy với lịch sử đã sửa.
- [x] `npx prisma studio` mở được bảng `notifications`, `notification_preferences`, thấy 3 + 1 dòng seed.

## Tiêu chí hoàn thành

- [x] `npx prisma validate` pass; `npx prisma migrate status` → 24 migration, up to date; `npx prisma generate` có `NotificationType`, `NotificationChannel`.
- [x] Thư mục `prisma/migrations/20260926000000_add_notifications/` có SQL khớp bản kỳ vọng Bước 2 (2 enum, 2 bảng, 4 index, 1 unique, 5 FK, không FK cho `comment_id`/`invitation_id`).
- [x] `migrate deploy` trên DB rỗng apply sạch (Bước 4) — lịch sử migration đã replay được.
- [x] EXPLAIN xác nhận `idx_notifications_recipient_unread` cho unread count và `idx_notifications_recipient_created` (không Sort) cho list/cursor.
- [x] `npm run db:seed` idempotent: 2 user, member `MEMBER`, 3 notification (2 chưa đọc), 1 preference.
- [x] `test/e2e/db-reset.helper.ts` có `notification_preferences`, `notifications`, `attachments`.
- [x] `docs/dbdiagram.dbml` khớp schema (kể cả phần stale đã sửa); README BE cập nhật bảng seed.
- [x] `npm run lint`, `npm run build`, `npm test` pass; không đụng 4 file dirty có sẵn.
- [x] Mọi case ở "Case cần cover" đã tick; contract change request bên dưới đã được xử lý trong README (mục 4.1 + mục 6) trước khi đổi trạng thái `Done`.

## Rủi ro và ghi chú riêng phần này

1. **README 4.1 ghi lệnh `npx prisma migrate dev --name add_notifications`; thực tế không chạy được** trên DB dev (đòi reset vì checksum `20260521000000_move_users_to_postgresql` đã lệch, migration `20260628000000_add_board_workflow_settings` có trên DB nhưng không có trong repo, drift `users.role` + `boards.workflow_settings`). Plan dùng `migrate diff` schema→schema + file SQL tay + `migrate deploy` (Bước 2). Kết quả SQL giống hệt thứ `migrate dev` sẽ sinh cho phần notification, nhưng **không** kèm `ALTER TABLE "users" DROP COLUMN "role"` / `DROP TYPE "Role"` mà `migrate dev` (qua shadow DB) sẽ tự thêm — đó là điều mong muốn. Đề xuất sửa README (xem mục Thay đổi contract).
2. **Lịch sử migration không replay được trên DB rỗng** (lỗi có sẵn) → Bước 3 sửa no-op; nếu không sửa, `global-setup.ts` của e2e không bao giờ chạy tới test và `migrate reset` không dùng được. Ước lượng phần tăng 4 → 5 giờ.
3. **Drift DB dev còn lại sau phần này**: `users.role` + enum `Role` (còn trên DB dev và cũng được lịch sử tạo trên DB rỗng), `boards.workflow_settings` (chỉ trên DB dev). Không đụng ở phần này vì là xóa cột có dữ liệu ngoài phạm vi. Đề xuất task riêng "dọn lịch sử migration": migration `drop_users_role_and_board_workflow_settings` dùng `DROP COLUMN IF EXISTS`, thêm thư mục no-op `20260628000000_add_board_workflow_settings` và cập nhật checksum trong `_prisma_migrations` để `migrate dev` dùng lại được.
4. `prisma migrate diff --exit-code` trả **2** khi còn lệch; ở Bước 4 lệch còn lại chỉ là `users.role`/`Role` (có sẵn) → đọc nội dung, đừng chỉ nhìn exit code.
5. Brief đề bài ghi "excerpt ≤ 200 ký tự", README 4.2 chốt `COMMENT_EXCERPT_LENGTH = 120` → theo README; không cần đổi contract.
6. `docs/dbdiagram.dbml` dùng `timestamptz` cho mọi bảng trong khi DB thật là `TIMESTAMP(3)` (không timezone) — lệch có từ trước, giữ style file để đồng nhất; nếu muốn sửa thì sửa toàn file trong một lần, ngoài phạm vi.
7. `README.md` (BE) đang có hunk sửa Docker chưa commit; chỉ stage hunk seed (`git add -p`). Phần seed table trong README cũng đang stale nhẹ ("ADMIN, đã verify" — schema không còn `role`), sửa luôn câu chữ.
8. Ghi chú cho **phần 03**: `payload` kiểu `Prisma.JsonValue`; `createManyAndReturn` có trong client 6.19.3 (56 chỗ trong `index.d.ts`); `notificationSelect` không select `recipientUserId`/`emailSentAt` ra DTO nhưng vẫn cần chúng trong record để publish/email.
9. Ghi chú cho **phần 04**: khuyến nghị không lọc theo `card.deletedAt`/`board.deletedAt` trong list và unread count (giữ lịch sử, badge = list, không join); nếu đổi ý phải lọc đồng bộ cả hai. `updated_at` không có default SQL → e2e chèn dữ liệu bằng Prisma Client, không bằng SQL tay.
10. Ghi chú cho **phần 07**: điều hướng tới card/board đã xóa mềm sẽ 404 — bắt lỗi, vẫn `markRead`; actor `null` → `notifications.unknownActor`; `BOARD_INVITED` với token đã revoke/resend → trang `/invitations/[token]` hiện có xử lý.
11. Seed check-then-create không atomic; đủ cho dev, không dùng seed cho môi trường nhiều người chạy đồng thời.
12. `enum` Postgres không đổi được thứ tự sau khi tạo; đối chiếu 10 giá trị `NotificationType` với README trước khi deploy (Bước 2 checklist).

## Thay đổi contract đề xuất

**Đã xử lý ngày 26/09/2026 — README đã cập nhật, không còn đề xuất chờ.** Kết quả từng mục dưới đây: (1) nhận → README 4.1 + D32; (2) nhận → README 4.1, mục 5 và D33, ước lượng phần 01 trong bảng index đổi thành 5 giờ; (3) nhận → README 4.5 + D34 (`list` và `unreadCount` **không** lọc `card.deletedAt`/`board.deletedAt`); (4) ghi nhận → README mục 7 "Việc ngoài bộ plan".

Các đề xuất dưới đây giữ lại để tra cứu lý do; kết quả xử lý ở dòng trên.

1. README 4.1 dòng "Migration: `npx prisma migrate dev --name add_notifications`…" → đổi thành: tạo SQL bằng `prisma migrate diff --from-schema-datamodel <schema cũ> --to-schema-datamodel prisma/schema.prisma --script` vào `prisma/migrations/20260926000000_add_notifications/migration.sql`, apply bằng `npx prisma migrate deploy`; lý do như "Rủi ro" 1.
2. README 4.1 / mục 5: thêm điều kiện "lịch sử migration phải replay được trên DB rỗng" và ghi phần 01 làm no-op `20260521000000_move_users_to_postgresql`; thêm vào Sổ quyết định (ví dụ D32) + ước lượng phần 01 = 5 giờ.
3. README 4.5 / phần 04: chốt "list và unreadCount **không** lọc theo `card.deletedAt`/`board.deletedAt`; FE xử lý 404" (hoặc ngược lại, nhưng phải đồng bộ hai truy vấn) — thêm vào Sổ quyết định.
4. Ghi nhận follow-up ngoài bộ plan: task dọn drift DB dev (`users.role`, `boards.workflow_settings`, `Role`) và migration thiếu local `20260628000000_add_board_workflow_settings`.

## Progress Summary

- **Tasks Completed:** 9/9
- **Status:** Done (13/10/2026)
- **Verification:** `prisma validate` pass; `migrate status` → 25 migrations (23 cũ + `add_ai_conversations` + `add_notifications`), up to date; `migrate deploy` trên `postgres:16-alpine` rỗng apply sạch 25 migration, `migrate diff --from-url` chỉ còn lệch có sẵn `users.role`/`Role`; cascade thử tay trên container tạm (actor → NULL, recipient → mất dòng, payload mặc định `{}`); seed chạy 2 lần → `2 | 1 | 3 | 2 | 1`; EXPLAIN (với 2.000 dòng thử trong transaction rollback): unread count → `Index Only Scan idx_notifications_recipient_unread` (3 Index Cond), list → `Index Scan idx_notifications_recipient_created` không Sort, list-có-cursor → planner chọn `BitmapOr` trên cùng index + Sort (chấp nhận, vẫn dùng index); `tsc --noEmit`, `npm run build`, `npm test` (45 suite / 569 test) pass; dbml parse ok bằng `@dbml/cli`, 13 bảng.
- **Ghi chú:** số migration là 25 chứ không phải 24 như plan viết vì `20261012000000_add_ai_conversations` được thêm sau ngày viết plan. Dev DB được dùng là container `be_02_postgres_dev` (`npm run dev:infra`).
