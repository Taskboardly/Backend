import { execSync } from 'node:child_process';
import { CommentType } from '@prisma/client';
import { withPrisma } from './qa-prisma';
import { ensureQaUsers, QA_FANOUT_EMAIL_PREFIX, QA_USERS } from './qa-users';

/**
 * Đưa DB dev về trạng thái demo (< 5 s, chạy lại được nhiều lần):
 * 1. xóa notification/preference của user QA (gồm 10k bulk + fan-out);
 * 2. xóa board DEMO* tạo trong lúc demo (con → cha, không dựa cascade);
 * 3. PIPC: xóa comment USER của user QA (fan-out + comment demo), lời mời của user QA, đưa PIPC-1/2 về seed;
 * 4. user pm/guest đúng role; 5. chạy lại db:seed (3 notification mẫu + preference, idempotent).
 * KHÔNG xóa user (giữ id/userCode cho câu chữ demo @U-0000xx), không đụng board/user khác.
 * Nếu phần sau thêm bảng tham chiếu boards/users thì thêm deleteMany tương ứng vào mục 2.
 */
const SEED_EMAILS = [
  'admin@example.com',
  'member@example.com',
  ...QA_USERS.map((u) => u.email),
];

const startedAt = Date.now();

withPrisma(async (prisma) => {
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { email: { in: SEED_EMAILS } },
        { email: { startsWith: QA_FANOUT_EMAIL_PREFIX } },
      ],
    },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);

  // 1. Notification + preference của mọi user QA
  const deletedNotifications = await prisma.notification.deleteMany({
    where: {
      OR: [
        { recipientUserId: { in: userIds } },
        { actorUserId: { in: userIds } },
      ],
    },
  });
  await prisma.notificationPreference.deleteMany({
    where: { userId: { in: userIds } },
  });

  // 2. Board DEMO*
  const boardIds = (
    await prisma.board.findMany({
      where: { boardCode: { startsWith: 'DEMO' } },
      select: { id: true },
    })
  ).map((b) => b.id);
  if (boardIds.length > 0) {
    const cardIds = (
      await prisma.card.findMany({
        where: { boardId: { in: boardIds } },
        select: { id: true },
      })
    ).map((c) => c.id);
    await prisma.attachment.deleteMany({
      where: {
        OR: [
          { cardId: { in: cardIds } },
          { comment: { cardId: { in: cardIds } } },
        ],
      },
    });
    await prisma.comment.deleteMany({ where: { cardId: { in: cardIds } } });
    await prisma.card.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.column.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.issueType.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.version.deleteMany({ where: { boardId: { in: boardIds } } });
    await prisma.boardInvitation.deleteMany({
      where: { boardId: { in: boardIds } },
    });
    await prisma.boardMember.deleteMany({
      where: { boardId: { in: boardIds } },
    });
    await prisma.board.deleteMany({ where: { id: { in: boardIds } } });
  }

  // 3. PIPC về trạng thái seed
  const board = await prisma.board.findUniqueOrThrow({
    where: { boardCode: 'PIPC' },
    select: { id: true },
  });
  const admin = await prisma.user.findUniqueOrThrow({
    where: { email: 'admin@example.com' },
    select: { id: true },
  });
  const columns = await prisma.column.findMany({
    where: { boardId: board.id, deletedAt: null },
    select: { id: true, title: true },
  });
  const columnId = (title: string): number => {
    const column = columns.find((c) => c.title === title);
    if (!column) {
      throw new Error(`Column "${title}" not found on PIPC`);
    }
    return column.id;
  };
  await prisma.comment.deleteMany({
    where: {
      card: { boardId: board.id },
      userId: { in: userIds },
      type: CommentType.USER,
    },
  });
  await prisma.boardInvitation.deleteMany({
    where: { boardId: board.id, email: { in: SEED_EMAILS } },
  });
  // title cũng trả về seed: demo:security sửa title PIPC-1 thành payload XSS
  await prisma.card.update({
    where: { boardId_cardNumber: { boardId: board.id, cardNumber: 1 } },
    data: {
      title: 'Setup project structure',
      columnId: columnId('To Do'),
      assigneeUserId: admin.id,
      dueDate: null,
      deletedAt: null,
    },
  });
  await prisma.card.update({
    where: { boardId_cardNumber: { boardId: board.id, cardNumber: 2 } },
    data: {
      title: 'Fix login redirect bug',
      columnId: columnId('In Progress'),
      assigneeUserId: admin.id,
      dueDate: null,
      deletedAt: null,
    },
  });

  // 4. User QA
  await ensureQaUsers(prisma);
  console.log(
    `✓ reset demo data (notifications removed: ${deletedNotifications.count}, demo boards: ${boardIds.length})`,
  );
})
  .then(() => {
    // 5. seed.ts tự chạy main() khi import nên gọi qua npm
    execSync('npm run db:seed', { stdio: 'inherit' });
    console.log(`✓ demo:reset done in ${Date.now() - startedAt} ms`);
  })
  .catch((error: unknown) => {
    console.error('✗ demo:reset failed', error);
    process.exit(1);
  });
