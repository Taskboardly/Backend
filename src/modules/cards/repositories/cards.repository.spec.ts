import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { PrismaService } from '@database/prisma/prisma.service';
import { CreateCardDto } from '../dto/card.dto';
import { CardsRepository } from './cards.repository';

describe('CardsRepository', () => {
  let prisma: DeepMockProxy<PrismaService>;
  let repository: CardsRepository;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    repository = new CardsRepository(prisma);
    // Interactive transaction: chạy callback với chính client giả.
    prisma.$transaction.mockImplementation(((
      run: (tx: PrismaService) => unknown,
    ) => run(prisma)) as never);
  });

  describe('reserveCardCode', () => {
    it('should increment the board counter atomically and build the code from the number it took', async () => {
      prisma.board.update.mockResolvedValue({
        boardCode: 'TASK',
        nextCardNumber: 13,
      } as never);

      const reserved = await repository.reserveCardCode(4);

      expect(prisma.board.update).toHaveBeenCalledWith({
        where: { id: 4 },
        data: { nextCardNumber: { increment: 1 } },
        select: { boardCode: true, nextCardNumber: true },
      });
      expect(reserved).toEqual({ cardNumber: 12, cardCode: 'TASK-12' });
    });
  });

  describe('create', () => {
    const dto = { boardId: 4, columnId: 2, title: 'Card' } as CreateCardDto;
    const reserved = { cardNumber: 12, cardCode: 'TASK-12' };

    it('should lock the column before reading its last position', async () => {
      prisma.card.findFirst.mockResolvedValue({ position: 6 } as never);

      await repository.create(dto, 9, reserved);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      const [query, columnId] = prisma.$queryRaw.mock.calls[0] as unknown as [
        TemplateStringsArray,
        number,
      ];
      expect(query.join('?')).toMatch(/FROM "columns".*FOR NO KEY UPDATE/);
      expect(columnId).toBe(2);
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.card.findFirst.mock.invocationCallOrder[0],
      );
    });

    it('should create the card after the last one with the reserved code and its files', async () => {
      prisma.card.findFirst.mockResolvedValue({ position: 6 } as never);
      const attachments = [
        {
          fileName: 'a.png',
          fileKey: 'attachments/TASK-12/a.png',
          mimeType: 'image/png',
          fileSize: 10,
          uploadedByUserId: 9,
        },
      ];

      await repository.create(dto, 9, reserved, attachments);

      expect(prisma.board.update).not.toHaveBeenCalled();
      expect(prisma.card.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            cardNumber: 12,
            cardCode: 'TASK-12',
            position: 7,
            attachments: { create: attachments },
          }),
        }),
      );
    });

    it('should start an empty column at position 0', async () => {
      prisma.card.findFirst.mockResolvedValue(null);

      await repository.create(dto, 9, reserved);

      expect(prisma.card.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ position: 0 }),
        }),
      );
    });
  });

  describe('findLastColumnId', () => {
    it('should pick the live column with the highest position, ties by id', async () => {
      prisma.column.findFirst.mockResolvedValue({ id: 7 } as never);

      await expect(repository.findLastColumnId(4)).resolves.toBe(7);
      expect(prisma.column.findFirst).toHaveBeenCalledWith({
        where: { boardId: 4, deletedAt: null },
        orderBy: [{ position: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
    });

    it('should return undefined when the board has no column', async () => {
      prisma.column.findFirst.mockResolvedValue(null);

      await expect(repository.findLastColumnId(4)).resolves.toBeUndefined();
    });
  });

  describe('findDueByBoard', () => {
    const to = new Date('2027-01-04T00:00:00.000Z');
    const today = new Date('2026-12-28T00:00:00.000Z');

    beforeEach(() => {
      prisma.$transaction.mockImplementation(((ops: Promise<unknown>[]) =>
        Promise.all(ops)) as never);
      prisma.card.count
        .mockResolvedValueOnce(2 as never)
        .mockResolvedValueOnce(1 as never)
        .mockResolvedValueOnce(4 as never);
      prisma.card.findMany.mockResolvedValue([{ id: 1 }] as never);
    });

    it('should skip the done column, filter the assignee and sort by due date then priority', async () => {
      const result = await repository.findDueByBoard({
        boardId: 4,
        excludeColumnId: 9,
        assigneeUserId: 42,
        to,
        today,
        take: 6,
      });

      const where = {
        boardId: 4,
        deletedAt: null,
        column: { deletedAt: null },
        dueDate: { lte: to },
        columnId: { not: 9 },
        assigneeUserId: 42,
      };
      expect(prisma.card.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [
            { dueDate: 'asc' },
            { priority: { sort: 'desc', nulls: 'last' } },
            { id: 'asc' },
          ],
          take: 6,
        }),
      );
      expect(prisma.card.count.mock.calls.map(([args]) => args)).toEqual([
        { where: { AND: [where, { dueDate: { lt: today } }] } },
        { where: { AND: [where, { dueDate: { equals: today } }] } },
        { where: { AND: [where, { dueDate: { gt: today } }] } },
      ]);
      expect(result).toEqual({
        counts: { overdue: 2, today: 1, upcoming: 4 },
        items: [{ id: 1 }],
      });
    });

    it('should leave out the column and assignee filters when not given', async () => {
      await repository.findDueByBoard({ boardId: 4, to, today, take: 6 });

      const { where } = prisma.card.findMany.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(where).not.toHaveProperty('columnId');
      expect(where).not.toHaveProperty('assigneeUserId');
    });
  });
});
