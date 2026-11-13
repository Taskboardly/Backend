/**
 * Lỗi HTTP từ provider không dùng SDK riêng (Gemini, OpenAI-compatible).
 * AiChatService map `status` sang mã lỗi gửi FE (401/403 → key sai, 429 → hết hạn mức).
 */
export class LlmApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'LlmApiError';
  }
}
