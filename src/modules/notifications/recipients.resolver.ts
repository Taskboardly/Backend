import { Injectable } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import {
  CardAssignedEvent,
  CardEventSnapshot,
  CardStatusChangedEvent,
  CardUpdatedEvent,
  InvitationAcceptedEvent,
  InvitationCreatedEvent,
  MemberRoleChangedEvent,
} from './notification-events';
import { OVERDUE_MANAGER_ROLES } from './notification.constants';
import { NotificationContextRepository } from './repositories/notification-context.repository';

export type CardUpdatedResolution = {
  /** người nhận CARD_ASSIGNED (0 hoặc 1 phần tử) */
  assigned: number[];
  /** CARD_STATUS_CHANGED nếu changes.columnId, else CARD_UPDATED nếu changedFields.length, else null */
  othersType: 'CARD_STATUS_CHANGED' | 'CARD_UPDATED' | null;
  others: number[];
};

/**
 * Rule người nhận README 4.3 bước 1–4 (loại actor, loại null, dedupe, chỉ member
 * active + user active, GUEST vẫn nhận). Bước 5 (preference) và 6 (tập rỗng) ở service.
 * Giữ thứ tự ứng viên (assignee → creator).
 */
@Injectable()
export class RecipientsResolver {
  constructor(private readonly context: NotificationContextRepository) {}

  resolveCardAssigned(event: CardAssignedEvent): Promise<number[]> {
    return this.activeMembers(
      event.card.boardId,
      [event.assigneeUserId],
      event.actorUserId,
    );
  }

  async resolveCardUpdated(
    event: CardUpdatedEvent,
  ): Promise<CardUpdatedResolution> {
    const { actorUserId, card, changes } = event;
    const newAssignee = changes.assigneeUserId?.to ?? null;
    const assignedCandidate =
      newAssignee !== null && newAssignee !== actorUserId ? newAssignee : null;
    const othersType: CardUpdatedResolution['othersType'] = changes.columnId
      ? 'CARD_STATUS_CHANGED'
      : changes.changedFields.length > 0
        ? 'CARD_UPDATED'
        : null;
    const othersCandidates = this.normalize(
      [card.assigneeUserId, card.createdByUserId],
      actorUserId,
    ).filter((id) => id !== assignedCandidate);

    // 1 query member cho cả hai nhóm
    const active = new Set(
      (
        await this.context.findActiveMembers(
          card.boardId,
          this.normalize([assignedCandidate, ...othersCandidates], actorUserId),
        )
      ).map((member) => member.userId),
    );

    return {
      assigned:
        assignedCandidate !== null && active.has(assignedCandidate)
          ? [assignedCandidate]
          : [],
      othersType,
      others: othersType ? othersCandidates.filter((id) => active.has(id)) : [],
    };
  }

  resolveCardStatusChanged(event: CardStatusChangedEvent): Promise<number[]> {
    return this.activeMembers(
      event.card.boardId,
      [event.card.assigneeUserId, event.card.createdByUserId],
      event.actorUserId,
    );
  }

  /** Không kiểm member (chưa là member); chỉ user active. */
  resolveBoardInvited(event: InvitationCreatedEvent): Promise<number[]> {
    const candidates = this.normalize(
      [event.inviteeUserId],
      event.invitedByUserId,
    );
    if (candidates.length === 0) {
      return Promise.resolve([]);
    }
    return this.context.findActiveUsers(candidates);
  }

  resolveInvitationAccepted(event: InvitationAcceptedEvent): Promise<number[]> {
    return this.activeMembers(
      event.boardId,
      [event.invitedByUserId],
      event.inviteeUserId,
    );
  }

  /** Phần 08 (mention, role): rule 1–4 cho một tập ứng viên bất kỳ của board. */
  resolveBoardRecipients(
    boardId: number,
    actorUserId: number | null,
    candidateUserIds: Array<number | null | undefined>,
  ): Promise<number[]> {
    return this.activeMembers(boardId, candidateUserIds, actorUserId);
  }

  /**
   * Phần 10 (cron, actor = hệ thống → không loại ai): CARD_DUE_SOON → assignee;
   * CARD_OVERDUE → assignee ∪ OVERDUE_MANAGER_ROLES (ADMIN, PM — D23). Qua rule 2–4 như mọi type.
   */
  async resolveCardDue(
    type:
      | typeof NotificationType.CARD_DUE_SOON
      | typeof NotificationType.CARD_OVERDUE,
    card: CardEventSnapshot,
  ): Promise<number[]> {
    if (type === NotificationType.CARD_DUE_SOON) {
      return this.activeMembers(card.boardId, [card.assigneeUserId], null);
    }
    const managers = await this.context.findActiveMembersByRole(
      card.boardId,
      OVERDUE_MANAGER_ROLES,
    );
    return this.activeMembers(
      card.boardId,
      [card.assigneeUserId, ...managers.map((member) => member.userId)],
      null,
    );
  }

  /** Phần 08 gọi; viết sẵn vì chỉ 1 dòng. */
  resolveMemberRoleChanged(event: MemberRoleChangedEvent): Promise<number[]> {
    return this.activeMembers(
      event.boardId,
      [event.targetUserId],
      event.actorUserId,
    );
  }

  /** Bước 1–2 README 4.3: loại null/undefined, loại actor, dedupe giữ thứ tự. */
  private normalize(
    candidates: Array<number | null | undefined>,
    actorUserId: number | null,
  ): number[] {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const id of candidates) {
      if (
        id === null ||
        id === undefined ||
        id === actorUserId ||
        seen.has(id)
      ) {
        continue;
      }
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  /** Bước 3–4: chỉ member active + user active; GUEST vẫn giữ (không lọc role). Giữ thứ tự ứng viên. */
  private async activeMembers(
    boardId: number,
    candidates: Array<number | null | undefined>,
    actorUserId: number | null,
  ): Promise<number[]> {
    const ids = this.normalize(candidates, actorUserId);
    if (ids.length === 0) {
      return [];
    }
    const active = new Set(
      (await this.context.findActiveMembers(boardId, ids)).map(
        (member) => member.userId,
      ),
    );
    return ids.filter((id) => active.has(id));
  }
}
