import { Logger } from '@nestjs/common';
import type {
  EventEmitter2,
  EventEmitterModuleOptions,
} from '@nestjs/event-emitter';
import { BoardMemberRole } from '@prisma/client';

/**
 * Contract domain event cho tính năng Notification (docs/plan/notifications/README.md mục 4.2).
 * Module nghiệp vụ chỉ import file này (TypeScript thuần, không import module Nest)
 * và chỉ phát event qua `emitNotificationEvent`.
 */
export const NOTIFICATION_EVENTS = {
  CARD_ASSIGNED: 'card.assigned',
  CARD_UPDATED: 'card.updated',
  CARD_STATUS_CHANGED: 'card.status-changed',
  CARD_DUE_SOON: 'card.due-soon',
  CARD_OVERDUE: 'card.overdue',
  COMMENT_CREATED: 'comment.created',
  INVITATION_CREATED: 'invitation.created',
  INVITATION_ACCEPTED: 'invitation.accepted',
  MEMBER_ROLE_CHANGED: 'member.role-changed',
  BOARD_MEMBER_REMOVED: 'board.member-removed',
  USER_SESSION_ENDED: 'user.session-ended',
} as const;

export type NotificationEventName =
  (typeof NOTIFICATION_EVENTS)[keyof typeof NOTIFICATION_EVENTS];

/** Snapshot card mà emitter đã có trong tay (từ cardDetailSelect), không query thêm. */
export interface CardEventSnapshot {
  cardId: number;
  boardId: number;
  cardCode: string;
  title: string;
  columnId: number;
  assigneeUserId: number | null;
  /** card.createdBy?.id ?? card.registeredByUserId ?? null (cardDetailSelect không có scalar createdByUserId) */
  createdByUserId: number | null;
}

export interface FieldChange<T> {
  from: T;
  to: T;
}

export interface CardAssignedEvent {
  card: CardEventSnapshot;
  actorUserId: number;
  assigneeUserId: number;
}

export interface CardUpdatedEvent {
  /** snapshot SAU khi update */
  card: CardEventSnapshot;
  actorUserId: number;
  changes: {
    assigneeUserId?: FieldChange<number | null>;
    columnId?: FieldChange<number>;
    /** key của delta CardHistoryService.toDiffable: title, description, priority, status, assignee, issueType, milestone, startDate, dueDate, estimatedHours, actualHours */
    changedFields: string[];
  };
}

export interface CardStatusChangedEvent {
  card: CardEventSnapshot;
  actorUserId: number;
  fromColumnId: number;
  toColumnId: number;
}

/** Dùng chung cho card.due-soon và card.overdue; actor = null (hệ thống). */
export interface CardDueEvent {
  card: CardEventSnapshot;
  /** YYYY-MM-DD, lấy từ Card.dueDate (@db.Date) */
  dueDate: string;
  /** 0 với due-soon; số ngày quá hạn với overdue */
  daysOverdue: number;
}

export interface CommentCreatedEvent {
  commentId: number;
  cardId: number;
  /** lấy từ giá trị trả về của cardsService.ensureCardAccessible */
  boardId: number;
  actorUserId: number;
  /** tối đa COMMENT_EXCERPT_LENGTH (120) ký tự, đã gộp khoảng trắng, thêm "…" nếu bị cắt */
  excerpt: string;
  /** parse bằng MENTION_REGEX, đã dedupe; phần 03 bỏ qua, phần 08 xử lý */
  mentionedUserCodes: string[];
}

export interface InvitationCreatedEvent {
  invitationId: number;
  boardId: number;
  boardTitle: string;
  boardCode: string;
  inviteeUserId: number;
  invitedByUserId: number;
  role: BoardMemberRole;
  token: string;
}

export interface InvitationAcceptedEvent {
  invitationId: number;
  boardId: number;
  boardTitle: string;
  boardCode: string;
  /** người chấp nhận = actor */
  inviteeUserId: number;
  /** BoardInvitation.invitedByUserId là Int? (SetNull) → có thể null */
  invitedByUserId: number | null;
  role: BoardMemberRole;
}

