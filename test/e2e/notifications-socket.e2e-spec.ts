import { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { io, Socket } from 'socket.io-client';
import { PrismaService } from '@database/prisma/prisma.service';
import { hashPassword } from '@common/utils/crypto.util';
import {
  SOCKET_AUTH_ERRORS,
  SOCKET_EVENTS,
  SOCKET_NAMESPACE,
} from '@modules/notifications/notification.constants';
import {
  NOTIFICATION_PUBLISHER,
  NotificationPublisher,
} from '@modules/notifications/ports/notification-publisher.port';
import { createE2EApp } from './create-app';
import { resetDatabase } from './db-reset.helper';

const connect = (url: string, opts: Parameters<typeof io>[1] = {}) =>
  new Promise<{ socket: Socket; error?: Error }>((resolve) => {
    const socket = io(url, {
      transports: ['websocket'],
      reconnection: false,
      ...opts,
    });
    socket.once('connect', () => resolve({ socket }));
    socket.once('connect_error', (error) => resolve({ socket, error }));
  });

const waitFor = <T>(socket: Socket, event: string) =>
  new Promise<T>((resolve) =>
    socket.once(event, (payload: T) => resolve(payload)),
  );

describe('Notifications Socket.IO (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let secret: string;
  let baseUrl: string;
  let userId: number;
  let otherUserId: number;
  let inactiveUserId: number;
  const openSockets: Socket[] = [];

  const sign = (id: number, expiresIn: string) =>
    jwtService.signAsync(
      { userId: id, email: `u${id}@example.com` },
      { secret, expiresIn: expiresIn as JwtSignOptions['expiresIn'] },
    );

  const track = (result: { socket: Socket; error?: Error }) => {
    openSockets.push(result.socket);
    return result;
  };

  beforeAll(async () => {
    app = await createE2EApp();
    await app.listen(0);
    const port = (app.getHttpServer().address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService, { strict: false });
    secret = app.get(ConfigService).getOrThrow<string>('jwt.accessSecret');
    await resetDatabase(app);

    const password = await hashPassword('Password@123');
    const [user, other, inactive] = await Promise.all([
      prisma.user.create({
        data: {
          email: 'sock-user@example.com',
          displayName: 'Sock',
          password,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: 'sock-other@example.com',
          displayName: 'Other',
          password,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: 'sock-inactive@example.com',
          displayName: 'Inactive',
          password,
          isActive: false,
        },
      }),
    ]);
    userId = user.id;
    otherUserId = other.id;
    inactiveUserId = inactive.id;
  });

  afterEach(() => {
    openSockets.splice(0).forEach((socket) => socket.close());
  });

  afterAll(async () => {
    await app.close();
  });

  it('should connect with auth.token in the handshake', async () => {
    const token = await sign(userId, '10m');

    const { error } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, {
        auth: { token },
      }),
    );

    expect(error).toBeUndefined();
  });

  it('should reject a handshake that only carries the accessToken cookie (CSWSH)', async () => {
    const token = await sign(userId, '10m');

    const { socket, error } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, {
        extraHeaders: { cookie: `accessToken=${token}` },
      }),
    );

    expect(error?.message).toBe(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    expect(socket.active).toBe(false);
  });

  it('should reject a handshake without any token with UNAUTHORIZED', async () => {
    const { socket, error } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`),
    );

    expect(error?.message).toBe(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    expect(socket.active).toBe(false);
  });

  it('should reject an expired token with TOKEN_EXPIRED', async () => {
    const token = await sign(userId, '1ms');
    await new Promise((resolve) => setTimeout(resolve, 20));

    const { error } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, {
        auth: { token },
      }),
    );

    expect(error?.message).toBe(SOCKET_AUTH_ERRORS.TOKEN_EXPIRED);
  });

  it('should fall back to auth.token when there is no cookie', async () => {
    const token = await sign(userId, '10m');

    const { error } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, { auth: { token } }),
    );

    expect(error).toBeUndefined();
  });

  it('should reject an inactive user with USER_INACTIVE', async () => {
    const token = await sign(inactiveUserId, '10m');

    const { error } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, { auth: { token } }),
    );

    expect(error?.message).toBe(SOCKET_AUTH_ERRORS.USER_INACTIVE);
  });

  it('should deliver notification.new to the user room with the exact dto', async () => {
    const token = await sign(userId, '10m');
    const { socket } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, { auth: { token } }),
    );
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
    const received = waitFor<unknown>(socket, SOCKET_EVENTS.NEW);

    await app
      .get<NotificationPublisher>(NOTIFICATION_PUBLISHER)
      .publishNew(userId, dto);

    expect(await received).toEqual(dto);
  });

  it('should deliver the unread count to every socket of the user and to nobody else', async () => {
    const token = await sign(userId, '10m');
    const otherToken = await sign(otherUserId, '10m');
    const a = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, { auth: { token } }),
    );
    const b = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, { auth: { token } }),
    );
    const c = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, {
        auth: { token: otherToken },
      }),
    );
    const otherReceived = jest.fn();
    c.socket.on(SOCKET_EVENTS.UNREAD_COUNT, otherReceived);
    const received = Promise.all([
      waitFor<{ unreadCount: number }>(a.socket, SOCKET_EVENTS.UNREAD_COUNT),
      waitFor<{ unreadCount: number }>(b.socket, SOCKET_EVENTS.UNREAD_COUNT),
    ]);

    await app
      .get<NotificationPublisher>(NOTIFICATION_PUBLISHER)
      .publishUnreadCount(userId, 5);

    expect(await received).toEqual([{ unreadCount: 5 }, { unreadCount: 5 }]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(otherReceived).not.toHaveBeenCalled();
  });

  it('should send notification.session then disconnect the user on disconnectUser', async () => {
    const token = await sign(userId, '10m');
    const { socket } = track(
      await connect(`${baseUrl}${SOCKET_NAMESPACE}`, { auth: { token } }),
    );
    const session = waitFor<{ reason: string }>(socket, SOCKET_EVENTS.SESSION);
    const disconnected = waitFor<string>(socket, 'disconnect');

    await app
      .get<NotificationPublisher>(NOTIFICATION_PUBLISHER)
      .disconnectUser(userId, 'LOGGED_OUT');

    expect(await session).toEqual({ reason: 'LOGGED_OUT' });
    expect(await disconnected).toBe('io server disconnect');
  });

  it('should reject the root namespace and an unknown namespace', async () => {
    const token = await sign(userId, '10m');

    const root = track(await connect(`${baseUrl}/`, { auth: { token } }));
    const unknown = track(await connect(`${baseUrl}/foo`, { auth: { token } }));

    expect(root.error?.message).toBe(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    expect(unknown.error?.message).toBe('Invalid namespace');
  });
});
