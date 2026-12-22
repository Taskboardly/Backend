# Đánh giá trợ lý AI

Khoảng 50 câu hỏi sinh từ dữ liệu của board. Đáp án đúng tính từ DB lúc chạy. Mỗi câu được chấm theo hai tiêu chí: gọi đúng tool và câu trả lời đúng (số liệu, mã card, payload đề xuất).

```bash
# BE đang chạy; user phải là ADMIN/PM của board (có case đề xuất xoá)
EVAL_BOARD_ID=94 EVAL_EMAIL=... EVAL_PASSWORD=... node --env-file=.env scripts/ai-eval/run.mjs
```

- `EVAL_LABEL`: tên lần chạy, mặc định `AI_PROVIDER-AI_MODEL`. Muốn so model thì đổi `.env`, khởi động lại BE rồi chạy lại.
- `EVAL_ONLY=stats,risk`: chỉ chạy các nhóm này. `EVAL_LIMIT=5`: chỉ chạy 5 câu đầu. `EVAL_DELAY_MS`: khoảng nghỉ giữa các câu, mặc định 3000.
- Script chỉ đọc dữ liệu. Đề xuất không được áp dụng. Hội thoại bị xoá sau mỗi câu (`EVAL_KEEP_CONVERSATIONS=1` để giữ lại).
- Kết quả nằm ở `results/` (md/csv/json, không commit). Mỗi câu chạy tốn 1 lượt trong hạn mức AI/ngày.
