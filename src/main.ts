// Nạp .env TRƯỚC khi import AppModule: decorator @RateLimit đọc THROTTLE_LIMIT
// lúc file controller được import, sớm hơn ConfigModule.forRoot nạp .env —
// không có dòng này thì override trong .env chỉ có tác dụng với limit toàn cục.
import 'dotenv/config';
import { ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { setupSwagger } from './config/swagger.config';
import { HttpExceptionFilter } from '@common/filters/http-exception.filter';
import { TimeoutInterceptor } from '@common/interceptors/timeout.interceptor';
import { ResponseInterceptor } from '@common/interceptors/response.interceptor';
import { FileLogger } from '@common/logger';
import { AppEnv } from '@common/enums/app-env.enum';
import { resolveCorsOrigin } from '@common/utils/cors.util';
import { SocketIoAdapter } from '@modules/notifications/socket/socket-io.adapter';
import { RedisIoAdapter } from '@modules/notifications/socket/redis-io.adapter';
import { setupBullBoard } from '@modules/notifications/jobs/bull-board.setup';
import { RedisService } from '@shared/redis/redis.service';
import {
  applyUserFileHeaders,
  mimeTypeForStoredExtension,
} from '@common/upload/upload.utils';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  const logger = app.get(FileLogger);
  app.useLogger(logger);
  app.enableShutdownHooks();

  const configService = app.get(ConfigService);
  const port = configService.get<number>('app.port', 3000);
  const apiPrefix = configService.get<string>('app.apiPrefix', 'api/v1');
  const nodeEnv = configService.get<AppEnv>('app.nodeEnv', AppEnv.Development);
  const corsOrigins = configService.get<string[]>('app.corsOrigins', []);
  const uploadDir = configService.get<string>('storage.uploadDir', 'uploads');
  const normalizedPrefix = apiPrefix.replace(/^\/+|\/+$/g, '');
  const corsOrigin = resolveCorsOrigin(nodeEnv, corsOrigins);

  // Socket.IO dùng chung HTTP server/port; path + cors đọc từ ConfigService,
  // phải gọi trước app.listen() vì gateway được gắn trong app.init().
  app.useWebSocketAdapter(new SocketIoAdapter(app, configService));

  // Phần 10: Redis adapter cho Socket.IO khi chạy nhiều instance. Phải gắn TRƯỚC
  // app.listen() vì gateway được khởi tạo lúc init; connect lỗi → giữ adapter in-memory.
  if (configService.get<boolean>('socket.redisAdapterEnabled', false)) {
    const redisIoAdapter = new RedisIoAdapter(app, configService);
    const connected = await redisIoAdapter.connectToRedis(
      app.get(RedisService),
    );
    if (connected) {
      app.useWebSocketAdapter(redisIoAdapter);
    }
  }

  // Sau reverse proxy (Caddy/ALB): tin N hop X-Forwarded-For để req.ip là IP
  // thật của client — throttler đếm theo req.ip, không bật thì mọi user chung 1 IP.
  const trustProxyHops = Number(configService.get('TRUST_PROXY_HOPS') ?? 0);
  if (trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops);
  }

  app.setGlobalPrefix(normalizedPrefix);
  app.enableVersioning({
    type: VersioningType.URI,
  });
  app.enableCors({
    origin: corsOrigin,
    credentials: true,
  });

  // helmet đăng ký TRƯỚC static assets để file trong /uploads cũng đi qua
  // các header mặc định; riêng CORP (helmet mặc định same-origin) được nới
  // lại trong setHeaders bên dưới vì avatar nạp bằng <img> từ origin FE.
  app.use(
    helmet({
      contentSecurityPolicy: nodeEnv === AppEnv.Production ? undefined : false,
    }),
  );
  app.use(compression());
  // Mặc định 100kb: không đủ cho chat AI kèm 3 file (tối đa 30.000 ký tự/file).
  app.useBodyParser('json', { limit: '1mb' });
  app.use(cookieParser());

  // Serve uploaded files (avatar, attachment local) at /uploads — outside the
  // API prefix. Header theo loại file: nosniff + CORP cross-origin cho tất cả,
  // CSP sandbox cho mọi thứ không phải ảnh bitmap/PDF (xem applyUserFileHeaders)
  // để dù có lọt file HTML/SVG cũng không chạy được script trên origin này,
  // kể cả ở dev nơi helmet tắt CSP.
  app.useStaticAssets(join(process.cwd(), uploadDir), {
    prefix: '/uploads/',
    setHeaders: (res: ServerResponse, filePath: string) => {
      applyUserFileHeaders(res, mimeTypeForStoredExtension(extname(filePath)));
    },
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(app.get(HttpExceptionFilter));
  app.useGlobalInterceptors(
    app.get(TimeoutInterceptor),
    new ResponseInterceptor(),
  );
  setupSwagger(app, {
    enabled: nodeEnv !== AppEnv.Production,
  });
  // Phải trước listen: Nest đã đăng ký handler 404 lúc init, app.use sau đó không được gọi.
  await setupBullBoard(app, {
    enabled:
      nodeEnv !== AppEnv.Production &&
      configService.get<boolean>('notification.bullBoardEnabled', false),
  });

  await app.listen(port);
  const url = await app.getUrl();
  logger.log(`Server is running at ${url}/${normalizedPrefix}`, 'Bootstrap');
}
void bootstrap();
