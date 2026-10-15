import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { Job } from 'bullmq';
import { DueDateReminderService } from './due-date-reminder.service';
import { NotificationCleanupService } from './notification-cleanup.service';
import { NotificationCronProcessor } from './notification-cron.processor';

describe('NotificationCronProcessor', () => {
  let dueDateReminder: MockProxy<DueDateReminderService>;
  let cleanup: MockProxy<NotificationCleanupService>;
  let configService: MockProxy<ConfigService>;
  let processor: NotificationCronProcessor;
  let warnSpy: jest.SpyInstance;

  const job = (name: string) =>
    ({ name, id: `${name}-1`, data: {}, attemptsMade: 0 }) as unknown as Job<
      Record<string, never>
    >;

  beforeEach(() => {
    dueDateReminder = mock<DueDateReminderService>();
    cleanup = mock<NotificationCleanupService>();
    configService = mock<ConfigService>();
    configService.get.mockImplementation((_key: string, def?: unknown) => def);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    processor = new NotificationCronProcessor(
      dueDateReminder,
      cleanup,
      configService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['due-soon', 'due-soon'],
    ['overdue', 'overdue'],
  ])(
    'should route job %s to DueDateReminderService.run(%s)',
    async (name, kind) => {
      dueDateReminder.run.mockResolvedValue({ kind } as never);

      await expect(processor.process(job(name))).resolves.toEqual({ kind });
      expect(dueDateReminder.run).toHaveBeenCalledWith(kind);
    },
  );

  it('should route job cleanup to NotificationCleanupService.run()', async () => {
    cleanup.run.mockResolvedValue({ deleted: 1 } as never);

    await expect(processor.process(job('cleanup'))).resolves.toEqual({
      deleted: 1,
    });
    expect(cleanup.run).toHaveBeenCalledWith();
  });

  it('should warn and resolve undefined for an unknown job', async () => {
    await expect(processor.process(job('unknown'))).resolves.toBeUndefined();
    expect(dueDateReminder.run).not.toHaveBeenCalled();
    expect(cleanup.run).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Unknown job unknown'),
    );
  });

  it('should run the worker on bootstrap when the worker is enabled', () => {
    const run = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(processor, 'worker', { value: { run } });

    processor.onApplicationBootstrap();

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('should not touch the worker when NOTIFICATION_WORKER_ENABLED=false', () => {
    configService.get.mockReturnValue(false);
    const run = jest.fn();
    Object.defineProperty(processor, 'worker', { value: { run } });

    processor.onApplicationBootstrap();

    expect(run).not.toHaveBeenCalled();
  });

  it('should log failed jobs with the attempt number', () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error');

    processor.onFailed(
      { name: 'due-soon', id: '1', attemptsMade: 2 } as unknown as Job,
      new Error('db down'),
    );

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('due-soon#1 failed (attempt 2): db down'),
      expect.any(String),
    );
  });
});
