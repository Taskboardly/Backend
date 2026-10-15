import { registerAs } from '@nestjs/config';

export const parseBoolean = (
  value: string | undefined,
  fallback: boolean,
): boolean => {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) {
    return fallback;
  }
  return normalized === 'true';
};

/**
 * Cấu hình notification (phần 08 tạo, phần 10 dùng thêm dueCron/cleanupCron/retentionDays).
 * Worker BullMQ và API chạy cùng AppModule; tách process bằng NOTIFICATION_WORKER_ENABLED (D25).
 */
export const notificationConfig = registerAs('notification', () => ({
  emailEnabled: parseBoolean(process.env.NOTIFICATION_EMAIL_ENABLED, true),
  workerEnabled: parseBoolean(process.env.NOTIFICATION_WORKER_ENABLED, true),
  digestCron: process.env.NOTIFICATION_DIGEST_CRON?.trim() || '0 8 * * *',
  dueCron: process.env.NOTIFICATION_DUE_CRON?.trim() || '0 8 * * *',
  cleanupCron: process.env.NOTIFICATION_CLEANUP_CRON?.trim() || '0 3 * * 0',
  cronTimezone:
    process.env.NOTIFICATION_CRON_TIMEZONE?.trim() || 'Asia/Ho_Chi_Minh',
  retentionDays: Number(process.env.NOTIFICATION_RETENTION_DAYS ?? 90),
  bullBoardEnabled: parseBoolean(process.env.BULL_BOARD_ENABLED, false),
}));
