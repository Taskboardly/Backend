import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { mock, MockProxy } from 'jest-mock-extended';
import { RedisService } from '@shared/redis/redis.service';
import { RedisIoAdapter } from './redis-io.adapter';

jest.mock('@socket.io/redis-adapter', () => ({
  createAdapter: jest.fn(() => jest.fn()),
}));

const fakeClient = () => ({
  connect: jest.fn().mockResolvedValue(undefined),
  on: jest.fn(),
  destroy: jest.fn(),
  close: jest.fn().mockResolvedValue(undefined),
});

describe('RedisIoAdapter', () => {
  let redisService: MockProxy<RedisService>;
  let configService: MockProxy<ConfigService>;
  let adapter: RedisIoAdapter;
  let pub: ReturnType<typeof fakeClient>;
  let sub: ReturnType<typeof fakeClient>;
  let fakeServer: { adapter: jest.Mock; of: jest.Mock };

  beforeEach(() => {
    pub = fakeClient();
    sub = fakeClient();
    redisService = mock<RedisService>();
    redisService.duplicate
      .mockReturnValueOnce(pub as never)
      .mockReturnValueOnce(sub as never);
    configService = mock<ConfigService>();
    configService.get.mockImplementation((_key: string, def?: unknown) => def);
    fakeServer = {
      adapter: jest.fn(),
      of: jest.fn().mockReturnValue({ use: jest.fn() }),
    };
    jest
      .spyOn(IoAdapter.prototype, 'createIOServer')
      .mockReturnValue(fakeServer);
    jest.spyOn(IoAdapter.prototype, 'close').mockResolvedValue(undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    adapter = new RedisIoAdapter({} as never, configService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should attach the redis adapter to the server once both clients connect', async () => {
    await expect(adapter.connectToRedis(redisService)).resolves.toBe(true);
    expect(pub.on).toHaveBeenCalledWith('error', expect.any(Function));
    expect(sub.connect).toHaveBeenCalledTimes(1);

    adapter.createIOServer(0);

    expect(fakeServer.adapter).toHaveBeenCalledWith(expect.any(Function));
    // vẫn chặn root namespace như SocketIoAdapter (05)
    expect(fakeServer.of).toHaveBeenCalledWith('/');
  });

  it('should fall back to the in-memory adapter when Redis cannot connect', async () => {
    sub.connect.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(adapter.connectToRedis(redisService)).resolves.toBe(false);
    expect(pub.destroy).toHaveBeenCalledTimes(1);
    expect(sub.destroy).toHaveBeenCalledTimes(1);

    adapter.createIOServer(0);

    expect(fakeServer.adapter).not.toHaveBeenCalled();
  });

  it('should close both clients after the server on shutdown', async () => {
    await adapter.connectToRedis(redisService);

    await adapter.close(fakeServer as never);

    expect(pub.close).toHaveBeenCalledTimes(1);
    expect(sub.close).toHaveBeenCalledTimes(1);
  });
});
