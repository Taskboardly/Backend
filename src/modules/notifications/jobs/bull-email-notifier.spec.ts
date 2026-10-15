import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { Queue } from 'bullmq';
import { NotificationPreferencesRepository } from '../repositories/notification-preferences.repository';
import { BullEmailNotifier, EmailSendJobData } from './bull-email-notifier';
import { makeNotificationRecord } from '../../../../test/factories/notification.factory';

describe('BullEmailNotifier', () => {
  let queue: MockProxy<Queue<EmailSendJobData>>;
  let preferencesRepository: MockProxy<NotificationPreferencesRepository>;
  let configService: MockProxy<ConfigService>;
  let values: Record<string, unknown>;
  let errorSpy: jest.SpyInstance;

  const build = () =>
    new BullEmailNotifier(queue, preferencesRepository, configService);

  beforeEach(() => {
    queue = mock<Queue<EmailSendJobData>>();
    preferencesRepository = mock<NotificationPreferencesRepository>();
    preferencesRepository.findByUser.mockResolvedValue([]);
    configService = mock<ConfigService>();
    values = { 'notification.emailEnabled': true, 'app.brevoApiKey': 'key' };
    configService.get.mockImplementation((key: string, def?: unknown) =>
      key in values ? values[key] : def,
    );
    queue.add.mockResolvedValue({} as never);
    errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  it('should register a queue error listener', () => {
    build();

    expect(queue.on).toHaveBeenCalledWith('error', expect.any(Function));
  });

  it('should enqueue a send job with a stable jobId for an immediate type', async () => {
    const record = makeNotificationRecord({
      id: 7,
      type: NotificationType.COMMENT_MENTIONED,
    });

    await build().notify(record);

    expect(queue.add).toHaveBeenCalledWith(
      'send',
      { notificationId: 7 },
      { jobId: 'send-7' },
    );
  });

  it('should not enqueue a digest type', async () => {
    await build().notify(
      makeNotificationRecord({ type: NotificationType.CARD_ASSIGNED }),
    );

    expect(queue.add).not.toHaveBeenCalled();
    expect(preferencesRepository.findByUser).not.toHaveBeenCalled();
  });

  it('should not enqueue when the user disabled EMAIL for the type', async () => {
    preferencesRepository.findByUser.mockResolvedValue([
      {
        userId: 2,
        type: NotificationType.COMMENT_MENTIONED,
        channel: NotificationChannel.EMAIL,
        enabled: false,
      },
    ]);

    await build().notify(
      makeNotificationRecord({ type: NotificationType.COMMENT_MENTIONED }),
    );

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('should not enqueue nor query preferences when email is disabled', async () => {
    values['notification.emailEnabled'] = false;

    await build().notify(
      makeNotificationRecord({ type: NotificationType.COMMENT_MENTIONED }),
    );

    expect(queue.add).not.toHaveBeenCalled();
    expect(preferencesRepository.findByUser).not.toHaveBeenCalled();
  });

  it('should not enqueue when the provider is not configured', async () => {
    values['app.brevoApiKey'] = '';

    await build().notify(
      makeNotificationRecord({ type: NotificationType.COMMENT_MENTIONED }),
    );

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('should log and resolve when the queue rejects', async () => {
    queue.add.mockRejectedValue(new Error('redis down'));

    await expect(
      build().notify(
        makeNotificationRecord({ type: NotificationType.COMMENT_MENTIONED }),
      ),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('should give up after the enqueue timeout when the queue hangs', async () => {
    jest.useFakeTimers();
    queue.add.mockReturnValue(new Promise(() => undefined) as never);
    const notifier = build();

    const pending = notifier.notify(
      makeNotificationRecord({ type: NotificationType.COMMENT_MENTIONED }),
    );
    await jest.advanceTimersByTimeAsync(2000);

    await expect(pending).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('timeout'));
  });
});
