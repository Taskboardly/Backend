import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { Queue } from 'bullmq';
import { NOTIFICATION_JOB_DEFAULT_OPTIONS } from '../notification.constants';
import { NotificationCronScheduler } from './notification-cron.scheduler';

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

describe('NotificationCronScheduler', () => {
  let queue: MockProxy<Queue>;
  let configService: MockProxy<ConfigService>;
  let scheduler: NotificationCronScheduler;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    queue = mock<Queue>();
    queue.upsertJobScheduler.mockResolvedValue({} as never);
    queue.getJobSchedulers.mockResolvedValue([
      { key: 'due-soon' },
      { key: 'legacy' },
    ] as never);
    queue.removeJobScheduler.mockResolvedValue(true);
    configService = mock<ConfigService>();
    configService.get.mockImplementation((_key: string, def?: unknown) => def);
    errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    scheduler = new NotificationCronScheduler(queue, configService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should upsert the three schedulers with pattern + tz and remove stale ones', async () => {
    scheduler.onApplicationBootstrap();
    await flushPromises();

    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(3);
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'due-soon',
      { pattern: '0 8 * * *', tz: 'Asia/Ho_Chi_Minh' },
      { name: 'due-soon', data: {}, opts: NOTIFICATION_JOB_DEFAULT_OPTIONS },
    );
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'overdue',
      { pattern: '0 8 * * *', tz: 'Asia/Ho_Chi_Minh' },
      { name: 'overdue', data: {}, opts: NOTIFICATION_JOB_DEFAULT_OPTIONS },
    );
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'cleanup',
      { pattern: '0 3 * * 0', tz: 'Asia/Ho_Chi_Minh' },
      { name: 'cleanup', data: {}, opts: NOTIFICATION_JOB_DEFAULT_OPTIONS },
    );
    expect(queue.removeJobScheduler).toHaveBeenCalledTimes(1);
    expect(queue.removeJobScheduler).toHaveBeenCalledWith('legacy');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Removed stale job scheduler legacy'),
    );
  });

  it('should use the configured cron patterns and timezone', async () => {
    const values: Record<string, unknown> = {
      'notification.workerEnabled': true,
      'notification.cronTimezone': 'UTC',
      'notification.dueCron': '*/2 * * * *',
      'notification.cleanupCron': '0 0 * * *',
    };
    configService.get.mockImplementation((key: string, def?: unknown) =>
      key in values ? values[key] : def,
    );

    await scheduler.registerSchedulers();

    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'overdue',
      { pattern: '*/2 * * * *', tz: 'UTC' },
      expect.any(Object),
    );
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'cleanup',
      { pattern: '0 0 * * *', tz: 'UTC' },
      expect.any(Object),
    );
  });

  it('should do nothing when the worker is disabled on this instance', async () => {
    configService.get.mockReturnValue(false);

    scheduler.onApplicationBootstrap();
    await flushPromises();

    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
    expect(queue.getJobSchedulers).not.toHaveBeenCalled();
  });

  it('should log instead of throwing when Redis/cron registration fails', async () => {
    queue.upsertJobScheduler.mockRejectedValue(new Error('bad cron'));

    expect(() => scheduler.onApplicationBootstrap()).not.toThrow();
    await flushPromises();

    expect(errorSpy).toHaveBeenCalledWith(
      'Register job schedulers failed',
      expect.stringContaining('bad cron'),
    );
  });
});
