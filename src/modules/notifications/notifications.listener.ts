import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { NotificationType } from '@prisma/client';
import {
  CardAssignedEvent,
  CardDueEvent,
  CardStatusChangedEvent,
  CardUpdatedEvent,
  CommentCreatedEvent,
  InvitationAcceptedEvent,
  InvitationCreatedEvent,
  MemberRoleChangedEvent,
  MENTION_REGEX,
  NOTIFICATION_EVENTS,
} from './notification-events';
import { CardNotificationPayload } from './notification-payload.types';
import {
  MENTION_MAX_PER_COMMENT,
  normalizeUserCode,
} from './notification.constants';
import { NotificationsService } from './notifications.service';
import { RecipientsResolver } from './recipients.resolver';
import {
  ActorSnapshot,
  CardContext,
  NotificationContextRepository,
} from './repositories/notification-context.repository';

/** `emit()` của eventemitter2 đồng bộ → `async: true` bắt buộc để không kéo dài request gốc. */
const ON_EVENT_OPTIONS = { async: true, suppressErrors: true } as const;

interface MentionedRecipients {
  recipientIds: number[];
  /** userCode đã chuẩn hóa → displayName, chỉ của người nhận và actor (member board) */
  namesByCode: ReadonlyMap<string, string>;
}

const NO_MENTIONED_RECIPIENTS: MentionedRecipients = {
  recipientIds: [],
  namesByCode: new Map(),
};

