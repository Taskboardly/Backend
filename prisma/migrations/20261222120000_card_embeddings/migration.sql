-- Embedding của card cho tìm kiếm ngữ nghĩa / phát hiện card trùng (AI).
-- Bảng mới, không đụng dữ liệu cũ; được điền dần khi tính năng AI dùng tới.

-- CreateTable
CREATE TABLE "card_embeddings" (
    "card_id" INTEGER NOT NULL,
    "board_id" INTEGER NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "vector" DOUBLE PRECISION[],
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "card_embeddings_pkey" PRIMARY KEY ("card_id")
);

-- CreateIndex
CREATE INDEX "idx_card_embeddings_board_model" ON "card_embeddings"("board_id", "model");

-- AddForeignKey
ALTER TABLE "card_embeddings" ADD CONSTRAINT "card_embeddings_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
