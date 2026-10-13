-- Bỏ loại thông báo CARD_COMMENTED (13/10/2026): chỉ giữ COMMENT_MENTIONED cho comment.
-- Postgres không có ALTER TYPE ... DROP VALUE → tạo lại enum (cách Prisma sinh khi bỏ giá trị enum).
-- Dòng cũ của type này bị xóa cứng (notification + preference) vì không còn render/được tạo nữa.
DELETE FROM "notifications" WHERE "type" = 'CARD_COMMENTED';
DELETE FROM "notification_preferences" WHERE "type" = 'CARD_COMMENTED';

ALTER TYPE "NotificationType" RENAME TO "NotificationType_old";
CREATE TYPE "NotificationType" AS ENUM ('CARD_ASSIGNED', 'CARD_UPDATED', 'CARD_STATUS_CHANGED', 'COMMENT_MENTIONED', 'BOARD_INVITED', 'INVITATION_ACCEPTED', 'MEMBER_ROLE_CHANGED', 'CARD_DUE_SOON', 'CARD_OVERDUE');
ALTER TABLE "notifications" ALTER COLUMN "type" TYPE "NotificationType" USING ("type"::text::"NotificationType");
ALTER TABLE "notification_preferences" ALTER COLUMN "type" TYPE "NotificationType" USING ("type"::text::"NotificationType");
DROP TYPE "NotificationType_old";
