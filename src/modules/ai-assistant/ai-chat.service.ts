import { HttpException, Injectable, Logger } from '@nestjs/common';
import { AiMessageRole, BoardMemberRole } from '@prisma/client';
import { Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { PrismaService } from '@database/prisma/prisma.service';
import { JwtPayload } from '@/types/jwt-payload.type';
import {
  BOARD_CONTRIBUTOR_ROLES,
  BOARD_MANAGER_ROLES,
  BoardAccessService,
} from '@modules/boards/board-access.service';
import { AiStreamEvent } from './ai-stream-event';
import { LlmApiError } from './llm/llm-api-error';
import {
  AiConversationsService,
  titleFromContent,
} from './ai-conversations.service';
import { AiBoardContextService } from './board-context.service';
import { AiQuotaService } from './ai-quota.service';
import { CardSimilarityService } from './similarity/card-similarity.service';
import { StorageService } from '@shared/storage/storage.service';
import { BlockRecorder } from './block-recorder';
import { AiChatFile, cleanFileText, withChatFiles } from './chat-files';
import { AiAppliedActionDto, AiChatRequestDto } from './dto/ai-chat.dto';
import {
  LlmChatMessage,
  LlmProvider,
  LlmTool,
} from './llm/llm-provider.interface';
import { buildSystemPrompt } from './prompts/system.prompt';
import { AiToolContext, buildTools } from './tools';

/** Số message gần nhất (từ DB) gửi lên model. */
const MAX_HISTORY_MESSAGES = 30;

export interface AiChatSession {
  user: JwtPayload;
  role: BoardMemberRole;
  boardId: number;
  system: string;
  tools: LlmTool[];
  /** Lịch sử text-only đã lưu (không gồm message mới). */
  history: LlmChatMessage[];
  /** Message mới của user (đã ghép ghi chú appliedActions nếu có). */
  userTurn: string;
  /** Nội dung gốc để lưu DB. */
  content: string;
  /** File kèm tin nhắn, lưu ở `blocks` để lượt sau vẫn đọc được. */
  files: AiChatFile[];
  conversation: { id: number; title: string } | null;
}

/** Ghi SSE: `event: <type>\ndata: <json>\n\n`. */
class SseWriter {
  private closed = false;

  constructor(private readonly res: Response) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    // no-transform: để middleware compression không buffer stream.
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
  }

  send(event: AiStreamEvent): void {
    if (this.closed || this.res.writableEnded) {
      return;
    }
    this.res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    const flushable = this.res as Response & { flush?: () => void };
    flushable.flush?.();
  }

  end(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (!this.res.writableEnded) {
      this.res.end();
    }
  }
}

