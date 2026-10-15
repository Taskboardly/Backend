import { NotificationResponseDto } from '../dto/notification-response.dto';
import { SessionEndReason } from '../notification-events';

export const NOTIFICATION_PUBLISHER = Symbol('NOTIFICATION_PUBLISHER');

/** Phần 03: no-op; phần 05 thay bằng NotificationsGateway (Socket.IO). */
export interface NotificationPublisher {
  publishNew(
    recipientUserId: number,
    notification: NotificationResponseDto,
  ): Promise<void>;
  publishUnreadCount(
    recipientUserId: number,
    unreadCount: number,
  ): Promise<void>;
  disconnectUser(userId: number, reason: SessionEndReason): Promise<void>;
}
