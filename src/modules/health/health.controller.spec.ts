import { HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { mock, MockProxy } from 'jest-mock-extended';
import { HealthController } from './health.controller';
import { HealthService, HealthStatus } from './health.service';

const makeRes = () => {
  const res = { status: jest.fn() };
  return { res: res as unknown as Response, raw: res };
};

const healthy: HealthStatus = {
  status: 'ok',
  timestamp: '2026-05-31T00:00:00.000Z',
  uptime: 1,
  services: { postgres: 'up', redis: 'up' },
};

describe('HealthController', () => {
  let service: MockProxy<HealthService>;
  let controller: HealthController;

  beforeEach(() => {
    service = mock<HealthService>();
    controller = new HealthController(service);
  });

  it('should return the health payload with the default 200 when all dependencies are up', async () => {
    service.check.mockResolvedValue(healthy);
    const { res, raw } = makeRes();

    await expect(controller.check(res)).resolves.toEqual(healthy);
    expect(raw.status).not.toHaveBeenCalled();
  });

  it.each([
    ['postgres', { postgres: 'down', redis: 'up' }],
    ['redis', { postgres: 'up', redis: 'down' }],
    ['both', { postgres: 'down', redis: 'down' }],
  ] as const)(
    'should respond 503 but keep the payload when %s is down',
    async (_label, services) => {
      const degraded: HealthStatus = { ...healthy, status: 'error', services };
      service.check.mockResolvedValue(degraded);
      const { res, raw } = makeRes();

      await expect(controller.check(res)).resolves.toEqual(degraded);
      expect(raw.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    },
  );
});
