import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { NotificationChannel, NotificationType, Prisma } from '@prisma/client';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { decodeCursor, encodeCursor } from './cursor.codec';
import { ListNotificationsQueryDto } from './dto/notification.dto';
import {
  DeleteNotificationResponseDto,
  MarkAllReadResponseDto,
  NotificationListResponseDto,
  NotificationResponseDto,
  UnreadCountResponseDto,
} from './dto/notification-response.dto';
import {
  NotificationPayload,
  NotificationPayloadMap,
} from './notification-payload.types';
import {
  DISPATCH_CHUNK_SIZE,
  isChannelEnabled,
} from './notification.constants';
import { EMAIL_NOTIFIER, EmailNotifier } from './ports/email-notifier.port';
import {
  NOTIFICATION_PUBLISHER,
  NotificationPublisher,
} from './ports/notification-publisher.port';
import { StorageService } from '@shared/storage/storage.service';
import { NotificationPreferencesRepository } from './repositories/notification-preferences.repository';
import {
  CreateNotificationRow,
  NotificationRecord,
  NotificationsRepository,
} from './repositories/notifications.repository';

/** README 4.7. `candidateUserIds` chỉ đến từ RecipientsResolver, không bao giờ từ HTTP. */
export interface DispatchCommand<
  T extends NotificationType = NotificationType,
