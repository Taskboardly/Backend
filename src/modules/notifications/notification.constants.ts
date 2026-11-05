import type { DefaultJobOptions } from 'bullmq';
import {
  BoardMemberRole,
  NotificationChannel,
  NotificationType,
} from '@prisma/client';

/**
 * Preference mặc định theo (type, channel) — README 4.5. Bảng
 * `notification_preferences` là override: không có dòng = giá trị ở đây.
 */
export const DEFAULT_PREFERENCES: Record<
  NotificationType,
  Record<NotificationChannel, boolean>
> = {
  CARD_ASSIGNED: { IN_APP: true, EMAIL: false },
  CARD_UPDATED: { IN_APP: true, EMAIL: false },
  CARD_STATUS_CHANGED: { IN_APP: true, EMAIL: false },
  COMMENT_MENTIONED: { IN_APP: true, EMAIL: true },
  BOARD_INVITED: { IN_APP: true, EMAIL: false },
  INVITATION_ACCEPTED: { IN_APP: true, EMAIL: false },
  MEMBER_ROLE_CHANGED: { IN_APP: true, EMAIL: false },
  CARD_DUE_SOON: { IN_APP: true, EMAIL: false },
  CARD_OVERDUE: { IN_APP: true, EMAIL: false },
};
export const EMAIL_UNSUPPORTED_TYPES: NotificationType[] = ['BOARD_INVITED'];
export const EMAIL_IMMEDIATE_TYPES: NotificationType[] = ['COMMENT_MENTIONED'];

export type PreferenceRow = { userId: number; enabled: boolean };
/** Một dòng preference đầy đủ (bảng notification_preferences). */
export type PreferenceEntry = {
  userId: number;
  type: NotificationType;
  channel: NotificationChannel;
  enabled: boolean;
};
export type PreferenceItem = Omit<PreferenceEntry, 'userId'>;

/** Merge default theo mảng dòng của MỘT user (phần 08: email send/digest, getMerged). */
export const isEnabled = (
  rows: PreferenceEntry[],
  type: NotificationType,
  channel: NotificationChannel,
): boolean =>
  rows.find((row) => row.type === type && row.channel === channel)?.enabled ??
  DEFAULT_PREFERENCES[type][channel];

/** (BOARD_INVITED, EMAIL) không tồn tại: lời mời đã có email riêng (D07). */
export const isUnsupportedPair = (
  type: NotificationType,
  channel: NotificationChannel,
): boolean =>
  channel === NotificationChannel.EMAIL &&
  EMAIL_UNSUPPORTED_TYPES.includes(type);

/** Merge override với default; dùng chung cho IN_APP (03) và EMAIL (08). */
export const isChannelEnabled = (
  row: PreferenceRow | undefined,
  type: NotificationType,
  channel: NotificationChannel,
): boolean => row?.enabled ?? DEFAULT_PREFERENCES[type][channel];

/** Số dòng mỗi lần createManyAndReturn khi fan-out lớn. */
export const DISPATCH_CHUNK_SIZE = 100;

export const SOCKET_NAMESPACE = '/notifications';
export const SOCKET_EVENTS = {
  NEW: 'notification.new',
  UNREAD_COUNT: 'notification.unread-count',
  SESSION: 'notification.session',
  /** Người nhận vừa bị gỡ khỏi board; payload { boardId, boardTitle }. */
  BOARD_MEMBER_REMOVED: 'board.member-removed',
} as const;
export const SOCKET_AUTH_ERRORS = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  USER_INACTIVE: 'USER_INACTIVE',
  TOO_MANY_CONNECTIONS: 'TOO_MANY_CONNECTIONS',
  /** Lỗi hạ tầng lúc handshake (DB down, thiếu secret) — FE thử lại sau, khác UNAUTHORIZED (D39). */
  SERVER_ERROR: 'SERVER_ERROR',
} as const;
export const userRoom = (userId: number): string => `user:${userId}`;

export const NOTIFICATION_EMAIL_QUEUE = 'notification-email';
export const NOTIFICATION_CRON_QUEUE = 'notification-cron';
export const NOTIFICATION_JOBS = {
  EMAIL_SEND: 'send',
  EMAIL_DIGEST: 'digest',
  DUE_SOON: 'due-soon',
  OVERDUE: 'overdue',
  CLEANUP: 'cleanup',
} as const;

