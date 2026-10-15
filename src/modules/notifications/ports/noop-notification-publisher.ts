import { Injectable, Logger } from '@nestjs/common';
import { NotificationResponseDto } from '../dto/notification-response.dto';
import { SessionEndReason } from '../notification-events';
import { NotificationPublisher } from './notification-publisher.port';

@Injectable()
export class NoopNotificationPublisher implements NotificationPublisher {
  private readonly logger = new Logger(NoopNotificationPublisher.name);

  publishNew(
    recipientUserId: number,
    notification: NotificationResponseDto,
  ): Promise<void> {
    // Chỉ log id, KHÔNG log payload (payload BOARD_INVITED có invitationToken).
    this.logger.debug(
      `publishNew user=${recipientUserId} notification=${notification.id} type=${notification.type}`,
    );
    return Promise.resolve();
  }

  publishUnreadCount(
    recipientUserId: number,
    unreadCount: number,
  ): Promise<void> {
    this.logger.debug(
      `publishUnreadCount user=${recipientUserId} unread=${unreadCount}`,
    );
    return Promise.resolve();
  }

  disconnectUser(userId: number, reason: SessionEndReason): Promise<void> {
    this.logger.debug(`disconnectUser user=${userId} reason=${reason}`);
    return Promise.resolve();
  }
}
