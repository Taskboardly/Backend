-- DB chỉ lưu key file; URL công khai ghép lúc trả response từ env
-- (UPLOAD_BASE_URL / S3_PUBLIC_URL). Đổi domain hay CDN không phải sửa dữ liệu.
--
-- users.avatar: bỏ phần host của link upload cũ, giữ nguyên ảnh Google (URL ngoài).
-- Thứ tự: xử lý host S3 trước để không cắt nhầm prefix `uploads/` trong key S3.
--   https://<bucket>.s3.<region>.amazonaws.com/attachments/x.png -> attachments/x.png
--   https://<domain>/uploads/x.png, /uploads/x.png              -> x.png
UPDATE "users"
SET "avatar" = regexp_replace("avatar", '^https?://[^/]+\.amazonaws\.com/', '')
WHERE "avatar" ~ '^https?://[^/]+\.amazonaws\.com/';

UPDATE "users"
SET "avatar" = regexp_replace("avatar", '^.*/uploads/', '')
WHERE "avatar" LIKE '%/uploads/%';

-- Chỉ giữ avatar là key upload (local/S3) hoặc ảnh Google. URL ngoài khác
-- (ghi qua PATCH /me cũ, nay đã bỏ) có thể là tracking pixel → NULL,
-- FE hiện chữ cái đầu thay ảnh.
UPDATE "users"
SET "avatar" = NULL
WHERE "avatar" IS NOT NULL
  AND "avatar" !~  '^([a-z0-9_-]+/)?[0-9a-fA-F-]{36}\.[a-z0-9]{2,5}$'
  AND "avatar" !~* '^https://[a-z0-9.-]+\.googleusercontent\.com/';

-- attachments.file_url không còn được ghi (link tải đi qua endpoint download
-- theo file_key). Chỉ bỏ NOT NULL ở release này để rollback về image cũ vẫn
-- insert được; DROP COLUMN ở migration kế tiếp khi release đã ổn định.
ALTER TABLE "attachments" ALTER COLUMN "file_url" DROP NOT NULL;