/** README 4.8 "Job option mặc định" */
export const NOTIFICATION_JOB_DEFAULT_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 }, // 5s → 10s → 20s
  removeOnComplete: 100,
  removeOnFail: 1000,
};

export const EMAIL_DIGEST_SCHEDULER_ID = 'digest';
/** digest gom thông báo tạo trong N giờ gần nhất, chưa đọc, chưa gửi mail */
export const EMAIL_DIGEST_WINDOW_HOURS = 24;
/** giới hạn dòng trong 1 mail digest; dư thì ghi "và N thông báo khác" */
export const EMAIL_DIGEST_MAX_ITEMS = 50;
/** type đi digest = mọi type trừ EMAIL_UNSUPPORTED và EMAIL_IMMEDIATE */
export const EMAIL_DIGEST_TYPES: NotificationType[] = Object.values(
  NotificationType,
).filter(
  (type) =>
    !EMAIL_UNSUPPORTED_TYPES.includes(type) &&
    !EMAIL_IMMEDIATE_TYPES.includes(type),
);
/** queue.add() không được treo request khi Redis down (ioredis offline queue) */
export const EMAIL_ENQUEUE_TIMEOUT_MS = 2000;
/** chặn comment mention hàng loạt làm query IN quá dài */
export const MENTION_MAX_PER_COMMENT = 20;
/** 9 type × 2 channel − cặp EMAIL không hỗ trợ = 17 (README 4.5; CARD_COMMENTED đã bỏ, D53) */
export const PREFERENCE_PAIR_COUNT =
  Object.values(NotificationType).length *
    Object.values(NotificationChannel).length -
  EMAIL_UNSUPPORTED_TYPES.length;

/** BullMQ 5 cấm ':' trong custom jobId ("Custom Id cannot contain :") → dùng '-' (lệch README 4.8 `send:<id>`). */
export const emailSendJobId = (notificationId: number): string =>
  `send-${notificationId}`;
/** userCode thật luôn dạng U-000001 (buildUserCode); người dùng gõ u-000001 vẫn khớp */
export const normalizeUserCode = (code: string): string =>
  code.trim().toUpperCase();

/** Phần 10 – cron due-date (D51). due-soon: dueDate ∈ [hôm nay, hôm nay + N] theo NOTIFICATION_CRON_TIMEZONE; 0 = chỉ hôm nay. */
export const DUE_SOON_WINDOW_DAYS = 1;
/** overdue: nhắc ngày quá hạn thứ 1, 1+k, 1+2k, … (mặc định 1, 4, 7, …) */
export const OVERDUE_REMIND_EVERY_DAYS = 3;
/** overdue: ngừng nhắc khi quá hạn hơn N ngày (tránh nhắc vô hạn cho board bỏ hoang) */
export const OVERDUE_REMIND_MAX_DAYS = 30;
/**
 * D23 (đã sửa 26/09/2026): CARD_OVERDUE gửi thêm cho ADMIN và PM của board.
 * Cùng giá trị với BOARD_MANAGER_ROLES của board-access.service nhưng khai báo lại tại đây,
 * không import, để NotificationsModule không phụ thuộc file của module khác (README mục 3).
 */
export const OVERDUE_MANAGER_ROLES: BoardMemberRole[] = [
  BoardMemberRole.ADMIN,
  BoardMemberRole.PM,
];
/** keyset theo id, mỗi vòng quét tối đa N card */
export const DUE_CARDS_BATCH_SIZE = 500;
export const CLEANUP_BATCH_SIZE = 1000;
/** 200 × 1000 = 200k dòng mỗi lần chạy; phần còn lại chờ lần sau */
export const CLEANUP_MAX_BATCHES = 200;
export const CLEANUP_BATCH_PAUSE_MS = 50;
/** ioredis của BullMQ (maxRetriesPerRequest: null) treo khi Redis down → metric phải race timeout */
export const QUEUE_METRICS_TIMEOUT_MS = 1500;
/** Bull Board mount ngoài global prefix (D49) */
export const BULL_BOARD_ROUTE = '/queues';
