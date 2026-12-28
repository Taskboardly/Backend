import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  BoardType,
  BoardMemberRole,
  StatusColor,
  NotificationType,
  NotificationChannel,
  Prisma,
} from '@prisma/client';
import { hashPassword } from '@common/utils/crypto.util';
import { buildUserCode } from '@common/utils/user-code.util';
import { buildPostgresUrl } from '@config/database-url.util';

// ── Seed constants ────────────────────────────────────────────────

const DEV_USER = {
  email: 'admin@example.com',
  displayName: 'Admin',
  password: 'Admin@123456',
} as const;

const MEMBER_USER = {
  email: 'member@example.com',
  displayName: 'Member',
  password: 'Member@123456',
} as const;

const BOARD = {
  title: 'PIPC Board',
  boardCode: 'PIPC',
  description: 'Sample board for development testing',
  type: BoardType.PUBLIC,
} as const;

const DEFAULT_COLUMNS = [
  { title: 'To Do', statusColor: StatusColor.BLUE, position: 0 },
  { title: 'In Progress', statusColor: StatusColor.GREEN, position: 1 },
  { title: 'Resolved', statusColor: StatusColor.TEAL, position: 2 },
  { title: 'Closed', statusColor: StatusColor.BLACK, position: 3 },
] as const;

const ISSUE_TYPES = [
  { name: 'Task', statusColor: StatusColor.BLUE },
  { name: 'Bug', statusColor: StatusColor.RED },
] as const;

const VERSION = {
  name: 'v1.0.0',
  description: 'First release',
} as const;

// ── Helpers ───────────────────────────────────────────────────────

type SeedUser = { email: string; displayName: string; password: string };

async function upsertSeedUser(prisma: PrismaClient, data: SeedUser) {
  const user = await prisma.user.upsert({
    where: { email: data.email },
    update: {},
    create: {
      email: data.email,
      displayName: data.displayName,
      password: await hashPassword(data.password),
      isActive: true,
    },
  });
  // `userCode` sinh từ id nên phải gán sau khi có bản ghi. Chỉ gán khi còn
  // trống để seed chạy lại nhiều lần vẫn cho cùng kết quả.
  if (!user.userCode) {
    await prisma.user.update({
      where: { id: user.id },
      data: { userCode: buildUserCode(user.id) },
    });
  }
  console.log(
    `✓ User: ${user.email} (id: ${user.id}, code: ${buildUserCode(user.id)})`,
  );
  return user;
}

// ── Main seed function ────────────────────────────────────────────

