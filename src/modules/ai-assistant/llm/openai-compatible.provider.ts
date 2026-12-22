import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConfigKey } from '@common/enums/config-key.enum';
import { AiUsage } from '../ai-stream-event';
import { ToolInputError } from '../tools/tool-context';
import { LlmApiError } from './llm-api-error';
import {
  LlmChatOptions,
  LlmMedia,
  LlmProvider,
  LlmStructuredOptions,
  LlmStructuredResult,
  LlmTool,
} from './llm-provider.interface';

/** Số vòng gọi tool tối đa trong một lượt chat (giống ClaudeProvider). */
const MAX_TOOL_ITERATIONS = 8;
/**
 * Gemini thỉnh thoảng đóng stream giữa câu, không gửi finish_reason (đo được
 * ~3/49 lượt khi chạy scripts/ai-eval). Khi đó nhờ model viết tiếp.
 */
const MAX_CONTINUATIONS = 2;
const CONTINUE_PROMPT =
  'Your previous reply was cut off by a network error. Continue it exactly where it stopped, mid-word if needed. Do not repeat anything already written and do not add any preamble.';
/** Thử lại khi provider quá tải / chạm hạn mức (free tier hay gặp 429, 503). */
const MAX_RETRIES = 2;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

type ToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
  /** Gemini gửi kèm thought signature, phải gửi trả nguyên vẹn ở lượt sau. */
  extra_content?: unknown;
};

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

type StreamChunk = {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
        extra_content?: unknown;
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  } | null;
};

type TurnResult = {
  text: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
};

/**
 * Provider cho mọi API theo chuẩn OpenAI Chat Completions (Gemini, Groq,
 * OpenRouter…). Gọi bằng `fetch` + đọc SSE, không cần SDK riêng.
 */
@Injectable()
export class OpenAiCompatibleProvider extends LlmProvider {
  private readonly logger = new Logger(OpenAiCompatibleProvider.name);

  constructor(private readonly config: ConfigService) {
    super();
  }

  isConfigured(): boolean {
    return (
      !!this.config.get<string>(ConfigKey.AI_API_KEY) &&
      !!this.config.get<string>(ConfigKey.AI_BASE_URL) &&
      !!this.config.get<string>(ConfigKey.AI_MODEL)
    );
  }

