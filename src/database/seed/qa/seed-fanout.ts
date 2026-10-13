import { BoardMemberRole, CommentType } from '@prisma/client';
import { hashPassword } from '@common/utils/crypto.util';
import { buildUserCode } from '@common/utils/user-code.util';
import { withPrisma } from './qa-prisma';
import {
  QA_FANOUT_COMMENT,
  QA_FANOUT_EMAIL_PREFIX,
  QA_FANOUT_PASSWORD,
} from './qa-users';

/**
 * Fan-out N (mặc định 50): tạo N member của PIPC, mỗi người 1 comment trên PIPC-1.
 * CARD_COMMENTED đã bỏ (D53) nên fan-out đo bằng COMMENT_MENTIONED: comment chứa @userCode của
 * tối đa MENTION_MAX_PER_COMMENT (20) user — script in sẵn chuỗi mention để dán vào comment.
 * Idempotent. Dọn bằng `npm run demo:reset`.
 */
const N = Number(process.argv[2] ?? 50);

withPrisma(async (prisma) => {
  const board = await prisma.board.findUniqueOrThrow({
    where: { boardCode: 'PIPC' },
    select: { id: true },
  });
  const card = await prisma.card.findUniqueOrThrow({
    where: { boardId_cardNumber: { boardId: board.id, cardNumber: 1 } },
    select: { id: true },
  });
  const password = await hashPassword(QA_FANOUT_PASSWORD);
  let comments = 0;
  for (let i = 1; i <= N; i++) {
    const email = `${QA_FANOUT_EMAIL_PREFIX}${String(i).padStart(2, '0')}@example.com`;
    const user = await prisma.user.upsert({
      where: { email },
      update: { isActive: true, deletedAt: null },
      create: { email, displayName: `Fanout ${i}`, password, isActive: true },
    });
    if (!user.userCode) {
      await prisma.user.update({
        where: { id: user.id },
        data: { userCode: buildUserCode(user.id) },
      });
    }
    await prisma.boardMember.upsert({
      where: { boardId_userId: { boardId: board.id, userId: user.id } },
      update: { deletedAt: null },
      create: {
        boardId: board.id,
        userId: user.id,
        role: BoardMemberRole.MEMBER,
      },
    });
    const existing = await prisma.comment.findFirst({
      where: {
        cardId: card.id,
        userId: user.id,
        content: QA_FANOUT_COMMENT,
        type: CommentType.USER,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!existing) {
      // CommentsService không dùng được ngoài Nest → tạo trực tiếp, không emit event (không tạo notification)
      await prisma.comment.create({
        data: {
          cardId: card.id,
          userId: user.id,
          content: QA_FANOUT_COMMENT,
          type: CommentType.USER,
        },
      });
    }
    comments++;
  }
  const codes = await prisma.user.findMany({
    where: { email: { startsWith: QA_FANOUT_EMAIL_PREFIX } },
    select: { userCode: true },
    orderBy: { id: 'asc' },
    take: 20,
  });
  console.log(`✓ fanout users: ${N}, comments on PIPC-1: ${comments}`);
  console.log(
    `  mention 20 user (đo fan-out COMMENT_MENTIONED): ${codes.map((u) => `@${u.userCode}`).join(' ')}`,
  );
}).catch((error: unknown) => {
  console.error('✗ demo:seed-fanout failed', error);
  process.exit(1);
});
