import { BoardMemberRole, NotificationType } from '@prisma/client';

/**
 * Payload là snapshot tại thời điểm sự kiện để FE render được kể cả khi
 * card/board đổi tên hay bị xóa (README 4.4). BE không sinh câu chữ.
 */
export interface BaseNotificationPayload {
  boardTitle: string;
  boardCode: string;
  /** snapshot; FE ưu tiên actor.displayName (live), fallback về đây; undefined khi actor là hệ thống */
  actorDisplayName?: string;
}

export interface CardNotificationPayload extends BaseNotificationPayload {
  cardCode: string;
  cardTitle: string;
}

export interface NotificationPayloadMap {
  CARD_ASSIGNED: CardNotificationPayload;
  CARD_UPDATED: CardNotificationPayload & { changedFields: string[] };
  CARD_STATUS_CHANGED: CardNotificationPayload & {
    fromColumn: string;
    toColumn: string;
  };
  COMMENT_MENTIONED: CardNotificationPayload & { commentExcerpt: string };
  BOARD_INVITED: BaseNotificationPayload & {
    role: BoardMemberRole;
    invitationToken: string;
  };
  INVITATION_ACCEPTED: BaseNotificationPayload & { role: BoardMemberRole };
  MEMBER_ROLE_CHANGED: BaseNotificationPayload & {
    oldRole: BoardMemberRole;
    newRole: BoardMemberRole;
  };
  CARD_DUE_SOON: CardNotificationPayload & { dueDate: string };
  CARD_OVERDUE: CardNotificationPayload & {
    dueDate: string;
    daysOverdue: number;
  };
}

export type NotificationPayload = NotificationPayloadMap[NotificationType];
