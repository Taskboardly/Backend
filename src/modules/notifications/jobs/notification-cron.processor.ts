import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import {
  NOTIFICATION_CRON_QUEUE,
  NOTIFICATION_JOBS,
} from '../notification.constants';
import {
  DueDateReminderService,
  DueRunSummary,
} from './due-date-reminder.service';
import {
  CleanupSummary,
  NotificationCleanupService,
} from './notification-cleanup.service';

/**
 * Worker queue notification-cron: due-soon, overdue, cleanup (lịch do NotificationCronScheduler upsert).
 * autorun:false + run() trong onApplicationBootstrap như processor email (D43); concurrency 1 để
 * due-soon và overdue cùng giờ chạy nối tiếp. Giá trị trả về → `returnvalue` cho Bull Board.
 */
@Injectable()
@Processor(NOTIFICATION_CRON_QUEUE, { autorun: false, concurrency: 1 })
export class NotificationCronProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(NotificationCronProcessor.name);

  constructor(
    private readonly dueDateReminder: DueDateReminderService,
    private readonly cleanup: NotificationCleanupService,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    if (!this.configService.get<boolean>('notification.workerEnabled', true)) {
      this.logger.log(
        `Worker ${NOTIFICATION_CRON_QUEUE} disabled on this instance (NOTIFICATION_WORKER_ENABLED=false)`,
      );
      return;
    }
    // run() resolve khi worker đóng → không await
    void this.worker
      .run()
      .catch((error: Error) =>
        this.logger.error(`Worker stopped: ${error.message}`),
      );
    this.logger.log(`Worker ${NOTIFICATION_CRON_QUEUE} started`);
  }

  async process(
    job: Job<Record<string, never>>,
  ): Promise<DueRunSummary | CleanupSummary | undefined> {
    switch (job.name) {
      case NOTIFICATION_JOBS.DUE_SOON:
        return this.dueDateReminder.run('due-soon');
      case NOTIFICATION_JOBS.OVERDUE:
        return this.dueDateReminder.run('overdue');
      case NOTIFICATION_JOBS.CLEANUP:
        return this.cleanup.run();
      default:
        this.logger.warn(
          `Unknown job ${job.name} (#${job.id ?? '?'}) on ${NOTIFICATION_CRON_QUEUE}`,
        );
        return undefined;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      `Job ${job?.name ?? '?'}#${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}`,
      error.stack,
    );
  }
}
