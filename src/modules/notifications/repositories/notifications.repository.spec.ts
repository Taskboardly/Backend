import { DeepMockProxy, mockDeep } from 'jest-mock-extended';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import {
  NotificationsRepository,
  notificationEmailSelect,
  notificationSelect,
} from './notifications.repository';
import { makeNotificationRecord } from '../../../../test/factories/notification.factory';

describe('NotificationsRepository', () => {
  let prisma: DeepMockProxy<PrismaService>;
  let repository: NotificationsRepository;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    repository = new NotificationsRepository(prisma);
    prisma.$transaction.mockImplementation(
      async (ops: unknown) => Promise.all(ops as Promise<unknown>[]) as never,
    );
  });

  describe('createManyAndReturn', () => {
    it('should resolve an empty array without inserting when no rows are given', async () => {
      await expect(repository.createManyAndReturn([])).resolves.toEqual([]);
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('should insert the rows and select the shared notification select', async () => {
      const rows = [
        {
          recipientUserId: 2,
          actorUserId: 1,
          type: NotificationType.CARD_ASSIGNED,
          boardId: 1,
          cardId: 1,
          payload: {},
        },
      ];
      const record = makeNotificationRecord();
      prisma.notification.createManyAndReturn.mockResolvedValue([
        record,
      ] as never);

      const result = await repository.createManyAndReturn(rows);

      expect(prisma.notification.createManyAndReturn).toHaveBeenCalledWith({
        data: rows,
        select: notificationSelect,
      });
      expect(result).toEqual([record]);
    });
  });

  describe('countUnread', () => {
    it('should count unread, non-deleted rows of the recipient', async () => {
      prisma.notification.count.mockResolvedValue(4 as never);

      await expect(repository.countUnread(2)).resolves.toBe(4);
      expect(prisma.notification.count).toHaveBeenCalledWith({
        where: { recipientUserId: 2, readAt: null, deletedAt: null },
      });
    });
  });

  describe('findPage', () => {
    const baseWhere = { recipientUserId: 2, deletedAt: null };

    beforeEach(() => {
      prisma.notification.count.mockResolvedValue(7 as never);
      prisma.notification.findMany.mockResolvedValue([
        makeNotificationRecord(),
      ] as never);
    });

    it('should run count and findMany in one transaction for the first page', async () => {
      const result = await repository.findPage(2, {
        take: 21,
        unreadOnly: false,
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.notification.count).toHaveBeenCalledWith({
        where: baseWhere,
      });
      expect(prisma.notification.findMany).toHaveBeenCalledWith({
        where: baseWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 21,
        select: notificationSelect,
      });
      expect(result.total).toBe(7);
      expect(result.items).toHaveLength(1);
    });

    it('should apply the cursor to findMany only and keep count on the base filter', async () => {
      const after = { createdAt: new Date('2026-01-01T00:00:00Z'), id: 50 };

      await repository.findPage(2, { take: 21, unreadOnly: false, after });

      expect(prisma.notification.count).toHaveBeenCalledWith({
        where: baseWhere,
      });
      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            ...baseWhere,
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: { equals: after.createdAt }, id: { lt: 50 } },
            ],
          },
        }),
      );
    });

    it('should add readAt null and boardId to both queries when filtering', async () => {
      await repository.findPage(2, {
        take: 21,
        unreadOnly: true,
        boardId: 9,
      });

      const expectedWhere = { ...baseWhere, readAt: null, boardId: 9 };
      expect(prisma.notification.count).toHaveBeenCalledWith({
        where: expectedWhere,
      });
      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expectedWhere }),
      );
    });
  });

  describe('findOwnedById', () => {
    it('should query by id and recipient with deletedAt null', async () => {
      await repository.findOwnedById(2, 5);

      expect(prisma.notification.findFirst).toHaveBeenCalledWith({
        where: { id: 5, recipientUserId: 2, deletedAt: null },
        select: notificationSelect,
      });
    });
  });

  describe('markRead', () => {
    it('should update only an unread row owned by the recipient and return the count', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 1 } as never);

      await expect(repository.markRead(2, 5)).resolves.toBe(1);
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { id: 5, recipientUserId: 2, deletedAt: null, readAt: null },
        data: { readAt: expect.any(Date) },
      });
      expect(prisma.notification.findFirst).not.toHaveBeenCalled();
    });

    it('should return 0 when nothing matched', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 0 } as never);

      await expect(repository.markRead(2, 5)).resolves.toBe(0);
    });
  });

  describe('markAllRead', () => {
    it('should update every unread row of the recipient when no board is given', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 3 } as never);

      await expect(repository.markAllRead(2)).resolves.toBe(3);
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { recipientUserId: 2, readAt: null, deletedAt: null },
        data: { readAt: expect.any(Date) },
      });
    });

    it('should restrict to the board when boardId is given', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 0 } as never);

      await expect(repository.markAllRead(2, 9)).resolves.toBe(0);
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: {
          recipientUserId: 2,
          readAt: null,
          deletedAt: null,
          boardId: 9,
        },
        data: { readAt: expect.any(Date) },
      });
    });
  });

  describe('softDelete', () => {
    it('should soft delete only a live row owned by the recipient and return the count', async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 1 } as never);

      await expect(repository.softDelete(2, 5)).resolves.toBe(1);
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { id: 5, recipientUserId: 2, deletedAt: null },
        data: { deletedAt: expect.any(Date) },
      });
    });
  });

  describe('email methods (phần 08)', () => {
    it('should load a live row with the recipient for email', async () => {
      await repository.findByIdForEmail(5);

      expect(prisma.notification.findFirst).toHaveBeenCalledWith({
        where: { id: 5, deletedAt: null },
        select: notificationEmailSelect,
      });
    });

    it('should query unread, unsent, recent rows of active recipients for the digest', async () => {
      const since = new Date('2026-01-01T00:00:00Z');

      await repository.findUnreadForDigest(since, [
        NotificationType.CARD_ASSIGNED,
      ]);

      expect(prisma.notification.findMany).toHaveBeenCalledWith({
        where: {
          readAt: null,
          emailSentAt: null,
          deletedAt: null,
          createdAt: { gte: since },
          type: { in: [NotificationType.CARD_ASSIGNED] },
          recipient: { isActive: true, deletedAt: null },
        },
        orderBy: [{ recipientUserId: 'asc' }, { createdAt: 'desc' }],
        select: notificationEmailSelect,
      });
    });

    it('should mark only unsent rows and return the count, skipping empty lists', async () => {
      await expect(repository.markEmailSent([])).resolves.toBe(0);
      expect(prisma.notification.updateMany).not.toHaveBeenCalled();

      prisma.notification.updateMany.mockResolvedValue({ count: 2 } as never);
      await expect(repository.markEmailSent([1, 2])).resolves.toBe(2);
      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [1, 2] }, emailSentAt: null },
        data: { emailSentAt: expect.any(Date) },
      });
    });
  });

  describe('findCardIdsNotifiedSince', () => {
    it('should return an empty set without querying when no card is given', async () => {
      const result = await repository.findCardIdsNotifiedSince(
        NotificationType.CARD_DUE_SOON,
        [],
        new Date(),
      );

      expect(result.size).toBe(0);
      expect(prisma.notification.findMany).not.toHaveBeenCalled();
    });

    it('should query distinct cardIds of the type since the instant, ignoring read/deleted flags', async () => {
      const since = new Date('2026-09-25T17:00:00.000Z');
      prisma.notification.findMany.mockResolvedValue([
        { cardId: 1 },
        { cardId: null },
        { cardId: 3 },
      ] as never);

      const result = await repository.findCardIdsNotifiedSince(
        NotificationType.CARD_OVERDUE,
        [1, 2, 3],
        since,
      );

      expect(prisma.notification.findMany).toHaveBeenCalledWith({
        where: {
          type: NotificationType.CARD_OVERDUE,
          cardId: { in: [1, 2, 3] },
          createdAt: { gte: since },
        },
        distinct: ['cardId'],
        select: { cardId: true },
      });
      expect(result).toEqual(new Set([1, 3]));
    });
  });

  describe('hardDeleteReadOlderThan', () => {
    const cutoff = new Date('2026-06-28T01:00:00.000Z');

    it('should return 0 without deleting when no row matches', async () => {
      prisma.notification.findMany.mockResolvedValue([]);

      await expect(
        repository.hardDeleteReadOlderThan(cutoff, 1000),
      ).resolves.toBe(0);

      expect(prisma.notification.findMany).toHaveBeenCalledWith({
        where: {
          createdAt: { lt: cutoff },
          OR: [{ readAt: { not: null } }, { deletedAt: { not: null } }],
        },
        orderBy: { id: 'asc' },
        take: 1000,
        select: { id: true },
      });
      expect(prisma.notification.deleteMany).not.toHaveBeenCalled();
    });

    it('should hard delete the selected batch by id and return the count', async () => {
      prisma.notification.findMany.mockResolvedValue([
        { id: 1 },
        { id: 2 },
        { id: 5 },
      ] as never);
      prisma.notification.deleteMany.mockResolvedValue({ count: 3 });

      await expect(
        repository.hardDeleteReadOlderThan(cutoff, 1000),
      ).resolves.toBe(3);

      expect(prisma.notification.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [1, 2, 5] } },
      });
    });
  });
});
