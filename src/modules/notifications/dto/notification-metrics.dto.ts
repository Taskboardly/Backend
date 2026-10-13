import { ApiProperty } from '@nestjs/swagger';

export class NotificationSocketMetricsDto {
  @ApiProperty({
    example: 1,
    description: 'Socket đang nối vào instance NÀY (namespace /notifications)',
  })
  connected: number;

  @ApiProperty({ enum: ['memory', 'redis'], example: 'memory' })
  adapter: 'memory' | 'redis';
}

export class NotificationWorkerMetricsDto {
  @ApiProperty({ example: true })
  enabled: boolean;
}

export class NotificationQueueCountsDto {
  @ApiProperty({ example: 0 })
  waiting: number;

  @ApiProperty({ example: 0 })
  active: number;

  @ApiProperty({ example: 3 })
  delayed: number;

  @ApiProperty({ example: 0 })
  failed: number;

  @ApiProperty({ example: 12 })
  completed: number;

  @ApiProperty({ example: 0 })
  paused: number;
}

export class NotificationMetricsDto {
  @ApiProperty({ type: NotificationSocketMetricsDto })
  sockets: NotificationSocketMetricsDto;

  @ApiProperty({ type: NotificationWorkerMetricsDto })
  worker: NotificationWorkerMetricsDto;

  @ApiProperty({
    description:
      'Số job theo queue; null khi Redis không trả lời trong QUEUE_METRICS_TIMEOUT_MS',
    type: 'object',
    additionalProperties: {
      $ref: '#/components/schemas/NotificationQueueCountsDto',
    },
    example: {
      'notification-email': {
        waiting: 0,
        active: 0,
        delayed: 1,
        failed: 0,
        completed: 12,
        paused: 0,
      },
      'notification-cron': null,
    },
  })
  queues: Record<string, NotificationQueueCountsDto | null>;
}
