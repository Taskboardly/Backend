import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '@database/prisma/prisma.service';
import { hashPassword } from '@common/utils/crypto.util';
import { createE2EApp } from './create-app';
import { resetDatabase } from './db-reset.helper';

type Agent = ReturnType<typeof request.agent>;
type ColumnItem = { id: number; title: string; isDefault: boolean };

const API = '/api/v1';
const PASSWORD = 'Password@123';

describe('Default columns (e2e)', () => {
  let app: INestApplication;
  let agent: Agent;
  let boardId: number;

  const listColumns = async (id: number): Promise<ColumnItem[]> => {
    const res = await agent.get(`${API}/boards/${id}/columns`).expect(200);
    return (res.body as { items: ColumnItem[] }).items;
  };

  beforeAll(async () => {
    app = await createE2EApp();
    const prisma = app.get(PrismaService);
    await resetDatabase(app);

    const user = await prisma.user.create({
      data: {
        email: 'columns@example.com',
        displayName: 'Columns',
        password: await hashPassword(PASSWORD),
        isActive: true,
        userCode: 'U-000001',
      },
    });

    agent = request.agent(app.getHttpServer());
    const login = await agent
      .post(`${API}/auth/login`)
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    agent.set(
      'Authorization',
      `Bearer ${(login.body as { item: { accessToken: string } }).item.accessToken}`,
    );

    const board = await agent
      .post(`${API}/boards`)
      .send({ title: 'Columns', boardCode: 'COLS', type: 'PRIVATE' })
      .expect(201);
    boardId = (board.body as { item: { id: number } }).item.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects deleting each default column, also after it was renamed', async () => {
    const columns = await listColumns(boardId);
    expect(columns.map((c) => [c.title, c.isDefault])).toEqual([
      ['To Do', true],
      ['In Progress', true],
      ['Resolved', true],
      ['Closed', true],
    ]);

    await agent
      .put(`${API}/boards/${boardId}/columns/${columns[3].id}`)
      .send({ title: 'Archived' })
      .expect(200);

    for (const column of columns) {
      const res = await agent
        .delete(`${API}/boards/${boardId}/columns/${column.id}`)
        .expect(409);
      expect(res.body).toMatchObject({
        errorCode: 'CANNOT_DELETE_DEFAULT_COLUMN',
      });
    }
    expect(await listColumns(boardId)).toHaveLength(4);
  });

  it('still deletes a column added by the user', async () => {
    const created = await agent
      .post(`${API}/boards/${boardId}/columns`)
      .send({ title: 'Review', statusColor: 'BLUE' })
      .expect(201);
    const column = (created.body as { item: ColumnItem }).item;
    expect(column.isDefault).toBe(false);

    await agent
      .delete(`${API}/boards/${boardId}/columns/${column.id}`)
      .expect(200);
    expect((await listColumns(boardId)).map((c) => c.id)).not.toContain(
      column.id,
    );
  });
});
