import { Logger } from '@nestjs/common';
import { mock, MockProxy } from 'jest-mock-extended';
import { BoardMemberRole, NotificationType } from '@prisma/client';
import { NotificationsListener } from './notifications.listener';
import { NotificationsService } from './notifications.service';
import { RecipientsResolver } from './recipients.resolver';
import { NotificationContextRepository } from './repositories/notification-context.repository';
import {
  makeCardContext,
  makeCardEventSnapshot,
} from '../../../test/factories/notification.factory';

describe('NotificationsListener', () => {
  let context: MockProxy<NotificationContextRepository>;
  let resolver: MockProxy<RecipientsResolver>;
  let notificationsService: MockProxy<NotificationsService>;
  let listener: NotificationsListener;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    context = mock<NotificationContextRepository>();
    resolver = mock<RecipientsResolver>();
    notificationsService = mock<NotificationsService>();
    context.findCardContext.mockResolvedValue(makeCardContext());
    context.findBoardContext.mockResolvedValue({
      id: 1,
      title: 'Taskboardly Board',
      boardCode: 'BLB',
    });
    context.findActorSnapshot.mockResolvedValue({ id: 1, displayName: 'Lan' });
    context.findColumnTitles.mockResolvedValue(
      new Map([
        [1, 'To Do'],
        [2, 'Doing'],
      ]),
    );
    notificationsService.dispatch.mockResolvedValue(undefined);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    listener = new NotificationsListener(
      context,
      resolver,
      notificationsService,
    );
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  const basePayload = {
    boardTitle: 'Taskboardly Board',
    boardCode: 'BLB',
    cardCode: 'BLB-1',
    cardTitle: 'Sample card',
    actorDisplayName: 'Lan',
  };

  describe('handleCardAssigned', () => {
    const event = {
      card: makeCardEventSnapshot(),
      actorUserId: 1,
      assigneeUserId: 2,
    };

    it('should warn and skip when the card or board is gone', async () => {
      context.findCardContext.mockResolvedValue(null);

      await listener.handleCardAssigned(event);

      expect(warnSpy).toHaveBeenCalled();
      expect(resolver.resolveCardAssigned).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should not query the actor nor dispatch when there are no recipients', async () => {
      resolver.resolveCardAssigned.mockResolvedValue([]);

      await listener.handleCardAssigned(event);

      expect(context.findActorSnapshot).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should dispatch CARD_ASSIGNED with the card payload', async () => {
      resolver.resolveCardAssigned.mockResolvedValue([2]);

      await listener.handleCardAssigned(event);

      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'CARD_ASSIGNED',
        actorUserId: 1,
        boardId: 1,
        cardId: 1,
        candidateUserIds: [2],
        payload: basePayload,
      });
    });

    it('should leave actorDisplayName undefined when the actor is not found', async () => {
      resolver.resolveCardAssigned.mockResolvedValue([2]);
      context.findActorSnapshot.mockResolvedValue(null);

      await listener.handleCardAssigned(event);

      expect(notificationsService.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: 1,
          payload: expect.objectContaining({ actorDisplayName: undefined }),
        }),
      );
    });
  });

  describe('handleCardUpdated', () => {
    const event = (changes: Record<string, unknown>) => ({
      card: makeCardEventSnapshot(),
      actorUserId: 1,
      changes: { changedFields: [] as string[], ...changes },
    });

    it('should warn and skip when the card is gone', async () => {
      context.findCardContext.mockResolvedValue(null);

      await listener.handleCardUpdated(event({}));

      expect(warnSpy).toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should do nothing when the resolver returns no recipients', async () => {
      resolver.resolveCardUpdated.mockResolvedValue({
        assigned: [],
        othersType: null,
        others: [],
      });

      await listener.handleCardUpdated(event({}));

      expect(context.findActorSnapshot).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should dispatch CARD_ASSIGNED and CARD_STATUS_CHANGED with column titles', async () => {
      resolver.resolveCardUpdated.mockResolvedValue({
        assigned: [2],
        othersType: 'CARD_STATUS_CHANGED',
        others: [3],
      });

      await listener.handleCardUpdated(
        event({
          assigneeUserId: { from: null, to: 2 },
          columnId: { from: 1, to: 2 },
          changedFields: ['assignee', 'status'],
        }),
      );

      expect(context.findColumnTitles).toHaveBeenCalledWith([1, 2]);
      expect(notificationsService.dispatch).toHaveBeenCalledTimes(2);
      expect(notificationsService.dispatch).toHaveBeenNthCalledWith(1, {
        type: 'CARD_ASSIGNED',
        actorUserId: 1,
        boardId: 1,
        cardId: 1,
        candidateUserIds: [2],
        payload: basePayload,
      });
      expect(notificationsService.dispatch).toHaveBeenNthCalledWith(2, {
        type: 'CARD_STATUS_CHANGED',
        actorUserId: 1,
        boardId: 1,
        cardId: 1,
        candidateUserIds: [3],
        payload: { ...basePayload, fromColumn: 'To Do', toColumn: 'Doing' },
      });
    });

    it('should dispatch CARD_UPDATED with the changed fields', async () => {
      resolver.resolveCardUpdated.mockResolvedValue({
        assigned: [],
        othersType: 'CARD_UPDATED',
        others: [2, 3],
      });

      await listener.handleCardUpdated(
        event({ changedFields: ['description'] }),
      );

      expect(notificationsService.dispatch).toHaveBeenCalledTimes(1);
      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'CARD_UPDATED',
        actorUserId: 1,
        boardId: 1,
        cardId: 1,
        candidateUserIds: [2, 3],
        payload: { ...basePayload, changedFields: ['description'] },
      });
    });

    it('should use an empty title and warn when a column is missing', async () => {
      resolver.resolveCardUpdated.mockResolvedValue({
        assigned: [],
        othersType: 'CARD_STATUS_CHANGED',
        others: [3],
      });
      context.findColumnTitles.mockResolvedValue(new Map([[2, 'Doing']]));

      await listener.handleCardUpdated(
        event({ columnId: { from: 1, to: 2 }, changedFields: ['status'] }),
      );

      expect(notificationsService.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            fromColumn: '',
            toColumn: 'Doing',
          }),
        }),
      );
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('handleCardStatusChanged', () => {
    const event = {
      card: makeCardEventSnapshot({ columnId: 2 }),
      actorUserId: 1,
      fromColumnId: 1,
      toColumnId: 2,
    };

    it('should skip when the card is gone', async () => {
      context.findCardContext.mockResolvedValue(null);

      await listener.handleCardStatusChanged(event);

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should not query columns nor dispatch when there are no recipients', async () => {
      resolver.resolveCardStatusChanged.mockResolvedValue([]);

      await listener.handleCardStatusChanged(event);

      expect(context.findColumnTitles).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should dispatch CARD_STATUS_CHANGED using fromColumnId/toColumnId', async () => {
      resolver.resolveCardStatusChanged.mockResolvedValue([2, 3]);

      await listener.handleCardStatusChanged(event);

      expect(context.findColumnTitles).toHaveBeenCalledWith([1, 2]);
      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'CARD_STATUS_CHANGED',
        actorUserId: 1,
        boardId: 1,
        cardId: 1,
        candidateUserIds: [2, 3],
        payload: { ...basePayload, fromColumn: 'To Do', toColumn: 'Doing' },
      });
    });
  });

  describe('handleInvitationCreated', () => {
    const event = {
      invitationId: 11,
      boardId: 1,
      boardTitle: 'Taskboardly Board',
      boardCode: 'BLB',
      inviteeUserId: 2,
      invitedByUserId: 1,
      role: BoardMemberRole.PM,
      token: 'tok',
    };

    it('should skip when the board is gone', async () => {
      context.findBoardContext.mockResolvedValue(null);

      await listener.handleInvitationCreated(event);

      expect(warnSpy).toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should dispatch BOARD_INVITED with the token and role', async () => {
      resolver.resolveBoardInvited.mockResolvedValue([2]);

      await listener.handleInvitationCreated(event);

      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'BOARD_INVITED',
        actorUserId: 1,
        boardId: 1,
        invitationId: 11,
        candidateUserIds: [2],
        payload: {
          boardTitle: 'Taskboardly Board',
          boardCode: 'BLB',
          role: BoardMemberRole.PM,
          invitationToken: 'tok',
          actorDisplayName: 'Lan',
        },
      });
    });

    it('should not dispatch when the invitee is not eligible', async () => {
      resolver.resolveBoardInvited.mockResolvedValue([]);

      await listener.handleInvitationCreated(event);

      expect(context.findActorSnapshot).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });
  });

  describe('handleInvitationAccepted', () => {
    const event = {
      invitationId: 11,
      boardId: 1,
      boardTitle: 'Taskboardly Board',
      boardCode: 'BLB',
      inviteeUserId: 2,
      invitedByUserId: 1,
      role: BoardMemberRole.MEMBER,
    };

    it('should skip when the board is gone', async () => {
      context.findBoardContext.mockResolvedValue(null);

      await listener.handleInvitationAccepted(event);

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should dispatch INVITATION_ACCEPTED with the invitee as actor', async () => {
      resolver.resolveInvitationAccepted.mockResolvedValue([1]);
      context.findActorSnapshot.mockResolvedValue({
        id: 2,
        displayName: 'Minh',
      });

      await listener.handleInvitationAccepted(event);

      expect(context.findActorSnapshot).toHaveBeenCalledWith(2);
      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'INVITATION_ACCEPTED',
        actorUserId: 2,
        boardId: 1,
        invitationId: 11,
        candidateUserIds: [1],
        payload: {
          boardTitle: 'Taskboardly Board',
          boardCode: 'BLB',
          role: BoardMemberRole.MEMBER,
          actorDisplayName: 'Minh',
        },
      });
    });

    it('should not dispatch when the inviter is not eligible', async () => {
      resolver.resolveInvitationAccepted.mockResolvedValue([]);

      await listener.handleInvitationAccepted(event);

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });
  });

  describe('handleCommentCreated (chỉ COMMENT_MENTIONED, D53)', () => {
    const event = {
      commentId: 5,
      cardId: 1,
      boardId: 1,
      actorUserId: 1,
      excerpt: 'Hello',
      mentionedUserCodes: ['u-000002', 'U-000002', 'U-000003', 'U-999999'],
    };

    beforeEach(() => {
      context.findActiveUsersByUserCodes.mockResolvedValue([
        { id: 2, userCode: 'U-000002', displayName: 'Hiếu Nguyễn' },
        { id: 3, userCode: 'U-000003', displayName: 'Lan' },
      ]);
      resolver.resolveBoardRecipients.mockResolvedValue([2, 3]);
    });

    it('should do nothing at all when the comment has no mention', async () => {
      await listener.handleCommentCreated({ ...event, mentionedUserCodes: [] });

      expect(context.findCardContext).not.toHaveBeenCalled();
      expect(context.findActiveUsersByUserCodes).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should normalize and dedupe codes, then dispatch one COMMENT_MENTIONED with the excerpt', async () => {
      await listener.handleCommentCreated(event);

      expect(context.findActiveUsersByUserCodes).toHaveBeenCalledWith([
        'U-000002',
        'U-000003',
        'U-999999',
      ]);
      expect(resolver.resolveBoardRecipients).toHaveBeenCalledWith(
        1,
        1,
        [2, 3],
      );
      expect(notificationsService.dispatch).toHaveBeenCalledTimes(1);
      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'COMMENT_MENTIONED',
        actorUserId: 1,
        boardId: 1,
        cardId: 1,
        commentId: 5,
        candidateUserIds: [2, 3],
        payload: { ...basePayload, commentExcerpt: 'Hello' },
      });
    });

    it('should replace mention codes in the excerpt with names of recipients and the actor only', async () => {
      context.findActiveUsersByUserCodes.mockResolvedValue([
        { id: 1, userCode: 'U-000001', displayName: 'Actor' },
        { id: 2, userCode: 'U-000002', displayName: 'Hiếu Nguyễn' },
        { id: 4, userCode: 'U-000004', displayName: 'Outsider' },
      ]);
      resolver.resolveBoardRecipients.mockResolvedValue([2]);

      await listener.handleCommentCreated({
        ...event,
        excerpt: '@u-000002 ê, @U-000001 và @U-000004 xem @U-999999',
        mentionedUserCodes: ['u-000002', 'U-000001', 'U-000004', 'U-999999'],
      });

      expect(notificationsService.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          candidateUserIds: [2],
          payload: {
            ...basePayload,
            commentExcerpt: '@Hiếu Nguyễn ê, @Actor và @U-000004 xem @U-999999',
          },
        }),
      );
    });

    it('should warn and skip when the card or board is gone', async () => {
      context.findCardContext.mockResolvedValue(null);

      await listener.handleCommentCreated(event);

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('comment.created'),
      );
    });

    it('should not dispatch when no mentioned user is an active member', async () => {
      resolver.resolveBoardRecipients.mockResolvedValue([]);

      await listener.handleCommentCreated(event);

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should cap the lookup at MENTION_MAX_PER_COMMENT codes', async () => {
      const codes = Array.from(
        { length: 25 },
        (_, i) => `U-${String(i + 1).padStart(6, '0')}`,
      );

      await listener.handleCommentCreated({
        ...event,
        mentionedUserCodes: codes,
      });

      expect(context.findActiveUsersByUserCodes.mock.calls[0][0]).toHaveLength(
        20,
      );
    });

    it('should log and not throw when the mention lookup fails', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      context.findActiveUsersByUserCodes.mockRejectedValue(new Error('db'));

      await expect(
        listener.handleCommentCreated(event),
      ).resolves.toBeUndefined();

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledTimes(1);
      errorSpy.mockRestore();
    });
  });

  describe('handleMemberRoleChanged (phần 08)', () => {
    const event = {
      boardId: 1,
      targetUserId: 8,
      actorUserId: 1,
      oldRole: BoardMemberRole.MEMBER,
      newRole: BoardMemberRole.PM,
    };

    it('should dispatch MEMBER_ROLE_CHANGED to the target with the role payload', async () => {
      resolver.resolveMemberRoleChanged.mockResolvedValue([8]);

      await listener.handleMemberRoleChanged(event);

      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'MEMBER_ROLE_CHANGED',
        actorUserId: 1,
        boardId: 1,
        candidateUserIds: [8],
        payload: {
          boardTitle: 'Taskboardly Board',
          boardCode: 'BLB',
          actorDisplayName: 'Lan',
          oldRole: BoardMemberRole.MEMBER,
          newRole: BoardMemberRole.PM,
        },
      });
    });

    it('should not dispatch when the resolver returns nobody', async () => {
      resolver.resolveMemberRoleChanged.mockResolvedValue([]);

      await listener.handleMemberRoleChanged(event);

      expect(context.findActorSnapshot).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should skip when the board is gone', async () => {
      context.findBoardContext.mockResolvedValue(null);

      await listener.handleMemberRoleChanged(event);

      expect(warnSpy).toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should route onMemberRoleChanged through safely', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      context.findBoardContext.mockRejectedValue(new Error('db down'));

      await expect(
        listener.onMemberRoleChanged(event),
      ).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  describe('safely', () => {
    it('should log and resolve when a handler throws', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      context.findCardContext.mockRejectedValue(new Error('db down'));

      await expect(
        listener.onCardAssigned({
          card: makeCardEventSnapshot(),
          actorUserId: 1,
          assigneeUserId: 2,
        }),
      ).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it.each([
      'onCardUpdated',
      'onCardStatusChanged',
      'onCommentCreated',
      'onInvitationCreated',
      'onInvitationAccepted',
    ] as const)('should route %s through safely', async (method) => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      context.findCardContext.mockRejectedValue(new Error('db down'));
      context.findBoardContext.mockRejectedValue(new Error('db down'));

      await expect(
        (listener[method] as (event: unknown) => Promise<void>)({}),
      ).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  describe('handleCardDue (phần 10)', () => {
    const event = {
      card: makeCardEventSnapshot({ boardId: 1, assigneeUserId: 7 }),
      dueDate: '2026-09-26',
      daysOverdue: 0,
    };

    it('should dispatch CARD_DUE_SOON with actor null and exactly the five snapshot keys', async () => {
      resolver.resolveCardDue.mockResolvedValue([7]);

      await listener.handleCardDue(event, NotificationType.CARD_DUE_SOON);

      expect(resolver.resolveCardDue).toHaveBeenCalledWith(
        NotificationType.CARD_DUE_SOON,
        event.card,
      );
      expect(notificationsService.dispatch).toHaveBeenCalledWith({
        type: 'CARD_DUE_SOON',
        actorUserId: null,
        boardId: 1,
        cardId: 1,
        candidateUserIds: [7],
        payload: {
          boardTitle: 'Taskboardly Board',
          boardCode: 'BLB',
          cardCode: 'BLB-1',
          cardTitle: 'Sample card',
          dueDate: '2026-09-26',
        },
      });
      expect(context.findActorSnapshot).not.toHaveBeenCalled();
    });

    it('should dispatch CARD_OVERDUE with daysOverdue', async () => {
      resolver.resolveCardDue.mockResolvedValue([7, 8]);

      await listener.handleCardDue(
        { ...event, dueDate: '2026-09-22', daysOverdue: 4 },
        NotificationType.CARD_OVERDUE,
      );

      expect(notificationsService.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'CARD_OVERDUE',
          actorUserId: null,
          candidateUserIds: [7, 8],
          payload: expect.objectContaining({
            dueDate: '2026-09-22',
            daysOverdue: 4,
          }),
        }),
      );
    });

    it('should warn and skip when the board is gone', async () => {
      context.findBoardContext.mockResolvedValue(null);

      await listener.handleCardDue(event, NotificationType.CARD_DUE_SOON);

      expect(resolver.resolveCardDue).not.toHaveBeenCalled();
      expect(notificationsService.dispatch).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('card.due-soon'),
      );
    });

    it('should not dispatch when nobody is left after the resolver', async () => {
      resolver.resolveCardDue.mockResolvedValue([]);

      await listener.handleCardDue(event, NotificationType.CARD_OVERDUE);

      expect(notificationsService.dispatch).not.toHaveBeenCalled();
    });

    it('should swallow resolver errors through the event wrapper and log once', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      resolver.resolveCardDue.mockRejectedValue(new Error('db down'));

      await expect(listener.onCardOverdue(event)).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalledTimes(1);
      errorSpy.mockRestore();
    });
  });
});
