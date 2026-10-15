import { Logger } from '@nestjs/common';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server, ServerOptions } from 'socket.io';
import { RedisService } from '@shared/redis/redis.service';
import { SocketIoAdapter } from './socket-io.adapter';

type RedisClient = ReturnType<RedisService['duplicate']>;
/** @nestjs/platform-socket.io kéo socket.io riêng (4.8.3) → kiểu Server của close() lấy từ base. */
type BaseServer = Parameters<SocketIoAdapter['close']>[0];

/**
 * Phần 10: Socket.IO adapter dùng Redis pub/sub để emit tới room xuyên instance.
 * Kế thừa SocketIoAdapter (05) để giữ path/cors từ config và chặn root namespace.
 * Không connect được Redis → connectToRedis() trả false, app giữ adapter in-memory
 * mặc định (chỉ instance hiện tại nhận emit) và log error.
 * Redis rớt giữa phiên: node-redis reconnect vô hạn + offline queue; redis-adapter vẫn
 * `super.broadcast` cục bộ nên client không mất gì ở instance mình đang nối.
 */
export class RedisIoAdapter extends SocketIoAdapter {
  private readonly logger = new Logger(RedisIoAdapter.name);
  private adapterConstructor?: ReturnType<typeof createAdapter>;
  private clients: RedisClient[] = [];

  async connectToRedis(redisService: RedisService): Promise<boolean> {
    const pubClient = redisService.duplicate();
    const subClient = redisService.duplicate();
    // redis-adapter cũng gắn handler 'error' nhưng chỉ sau khi Namespace được tạo;
    // gắn sớm để lỗi connect ban đầu không thành unhandled 'error' event.
    for (const client of [pubClient, subClient]) {
      client.on('error', (error: Error) =>
        this.logger.error(`Redis adapter client error: ${error.message}`),
      );
    }
    try {
      await Promise.all([pubClient.connect(), subClient.connect()]);
    } catch (error) {
      this.logger.error(
        'Cannot connect Redis for Socket.IO adapter, falling back to in-memory adapter',
        error instanceof Error ? error.stack : String(error),
      );
      pubClient.destroy();
      subClient.destroy();
      return false;
    }
    this.clients = [pubClient, subClient];
    this.adapterConstructor = createAdapter(pubClient, subClient);
    this.logger.log('Socket.IO Redis adapter enabled');
    return true;
  }

  /** Nest gọi một lần cho HTTP server gốc; server.adapter(fn) áp cho mọi namespace tạo sau đó. */
  override createIOServer(
    port: number,
    options?: Partial<ServerOptions>,
  ): Server {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  override async close(server: BaseServer): Promise<void> {
    await super.close(server);
    await Promise.allSettled(this.clients.map((client) => client.close()));
    this.clients = [];
  }
}
