import { notificationConfig, parseBoolean } from './notification.config';

describe('notification.config', () => {
  describe('parseBoolean', () => {
    it.each([
      ['true', true],
      ['TRUE', true],
      [' false ', false],
      ['', true],
      [undefined, true],
      ['maybe', false],
    ])('should parse %j', (value, expected) => {
      expect(parseBoolean(value, true)).toBe(expected);
    });
  });

  it('should expose defaults when the env is empty', () => {
    const keys = [
      'NOTIFICATION_EMAIL_ENABLED',
      'NOTIFICATION_WORKER_ENABLED',
      'NOTIFICATION_DIGEST_CRON',
      'NOTIFICATION_CRON_TIMEZONE',
      'NOTIFICATION_RETENTION_DAYS',
    ];
    const backup = keys.map((key) => [key, process.env[key]] as const);
    keys.forEach((key) => delete process.env[key]);

    const config = notificationConfig();

    expect(config).toEqual(
      expect.objectContaining({
        emailEnabled: true,
        workerEnabled: true,
        digestCron: '0 8 * * *',
        cronTimezone: 'Asia/Ho_Chi_Minh',
        retentionDays: 90,
        bullBoardEnabled: false,
      }),
    );
    backup.forEach(([key, value]) => {
      if (value !== undefined) process.env[key] = value;
    });
  });
});
