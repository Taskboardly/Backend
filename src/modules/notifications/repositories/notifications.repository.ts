import { Injectable } from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';

export const notificationActorSelect = {
  id: true,
  displayName: true,
  avatar: true,
} satisfies Prisma.UserSelect;

export const notificationSelect = {
  id: true,
  recipientUserId: true,
  actorUserId: true,
  type: true,
  boardId: true,
  cardId: true,
  commentId: true,
  invitationId: true,
  payload: true,
  readAt: true,
  emailSentAt: true,
  createdAt: true,
  actor: { select: notificationActorSelect },
} satisfies Prisma.NotificationSelect;

export type NotificationRecord = Prisma.NotificationGetPayload<{
  select: typeof notificationSelect;
}>;

/** Phần 08: email cần địa chỉ + trạng thái người nhận. */
export const notificationEmailSelect = {
  ...notificationSelect,
  recipient: {
    select: {
      id: true,
      email: true,
      displayName: true,
      isActive: true,
      deletedAt: true,
    },
  },
} satisfies Prisma.NotificationSelect;

export type NotificationEmailRecord = Prisma.NotificationGetPayload<{
  select: typeof notificationEmailSelect;
}>;

export type CreateNotificationRow = {
  recipientUserId: number;
  actorUserId: number | null;
  type: NotificationType;
  boardId: number | null;
  cardId?: number | null;
  commentId?: number | null;
  invitationId?: number | null;
  payload: Prisma.InputJsonValue;
};

/** Cursor ĐÃ decode. 04 (`cursor.codec.ts`) import kiểu này từ đây để không tạo phụ thuộc ngược 03 → 04. */
export type NotificationCursor = { createdAt: Date; id: number };

export type FindPageOptions = {
  /** số dòng lấy thật; 04 truyền `limit + 1` để biết còn trang sau */
  take: number;
  unreadOnly: boolean;
  boardId?: number;
  /** trang sau cursor này; undefined = trang đầu */
  after?: NotificationCursor;
};

/**
 * Mọi query đọc/sửa đều ràng `recipientUserId` trong where (chống IDOR, README D13).
 * Dùng updateMany thay update({ where: { id } }) vì update chỉ nhận unique where.
 */
