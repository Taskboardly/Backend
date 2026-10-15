import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from 'redis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: ReturnType<typeof createClient>;

  constructor(configService: ConfigService) {
    this.client = createClient({
      socket: {
        host: configService.getOrThrow<string>('redis.host'),
        port: configService.getOrThrow<number>('redis.port'),
      },
    });
    this.client.on('error', (error: Error) => {
      this.logger.error(error.message, error.stack);
    });
  }

  async onModuleInit(): Promise<void> {
    if (!this.client.isOpen) {
      await this.client.connect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }

  get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    await this.client.set(key, value);
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  ping(): Promise<string> {
    return this.client.ping();
  }

  /**
   * Client mới cùng cấu hình, CHƯA connect. Dùng cho pub/sub của
   * @socket.io/redis-adapter: subscriber ở chế độ subscribe không chạy được
   * lệnh khác nên adapter cần 2 client riêng, không dùng chung client này.
   */
  duplicate(): ReturnType<typeof createClient> {
    return this.client.duplicate();
  }
}
