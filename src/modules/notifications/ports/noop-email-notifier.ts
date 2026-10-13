import { Injectable, Logger } from '@nestjs/common';
import { NotificationRecord } from '../repositories/notifications.repository';
import { EmailNotifier } from './email-notifier.port';

@Injectable()
export class NoopEmailNotifier implements EmailNotifier {
  private readonly logger = new Logger(NoopEmailNotifier.name);

  notify(notification: NotificationRecord): Promise<void> {
    this.logger.debug(
      `notify notification=${notification.id} type=${notification.type}`,
    );
    return Promise.resolve();
  }
}
