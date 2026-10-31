import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { NotificationChannel } from '@prisma/client';
import { Job, Queue, UnrecoverableError } from 'bullmq';
import { getFrontendUrl } from '@common/utils/url.util';
import { EMAIL_PROVIDER, EmailProvider } from '@/providers/brevo.provider';
import {
  NotificationEmailRecord,
  NotificationsRepository,
} from '../repositories/notifications.repository';
import { NotificationPreferencesRepository } from '../repositories/notification-preferences.repository';
import {
  EmailRenderContext,
  EmailRenderInput,
  renderDigestEmail,
  renderEmail,
} from '../templates/notification-email.template';
import {
  EMAIL_DIGEST_SCHEDULER_ID,
  EMAIL_DIGEST_TYPES,
  EMAIL_DIGEST_WINDOW_HOURS,
  EMAIL_UNSUPPORTED_TYPES,
  NOTIFICATION_EMAIL_QUEUE,
  NOTIFICATION_JOBS,
  isEnabled,
} from '../notification.constants';
import { EmailSendJobData } from './bull-email-notifier';

export type SkipReason =
  | 'EMAIL_DISABLED'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'NOT_FOUND'
  | 'ALREADY_SENT'
  | 'RECIPIENT_INACTIVE'
  | 'UNSUPPORTED_TYPE'
  | 'PREFERENCE_OFF';
export type SendResult = { sent: 1 } | { skipped: SkipReason };
export type DigestResult = { users: number; sent: number; failed: number };

/**
 * Worker queue notification-email: job `send` (email tức thì) và `digest` (gom ngày).
 * autorun:false + run() trong onApplicationBootstrap là cách tách worker process bằng env
 * (D25, D43) mà không tạo entrypoint mới; worker được @nestjs/bullmq tạo ở BullRegistrar.onModuleInit.
 */