export interface MemberRoleChangedEvent {
  boardId: number;
  targetUserId: number;
  actorUserId: number;
  oldRole: BoardMemberRole;
  newRole: BoardMemberRole;
}

/**
 * Admin/PM gỡ một thành viên khỏi board (`BoardsService.removeMember`). Không tạo
 * notification; gateway đẩy thẳng `board.member-removed` tới room của người bị gỡ
 * để tab đang mở board đó rời đi ngay (FE chuyển sang /403).
 */
export interface BoardMemberRemovedEvent {
  boardId: number;
  boardTitle: string;
  /** người bị gỡ */
  targetUserId: number;
  actorUserId: number;
}

export type SessionEndReason =
  | 'TOKEN_EXPIRED'
  | 'LOGGED_OUT'
  | 'PASSWORD_CHANGED';

export interface UserSessionEndedEvent {
  userId: number;
  reason: Exclude<SessionEndReason, 'TOKEN_EXPIRED'>;
}

export interface NotificationEventPayloads {
  [NOTIFICATION_EVENTS.CARD_ASSIGNED]: CardAssignedEvent;
  [NOTIFICATION_EVENTS.CARD_UPDATED]: CardUpdatedEvent;
  [NOTIFICATION_EVENTS.CARD_STATUS_CHANGED]: CardStatusChangedEvent;
  [NOTIFICATION_EVENTS.CARD_DUE_SOON]: CardDueEvent;
  [NOTIFICATION_EVENTS.CARD_OVERDUE]: CardDueEvent;
  [NOTIFICATION_EVENTS.COMMENT_CREATED]: CommentCreatedEvent;
  [NOTIFICATION_EVENTS.INVITATION_CREATED]: InvitationCreatedEvent;
  [NOTIFICATION_EVENTS.INVITATION_ACCEPTED]: InvitationAcceptedEvent;
  [NOTIFICATION_EVENTS.MEMBER_ROLE_CHANGED]: MemberRoleChangedEvent;
  [NOTIFICATION_EVENTS.BOARD_MEMBER_REMOVED]: BoardMemberRemovedEvent;
  [NOTIFICATION_EVENTS.USER_SESSION_ENDED]: UserSessionEndedEvent;
}

export const COMMENT_EXCERPT_LENGTH = 120;
/** @userCode, không bắt email (a@b.com) nhờ lookbehind; userCode thật có dạng U-000001 */
export const MENTION_REGEX = /(?<![\w@.])@([A-Za-z0-9_-]{2,32})/g;

/** Truyền vào EventEmitterModule.forRoot() ở AppModule; spec kiểm tra khớp README 4.2. */
export const NOTIFICATION_EVENT_EMITTER_OPTIONS: EventEmitterModuleOptions = {
  wildcard: false,
  delimiter: '.',
  maxListeners: 20,
  verboseMemoryLeak: true,
  ignoreErrors: true,
};

const logger = new Logger('NotificationEvents');

/**
 * Cách duy nhất module nghiệp vụ phát event. Gọi SAU khi await repository
 * trả về (ngoài $transaction). Không bao giờ ném: lỗi từ emitter/listener
 * chỉ được log để request gốc luôn thành công. Trả về kết quả của
 * EventEmitter2.emit — false = chưa có listener (bình thường ở phần 02).
 */
export function emitNotificationEvent<K extends NotificationEventName>(
  emitter: EventEmitter2,
  event: K,
  payload: NotificationEventPayloads[K],
): boolean {
  try {
    const delivered = emitter.emit(event, payload);
    if (!delivered) {
      logger.debug(`No listener registered for ${event}`);
    }
    return delivered;
  } catch (error) {
    logger.error(
      `Failed to emit ${event}`,
      error instanceof Error ? error.stack : String(error),
    );
    return false;
  }
}
