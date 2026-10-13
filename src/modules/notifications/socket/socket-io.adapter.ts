import { INestApplicationContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import { AppEnv } from '@common/enums/app-env.enum';
import { resolveCorsOrigin } from '@common/utils/cors.util';
import { SOCKET_AUTH_ERRORS } from '../notification.constants';

/**
 * `path` và `cors` đặt ở adapter (không ở decorator @WebSocketGateway) vì decorator
 * được đánh giá trước khi ConfigModule nạp .env (README D38). Gắn trong main.ts bằng
 * app.useWebSocketAdapter trước app.listen().
 */
export class SocketIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly configService: ConfigService,
  ) {
    super(app);
  }

  override createIOServer(
    port: number,
    options?: Partial<ServerOptions>,
  ): Server {
    const nodeEnv = this.configService.get<AppEnv>(
      'app.nodeEnv',
      AppEnv.Development,
    );
    const corsOrigins = this.configService.get<string[]>('app.corsOrigins', []);
    const server = super.createIOServer(port, {
      ...options,
      path: this.configService.get<string>('socket.path', '/socket.io'),
      // credentials: true bắt buộc để browser gửi cookie; vì vậy origin không bao giờ được là '*'.
      cors: {
        origin: resolveCorsOrigin(nodeEnv, corsOrigins),
        credentials: true,
      },
    }) as Server;

    // Root namespace "/" luôn tồn tại trong socket.io và không có middleware auth của gateway.
    // Từ chối mọi kết nối vào "/" để không ai giữ được kết nối chưa xác thực.
    server
      .of('/')
      .use((_socket, next) => next(new Error(SOCKET_AUTH_ERRORS.UNAUTHORIZED)));

    return server;
  }
}
