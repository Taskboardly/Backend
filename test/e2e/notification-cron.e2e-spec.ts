import { INestApplication } from '@nestjs/common';
import {
  BoardMemberRole,
  BoardType,
  NotificationType,
  StatusColor,
} from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import { hashPassword } from '@common/utils/crypto.util';
import { DueDateReminderService } from '@modules/notifications/jobs/due-date-reminder.service';
import { NotificationCleanupService } from '@modules/notifications/jobs/notification-cleanup.service';
import {
  addDays,
  keyToDbDate,
  toDateKey,
} from '@modules/notifications/jobs/due-date.util';
import { createE2EApp } from './create-app';
import { resetDatabase } from './db-reset.helper';

const TZ = 'Asia/Ho_Chi_Minh';

/**
 * Phần 10 (Bước 12a): chạy service cron thật trên Postgres + Redis container (global-setup
 * đặt NOTIFICATION_WORKER_ENABLED=false nên không có worker/scheduler chạy song song).
 * Không gọi HTTP: assert thẳng bảng notifications. Listener chạy async → poll tối đa 2 s.
 */
describe('Notification cron jobs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let reminder: DueDateReminderService;
  let cleanup: NotificationCleanupService;
  let assigneeId: number;
  let pmId: number;
  let boardId: number;
  let cardAId: number;
  let cardCId: number;

  const now = new Date();
  const today = toDateKey(now, TZ);

  const waitForRows = async (expected: number): Promise<number> => {
    for (let i = 0; i < 20; i++) {
      const count = await prisma.notification.count();
      if (count >= expected) {
        return count;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return prisma.notification.count();
  };

  beforeAll(async () => {
    app = await createE2EApp();
    prisma = app.get(PrismaService);
    reminder = app.get(DueDateReminderService);
    cleanup = app.get(NotificationCleanupService);
    await resetDatabase(app);

    const password = await hashPassword('Password@123');
    const [assignee, pm] = await Promise.all([
      prisma.user.create({
        data: {
          email: 'cron-assignee@example.com',
          displayName: 'Assignee',
          password,
          isActive: true,
          userCode: 'U-000101',
        },
      }),
      prisma.user.create({
        data: {
          email: 'cron-pm@example.com',
          displayName: 'PM',
          password,
          isActive: true,
          userCode: 'U-000102',
        },
      }),
    ]);
    assigneeId = assignee.id;
    pmId = pm.id;

    const board = await prisma.board.create({
      data: {
        title: 'Cron Board',
        boardCode: 'CRON',
        type: BoardType.PRIVATE,
        members: {
          create: [
            { userId: assigneeId, role: BoardMemberRole.MEMBER },
            { userId: pmId, role: BoardMemberRole.PM },
          ],
        },
        columns: {
          create: [
            { title: 'To Do', statusColor: StatusColor.BLUE, position: 0 },
            { title: 'Doing', statusColor: StatusColor.YELLOW, position: 1 },
            { title: 'Done', statusColor: StatusColor.GREEN, position: 2 },
          ],
        },
      },
      include: { columns: { orderBy: { position: 'asc' } } },
    });
    boardId = board.id;
    const [todo, doing, done] = board.columns;

    const base = { boardId, registeredByUserId: pmId, createdByUserId: pmId };
    // A: due hôm nay, cột đầu, có assignee → CARD_DUE_SOON cho assignee
    const cardA = await prisma.card.create({
      data: {
        ...base,
        columnId: todo.id,
        cardNumber: 1,
        cardCode: 'CRON-1',
        title: 'Due today',
        assigneeUserId: assigneeId,
        dueDate: keyToDbDate(today),
      },
    });
    cardAId = cardA.id;
    // B: due hôm nay nhưng ở cột cuối → "đã xong", không nhắc
    await prisma.card.create({
      data: {
        ...base,
        columnId: done.id,
        cardNumber: 2,
        cardCode: 'CRON-2',
        title: 'Done card',
        assigneeUserId: assigneeId,
        dueDate: keyToDbDate(today),
      },
    });
    // C: quá hạn 1 ngày, không assignee → CARD_OVERDUE cho PM
    const cardC = await prisma.card.create({
      data: {
        ...base,
        columnId: doing.id,
        cardNumber: 3,
        cardCode: 'CRON-3',
        title: 'Overdue card',
        assigneeUserId: null,
        dueDate: keyToDbDate(addDays(today, -1)),
      },
    });
    cardCId = cardC.id;
    // D: xóa mềm → không quét
    await prisma.card.create({
      data: {
        ...base,
        columnId: todo.id,
        cardNumber: 4,
        cardCode: 'CRON-4',
        title: 'Deleted card',
        assigneeUserId: assigneeId,
        dueDate: keyToDbDate(today),
        deletedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('should create exactly one CARD_DUE_SOON for the assignee of the live, not-done card', async () => {
    const summary = await reminder.run('due-soon', now);

    expect(summary).toMatchObject({
      today,
      scanned: 2,
      skippedDone: 1,
      emitted: 1,
    });
    expect(await waitForRows(1)).toBe(1);
    const row = await prisma.notification.findFirstOrThrow();
    expect(row).toMatchObject({
      recipientUserId: assigneeId,
      actorUserId: null,
      type: NotificationType.CARD_DUE_SOON,
      boardId,
      cardId: cardAId,
      payload: {
        boardTitle: 'Cron Board',
        boardCode: 'CRON',
        cardCode: 'CRON-1',
        cardTitle: 'Due today',
        dueDate: today,
      },
    });
  });

  it('should create one CARD_OVERDUE for the PM when the overdue card has no assignee', async () => {
    const summary = await reminder.run('overdue', now);

    expect(summary).toMatchObject({ scanned: 1, emitted: 1 });
    expect(await waitForRows(2)).toBe(2);
    const row = await prisma.notification.findFirstOrThrow({
      where: { type: NotificationType.CARD_OVERDUE },
    });
    expect(row).toMatchObject({
      recipientUserId: pmId,
      actorUserId: null,
      cardId: cardCId,
    });
    expect(row.payload).toMatchObject({
      cardCode: 'CRON-3',
      dueDate: addDays(today, -1),
      daysOverdue: 1,
    });
  });

  it('should not create duplicates when both jobs run again on the same day', async () => {
    const dueSoon = await reminder.run('due-soon', now);
    const overdue = await reminder.run('overdue', now);

    expect(dueSoon).toMatchObject({ emitted: 0, skippedNotified: 1 });
    expect(overdue).toMatchObject({ emitted: 0, skippedNotified: 1 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await prisma.notification.count()).toBe(2);
  });

  it('should hard delete only read/soft-deleted rows older than the retention', async () => {
    const old = new Date(now.getTime() - 100 * 86_400_000);
    await prisma.notification.createMany({
      data: [
        {
          recipientUserId: pmId,
          type: NotificationType.CARD_UPDATED,
          boardId,
          payload: {},
          readAt: now,
          createdAt: old,
        },
        {
          recipientUserId: pmId,
          type: NotificationType.CARD_UPDATED,
          boardId,
          payload: {},
          deletedAt: now,
          createdAt: old,
        },
        {
          recipientUserId: pmId,
          type: NotificationType.CARD_UPDATED,
          boardId,
          payload: {},
          createdAt: old,
        },
      ],
    });

    const summary = await cleanup.run(now);

    expect(summary).toMatchObject({
      retentionDays: 90,
      deleted: 2,
      batches: 1,
      truncated: false,
    });
    // 2 dòng due hôm nay + 1 dòng cũ chưa đọc được giữ
    expect(await prisma.notification.count()).toBe(3);
    expect(
      await prisma.notification.count({ where: { createdAt: { lt: old } } }),
    ).toBe(0);
  });
});
