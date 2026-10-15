import { NotificationType } from '@prisma/client';
import { withPrisma } from './qa-prisma';

/**
 * TOTAL (mặc định 10.000) notification CARD_UPDATED cho admin, createMany theo lô 1.000,
 * createdAt rải trong 90 ngày, 30% đã đọc; payload đủ key bắt buộc README 4.4 để FE render,
 * thêm `qa: 'bulk'` để reset nhận diện. Chạy lại tạo thêm TOTAL nữa — dọn bằng `npm run demo:reset`.
 */
const TOTAL = Number(process.argv[2] ?? 10_000);
const CHUNK = 1_000;
const DAY = 86_400_000;

withPrisma(async (prisma) => {
  const [admin, member] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { email: 'admin@example.com' },
      select: { id: true },
    }),
    prisma.user.findUniqueOrThrow({
      where: { email: 'member@example.com' },
      select: { id: true },
    }),
  ]);
  const board = await prisma.board.findUniqueOrThrow({
    where: { boardCode: 'PIPC' },
    select: { id: true, title: true },
  });
  const card = await prisma.card.findUniqueOrThrow({
    where: { boardId_cardNumber: { boardId: board.id, cardNumber: 1 } },
    select: { id: true, cardCode: true, title: true },
  });
  const startedAt = Date.now();
  for (let offset = 0; offset < TOTAL; offset += CHUNK) {
    const data = Array.from(
      { length: Math.min(CHUNK, TOTAL - offset) },
      (_, i) => {
        const createdAt = new Date(
          Date.now() - Math.floor(Math.random() * 90 * DAY),
        );
        return {
          recipientUserId: admin.id,
          actorUserId: member.id,
          type: NotificationType.CARD_UPDATED,
          boardId: board.id,
          cardId: card.id,
          payload: {
            qa: 'bulk',
            boardTitle: board.title,
            boardCode: 'PIPC',
            cardCode: card.cardCode,
            cardTitle: card.title,
            actorDisplayName: 'Member',
            changedFields: ['title'],
          },
          readAt:
            (offset + i) % 10 < 3
              ? new Date(createdAt.getTime() + 3_600_000)
              : null,
          createdAt,
        };
      },
    );
    await prisma.notification.createMany({ data });
  }
  console.log(
    `✓ bulk notifications: ${TOTAL} (unread ≈ 70%) in ${Date.now() - startedAt} ms`,
  );
}).catch((error: unknown) => {
  console.error('✗ demo:seed-bulk failed', error);
  process.exit(1);
});