@Injectable()
export class AiChatService {
  private readonly logger = new Logger(AiChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly boardAccessService: BoardAccessService,
    private readonly boardContextService: AiBoardContextService,
    private readonly conversations: AiConversationsService,
    private readonly llm: LlmProvider,
    private readonly quota: AiQuotaService,
    private readonly similarity: CardSimilarityService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Kiểm tra quyền + dựng ngữ cảnh + nạp lịch sử. Ném HttpException bình
   * thường (403/404) TRƯỚC khi mở SSE để FE nhận JSON error chuẩn.
   */
  async prepare(
    user: JwtPayload,
    dto: AiChatRequestDto,
  ): Promise<AiChatSession> {
    const member = await this.boardAccessService.ensureMember(
      dto.boardId,
      user.userId,
    );

    // Sau kiểm quyền (người ngoài board không tiêu hạn mức), trước khi gọi LLM.
    await this.quota.consume(user.userId);

    const conversation = dto.conversationId
      ? await this.conversations.getOwned(
          dto.conversationId,
          user.userId,
          dto.boardId,
        )
      : null;

    if (conversation && dto.retry) {
      await this.conversations.rollbackLastTurn(conversation.id);
    }

    const [board, history] = await Promise.all([
      this.boardContextService.load(dto.boardId),
      conversation
        ? this.conversations.loadHistory(conversation.id, MAX_HISTORY_MESSAGES)
        : Promise.resolve([] as LlmChatMessage[]),
    ]);

    const canWrite = BOARD_CONTRIBUTOR_ROLES.includes(member.role);
    const canDelete = BOARD_MANAGER_ROLES.includes(member.role);
    const today = new Date().toISOString().slice(0, 10);

    const toolContext: AiToolContext = {
      boardId: dto.boardId,
      userId: user.userId,
      role: member.role,
      canWrite,
      canDelete,
      board,
      today,
      prisma: this.prisma,
      boardContext: this.boardContextService,
      similarity: this.similarity,
      storage: this.storage,
    };

    const content = dto.content.trim();
    const files = (dto.files ?? []).map((file) => ({
      name: file.name,
      text: cleanFileText(file.text),
    }));
    const question = withChatFiles(content, files);
    const note = this.describeAppliedActions(dto.appliedActions);

    return {
      user,
      role: member.role,
      boardId: dto.boardId,
      tools: buildTools(toolContext),
      system: buildSystemPrompt({
        board,
        me: board.members.find((item) => item.userId === user.userId),
        canWrite,
        canDelete,
        today,
        context: dto.context,
      }),
      history,
      userTurn: note ? `${note}\n\n${question}` : question,
      content,
      files,
      conversation: conversation
        ? { id: conversation.id, title: conversation.title }
        : null,
    };
  }

  /** Stream trả lời qua SSE và lưu lượt chat. Không ném lỗi ra ngoài. */
  async stream(session: AiChatSession, res: Response): Promise<void> {
    const sse = new SseWriter(res);
    const abort = new AbortController();
    // Chỉ huỷ khi client đóng kết nối trước khi stream xong. Không nghe
    // req 'close': từ Node 16 sự kiện đó báo "đã đọc xong body request",
    // không phải "client đã rời đi".
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });
    const startedAt = Date.now();
    const recorder = new BlockRecorder();
    let conversation = session.conversation;

