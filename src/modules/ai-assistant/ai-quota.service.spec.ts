import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { ErrorCode } from '@common/exceptions/error-code';
import { RedisService } from '@shared/redis/redis.service';
import { AiQuotaService } from './ai-quota.service';

describe('AiQuotaService', () => {
  let redis: MockProxy<RedisService>;
  let configService: MockProxy<ConfigService>;

  const build = (limit: number | undefined) => {
    configService.get.mockReturnValue(limit);
    return new AiQuotaService(redis, configService);
  };

  beforeEach(() => {
    redis = mock<RedisService>();
    configService = mock<ConfigService>();
  });

  it('should count one request per user per UTC day with a self-expiring key', async () => {
    const service = build(100);
    redis.incrementWithTtl.mockResolvedValue(1);

    await service.consume(7, new Date('2026-11-03T23:59:00Z'));

    expect(redis.incrementWithTtl).toHaveBeenCalledWith(
      'ai:quota:7:2026-11-03',
      48 * 60 * 60,
    );
  });

  it('should allow the request that exactly reaches the limit', async () => {
    const service = build(5);
    redis.incrementWithTtl.mockResolvedValue(5);

    await expect(service.consume(7)).resolves.toBeUndefined();
  });

  it('should throw 429 AI_QUOTA_EXCEEDED once the limit is passed', async () => {
    const service = build(5);
    redis.incrementWithTtl.mockResolvedValue(6);

    await expect(service.consume(7)).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      response: { errorCode: ErrorCode.AI_QUOTA_EXCEEDED },
    });
  });

  it('should not touch Redis when the limit is 0 (disabled)', async () => {
    const service = build(0);

    await service.consume(7);

    expect(redis.incrementWithTtl).not.toHaveBeenCalled();
  });

  it('should treat a missing config value as disabled', async () => {
    const service = build(undefined);

    await service.consume(7);

    expect(redis.incrementWithTtl).not.toHaveBeenCalled();
  });
});
