import { INestApplication } from '@nestjs/common';
import { NotificationChannel, NotificationType } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '@database/prisma/prisma.service';
import { hashPassword } from '@common/utils/crypto.util';
import { ErrorCode } from '@common/exceptions/error-code';
import { createE2EApp, mockEmailProvider } from './create-app';
import { resetDatabase } from './db-reset.helper';

type Agent = ReturnType<typeof request.agent>;
type Item = { type: string; channel: string; enabled: boolean };
type Body = { items: Item[]; total: number };

const API = '/api/v1';
const URL = `${API}/me/notification-preferences`;
const PASSWORD = 'Password@123';

const allPairs = () =>
  Object.values(NotificationType).flatMap((type) =>
    Object.values(NotificationChannel)
      .filter(
        (channel) =>
          !(
            type === NotificationType.BOARD_INVITED &&
            channel === NotificationChannel.EMAIL
          ),
      )
      .map((channel) => ({ type, channel, enabled: true })),
  );

describe('Notification preferences (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Agent;
  let other: Agent;
  let ownerId: number;

  const loginAgent = async (email: string): Promise<Agent> => {
    const agent = request.agent(app.getHttpServer());
    const res = await agent
      .post(`${API}/auth/login`)
      .send({ email, password: PASSWORD })
      .expect(200);
    // BE chỉ nhận Bearer (không còn cookie accessToken): gắn mặc định cho agent.
    const accessToken = (res.body as { item: { accessToken: string } }).item
      .accessToken;
    agent.set('Authorization', `Bearer ${accessToken}`);
    return agent;
  };

  beforeAll(async () => {
    app = await createE2EApp();
    prisma = app.get(PrismaService);
    await resetDatabase(app);
    const password = await hashPassword(PASSWORD);
    const [ownerUser] = await Promise.all([
      prisma.user.create({
        data: {
          email: 'pref-owner@example.com',
          displayName: 'Owner',
          password,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: 'pref-other@example.com',
          displayName: 'Other',
          password,
          isActive: true,
        },
      }),
    ]);
    ownerId = ownerUser.id;
    owner = await loginAgent('pref-owner@example.com');
    other = await loginAgent('pref-other@example.com');
  });

  beforeEach(async () => {
    await prisma.notificationPreference.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  it('should reject unauthenticated calls with 401', async () => {
    const res = await request(app.getHttpServer()).get(URL).expect(401);

    expect(res.body).toEqual(
      expect.objectContaining({ errorCode: ErrorCode.INVALID_TOKEN }),
    );
    await request(app.getHttpServer()).put(URL).send({ items: [] }).expect(401);
  });

  it('should return the 19 defaults unwrapped', async () => {
    const res = await owner.get(URL).expect(200);
    const body = res.body as Body;

    expect(res.body).not.toHaveProperty('item');
    expect(body.total).toBe(17);
    expect(body.items).toHaveLength(17);
    expect(
      body.items.filter((i) => i.channel === 'IN_APP').every((i) => i.enabled),
    ).toBe(true);
    expect(
      body.items
        .filter((i) => i.channel === 'EMAIL' && i.enabled)
        .map((i) => i.type),
    ).toEqual(['COMMENT_MENTIONED']);
    expect(
      body.items.some(
        (i) => i.type === 'BOARD_INVITED' && i.channel === 'EMAIL',
      ),
    ).toBe(false);
  });

  it('should upsert one pair without creating duplicate rows', async () => {
    const first = await owner
      .put(URL)
      .send({
        items: [{ type: 'CARD_UPDATED', channel: 'EMAIL', enabled: true }],
      })
      .expect(200);
    expect(
      (first.body as Body).items.find(
        (i) => i.type === 'CARD_UPDATED' && i.channel === 'EMAIL',
      )?.enabled,
    ).toBe(true);
    expect(await prisma.notificationPreference.count()).toBe(1);

    const again = await owner.get(URL).expect(200);
    expect(
      (again.body as Body).items.find(
        (i) => i.type === 'CARD_UPDATED' && i.channel === 'EMAIL',
      )?.enabled,
    ).toBe(true);

    const second = await owner
      .put(URL)
      .send({
        items: [{ type: 'CARD_UPDATED', channel: 'EMAIL', enabled: false }],
      })
      .expect(200);
    expect(
      (second.body as Body).items.find(
        (i) => i.type === 'CARD_UPDATED' && i.channel === 'EMAIL',
      )?.enabled,
    ).toBe(false);
    expect(await prisma.notificationPreference.count()).toBe(1);
  });

  it('should accept all 19 pairs and reject 20 or 0', async () => {
    await owner.put(URL).send({ items: allPairs() }).expect(200);
    expect(
      await prisma.notificationPreference.count({ where: { userId: ownerId } }),
    ).toBe(17);

    const tooMany = await owner
      .put(URL)
      .send({
        items: [
          ...allPairs(),
          { type: 'CARD_UPDATED', channel: 'EMAIL', enabled: true },
        ],
      })
      .expect(400);
    expect(
      JSON.stringify((tooMany.body as { message: unknown }).message),
    ).toContain('items');
    await owner.put(URL).send({ items: [] }).expect(400);
  });

  it.each([
    ['empty body', {}],
    [
      'unknown type',
      { items: [{ type: 'FOO', channel: 'EMAIL', enabled: true }] },
    ],
    [
      'string enabled',
      { items: [{ type: 'CARD_UPDATED', channel: 'EMAIL', enabled: 'true' }] },
    ],
    [
      'extra item field',
      {
        items: [
          { type: 'CARD_UPDATED', channel: 'EMAIL', enabled: true, foo: 1 },
        ],
      },
    ],
    [
      'extra body field',
      {
        items: [{ type: 'CARD_UPDATED', channel: 'EMAIL', enabled: true }],
        extra: 1,
      },
    ],
    ['items not an array', { items: 'x' }],
  ])('should reject %s with 400', async (_label, body) => {
    await owner.put(URL).send(body).expect(400);
  });

  it('should reject duplicated and unsupported pairs with NOTIFICATION_PREFERENCE_INVALID', async () => {
    const dup = await owner
      .put(URL)
      .send({
        items: [
          { type: 'CARD_UPDATED', channel: 'EMAIL', enabled: true },
          { type: 'CARD_UPDATED', channel: 'EMAIL', enabled: false },
        ],
      })
      .expect(400);
    expect(dup.body).toEqual(
      expect.objectContaining({
        errorCode: ErrorCode.NOTIFICATION_PREFERENCE_INVALID,
      }),
    );
    expect(await prisma.notificationPreference.count()).toBe(0);

    await owner
      .put(URL)
      .send({
        items: [{ type: 'BOARD_INVITED', channel: 'EMAIL', enabled: true }],
      })
      .expect(400);
    await owner
      .put(URL)
      .send({
        items: [{ type: 'BOARD_INVITED', channel: 'IN_APP', enabled: false }],
      })
      .expect(200);
  });

  it('should keep users isolated and never send email in e2e', async () => {
    await other
      .put(URL)
      .send({
        items: [{ type: 'CARD_ASSIGNED', channel: 'EMAIL', enabled: true }],
      })
      .expect(200);

    const res = await owner.get(URL).expect(200);

    expect(
      (res.body as Body).items.find(
        (i) => i.type === 'CARD_ASSIGNED' && i.channel === 'EMAIL',
      )?.enabled,
    ).toBe(false);
    expect(mockEmailProvider.sendEmail).not.toHaveBeenCalled();
  });
});
