import { Injectable } from '@nestjs/common';
import { BoardMemberRole, Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';

export const cardContextSelect = {
  id: true,
  boardId: true,
  cardCode: true,
  title: true,
  assigneeUserId: true,
  createdByUserId: true,
  registeredByUserId: true,
  board: { select: { title: true, boardCode: true } },
} satisfies Prisma.CardSelect;
export type CardContext = Prisma.CardGetPayload<{
  select: typeof cardContextSelect;
}>;

export type BoardContext = { id: number; title: string; boardCode: string };

/** Phần 10: chỉ scalar; createdByUserId là cột thật nên không cần relation. */
export const dueCardSelect = {
  id: true,
  boardId: true,
  columnId: true,
  cardCode: true,
  title: true,
  assigneeUserId: true,
  createdByUserId: true,
  registeredByUserId: true,
  dueDate: true,
} satisfies Prisma.CardSelect;
export type DueCardRecord = Prisma.CardGetPayload<{
  select: typeof dueCardSelect;
}>;
export type ActorSnapshot = { id: number; displayName: string };
export type ActiveMember = { userId: number; role: BoardMemberRole };

/**
 * Dữ liệu bổ sung cho listener/resolver, đọc qua PrismaService (global) để
 * NotificationsModule không import service/repository của module khác (README mục 3).
 * Mọi hàm nhận mảng rỗng phải return sớm, không gọi Prisma.
 */
@Injectable()
export class NotificationContextRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Card còn sống VÀ board còn sống; null → listener bỏ qua + warn. */
  findCardContext(cardId: number): Promise<CardContext | null> {
    return this.prisma.card.findFirst({
      where: { id: cardId, deletedAt: null, board: { deletedAt: null } },
      select: cardContextSelect,
    });
  }

  findBoardContext(boardId: number): Promise<BoardContext | null> {
    return this.prisma.board.findFirst({
      where: { id: boardId, deletedAt: null },
      select: { id: true, title: true, boardCode: true },
    });
  }

  /** Không lọc deletedAt: cột nguồn có thể vừa bị xóa mềm, vẫn cần tên để render. */
  async findColumnTitles(columnIds: number[]): Promise<Map<number, string>> {
    const ids = [...new Set(columnIds)];
    if (ids.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.column.findMany({
      where: { id: { in: ids } },
      select: { id: true, title: true },
    });
    return new Map(rows.map((row) => [row.id, row.title]));
  }

  findActorSnapshot(userId: number | null): Promise<ActorSnapshot | null> {
    if (userId === null) {
      return Promise.resolve(null);
    }
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, displayName: true },
    });
  }

  /** README 4.3 bước 3: member active của board VÀ user active. */
  findActiveMembers(
    boardId: number,
    userIds: number[],
  ): Promise<ActiveMember[]> {
    if (userIds.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.boardMember.findMany({
      where: {
        boardId,
        userId: { in: userIds },
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true, role: true },
    });
  }

  /** Cho BOARD_INVITED (chưa là member): chỉ kiểm user active. */
  async findActiveUsers(userIds: number[]): Promise<number[]> {
    if (userIds.length === 0) {
      return [];
    }
    const rows = await this.prisma.user.findMany({
      where: { id: { in: userIds }, isActive: true, deletedAt: null },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /** Phần 08 dùng cho mention; displayName để excerpt hiện tên thay cho mã. */
  findActiveUsersByUserCodes(
    userCodes: string[],
  ): Promise<{ id: number; userCode: string | null; displayName: string }[]> {
    if (userCodes.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.user.findMany({
      where: { userCode: { in: userCodes }, isActive: true, deletedAt: null },
      select: { id: true, userCode: true, displayName: true },
    });
  }

  /** Phần 10 dùng cho CARD_OVERDUE → OVERDUE_MANAGER_ROLES (ADMIN, PM — D23). */
  findActiveMembersByRole(
    boardId: number,
    roles: BoardMemberRole[],
  ): Promise<ActiveMember[]> {
    if (roles.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.boardMember.findMany({
      where: {
        boardId,
        role: { in: roles },
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true, role: true },
    });
  }

  /**
   * Phần 10: card còn sống (card, column, board chưa xóa mềm) có dueDate trong [from, to]
   * (Date 00:00 UTC so trên cột @db.Date, bao cả hai đầu; dueDate NULL tự loại),
   * phân trang keyset theo id để job không load cả bảng.
   */
  findDueCardsBatch(
    range: { from: Date; to: Date },
    afterId: number,
    take: number,
  ): Promise<DueCardRecord[]> {
    return this.prisma.card.findMany({
      where: {
        id: { gt: afterId },
        deletedAt: null,
        dueDate: { gte: range.from, lte: range.to },
        column: { deletedAt: null },
        board: { deletedAt: null },
      },
      orderBy: { id: 'asc' },
      take,
      select: dueCardSelect,
    });
  }

  /**
   * Phần 10: cột "xong" của mỗi board = cột chưa xóa mềm có position lớn nhất (hòa → id lớn nhất).
   * Prisma `distinct` + `orderBy` trả bản ghi đầu tiên của mỗi boardId (D22).
   */
  async findLastColumnIdByBoard(
    boardIds: number[],
  ): Promise<Map<number, number>> {
    if (boardIds.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.column.findMany({
      where: { boardId: { in: boardIds }, deletedAt: null },
      orderBy: [{ boardId: 'asc' }, { position: 'desc' }, { id: 'desc' }],
      distinct: ['boardId'],
      select: { boardId: true, id: true },
    });
    return new Map(rows.map((row) => [row.boardId, row.id]));
  }
}