    try {
      if (!this.llm.isConfigured()) {
        sse.send({
          type: 'error',
          code: 'AI_NOT_CONFIGURED',
          message:
            'AI assistant is not configured on the server (missing API key).',
        });
        return;
      }

      if (!conversation) {
        const created = await this.conversations.create(
          session.user.userId,
          session.boardId,
          titleFromContent(session.content),
        );
        conversation = { id: created.id, title: created.title };
      }
      sse.send({
        type: 'conversation',
        id: conversation.id,
        title: conversation.title,
        isNew: session.conversation === null,
      });

      await this.conversations.appendMessage(
        conversation.id,
        AiMessageRole.USER,
        session.content,
        [
          ...session.files.map((file) => ({ kind: 'file' as const, ...file })),
          { kind: 'text' as const, text: session.content },
        ],
      );

      const usage = await this.llm.chat({
        system: session.system,
        messages: [
          ...session.history,
          { role: 'user', content: session.userTurn },
        ],
        tools: session.tools,
        signal: abort.signal,
        emit: (event) => {
          recorder.record(event);
          sse.send(event);
        },
      });

      this.logger.log(
        JSON.stringify({
          event: 'ai_chat',
          userId: session.user.userId,
          boardId: session.boardId,
          conversationId: conversation.id,
          role: session.role,
          ...usage,
          durationMs: Date.now() - startedAt,
        }),
      );
      sse.send({ type: 'done', usage });
    } catch (error) {
      if (!abort.signal.aborted) {
        const event = this.toErrorEvent(error);
        recorder.record(event);
        sse.send(event);
      }
    } finally {
      await this.persistAssistantTurn(conversation, recorder);
      sse.end();
    }
  }

  /** Lỗi HTTP từ provider không có SDK (Gemini, OpenAI-compatible). */
  private toProviderErrorEvent(status: number, message: string): AiStreamEvent {
    // Gemini trả 400 "Please pass a valid API key" thay vì 401.
    const badKey = status === 400 && /api[ _-]?key/i.test(message);
    if (status === 401 || status === 403 || badKey) {
      this.logger.error(`LLM authentication failed (${status})`, message);
      return {
        type: 'error',
        code: 'AI_AUTH_FAILED',
        message: 'AI provider rejected the API key.',
      };
    }
    if (status === 429) {
      this.logger.warn(`LLM rate limited: ${message}`);
      return {
        type: 'error',
        code: 'AI_RATE_LIMITED',
        message: 'AI provider rate limit reached. Please retry in a moment.',
      };
    }
    this.logger.error(`LLM API error ${status}`, message);
    return {
      type: 'error',
      code: 'AI_UPSTREAM_ERROR',
      message: 'AI provider returned an error. Please try again.',
    };
  }

  private async persistAssistantTurn(
    conversation: { id: number } | null,
    recorder: BlockRecorder,
  ): Promise<void> {
    if (!conversation || !recorder.hasContent) {
      return;
    }
    try {
      await this.conversations.appendMessage(
        conversation.id,
        AiMessageRole.ASSISTANT,
        recorder.text(),
        recorder.toBlocks(),
      );
    } catch (error) {
      this.logger.error(
        'Failed to persist assistant message',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private describeAppliedActions(
    actions?: AiAppliedActionDto[],
  ): string | null {
    if (!actions || actions.length === 0) {
      return null;
    }
    const lines = actions.map((action) => {
      // Ghi cả mã lẫn id: chỉ có mã thì model dễ đoán id từ số trong mã.
      const target = [
        action.cardCode,
        action.cardId ? `cardId ${action.cardId}` : undefined,
      ]
        .filter(Boolean)
        .join(', ');
      const bulk =
        action.type === 'create_cards' || action.type === 'update_cards';
      if (bulk && action.result === 'applied') {
        const extra = [
          action.skippedCount
            ? `${action.skippedCount} unchecked by the user`
            : '',
          action.failedCount ? `${action.failedCount} failed` : '',
        ]
          .filter(Boolean)
          .join(', ');
        return `- Proposal ${action.proposalId} (${action.type}) was APPLIED: ${action.cardCodes?.join(', ') || 'no card'}${extra ? ` (${extra})` : ''}.${action.error ? ` Errors: ${action.error}` : ''}`;
      }
      switch (action.result) {
        case 'applied':
          return `- Proposal ${action.proposalId} (${action.type}) was APPLIED by the user${target ? ` → ${target}` : ''}.`;
        case 'cancelled':
          return `- Proposal ${action.proposalId} (${action.type}) was CANCELLED by the user.`;
        default:
          return `- Proposal ${action.proposalId} (${action.type}) FAILED when applied${action.error ? `: ${action.error}` : ''}.`;
      }
    });
    return `[System note — results of earlier proposals]\n${lines.join('\n')}`;
  }

  private toErrorEvent(error: unknown): AiStreamEvent {
    if (error instanceof LlmApiError) {
      return this.toProviderErrorEvent(error.status, error.message);
    }
    if (error instanceof Anthropic.AuthenticationError) {
      this.logger.error('Anthropic authentication failed', error.message);
      return {
        type: 'error',
        code: 'AI_AUTH_FAILED',
        message: 'AI provider rejected the API key.',
      };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return {
        type: 'error',
        code: 'AI_RATE_LIMITED',
        message: 'AI provider rate limit reached. Please retry in a moment.',
      };
    }
    if (error instanceof Anthropic.APIError) {
      this.logger.error(
        `Anthropic API error ${error.status ?? ''}`,
        error.message,
      );
      return {
        type: 'error',
        code: 'AI_UPSTREAM_ERROR',
        message: 'AI provider returned an error. Please try again.',
      };
    }
    if (error instanceof HttpException) {
      const body = error.getResponse() as {
        errorCode?: string;
        message?: string;
      };
      return {
        type: 'error',
        code: body.errorCode ?? 'HTTP_ERROR',
        message: body.message ?? error.message,
      };
    }

    this.logger.error(
      'AI chat failed',
      error instanceof Error ? error.stack : String(error),
    );
    return {
      type: 'error',
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
    };
  }
}
