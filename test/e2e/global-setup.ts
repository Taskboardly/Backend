import { execSync } from 'node:child_process';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer } from 'testcontainers';

export default async function globalSetup(): Promise<void> {
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  process.env.DATABASE_URL = container.getConnectionUri();

  // D26: BullMQ nối Redis thật (không mock). e2e không chạy worker/gửi mail.
  const redis = await new GenericContainer('redis:7-alpine')
    .withExposedPorts(6379)
    .start();
  process.env.REDIS_HOST = redis.getHost();
  process.env.REDIS_PORT = String(redis.getMappedPort(6379));
  process.env.NOTIFICATION_WORKER_ENABLED = 'false';
  process.env.NOTIFICATION_EMAIL_ENABLED = 'false';
  (globalThis as Record<string, unknown>).__REDIS_CONTAINER__ = redis;

  execSync('npx prisma migrate deploy', {
    env: { ...process.env },
    stdio: 'inherit',
  });

  (globalThis as Record<string, unknown>).__POSTGRES_CONTAINER__ = container;
}
