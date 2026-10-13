import { ConfigService } from '@nestjs/config';
import { mock } from 'jest-mock-extended';
import { createClient } from 'redis';
import { RedisService } from './redis.service';

jest.mock('redis', () => ({ createClient: jest.fn() }));

describe('RedisService', () => {
  const duplicated = { connect: jest.fn() };
  const client = {
    on: jest.fn(),
    connect: jest.fn().mockResolvedValue(undefined),
    quit: jest.fn().mockResolvedValue(undefined),
    isOpen: false,
    duplicate: jest.fn().mockReturnValue(duplicated),
    ping: jest.fn().mockResolvedValue('PONG'),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (createClient as jest.Mock).mockReturnValue(client);
  });

  const makeService = () => {
    const configService = mock<ConfigService>();
    configService.getOrThrow.mockImplementation((key: string) =>
      key === 'redis.host' ? 'localhost' : 6379,
    );
    return new RedisService(configService);
  };

  it('should create the client from config without connecting', () => {
    makeService();

    expect(createClient).toHaveBeenCalledWith({
      socket: { host: 'localhost', port: 6379 },
    });
    expect(client.connect).not.toHaveBeenCalled();
  });

  it('should return a duplicated, unconnected client for pub/sub', () => {
    const service = makeService();

    expect(service.duplicate()).toBe(duplicated);
    expect(client.duplicate).toHaveBeenCalledTimes(1);
    expect(duplicated.connect).not.toHaveBeenCalled();
  });
});
