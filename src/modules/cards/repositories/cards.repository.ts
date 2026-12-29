import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import {
  attachmentSelect,
  UploadedAttachmentData,
} from '@modules/attachments/repositories/attachments.repository';
import {
  CreateCardDto,
  ListBoardCardsQueryDto,
  MoveCardDto,
  MoveCardItemDto,
  UpdateCardDto,
} from '../dto/card.dto';

export const cardUserSelect = {
  id: true,
  email: true,
  displayName: true,
  avatar: true,
} satisfies Prisma.UserSelect;

export const cardColumnSelect = {
  id: true,
  boardId: true,
  title: true,
  statusColor: true,
  position: true,
} satisfies Prisma.ColumnSelect;

export const cardIssueTypeSelect = {
  id: true,
  boardId: true,
  name: true,
  statusColor: true,
} satisfies Prisma.IssueTypeSelect;

export const cardVersionSelect = {
  id: true,
  boardId: true,
  name: true,
} satisfies Prisma.VersionSelect;

export const cardDetailSelect = {
  id: true,
  boardId: true,
  columnId: true,
  cardNumber: true,
  cardCode: true,
  title: true,
  description: true,
  priority: true,
  assigneeUserId: true,
  assignee: { select: cardUserSelect },
  issueTypeId: true,
  issueType: { select: cardIssueTypeSelect },
  column: { select: cardColumnSelect },
  versionId: true,
  version: { select: cardVersionSelect },
  startDate: true,
  dueDate: true,
  estimatedHours: true,
  actualHours: true,
  registeredByUserId: true,
  registeredBy: { select: cardUserSelect },
  createdBy: { select: cardUserSelect },
  position: true,
  createdAt: true,
  updatedAt: true,
  attachments: {
    where: { deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: attachmentSelect,
  },
} satisfies Prisma.CardSelect;

export type ReservedCardCode = { cardNumber: number; cardCode: string };

@Injectable()
export class CardsRepository {
  constructor(private readonly prisma: PrismaService) {}

  countActiveBoardMember(boardId: number, userId: number) {
    return this.prisma.boardMember.count({
      where: {
        boardId,
        userId,
        deletedAt: null,
      },
    });
  }

  findActiveColumnByBoard(boardId: number, columnId: number) {
    return this.prisma.column.findFirst({
      where: { id: columnId, boardId, deletedAt: null },
      select: { id: true },
    });
  }

  findActiveColumnWithBoard(columnId: number) {
    return this.prisma.column.findFirst({
      where: { id: columnId, deletedAt: null },
      select: { id: true, boardId: true },
    });
  }

  findActiveById(id: number) {
    return this.prisma.card.findFirst({
      where: { id, deletedAt: null },
      select: cardDetailSelect,
    });
  }

  findActiveByCode(cardCode: string) {
    return this.prisma.card.findFirst({
      where: { cardCode, deletedAt: null },
      select: cardDetailSelect,
    });
  }

  findActiveBoardId(id: number) {
    return this.prisma.card.findFirst({
      where: { id, deletedAt: null },
      select: { boardId: true },
    });
  }

  async findByBoard(boardId: number, query: ListBoardCardsQueryDto) {
    const where = this.buildBoardCardsWhere(boardId, query);
    const skip = Math.max(query.skip ?? 0, 0);
    const take = Math.max(query.limit ?? 10, 1);

    const [total, items] = await this.prisma.$transaction([
      this.prisma.card.count({ where }),
      this.prisma.card.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        select: cardDetailSelect,
      }),
    ]);

    return { total, items };
  }

  /**
   * Tạo card kèm attachment trong CÙNG transaction (đã có $transaction cho
   * số thứ tự card). Nested-write của attachment nằm trong khối này nên
   * nếu tạo attachment lỗi, cả card cũng rollback — tránh card "mồ côi"
   * không có file khi upload thất bại giữa đường.
   */
  async create(
    dto: CreateCardDto,
    userId: number,
    { cardNumber, cardCode }: ReservedCardCode,
    attachments: UploadedAttachmentData[] = [],
  ) {
    const card = await this.prisma.$transaction(async (tx) => {
      const position = await this.getNextPosition(tx, dto.columnId);

      return tx.card.create({
        data: {
          boardId: dto.boardId,
          columnId: dto.columnId,
          cardNumber,
          cardCode,
          title: dto.title,
          description: dto.description,
          priority: dto.priority,
          assigneeUserId: dto.assigneeUserId,
          issueTypeId: dto.issueTypeId,
          versionId: dto.versionId,
          startDate: this.toDate(dto.startDate),
          dueDate: this.toDate(dto.dueDate),
          estimatedHours: dto.estimatedHours,
          actualHours: dto.actualHours,
          registeredByUserId: userId,
          createdByUserId: userId,
          position,
          attachments: { create: attachments },
        },
        select: cardDetailSelect,
      });
    });

    return card;
  }

  /**
   * Cấp số card trước khi tạo (update tăng nguyên tử nên không trùng khi tạo
   * đồng thời). Tách khỏi `create` vì file đính kèm cần mã card lúc upload, và
   * không nên giữ transaction + khoá board suốt thời gian upload.
   */
  async reserveCardCode(boardId: number): Promise<ReservedCardCode> {
    const board = await this.prisma.board.update({
      where: { id: boardId },
      data: { nextCardNumber: { increment: 1 } },
      select: { boardCode: true, nextCardNumber: true },
    });
    const cardNumber = board.nextCardNumber - 1;
    return { cardNumber, cardCode: `${board.boardCode}-${cardNumber}` };
  }

  async update(cardId: number, dto: UpdateCardDto, columnChanged: boolean) {
    const card = await this.prisma.$transaction(async (tx) => {
      const nextPosition =
        columnChanged && dto.columnId !== undefined
          ? await this.getNextPosition(tx, dto.columnId)
          : undefined;

      return tx.card.update({
        where: { id: cardId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.columnId !== undefined ? { columnId: dto.columnId } : {}),
          ...(nextPosition !== undefined ? { position: nextPosition } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.assigneeUserId !== undefined
            ? { assigneeUserId: dto.assigneeUserId }
            : {}),
          ...(dto.issueTypeId !== undefined
            ? { issueTypeId: dto.issueTypeId }
            : {}),
          ...(dto.versionId !== undefined ? { versionId: dto.versionId } : {}),
          ...(dto.startDate !== undefined
            ? { startDate: this.toDate(dto.startDate) }
            : {}),
          ...(dto.dueDate !== undefined
            ? { dueDate: this.toDate(dto.dueDate) }
            : {}),
          ...(dto.estimatedHours !== undefined
            ? { estimatedHours: dto.estimatedHours }
            : {}),
          ...(dto.actualHours !== undefined
            ? { actualHours: dto.actualHours }
            : {}),
        },
        select: cardDetailSelect,
      });
    });

    return card;
  }

  softDelete(cardId: number) {
    return this.prisma.card.update({
      where: { id: cardId },
      data: { deletedAt: new Date() },
      select: { id: true },
    });
  }

  countCardsInColumn(columnId: number, cardIds: number[]) {
    if (cardIds.length === 0) {
      return 0;
    }

    return this.prisma.card.count({
      where: {
        id: { in: cardIds },
        columnId,
        deletedAt: null,
      },
    });
  }

  countNextColumnCardsForMove(
    boardId: number,
    currentCardId: number,
    nextColumnId: number,
    cardIds: number[],
  ) {
    if (cardIds.length === 0) {
      return 0;
    }

    return this.prisma.card.count({
      where: {
        id: { in: cardIds },
        boardId,
        deletedAt: null,
        OR: [{ columnId: nextColumnId }, { id: currentCardId }],
      },
    });
  }

  async move(dto: MoveCardDto) {
    await this.prisma.$transaction(async (tx) => {
      await tx.card.update({
        where: { id: dto.currentCardId },
        data: { columnId: dto.nextColumnId },
      });

      await this.updateCardPositions(tx, dto.prevCards, dto.prevColumnId);
      await this.updateCardPositions(tx, dto.nextCards, dto.nextColumnId);
    });
  }

  /**
   * Cột "xong" của board = cột chưa xoá mềm có position lớn nhất (hoà → id lớn nhất),
   * cùng quy ước với cron nhắc hạn (NotificationContextRepository.findLastColumnIdByBoard).
   */
  async findLastColumnId(boardId: number): Promise<number | undefined> {
    const column = await this.prisma.column.findFirst({
      where: { boardId, deletedAt: null },
      orderBy: [{ position: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    return column?.id;
  }

  /**
   * Card chưa xong có dueDate tới hết `to` (Date 00:00 UTC so trên cột @db.Date),
   * hạn sớm nhất trước, cùng hạn thì priority cao trước. Đếm riêng quá hạn / hôm nay /
   * sắp tới (so với `today`) để FE hiện số trên từng nhóm dù chỉ lấy `take` card.
   */
  async findDueByBoard(params: {
    boardId: number;
    excludeColumnId?: number;
    assigneeUserId?: number;
    to: Date;
    today: Date;
    take: number;
  }) {
    const where: Prisma.CardWhereInput = {
      boardId: params.boardId,
      deletedAt: null,
      column: { deletedAt: null },
      dueDate: { lte: params.to },
      ...(params.excludeColumnId !== undefined
        ? { columnId: { not: params.excludeColumnId } }
        : {}),
      ...(params.assigneeUserId !== undefined
        ? { assigneeUserId: params.assigneeUserId }
        : {}),
    };
    const withDue = (
      dueDate: Prisma.DateTimeNullableFilter,
    ): Prisma.CardWhereInput => ({ AND: [where, { dueDate }] });

    const [overdue, today, upcoming, items] = await this.prisma.$transaction([
      this.prisma.card.count({ where: withDue({ lt: params.today }) }),
      this.prisma.card.count({ where: withDue({ equals: params.today }) }),
      this.prisma.card.count({ where: withDue({ gt: params.today }) }),
      this.prisma.card.findMany({
        where,
        orderBy: [
          { dueDate: 'asc' },
          { priority: { sort: 'desc', nulls: 'last' } },
          { id: 'asc' },
        ],
        take: params.take,
        select: cardDetailSelect,
      }),
    ]);

    return { counts: { overdue, today, upcoming }, items };
  }

  private buildBoardCardsWhere(
    boardId: number,
    query: ListBoardCardsQueryDto,
  ): Prisma.CardWhereInput {
    return {
      boardId,
      deletedAt: null,
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { cardCode: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.cardCode
        ? { cardCode: { startsWith: query.cardCode, mode: 'insensitive' } }
        : {}),
      ...(query.priority && query.priority.length > 0
        ? { priority: { in: query.priority } }
        : {}),
      ...this.inFilter('issueTypeId', query.issueTypeId),
      ...this.inFilter('columnId', query.columnId),
      ...this.inFilter('assigneeUserId', query.assigneeUserId),
      ...this.inFilter('registeredByUserId', query.registeredByUserId),
      ...this.inFilter('versionId', query.versionId),
      ...(query.startDate
        ? { startDate: { gte: this.toDate(query.startDate) } }
        : {}),
      ...(query.dueDate
        ? { dueDate: { lte: this.toDate(query.dueDate) } }
        : {}),
    };
  }

  private inFilter<TField extends keyof Prisma.CardWhereInput>(
    field: TField,
    values: number[] | undefined,
  ): Prisma.CardWhereInput {
    return values && values.length > 0 ? { [field]: { in: values } } : {};
  }

  /**
   * Vị trí cuối cột. Khoá hàng column tới hết transaction để hai lần thêm card
   * đồng thời vào cùng cột không cùng đọc một lastCard rồi nhận trùng position
   * (không có unique index trên position). NO KEY UPDATE: tuần tự hoá các lần
   * thêm với nhau mà không chặn kiểm tra khoá ngoại của transaction khác.
   */
  private async getNextPosition(
    tx: Prisma.TransactionClient,
    columnId: number,
  ): Promise<number> {
    await tx.$queryRaw`SELECT 1 FROM "columns" WHERE "id" = ${columnId} FOR NO KEY UPDATE`;
    const lastCard = await tx.card.findFirst({
      where: {
        columnId,
        deletedAt: null,
      },
      orderBy: { position: 'desc' },
      select: { position: true },
    });

    return lastCard ? lastCard.position + 1 : 0;
  }

  private async updateCardPositions(
    tx: Prisma.TransactionClient,
    cards: MoveCardItemDto[],
    columnId: number,
  ): Promise<void> {
    for (const card of cards) {
      await tx.card.update({
        where: { id: card.id },
        data: {
          columnId,
          position: card.position,
        },
      });
    }
  }

  private toDate(value: string | undefined): Date | undefined {
    return value === undefined ? undefined : new Date(value);
  }
}
