import { DeepMockProxy, mockDeep } from 'jest-mock-extended';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import {
  NotificationPreferencesRepository,
  preferenceSelect,
} from './notification-preferences.repository';

describe('NotificationPreferencesRepository', () => {
  let prisma: DeepMockProxy<PrismaService>;
  let repository: NotificationPreferencesRepository;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    repository = new NotificationPreferencesRepository(prisma);
    prisma.$transaction.mockImplementation(
      async (ops: unknown) => Promise.all(ops as Promise<unknown>[]) as never,
    );
  });

  describe('findForUsers', () => {
    it('should resolve an empty array without querying when no ids are given', async () => {
      await expect(
        repository.findForUsers(
          [],
          NotificationType.CARD_ASSIGNED,
          NotificationChannel.IN_APP,
        ),
      ).resolves.toEqual([]);
      expect(prisma.notificationPreference.findMany).not.toHaveBeenCalled();
    });

    it('should query the rows of the given users for the type and channel', async () => {
      prisma.notificationPreference.findMany.mockResolvedValue([
        { userId: 2, enabled: false },
      ] as never);

      const result = await repository.findForUsers(
        [2, 3],
        NotificationType.CARD_UPDATED,
        NotificationChannel.EMAIL,
      );

      expect(prisma.notificationPreference.findMany).toHaveBeenCalledWith({
        where: {
          userId: { in: [2, 3] },
          type: NotificationType.CARD_UPDATED,
          channel: NotificationChannel.EMAIL,
        },
        select: { userId: true, enabled: true },
      });
      expect(result).toEqual([{ userId: 2, enabled: false }]);
    });
  });

  describe('findByUser / findByUsers', () => {
    it('should query every row of one user with the full select', async () => {
      await repository.findByUser(2);

      expect(prisma.notificationPreference.findMany).toHaveBeenCalledWith({
        where: { userId: 2 },
        select: preferenceSelect,
      });
    });

    it('should return [] without querying for an empty id list', async () => {
      await expect(repository.findByUsers([])).resolves.toEqual([]);
      expect(prisma.notificationPreference.findMany).not.toHaveBeenCalled();
    });

    it('should query every row of several users', async () => {
      await repository.findByUsers([2, 3]);

      expect(prisma.notificationPreference.findMany).toHaveBeenCalledWith({
        where: { userId: { in: [2, 3] } },
        select: preferenceSelect,
      });
    });
  });

  describe('upsertMany', () => {
    it('should do nothing for an empty list', async () => {
      await repository.upsertMany(2, []);

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('should upsert each item by the compound unique inside one transaction', async () => {
      const items = [
        {
          type: NotificationType.CARD_UPDATED,
          channel: NotificationChannel.EMAIL,
          enabled: true,
        },
        {
          type: NotificationType.CARD_ASSIGNED,
          channel: NotificationChannel.IN_APP,
          enabled: false,
        },
      ];

      await repository.upsertMany(2, items);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.notificationPreference.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith({
        where: {
          userId_type_channel: {
            userId: 2,
            type: NotificationType.CARD_UPDATED,
            channel: NotificationChannel.EMAIL,
          },
        },
        create: {
          userId: 2,
          type: NotificationType.CARD_UPDATED,
          channel: NotificationChannel.EMAIL,
          enabled: true,
        },
        update: { enabled: true },
      });
    });
  });
});
