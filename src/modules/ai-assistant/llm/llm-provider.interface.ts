import { AiStreamEvent, AiUsage } from '../ai-stream-event';

/**
 * Tool trung lập, không phụ thuộc provider. `run` trả về nội dung cho model
 * (chuỗi JSON) kèm các event bổ sung đẩy xuống FE (cards, proposal…).
 */
export interface LlmTool {
  name: string;
  description: string;
  /** JSON Schema cho input. */
  inputSchema: Record<string, unknown>;
  /** Nhãn ngắn hiện ở UI khi tool đang chạy. */
  label: string;
  run(input: unknown): Promise<LlmToolResult>;
}

/**
 * Nội dung nhị phân tool đưa cho model đọc (ảnh, PDF). Claude nhận trực tiếp
 * trong tool_result; provider kiểu OpenAI nhận ảnh qua image_url, còn PDF thì
 * dùng `fallbackText` (chữ đã trích).
 */
export interface LlmMedia {
  mimeType: string;
  base64: string;
  fallbackText?: string;
}

export interface LlmToolResult {
  /** Nội dung trả cho model. */
  content: string;
  /** Ảnh / PDF kèm theo nội dung (tool read_attachment). */
  media?: LlmMedia[];
  /** Tóm tắt ngắn hiện ở UI. */
  summary: string;
  /** Event bổ sung (cards / proposal) đẩy xuống FE. */
  events?: AiStreamEvent[];
}

export interface LlmChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmChatOptions {
  system: string;
  messages: LlmChatMessage[];
  tools: LlmTool[];
  signal?: AbortSignal;
  emit: (event: AiStreamEvent) => void;
}

export interface LlmStructuredOptions {
  system: string;
  prompt: string;
  /** Tên "tool" ép model gọi — kết quả chính là input của tool này. */
  name: string;
  description: string;
  /** JSON Schema của kết quả. */
  schema: Record<string, unknown>;
  /** true = dùng AI_MODEL_LIGHT (rẻ, nhanh) cho việc nhỏ như điền form. */
  light?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface LlmStructuredResult {
  data: unknown;
  usage: AiUsage;
  model: string;
}

export abstract class LlmProvider {
  abstract isConfigured(): boolean;
  /** Chạy trọn vòng lặp chat + tool calling, stream token qua `emit`. */
  abstract chat(options: LlmChatOptions): Promise<AiUsage>;
  /**
   * Một lượt không stream, ép model trả JSON theo `schema` (qua tool bắt buộc
   * — cách chạy được trên mọi provider). Validate lại ở nơi gọi.
   */
  abstract generateStructured(
    options: LlmStructuredOptions,
  ): Promise<LlmStructuredResult>;
}
