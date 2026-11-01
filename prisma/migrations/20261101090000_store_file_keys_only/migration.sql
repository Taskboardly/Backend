-- DB chỉ lưu key file; URL công khai ghép lúc trả response từ env
-- (UPLOAD_BASE_URL / S3_PUBLIC_URL). Đổi domain, CDN hay driver không phải sửa dữ liệu.

-- users.avatar: bỏ phần domain của link upload cũ, giữ nguyên avatar Google (URL ngoài).
--   https://<domain>/uploads/<uuid>.png                       -> <uuid>.png
--   https://<bucket>.s3.<region>.amazonaws.com/attachments/x  -> attachments/x
UPDATE "users"
SET "avatar" = regexp_replace("avatar", '^.*/uploads/', '')
WHERE "avatar" LIKE '%/uploads/%';

UPDATE "users"
SET "avatar" = regexp_replace("avatar", '^https?://[^/]+\.amazonaws\.com/', '')
WHERE "avatar" ~ '^https?://[^/]+\.amazonaws\.com/';

-- attachments: link tải luôn đi qua endpoint download theo file_key, file_url không còn dùng.
ALTER TABLE "attachments" DROP COLUMN "file_url";
