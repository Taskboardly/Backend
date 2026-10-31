import { NotificationType } from '@prisma/client';
import { CardEventSnapshot } from '@modules/notifications/notification-events';
import { CardContext } from '@modules/notifications/repositories/notification-context.repository';
import {
  NotificationEmailRecord,
  NotificationRecord,
} from '@modules/notifications/repositories/notifications.repository';

export const makeNotificationRecord = (
  over: Partial<NotificationRecord> = {},
): NotificationRecord => ({
  id: 1,
  recipientUserId: 2,
  actorUserId: 1,
  type: NotificationType.CARD_ASSIGNED,
  boardId: 1,
  cardId: 1,
  commentId: null,
  invitationId: null,
  payload: {
    boardTitle: 'Taskboardly Board',
    boardCode: 'BLB',
    cardCode: 'BLB-1',
    cardTitle: 'Sample card',
    actorDisplayName: 'User',
  },
  readAt: null,
  emailSentAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  actor: { id: 1, displayName: 'User', avatar: null },
  ...over,
});

export const makeCardEventSnapshot = (
  over: Partial<CardEventSnapshot> = {},
): CardEventSnapshot => ({
  cardId: 1,
  boardId: 1,
  cardCode: 'BLB-1',
  title: 'Sample card',
  columnId: 1,
  assigneeUserId: 2,
  createdByUserId: 3,
  ...over,
});

export const makeCardContext = (
  over: Partial<CardContext> = {},
): CardContext => ({
  id: 1,
  boardId: 1,
  cardCode: 'BLB-1',
  title: 'Sample card',
  assigneeUserId: 2,
  createdByUserId: 3,
  registeredByUserId: 3,
  board: { title: 'Taskboardly Board', boardCode: 'BLB' },
  ...over,
});

export const makeNotificationEmailRecord = (
  over: Partial<NotificationEmailRecord> = {},
): NotificationEmailRecord => ({
  ...makeNotificationRecord(),
  recipient: {
    id: 2,
    email: 'owner@example.com',
    displayName: 'Owner',
    isActive: true,
    deletedAt: null,
  },
  ...over,
});
