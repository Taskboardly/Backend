import { mock, MockProxy } from 'jest-mock-extended';
import { NotificationMetricsService } from '@modules/notifications/notification-metrics.service';
import { AppController } from './app.controller';

describe('AppController', () => {
  let metrics: MockProxy<NotificationMetricsService>;
  let controller: AppController;

  beforeEach(() => {
    metrics = mock<NotificationMetricsService>();
    controller = new AppController(metrics);
  });

  it('should return the static info payload', () => {
    expect(controller.getInfo()).toEqual({ status: 'ok' });
  });

  it('should merge notification metrics into the status payload', async () => {
    const collected = {
      sockets: { connected: 1, adapter: 'memory' as const },
      worker: { enabled: true },
      queues: {},
    };
    metrics.collect.mockResolvedValue(collected);

    await expect(controller.getStatus()).resolves.toEqual({
      message: 'APIs V1 are ready to use.',
      notifications: collected,
    });
  });

  it('should never fail because of metrics', async () => {
    metrics.collect.mockRejectedValue(new Error('gateway not ready'));

    await expect(controller.getStatus()).resolves.toEqual({
      message: 'APIs V1 are ready to use.',
      notifications: null,
    });
  });
});