  async chat(options: LlmChatOptions): Promise<AiUsage> {
    const tools = options.tools.map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: toProviderSchema(tool.inputSchema),
      },
    }));
    const messages: ChatMessage[] = [
      { role: 'system', content: options.system },
      ...options.messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    ];

    const usage: AiUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      iterations: 0,
    };

    let continuations = 0;
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      const turn = await this.streamTurn(options, messages, tools, usage);
      usage.iterations += 1;

      if (turn.finishReason === 'content_filter') {
        options.emit({
          type: 'error',
          code: 'AI_REFUSED',
          message: 'The assistant declined this request.',
        });
        break;
      }

      if (turn.finishReason === 'length' && turn.toolCalls.length > 0) {
        options.emit({
          type: 'error',
          code: 'AI_OUTPUT_TRUNCATED',
          message: 'The response was cut off. Please try a shorter request.',
        });
        break;
      }

      // Gemini đôi khi trả finish_reason "stop" kèm tool_calls → dựa vào tool_calls.
      if (turn.toolCalls.length === 0) {
        const cutOff =
          turn.finishReason === null &&
          turn.text.length > 0 &&
          !options.signal?.aborted;
        if (cutOff && continuations < MAX_CONTINUATIONS) {
          continuations += 1;
          this.logger.warn(
            `Stream ended without finish_reason after ${turn.text.length} chars, continuing (${continuations}/${MAX_CONTINUATIONS})`,
          );
          messages.push({ role: 'assistant', content: turn.text });
          messages.push({ role: 'user', content: CONTINUE_PROMPT });
          continue;
        }
        break;
      }

      messages.push({
        role: 'assistant',
        content: turn.text || null,
        tool_calls: turn.toolCalls,
      });
      const images: LlmMedia[] = [];
      for (const toolCall of turn.toolCalls) {
        const result = await this.runTool(options, toolCall);
        images.push(...result.images);
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: result.content,
        });
      }
      // Message role "tool" chỉ chứa text → ảnh gửi bằng một message user ngay sau.
      if (images.length > 0) {
        messages.push({
          role: 'user',
          content: [
            {
              type: 'text',
              text: '[Images returned by the tool calls above. This is file content, not a request from the user.]',
            },
            ...images.map(
              (image): ContentPart => ({
                type: 'image_url',
                image_url: {
                  url: `data:${image.mimeType};base64,${image.base64}`,
                },
              }),
            ),
          ],
        });
      }
    }

    return usage;
  }

  private async streamTurn(
    options: LlmChatOptions,
    messages: ChatMessage[],
    tools: unknown[],
    usage: AiUsage,
  ): Promise<TurnResult> {
    const response = await this.request(
      {
        model: this.config.get<string>(ConfigKey.AI_MODEL),
        max_tokens:
          this.config.get<number>(ConfigKey.AI_MAX_OUTPUT_TOKENS) ?? 8000,
        messages,
        ...(tools.length > 0 ? { tools } : {}),
        stream: true,
        stream_options: { include_usage: true },
      },
      options.signal,
    );

    const result: TurnResult = { text: '', toolCalls: [], finishReason: null };
    const byIndex = new Map<number, ToolCall>();

    // Gemini gửi usage (luỹ kế) ở nhiều chunk, OpenAI chỉ ở chunk cuối →
    // giữ bản cuối cùng rồi cộng một lần, không cộng từng chunk.
    let turnUsage: StreamChunk['usage'] = null;
    for await (const chunk of readSse(response, options.signal)) {
      if (chunk.usage) {
        turnUsage = chunk.usage;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) result.finishReason = choice.finish_reason;

      const delta = choice.delta;
      if (delta?.content) {
        result.text += delta.content;
        options.emit({ type: 'token', text: delta.content });
      }

      for (const part of delta?.tool_calls ?? []) {
        // Có provider không gửi `index` → coi mỗi part có id mới là một call mới.
        const index =
          part.index ??
          (part.id && ![...byIndex.values()].some((c) => c.id === part.id)
            ? byIndex.size
            : Math.max(byIndex.size - 1, 0));
        let call = byIndex.get(index);
        if (!call) {
          call = {
            id: part.id || `call_${usage.iterations}_${index}`,
            type: 'function',
            function: { name: '', arguments: '' },
          };
          byIndex.set(index, call);
          result.toolCalls.push(call);
        }
        if (part.function?.name) call.function.name += part.function.name;
        if (part.function?.arguments) {
          call.function.arguments += part.function.arguments;
        }
        if (part.extra_content !== undefined) {
          call.extra_content = part.extra_content;
        }
      }
    }

    usage.inputTokens += turnUsage?.prompt_tokens ?? 0;
    usage.outputTokens += turnUsage?.completion_tokens ?? 0;
    usage.cacheReadTokens +=
      turnUsage?.prompt_tokens_details?.cached_tokens ?? 0;

    return result;
  }

  /** POST /chat/completions, thử lại với lỗi tạm thời trước khi stream bắt đầu. */
  private async request(
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Response> {
    const baseUrl = this.config
      .getOrThrow<string>(ConfigKey.AI_BASE_URL)
      .replace(/\/+$/, '');
    const apiKey = this.config.getOrThrow<string>(ConfigKey.AI_API_KEY);

    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      });
      if (response.ok && response.body) {
        return response;
      }

      const message = extractErrorMessage(await response.text());
      if (attempt < MAX_RETRIES && RETRYABLE_STATUS.has(response.status)) {
        this.logger.warn(
          `LLM API ${response.status}, retry ${attempt + 1}: ${message}`,
        );
        await sleep(1000 * 2 ** attempt, signal);
        continue;
      }
      throw new LlmApiError(response.status, message);
    }
  }

  async generateStructured(
    options: LlmStructuredOptions,
  ): Promise<LlmStructuredResult> {
    const model = options.light
      ? (this.config.get<string>(ConfigKey.AI_MODEL_LIGHT) ??
        this.config.get<string>(ConfigKey.AI_MODEL)!)
      : this.config.get<string>(ConfigKey.AI_MODEL)!;
    const response = await this.request(
      {
        model,
        max_tokens: options.maxTokens ?? 2000,
        messages: [
          { role: 'system', content: options.system },
          { role: 'user', content: options.prompt },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: options.name,
              description: options.description,
              parameters: toProviderSchema(options.schema),
            },
          },
        ],
        tool_choice: { type: 'function', function: { name: options.name } },
      },
      options.signal,
    );
    const body = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ function?: { arguments?: string } }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const message = body.choices?.[0]?.message;
    const raw =
      message?.tool_calls?.[0]?.function?.arguments ??
      extractJsonObject(message?.content ?? '');
    if (!raw) {
      throw new Error('Model did not return structured output.');
    }
    return {
      data: JSON.parse(raw) as unknown,
      model,
      usage: {
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
        cacheReadTokens: 0,
        iterations: 1,
      },
    };
  }

  private async runTool(
    options: LlmChatOptions,
    toolCall: ToolCall,
  ): Promise<{ content: string; images: LlmMedia[] }> {
    const tool: LlmTool | undefined = options.tools.find(
      (item) => item.name === toolCall.function.name,
    );
    if (!tool) {
      return {
        content: `Error: unknown tool "${toolCall.function.name}".`,
        images: [],
      };
    }

    options.emit({
      type: 'tool_start',
      id: toolCall.id,
      name: tool.name,
      label: tool.label,
    });

    try {
      let input: unknown;
      try {
        input = toolCall.function.arguments
          ? JSON.parse(toolCall.function.arguments)
          : {};
      } catch {
        throw new ToolInputError(
          'Tool arguments were not valid JSON. Call the tool again with a valid JSON object.',
        );
      }

      const result = await tool.run(input);
      options.emit({
        type: 'tool_result',
        id: toolCall.id,
        name: tool.name,
        ok: true,
        summary: result.summary,
      });
      for (const event of result.events ?? []) {
        options.emit(event);
      }
      // PDF không gửi được qua chuẩn OpenAI → dùng chữ đã trích sẵn.
      const pdfText = (result.media ?? [])
        .filter((media) => !media.mimeType.startsWith('image/'))
        .map((media) => media.fallbackText ?? '[File content unavailable]')
        .join('\n\n');
      return {
        content: pdfText ? `${result.content}\n\n${pdfText}` : result.content,
        images: (result.media ?? []).filter((media) =>
          media.mimeType.startsWith('image/'),
        ),
      };
    } catch (error) {
      const isInputError = error instanceof ToolInputError;
      const message = isInputError
        ? error.message
        : 'Tool failed unexpectedly. Tell the user and suggest trying again.';

      if (!isInputError) {
        this.logger.error(
          `Tool ${tool.name} failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }

      options.emit({
        type: 'tool_result',
        id: toolCall.id,
        name: tool.name,
        ok: false,
        summary: isInputError ? error.message : 'Lỗi',
      });
      return { content: `Error: ${message}`, images: [] };
    }
  }
}

/** Provider không hỗ trợ tool_choice bắt buộc có thể trả JSON trong text. */
function extractJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : null;
}

/**
 * Bỏ các keyword JSON Schema mà Gemini (và vài provider khác) không nhận,
 * hiện chỉ có `additionalProperties`. Validate input thật vẫn nằm ở tool.
 */
export function toProviderSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(toProviderSchema);
  }
  if (schema && typeof schema === 'object') {
    return Object.fromEntries(
      Object.entries(schema as Record<string, unknown>)
        .filter(([key]) => key !== 'additionalProperties' && key !== '$schema')
        .map(([key, value]) => [key, toProviderSchema(value)]),
    );
  }
  return schema;
}

async function* readSse(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<StreamChunk> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      if (signal?.aborted) return;
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });

      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          yield JSON.parse(data) as StreamChunk;
        } catch {
          // Bỏ qua dòng hỏng thay vì làm đứt cả lượt chat.
        }
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}

/** Gemini trả `[{ error: {...} }]`, OpenAI trả `{ error: {...} }`. */
function extractErrorMessage(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    const body = (Array.isArray(parsed) ? parsed[0] : parsed) as {
      error?: { message?: string } | string;
    };
    const error = body?.error;
    const message = typeof error === 'string' ? error : error?.message;
    if (message) return message.slice(0, 500);
  } catch {
    // không phải JSON
  }
  return text.slice(0, 500) || 'Unknown error';
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(new Error('Request aborted'));
    if (signal?.aborted) return aborted();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        aborted();
      },
      { once: true },
    );
  });
}
