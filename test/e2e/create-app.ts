import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { AppModule } from '@/app.module';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import { ResponseInterceptor } from '@common/interceptors/response.interceptor';
import { SocketIoAdapter } from '@modules/notifications/socket/socket-io.adapter';
import { EMAIL_PROVIDER, EmailProvider } from '@/providers/brevo.provider';
import { RedisService } from '@shared/redis/redis.service';

export const mockEmailProvider: EmailProvider = {
  sendEmail: jest.fn().mockResolvedValue(undefined),
};

const mockRedisService: Partial<RedisService> = {
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue(undefined),
  del: jest.fn().mockResolvedValue(undefined),
  ping: jest.fn().mockResolvedValue('PONG'),
};

/**
 * ThrottlerGuard là APP_GUARD `useClass` → Nest đăng ký dưới token
 * `APP_GUARD (UUID: ...)` (xem @nestjs/core/scanner.js insertProvider), nên
 * overrideGuard(ThrottlerGuard) KHÔNG có tác dụng. Override storage để mọi
 * request đều được coi là hit đầu tiên (limit 100/phút và login 5/phút không
 * làm suite e2e đỏ khi chạy dồn từ 127.0.0.1).
 */
const noopThrottlerStorage: ThrottlerStorage = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60_000,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

export async function createE2EApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(EMAIL_PROVIDER)
    .useValue(mockEmailProvider)
    .overrideProvider(RedisService)
    .useValue(mockRedisService)
    .overrideProvider(ThrottlerStorage)
    .useValue(noopThrottlerStorage)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1');
  app.enableVersioning({ type: VersioningType.URI });
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  // Envelope/filter thật như main.ts (không TimeoutInterceptor để test không phụ thuộc 30s).
  app.useGlobalFilters(app.get(HttpExceptionFilter));
  app.useGlobalInterceptors(new ResponseInterceptor());
  // Adapter production (path, cors, chặn root namespace); socket.io chỉ bắt request trên SOCKET_PATH.
  app.useWebSocketAdapter(new SocketIoAdapter(app, app.get(ConfigService)));
  await app.init();

  return app;
}