@Injectable()
export class NotificationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Prisma 6.19 / Postgres: createManyAndReturn cho phép select relation. */
  createManyAndReturn(
    rows: CreateNotificationRow[],
  ): Promise<NotificationRecord[]> {
    if (rows.length === 0) {
      return Promise.resolve([]);
    }
    return this.prisma.notification.createManyAndReturn({
      data: rows,
      select: notificationSelect,
    });
  }

  countUnread(recipientUserId: number): Promise<number> {
    return this.prisma.notification.count({
      where: { recipientUserId, readAt: null, deletedAt: null },
    });
  }

  async findPage(
    recipientUserId: number,
    opts: FindPageOptions,
  ): Promise<{ items: NotificationRecord[]; total: number }> {
    const baseWhere: Prisma.NotificationWhereInput = {
      recipientUserId,
      deletedAt: null,
      ...(opts.unreadOnly ? { readAt: null } : {}),
      ...(opts.boardId !== undefined ? { boardId: opts.boardId } : {}),
    };
    const pageWhere: Prisma.NotificationWhereInput = opts.after
      ? {
          ...baseWhere,
          OR: [
            { createdAt: { lt: opts.after.createdAt } },
            {
              createdAt: { equals: opts.after.createdAt },
              id: { lt: opts.after.id },
            },
          ],
        }
      : baseWhere;

    const [total, items] = await this.prisma.$transaction([
      // total theo filter, KHÔNG áp cursor (README 4.5)
      this.prisma.notification.count({ where: baseWhere }),
      this.prisma.notification.findMany({
        where: pageWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: opts.take,
        select: notificationSelect,
      }),
    ]);

    return { total, items };
  }

  findOwnedById(
    recipientUserId: number,
    id: number,
  ): Promise<NotificationRecord | null> {
    return this.prisma.notification.findFirst({
      where: { id, recipientUserId, deletedAt: null },
      select: notificationSelect,
    });
  }

  /**
   * Idempotent: chỉ set readAt khi còn null. Trả count (0 = đã đọc / không sở hữu / đã xóa);
   * 04 gọi tiếp findOwnedById để phân biệt "đã đọc" (trả record) và "không có" (404).
   */
  async markRead(recipientUserId: number, id: number): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { id, recipientUserId, deletedAt: null, readAt: null },
      data: { readAt: new Date() },
    });
    return result.count;
  }

  async markAllRead(
    recipientUserId: number,
    boardId?: number,
  ): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: {
        recipientUserId,
        readAt: null,
        deletedAt: null,
        ...(boardId !== undefined ? { boardId } : {}),
      },
      data: { readAt: new Date() },
    });
    return result.count;
  }

  // ── Phần 08: email ──────────────────────────────────────────────

  findByIdForEmail(id: number): Promise<NotificationEmailRecord | null> {
    return this.prisma.notification.findFirst({
      where: { id, deletedAt: null },
      select: notificationEmailSelect,
    });
  }

  /** Dòng chưa đọc, chưa gửi mail, tạo từ `since`, type đi digest, người nhận còn active. */
  findUnreadForDigest(
    since: Date,
    types: NotificationType[],
  ): Promise<NotificationEmailRecord[]> {
    return this.prisma.notification.findMany({
      where: {
        readAt: null,
        emailSentAt: null,
        deletedAt: null,
        createdAt: { gte: since },
        type: { in: types },
        recipient: { isActive: true, deletedAt: null },
      },
      orderBy: [{ recipientUserId: 'asc' }, { createdAt: 'desc' }],
      select: notificationEmailSelect,
    });
  }

  /** Idempotent: chỉ set khi còn null; trả số dòng thực sự đổi. */
  async markEmailSent(
    ids: number[],
    sentAt: Date = new Date(),
  ): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }
    const result = await this.prisma.notification.updateMany({
      where: { id: { in: ids }, emailSentAt: null },
      data: { emailSentAt: sentAt },
    });
    return result.count;
  }

  /** Trả count; 0 → 04 ném 404 NOTIFICATION_NOT_FOUND. */
  async softDelete(recipientUserId: number, id: number): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { id, recipientUserId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return result.count;
  }

  /**
   * Phần 10: cardId đã có notification `type` tạo từ `since` (KỂ CẢ đã đọc/đã xóa mềm —
   * người dùng xóa thì không nhận lại trong ngày) → idempotency theo ngày cho cron (D51).
   */
  async findCardIdsNotifiedSince(
    type: NotificationType,
    cardIds: number[],
    since: Date,
  ): Promise<Set<number>> {
    if (cardIds.length === 0) {
      return new Set();
    }
    const rows = await this.prisma.notification.findMany({
      where: { type, cardId: { in: cardIds }, createdAt: { gte: since } },
      distinct: ['cardId'],
      select: { cardId: true },
    });
    return new Set(
      rows.flatMap((row) => (row.cardId === null ? [] : [row.cardId])),
    );
  }

  /**
   * Phần 10: xóa cứng MỘT lô notification tạo trước `cutoff` và (đã đọc hoặc đã xóa mềm).
   * Hai bước findMany(ids) → deleteMany(in) vì Prisma deleteMany không có `take`.
   * Trả số dòng đã xóa (0 = hết).
   */
  async hardDeleteReadOlderThan(
    cutoff: Date,
    batchSize: number,
  ): Promise<number> {
    const rows = await this.prisma.notification.findMany({
      where: {
        createdAt: { lt: cutoff },
        OR: [{ readAt: { not: null } }, { deletedAt: { not: null } }],
      },
      orderBy: { id: 'asc' },
      take: batchSize,
      select: { id: true },
    });
    if (rows.length === 0) {
      return 0;
    }
    const { count } = await this.prisma.notification.deleteMany({
      where: { id: { in: rows.map((row) => row.id) } },
    });
    return count;
  }
}
