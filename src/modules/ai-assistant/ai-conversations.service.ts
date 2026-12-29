import { HttpStatus, Injectable } from '@nestjs/common';
import { AiMessageRole, Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { AiMessageBlock, AiProposalState } from './ai-stream-event';
import { CHAT_HISTORY_FILE_TEXT, withChatFiles } from './chat-files';
import { LlmChatMessage } from './llm/llm-provider.interface';
import {
  AiConversationDetailDto,
  AiConversationSummaryDto,
  AiMessageDto,
  UpdateAiProposalDto,
} from './dto/ai-conversation.dto';

const TITLE_MAX = 120;

/** Tiêu đề hội thoại = câu hỏi đầu tiên, cắt gọn 1 dòng. */
export const titleFromContent = (content: string): string => {
  const firstLine = content
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  const text = (firstLine ?? content).replace(/\s+/g, ' ').trim();
  if (!text) {
    return 'New chat';
  }
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1)}…` : text;
};

@Injectable()
export class AiConversationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    userId: number,
    boardId: number,
  ): Promise<{ items: AiConversationSummaryDto[]; total: number }> {
    const where: Prisma.AiConversationWhereInput = {
      userId,
      boardId,
      deletedAt: null,
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.aiConversation.count({ where }),
      this.prisma.aiConversation.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          boardId: true,
          title: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);
    return { items, total };
  }

  /** Hội thoại phải thuộc user hiện tại (và board nếu truyền) — không thì 404. */
  async getOwned(id: number, userId: number, boardId?: number) {
    const conversation = await this.prisma.aiConversation.findFirst({
      where: {
        id,
        userId,
        deletedAt: null,
        ...(boardId !== undefined ? { boardId } : {}),
      },
      select: {
        id: true,
        boardId: true,
        title: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!conversation) {
      throw new BusinessException(
        ErrorCode.AI_CONVERSATION_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }
    return conversation;
  }

  async getDetail(
    id: number,
    userId: number,
  ): Promise<AiConversationDetailDto> {
    const conversation = await this.getOwned(id, userId);
    const messages = await this.prisma.aiMessage.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        role: true,
        content: true,
        blocks: true,
        createdAt: true,
      },
    });
    return {
      ...conversation,
      messages: messages.map((message) => this.toMessageDto(message)),
    };
  }

  create(userId: number, boardId: number, title: string) {
    return this.prisma.aiConversation.create({
      data: { userId, boardId, title },
      select: {
        id: true,
        boardId: true,
        title: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async appendMessage(
    conversationId: number,
    role: AiMessageRole,
    content: string,
    blocks: AiMessageBlock[] | null,
  ) {
    const [message] = await this.prisma.$transaction([
      this.prisma.aiMessage.create({
        data: {
          conversationId,
          role,
          content,
          blocks:
            blocks === null
              ? Prisma.JsonNull
              : (blocks as unknown as Prisma.InputJsonValue),
        },
        select: { id: true, createdAt: true },
      }),
      // Đẩy hội thoại lên đầu danh sách.
      this.prisma.aiConversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
        select: { id: true },
      }),
    ]);
    return message;
  }

  /**
   * History text-only cho model: `limit` message gần nhất, bắt đầu bằng user.
   * File kèm tin nhắn cũng được ghép lại để hỏi tiếp về file; quá trần chữ thì
   * file cũ hơn chỉ còn tên.
   */
  async loadHistory(
    conversationId: number,
    limit: number,
  ): Promise<LlmChatMessage[]> {
    const rows = await this.prisma.aiMessage.findMany({
      where: { conversationId, content: { not: '' } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { role: true, content: true, blocks: true },
    });
    let budget = CHAT_HISTORY_FILE_TEXT;
    const history: LlmChatMessage[] = rows
      .map((row): LlmChatMessage => {
        if (row.role !== AiMessageRole.USER) {
          return { role: 'assistant', content: row.content };
        }
        const files = this.parseBlocks(row.blocks).flatMap((block) => {
          if (block.kind !== 'file') {
            return [];
          }
          const fits = block.text.length <= budget;
          budget -= fits ? block.text.length : 0;
          return [
            {
              name: block.name,
              text: fits ? block.text : '[Content omitted: older file]',
            },
          ];
        });
        return { role: 'user', content: withChatFiles(row.content, files) };
      })
      .reverse();
    while (history.length > 0 && history[0].role !== 'user') {
      history.shift();
    }
    return history;
  }

  /**
   * Khi user bấm "Thử lại": bỏ lượt cuối (assistant lỗi + user message của
   * lượt đó) để chèn lại sạch sẽ.
   */
  async rollbackLastTurn(conversationId: number): Promise<void> {
    const last = await this.prisma.aiMessage.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: 2,
      select: { id: true, role: true },
    });
    const ids: number[] = [];
    if (last[0]?.role === AiMessageRole.ASSISTANT) {
      ids.push(last[0].id);
      if (last[1]?.role === AiMessageRole.USER) {
        ids.push(last[1].id);
      }
    } else if (last[0]?.role === AiMessageRole.USER) {
      ids.push(last[0].id);
    }
    if (ids.length > 0) {
      await this.prisma.aiMessage.deleteMany({ where: { id: { in: ids } } });
    }
  }

  async softDelete(id: number, userId: number): Promise<{ id: number }> {
    await this.getOwned(id, userId);
    await this.prisma.aiConversation.update({
      where: { id },
      data: { deletedAt: new Date() },
      select: { id: true },
    });
    return { id };
  }

  /**
   * FE báo trạng thái đề xuất (đã áp dụng/huỷ/lỗi) để khi tải lại không
   * hiện lại nút Áp dụng → tránh tạo trùng card.
   */
  async patchProposal(
    conversationId: number,
    userId: number,
    proposalId: string,
    dto: UpdateAiProposalDto,
  ): Promise<AiProposalState> {
    await this.getOwned(conversationId, userId);
    const messages = await this.prisma.aiMessage.findMany({
      where: { conversationId, role: AiMessageRole.ASSISTANT },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, blocks: true },
    });

    for (const message of messages) {
      const blocks = this.parseBlocks(message.blocks);
      const index = blocks.findIndex(
        (block) =>
          block.kind === 'proposal' && block.state.proposal.id === proposalId,
      );
      if (index === -1) {
        continue;
      }
      const block = blocks[index];
      if (block.kind !== 'proposal') {
        continue;
      }
      const nextState: AiProposalState = {
        ...block.state,
        status: dto.status,
        resultCardId: dto.resultCardId ?? block.state.resultCardId,
        resultCardCode: dto.resultCardCode ?? block.state.resultCardCode,
        error: dto.error,
        itemResults: dto.itemResults ?? block.state.itemResults,
      };
      blocks[index] = { kind: 'proposal', state: nextState };
      await this.prisma.aiMessage.update({
        where: { id: message.id },
        data: { blocks: blocks as unknown as Prisma.InputJsonValue },
        select: { id: true },
      });
      return nextState;
    }

    throw new BusinessException(
      ErrorCode.AI_PROPOSAL_NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
  }

  private parseBlocks(value: Prisma.JsonValue | null): AiMessageBlock[] {
    return Array.isArray(value) ? (value as unknown as AiMessageBlock[]) : [];
  }

  private toMessageDto(message: {
    id: number;
    role: AiMessageRole;
    content: string;
    blocks: Prisma.JsonValue | null;
    createdAt: Date;
  }): AiMessageDto {
    return {
      id: message.id,
      role: message.role,
      content: message.content,
      blocks: this.parseBlocks(message.blocks),
      createdAt: message.createdAt,
    };
  }
}
