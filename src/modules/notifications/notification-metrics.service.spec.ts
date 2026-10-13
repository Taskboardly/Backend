import { ConfigService } from '@nestjs/config';
import { RedisAdapter } from '@socket.io/redis-adapter';
import { mock, MockProxy } from 'jest-mock-extended';
import { Queue } from 'bullmq';
import { QUEUE_METRICS_TIMEOUT_MS } from './notification.constants';
import { NotificationMetricsService } from './notification-metrics.service';
import { NotificationsGateway } from './notifications.gateway';

describe('NotificationMetricsService', () => {
  let gateway: { server?: unknown };
  let emailQueue: MockProxy<Queue>;
  let cronQueue: MockProxy<Queue>;
  let configService: MockProxy<ConfigService>;
  let service: NotificationMetricsService;

  const counts = {
    waiting: 0,
    active: 0,
    delayed: 3,
    failed: 0,
    completed: 2,
    paused: 0,
  };

  beforeEach(() => {
    gateway = {
      server: {
        sockets: new Map([
          ['a', {}],
          ['b', {}],
        ]),
        adapter: {},
      },
    };
    emailQueue = mock<Queue>();
    cronQueue = mock<Queue>();
    emailQueue.getJobCounts.mockResolvedValue({ ...counts, completed: 12 });
    cronQueue.getJobCounts.mockResolvedValue(counts);
    configService = mock<ConfigService>();
    configService.get.mockImplementation((_key: string, def?: unknown) => def);
    service = new NotificationMetricsService(
      gateway as unknown as NotificationsGateway,
      emailQueue,
      cronQueue,
      configService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should report local socket count, memory adapter, worker flag and queue counts', async () => {
    await expect(service.collect()).resolves.toEqual({
      sockets: { connected: 2, adapter: 'memory' },
      worker: { enabled: true },
      queues: {
        'notification-email': { ...counts, completed: 12 },
        'notification-cron': counts,
      },
    });
    expect(emailQueue.getJobCounts).toHaveBeenCalledWith(
      'waiting',
      'active',
      'delayed',
      'failed',
      'completed',
      'paused',
    );
  });

  it('should detect the redis adapter and a gateway without server', async () => {
    (gateway.server as { adapter: unknown }).adapter = Object.create(
      RedisAdapter.prototype,
    ) as unknown;
    expect((await service.collect()).sockets.adapter).toBe('redis');

    gateway.server = undefined;
    expect((await service.collect()).sockets).toEqual({
      connected: 0,
      adapter: 'memory',
    });
  });

  it('should return null for a queue whose counts never resolve (Redis down)', async () => {
    jest.useFakeTimers();
    cronQueue.getJobCounts.mockReturnValue(new Promise(() => undefined));

    const promise = service.collect();
    await jest.advanceTimersByTimeAsync(QUEUE_METRICS_TIMEOUT_MS);
    const metrics = await promise;

    expect(metrics.queues['notification-cron']).toBeNull();
    expect(metrics.queues['notification-email']).toEqual({
      ...counts,
      completed: 12,
    });
  });

  it('should return null for a queue whose counts reject', async () => {
    emailQueue.getJobCounts.mockRejectedValue(new Error('ECONNREFUSED'));

    expect((await service.collect()).queues['notification-email']).toBeNull();
  });
});
