import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CLEANUP_BATCH_PAUSE_MS,
  CLEANUP_BATCH_SIZE,
  CLEANUP_MAX_BATCHES,
} from '../notification.constants';
import { NotificationsRepository } from '../repositories/notifications.repository';

export interface CleanupSummary {
  cutoff: string;
  retentionDays: number;
  deleted: number;
  batches: number;
  /** dừng vì chạm CLEANUP_MAX_BATCHES; phần còn lại chờ lần chạy sau */
  truncated: boolean;
}

/**
 * Xóa cứng theo lô notification tạo trước cutoff (now − NOTIFICATION_RETENTION_DAYS)
 * và đã đọc hoặc đã xóa mềm (D51). Mốc theo createdAt (không theo readAt) để dòng cũ
 * được đọc hôm nay không sống thêm N ngày; chưa đọc và chưa xóa → giữ vô hạn.
 */
@Injectable()
export class NotificationCleanupService {
  private readonly logger = new Logger(NotificationCleanupService.name);

  constructor(
    private readonly notificationsRepository: NotificationsRepository,
    private readonly configService: ConfigService,
  ) {}

  async run(now: Date = new Date()): Promise<CleanupSummary> {
    const retentionDays = this.configService.get<number>(
      'notification.retentionDays',
      90,
    );
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    let deleted = 0;
    let batches = 0;
    let truncated = false;
    for (;;) {
      if (batches >= CLEANUP_MAX_BATCHES) {
        truncated = true;
        break;
      }
      const count = await this.notificationsRepository.hardDeleteReadOlderThan(
        cutoff,
        CLEANUP_BATCH_SIZE,
      );
      if (count === 0) {
        break;
      }
      deleted += count;
      batches += 1;
      if (count < CLEANUP_BATCH_SIZE) {
        break;
      }
      // nhả lock/IO giữa các lô
      await new Promise((resolve) =>
        setTimeout(resolve, CLEANUP_BATCH_PAUSE_MS),
      );
    }
    const summary: CleanupSummary = {
      cutoff: cutoff.toISOString(),
      retentionDays,
      deleted,
      batches,
      truncated,
    };
    this.logger.log(`Cleanup done: ${JSON.stringify(summary)}`);
    return summary;
  }
}
