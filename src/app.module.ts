import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerModule } from '@nestjs/throttler';
import {
  aiConfig,
  appConfig,
  databaseConfig,
  googleConfig,
  jwtConfig,
  notificationConfig,
  redisConfig,
  socketConfig,
  storageConfig,
  validationSchema,
} from '@config/index';
import { CommonModule } from '@common/common.module';
import { DatabaseModule } from '@database/database.module';
import { AiAssistantModule } from '@modules/ai-assistant/ai-assistant.module';
import { AuthModule } from '@modules/auth/auth.module';
import { AttachmentsModule } from '@modules/attachments/attachments.module';
import { BoardsModule } from '@modules/boards/boards.module';
import { CardsModule } from '@modules/cards/cards.module';
import { ColumnsModule } from '@modules/columns/columns.module';
import { CommentsModule } from '@modules/comments/comments.module';
import { HealthModule } from '@modules/health/health.module';
import { InvitationsModule } from '@modules/invitations/invitations.module';
import { IssueTypesModule } from '@modules/issue-types/issue-types.module';
import { MeModule } from '@modules/me/me.module';
import { NotificationsModule } from '@modules/notifications/notifications.module';
import { UsersModule } from '@modules/users/users.module';
import { NOTIFICATION_EVENT_EMITTER_OPTIONS } from '@modules/notifications/notification-events';
import { VersionsModule } from '@modules/versions/versions.module';
import { AppController } from './app.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env'],
      load: [
        aiConfig,
        appConfig,
        databaseConfig,
        googleConfig,
        jwtConfig,
        notificationConfig,
        redisConfig,
        socketConfig,
        storageConfig,
      ],
      validationSchema,
      validationOptions: {
        allowUnknown: true,
        abortEarly: false,
      },
    }),
    // Rate limit mặc định 100 request / 60 giây mỗi IP. Môi trường test E2E chạy nhiều worker
    // từ cùng 1 IP vượt ngưỡng này → cho phép nới bằng env THROTTLE_LIMIT / THROTTLE_TTL_MS (không đặt = như cũ).
    ThrottlerModule.forRoot([
      {
        ttl: Number(process.env.THROTTLE_TTL_MS) || 60_000,
        limit: Number(process.env.THROTTLE_LIMIT) || 100,
      },
    ]),
    EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        // BullMQ dùng ioredis nội bộ (bundle trong bullmq 5.x), tách hẳn với node-redis của RedisService.
        connection: {
          host: configService.getOrThrow<string>('redis.host'),
          port: configService.getOrThrow<number>('redis.port'),
        },
      }),
    }),
    CommonModule,
    DatabaseModule,
    AiAssistantModule,
    AuthModule,
    AttachmentsModule,
    BoardsModule,
    CardsModule,
    ColumnsModule,
    InvitationsModule,
    CommentsModule,
    IssueTypesModule,
    MeModule,
    NotificationsModule,
    UsersModule,
    VersionsModule,
    HealthModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