async function main(): Promise<void> {
  const connectionString = buildPostgresUrl();
  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    // 1. Seed users (admin = recipient, member = actor của notification mẫu)
    const user = await upsertSeedUser(prisma, DEV_USER);
    const member = await upsertSeedUser(prisma, MEMBER_USER);

    // 2. Seed board
    const board = await prisma.board.upsert({
      where: { boardCode: BOARD.boardCode },
      update: {},
      create: {
        title: BOARD.title,
        boardCode: BOARD.boardCode,
        description: BOARD.description,
        type: BOARD.type,
        nextCardNumber: 1, // Will be updated after cards are created
      },
    });
    console.log(
      `✓ Board: ${board.title} (id: ${board.id}, code: ${board.boardCode})`,
    );

    // 3. Seed board member
    await prisma.boardMember.upsert({
      where: {
        boardId_userId: { boardId: board.id, userId: user.id },
      },
      update: {},
      create: {
        boardId: board.id,
        userId: user.id,
        role: BoardMemberRole.ADMIN,
      },
    });
    console.log(`✓ BoardMember: user ${user.id} → board ${board.id} (ADMIN)`);

    await prisma.boardMember.upsert({
      where: {
        boardId_userId: { boardId: board.id, userId: member.id },
      },
      update: {},
      create: {
        boardId: board.id,
        userId: member.id,
        role: BoardMemberRole.MEMBER,
      },
    });
    console.log(
      `✓ BoardMember: user ${member.id} → board ${board.id} (MEMBER)`,
    );

    // 4. Seed columns
    const columns: Record<string, { id: number }> = {};
    for (const col of DEFAULT_COLUMNS) {
      const column = await prisma.column.upsert({
        where: {
          boardId_title: { boardId: board.id, title: col.title },
        },
        update: {},
        create: {
          boardId: board.id,
          title: col.title,
          statusColor: col.statusColor,
          position: col.position,
          isDefault: true,
        },
      });
      columns[col.title] = { id: column.id };
      console.log(
        `✓ Column: ${col.title} (id: ${column.id}, pos: ${col.position})`,
      );
    }

    // 5. Seed issue types
    const issueTypes: Record<string, { id: number }> = {};
    for (const it of ISSUE_TYPES) {
      const issueType = await prisma.issueType.upsert({
        where: {
          boardId_name: { boardId: board.id, name: it.name },
        },
        update: {},
        create: {
          boardId: board.id,
          name: it.name,
          statusColor: it.statusColor,
        },
      });
      issueTypes[it.name] = { id: issueType.id };
      console.log(`✓ IssueType: ${it.name} (id: ${issueType.id})`);
    }

    // 6. Seed version
    const version = await prisma.version.upsert({
      where: {
        boardId_name: { boardId: board.id, name: VERSION.name },
      },
      update: {},
      create: {
        boardId: board.id,
        name: VERSION.name,
        description: VERSION.description,
      },
    });
    console.log(`✓ Version: ${version.name} (id: ${version.id})`);

    // 7. Seed cards
    const cardsData = [
      {
        cardNumber: 1,
        cardCode: `${BOARD.boardCode}-1`,
        title: 'Setup project structure',
        description:
          'Initialize the project with NestJS and configure the basic folder structure.',
        columnTitle: 'To Do',
        issueTypeName: 'Task',
        versionId: version.id,
        position: 0,
      },
      {
        cardNumber: 2,
        cardCode: `${BOARD.boardCode}-2`,
        title: 'Fix login redirect bug',
        description:
          'After login, user is not redirected to the dashboard correctly.',
        columnTitle: 'In Progress',
        issueTypeName: 'Bug',
        versionId: null,
        position: 0,
      },
    ] as const;

    const seededCards = new Map<
      number,
      { id: number; cardCode: string; title: string }
    >();

    for (const cardData of cardsData) {
      const columnId = columns[cardData.columnTitle]?.id;
      const issueTypeId = issueTypes[cardData.issueTypeName]?.id;

      if (!columnId) {
        throw new Error(`Column "${cardData.columnTitle}" not found`);
      }

      const card = await prisma.card.upsert({
        where: {
          boardId_cardNumber: {
            boardId: board.id,
            cardNumber: cardData.cardNumber,
          },
        },
        update: {},
        create: {
          boardId: board.id,
          columnId,
          cardNumber: cardData.cardNumber,
          cardCode: cardData.cardCode,
          title: cardData.title,
          description: cardData.description,
          issueTypeId: issueTypeId ?? null,
          versionId: cardData.versionId,
          assigneeUserId: user.id,
          registeredByUserId: user.id,
          createdByUserId: user.id,
          position: cardData.position,
        },
      });
      seededCards.set(cardData.cardNumber, {
        id: card.id,
        cardCode: card.cardCode,
        title: card.title,
      });
      console.log(`✓ Card: ${card.cardCode} - ${card.title} (id: ${card.id})`);
    }

    // 8. Update board nextCardNumber to match seeded cards. Chỉ tăng, không
    // hạ: DB dev đã có card tạo tay thì ghi đè về 3 sẽ làm POST /cards tiếp
    // theo lỗi unique `card_code`.
    const nextCardNumber = Math.max(board.nextCardNumber, cardsData.length + 1);
    await prisma.board.update({
      where: { id: board.id },
      data: { nextCardNumber },
    });
    console.log(`✓ Board nextCardNumber updated to ${nextCardNumber}`);

    // 9. Seed notifications mẫu cho admin, actor là member.
    // Bảng không có unique tự nhiên nên KHÔNG dùng upsert; kiểm tra tồn tại theo
    // (recipientUserId, type, cardId) trước khi tạo để chạy lại không nhân đôi.
    const HOUR = 60 * 60 * 1000;
    const seedNotifications: Array<{
      type: NotificationType;
      cardNumber: number;
      extra: Prisma.InputJsonObject;
      readAt: Date | null;
      createdAgoMs: number;
    }> = [
      {
        type: NotificationType.CARD_ASSIGNED,
        cardNumber: 1,
        extra: {},
        readAt: null,
        createdAgoMs: 72 * HOUR,
      },
      {
        type: NotificationType.CARD_STATUS_CHANGED,
        cardNumber: 2,
        extra: { fromColumn: 'To Do', toColumn: 'In Progress' },
        readAt: null,
        createdAgoMs: 24 * HOUR,
      },
      {
        type: NotificationType.CARD_UPDATED,
        cardNumber: 2,
        extra: { changedFields: ['description'] },
        readAt: new Date(Date.now() - 1 * HOUR),
        createdAgoMs: 2 * HOUR,
      },
    ];

    for (const item of seedNotifications) {
      const card = seededCards.get(item.cardNumber);
      if (!card) {
        throw new Error(`Card #${item.cardNumber} not found`);
      }

      const existing = await prisma.notification.findFirst({
        where: { recipientUserId: user.id, type: item.type, cardId: card.id },
        select: { id: true },
      });
      if (existing) {
        console.log(
          `= Notification: ${item.type} on ${card.cardCode} exists (id: ${existing.id})`,
        );
        continue;
      }

      // Key payload bắt buộc theo README 4.4: boardTitle, boardCode, cardCode,
      // cardTitle, actorDisplayName (+ extra theo type)
      const created = await prisma.notification.create({
        data: {
          recipientUserId: user.id,
          actorUserId: member.id,
          type: item.type,
          boardId: board.id,
          cardId: card.id,
          payload: {
            boardTitle: board.title,
            boardCode: board.boardCode,
            cardCode: card.cardCode,
            cardTitle: card.title,
            actorDisplayName: member.displayName,
            ...item.extra,
          },
          readAt: item.readAt,
          createdAt: new Date(Date.now() - item.createdAgoMs),
        },
      });
      console.log(
        `✓ Notification: ${created.type} on ${card.cardCode} → ${user.email} (id: ${created.id})`,
      );
    }

    // 10. Preference mẫu: admin tắt email cho CARD_UPDATED (README 4.1).
    // Có unique nên dùng upsert; `update: {}` để không ghi đè lựa chọn dev đã đổi qua UI.
    await prisma.notificationPreference.upsert({
      where: {
        userId_type_channel: {
          userId: user.id,
          type: NotificationType.CARD_UPDATED,
          channel: NotificationChannel.EMAIL,
        },
      },
      update: {},
      create: {
        userId: user.id,
        type: NotificationType.CARD_UPDATED,
        channel: NotificationChannel.EMAIL,
        enabled: false,
      },
    });
    console.log(
      `✓ NotificationPreference: ${user.email} CARD_UPDATED/EMAIL = false`,
    );

    console.log('\n🌱 Seed completed successfully!');
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error);
  process.exit(1);
});
