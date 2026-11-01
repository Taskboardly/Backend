import { HttpStatus, Logger } from '@nestjs/common';
import { mock, MockProxy } from 'jest-mock-extended';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { encodeCursor } from './cursor.codec';
import { NotificationsService } from './notifications.service';
import { EmailNotifier } from './ports/email-notifier.port';
import { NotificationPublisher } from './ports/notification-publisher.port';
import { NotificationPreferencesRepository } from './repositories/notification-preferences.repository';
import {
  CreateNotificationRow,
  NotificationsRepository,
} from './repositories/notifications.repository';
import { makeNotificationRecord } from '../../../test/factories/notification.factory';
import { StorageService } from '@shared/storage/storage.service';
import {
  mockStorageService,
  publicFileUrl,
} from '../../../test/factories/storage.factory';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let notificationsRepository: MockProxy<NotificationsRepository>;
  let preferencesRepository: MockProxy<NotificationPreferencesRepository>;
  let publisher: MockProxy<NotificationPublisher>;
  let emailNotifier: MockProxy<EmailNotifier>;
  let storageService: MockProxy<StorageService>;
  let errorSpy: jest.SpyInstance;

  const payload = {
    boardTitle: 'Taskboardly Board',
    boardCode: 'BLB',
    cardCode: 'BLB-1',
    cardTitle: 'Sample card',
    actorDisplayName: 'User',
  };

  const command = (candidateUserIds: number[]) => ({
    type: NotificationType.CARD_ASSIGNED,
    actorUserId: 1,
    boardId: 1,
    cardId: 1,
    candidateUserIds,
    payload,
  });

  beforeEach(() => {
    notificationsRepository = mock<NotificationsRepository>();
    preferencesRepository = mock<NotificationPreferencesRepository>();
    publisher = mock<NotificationPublisher>();
    emailNotifier = mock<EmailNotifier>();
    storageService = mockStorageService();
    preferencesRepository.findForUsers.mockResolvedValue([]);
    notificationsRepository.countUnread.mockResolvedValue(3);
    notificationsRepository.createManyAndReturn.mockImplementation(
      (rows: CreateNotificationRow[]) =>
        Promise.resolve(
          rows.map((row, index) =>
            makeNotificationRecord({
              id: index + 1,
              recipientUserId: row.recipientUserId,
              type: row.type,
            }),
          ),
        ),
    );
    publisher.publishNew.mockResolvedValue(undefined);
    publisher.publishUnreadCount.mockResolvedValue(undefined);
    emailNotifier.notify.mockResolvedValue(undefined);
    errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    service = new NotificationsService(
      notificationsRepository,
      preferencesRepository,
      publisher,
      emailNotifier,
      storageService,
    );
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  describe('dispatch', () => {
    it('should do nothing when there are no candidates', async () => {
      await service.dispatch(command([]));

      expect(preferencesRepository.findForUsers).not.toHaveBeenCalled();
      expect(
        notificationsRepository.createManyAndReturn,
      ).not.toHaveBeenCalled();
      expect(publisher.publishNew).not.toHaveBeenCalled();
    });

    it('should not insert when every candidate disabled IN_APP', async () => {
      preferencesRepository.findForUsers.mockResolvedValue([
        { userId: 2, enabled: false },
      ]);

      await service.dispatch(command([2]));

      expect(
        notificationsRepository.createManyAndReturn,
      ).not.toHaveBeenCalled();
    });

    it('should drop only the candidates who disabled IN_APP', async () => {
      preferencesRepository.findForUsers.mockResolvedValue([
        { userId: 2, enabled: false },
      ]);

      await service.dispatch(command([2, 3]));

      expect(preferencesRepository.findForUsers).toHaveBeenCalledWith(
        [2, 3],
        NotificationType.CARD_ASSIGNED,
        NotificationChannel.IN_APP,
      );
      expect(notificationsRepository.createManyAndReturn).toHaveBeenCalledWith([
        expect.objectContaining({ recipientUserId: 3 }),
      ]);
      expect(publisher.publishNew).toHaveBeenCalledTimes(1);
    });

    it('should map the command into rows with null ids where not given', async () => {
      await service.dispatch({
        type: NotificationType.BOARD_INVITED,
        actorUserId: 1,
        boardId: 4,
        invitationId: 9,
        candidateUserIds: [2],
        payload: {
          boardTitle: 'B',
          boardCode: 'B',
          role: 'MEMBER',
          invitationToken: 'tok',
        },
      });

      expect(notificationsRepository.createManyAndReturn).toHaveBeenCalledWith([
        {
          recipientUserId: 2,
          actorUserId: 1,
          type: NotificationType.BOARD_INVITED,
          boardId: 4,
          cardId: null,
          commentId: null,
          invitationId: 9,
          payload: {
            boardTitle: 'B',
            boardCode: 'B',
            role: 'MEMBER',
            invitationToken: 'tok',
          },
        },
      ]);
    });

    it('should dedupe duplicated candidates defensively', async () => {
      await service.dispatch(command([2, 2, 3]));

      expect(notificationsRepository.createManyAndReturn).toHaveBeenCalledWith([
        expect.objectContaining({ recipientUserId: 2 }),
        expect.objectContaining({ recipientUserId: 3 }),
      ]);
    });

    it('should insert in chunks of 100 and fan out to every recipient', async () => {
      const ids = Array.from({ length: 250 }, (_, i) => i + 10);

      await service.dispatch(command(ids));

      expect(notificationsRepository.createManyAndReturn).toHaveBeenCalledTimes(
        3,
      );
      expect(
        notificationsRepository.createManyAndReturn.mock.calls.map(
          (call) => call[0].length,
        ),
      ).toEqual([100, 100, 50]);
      expect(publisher.publishNew).toHaveBeenCalledTimes(250);
      expect(publisher.publishUnreadCount).toHaveBeenCalledTimes(250);
      expect(emailNotifier.notify).toHaveBeenCalledTimes(250);
    });

    it('should write first, then publish, count unread after the write, then publish the count, then email', async () => {
      await service.dispatch(command([2]));

      const order = [
        notificationsRepository.createManyAndReturn.mock.invocationCallOrder[0],
        publisher.publishNew.mock.invocationCallOrder[0],
        notificationsRepository.countUnread.mock.invocationCallOrder[0],
        publisher.publishUnreadCount.mock.invocationCallOrder[0],
        emailNotifier.notify.mock.invocationCallOrder[0],
      ];
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(publisher.publishUnreadCount).toHaveBeenCalledWith(2, 3);
    });

    it('should pass a response dto with ISO strings and no recipientUserId to publishNew', async () => {
      notificationsRepository.createManyAndReturn.mockResolvedValue([
        makeNotificationRecord({
          id: 7,
          recipientUserId: 2,
          actorUserId: null,
          actor: null,
          readAt: null,
          createdAt: new Date('2026-02-03T04:05:06.000Z'),
        }),
      ]);

      await service.dispatch(command([2]));

      const dto = publisher.publishNew.mock.calls[0][1];
      expect(publisher.publishNew.mock.calls[0][0]).toBe(2);
      expect(dto).toEqual({
        id: 7,
        type: NotificationType.CARD_ASSIGNED,
        actor: null,
        boardId: 1,
        cardId: 1,
        commentId: null,
        invitationId: null,
        payload,
        readAt: null,
        createdAt: '2026-02-03T04:05:06.000Z',
      });
      expect(dto).not.toHaveProperty('recipientUserId');
      expect(dto).not.toHaveProperty('emailSentAt');
    });

    it('should map the actor and readAt when present', async () => {
      notificationsRepository.createManyAndReturn.mockResolvedValue([
        makeNotificationRecord({
          readAt: new Date('2026-02-03T05:00:00.000Z'),
          actor: { id: 1, displayName: 'User', avatar: 'a.png' },
        }),
      ]);

      await service.dispatch(command([2]));

      expect(publisher.publishNew.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          actor: { id: 1, displayName: 'User', avatar: publicFileUrl('a.png') },
          readAt: '2026-02-03T05:00:00.000Z',
        }),
      );
    });

    it('should continue with the unread count and email when publishNew throws', async () => {
      publisher.publishNew.mockRejectedValue(new Error('socket down'));

      await expect(service.dispatch(command([2]))).resolves.toBeUndefined();

      expect(publisher.publishUnreadCount).toHaveBeenCalledTimes(1);
      expect(emailNotifier.notify).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalled();
    });

    it('should still notify by email when countUnread throws', async () => {
      notificationsRepository.countUnread.mockRejectedValue(new Error('db'));

      await expect(service.dispatch(command([2]))).resolves.toBeUndefined();

      expect(publisher.publishUnreadCount).not.toHaveBeenCalled();
      expect(emailNotifier.notify).toHaveBeenCalledTimes(1);
    });

    it('should resolve when the email notifier throws', async () => {
      emailNotifier.notify.mockRejectedValue(new Error('queue down'));

      await expect(service.dispatch(command([2]))).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
    });

    it('should reject when the insert fails', async () => {
      notificationsRepository.createManyAndReturn.mockRejectedValue(
        new Error('db down'),
      );

      await expect(service.dispatch(command([2]))).rejects.toThrow('db down');
      expect(publisher.publishNew).not.toHaveBeenCalled();
    });
  });

  describe('filterByChannel', () => {
    it('should keep users without a row using the default and keep the input order', async () => {
      preferencesRepository.findForUsers.mockResolvedValue([
        { userId: 3, enabled: false },
      ]);

      const result = await service.filterByChannel(
        [5, 3, 2],
        NotificationType.CARD_UPDATED,
        NotificationChannel.IN_APP,
      );

      expect(result).toEqual([5, 2]);
    });

    it('should apply the EMAIL default of false when no row exists', async () => {
      const result = await service.filterByChannel(
        [2],
        NotificationType.CARD_UPDATED,
        NotificationChannel.EMAIL,
      );

      expect(result).toEqual([]);
    });

    it('should allow an explicit EMAIL override', async () => {
      preferencesRepository.findForUsers.mockResolvedValue([
        { userId: 2, enabled: true },
      ]);

      const result = await service.filterByChannel(
        [2],
        NotificationType.CARD_UPDATED,
        NotificationChannel.EMAIL,
      );

      expect(result).toEqual([2]);
    });
  });

  describe('countUnread', () => {
    it('should delegate to the repository', async () => {
      await expect(service.countUnread(2)).resolves.toBe(3);
      expect(notificationsRepository.countUnread).toHaveBeenCalledWith(2);
    });
  });

  describe('list', () => {
    const query = { limit: 20, unreadOnly: false };

    const records = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeNotificationRecord({
          id: 100 - i,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1000 - i)),
        }),
      );

    beforeEach(() => {
      notificationsRepository.findPage.mockResolvedValue({
        items: [],
        total: 0,
      });
      notificationsRepository.countUnread.mockResolvedValue(5);
    });

    it('should ask for limit + 1 rows without a cursor on the first page', async () => {
      await service.list(2, query);

      expect(notificationsRepository.findPage).toHaveBeenCalledWith(2, {
        take: 21,
        unreadOnly: false,
        boardId: undefined,
        after: undefined,
      });
    });

    it('should decode a valid cursor into after', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');

      await service.list(2, {
        ...query,
        unreadOnly: true,
        boardId: 9,
        cursor: encodeCursor({ createdAt, id: 50 }),
      });

      expect(notificationsRepository.findPage).toHaveBeenCalledWith(2, {
        take: 21,
        unreadOnly: true,
        boardId: 9,
        after: { createdAt, id: 50 },
      });
    });

    it('should reject a malformed cursor with 400 before touching the repository', async () => {
      const promise = service.list(2, { ...query, cursor: '@@@' });

      await expect(promise).rejects.toBeInstanceOf(BusinessException);
      await promise.catch((error: BusinessException) => {
        expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({
            errorCode: ErrorCode.NOTIFICATION_INVALID_CURSOR,
          }),
        );
      });
      expect(notificationsRepository.findPage).not.toHaveBeenCalled();
    });

    it('should return limit items and a nextCursor built from the last item when one extra row exists', async () => {
      const items = records(21);
      notificationsRepository.findPage.mockResolvedValue({ items, total: 40 });

      const result = await service.list(2, query);

      expect(result.items).toHaveLength(20);
      expect(result.items[0].id).toBe(100);
      expect(result.nextCursor).toBe(
        encodeCursor({ createdAt: items[19].createdAt, id: items[19].id }),
      );
      expect(result.total).toBe(40);
      expect(result.unreadCount).toBe(5);
    });

    it('should return a null nextCursor when exactly limit rows come back', async () => {
      notificationsRepository.findPage.mockResolvedValue({
        items: records(20),
        total: 20,
      });

      const result = await service.list(2, query);

      expect(result.items).toHaveLength(20);
      expect(result.nextCursor).toBeNull();
    });

    it('should return an empty page when nothing matches', async () => {
      notificationsRepository.countUnread.mockResolvedValue(0);

      const result = await service.list(2, query);

      expect(result).toEqual({
        items: [],
        total: 0,
        nextCursor: null,
        unreadCount: 0,
      });
    });

    it('should map readAt and createdAt to ISO strings', async () => {
      notificationsRepository.findPage.mockResolvedValue({
        items: [
          makeNotificationRecord({
            readAt: new Date('2026-01-02T00:00:00.000Z'),
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
          }),
        ],
        total: 1,
      });

      const result = await service.list(2, query);

      expect(result.items[0].readAt).toBe('2026-01-02T00:00:00.000Z');
      expect(result.items[0].createdAt).toBe('2026-01-01T00:00:00.000Z');
    });
  });

  describe('unreadCount', () => {
    it('should wrap the repository count', async () => {
      notificationsRepository.countUnread.mockResolvedValue(7);

      await expect(service.unreadCount(2)).resolves.toEqual({ unreadCount: 7 });
    });
  });

  describe('markRead', () => {
    const expectNotFound = async (promise: Promise<unknown>) => {
      await expect(promise).rejects.toBeInstanceOf(BusinessException);
      await promise.catch((error: BusinessException) => {
        expect(error.getStatus()).toBe(HttpStatus.NOT_FOUND);
        expect(error.getResponse()).toEqual(
          expect.objectContaining({
            errorCode: ErrorCode.NOTIFICATION_NOT_FOUND,
          }),
        );
      });
    };

    it('should publish the unread count once when the row was unread', async () => {
      notificationsRepository.markRead.mockResolvedValue(1);
      notificationsRepository.findOwnedById.mockResolvedValue(
        makeNotificationRecord({
          id: 5,
          readAt: new Date('2026-01-02T00:00:00.000Z'),
        }),
      );

      const result = await service.markRead(2, 5);

      expect(notificationsRepository.markRead).toHaveBeenCalledWith(2, 5);
      expect(result.readAt).toBe('2026-01-02T00:00:00.000Z');
      expect(publisher.publishUnreadCount).toHaveBeenCalledTimes(1);
      expect(publisher.publishUnreadCount).toHaveBeenCalledWith(2, 3);
    });

    it('should return the record unchanged without publishing when it was already read', async () => {
      notificationsRepository.markRead.mockResolvedValue(0);
      notificationsRepository.findOwnedById.mockResolvedValue(
        makeNotificationRecord({
          id: 5,
          readAt: new Date('2025-12-31T00:00:00.000Z'),
        }),
      );

      const result = await service.markRead(2, 5);

      expect(result.readAt).toBe('2025-12-31T00:00:00.000Z');
      expect(publisher.publishUnreadCount).not.toHaveBeenCalled();
    });

    it('should throw 404 when the row is not owned or does not exist', async () => {
      notificationsRepository.markRead.mockResolvedValue(0);
      notificationsRepository.findOwnedById.mockResolvedValue(null);

      await expectNotFound(service.markRead(2, 5));
      expect(publisher.publishUnreadCount).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, 99999999999])(
      'should throw 404 early for the invalid id %s without touching the repository',
      async (id) => {
        await expectNotFound(service.markRead(2, id));
        expect(notificationsRepository.markRead).not.toHaveBeenCalled();
      },
    );

    it('should still succeed and warn when the publisher throws', async () => {
      const warnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      notificationsRepository.markRead.mockResolvedValue(1);
      notificationsRepository.findOwnedById.mockResolvedValue(
        makeNotificationRecord({ id: 5 }),
      );
      publisher.publishUnreadCount.mockRejectedValue(new Error('socket'));

      await expect(service.markRead(2, 5)).resolves.toBeDefined();
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('markAllRead', () => {
    it('should publish the new unread count when rows were updated', async () => {
      notificationsRepository.markAllRead.mockResolvedValue(3);
      notificationsRepository.countUnread.mockResolvedValue(0);

      await expect(service.markAllRead(2)).resolves.toEqual({
        updated: 3,
        unreadCount: 0,
      });
      expect(notificationsRepository.markAllRead).toHaveBeenCalledWith(
        2,
        undefined,
      );
      expect(publisher.publishUnreadCount).toHaveBeenCalledWith(2, 0);
    });

    it('should restrict to the board and return the remaining unread count', async () => {
      notificationsRepository.markAllRead.mockResolvedValue(1);
      notificationsRepository.countUnread.mockResolvedValue(2);

      await expect(service.markAllRead(2, 9)).resolves.toEqual({
        updated: 1,
        unreadCount: 2,
      });
      expect(notificationsRepository.markAllRead).toHaveBeenCalledWith(2, 9);
    });

    it('should not publish when nothing was updated', async () => {
      notificationsRepository.markAllRead.mockResolvedValue(0);
      notificationsRepository.countUnread.mockResolvedValue(0);

      await expect(service.markAllRead(2)).resolves.toEqual({
        updated: 0,
        unreadCount: 0,
      });
      expect(publisher.publishUnreadCount).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should soft delete, publish and return the unread count', async () => {
      notificationsRepository.softDelete.mockResolvedValue(1);
      notificationsRepository.countUnread.mockResolvedValue(4);

      await expect(service.remove(2, 5)).resolves.toEqual({
        deleted: true,
        unreadCount: 4,
      });
      expect(notificationsRepository.softDelete).toHaveBeenCalledWith(2, 5);
      expect(publisher.publishUnreadCount).toHaveBeenCalledWith(2, 4);
    });

    it('should throw 404 when nothing was deleted', async () => {
      notificationsRepository.softDelete.mockResolvedValue(0);

      await expect(service.remove(2, 5)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: expect.objectContaining({
          errorCode: ErrorCode.NOTIFICATION_NOT_FOUND,
        }),
      });
      expect(publisher.publishUnreadCount).not.toHaveBeenCalled();
    });

    it('should throw 404 early for an id outside int32', async () => {
      await expect(service.remove(2, 99999999999)).rejects.toBeInstanceOf(
        BusinessException,
      );
      expect(notificationsRepository.softDelete).not.toHaveBeenCalled();
    });
  });
});
