import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { ConfigKey } from '@common/enums/config-key.enum';
import { AiUsage } from '../ai-stream-event';
import { ToolInputError } from '../tools/tool-context';
import {
  LlmChatOptions,
  LlmMedia,
  LlmProvider,
  LlmStructuredOptions,
  LlmStructuredResult,
  LlmTool,
} from './llm-provider.interface';

type BetaMessageParam = Anthropic.Beta.BetaMessageParam;
type BetaTool = Anthropic.Beta.BetaTool;
type BetaToolUseBlock = Anthropic.Beta.BetaToolUseBlock;
type BetaToolResultBlockParam = Anthropic.Beta.BetaToolResultBlockParam;

/** Số vòng gọi tool tối đa trong một lượt chat. */
const MAX_TOOL_ITERATIONS = 8;
/** Vòng lặp lại tối đa khi input tool không parse được JSON. */
const MAX_JSON_RETRIES = 2;

@Injectable()
export class ClaudeProvider extends LlmProvider {
  private readonly logger = new Logger(ClaudeProvider.name);
  private client: Anthropic | null = null;

  constructor(private readonly config: ConfigService) {
    super();
  }

  isConfigured(): boolean {
    return !!this.config.get<string>(ConfigKey.AI_ANTHROPIC_API_KEY);
  }

  private getClient(): Anthropic {
    if (!this.client) {
      const workspaceId = this.config.get<string>(
        ConfigKey.AI_ANTHROPIC_WORKSPACE_ID,
      );
      this.client = new Anthropic({
        apiKey: this.config.getOrThrow<string>(ConfigKey.AI_ANTHROPIC_API_KEY),
        maxRetries: 2,
        // Key cấp tổ chức (không gắn workspace) bắt buộc phải kèm header này.
        ...(workspaceId
          ? { defaultHeaders: { 'anthropic-workspace-id': workspaceId } }
          : {}),
      });
    }
    return this.client;
  }

  async chat(options: LlmChatOptions): Promise<AiUsage> {
    const client = this.getClient();
    const model =
      this.config.get<string>(ConfigKey.AI_MODEL) ?? 'claude-opus-5-5';
    const maxTokens =
      this.config.get<number>(ConfigKey.AI_MAX_OUTPUT_TOKENS) ?? 8000;

    const tools: BetaTool[] = options.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as BetaTool['input_schema'],
    }));
    const messages: BetaMessageParam[] = options.messages.map((message) => ({
      role: message.role,
      content: message.content,
    }));

    const usage: AiUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      iterations: 0,
    };
    let jsonRetries = 0;

    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: maxTokens,
          system: [
            {
              type: 'text',
              text: options.system,
              cache_control: { type: 'ephemeral' },
            },
          ],
          messages,
          ...(tools.length > 0 ? { tools } : {}),
          output_config: { effort: 'medium' },
          // Nếu model từ chối vì safety classifier, API tự chạy lại trên model
          // fallback mặc định trong cùng request.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal: options.signal },
      );

      stream.on('text', (delta) => {
        if (delta) {
          options.emit({ type: 'token', text: delta });
        }
      });

      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await stream.finalMessage();
        jsonRetries = 0;
      } catch (error) {
        if (error instanceof Anthropic.APIError || options.signal?.aborted) {
          throw error;
        }
        if (jsonRetries++ >= MAX_JSON_RETRIES) {
          throw error;
        }
        this.logger.warn('Tool input was not parseable JSON, re-issuing turn');
        continue;
      }

      usage.iterations += 1;
      usage.inputTokens += message.usage.input_tokens;
      usage.outputTokens += message.usage.output_tokens;
      usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;

      if (message.stop_reason === 'refusal') {
        options.emit({
          type: 'error',
          code: 'AI_REFUSED',
          message: 'The assistant declined this request.',
        });
        break;
      }

      const toolUses = message.content.filter(
        (block): block is BetaToolUseBlock => block.type === 'tool_use',
      );

      if (message.stop_reason === 'max_tokens' && toolUses.length > 0) {
        options.emit({
          type: 'error',
          code: 'AI_OUTPUT_TRUNCATED',
          message: 'The response was cut off. Please try a shorter request.',
        });
        break;
      }

      if (message.stop_reason !== 'tool_use' || toolUses.length === 0) {
        break;
      }

      messages.push({ role: 'assistant', content: message.content });

      const results: BetaToolResultBlockParam[] = [];
      for (const toolUse of toolUses) {
        results.push(await this.runTool(options, toolUse));
      }
      messages.push({ role: 'user', content: results });
    }

    return usage;
  }

  async generateStructured(
    options: LlmStructuredOptions,
  ): Promise<LlmStructuredResult> {
    const model = options.light
      ? (this.config.get<string>(ConfigKey.AI_MODEL_LIGHT) ??
        'claude-haiku-4-5')
      : (this.config.get<string>(ConfigKey.AI_MODEL) ?? 'claude-opus-5-5');
    const message = await this.getClient().messages.create(
      {
        model,
        max_tokens: options.maxTokens ?? 2000,
        system: options.system,
        messages: [{ role: 'user', content: options.prompt }],
        tools: [
          {
            name: options.name,
            description: options.description,
            input_schema: options.schema as Anthropic.Tool['input_schema'],
          },
        ],
        tool_choice: { type: 'tool', name: options.name },
      },
      { signal: options.signal },
    );
    const toolUse = message.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
    );
    if (!toolUse) {
      throw new Error('Model did not return structured output.');
    }
    return {
      data: toolUse.input,
      model,
      usage: {
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
        iterations: 1,
      },
    };
  }

  private async runTool(
    options: LlmChatOptions,
    toolUse: BetaToolUseBlock,
  ): Promise<BetaToolResultBlockParam> {
    const tool: LlmTool | undefined = options.tools.find(
      (item) => item.name === toolUse.name,
    );

    if (!tool) {
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        is_error: true,
        content: `Unknown tool "${toolUse.name}".`,
      };
    }

    options.emit({
      type: 'tool_start',
      id: toolUse.id,
      name: tool.name,
      label: tool.label,
    });

    try {
      const result = await tool.run(toolUse.input);
      options.emit({
        type: 'tool_result',
        id: toolUse.id,
        name: tool.name,
        ok: true,
        summary: result.summary,
      });
      for (const event of result.events ?? []) {
        options.emit(event);
      }
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: result.media?.length
          ? [
              { type: 'text', text: result.content },
              ...result.media.map(toClaudeMediaBlock),
            ]
          : result.content,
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
        id: toolUse.id,
        name: tool.name,
        ok: false,
        summary: isInputError ? error.message : 'Lỗi',
      });

      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        is_error: true,
        content: message,
      };
    }
  }
}

/** Ảnh → block image; PDF → block document (Claude đọc cả bố cục, bảng). */
function toClaudeMediaBlock(
  media: LlmMedia,
):
  | Anthropic.Beta.BetaImageBlockParam
  | Anthropic.Beta.BetaRequestDocumentBlock {
  if (media.mimeType === 'application/pdf') {
    return {
      type: 'document',
      source: {
        type: 'base64',
        media_type: 'application/pdf',
        data: media.base64,
      },
    };
  }
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type:
        media.mimeType as Anthropic.Beta.BetaBase64ImageSource['media_type'],
      data: media.base64,
    },
  };
}