@Injectable()
@Processor(NOTIFICATION_EMAIL_QUEUE, { autorun: false, concurrency: 5 })
export class NotificationEmailProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(NotificationEmailProcessor.name);

  constructor(
    @InjectQueue(NOTIFICATION_EMAIL_QUEUE) private readonly queue: Queue,
    private readonly notificationsRepository: NotificationsRepository,
    private readonly preferencesRepository: NotificationPreferencesRepository,
    @Inject(EMAIL_PROVIDER) private readonly emailProvider: EmailProvider,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.configService.get<boolean>('notification.workerEnabled', true)) {
      this.logger.log(
        'Notification worker disabled (NOTIFICATION_WORKER_ENABLED=false); this process only enqueues.',
      );
      return;
    }
    // run() resolve khi worker đóng → không await
    void this.worker
      .run()
      .catch((error: Error) =>
        this.logger.error(`Worker stopped: ${error.message}`),
      );
    await this.upsertDigestScheduler();
    this.logger.log(
      `Notification email worker started (queue ${NOTIFICATION_EMAIL_QUEUE})`,
    );
  }

  async process(job: Job): Promise<SendResult | DigestResult> {
    switch (job.name) {
      case NOTIFICATION_JOBS.EMAIL_SEND:
        return this.handleSend(job as Job<EmailSendJobData>);
      case NOTIFICATION_JOBS.EMAIL_DIGEST:
        return this.handleDigest();
      default:
        throw new UnrecoverableError(`Unknown job name ${job.name}`); // không retry
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      `Job ${job?.name ?? '?'}#${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}`,
    );
  }

  @OnWorkerEvent('error')
  onError(error: Error): void {
    // Redis rớt: BullMQ tự reconnect, không crash
    this.logger.error(`Worker error: ${error.message}`);
  }

  /** check → gửi → mark; mọi nhánh skip return để job completed, không retry. */
  private async handleSend(job: Job<EmailSendJobData>): Promise<SendResult> {
    const disabled = this.deliverySkipReason();
    if (disabled) {
      this.logger.warn(`Skip send job ${job.id}: ${disabled}`);
      return { skipped: disabled };
    }
    const record = await this.notificationsRepository.findByIdForEmail(
      job.data.notificationId,
    );
    if (!record) return { skipped: 'NOT_FOUND' };
    if (record.emailSentAt) return { skipped: 'ALREADY_SENT' };
    if (!record.recipient.isActive || record.recipient.deletedAt) {
      return { skipped: 'RECIPIENT_INACTIVE' };
    }
    if (EMAIL_UNSUPPORTED_TYPES.includes(record.type)) {
      return { skipped: 'UNSUPPORTED_TYPE' };
    }
    // user tắt EMAIL sau khi enqueue → re-check
    const rows = await this.preferencesRepository.findByUser(
      record.recipientUserId,
    );
    if (!isEnabled(rows, record.type, NotificationChannel.EMAIL)) {
      return { skipped: 'PREFERENCE_OFF' };
    }

    const email = renderEmail(this.toRenderInput(record), this.renderContext());
    // ném BusinessException 503 → BullMQ retry
    await this.emailProvider.sendEmail(
      record.recipient.email,
      email.subject,
      email.html,
    );
    await this.markSentSafely([record.id]);
    return { sent: 1 };
  }

  /** Gom theo user, mỗi user 1 mail; user lỗi không chặn user khác; có lỗi → throw cuối để retry phần chưa gửi. */
  private async handleDigest(): Promise<DigestResult> {
    const disabled = this.deliverySkipReason();
    if (disabled) {
      this.logger.warn(`Skip digest: ${disabled}`);
      return { users: 0, sent: 0, failed: 0 };
    }
    const since = new Date(
      Date.now() - EMAIL_DIGEST_WINDOW_HOURS * 60 * 60 * 1000,
    );
    const rows = await this.notificationsRepository.findUnreadForDigest(
      since,
      EMAIL_DIGEST_TYPES,
    );
    if (rows.length === 0) {
      return { users: 0, sent: 0, failed: 0 };
    }
    const byUser = new Map<number, NotificationEmailRecord[]>();
    for (const row of rows) {
      byUser.set(row.recipientUserId, [
        ...(byUser.get(row.recipientUserId) ?? []),
        row,
      ]);
    }
    const prefs = await this.preferencesRepository.findByUsers([
      ...byUser.keys(),
    ]);

    let sent = 0;
    let failed = 0;
    for (const [userId, items] of byUser) {
      const userPrefs = prefs.filter((p) => p.userId === userId);
      const eligible = items.filter((n) =>
        isEnabled(userPrefs, n.type, NotificationChannel.EMAIL),
      );
      // user không bật EMAIL type nào → bỏ, không đánh emailSentAt
      if (eligible.length === 0) continue;
      try {
        const email = renderDigestEmail(
          eligible.map((n) => this.toRenderInput(n)),
          this.renderContext(),
        );
        await this.emailProvider.sendEmail(
          eligible[0].recipient.email,
          email.subject,
          email.html,
        );
        await this.markSentSafely(eligible.map((n) => n.id));
        sent += 1;
      } catch (error) {
        failed += 1;
        this.logger.error(
          `Digest for user ${userId} failed: ${(error as Error).message}`,
        );
      }
    }
    if (failed > 0) {
      // retry theo defaultJobOptions; phần đã gửi đã có emailSentAt
      throw new Error(`Digest failed for ${failed}/${byUser.size} users`);
    }
    return { users: byUser.size, sent, failed };
  }

  private async upsertDigestScheduler(): Promise<void> {
    const pattern = this.configService.get<string>(
      'notification.digestCron',
      '0 8 * * *',
    );
    const tz = this.configService.get<string>(
      'notification.cronTimezone',
      'Asia/Ho_Chi_Minh',
    );
    try {
      if (!this.configService.get<boolean>('notification.emailEnabled', true)) {
        await this.queue.removeJobScheduler(EMAIL_DIGEST_SCHEDULER_ID);
        return;
      }
      await this.queue.upsertJobScheduler(
        EMAIL_DIGEST_SCHEDULER_ID,
        { pattern, tz },
        { name: NOTIFICATION_JOBS.EMAIL_DIGEST, data: {} },
      );
      this.logger.log(`Digest scheduler upserted: "${pattern}" (${tz})`);
    } catch (error) {
      // cron sai / Redis chưa lên: không crash app; log để sửa env
      this.logger.error(
        `Cannot upsert digest scheduler "${pattern}": ${(error as Error).message}`,
      );
    }
  }

  /** Gửi xong mà DB lỗi thì KHÔNG throw (throw → retry → gửi đôi); chỉ log để soát tay. */
  private async markSentSafely(ids: number[]): Promise<void> {
    try {
      const count = await this.notificationsRepository.markEmailSent(ids);
      if (count !== ids.length) {
        this.logger.warn(
          `markEmailSent updated ${count}/${ids.length} rows for [${ids.join(',')}]`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Email sent but markEmailSent failed for [${ids.join(',')}]: ${(error as Error).message}`,
      );
    }
  }

  private deliverySkipReason(): SkipReason | null {
    if (!this.configService.get<boolean>('notification.emailEnabled', true)) {
      return 'EMAIL_DISABLED';
    }
    if (!this.configService.get<string>('app.brevoApiKey')) {
      return 'PROVIDER_NOT_CONFIGURED';
    }
    return null;
  }

  private renderContext(): EmailRenderContext {
    return {
      frontendUrl: getFrontendUrl(this.configService),
      appName: this.configService.get<string>(
        'app.mailSenderName',
        'Taskboardly',
      ),
    };
  }

  private toRenderInput(record: NotificationEmailRecord): EmailRenderInput {
    return {
      type: record.type,
      // Prisma.JsonValue → cast qua unknown (như toResponse của 04)
      payload: record.payload as unknown as EmailRenderInput['payload'],
      boardId: record.boardId,
      cardId: record.cardId,
      invitationId: record.invitationId,
      createdAt: record.createdAt,
    };
  }
}
