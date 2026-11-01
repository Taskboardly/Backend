import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { BrevoEmailProvider, EMAIL_PROVIDER } from '@/providers/brevo.provider';
import { UsersModule } from '@modules/users/users.module';
import { BullEmailNotifier } from './jobs/bull-email-notifier';
import { DueDateReminderService } from './jobs/due-date-reminder.service';
import { NotificationCleanupService } from './jobs/notification-cleanup.service';
import { NotificationCronProcessor } from './jobs/notification-cron.processor';
import { NotificationCronScheduler } from './jobs/notification-cron.scheduler';
import { NotificationEmailProcessor } from './jobs/notification-email.processor';
import { NotificationPreferencesController } from './notification-preferences.controller';
import { NotificationMetricsService } from './notification-metrics.service';
import { NotificationPreferencesService } from './notification-preferences.service';
import {
  NOTIFICATION_CRON_QUEUE,
  NOTIFICATION_EMAIL_QUEUE,
  NOTIFICATION_JOB_DEFAULT_OPTIONS,
} from './notification.constants';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsListener } from './notifications.listener';
import { NotificationsService } from './notifications.service';
import { EMAIL_NOTIFIER } from './ports/email-notifier.port';
import { NOTIFICATION_PUBLISHER } from './ports/notification-publisher.port';
import { RecipientsResolver } from './recipients.resolver';
import { NotificationContextRepository } from './repositories/notification-context.repository';
import { NotificationPreferencesRepository } from './repositories/notification-preferences.repository';
import { NotificationsRepository } from './repositories/notifications.repository';
import { WsAuthService } from './socket/ws-auth.service';
import { StorageModule } from '@shared/storage/storage.module';

@Module({
  // Không import module nghiệp vụ nào (README mục 3). PrismaModule là @Global nên
  // repository inject PrismaService trực tiếp. Ngoại lệ được phép: JwtModule
  // (AuthModule không export JwtService) và UsersModule (findByIdForAuth cho WsAuthService).
  imports: [
    JwtModule.register({}),
    UsersModule,
    StorageModule,
    BullModule.registerQueue({
      name: NOTIFICATION_EMAIL_QUEUE,
      defaultJobOptions: NOTIFICATION_JOB_DEFAULT_OPTIONS,
    }),
    // Phần 10: queue cron (due-soon, overdue, cleanup)
    BullModule.registerQueue({
      name: NOTIFICATION_CRON_QUEUE,
      defaultJobOptions: NOTIFICATION_JOB_DEFAULT_OPTIONS,
    }),
  ],
  controllers: [NotificationsController, NotificationPreferencesController],
  providers: [
    NotificationsService,
    NotificationsListener,
    RecipientsResolver,
    NotificationsRepository,
    NotificationPreferencesRepository,
    NotificationContextRepository,
    WsAuthService,
    NotificationsGateway,
    // Phần 05: port socket thật; ports/noop-notification-publisher.ts giữ lại cho test/e2e override.
    { provide: NOTIFICATION_PUBLISHER, useExisting: NotificationsGateway },
    // Phần 08: queue email thật; ports/noop-email-notifier.ts giữ lại cho test override.
    NotificationPreferencesService,
    NotificationEmailProcessor,
    BullEmailNotifier,
    { provide: EMAIL_NOTIFIER, useExisting: BullEmailNotifier },
    // instance riêng như InvitationsModule/AuthModule (README 4.7)
    { provide: EMAIL_PROVIDER, useClass: BrevoEmailProvider },
    // Phần 10: cron due-date/cleanup + metric cho GET /v1/status
    DueDateReminderService,
    NotificationCleanupService,
    NotificationCronProcessor,
    NotificationCronScheduler,
    NotificationMetricsService,
  ],
  exports: [NotificationsService, NotificationMetricsService],
})
export class NotificationsModule {}
