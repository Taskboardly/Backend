import { INestApplication } from '@nestjs/common';
import {
  BoardMemberRole,
  BoardType,
  NotificationType,
  Prisma,
  StatusColor,
} from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '@database/prisma/prisma.service';
import { hashPassword } from '@common/utils/crypto.util';
import { ErrorCode } from '@common/exceptions/error-code';
import { encodeCursor } from '@modules/notifications/cursor.codec';
import { createE2EApp } from './create-app';
import { resetDatabase } from './db-reset.helper';

type Agent = ReturnType<typeof request.agent>;

const API = '/api/v1';
const PASSWORD = 'Password@123';

describe('Notifications REST (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Agent; // người nhận thông báo
  let other: Agent; // user khác, dùng test IDOR
  let ownerAccessToken: string;
  let ownerId: number;
  let otherId: number;
  let boardId: number;
  let otherBoardId: number;
  let cardId: number;

  /**
   * Login đúng 1 lần/user cho cả suite: POST /auth/login có @RateLimit(5) và
   * hai lần login cùng giây sinh refresh token trùng (cùng payload + iat) → P2002.
   */
  const loginAgent = async (
    email: string,
  ): Promise<{ agent: Agent; accessToken: string }> => {
    const agent = request.agent(app.getHttpServer());
    const res = await agent
      .post(`${API}/auth/login`)
      .send({ email, password: PASSWORD })
      .expect(200)
      .expect('set-cookie', /refreshToken=/);
    const accessToken = (res.body as { item: { accessToken: string } }).item
      .accessToken;
    // BE chỉ nhận Bearer (không còn cookie accessToken): gắn mặc định cho agent.
    agent.set('Authorization', `Bearer ${accessToken}`);
    return { agent, accessToken };
  };

  const createNotification = (
    over: Partial<Prisma.NotificationUncheckedCreateInput> = {},
  ) =>
    prisma.notification.create({
      data: {
        recipientUserId: ownerId,
        actorUserId: otherId,
        type: NotificationType.CARD_ASSIGNED,
        boardId,
        cardId,
        payload: {
          boardTitle: 'PIPC Board',
          boardCode: 'PIPC',
          cardCode: 'PIPC-1',
          cardTitle: 'Card 1',
          actorDisplayName: 'Member',
        },
        ...over,
      },
    });

  beforeAll(async () => {
    app = await createE2EApp();
    prisma = app.get(PrismaService);
    await resetDatabase(app);

    const password = await hashPassword(PASSWORD);
    const [ownerUser, otherUser] = await Promise.all([
      prisma.user.create({
        data: {
          email: 'owner@example.com',
          displayName: 'Owner',
          password,
          isActive: true,
          userCode: 'U-000001',
        },
      }),
      prisma.user.create({
        data: {
          email: 'other@example.com',
          displayName: 'Member',
          password,
          isActive: true,
          userCode: 'U-000002',
        },
      }),
    ]);
    ownerId = ownerUser.id;
    otherId = otherUser.id;

    const board = await prisma.board.create({
      data: {
        title: 'PIPC Board',
        boardCode: 'PIPC',
        type: BoardType.PRIVATE,
        members: {
          create: [
            { userId: ownerId, role: BoardMemberRole.ADMIN },
            { userId: otherId, role: BoardMemberRole.MEMBER },
          ],
        },
        columns: {
          create: [
            { title: 'To Do', statusColor: StatusColor.BLUE, position: 0 },
          ],
        },
      },
      include: { columns: true },
    });
    boardId = board.id;
    const otherBoard = await prisma.board.create({
      data: {
        title: 'Other Board',
        boardCode: 'OTHR',
        type: BoardType.PRIVATE,
        members: { create: [{ userId: ownerId, role: BoardMemberRole.ADMIN }] },
      },
    });
    otherBoardId = otherBoard.id;
    const card = await prisma.card.create({
      data: {
        boardId,
        columnId: board.columns[0].id,
        cardNumber: 1,
        cardCode: 'PIPC-1',
        title: 'Card 1',
        createdByUserId: ownerId,
        registeredByUserId: ownerId,
      },
    });
    cardId = card.id;

    // Login đúng 2 lần cho cả suite (POST /auth/login có @RateLimit(5)).
    const ownerLogin = await loginAgent('owner@example.com');
    owner = ownerLogin.agent;
    ownerAccessToken = ownerLogin.accessToken;
    other = (await loginAgent('other@example.com')).agent;
  });

  beforeEach(async () => {
    await prisma.notification.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('auth', () => {
    it('should reject every route without a cookie with 401 INVALID_TOKEN', async () => {
      const anonymous = request(app.getHttpServer());
      const expectUnauthorized = (res: request.Response) => {
        expect(res.body).toEqual(
          expect.objectContaining({
            statusCode: 401,
            errorCode: ErrorCode.INVALID_TOKEN,
          }),
        );
      };

      await anonymous
        .get(`${API}/me/notifications`)
        .expect(401)
        .expect(expectUnauthorized);
      await anonymous
        .get(`${API}/me/notifications/unread-count`)
        .expect(401)
        .expect(expectUnauthorized);
      await anonymous.patch(`${API}/me/notifications/1/read`).expect(401);
      await anonymous.post(`${API}/me/notifications/read-all`).expect(401);
      await anonymous.delete(`${API}/me/notifications/1`).expect(401);
    });

    it('should accept a Bearer token instead of the cookie', async () => {
      await request(app.getHttpServer())
        .get(`${API}/me/notifications/unread-count`)
        .set('Authorization', `Bearer ${ownerAccessToken}`)
        .expect(200);
    });
  });

  describe('GET /me/notifications', () => {
    it('should return the paginated envelope unchanged with defaults', async () => {
      await createNotification();
      await createNotification({ readAt: new Date() });

      const res = await owner.get(`${API}/me/notifications`).expect(200);

      expect(res.body).not.toHaveProperty('item');
      expect(res.body).toEqual({
        items: expect.any(Array),
        total: 2,
        nextCursor: null,
        unreadCount: 1,
      });
      const item = (res.body as { items: Record<string, unknown>[] }).items[0];
      expect(item).toEqual(
        expect.objectContaining({
          type: 'CARD_ASSIGNED',
          actor: { id: otherId, displayName: 'Member', avatar: null },
          boardId,
          cardId,
          commentId: null,
          invitationId: null,
          payload: expect.objectContaining({ cardCode: 'PIPC-1' }),
        }),
      );
      expect(typeof item.createdAt).toBe('string');
      expect(item).not.toHaveProperty('recipientUserId');
      expect(item).not.toHaveProperty('emailSentAt');
    });

    it('should paginate stably with id as tie-breaker when createdAt is equal', async () => {
      const createdAt = new Date('2026-01-01T00:00:00.000Z');
      await prisma.notification.createMany({
        data: [1, 2, 3].map(() => ({
          recipientUserId: ownerId,
          actorUserId: otherId,
          type: NotificationType.CARD_UPDATED,
          boardId,
          cardId,
          payload: {},
          createdAt,
        })),
      });
      const ids = (
        await prisma.notification.findMany({
          select: { id: true },
          orderBy: { id: 'desc' },
        })
      ).map((row) => row.id);

      const page1 = await owner
        .get(`${API}/me/notifications`)
        .query({ limit: 2 })
        .expect(200);
      const body1 = page1.body as {
        items: { id: number }[];
        nextCursor: string;
        total: number;
      };
      expect(body1.items.map((i) => i.id)).toEqual([ids[0], ids[1]]);
      expect(body1.total).toBe(3);
      expect(body1.nextCursor).toBe(encodeCursor({ createdAt, id: ids[1] }));

      const page2 = await owner
        .get(`${API}/me/notifications`)
        .query({ limit: 2, cursor: body1.nextCursor })
        .expect(200);
      const body2 = page2.body as {
        items: { id: number }[];
        nextCursor: string | null;
        total: number;
      };
      expect(body2.items.map((i) => i.id)).toEqual([ids[2]]);
      expect(body2.nextCursor).toBeNull();
      expect(body2.total).toBe(3);
    });

    it.each(['@@@', Buffer.from('x|1').toString('base64url')])(
      'should reject the malformed cursor %s with 400 NOTIFICATION_INVALID_CURSOR',
      async (cursor) => {
        const res = await owner
          .get(`${API}/me/notifications`)
          .query({ cursor })
          .expect(400);

        expect(res.body).toEqual(
          expect.objectContaining({
            statusCode: 400,
            errorCode: ErrorCode.NOTIFICATION_INVALID_CURSOR,
            requestId: expect.any(String),
            path: expect.stringContaining('/me/notifications'),
          }),
        );
      },
    );

    it('should treat an empty cursor as the first page', async () => {
      await createNotification();

      const res = await owner
        .get(`${API}/me/notifications?cursor=`)
        .expect(200);

      expect((res.body as { items: unknown[] }).items).toHaveLength(1);
    });

    it('should validate limit', async () => {
      await owner
        .get(`${API}/me/notifications`)
        .query({ limit: 50 })
        .expect(200);
      const tooBig = await owner
        .get(`${API}/me/notifications`)
        .query({ limit: 51 })
        .expect(400);
      expect(tooBig.body).not.toHaveProperty('errorCode');
      expect(
        JSON.stringify((tooBig.body as { message: unknown }).message),
      ).toContain('limit');
      await owner
        .get(`${API}/me/notifications`)
        .query({ limit: 'abc' })
        .expect(400);
    });

    it('should filter by unreadOnly while keeping the global unreadCount', async () => {
      await createNotification();
      await createNotification();
      await createNotification({ readAt: new Date() });

      const unread = await owner
        .get(`${API}/me/notifications`)
        .query({ unreadOnly: 'true' })
        .expect(200);
      const unreadBody = unread.body as {
        items: { readAt: string | null }[];
        total: number;
        unreadCount: number;
      };
      expect(unreadBody.items).toHaveLength(2);
      expect(unreadBody.items.every((i) => i.readAt === null)).toBe(true);
      expect(unreadBody.total).toBe(2);
      expect(unreadBody.unreadCount).toBe(2);

      const asOne = await owner
        .get(`${API}/me/notifications`)
        .query({ unreadOnly: '1' })
        .expect(200);
      expect((asOne.body as { total: number }).total).toBe(2);

      const all = await owner
        .get(`${API}/me/notifications`)
        .query({ unreadOnly: 'false' })
        .expect(200);
      expect((all.body as { total: number }).total).toBe(3);
      expect((all.body as { unreadCount: number }).unreadCount).toBe(2);
    });

    it('should filter by boardId and reject invalid or unknown query fields', async () => {
      await createNotification();

      const res = await owner
        .get(`${API}/me/notifications`)
        .query({ boardId: otherBoardId })
        .expect(200);
      expect(res.body).toEqual({
        items: [],
        total: 0,
        nextCursor: null,
        unreadCount: 1,
      });

      await owner
        .get(`${API}/me/notifications`)
        .query({ boardId: 'abc' })
        .expect(400);
      await owner.get(`${API}/me/notifications`).query({ foo: 1 }).expect(400);
    });

    it('should never return rows of another user and should hide soft-deleted rows', async () => {
      await createNotification({
        recipientUserId: otherId,
        actorUserId: ownerId,
      });
      await createNotification({ deletedAt: new Date() });
      await createNotification();

      const res = await owner.get(`${API}/me/notifications`).expect(200);

      expect(res.body).toEqual(
        expect.objectContaining({ total: 1, unreadCount: 1 }),
      );
      expect((res.body as { items: unknown[] }).items).toHaveLength(1);
    });

    it('should keep rows whose card was soft deleted and return actor null for system rows', async () => {
      await createNotification({ actorUserId: null });
      await prisma.card.update({
        where: { id: cardId },
        data: { deletedAt: new Date() },
      });

      const res = await owner.get(`${API}/me/notifications`).expect(200);
      const items = (res.body as { items: { actor: unknown }[] }).items;

      expect(items).toHaveLength(1);
      expect(items[0].actor).toBeNull();

      await prisma.card.update({
        where: { id: cardId },
        data: { deletedAt: null },
      });
    });
  });

  describe('GET /me/notifications/unread-count', () => {
    it('should return the global unread total wrapped in item', async () => {
      await createNotification();
      await createNotification({ readAt: new Date() });
      await createNotification({ deletedAt: new Date() });

      const res = await owner
        .get(`${API}/me/notifications/unread-count`)
        .expect(200);

      expect(res.body).toEqual({ item: { unreadCount: 1 } });
    });
  });

  describe('PATCH /me/notifications/:id/read', () => {
    it('should mark the row read once and stay idempotent afterwards', async () => {
      const row = await createNotification();

      const first = await owner
        .patch(`${API}/me/notifications/${row.id}/read`)
        .expect(200);
      const firstBody = first.body as { item: { id: number; readAt: string } };
      expect(firstBody.item.id).toBe(row.id);
      expect(typeof firstBody.item.readAt).toBe('string');

      const count1 = await owner
        .get(`${API}/me/notifications/unread-count`)
        .expect(200);
      expect(count1.body).toEqual({ item: { unreadCount: 0 } });

      const second = await owner
        .patch(`${API}/me/notifications/${row.id}/read`)
        .expect(200);
      expect((second.body as { item: { readAt: string } }).item.readAt).toBe(
        firstBody.item.readAt,
      );
    });

    it('should return 404 for rows of another user and leave them untouched', async () => {
      const row = await createNotification();

      const res = await other
        .patch(`${API}/me/notifications/${row.id}/read`)
        .expect(404);

      expect(res.body).toEqual(
        expect.objectContaining({
          errorCode: ErrorCode.NOTIFICATION_NOT_FOUND,
        }),
      );
      const stored = await prisma.notification.findUnique({
        where: { id: row.id },
      });
      expect(stored?.readAt).toBeNull();
    });

    it('should return 404 for a missing or soft-deleted row and 400 for a non-numeric id', async () => {
      const deleted = await createNotification({ deletedAt: new Date() });

      await owner
        .patch(`${API}/me/notifications/${deleted.id}/read`)
        .expect(404);
      await owner.patch(`${API}/me/notifications/0/read`).expect(404);
      await owner.patch(`${API}/me/notifications/99999999999/read`).expect(404);
      const bad = await owner
        .patch(`${API}/me/notifications/abc/read`)
        .expect(400);
      expect(bad.body).not.toHaveProperty('errorCode');
      await owner.patch(`${API}/me/notifications/1.5/read`).expect(400);
    });
  });

  describe('POST /me/notifications/read-all', () => {
    it('should mark everything read without a body and return 200', async () => {
      await createNotification();
      await createNotification({ boardId: otherBoardId, cardId: null });
      await createNotification({ readAt: new Date() });

      const res = await owner
        .post(`${API}/me/notifications/read-all`)
        .expect(200);

      expect(res.body).toEqual({ item: { updated: 2, unreadCount: 0 } });

      const again = await owner
        .post(`${API}/me/notifications/read-all`)
        .expect(200);
      expect(again.body).toEqual({ item: { updated: 0, unreadCount: 0 } });

      const unreadOnly = await owner
        .get(`${API}/me/notifications`)
        .query({ unreadOnly: 'true' })
        .expect(200);
      expect((unreadOnly.body as { total: number }).total).toBe(0);
      const all = await owner.get(`${API}/me/notifications`).expect(200);
      expect((all.body as { total: number }).total).toBe(3);
    });

    it('should restrict to one board when boardId is given', async () => {
      await createNotification();
      await createNotification({ boardId: otherBoardId, cardId: null });

      const res = await owner
        .post(`${API}/me/notifications/read-all`)
        .send({ boardId })
        .expect(200);

      expect(res.body).toEqual({ item: { updated: 1, unreadCount: 1 } });
    });

    it('should reject an invalid body', async () => {
      await owner
        .post(`${API}/me/notifications/read-all`)
        .send({ boardId: 'x' })
        .expect(400);
      await owner
        .post(`${API}/me/notifications/read-all`)
        .send({ extra: 1 })
        .expect(400);
    });
  });

  describe('DELETE /me/notifications/:id', () => {
    it('should soft delete an unread row and lower the unread count', async () => {
      const row = await createNotification();
      await createNotification();

      const res = await owner
        .delete(`${API}/me/notifications/${row.id}`)
        .expect(200);

      expect(res.body).toEqual({ item: { deleted: true, unreadCount: 1 } });
      const stored = await prisma.notification.findUnique({
        where: { id: row.id },
      });
      expect(stored?.deletedAt).not.toBeNull();

      const list = await owner.get(`${API}/me/notifications`).expect(200);
      expect((list.body as { total: number }).total).toBe(1);

      await owner.delete(`${API}/me/notifications/${row.id}`).expect(404);
      await owner.patch(`${API}/me/notifications/${row.id}/read`).expect(404);
    });

    it('should not change the unread count when deleting a read row', async () => {
      const row = await createNotification({ readAt: new Date() });
      await createNotification();

      const res = await owner
        .delete(`${API}/me/notifications/${row.id}`)
        .expect(200);

      expect(res.body).toEqual({ item: { deleted: true, unreadCount: 1 } });
    });

    it('should return 404 for rows of another user and leave them untouched', async () => {
      const row = await createNotification();

      await other.delete(`${API}/me/notifications/${row.id}`).expect(404);

      const stored = await prisma.notification.findUnique({
        where: { id: row.id },
      });
      expect(stored?.deletedAt).toBeNull();
    });

    it('should return 400 for a non-numeric id', async () => {
      await owner.delete(`${API}/me/notifications/abc`).expect(400);
    });
  });
});
