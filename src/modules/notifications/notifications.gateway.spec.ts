import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import type { BroadcastOperator } from 'socket.io';
import {
  MAX_TIMER_MS,
  NotificationSocket,
  NotificationSocketData,
  NotificationsGateway,
  NotificationsNamespace,
  ServerToClientEvents,
} from './notifications.gateway';
import { SOCKET_AUTH_ERRORS, SOCKET_EVENTS } from './notification.constants';
import { WsAuthError, WsAuthService } from './socket/ws-auth.service';

type Broadcast = BroadcastOperator<
  ServerToClientEvents,
  NotificationSocketData
>;
type Middleware = (
  socket: NotificationSocket,
  next: (err?: Error) => void,
) => void;

describe('NotificationsGateway', () => {
  let wsAuthService: MockProxy<WsAuthService>;
  let configService: MockProxy<ConfigService>;
  let server: MockProxy<NotificationsNamespace>;
  let broadcast: MockProxy<Broadcast>;
  let gateway: NotificationsGateway;
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  const nowSec = () => Math.floor(Date.now() / 1000);

  const makeSocket = (over: Record<string, unknown> = {}): NotificationSocket =>
    ({
      id: 'sock-1',
      data: {},
      nsp: server,
      handshake: { headers: {}, auth: {}, address: '127.0.0.1' },
      join: jest.fn(),
      emit: jest.fn(),
      disconnect: jest.fn(),
      once: jest.fn(),
      ...over,
    }) as unknown as NotificationSocket;

  const runMiddleware = async (socket: NotificationSocket) => {
    gateway.afterInit(server);
    const middleware: Middleware = server.use.mock.calls[0][0];
    return new Promise<Error | undefined>((resolve) => {
      middleware(socket, (err?: Error) => resolve(err));
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    wsAuthService = mock<WsAuthService>();
    configService = mock<ConfigService>();
    configService.get.mockReturnValue(2);
    server = mock<NotificationsNamespace>();
    broadcast = mock<Broadcast>();
    server.to.mockReturnValue(broadcast);
    server.in.mockReturnValue(broadcast);
    broadcast.fetchSockets.mockResolvedValue([]);
    logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    gateway = new NotificationsGateway(wsAuthService, configService);
    gateway.server = server;
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    logSpy.mockRestore();
    warnSpy.mockRestore();
  });

  describe('afterInit / middleware', () => {
    it('should register exactly one middleware and log readiness', () => {
      gateway.afterInit(server);

      expect(server.use).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('maxSocketsPerUser=2'),
      );
    });

    it('should accept the socket and store the user when authentication passes', async () => {
      const socket = makeSocket();
      const user = { userId: 7, email: 'a@b.c', exp: nowSec() + 60 };
      wsAuthService.authenticate.mockResolvedValue(user);

      const err = await runMiddleware(socket);

      expect(err).toBeUndefined();
      expect(socket.data.user).toEqual(user);
      expect(server.in).toHaveBeenCalledWith('user:7');
    });

    it.each([
      SOCKET_AUTH_ERRORS.TOKEN_EXPIRED,
      SOCKET_AUTH_ERRORS.UNAUTHORIZED,
      SOCKET_AUTH_ERRORS.USER_INACTIVE,
    ])('should pass %s to next as the error message', async (code) => {
      wsAuthService.authenticate.mockRejectedValue(new WsAuthError(code));

      const err = await runMiddleware(makeSocket());

      expect(err?.message).toBe(code);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(`code=${code}`),
      );
    });

    it('should reject with TOO_MANY_CONNECTIONS once the user hit the limit, after authenticating', async () => {
      wsAuthService.authenticate.mockResolvedValue({
        userId: 7,
        email: 'a@b.c',
        exp: nowSec() + 60,
      });
      broadcast.fetchSockets.mockResolvedValue([{}, {}] as never);

      const err = await runMiddleware(makeSocket());

      expect(wsAuthService.authenticate).toHaveBeenCalledTimes(1);
      expect(err?.message).toBe(SOCKET_AUTH_ERRORS.TOO_MANY_CONNECTIONS);
    });

    it('should map an infrastructure error to SERVER_ERROR and log it', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      wsAuthService.authenticate.mockRejectedValue(new Error('db down'));

      const err = await runMiddleware(makeSocket());

      expect(err?.message).toBe(SOCKET_AUTH_ERRORS.SERVER_ERROR);
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  describe('handleConnection', () => {
    it('should disconnect a socket without an authenticated user', () => {
      const socket = makeSocket();

      gateway.handleConnection(socket);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(socket.join).not.toHaveBeenCalled();
    });

    it('should join the user room, watch disconnect and schedule the expiry timer', () => {
      const socket = makeSocket({
        data: { user: { userId: 7, email: 'a@b.c', exp: nowSec() + 60 } },
      });

      gateway.handleConnection(socket);

      expect(socket.join).toHaveBeenCalledWith('user:7');
      expect(socket.once).toHaveBeenCalledWith(
        'disconnect',
        expect.any(Function),
      );
      expect(jest.getTimerCount()).toBe(1);
    });

    it('should emit the session event then disconnect when the token expires mid-session', () => {
      const socket = makeSocket({
        data: { user: { userId: 7, email: 'a@b.c', exp: nowSec() + 60 } },
      });
      gateway.handleConnection(socket);

      jest.advanceTimersByTime(60_000);

      expect(socket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.SESSION, {
        reason: 'TOKEN_EXPIRED',
      });
      expect(socket.disconnect).toHaveBeenCalledWith(true);
      const emitMock = socket.emit as unknown as jest.Mock;
      const disconnectMock = socket.disconnect as unknown as jest.Mock;
      expect(emitMock.mock.invocationCallOrder[0]).toBeLessThan(
        disconnectMock.mock.invocationCallOrder[0],
      );
    });

    it('should end the session immediately when exp is already in the past', () => {
      const socket = makeSocket({
        data: { user: { userId: 7, email: 'a@b.c', exp: nowSec() - 5 } },
      });

      gateway.handleConnection(socket);

      expect(socket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.SESSION, {
        reason: 'TOKEN_EXPIRED',
      });
      expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('should clamp and re-arm the timer when exp is further than the setTimeout limit', () => {
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      const socket = makeSocket({
        data: {
          user: {
            userId: 7,
            email: 'a@b.c',
            exp: Math.floor((Date.now() + thirtyDaysMs) / 1000),
          },
        },
      });
      gateway.handleConnection(socket);

      jest.advanceTimersByTime(MAX_TIMER_MS);

      expect(socket.disconnect).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(1);

      jest.advanceTimersByTime(thirtyDaysMs - MAX_TIMER_MS + 1000);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('should clear the timer when the client disconnects early', () => {
      const clearSpy = jest.spyOn(global, 'clearTimeout');
      const socket = makeSocket({
        data: { user: { userId: 7, email: 'a@b.c', exp: nowSec() + 60 } },
      });
      gateway.handleConnection(socket);
      const onDisconnect = (socket.once as unknown as jest.Mock).mock
        .calls[0][1] as (reason: string) => void;

      onDisconnect('client namespace disconnect');

      expect(clearSpy).toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(120_000);
      expect(socket.emit).not.toHaveBeenCalled();
      clearSpy.mockRestore();
    });
  });

  describe('publisher', () => {
    const dto = {
      id: 1,
      type: 'CARD_ASSIGNED' as const,
      actor: null,
      boardId: 1,
      cardId: 1,
      commentId: null,
      invitationId: null,
      payload: {
        boardTitle: 'B',
        boardCode: 'B',
        cardCode: 'B-1',
        cardTitle: 'c',
      },
      readAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    it('should emit notification.new to the user room with the exact dto', async () => {
      await gateway.publishNew(7, dto);

      expect(server.to).toHaveBeenCalledWith('user:7');
      expect(broadcast.emit).toHaveBeenCalledWith(SOCKET_EVENTS.NEW, dto);
    });

    it('should emit notification.unread-count with the count payload', async () => {
      await gateway.publishUnreadCount(7, 3);

      expect(server.to).toHaveBeenCalledWith('user:7');
      expect(broadcast.emit).toHaveBeenCalledWith(SOCKET_EVENTS.UNREAD_COUNT, {
        unreadCount: 3,
      });
    });

    it('should emit the session event before disconnecting the room', async () => {
      await gateway.disconnectUser(7, 'LOGGED_OUT');

      expect(broadcast.emit).toHaveBeenCalledWith(SOCKET_EVENTS.SESSION, {
        reason: 'LOGGED_OUT',
      });
      expect(broadcast.disconnectSockets).toHaveBeenCalledWith(true);
      expect(broadcast.emit.mock.invocationCallOrder[0]).toBeLessThan(
        broadcast.disconnectSockets.mock.invocationCallOrder[0],
      );
    });

    it('should delegate user.session-ended events to disconnectUser', async () => {
      await gateway.handleSessionEnded({
        userId: 7,
        reason: 'PASSWORD_CHANGED',
      });

      expect(server.to).toHaveBeenCalledWith('user:7');
      expect(broadcast.emit).toHaveBeenCalledWith(SOCKET_EVENTS.SESSION, {
        reason: 'PASSWORD_CHANGED',
      });
    });

    it('should emit board.member-removed to the removed user without disconnecting', async () => {
      await gateway.publishBoardMemberRemoved(7, {
        boardId: 5,
        boardTitle: 'Sprint board',
      });

      expect(server.to).toHaveBeenCalledWith('user:7');
      expect(broadcast.emit).toHaveBeenCalledWith(
        SOCKET_EVENTS.BOARD_MEMBER_REMOVED,
        { boardId: 5, boardTitle: 'Sprint board' },
      );
      expect(broadcast.disconnectSockets).not.toHaveBeenCalled();
    });

    it('should map board.member-removed events to the target user only', async () => {
      await gateway.handleBoardMemberRemoved({
        boardId: 5,
        boardTitle: 'Sprint board',
        targetUserId: 7,
        actorUserId: 1,
      });

      expect(server.to).toHaveBeenCalledTimes(1);
      expect(server.to).toHaveBeenCalledWith('user:7');
      expect(broadcast.emit).toHaveBeenCalledWith(
        SOCKET_EVENTS.BOARD_MEMBER_REMOVED,
        { boardId: 5, boardTitle: 'Sprint board' },
      );
    });

    it('should warn and not throw when the server is not initialized', async () => {
      gateway.server = undefined;

      await expect(gateway.publishNew(7, dto)).resolves.toBeUndefined();
      await expect(gateway.publishUnreadCount(7, 1)).resolves.toBeUndefined();
      await expect(
        gateway.disconnectUser(7, 'LOGGED_OUT'),
      ).resolves.toBeUndefined();
      await expect(
        gateway.publishBoardMemberRemoved(7, { boardId: 5, boardTitle: 'B' }),
      ).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(4);
    });
  });

  describe('onModuleDestroy', () => {
    it('should clear the expiry timer of every connected socket', () => {
      const timers = [
        setTimeout(() => undefined, 1000),
        setTimeout(() => undefined, 1000),
      ];
      const sockets = new Map(
        timers.map((timer, index) => [
          `s${index}`,
          { data: { expiryTimer: timer } } as unknown as NotificationSocket,
        ]),
      );
      Object.defineProperty(server, 'sockets', { value: sockets });

      gateway.onModuleDestroy();

      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
