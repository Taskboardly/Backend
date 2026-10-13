import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { NotificationChannel } from '@prisma/client';
import { Queue } from 'bullmq';
import { EmailNotifier } from '../ports/email-notifier.port';
import { NotificationRecord } from '../repositories/notifications.repository';
import { NotificationPreferencesRepository } from '../repositories/notification-preferences.repository';
import {
  EMAIL_ENQUEUE_TIMEOUT_MS,
  EMAIL_IMMEDIATE_TYPES,
  NOTIFICATION_EMAIL_QUEUE,
  NOTIFICATION_JOBS,
  emailSendJobId,
  isEnabled,
} from '../notification.constants';

export interface EmailSendJobData {
  notificationId: number;
}

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`enqueue timeout after ${ms}ms`)),
      ms,
    );
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });

/**
 * Port EMAIL_NOTIFIER thật: type tức thì (EMAIL_IMMEDIATE_TYPES) → job `send`;
 * type khác để job `digest` repeatable gom. Không bao giờ throw (README mục 3).
 */
@Injectable()
export class BullEmailNotifier implements EmailNotifier {
  private readonly logger = new Logger(BullEmailNotifier.name);
  private readonly emailEnabled: boolean;
  private readonly providerConfigured: boolean;

  constructor(
    @InjectQueue(NOTIFICATION_EMAIL_QUEUE)
    private readonly queue: Queue<EmailSendJobData>,
    private readonly preferencesRepository: NotificationPreferencesRepository,
    configService: ConfigService,
  ) {
    this.emailEnabled = configService.get<boolean>(
      'notification.emailEnabled',
      true,
    );
    // BrevoEmailProvider.isConfigured là private → suy từ cùng nguồn config
    this.providerConfigured = Boolean(
      configService.get<string>('app.brevoApiKey'),
    );
    // Không có listener 'error' → BullMQ console.error mỗi lần Redis rớt; gom về logger
    this.queue.on('error', (error: Error) =>
      this.logger.error(`Queue error: ${error.message}`),
    );
  }

  async notify(notification: NotificationRecord): Promise<void> {
    try {
      if (!this.emailEnabled || !this.providerConfigured) {
        return;
      }
      if (!EMAIL_IMMEDIATE_TYPES.includes(notification.type)) {
        return; // digest lo
      }
      const rows = await this.preferencesRepository.findByUser(
        notification.recipientUserId,
      );
      if (!isEnabled(rows, notification.type, NotificationChannel.EMAIL)) {
        return;
      }
      await withTimeout(
        this.queue.add(
          NOTIFICATION_JOBS.EMAIL_SEND,
          { notificationId: notification.id },
          { jobId: emailSendJobId(notification.id) },
        ),
        EMAIL_ENQUEUE_TIMEOUT_MS,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Cannot enqueue email for notification ${notification.id}: ${detail}`,
      );
    }
  }
}
