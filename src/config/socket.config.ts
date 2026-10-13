import { registerAs } from '@nestjs/config';

export const socketConfig = registerAs('socket', () => ({
  /** Path của engine.io, không chịu setGlobalPrefix. FE phải dùng cùng giá trị (NEXT_PUBLIC_SOCKET_PATH). */
  path: process.env.SOCKET_PATH ?? '/socket.io',
  /** Số socket tối đa cùng lúc cho 1 user (đếm local, phần 10 mới đếm qua Redis adapter). */
  maxSocketsPerUser: Number(process.env.SOCKET_MAX_SOCKETS_PER_USER ?? 10),
  /** Phần 10 dùng; phần 05 chỉ khai báo để .env.example đủ key. */
  redisAdapterEnabled: process.env.SOCKET_REDIS_ADAPTER_ENABLED === 'true',
}));