> {
  type: T;
  actorUserId: number | null;
  boardId: number | null;
  cardId?: number | null;
  commentId?: number | null;
  invitationId?: number | null;
  /** đã qua RecipientsResolver: loại actor, dedupe, lọc member/active */
  candidateUserIds: number[];
  payload: NotificationPayloadMap[T];
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly notificationsRepository: NotificationsRepository,
    private readonly preferencesRepository: NotificationPreferencesRepository,
    @Inject(NOTIFICATION_PUBLISHER)
    private readonly publisher: NotificationPublisher,
    @Inject(EMAIL_NOTIFIER)
    private readonly emailNotifier: EmailNotifier,
    private readonly storageService: StorageService,
  ) {}

  /**
   * Ghi DB trước, phát tín hiệu sau (README mục 3). Lỗi DB ném ra ngoài
   * (listener bắt); lỗi publisher/email chỉ log.
   */
  async dispatch<T extends NotificationType>(
    command: DispatchCommand<T>,
  ): Promise<void> {
    const startedAt = Date.now();
    // phòng thủ, resolver đã dedupe
    const candidates = [...new Set(command.candidateUserIds)];
    if (candidates.length === 0) {
      this.logger.debug(`dispatch skipped type=${command.type}: no candidates`);
      return;
    }

    const recipientIds = await this.filterByChannel(
      candidates,
      command.type,
      NotificationChannel.IN_APP,
    );
    if (recipientIds.length === 0) {
      this.logger.debug(
        `dispatch skipped type=${command.type}: IN_APP disabled for all candidates`,
      );
      return;
    }

    const rows: CreateNotificationRow[] = recipientIds.map(
      (recipientUserId) => ({
        recipientUserId,
        actorUserId: command.actorUserId,
        type: command.type,
        boardId: command.boardId,
        cardId: command.cardId ?? null,
        commentId: command.commentId ?? null,
        invitationId: command.invitationId ?? null,
        payload: command.payload as unknown as Prisma.InputJsonValue,
      }),
    );

    for (const part of chunk(rows, DISPATCH_CHUNK_SIZE)) {
      // lỗi → ném lên
      const records =
        await this.notificationsRepository.createManyAndReturn(part);
      for (const record of records) {
        await this.fanOut(record);
      }
    }

    // D45: chỉ id/type/số đếm, không payload
    this.logger.debug(
      `dispatch type=${command.type} recipients=${rows.length} ms=${Date.now() - startedAt}`,
    );
  }

  countUnread(userId: number): Promise<number> {
    return this.notificationsRepository.countUnread(userId);
  }

  // ── REST (phần 04) ──────────────────────────────────────────────

  async list(
    userId: number,
    query: ListNotificationsQueryDto,
  ): Promise<NotificationListResponseDto> {
    // 400 NOTIFICATION_INVALID_CURSOR nếu hỏng, trước khi chạm DB
    const after = query.cursor ? decodeCursor(query.cursor) : undefined;
    const [{ items, total }, unreadCount] = await Promise.all([
      this.notificationsRepository.findPage(userId, {
        take: query.limit + 1,
        unreadOnly: query.unreadOnly,
        boardId: query.boardId,
        after,
      }),
      this.notificationsRepository.countUnread(userId),
    ]);

    const hasMore = items.length > query.limit;
    const page = hasMore ? items.slice(0, query.limit) : items;
    const last = page[page.length - 1];

    return {
      items: page.map((record) => this.toResponse(record)),
      total,
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null,
      unreadCount,
    };
  }

  async unreadCount(userId: number): Promise<UnreadCountResponseDto> {
    return {
      unreadCount: await this.notificationsRepository.countUnread(userId),
    };
  }

  /** Idempotent: đã đọc trước đó → trả nguyên, readAt không đổi, không publish. */
  async markRead(userId: number, id: number): Promise<NotificationResponseDto> {
    if (!isValidId(id)) {
      throw notFound();
    }
    // 0 nếu đã đọc / không sở hữu / đã xóa
    const changed = await this.notificationsRepository.markRead(userId, id);
    const record = await this.notificationsRepository.findOwnedById(userId, id);
    if (!record) {
      throw notFound();
    }
    if (changed > 0) {
      await this.publishUnreadCountSafely(userId);
    }
    return this.toResponse(record);
  }

  async markAllRead(
    userId: number,
    boardId?: number,
  ): Promise<MarkAllReadResponseDto> {
    const updated = await this.notificationsRepository.markAllRead(
      userId,
      boardId,
    );
    const unreadCount = await this.notificationsRepository.countUnread(userId);
    if (updated > 0) {
      await this.publishUnreadCountSafely(userId, unreadCount);
    }
    return { updated, unreadCount };
  }

  /** Không idempotent: dòng đã xóa → 404 (D48); FE bỏ khỏi cache im lặng. */
  async remove(
    userId: number,
    id: number,
  ): Promise<DeleteNotificationResponseDto> {
    if (!isValidId(id)) {
      throw notFound();
    }
    const deleted = await this.notificationsRepository.softDelete(userId, id);
    if (deleted === 0) {
      throw notFound();
    }
    const unreadCount = await this.notificationsRepository.countUnread(userId);
    await this.publishUnreadCountSafely(userId, unreadCount);
    return { deleted: true, unreadCount };
  }

  /** Publisher lỗi không được làm fail request REST (README mục 3). */
  private async publishUnreadCountSafely(
    userId: number,
    unreadCount?: number,
  ): Promise<void> {
    try {
      const count =
        unreadCount ?? (await this.notificationsRepository.countUnread(userId));
      await this.publisher.publishUnreadCount(userId, count);
    } catch (error) {
      this.logger.warn(
        `publishUnreadCount failed for user ${userId}: ${String(error)}`,
      );
    }
  }

  /** Dùng chung cho IN_APP (03) và EMAIL (08). Giữ thứ tự userIds. */
  async filterByChannel(
    userIds: number[],
    type: NotificationType,
    channel: NotificationChannel,
  ): Promise<number[]> {
    const rows = await this.preferencesRepository.findForUsers(
      userIds,
      type,
      channel,
    );
    const byUser = new Map(rows.map((row) => [row.userId, row]));
    return userIds.filter((id) =>
      isChannelEnabled(byUser.get(id), type, channel),
    );
  }

  /** `recipientUserId` và `emailSentAt` không ra ngoài DTO (README 4.4). */
  private toResponse(record: NotificationRecord): NotificationResponseDto {
    return {
      id: record.id,
      type: record.type,
      actor: record.actor
        ? {
            id: record.actor.id,
            displayName: record.actor.displayName,
            avatar: this.storageService.toPublicUrl(record.actor.avatar),
          }
        : null,
      boardId: record.boardId,
      cardId: record.cardId,
      commentId: record.commentId,
      invitationId: record.invitationId,
      payload: record.payload as unknown as NotificationPayload,
      readAt: record.readAt ? record.readAt.toISOString() : null,
      createdAt: record.createdAt.toISOString(),
    };
  }

  /** Mỗi bước bọc try/catch riêng: dòng đã ghi DB là sự thật, kênh phụ lỗi không được làm mất bước sau. */
  private async fanOut(record: NotificationRecord): Promise<void> {
    const dto = this.toResponse(record);
    try {
      await this.publisher.publishNew(record.recipientUserId, dto);
    } catch (error) {
      this.logError('publishNew', record, error);
    }
    try {
      // tính SAU khi ghi
      const unreadCount = await this.notificationsRepository.countUnread(
        record.recipientUserId,
      );
      await this.publisher.publishUnreadCount(
        record.recipientUserId,
        unreadCount,
      );
    } catch (error) {
      this.logError('publishUnreadCount', record, error);
    }
    try {
      await this.emailNotifier.notify(record);
    } catch (error) {
      this.logError('emailNotifier.notify', record, error);
    }
  }

  private logError(
    step: string,
    record: NotificationRecord,
    error: unknown,
  ): void {
    this.logger.error(
      `${step} failed notification=${record.id} user=${record.recipientUserId} type=${record.type}`,
      error instanceof Error ? error.stack : String(error),
    );
  }
}

const MAX_INT32 = 2_147_483_647;

/** id ngoài Int32 làm Prisma ném lỗi → 500; chặn sớm bằng 404 (không lộ gì). */
const isValidId = (id: number): boolean =>
  Number.isInteger(id) && id >= 1 && id <= MAX_INT32;

const notFound = () =>
  new BusinessException(ErrorCode.NOTIFICATION_NOT_FOUND, HttpStatus.NOT_FOUND);

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
