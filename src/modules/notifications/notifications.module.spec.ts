import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { mockDeep } from 'jest-mock-extended';
import { PrismaModule } from '@database/prisma/prisma.module';
import { PrismaService } from '@database/prisma/prisma.service';
import {
  appConfig,
  jwtConfig,
  notificationConfig,
  redisConfig,
  socketConfig,
  storageConfig,
} from '@config/index';
import { NOTIFICATION_EVENT_EMITTER_OPTIONS } from './notification-events';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsListener } from './notifications.listener';
import { NotificationsModule } from './notifications.module';
import { NotificationsService } from './notifications.service';
import { BullEmailNotifier } from './jobs/bull-email-notifier';
import { NotificationCronProcessor } from './jobs/notification-cron.processor';
import { NotificationEmailProcessor } from './jobs/notification-email.processor';
import { NotificationMetricsService } from './notification-metrics.service';
import {
  NOTIFICATION_CRON_QUEUE,
  NOTIFICATION_EMAIL_QUEUE,
} from './notification.constants';
import { EMAIL_NOTIFIER } from './ports/email-notifier.port';
import { NOTIFICATION_PUBLISHER } from './ports/notification-publisher.port';

/** Smoke test DI graph (pattern attachments.module.spec.ts). */
describe('NotificationsModule (wiring)', () => {
  it('should resolve the full DI graph with the gateway as publisher', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            appConfig,
            jwtConfig,
            notificationConfig,
            redisConfig,
            socketConfig,
            storageConfig,
          ],
        }),
        EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS),
        // Không init() → BullRegistrar không tạo Worker thật; queue override bằng mock.
        BullModule.forRoot({ connection: { host: '127.0.0.1', port: 1 } }),
        PrismaModule,
        NotificationsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(mockDeep<PrismaService>())
      .overrideProvider(getQueueToken(NOTIFICATION_EMAIL_QUEUE))
      .useValue({
        add: jest.fn(),
        on: jest.fn(),
        upsertJobScheduler: jest.fn(),
        removeJobScheduler: jest.fn(),
        close: jest.fn(),
      })
      .overrideProvider(getQueueToken(NOTIFICATION_CRON_QUEUE))
      .useValue({
        add: jest.fn(),
        on: jest.fn(),
        upsertJobScheduler: jest.fn(),
        getJobSchedulers: jest.fn().mockResolvedValue([]),
        removeJobScheduler: jest.fn(),
        getJobCounts: jest.fn(),
        close: jest.fn(),
      })
      .compile();

    expect(moduleRef.get(NotificationsService)).toBeInstanceOf(
      NotificationsService,
    );
    expect(moduleRef.get(NotificationsListener)).toBeInstanceOf(
      NotificationsListener,
    );
    expect(moduleRef.get(NotificationsController)).toBeInstanceOf(
      NotificationsController,
    );
    // useExisting → cùng instance với gateway (phần 05)
    expect(moduleRef.get(NOTIFICATION_PUBLISHER)).toBe(
      moduleRef.get(NotificationsGateway),
    );
    // useExisting → BullEmailNotifier (phần 08)
    expect(moduleRef.get(EMAIL_NOTIFIER)).toBeInstanceOf(BullEmailNotifier);
    expect(moduleRef.get(NotificationEmailProcessor)).toBeInstanceOf(
      NotificationEmailProcessor,
    );
    // Phần 10
    expect(moduleRef.get(NotificationCronProcessor)).toBeInstanceOf(
      NotificationCronProcessor,
    );
    expect(moduleRef.get(NotificationMetricsService)).toBeInstanceOf(
      NotificationMetricsService,
    );
  });
});
