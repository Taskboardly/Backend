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
});
