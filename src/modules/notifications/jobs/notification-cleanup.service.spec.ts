import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import {
  CLEANUP_BATCH_PAUSE_MS,
  CLEANUP_BATCH_SIZE,
  CLEANUP_MAX_BATCHES,
} from '../notification.constants';
import { NotificationsRepository } from '../repositories/notifications.repository';
import { NotificationCleanupService } from './notification-cleanup.service';

const NOW = new Date('2026-09-26T01:00:00.000Z');

describe('NotificationCleanupService', () => {
  let repository: MockProxy<NotificationsRepository>;
  let configService: MockProxy<ConfigService>;
  let service: NotificationCleanupService;

  beforeEach(() => {
    jest.useFakeTimers();
    repository = mock<NotificationsRepository>();
    configService = mock<ConfigService>();
    configService.get.mockImplementation((_key: string, def?: unknown) => def);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    service = new NotificationCleanupService(repository, configService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should delete in batches with a pause and stop when a batch is short', async () => {
    repository.hardDeleteReadOlderThan
      .mockResolvedValueOnce(1000)
      .mockResolvedValueOnce(1000)
      .mockResolvedValueOnce(250);

    const promise = service.run(NOW);
    await jest.advanceTimersByTimeAsync(CLEANUP_BATCH_PAUSE_MS * 2);
    const summary = await promise;

    expect(repository.hardDeleteReadOlderThan).toHaveBeenCalledTimes(3);
    expect(repository.hardDeleteReadOlderThan).toHaveBeenCalledWith(
      new Date('2026-06-28T01:00:00.000Z'),
      CLEANUP_BATCH_SIZE,
    );
    expect(summary).toEqual({
      cutoff: '2026-06-28T01:00:00.000Z',
      retentionDays: 90,
      deleted: 2250,
      batches: 3,
      truncated: false,
    });
  });

  it('should stop after one query when nothing matches', async () => {
    repository.hardDeleteReadOlderThan.mockResolvedValue(0);

    const summary = await service.run(NOW);

    expect(repository.hardDeleteReadOlderThan).toHaveBeenCalledTimes(1);
    expect(summary.deleted).toBe(0);
    expect(summary.batches).toBe(0);
  });

  it('should use the configured retention', async () => {
    configService.get.mockReturnValue(7);
    repository.hardDeleteReadOlderThan.mockResolvedValue(0);

    const summary = await service.run(NOW);

    expect(summary.cutoff).toBe('2026-09-19T01:00:00.000Z');
    expect(summary.retentionDays).toBe(7);
  });

  it('should cap the number of batches and report truncated', async () => {
    repository.hardDeleteReadOlderThan.mockResolvedValue(CLEANUP_BATCH_SIZE);

    const promise = service.run(NOW);
    await jest.advanceTimersByTimeAsync(
      CLEANUP_BATCH_PAUSE_MS * (CLEANUP_MAX_BATCHES + 1),
    );
    const summary = await promise;

    expect(repository.hardDeleteReadOlderThan).toHaveBeenCalledTimes(
      CLEANUP_MAX_BATCHES,
    );
    expect(summary.truncated).toBe(true);
    expect(summary.deleted).toBe(CLEANUP_MAX_BATCHES * CLEANUP_BATCH_SIZE);
  });
});
