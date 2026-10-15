import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  NOTIFICATION_CRON_QUEUE,
  NOTIFICATION_JOBS,
  NOTIFICATION_JOB_DEFAULT_OPTIONS,
} from '../notification.constants';

/**
 * Đăng ký 3 job scheduler (due-soon, overdue cùng NOTIFICATION_DUE_CRON; cleanup theo
 * NOTIFICATION_CLEANUP_CRON) với tz cố định. upsert idempotent: nhiều instance/khởi động
 * lại vẫn chỉ 1 scheduler mỗi id; đổi pattern/tz → cập nhật, không tạo scheduler thứ hai.
 */
@Injectable()
export class NotificationCronScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationCronScheduler.name);

  constructor(
    @InjectQueue(NOTIFICATION_CRON_QUEUE) private readonly queue: Queue,
    private readonly configService: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.configService.get<boolean>('notification.workerEnabled', true)) {
      return;
    }
    // KHÔNG await: ioredis của BullMQ dùng maxRetriesPerRequest: null → Redis down thì
    // lệnh chờ vô hạn; await ở đây sẽ treo bootstrap và app không listen.
    void this.registerSchedulers().catch((error: unknown) =>
      this.logger.error(
        'Register job schedulers failed',
        error instanceof Error ? error.stack : String(error),
      ),
    );
  }

  async registerSchedulers(): Promise<void> {
    const tz = this.configService.get<string>(
      'notification.cronTimezone',
      'Asia/Ho_Chi_Minh',
    );
    const dueCron = this.configService.get<string>(
      'notification.dueCron',
      '0 8 * * *',
    );
    const cleanupCron = this.configService.get<string>(
      'notification.cleanupCron',
      '0 3 * * 0',
    );
    const definitions = [
      { id: NOTIFICATION_JOBS.DUE_SOON, pattern: dueCron },
      { id: NOTIFICATION_JOBS.OVERDUE, pattern: dueCron },
      { id: NOTIFICATION_JOBS.CLEANUP, pattern: cleanupCron },
    ];
    for (const { id, pattern } of definitions) {
      await this.queue.upsertJobScheduler(
        id,
        { pattern, tz },
        { name: id, data: {}, opts: NOTIFICATION_JOB_DEFAULT_OPTIONS },
      );
    }
    // Queue notification-cron chỉ có 3 scheduler này → xóa id lạ (đổi tên job cũ) là an toàn.
    const known = new Set<string>(
      definitions.map((definition) => definition.id),
    );
    for (const scheduler of await this.queue.getJobSchedulers()) {
      if (!known.has(scheduler.key)) {
        await this.queue.removeJobScheduler(scheduler.key);
        this.logger.warn(`Removed stale job scheduler ${scheduler.key}`);
      }
    }
    this.logger.log(
      `Job schedulers ready on ${NOTIFICATION_CRON_QUEUE}: ${definitions
        .map((definition) => `${definition.id}@${definition.pattern}`)
        .join(', ')} (${tz})`,
    );
  }
}