/**
 * Nhận domain event (phần 02), lấy context, hỏi resolver rồi gọi dispatch.
 * Handler `onX` mỏng + `safely()`; logic ở `handleX` để spec gọi thẳng.
 * Không log payload event (có thể chứa excerpt/token).
 */
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger(NotificationsListener.name);

  constructor(
    private readonly context: NotificationContextRepository,
    private readonly resolver: RecipientsResolver,
    private readonly notificationsService: NotificationsService,
  ) {}

  @OnEvent(NOTIFICATION_EVENTS.CARD_ASSIGNED, ON_EVENT_OPTIONS)
  onCardAssigned(event: CardAssignedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.CARD_ASSIGNED, () =>
      this.handleCardAssigned(event),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.CARD_UPDATED, ON_EVENT_OPTIONS)
  onCardUpdated(event: CardUpdatedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.CARD_UPDATED, () =>
      this.handleCardUpdated(event),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.CARD_STATUS_CHANGED, ON_EVENT_OPTIONS)
  onCardStatusChanged(event: CardStatusChangedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.CARD_STATUS_CHANGED, () =>
      this.handleCardStatusChanged(event),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.COMMENT_CREATED, ON_EVENT_OPTIONS)
  onCommentCreated(event: CommentCreatedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.COMMENT_CREATED, () =>
      this.handleCommentCreated(event),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.INVITATION_CREATED, ON_EVENT_OPTIONS)
  onInvitationCreated(event: InvitationCreatedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.INVITATION_CREATED, () =>
      this.handleInvitationCreated(event),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.INVITATION_ACCEPTED, ON_EVENT_OPTIONS)
  onInvitationAccepted(event: InvitationAcceptedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.INVITATION_ACCEPTED, () =>
      this.handleInvitationAccepted(event),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED, ON_EVENT_OPTIONS)
  onMemberRoleChanged(event: MemberRoleChangedEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED, () =>
      this.handleMemberRoleChanged(event),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.CARD_DUE_SOON, ON_EVENT_OPTIONS)
  onCardDueSoon(event: CardDueEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.CARD_DUE_SOON, () =>
      this.handleCardDue(event, NotificationType.CARD_DUE_SOON),
    );
  }

  @OnEvent(NOTIFICATION_EVENTS.CARD_OVERDUE, ON_EVENT_OPTIONS)
  onCardOverdue(event: CardDueEvent): Promise<void> {
    return this.safely(NOTIFICATION_EVENTS.CARD_OVERDUE, () =>
      this.handleCardDue(event, NotificationType.CARD_OVERDUE),
    );
  }

  async handleCardAssigned(event: CardAssignedEvent): Promise<void> {
    const ctx = await this.context.findCardContext(event.card.cardId);
    if (!ctx) {
      return this.skip(
        NOTIFICATION_EVENTS.CARD_ASSIGNED,
        `card=${event.card.cardId} not found or board deleted`,
      );
    }
    const recipients = await this.resolver.resolveCardAssigned(event);
    if (recipients.length === 0) {
      return;
    }
    const actor = await this.context.findActorSnapshot(event.actorUserId);
    await this.notificationsService.dispatch({
      type: 'CARD_ASSIGNED',
      actorUserId: event.actorUserId,
      boardId: ctx.boardId,
      cardId: ctx.id,
      candidateUserIds: recipients,
      payload: this.cardPayload(ctx, event.card, actor),
    });
  }

  /** D02: ưu tiên CARD_ASSIGNED > CARD_STATUS_CHANGED > CARD_UPDATED, mỗi người 1 dòng. */
  async handleCardUpdated(event: CardUpdatedEvent): Promise<void> {
    const ctx = await this.context.findCardContext(event.card.cardId);
    if (!ctx) {
      return this.skip(
        NOTIFICATION_EVENTS.CARD_UPDATED,
        `card=${event.card.cardId} not found or board deleted`,
      );
    }
    const { assigned, othersType, others } =
      await this.resolver.resolveCardUpdated(event);
    if (assigned.length === 0 && others.length === 0) {
      return;
    }
    const actor = await this.context.findActorSnapshot(event.actorUserId);
    const base = this.cardPayload(ctx, event.card, actor);

    if (assigned.length > 0) {
      await this.notificationsService.dispatch({
        type: 'CARD_ASSIGNED',
        actorUserId: event.actorUserId,
        boardId: ctx.boardId,
        cardId: ctx.id,
        candidateUserIds: assigned,
        payload: base,
      });
    }

    if (
      others.length > 0 &&
      othersType === 'CARD_STATUS_CHANGED' &&
      event.changes.columnId
    ) {
      const { from, to } = event.changes.columnId;
      const titles = await this.context.findColumnTitles([from, to]);
      await this.notificationsService.dispatch({
        type: 'CARD_STATUS_CHANGED',
        actorUserId: event.actorUserId,
        boardId: ctx.boardId,
        cardId: ctx.id,
        candidateUserIds: others,
        payload: {
          ...base,
          fromColumn: this.columnTitle(titles, from),
          toColumn: this.columnTitle(titles, to),
        },
      });
    } else if (others.length > 0 && othersType === 'CARD_UPDATED') {
      await this.notificationsService.dispatch({
        type: 'CARD_UPDATED',
        actorUserId: event.actorUserId,
        boardId: ctx.boardId,
        cardId: ctx.id,
        candidateUserIds: others,
        // giữ nguyên key delta của 02 (kể cả `assignee`); người nhận CARD_ASSIGNED đã bị loại khỏi others
        payload: { ...base, changedFields: event.changes.changedFields },
      });
    }
  }

  async handleCardStatusChanged(event: CardStatusChangedEvent): Promise<void> {
    const ctx = await this.context.findCardContext(event.card.cardId);
    if (!ctx) {
      return this.skip(
        NOTIFICATION_EVENTS.CARD_STATUS_CHANGED,
        `card=${event.card.cardId} not found or board deleted`,
      );
    }
    const recipients = await this.resolver.resolveCardStatusChanged(event);
    if (recipients.length === 0) {
      return;
    }
    const [actor, titles] = await Promise.all([
      this.context.findActorSnapshot(event.actorUserId),
      // dùng fromColumnId/toColumnId, KHÔNG dùng event.card.columnId (02 ghi snapshot = toColumnId)
      this.context.findColumnTitles([event.fromColumnId, event.toColumnId]),
    ]);
    await this.notificationsService.dispatch({
      type: 'CARD_STATUS_CHANGED',
      actorUserId: event.actorUserId,
      boardId: ctx.boardId,
      cardId: ctx.id,
      candidateUserIds: recipients,
      payload: {
        ...this.cardPayload(ctx, event.card, actor),
        fromColumn: this.columnTitle(titles, event.fromColumnId),
        toColumn: this.columnTitle(titles, event.toColumnId),
      },
    });
  }

  /**
   * Comment chỉ tạo COMMENT_MENTIONED cho người được @userCode (D53: CARD_COMMENTED đã bỏ).
   * Không mention → không có thông báo nào.
   */
  async handleCommentCreated(event: CommentCreatedEvent): Promise<void> {
    if (event.mentionedUserCodes.length === 0) {
      return;
    }
    const ctx = await this.context.findCardContext(event.cardId);
    if (!ctx) {
      return this.skip(
        NOTIFICATION_EVENTS.COMMENT_CREATED,
        `card=${event.cardId} not found or board deleted`,
      );
    }
    const mentioned = await this.resolveMentionedRecipients(event, ctx.boardId);
    if (mentioned.recipientIds.length === 0) {
      return;
    }
    const actor = await this.context.findActorSnapshot(event.actorUserId);
    await this.notificationsService.dispatch({
      type: 'COMMENT_MENTIONED',
      actorUserId: event.actorUserId,
      boardId: ctx.boardId,
      cardId: ctx.id,
      commentId: event.commentId,
      candidateUserIds: mentioned.recipientIds,
      payload: {
        ...this.cardPayload(
          ctx,
          { cardCode: ctx.cardCode, title: ctx.title },
          actor,
        ),
        commentExcerpt: this.withMentionNames(
          event.excerpt,
          mentioned.namesByCode,
        ),
      },
    });
  }

  /**
   * mentionedUserCodes là danh sách THÔ từ emitter (02): có thể sai, trùng hoa/thường,
   * non-member, tự mention. Chuẩn hóa → lookup user active → rule 1–4 (loại actor,
   * member active của board — không lộ card cho người ngoài board).
   * Tên chỉ lấy của người nhận + actor nên excerpt không lộ tên người ngoài board.
   */
  private async resolveMentionedRecipients(
    event: CommentCreatedEvent,
    boardId: number,
  ): Promise<MentionedRecipients> {
    if (event.mentionedUserCodes.length === 0) {
      return NO_MENTIONED_RECIPIENTS;
    }
    try {
      const codes = [
        ...new Set(event.mentionedUserCodes.map(normalizeUserCode)),
      ].slice(0, MENTION_MAX_PER_COMMENT);
      const users = await this.context.findActiveUsersByUserCodes(codes);
      if (users.length === 0) {
        return NO_MENTIONED_RECIPIENTS;
      }
      const recipientIds = await this.resolver.resolveBoardRecipients(
        boardId,
        event.actorUserId,
        users.map((user) => user.id),
      );
      const named = new Set([...recipientIds, event.actorUserId]);
      const namesByCode = new Map<string, string>();
      for (const user of users) {
        if (user.userCode && named.has(user.id)) {
          namesByCode.set(normalizeUserCode(user.userCode), user.displayName);
        }
      }
      return { recipientIds, namesByCode };
    } catch (error) {
      // lỗi lookup mention: không throw ra request gốc, chỉ log
      this.logger.error(
        `resolveMentionedRecipients failed for comment ${event.commentId}`,
        error instanceof Error ? error.stack : String(error),
      );
      return NO_MENTIONED_RECIPIENTS;
    }
  }

  /**
   * Email + thông báo in-app hiện excerpt nguyên văn → "@U-000002" thành "@Tên". Mã không có
   * trong map (người ngoài board, mã sai, mã bị cắt bởi "…") giữ nguyên. Tên dài hơn mã nên
   * excerpt có thể vượt COMMENT_EXCERPT_LENGTH một chút.
   */
  private withMentionNames(
    excerpt: string,
    namesByCode: ReadonlyMap<string, string>,
  ): string {
    if (namesByCode.size === 0) {
      return excerpt;
    }
    return excerpt.replace(MENTION_REGEX, (match, code: string) => {
      const name = namesByCode.get(normalizeUserCode(code));
      return name ? `@${name}` : match;
    });
  }

  /**
   * Phần 10: cron emit với snapshot card (DueDateReminderService); actor = null (hệ thống)
   * → payload không có actorDisplayName. Board xóa mềm giữa lúc quét và lúc này → bỏ.
   */
  async handleCardDue(
    event: CardDueEvent,
    type:
      | typeof NotificationType.CARD_DUE_SOON
      | typeof NotificationType.CARD_OVERDUE,
  ): Promise<void> {
    const board = await this.context.findBoardContext(event.card.boardId);
    if (!board) {
      return this.skip(
        type === NotificationType.CARD_DUE_SOON
          ? NOTIFICATION_EVENTS.CARD_DUE_SOON
          : NOTIFICATION_EVENTS.CARD_OVERDUE,
        `board=${event.card.boardId} not found or deleted`,
      );
    }
    const recipients = await this.resolver.resolveCardDue(type, event.card);
    if (recipients.length === 0) {
      return;
    }
    const base = {
      boardTitle: board.title,
      boardCode: board.boardCode,
      cardCode: event.card.cardCode,
      cardTitle: event.card.title,
      dueDate: event.dueDate,
    };
    if (type === NotificationType.CARD_DUE_SOON) {
      await this.notificationsService.dispatch({
        type: 'CARD_DUE_SOON',
        actorUserId: null,
        boardId: event.card.boardId,
        cardId: event.card.cardId,
        candidateUserIds: recipients,
        payload: base,
      });
      return;
    }
    await this.notificationsService.dispatch({
      type: 'CARD_OVERDUE',
      actorUserId: null,
      boardId: event.card.boardId,
      cardId: event.card.cardId,
      candidateUserIds: recipients,
      payload: { ...base, daysOverdue: event.daysOverdue },
    });
  }

  async handleMemberRoleChanged(event: MemberRoleChangedEvent): Promise<void> {
    const board = await this.context.findBoardContext(event.boardId);
    if (!board) {
      return this.skip(
        NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED,
        `board=${event.boardId} not found`,
      );
    }
    // rule 1 loại actor (tự đổi role mình → rỗng), rule 3 member active (target đã rời board → rỗng)
    const recipients = await this.resolver.resolveMemberRoleChanged(event);
    if (recipients.length === 0) {
      return;
    }
    const actor = await this.context.findActorSnapshot(event.actorUserId);
    await this.notificationsService.dispatch({
      type: 'MEMBER_ROLE_CHANGED',
      actorUserId: event.actorUserId,
      boardId: event.boardId,
      candidateUserIds: recipients,
      payload: {
        boardTitle: board.title,
        boardCode: board.boardCode,
        actorDisplayName: actor?.displayName,
        oldRole: event.oldRole,
        newRole: event.newRole,
      },
    });
  }

  async handleInvitationCreated(event: InvitationCreatedEvent): Promise<void> {
    const board = await this.context.findBoardContext(event.boardId);
    if (!board) {
      return this.skip(
        NOTIFICATION_EVENTS.INVITATION_CREATED,
        `board=${event.boardId} not found`,
      );
    }
    const recipients = await this.resolver.resolveBoardInvited(event);
    if (recipients.length === 0) {
      return;
    }
    const actor = await this.context.findActorSnapshot(event.invitedByUserId);
    await this.notificationsService.dispatch({
      type: 'BOARD_INVITED',
      actorUserId: event.invitedByUserId,
      boardId: event.boardId,
      invitationId: event.invitationId,
      candidateUserIds: recipients,
      payload: {
        boardTitle: event.boardTitle,
        boardCode: event.boardCode,
        role: event.role,
        invitationToken: event.token,
        actorDisplayName: actor?.displayName,
      },
    });
  }

  async handleInvitationAccepted(
    event: InvitationAcceptedEvent,
  ): Promise<void> {
    const board = await this.context.findBoardContext(event.boardId);
    if (!board) {
      return this.skip(
        NOTIFICATION_EVENTS.INVITATION_ACCEPTED,
        `board=${event.boardId} not found`,
      );
    }
    const recipients = await this.resolver.resolveInvitationAccepted(event);
    if (recipients.length === 0) {
      return;
    }
    // actor = người chấp nhận
    const actor = await this.context.findActorSnapshot(event.inviteeUserId);
    await this.notificationsService.dispatch({
      type: 'INVITATION_ACCEPTED',
      actorUserId: event.inviteeUserId,
      boardId: event.boardId,
      invitationId: event.invitationId,
      candidateUserIds: recipients,
      payload: {
        boardTitle: event.boardTitle,
        boardCode: event.boardCode,
        role: event.role,
        actorDisplayName: actor?.displayName,
      },
    });
  }

  /** cardCode/cardTitle từ snapshot event (thời điểm sự kiện); boardTitle/boardCode từ ctx. */
  private cardPayload(
    ctx: CardContext,
    card: { cardCode: string; title: string },
    actor: ActorSnapshot | null,
  ): CardNotificationPayload {
    return {
      boardTitle: ctx.board.title,
      boardCode: ctx.board.boardCode,
      cardCode: card.cardCode,
      cardTitle: card.title,
      actorDisplayName: actor?.displayName,
    };
  }

  private columnTitle(titles: Map<number, string>, columnId: number): string {
    const title = titles.get(columnId);
    if (title === undefined) {
      this.logger.warn(
        `column=${columnId} not found; payload uses empty title`,
      );
    }
    return title ?? '';
  }

  private skip(eventName: string, reason: string): void {
    this.logger.warn(`skip ${eventName}: ${reason}`);
  }

  private async safely(
    eventName: string,
    handler: () => Promise<void>,
  ): Promise<void> {
    try {
      await handler();
    } catch (error) {
      // Không log payload event (có thể chứa excerpt/token); chỉ tên event + stack.
      this.logger.error(
        `Failed to handle ${eventName}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
