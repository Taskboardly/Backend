-- Token xác minh email / đặt lại mật khẩu không còn lưu plaintext: DB lộ thì
-- không dùng được link trong mail (verify giờ cấp phiên đăng nhập luôn).
-- Link xác minh có hạn 24h (trước đây sống vô hạn).

-- AlterTable
ALTER TABLE "users" ADD COLUMN "verify_token_expires_at" TIMESTAMP(3);

-- Token xác minh đang chờ: băm SHA-256 (hex, cùng cách với crypto.util.hashToken)
-- tại chỗ để link đã gửi vẫn dùng được, và cho hạn 24h kể từ lúc migrate.
UPDATE "users"
SET "verify_token" = encode(sha256(convert_to("verify_token", 'UTF8')), 'hex'),
    "verify_token_expires_at" = NOW() + INTERVAL '24 hours'
WHERE "verify_token" IS NOT NULL;

-- Token đặt lại mật khẩu chỉ sống 1 giờ: huỷ các token đang chờ thay vì băm.
UPDATE "users"
SET "reset_password_token" = NULL,
    "reset_password_expires_at" = NULL
WHERE "reset_password_token" IS NOT NULL;
