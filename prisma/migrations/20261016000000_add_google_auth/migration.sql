-- Đăng nhập / đăng ký bằng Google.
-- Tài khoản tạo từ Google chưa có mật khẩu nên `password` phải cho phép NULL;
-- `google_id` là `sub` trong Google ID token, duy nhất cho mỗi tài khoản Google.

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "password" DROP NOT NULL;
ALTER TABLE "users" ADD COLUMN "google_id" TEXT;

-- CreateIndex
-- Postgres cho phép nhiều NULL trong unique index nên user chưa liên kết Google vẫn ổn.
CREATE UNIQUE INDEX "uq_users_google_id" ON "users"("google_id");
