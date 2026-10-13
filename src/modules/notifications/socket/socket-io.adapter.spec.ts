import { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { mock, MockProxy } from 'jest-mock-extended';
import { AppEnv } from '@common/enums/app-env.enum';
import { SOCKET_AUTH_ERRORS } from '../notification.constants';
import { SocketIoAdapter } from './socket-io.adapter';

describe('SocketIoAdapter', () => {
  let configService: MockProxy<ConfigService>;
  let rootUse: jest.Mock;
  let fakeServer: { of: jest.Mock };
  let createSpy: jest.SpyInstance;
  let values: Record<string, unknown>;

  const app = {
    getUnderlyingHttpServer: () => ({}),
  } as unknown as INestApplicationContext;

  beforeEach(() => {
    values = {
      'app.nodeEnv': AppEnv.Development,
      'app.corsOrigins': ['http://a'],
      'socket.path': '/custom',
    };
    configService = mock<ConfigService>();
    configService.get.mockImplementation(
      (key: string, def?: unknown) => values[key] ?? def,
    );
    rootUse = jest.fn();
    fakeServer = { of: jest.fn().mockReturnValue({ use: rootUse }) };
    createSpy = jest
      .spyOn(IoAdapter.prototype, 'createIOServer')
      .mockReturnValue(fakeServer);
  });

  afterEach(() => {
    createSpy.mockRestore();
  });

  it('should merge path and cors from config into the server options', () => {
    const adapter = new SocketIoAdapter(app, configService);

    const server = adapter.createIOServer(0, { pingInterval: 1000 });

    expect(server).toBe(fakeServer);
    expect(createSpy).toHaveBeenCalledWith(0, {
      pingInterval: 1000,
      path: '/custom',
      cors: { origin: ['http://a'], credentials: true },
    });
  });

  it('should reflect any origin in development when no list is configured', () => {
    values['app.corsOrigins'] = [];
    const adapter = new SocketIoAdapter(app, configService);

    adapter.createIOServer(0);

    expect(createSpy).toHaveBeenCalledWith(
      0,
      expect.objectContaining({
        cors: { origin: true, credentials: true },
      }),
    );
  });

  it('should never use a wildcard origin together with credentials in production', () => {
    values['app.nodeEnv'] = AppEnv.Production;
    values['app.corsOrigins'] = [];
    const adapter = new SocketIoAdapter(app, configService);

    adapter.createIOServer(0);

    const options = createSpy.mock.calls[0][1] as {
      cors: { origin: unknown };
    };
    expect(options.cors.origin).toEqual([]);
    expect(options.cors.origin).not.toBe('*');
  });

  it('should reject every connection to the root namespace with UNAUTHORIZED', () => {
    const adapter = new SocketIoAdapter(app, configService);
    adapter.createIOServer(0);

    expect(fakeServer.of).toHaveBeenCalledWith('/');
    const middleware = rootUse.mock.calls[0][0] as (
      socket: unknown,
      next: (err?: Error) => void,
    ) => void;
    const next = jest.fn();
    middleware({}, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect((next.mock.calls[0][0] as Error).message).toBe(
      SOCKET_AUTH_ERRORS.UNAUTHORIZED,
    );
  });
});
