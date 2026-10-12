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

export interface LlmToolResult {
  /** Nội dung trả cho model. */
  content: string;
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

export abstract class LlmProvider {
  abstract isConfigured(): boolean;
  /** Chạy trọn vòng lặp chat + tool calling, stream token qua `emit`. */
  abstract chat(options: LlmChatOptions): Promise<AiUsage>;
}
