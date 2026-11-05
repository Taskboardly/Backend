import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { BoardMemberRole, BoardType, StatusColor } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '@database/prisma/prisma.service';
import { hashPassword } from '@common/utils/crypto.util';
import { createE2EApp } from './create-app';
import { resetDatabase } from './db-reset.helper';

type Agent = ReturnType<typeof request.agent>;

const API = '/api/v1';
const PASSWORD = 'Password@123';
const BOARD_CODE = 'E2EF';
const UPLOAD_DIR = join(process.cwd(), 'uploads');
const UUID = '[0-9a-f-]{36}';
// PNG 1x1 thật: pipe upload có thể kiểm chữ ký file.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Attachment folders (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agent: Agent;
  let userId: number;
  let boardId: number;
  let columnId: number;

  const createCard = (title: string) =>
    agent
      .post(`${API}/cards`)
      .field('boardId', boardId)
      .field('columnId', columnId)
      .field('title', title);

  beforeAll(async () => {
    app = await createE2EApp();
    prisma = app.get(PrismaService);
    await resetDatabase(app);

    const user = await prisma.user.create({
      data: {
        email: 'folders@example.com',
        displayName: 'Folders',
        password: await hashPassword(PASSWORD),
        isActive: true,
        userCode: 'U-000001',
      },
    });
    userId = user.id;

    const board = await prisma.board.create({
      data: {
        title: 'Folders',
        boardCode: BOARD_CODE,
        type: BoardType.PRIVATE,
        members: { create: [{ userId, role: BoardMemberRole.ADMIN }] },
        columns: {
          create: [
            { title: 'To Do', statusColor: StatusColor.BLUE, position: 0 },
          ],
        },
      },
      include: { columns: true },
    });
    boardId = board.id;
    columnId = board.columns[0].id;

    agent = request.agent(app.getHttpServer());
    const res = await agent
      .post(`${API}/auth/login`)
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    agent.set(
      'Authorization',
      `Bearer ${(res.body as { item: { accessToken: string } }).item.accessToken}`,
    );
  });

  afterAll(async () => {
    const attachmentsDir = join(UPLOAD_DIR, 'attachments');
    if (existsSync(attachmentsDir)) {
      const folders = await readdir(attachmentsDir);
      await Promise.all(
        folders
          .filter((name) => name.startsWith(`${BOARD_CODE}-`))
          .map((name) =>
            rm(join(attachmentsDir, name), { recursive: true, force: true }),
          ),
      );
    }
    await rm(join(UPLOAD_DIR, 'avatars', String(userId)), {
      recursive: true,
      force: true,
    });
    await app.close();
  });

  const onlyAttachmentKey = async (where: {
    cardId?: number;
    commentId?: number;
  }): Promise<string> => {
    const rows = await prisma.attachment.findMany({ where });
    expect(rows).toHaveLength(1);
    return rows[0].fileKey;
  };

  it('stores files of a new card in the folder of its code and serves them', async () => {
    const res = await createCard('With file')
      .attach('attachments', PNG, 'a.png')
      .expect(201);
    const card = (
      res.body as {
        item: {
          id: number;
          cardCode: string;
          cardNumber: number;
          attachments: { fileUrl: string }[];
        };
      }
    ).item;

    expect(card.cardCode).toBe(`${BOARD_CODE}-${card.cardNumber}`);
    const key = await onlyAttachmentKey({ cardId: card.id });
    expect(key).toMatch(
      new RegExp(`^attachments/${card.cardCode}/${UUID}\\.png$`),
    );
    expect(existsSync(join(UPLOAD_DIR, key))).toBe(true);

    // Chỉ lấy query: base + prefix của fileUrl theo env, còn app e2e cố định API.
    const { search } = new URL(card.attachments[0].fileUrl);
    const [attachment] = await prisma.attachment.findMany({
      where: { cardId: card.id },
    });
    await request(app.getHttpServer())
      .get(`${API}/attachments/${attachment.id}/download${search}`)
      .expect(200)
      .expect('content-type', /image\/png/);
  });

  it('keeps comment files and files added later in the same card folder', async () => {
    const created = await createCard('Shared folder').expect(201);
    const { id: cardId, cardCode } = (
      created.body as { item: { id: number; cardCode: string } }
    ).item;

    const comment = await agent
      .post(`${API}/cards/${cardId}/comments`)
      .field('content', 'See file')
      .attach('attachments', PNG, 'b.png')
      .expect(201);
    const commentKey = await onlyAttachmentKey({
      commentId: (comment.body as { item: { id: number } }).item.id,
    });
    expect(commentKey).toMatch(
      new RegExp(`^attachments/${cardCode}/${UUID}\\.png$`),
    );

    await agent
      .put(`${API}/cards/${cardId}`)
      .attach('attachments', PNG, 'c.png')
      .expect(200);
    const cardKey = await onlyAttachmentKey({ cardId });
    expect(cardKey).toMatch(
      new RegExp(`^attachments/${cardCode}/${UUID}\\.png$`),
    );
  });

  it('never hands out the same code or column position to cards created concurrently', async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        createCard(`Parallel ${i}`).attach('attachments', PNG, 'p.png'),
      ),
    );

    const codes = responses.map((res) => {
      expect(res.status).toBe(201);
      return (res.body as { item: { cardCode: string } }).item.cardCode;
    });
    expect(new Set(codes).size).toBe(6);

    // Cùng một cột: mỗi card phải có vị trí riêng, kể cả các card tạo trước đó.
    const cards = await prisma.card.findMany({
      where: { columnId, deletedAt: null },
      select: { position: true },
    });
    const positions = cards.map((card) => card.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it('answers 404 when the stored file of an attachment is gone', async () => {
    const res = await createCard('Missing file')
      .attach('attachments', PNG, 'gone.png')
      .expect(201);
    const card = (
      res.body as { item: { id: number; attachments: { fileUrl: string }[] } }
    ).item;
    const [attachment] = await prisma.attachment.findMany({
      where: { cardId: card.id },
    });
    await rm(join(UPLOAD_DIR, attachment.fileKey));

    const { search } = new URL(card.attachments[0].fileUrl);
    await request(app.getHttpServer())
      .get(`${API}/attachments/${attachment.id}/download${search}`)
      .expect(404);
  });

  it('stores an avatar in the folder of its user', async () => {
    const res = await agent
      .post(`${API}/me/avatar`)
      .attach('avatar', PNG, 'me.png')
      .expect(201);

    const { avatar } = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    expect(avatar).toMatch(new RegExp(`^avatars/${userId}/${UUID}\\.png$`));
    expect((res.body as { item: { avatar: string } }).item.avatar).toContain(
      avatar!,
    );
    expect(existsSync(join(UPLOAD_DIR, avatar!))).toBe(true);
  });
});
