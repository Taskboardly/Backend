import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { NotificationType } from '@prisma/client';
import {
  NOTIFICATION_EVENTS,
  emitNotificationEvent,
} from '../notification-events';
import {
  DUE_CARDS_BATCH_SIZE,
  DUE_SOON_WINDOW_DAYS,
  OVERDUE_REMIND_MAX_DAYS,
} from '../notification.constants';
import {
  DueCardRecord,
  NotificationContextRepository,
} from '../repositories/notification-context.repository';
import { NotificationsRepository } from '../repositories/notifications.repository';
import {
  DateKey,
  addDays,
  dbDateToKey,
  diffDays,
  keyToDbDate,
  shouldRemindOverdue,
  toDateKey,
  zonedStartOfDay,
} from './due-date.util';

export type DueKind = 'due-soon' | 'overdue';

export interface DueRunSummary {
  kind: DueKind;
  today: DateKey;
  timezone: string;
  scanned: number;
  /** ở cột cuối hoặc board không có cột */
  skippedDone: number;
  /** due-soon không có assignee */
  skippedNoRecipient: number;
  /** overdue nhưng không phải ngày nhắc */
  skippedSchedule: number;
  /** đã có notification cùng type + cardId trong ngày */
  skippedNotified: number;
  emitted: number;
}

/**
 * Quét card đến hạn / quá hạn và emit card.due-soon / card.overdue (D51):
 * - "chưa xong" = card, cột, board còn sống và cột KHÔNG phải cột position lớn nhất (D22);
 * - due-soon: dueDate ∈ [hôm nay, hôm nay + DUE_SOON_WINDOW_DAYS]; overdue: nhắc ngày 1, 4, 7… ≤ 30;
 * - idempotency theo ngày bằng bảng notifications (type + cardId + createdAt ≥ đầu ngày tz), không SETNX;
 * - emit fire-and-forget: listener (async) ghi DB sau khi job kết thúc.
 * Chỉ emit, không gọi listener/dispatch trực tiếp (README bảng Điểm emit).
 */
@Injectable()
export class DueDateReminderService {
  private readonly logger = new Logger(DueDateReminderService.name);

  constructor(
    private readonly contextRepository: NotificationContextRepository,
    private readonly notificationsRepository: NotificationsRepository,
    private readonly eventEmitter: EventEmitter2,
    private readonly configService: ConfigService,
  ) {}

  /** `now` truyền vào được để test với clock cố định; processor gọi không tham số. */
  async run(kind: DueKind, now: Date = new Date()): Promise<DueRunSummary> {
    const timezone = this.configService.get<string>(
      'notification.cronTimezone',
      'Asia/Ho_Chi_Minh',
    );
    const today = toDateKey(now, timezone);
    const since = zonedStartOfDay(today, timezone);
    const type =
      kind === 'due-soon'
        ? NotificationType.CARD_DUE_SOON
        : NotificationType.CARD_OVERDUE;
    const event =
      kind === 'due-soon'
        ? NOTIFICATION_EVENTS.CARD_DUE_SOON
        : NOTIFICATION_EVENTS.CARD_OVERDUE;
    const range =
      kind === 'due-soon'
        ? {
            from: keyToDbDate(today),
            to: keyToDbDate(addDays(today, DUE_SOON_WINDOW_DAYS)),
          }
        : {
            from: keyToDbDate(addDays(today, -OVERDUE_REMIND_MAX_DAYS)),
            to: keyToDbDate(addDays(today, -1)),
          };
    const summary: DueRunSummary = {
      kind,
      today,
      timezone,
      scanned: 0,
      skippedDone: 0,
      skippedNoRecipient: 0,
      skippedSchedule: 0,
      skippedNotified: 0,
      emitted: 0,
    };

    let afterId = 0;
    for (;;) {
      const cards = await this.contextRepository.findDueCardsBatch(
        range,
        afterId,
        DUE_CARDS_BATCH_SIZE,
      );
      if (cards.length === 0) {
        break;
      }
      afterId = cards[cards.length - 1].id;
      summary.scanned += cards.length;

      const lastColumnByBoard =
        await this.contextRepository.findLastColumnIdByBoard([
          ...new Set(cards.map((card) => card.boardId)),
        ]);
      const candidates: DueCardRecord[] = [];
      for (const card of cards) {
        if (!card.dueDate) {
          continue; // không xảy ra vì where có gte/lte; giữ để TS narrow
        }
        const lastColumnId = lastColumnByBoard.get(card.boardId);
        if (lastColumnId === undefined || lastColumnId === card.columnId) {
          summary.skippedDone++;
          continue;
        }
        if (kind === 'due-soon' && card.assigneeUserId === null) {
          summary.skippedNoRecipient++;
          continue;
        }
        if (
          kind === 'overdue' &&
          !shouldRemindOverdue(diffDays(today, dbDateToKey(card.dueDate)))
        ) {
          summary.skippedSchedule++;
          continue;
        }
        candidates.push(card);
      }

      const notified =
        await this.notificationsRepository.findCardIdsNotifiedSince(
          type,
          candidates.map((card) => card.id),
          since,
        );
      for (const card of candidates) {
        if (notified.has(card.id)) {
          summary.skippedNotified++;
          continue;
        }
        const dueDate = dbDateToKey(card.dueDate as Date);
        emitNotificationEvent(this.eventEmitter, event, {
          card: {
            cardId: card.id,
            boardId: card.boardId,
            cardCode: card.cardCode,
            title: card.title,
            columnId: card.columnId,
            assigneeUserId: card.assigneeUserId,
            createdByUserId:
              card.createdByUserId ?? card.registeredByUserId ?? null,
          },
          dueDate,
          daysOverdue: kind === 'overdue' ? diffDays(today, dueDate) : 0,
        });
        summary.emitted++;
      }

      if (cards.length < DUE_CARDS_BATCH_SIZE) {
        break;
      }
    }

    this.logger.log(`Due-date job ${kind} done: ${JSON.stringify(summary)}`);
    return summary;
  }
}
