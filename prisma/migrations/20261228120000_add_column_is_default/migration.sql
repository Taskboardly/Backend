-- Đánh dấu cột mặc định của dự án để chặn xoá. Dùng cờ thay vì so tên vì cột
-- đổi tên được qua API.

-- AlterTable
ALTER TABLE "columns" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- Dữ liệu cũ: tên cột là duy nhất trong một board và giao diện chưa có chỗ đổi
-- tên, nên cột mang đúng tên trong DEFAULT_COLUMNS chính là cột mặc định.
UPDATE "columns"
SET "is_default" = true
WHERE "title" IN ('To Do', 'In Progress', 'Resolved', 'Closed');
