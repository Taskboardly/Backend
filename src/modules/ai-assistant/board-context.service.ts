import { HttpStatus, Injectable } from '@nestjs/common';
import { BoardMemberRole, Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { StorageService } from '@shared/storage/storage.service';
import { AiCardSummary } from './ai-stream-event';

export type AiBoardColumn = {
  id: number;
  title: string;
  statusColor: string;
  position: number;
  /** Cột được coi là "đã xong" (suy ra từ tên: done/closed/hoàn thành…). */
  isDoneLike: boolean;
};

export type AiBoardMember = {
  userId: number;
  displayName: string;
  email: string;
  role: BoardMemberRole;
};

export type AiBoardContext = {
  id: number;
  title: string;
  boardCode: string;
  description: string | null;
  columns: AiBoardColumn[];
  members: AiBoardMember[];
  issueTypes: { id: number; name: string }[];
  versions: {
    id: number;
    name: string;
    startDate: string | null;
    endDate: string | null;
  }[];
};

// "Xong" đứng một mình cũng là cột đã xong, nhưng "Chưa xong", "Sắp xong",
// "Gần xong" thì không.
const DONE_LIKE_PATTERN =
  /\b(done|closed?|complete[d]?|finish(ed)?|resolved|released|shipped)\b|hoàn thành|hoàn tất|(?<!(?:chưa|sắp|gần)\s)\bxong\b|đóng/iu;

export const isDoneLikeColumnTitle = (title: string): boolean =>
  DONE_LIKE_PATTERN.test(title);

export const aiCardSelect = {
  id: true,
  boardId: true,
  cardCode: true,
  title: true,
  description: true,
  priority: true,
  columnId: true,
  column: { select: { id: true, title: true, statusColor: true } },
  assigneeUserId: true,
  assignee: { select: { id: true, displayName: true, avatar: true } },
  issueTypeId: true,
  issueType: { select: { id: true, name: true } },
  versionId: true,
  version: { select: { id: true, name: true } },
  startDate: true,
  dueDate: true,
  estimatedHours: true,
  actualHours: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CardSelect;

export type AiCardRecord = Prisma.CardGetPayload<{
  select: typeof aiCardSelect;
}>;

export const toIsoDate = (value: Date | null | undefined): string | null =>
  value ? value.toISOString().slice(0, 10) : null;

@Injectable()
export class AiBoardContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
  ) {}

  async load(boardId: number): Promise<AiBoardContext> {
    const board = await this.prisma.board.findFirst({
      where: { id: boardId, deletedAt: null },
      select: {
        id: true,
        title: true,
        boardCode: true,
        description: true,
        columns: {
          where: { deletedAt: null },
          orderBy: { position: 'asc' },
          select: { id: true, title: true, statusColor: true, position: true },
        },
        members: {
          where: { deletedAt: null },
          select: {
            userId: true,
            role: true,
            user: { select: { displayName: true, email: true } },
          },
        },
        issueTypes: {
          where: { deletedAt: null },
          select: { id: true, name: true },
        },
        versions: {
          where: { deletedAt: null },
          orderBy: { startDate: 'desc' },
          select: { id: true, name: true, startDate: true, endDate: true },
        },
      },
    });

    if (!board) {
      throw new BusinessException(
        ErrorCode.BOARD_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      id: board.id,
      title: board.title,
      boardCode: board.boardCode,
      description: board.description,
      columns: board.columns.map((column) => ({
        id: column.id,
        title: column.title,
        statusColor: column.statusColor,
        position: column.position,
        isDoneLike: isDoneLikeColumnTitle(column.title),
      })),
      members: board.members.map((member) => ({
        userId: member.userId,
        displayName: member.user.displayName,
        email: member.user.email,
        role: member.role,
      })),
      issueTypes: board.issueTypes,
      versions: board.versions.map((version) => ({
        id: version.id,
        name: version.name,
        startDate: toIsoDate(version.startDate),
        endDate: toIsoDate(version.endDate),
      })),
    };
  }

  doneColumnIds(board: AiBoardContext): number[] {
    return board.columns
      .filter((column) => column.isDoneLike)
      .map((column) => column.id);
  }

  toCardSummary(
    card: AiCardRecord,
    board: AiBoardContext,
    today: string,
  ): AiCardSummary {
    const dueDate = toIsoDate(card.dueDate);
    const isDone = board.columns.some(
      (column) => column.id === card.columnId && column.isDoneLike,
    );

    return {
      id: card.id,
      cardCode: card.cardCode,
      title: card.title,
      priority: card.priority,
      column: {
        id: card.column.id,
        title: card.column.title,
        statusColor: card.column.statusColor,
      },
      assignee: card.assignee
        ? {
            id: card.assignee.id,
            displayName: card.assignee.displayName,
            avatar: this.storageService.toPublicUrl(card.assignee.avatar),
          }
        : null,
      issueType: card.issueType
        ? { id: card.issueType.id, name: card.issueType.name }
        : null,
      version: card.version
        ? { id: card.version.id, name: card.version.name }
        : null,
      startDate: toIsoDate(card.startDate),
      dueDate,
      isOverdue: !!dueDate && dueDate < today && !isDone,
      isDone,
    };
  }
}
