import { mock, MockProxy } from 'jest-mock-extended';
import { BoardMemberRole, NotificationType } from '@prisma/client';
import { OVERDUE_MANAGER_ROLES } from './notification.constants';
import { RecipientsResolver } from './recipients.resolver';
import { NotificationContextRepository } from './repositories/notification-context.repository';
import { makeCardEventSnapshot } from '../../../test/factories/notification.factory';

describe('RecipientsResolver', () => {
  let context: MockProxy<NotificationContextRepository>;
  let resolver: RecipientsResolver;

  /** Mặc định: mọi id truyền vào đều là member active (role MEMBER). */
  const allActive = (_boardId: number, userIds: number[]) =>
    Promise.resolve(
      userIds.map((userId) => ({ userId, role: BoardMemberRole.MEMBER })),
    );

  beforeEach(() => {
    context = mock<NotificationContextRepository>();
    context.findActiveMembers.mockImplementation(allActive);
    resolver = new RecipientsResolver(context);
  });

  describe('resolveCardAssigned', () => {
    it('should return the assignee when they are an active member and not the actor', async () => {
      const result = await resolver.resolveCardAssigned({
        card: makeCardEventSnapshot({ boardId: 1 }),
        actorUserId: 1,
        assigneeUserId: 2,
      });

      expect(result).toEqual([2]);
      expect(context.findActiveMembers).toHaveBeenCalledWith(1, [2]);
    });

    it('should return nothing without querying when the assignee is the actor', async () => {
      const result = await resolver.resolveCardAssigned({
        card: makeCardEventSnapshot(),
        actorUserId: 2,
        assigneeUserId: 2,
      });

      expect(result).toEqual([]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });

    it('should drop the assignee when they left the board or are inactive', async () => {
      context.findActiveMembers.mockResolvedValue([]);

      const result = await resolver.resolveCardAssigned({
        card: makeCardEventSnapshot(),
        actorUserId: 1,
        assigneeUserId: 2,
      });

      expect(result).toEqual([]);
    });

    it('should keep a GUEST member', async () => {
      context.findActiveMembers.mockResolvedValue([
        { userId: 2, role: BoardMemberRole.GUEST },
      ]);

      await expect(
        resolver.resolveCardAssigned({
          card: makeCardEventSnapshot(),
          actorUserId: 1,
          assigneeUserId: 2,
        }),
      ).resolves.toEqual([2]);
    });
  });

  describe('resolveCardUpdated', () => {
    const base = (over: Record<string, unknown> = {}) => ({
      card: makeCardEventSnapshot({ assigneeUserId: 2, createdByUserId: 3 }),
      actorUserId: 1,
      changes: { changedFields: [] as string[] },
      ...over,
    });

    it('should give the new assignee CARD_ASSIGNED and the creator CARD_STATUS_CHANGED when assignee, column and title change', async () => {
      const result = await resolver.resolveCardUpdated(
        base({
          changes: {
            assigneeUserId: { from: 5, to: 2 },
            columnId: { from: 1, to: 2 },
            changedFields: ['assignee', 'status', 'title'],
          },
        }),
      );

      expect(result).toEqual({
        assigned: [2],
        othersType: 'CARD_STATUS_CHANGED',
        others: [3],
      });
      expect(context.findActiveMembers).toHaveBeenCalledTimes(1);
      expect(context.findActiveMembers).toHaveBeenCalledWith(1, [2, 3]);
    });

    it('should give the creator CARD_UPDATED when assignee and title change without a column change', async () => {
      const result = await resolver.resolveCardUpdated(
        base({
          changes: {
            assigneeUserId: { from: null, to: 2 },
            changedFields: ['assignee', 'title'],
          },
        }),
      );

      expect(result).toEqual({
        assigned: [2],
        othersType: 'CARD_UPDATED',
        others: [3],
      });
    });

    it('should give the creator CARD_UPDATED when only the assignee changes', async () => {
      const result = await resolver.resolveCardUpdated(
        base({
          changes: {
            assigneeUserId: { from: null, to: 2 },
            changedFields: ['assignee'],
          },
        }),
      );

      expect(result).toEqual({
        assigned: [2],
        othersType: 'CARD_UPDATED',
        others: [3],
      });
    });

    it('should not assign when the new assignee is the actor', async () => {
      const result = await resolver.resolveCardUpdated(
        base({
          card: makeCardEventSnapshot({
            assigneeUserId: 1,
            createdByUserId: 3,
          }),
          changes: {
            assigneeUserId: { from: 2, to: 1 },
            changedFields: ['assignee'],
          },
        }),
      );

      expect(result).toEqual({
        assigned: [],
        othersType: 'CARD_UPDATED',
        others: [3],
      });
    });

    it('should notify only the creator with CARD_UPDATED when the assignee is removed', async () => {
      const result = await resolver.resolveCardUpdated(
        base({
          card: makeCardEventSnapshot({
            assigneeUserId: null,
            createdByUserId: 3,
          }),
          changes: {
            assigneeUserId: { from: 2, to: null },
            changedFields: ['assignee'],
          },
        }),
      );

      expect(result).toEqual({
        assigned: [],
        othersType: 'CARD_UPDATED',
        others: [3],
      });
    });

    it('should produce a single CARD_ASSIGNED when the new assignee is also the creator', async () => {
      const result = await resolver.resolveCardUpdated(
        base({
          card: makeCardEventSnapshot({
            assigneeUserId: 3,
            createdByUserId: 3,
          }),
          changes: {
            assigneeUserId: { from: null, to: 3 },
            changedFields: ['assignee', 'title'],
          },
        }),
      );

      expect(result).toEqual({
        assigned: [3],
        othersType: 'CARD_UPDATED',
        others: [],
      });
    });

    it('should return no type and no recipients when nothing changed', async () => {
      const result = await resolver.resolveCardUpdated(base());

      expect(result).toEqual({ assigned: [], othersType: null, others: [] });
    });

    it('should drop the new assignee when they are not an active member', async () => {
      context.findActiveMembers.mockResolvedValue([
        { userId: 3, role: BoardMemberRole.MEMBER },
      ]);

      const result = await resolver.resolveCardUpdated(
        base({
          changes: {
            assigneeUserId: { from: null, to: 2 },
            changedFields: ['assignee'],
          },
        }),
      );

      expect(result.assigned).toEqual([]);
      expect(result.others).toEqual([3]);
    });
  });

  describe('resolveCardStatusChanged', () => {
    it('should dedupe when the assignee is also the creator', async () => {
      const result = await resolver.resolveCardStatusChanged({
        card: makeCardEventSnapshot({ assigneeUserId: 2, createdByUserId: 2 }),
        actorUserId: 1,
        fromColumnId: 1,
        toColumnId: 2,
      });

      expect(result).toEqual([2]);
      expect(context.findActiveMembers).toHaveBeenCalledWith(1, [2]);
    });

    it('should return nothing without querying when assignee and creator are null', async () => {
      const result = await resolver.resolveCardStatusChanged({
        card: makeCardEventSnapshot({
          assigneeUserId: null,
          createdByUserId: null,
        }),
        actorUserId: 1,
        fromColumnId: 1,
        toColumnId: 2,
      });

      expect(result).toEqual([]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });
  });

  describe('resolveBoardInvited', () => {
    const event = {
      invitationId: 1,
      boardId: 1,
      boardTitle: 'B',
      boardCode: 'B',
      inviteeUserId: 2,
      invitedByUserId: 1,
      role: BoardMemberRole.MEMBER,
      token: 'tok',
    };

    it('should check only that the invitee is active, never board membership', async () => {
      context.findActiveUsers.mockResolvedValue([2]);

      const result = await resolver.resolveBoardInvited(event);

      expect(result).toEqual([2]);
      expect(context.findActiveUsers).toHaveBeenCalledWith([2]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });

    it('should return nothing without querying when the inviter invites themselves', async () => {
      const result = await resolver.resolveBoardInvited({
        ...event,
        inviteeUserId: 1,
      });

      expect(result).toEqual([]);
      expect(context.findActiveUsers).not.toHaveBeenCalled();
    });

    it('should drop an inactive invitee', async () => {
      context.findActiveUsers.mockResolvedValue([]);

      await expect(resolver.resolveBoardInvited(event)).resolves.toEqual([]);
    });
  });

  describe('resolveInvitationAccepted', () => {
    const event = {
      invitationId: 1,
      boardId: 1,
      boardTitle: 'B',
      boardCode: 'B',
      inviteeUserId: 2,
      invitedByUserId: 1,
      role: BoardMemberRole.MEMBER,
    };

    it('should return the inviter when still an active member', async () => {
      await expect(resolver.resolveInvitationAccepted(event)).resolves.toEqual([
        1,
      ]);
      expect(context.findActiveMembers).toHaveBeenCalledWith(1, [1]);
    });

    it('should return nothing without querying when the inviter is null', async () => {
      const result = await resolver.resolveInvitationAccepted({
        ...event,
        invitedByUserId: null,
      });

      expect(result).toEqual([]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });

    it('should return nothing when the inviter left the board', async () => {
      context.findActiveMembers.mockResolvedValue([]);

      await expect(resolver.resolveInvitationAccepted(event)).resolves.toEqual(
        [],
      );
    });

    it('should return nothing when the inviter is the invitee', async () => {
      const result = await resolver.resolveInvitationAccepted({
        ...event,
        invitedByUserId: 2,
      });

      expect(result).toEqual([]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });
  });

  describe('resolveMemberRoleChanged', () => {
    it('should return the target when a different actor changed the role', async () => {
      await expect(
        resolver.resolveMemberRoleChanged({
          boardId: 1,
          targetUserId: 2,
          actorUserId: 1,
          oldRole: BoardMemberRole.MEMBER,
          newRole: BoardMemberRole.PM,
        }),
      ).resolves.toEqual([2]);
    });

    it('should return nothing when the actor changed their own role', async () => {
      await expect(
        resolver.resolveMemberRoleChanged({
          boardId: 1,
          targetUserId: 1,
          actorUserId: 1,
          oldRole: BoardMemberRole.ADMIN,
          newRole: BoardMemberRole.PM,
        }),
      ).resolves.toEqual([]);
    });
  });

  describe('resolveBoardRecipients (phần 08)', () => {
    it('should apply the shared rules: drop actor and nulls, dedupe, keep active members only', async () => {
      context.findActiveMembers.mockResolvedValue([
        { userId: 2, role: BoardMemberRole.MEMBER },
      ]);

      const result = await resolver.resolveBoardRecipients(1, 1, [
        2,
        1,
        null,
        2,
        3,
      ]);

      expect(context.findActiveMembers).toHaveBeenCalledWith(1, [2, 3]);
      expect(result).toEqual([2]);
    });

    it('should return nothing without querying for an empty candidate set', async () => {
      await expect(
        resolver.resolveBoardRecipients(1, 1, [1, null]),
      ).resolves.toEqual([]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });
  });

  describe('resolveCardDue (phần 10, actor = hệ thống)', () => {
    it('should return the assignee for CARD_DUE_SOON', async () => {
      const result = await resolver.resolveCardDue(
        NotificationType.CARD_DUE_SOON,
        makeCardEventSnapshot({ boardId: 1, assigneeUserId: 7 }),
      );

      expect(result).toEqual([7]);
      expect(context.findActiveMembers).toHaveBeenCalledWith(1, [7]);
      expect(context.findActiveMembersByRole).not.toHaveBeenCalled();
    });

    it('should return nobody for CARD_DUE_SOON without assignee', async () => {
      const result = await resolver.resolveCardDue(
        NotificationType.CARD_DUE_SOON,
        makeCardEventSnapshot({ assigneeUserId: null }),
      );

      expect(result).toEqual([]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });

    it('should add ADMIN/PM managers for CARD_OVERDUE (D23)', async () => {
      context.findActiveMembersByRole.mockResolvedValue([
        { userId: 8, role: BoardMemberRole.PM },
        { userId: 9, role: BoardMemberRole.ADMIN },
      ]);

      const result = await resolver.resolveCardDue(
        NotificationType.CARD_OVERDUE,
        makeCardEventSnapshot({ boardId: 1, assigneeUserId: 7 }),
      );

      expect(result).toEqual([7, 8, 9]);
      expect(context.findActiveMembersByRole).toHaveBeenCalledWith(
        1,
        OVERDUE_MANAGER_ROLES,
      );
      expect(OVERDUE_MANAGER_ROLES).toEqual([
        BoardMemberRole.ADMIN,
        BoardMemberRole.PM,
      ]);
    });

    it('should send CARD_OVERDUE to managers only when there is no assignee', async () => {
      context.findActiveMembersByRole.mockResolvedValue([
        { userId: 8, role: BoardMemberRole.PM },
      ]);

      const result = await resolver.resolveCardDue(
        NotificationType.CARD_OVERDUE,
        makeCardEventSnapshot({ assigneeUserId: null }),
      );

      expect(result).toEqual([8]);
    });

    it('should dedupe an assignee who is also a manager', async () => {
      context.findActiveMembersByRole.mockResolvedValue([
        { userId: 8, role: BoardMemberRole.PM },
      ]);

      const result = await resolver.resolveCardDue(
        NotificationType.CARD_OVERDUE,
        makeCardEventSnapshot({ assigneeUserId: 8 }),
      );

      expect(result).toEqual([8]);
    });

    it('should return nobody for CARD_OVERDUE without assignee nor managers', async () => {
      context.findActiveMembersByRole.mockResolvedValue([]);

      const result = await resolver.resolveCardDue(
        NotificationType.CARD_OVERDUE,
        makeCardEventSnapshot({ assigneeUserId: null }),
      );

      expect(result).toEqual([]);
      expect(context.findActiveMembers).not.toHaveBeenCalled();
    });
  });
});
