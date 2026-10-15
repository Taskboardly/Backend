import { BoardMemberRole, PrismaClient } from '@prisma/client';
import { hashPassword } from '@common/utils/crypto.util';
import { buildUserCode } from '@common/utils/user-code.util';

/** PM và GUEST cho ma trận vai trò (seed 01 chỉ có ADMIN admin@example.com và MEMBER member@example.com). */
export const QA_USERS = [
  {
    email: 'pm@example.com',
    displayName: 'PM',
    password: 'Pm@123456',
    role: BoardMemberRole.PM,
  },
  {
    email: 'guest@example.com',
    displayName: 'Guest',
    password: 'Guest@123456',
    role: BoardMemberRole.GUEST,
  },
] as const;

export const QA_FANOUT_EMAIL_PREFIX = 'qa-fanout-';
export const QA_FANOUT_PASSWORD = 'Qa@123456';
export const QA_FANOUT_COMMENT = 'qa-fanout';

/** Idempotent: tạo user nếu chưa có, gán userCode, đưa về đúng role trên board (sau các test đổi role / gỡ member). */
export async function ensureQaUsers(
  prisma: PrismaClient,
  boardCode = 'PIPC',
): Promise<void> {
  const board = await prisma.board.findUniqueOrThrow({
    where: { boardCode },
    select: { id: true },
  });
  for (const qa of QA_USERS) {
    const user = await prisma.user.upsert({
      where: { email: qa.email },
      update: { isActive: true, deletedAt: null },
      create: {
        email: qa.email,
        displayName: qa.displayName,
        password: await hashPassword(qa.password),
        isActive: true,
      },
    });
    if (!user.userCode) {
      await prisma.user.update({
        where: { id: user.id },
        data: { userCode: buildUserCode(user.id) },
      });
    }
    await prisma.boardMember.upsert({
      where: { boardId_userId: { boardId: board.id, userId: user.id } },
      update: { role: qa.role, deletedAt: null },
      create: { boardId: board.id, userId: user.id, role: qa.role },
    });
    console.log(`✓ QA user ${qa.email} (${qa.role})`);
  }
}
