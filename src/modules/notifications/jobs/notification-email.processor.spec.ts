import { HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { Job, Queue, UnrecoverableError } from 'bullmq';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { EmailProvider } from '@/providers/brevo.provider';
import { NotificationsRepository } from '../repositories/notifications.repository';
import { NotificationPreferencesRepository } from '../repositories/notification-preferences.repository';
import { NotificationEmailProcessor } from './notification-email.processor';
import { makeNotificationEmailRecord } from '../../../../test/factories/notification.factory';

describe('NotificationEmailProcessor', () => {
  let queue: MockProxy<Queue>;
  let notificationsRepository: MockProxy<NotificationsRepository>;
  let preferencesRepository: MockProxy<NotificationPreferencesRepository>;
  let emailProvider: MockProxy<EmailProvider>;
  let configService: MockProxy<ConfigService>;
  let values: Record<string, unknown>;
  let processor: NotificationEmailProcessor;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  const sendJob = (notificationId = 1) =>
    ({
      name: 'send',
      data: { notificationId },
      id: `send:${notificationId}`,
      attemptsMade: 0,
    }) as unknown as Job;
  const digestJob = () =>
    ({
      name: 'digest',
      data: {},
      id: 'digest',
      attemptsMade: 0,
    }) as unknown as Job;

  beforeEach(() => {
    queue = mock<Queue>();
    notificationsRepository = mock<NotificationsRepository>();
    preferencesRepository = mock<NotificationPreferencesRepository>();
    emailProvider = mock<EmailProvider>();
    configService = mock<ConfigService>();
    values = {
      'notification.emailEnabled': true,
      'notification.workerEnabled': true,
      'app.brevoApiKey': 'k',
      'app.frontendUrl': 'http://localhost:3000',
      'app.mailSenderName': 'Taskboardly',
      'notification.digestCron': '0 8 * * *',
      'notification.cronTimezone': 'Asia/Ho_Chi_Minh',
    };
    configService.get.mockImplementation((key: string, def?: unknown) =>
      key in values ? values[key] : def,
    );
    configService.getOrThrow.mockImplementation((key: string) => values[key]);
    preferencesRepository.findByUser.mockResolvedValue([]);
    preferencesRepository.findByUsers.mockResolvedValue([]);
    notificationsRepository.markEmailSent.mockImplementation((ids: number[]) =>
      Promise.resolve(ids.length),
    );
    emailProvider.sendEmail.mockResolvedValue(undefined);
    queue.upsertJobScheduler.mockResolvedValue({} as never);
    queue.removeJobScheduler.mockResolvedValue(true);
    errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    processor = new NotificationEmailProcessor(
      queue,
      notificationsRepository,
      preferencesRepository,
      emailProvider,
      configService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('send', () => {
    const mentioned = () =>
      makeNotificationEmailRecord({
        id: 1,
        type: NotificationType.COMMENT_MENTIONED,
        boardId: 1,
        cardId: 5,
        payload: {
          boardTitle: 'B',
          boardCode: 'B',
          cardCode: 'PIPC-1',
          cardTitle: 'c',
          commentExcerpt: 'hi',
          actorDisplayName: 'M',
        },
      });

    it('should send the email, mark it sent and return { sent: 1 }', async () => {
      notificationsRepository.findByIdForEmail.mockResolvedValue(mentioned());

      await expect(processor.process(sendJob())).resolves.toEqual({ sent: 1 });

      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        'owner@example.com',
        expect.stringContaining('PIPC-1'),
        expect.stringContaining('/project/1/issues/PIPC-1'),
      );
      expect(notificationsRepository.markEmailSent).toHaveBeenCalledWith([1]);
    });

    it('should skip an already sent notification', async () => {
      notificationsRepository.findByIdForEmail.mockResolvedValue(
        makeNotificationEmailRecord({
          ...mentioned(),
          emailSentAt: new Date(),
        }),
      );

      await expect(processor.process(sendJob())).resolves.toEqual({
        skipped: 'ALREADY_SENT',
      });
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it.each([
      ['NOT_FOUND', null],
      [
        'RECIPIENT_INACTIVE',
        {
          ...mentioned(),
          recipient: { ...mentioned().recipient, isActive: false },
        },
      ],
      [
        'RECIPIENT_INACTIVE',
        {
          ...mentioned(),
          recipient: { ...mentioned().recipient, deletedAt: new Date() },
        },
      ],
      [
        'UNSUPPORTED_TYPE',
        { ...mentioned(), type: NotificationType.BOARD_INVITED },
      ],
    ])('should skip with %s', async (reason, record) => {
      notificationsRepository.findByIdForEmail.mockResolvedValue(
        record as never,
      );

      await expect(processor.process(sendJob())).resolves.toEqual({
        skipped: reason,
      });
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should re-check the preference and skip when EMAIL was turned off', async () => {
      notificationsRepository.findByIdForEmail.mockResolvedValue(mentioned());
      preferencesRepository.findByUser.mockResolvedValue([
        {
          userId: 2,
          type: NotificationType.COMMENT_MENTIONED,
          channel: NotificationChannel.EMAIL,
          enabled: false,
        },
      ]);

      await expect(processor.process(sendJob())).resolves.toEqual({
        skipped: 'PREFERENCE_OFF',
      });
    });

    it('should skip without touching the database when the provider is not configured', async () => {
      values['app.brevoApiKey'] = undefined;

      await expect(processor.process(sendJob())).resolves.toEqual({
        skipped: 'PROVIDER_NOT_CONFIGURED',
      });
      expect(notificationsRepository.findByIdForEmail).not.toHaveBeenCalled();
    });

    it('should skip when email is disabled', async () => {
      values['notification.emailEnabled'] = false;

      await expect(processor.process(sendJob())).resolves.toEqual({
        skipped: 'EMAIL_DISABLED',
      });
    });

    it('should reject so BullMQ retries when the provider fails, without marking', async () => {
      notificationsRepository.findByIdForEmail.mockResolvedValue(mentioned());
      const error = new BusinessException(
        ErrorCode.EMAIL_SERVICE_UNAVAILABLE,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
      emailProvider.sendEmail.mockRejectedValue(error);

      await expect(processor.process(sendJob())).rejects.toBe(error);
      expect(notificationsRepository.markEmailSent).not.toHaveBeenCalled();
    });

    it('should resolve and log when marking fails after a successful send', async () => {
      notificationsRepository.findByIdForEmail.mockResolvedValue(mentioned());
      notificationsRepository.markEmailSent.mockRejectedValue(new Error('db'));

      await expect(processor.process(sendJob())).resolves.toEqual({ sent: 1 });
      expect(errorSpy).toHaveBeenCalled();
    });

    it('should warn when fewer rows than expected were marked', async () => {
      notificationsRepository.findByIdForEmail.mockResolvedValue(mentioned());
      notificationsRepository.markEmailSent.mockResolvedValue(0);

      await expect(processor.process(sendJob())).resolves.toEqual({ sent: 1 });
      expect(warnSpy).toHaveBeenCalled();
    });

    it('should reject unknown job names with an UnrecoverableError', async () => {
      await expect(
        processor.process({
          name: 'nope',
          data: {},
          id: 'x',
        } as unknown as Job),
      ).rejects.toBeInstanceOf(UnrecoverableError);
    });
  });

  describe('digest', () => {
    const row = (
      id: number,
      recipientUserId: number,
      type = NotificationType.CARD_ASSIGNED,
    ) =>
      makeNotificationEmailRecord({
        id,
        recipientUserId,
        type,
        recipient: {
          id: recipientUserId,
          email: `u${recipientUserId}@example.com`,
          displayName: 'U',
          isActive: true,
          deletedAt: null,
        },
      });

    it('should return early when nothing is pending', async () => {
      notificationsRepository.findUnreadForDigest.mockResolvedValue([]);

      await expect(processor.process(digestJob())).resolves.toEqual({
        users: 0,
        sent: 0,
        failed: 0,
      });
      expect(preferencesRepository.findByUsers).not.toHaveBeenCalled();
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should query the digest window without immediate or unsupported types', async () => {
      notificationsRepository.findUnreadForDigest.mockResolvedValue([]);
      const before = Date.now();

      await processor.process(digestJob());

      const [since, types] =
        notificationsRepository.findUnreadForDigest.mock.calls[0];
      expect(
        Math.abs(before - 24 * 60 * 60 * 1000 - since.getTime()),
      ).toBeLessThan(5000);
      expect(types).not.toContain(NotificationType.COMMENT_MENTIONED);
      expect(types).not.toContain(NotificationType.BOARD_INVITED);
      expect(types).toContain(NotificationType.CARD_ASSIGNED);
    });

    it('should send one mail only to users who enabled EMAIL for the type and mark only their rows', async () => {
      notificationsRepository.findUnreadForDigest.mockResolvedValue([
        row(1, 10),
        row(2, 10),
        row(3, 20),
      ]);
      preferencesRepository.findByUsers.mockResolvedValue([
        {
          userId: 10,
          type: NotificationType.CARD_ASSIGNED,
          channel: NotificationChannel.EMAIL,
          enabled: true,
        },
      ]);

      await expect(processor.process(digestJob())).resolves.toEqual({
        users: 2,
        sent: 1,
        failed: 0,
      });

      expect(emailProvider.sendEmail).toHaveBeenCalledTimes(1);
      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        'u10@example.com',
        expect.stringContaining('2 thông báo'),
        expect.any(String),
      );
      expect(notificationsRepository.markEmailSent).toHaveBeenCalledWith([
        1, 2,
      ]);
    });

    it('should keep sending to other users and reject at the end when one user fails', async () => {
      notificationsRepository.findUnreadForDigest.mockResolvedValue([
        row(1, 10),
        row(2, 20),
      ]);
      preferencesRepository.findByUsers.mockResolvedValue([
        {
          userId: 10,
          type: NotificationType.CARD_ASSIGNED,
          channel: NotificationChannel.EMAIL,
          enabled: true,
        },
        {
          userId: 20,
          type: NotificationType.CARD_ASSIGNED,
          channel: NotificationChannel.EMAIL,
          enabled: true,
        },
      ]);
      emailProvider.sendEmail
        .mockRejectedValueOnce(new Error('brevo'))
        .mockResolvedValueOnce(undefined);

      await expect(processor.process(digestJob())).rejects.toThrow(
        'Digest failed for 1/2 users',
      );
      expect(notificationsRepository.markEmailSent).toHaveBeenCalledTimes(1);
      expect(notificationsRepository.markEmailSent).toHaveBeenCalledWith([2]);
    });

    it('should skip the digest when the provider is not configured', async () => {
      values['app.brevoApiKey'] = undefined;

      await expect(processor.process(digestJob())).resolves.toEqual({
        users: 0,
        sent: 0,
        failed: 0,
      });
      expect(
        notificationsRepository.findUnreadForDigest,
      ).not.toHaveBeenCalled();
    });
  });

  describe('onApplicationBootstrap', () => {
    const attachWorker = () => {
      const run = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(processor, 'worker', {
        value: { run },
        configurable: true,
      });
      return run;
    };

    it('should run the worker and upsert the digest scheduler', async () => {
      const run = attachWorker();

      await processor.onApplicationBootstrap();

      expect(run).toHaveBeenCalledTimes(1);
      expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
        'digest',
        { pattern: '0 8 * * *', tz: 'Asia/Ho_Chi_Minh' },
        { name: 'digest', data: {} },
      );
    });

    it('should do nothing when the worker is disabled', async () => {
      values['notification.workerEnabled'] = false;
      const run = attachWorker();

      await processor.onApplicationBootstrap();

      expect(run).not.toHaveBeenCalled();
      expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
    });

    it('should remove the scheduler when email is disabled', async () => {
      values['notification.emailEnabled'] = false;
      attachWorker();

      await processor.onApplicationBootstrap();

      expect(queue.removeJobScheduler).toHaveBeenCalledWith('digest');
      expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
    });

    it('should log and not throw when the scheduler cannot be upserted', async () => {
      attachWorker();
      queue.upsertJobScheduler.mockRejectedValue(new Error('bad cron'));

      await expect(processor.onApplicationBootstrap()).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('bad cron'),
      );
    });
  });
});
