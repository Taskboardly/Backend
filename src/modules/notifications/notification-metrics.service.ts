import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisAdapter } from '@socket.io/redis-adapter';
import { Queue } from 'bullmq';
import {
  NOTIFICATION_CRON_QUEUE,
  NOTIFICATION_EMAIL_QUEUE,
  QUEUE_METRICS_TIMEOUT_MS,
} from './notification.constants';
import { NotificationsGateway } from './notifications.gateway';

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  paused: number;
}

export interface NotificationMetrics {
  /** connected = socket nối vào instance NÀY (không fetchSockets xuyên cụm mỗi lần gọi) */
  sockets: { connected: number; adapter: 'memory' | 'redis' };
  worker: { enabled: boolean };
  /** null = Redis không trả lời trong QUEUE_METRICS_TIMEOUT_MS */
  queues: Record<string, QueueCounts | null>;
}

/** Phần 10: số liệu cho GET /v1/status (không PII, chỉ số đếm). */
@Injectable()
export class NotificationMetricsService {
  constructor(
    private readonly gateway: NotificationsGateway,
    @InjectQueue(NOTIFICATION_EMAIL_QUEUE) private readonly emailQueue: Queue,
    @InjectQueue(NOTIFICATION_CRON_QUEUE) private readonly cronQueue: Queue,
    private readonly configService: ConfigService,
  ) {}

  async collect(): Promise<NotificationMetrics> {
    const namespace = this.gateway.server;
    const [email, cron] = await Promise.all([
      this.counts(this.emailQueue),
      this.counts(this.cronQueue),
    ]);
    return {
      sockets: {
        connected: namespace?.sockets.size ?? 0,
        adapter:
          namespace?.adapter instanceof RedisAdapter ? 'redis' : 'memory',
      },
      worker: {
        enabled: this.configService.get<boolean>(
          'notification.workerEnabled',
          true,
        ),
      },
      queues: {
        [NOTIFICATION_EMAIL_QUEUE]: email,
        [NOTIFICATION_CRON_QUEUE]: cron,
      },
    };
  }

  private async counts(queue: Queue): Promise<QueueCounts | null> {
    // ioredis của BullMQ (maxRetriesPerRequest: null) treo vô hạn khi Redis down → phải race timeout
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), QUEUE_METRICS_TIMEOUT_MS);
      timer.unref();
    });
    try {
      const counts = await Promise.race([
        queue.getJobCounts(
          'waiting',
          'active',
          'delayed',
          'failed',
          'completed',
          'paused',
        ),
        timeout,
      ]);
      return counts === null ? null : (counts as unknown as QueueCounts);
    } catch {
      return null;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
