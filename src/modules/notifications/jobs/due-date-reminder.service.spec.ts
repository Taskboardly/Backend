import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { mock, MockProxy } from 'jest-mock-extended';
import { NotificationType } from '@prisma/client';
import { NOTIFICATION_EVENTS } from '../notification-events';
import { DUE_CARDS_BATCH_SIZE } from '../notification.constants';
import {
  DueCardRecord,
  NotificationContextRepository,
} from '../repositories/notification-context.repository';
import { NotificationsRepository } from '../repositories/notifications.repository';
import { DueDateReminderService } from './due-date-reminder.service';

/** 08:00 VN 26/09/2026 */
const NOW = new Date('2026-09-26T01:00:00.000Z');

const card = (over: Partial<DueCardRecord> = {}): DueCardRecord => ({
  id: 10,
  boardId: 1,
  columnId: 3,
  cardCode: 'BLB-10',
  title: 'Due card',
  assigneeUserId: 7,
  createdByUserId: 3,
  registeredByUserId: 3,
  dueDate: new Date('2026-09-26T00:00:00.000Z'),
  ...over,
});

describe('DueDateReminderService', () => {
  let context: MockProxy<NotificationContextRepository>;
  let notifications: MockProxy<NotificationsRepository>;
  let emitter: MockProxy<EventEmitter2>;
  let configService: MockProxy<ConfigService>;
  let service: DueDateReminderService;

  beforeEach(() => {
    context = mock<NotificationContextRepository>();
    notifications = mock<NotificationsRepository>();
    emitter = mock<EventEmitter2>();
    configService = mock<ConfigService>();
    configService.get.mockReturnValue('Asia/Ho_Chi_Minh');
    context.findDueCardsBatch.mockResolvedValue([]);
    // board 1 có cột 1..4, cột cuối = 4
    context.findLastColumnIdByBoard.mockResolvedValue(new Map([[1, 4]]));
    notifications.findCardIdsNotifiedSince.mockResolvedValue(new Set());
    emitter.emit.mockReturnValue(true);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    service = new DueDateReminderService(
      context,
      notifications,
      emitter,
      configService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should scan [today, today+1] for due-soon in keyset batches of 500', async () => {
    await service.run('due-soon', NOW);

    expect(context.findDueCardsBatch).toHaveBeenCalledWith(
      {
        from: new Date('2026-09-26T00:00:00.000Z'),
        to: new Date('2026-09-27T00:00:00.000Z'),
      },
      0,
      DUE_CARDS_BATCH_SIZE,
    );
  });

  it('should scan [today-30, today-1] for overdue', async () => {
    await service.run('overdue', NOW);

    expect(context.findDueCardsBatch).toHaveBeenCalledWith(
      {
        from: new Date('2026-08-27T00:00:00.000Z'),
        to: new Date('2026-09-25T00:00:00.000Z'),
      },
      0,
      DUE_CARDS_BATCH_SIZE,
    );
  });

  it('should emit card.due-soon with the card snapshot and dueDate key', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([card()]);

    const summary = await service.run('due-soon', NOW);

    expect(emitter.emit).toHaveBeenCalledWith(
      NOTIFICATION_EVENTS.CARD_DUE_SOON,
      {
        card: {
          cardId: 10,
          boardId: 1,
          cardCode: 'BLB-10',
          title: 'Due card',
          columnId: 3,
          assigneeUserId: 7,
          createdByUserId: 3,
        },
        dueDate: '2026-09-26',
        daysOverdue: 0,
      },
    );
    expect(summary).toMatchObject({
      kind: 'due-soon',
      today: '2026-09-26',
      timezone: 'Asia/Ho_Chi_Minh',
      scanned: 1,
      emitted: 1,
    });
  });

  it('should skip cards in the last column of their board', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([card({ columnId: 4 })]);

    const summary = await service.run('due-soon', NOW);

    expect(emitter.emit).not.toHaveBeenCalled();
    expect(summary.skippedDone).toBe(1);
  });

  it('should skip cards whose board has no live column', async () => {
    context.findLastColumnIdByBoard.mockResolvedValue(new Map());
    context.findDueCardsBatch.mockResolvedValueOnce([card()]);

    const summary = await service.run('due-soon', NOW);

    expect(emitter.emit).not.toHaveBeenCalled();
    expect(summary.skippedDone).toBe(1);
  });

  it('should skip due-soon cards without assignee and not query idempotency for them', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([
      card({ assigneeUserId: null }),
    ]);

    const summary = await service.run('due-soon', NOW);

    expect(emitter.emit).not.toHaveBeenCalled();
    expect(summary.skippedNoRecipient).toBe(1);
    expect(notifications.findCardIdsNotifiedSince).toHaveBeenCalledWith(
      NotificationType.CARD_DUE_SOON,
      [],
      expect.any(Date),
    );
  });

  it('should still emit overdue for cards without assignee (managers decide in the resolver)', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([
      card({
        assigneeUserId: null,
        dueDate: new Date('2026-09-25T00:00:00.000Z'),
      }),
    ]);

    const summary = await service.run('overdue', NOW);

    expect(emitter.emit).toHaveBeenCalledWith(
      NOTIFICATION_EVENTS.CARD_OVERDUE,
      expect.objectContaining({ dueDate: '2026-09-25', daysOverdue: 1 }),
    );
    expect(summary.emitted).toBe(1);
  });

  it('should skip overdue cards outside the 1/4/7… reminder schedule', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([
      card({ dueDate: new Date('2026-09-23T00:00:00.000Z') }),
    ]);

    const summary = await service.run('overdue', NOW);

    expect(emitter.emit).not.toHaveBeenCalled();
    expect(summary.skippedSchedule).toBe(1);
  });

  it('should emit overdue with daysOverdue 4 on the second reminder day', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([
      card({ dueDate: new Date('2026-09-22T00:00:00.000Z') }),
    ]);

    await service.run('overdue', NOW);

    expect(emitter.emit).toHaveBeenCalledWith(
      NOTIFICATION_EVENTS.CARD_OVERDUE,
      expect.objectContaining({ daysOverdue: 4 }),
    );
  });

  it('should skip cards already notified since local midnight', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([card()]);
    notifications.findCardIdsNotifiedSince.mockResolvedValue(new Set([10]));

    const summary = await service.run('due-soon', NOW);

    expect(emitter.emit).not.toHaveBeenCalled();
    expect(summary.skippedNotified).toBe(1);
    expect(notifications.findCardIdsNotifiedSince).toHaveBeenCalledWith(
      NotificationType.CARD_DUE_SOON,
      [10],
      new Date('2026-09-25T17:00:00.000Z'),
    );
  });

  it('should page with afterId until a batch is smaller than the batch size', async () => {
    const full = Array.from({ length: DUE_CARDS_BATCH_SIZE }, (_, index) =>
      card({ id: index + 1, cardCode: `BLB-${index + 1}` }),
    );
    context.findDueCardsBatch
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([
        card({ id: 900 }),
        card({ id: 901 }),
        card({ id: 902 }),
      ]);

    const summary = await service.run('due-soon', NOW);

    expect(context.findDueCardsBatch).toHaveBeenCalledTimes(2);
    expect(context.findDueCardsBatch).toHaveBeenNthCalledWith(
      2,
      expect.any(Object),
      DUE_CARDS_BATCH_SIZE,
      DUE_CARDS_BATCH_SIZE,
    );
    expect(summary.scanned).toBe(DUE_CARDS_BATCH_SIZE + 3);
    expect(summary.emitted).toBe(DUE_CARDS_BATCH_SIZE + 3);
  });

  it('should not throw when the emitter throws (helper swallows) and still count the attempt', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    context.findDueCardsBatch.mockResolvedValueOnce([card()]);
    emitter.emit.mockImplementation(() => {
      throw new Error('boom');
    });

    const summary = await service.run('due-soon', NOW);

    expect(summary.emitted).toBe(1);
  });

  it('should take today from the system clock in the configured timezone when now is omitted', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-26T16:30:00.000Z'));
    expect((await service.run('due-soon')).today).toBe('2026-09-26');

    jest.setSystemTime(new Date('2026-09-26T17:30:00.000Z'));
    expect((await service.run('due-soon')).today).toBe('2026-09-27');
  });

  it('should still remind a card sitting in a middle "Done" column (definition limit, D22)', async () => {
    // board 2: cột position 0,1,2 → cột cuối id 23; "Done" là cột 22 ở giữa
    context.findLastColumnIdByBoard.mockResolvedValue(new Map([[2, 23]]));
    context.findDueCardsBatch.mockResolvedValueOnce([
      card({ boardId: 2, columnId: 22 }),
    ]);

    const summary = await service.run('due-soon', NOW);

    expect(summary.emitted).toBe(1);
  });

  it('should fall back to registeredByUserId for the creator snapshot', async () => {
    context.findDueCardsBatch.mockResolvedValueOnce([
      card({ createdByUserId: null, registeredByUserId: 5 }),
    ]);

    await service.run('due-soon', NOW);

    expect(emitter.emit).toHaveBeenCalledWith(
      NOTIFICATION_EVENTS.CARD_DUE_SOON,
      expect.objectContaining({
        card: expect.objectContaining({ createdByUserId: 5 }),
      }),
    );
  });
});
