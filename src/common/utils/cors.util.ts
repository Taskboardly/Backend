import { AppEnv } from '@common/enums/app-env.enum';

export type CorsOrigin = string[] | true;

/**
 * Production: chỉ danh sách CORS_ORIGINS (rỗng = chặn hết).
 * Dev/test: danh sách nếu có, không thì phản chiếu mọi origin (true).
 * Dùng chung cho HTTP (main.ts) và Socket.IO (SocketIoAdapter) để hai nơi không lệch.
 */
export const resolveCorsOrigin = (
  nodeEnv: AppEnv,
  corsOrigins: string[],
): CorsOrigin =>
  nodeEnv === AppEnv.Production
    ? corsOrigins
    : corsOrigins.length > 0
      ? corsOrigins
      : true;
