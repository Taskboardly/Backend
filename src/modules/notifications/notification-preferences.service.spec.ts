import { HttpStatus } from '@nestjs/common';
import { mock, MockProxy } from 'jest-mock-extended';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { NotificationPreferencesService } from './notification-preferences.service';
import { NotificationPreferencesRepository } from './repositories/notification-preferences.repository';

describe('NotificationPreferencesService', () => {
  let repository: MockProxy<NotificationPreferencesRepository>;
  let service: NotificationPreferencesService;

  beforeEach(() => {
    repository = mock<NotificationPreferencesRepository>();
    repository.findByUser.mockResolvedValue([]);
    repository.upsertMany.mockResolvedValue(undefined);
    service = new NotificationPreferencesService(repository);
  });

  describe('getMerged', () => {
    it('should return the 19 defaults in enum order when the user has no rows', async () => {
      const result = await service.getMerged(2);

      expect(result.total).toBe(17);
      expect(result.items).toHaveLength(17);
      expect(result.items[0]).toEqual({
        type: NotificationType.CARD_ASSIGNED,
        channel: NotificationChannel.IN_APP,
        enabled: true,
      });
      expect(
        result.items
          .filter((i) => i.channel === NotificationChannel.IN_APP)
          .every((i) => i.enabled),
      ).toBe(true);
      expect(
        result.items
          .filter((i) => i.channel === NotificationChannel.EMAIL && i.enabled)
          .map((i) => i.type),
      ).toEqual([NotificationType.COMMENT_MENTIONED]);
      expect(
        result.items.some(
          (i) =>
            i.type === NotificationType.BOARD_INVITED &&
            i.channel === NotificationChannel.EMAIL,
        ),
      ).toBe(false);
    });

    it('should merge a stored override', async () => {
      repository.findByUser.mockResolvedValue([
        {
          userId: 2,
          type: NotificationType.CARD_UPDATED,
          channel: NotificationChannel.EMAIL,
          enabled: true,
        },
      ]);

      const result = await service.getMerged(2);

      expect(
        result.items.find(
          (i) =>
            i.type === NotificationType.CARD_UPDATED &&
            i.channel === NotificationChannel.EMAIL,
        )?.enabled,
      ).toBe(true);
      expect(
        result.items.find(
          (i) =>
            i.type === NotificationType.CARD_ASSIGNED &&
            i.channel === NotificationChannel.EMAIL,
        )?.enabled,
      ).toBe(false);
    });
  });

  describe('update', () => {
    const expectInvalid = async (promise: Promise<unknown>) => {
      await expect(promise).rejects.toBeInstanceOf(BusinessException);
      await promise.catch((error: BusinessException) => {
        expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({
            errorCode: ErrorCode.NOTIFICATION_PREFERENCE_INVALID,
          }),
        );
      });
      expect(repository.upsertMany).not.toHaveBeenCalled();
    };

    it('should upsert then return the merged list', async () => {
      const items = [
        {
          type: NotificationType.CARD_UPDATED,
          channel: NotificationChannel.EMAIL,
          enabled: true,
        },
      ];

      await service.update(2, { items });

      expect(repository.upsertMany).toHaveBeenCalledWith(2, items);
      expect(repository.findByUser).toHaveBeenCalledWith(2);
    });

    it('should reject a duplicated pair', async () => {
      const dup = {
        type: NotificationType.CARD_UPDATED,
        channel: NotificationChannel.EMAIL,
        enabled: true,
      };

      await expectInvalid(
        service.update(2, { items: [dup, { ...dup, enabled: false }] }),
      );
    });

    it('should reject the unsupported (BOARD_INVITED, EMAIL) pair but accept (BOARD_INVITED, IN_APP)', async () => {
      await expectInvalid(
        service.update(2, {
          items: [
            {
              type: NotificationType.BOARD_INVITED,
              channel: NotificationChannel.EMAIL,
              enabled: true,
            },
          ],
        }),
      );
      await expect(
        service.update(2, {
          items: [
            {
              type: NotificationType.BOARD_INVITED,
              channel: NotificationChannel.IN_APP,
              enabled: false,
            },
          ],
        }),
      ).resolves.toBeDefined();
    });
  });
});
