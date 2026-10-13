import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Queue } from 'bullmq';
import { parse as parseCookie } from 'cookie';
import type { NextFunction, Request, Response } from 'express';
import {
  BULL_BOARD_ROUTE,
  NOTIFICATION_CRON_QUEUE,
  NOTIFICATION_EMAIL_QUEUE,
} from '../notification.constants';

export type TokenVerifier = (token: string) => Promise<boolean>;

/** Cùng thứ tự với handshake socket (README 4.6): cookie accessToken rồi Bearer. */
export const extractAccessToken = (req: Request): string | null => {
  const fromCookie = req.headers.cookie
    ? parseCookie(req.headers.cookie).accessToken
    : undefined;
  if (fromCookie) {
    return fromCookie;
  }
  const auth = req.headers.authorization;
  return auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : null;
};

export const createBullBoardAuthMiddleware =
  (verify: TokenVerifier) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractAccessToken(req);
    if (token && (await verify(token))) {
      next();
      return;
    }
    res.status(401).json({
      statusCode: 401,
      message: 'Login to the app in this browser first, then open Bull Board.',
    });
  };

/**
 * Bull Board (D49): mount tại /queues bằng app.use (ngoài global prefix, không qua APP_GUARD),
 * chỉ khi enabled (main.ts: NODE_ENV != production && BULL_BOARD_ENABLED). Import động để
 * image production (npm ci --omit=dev) không cần package. Bảo vệ bằng accessToken của chính app.
 */
export async function setupBullBoard(
  app: INestApplication,
  options: { enabled: boolean },
): Promise<void> {
  if (!options.enabled) {
    return;
  }
  const [{ createBullBoard }, { BullMQAdapter }, { ExpressAdapter }] =
    await Promise.all([
      import('@bull-board/api'),
      import('@bull-board/api/bullMQAdapter'),
      import('@bull-board/express'),
    ]);
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(BULL_BOARD_ROUTE);
  createBullBoard({
    queues: [NOTIFICATION_EMAIL_QUEUE, NOTIFICATION_CRON_QUEUE].map(
      (name) => new BullMQAdapter(app.get<Queue>(getQueueToken(name))),
    ),
    serverAdapter,
  });

  // JwtModule.register({}) không có secret mặc định → truyền secret mỗi lần như AuthService
  const jwtService = app.get(JwtService, { strict: false });
  const secret = app.get(ConfigService).getOrThrow<string>('jwt.accessSecret');
  const verify: TokenVerifier = async (token) => {
    try {
      await jwtService.verifyAsync(token, { secret });
      return true;
    } catch {
      return false;
    }
  };
  app.use(
    BULL_BOARD_ROUTE,
    createBullBoardAuthMiddleware(verify),
    serverAdapter.getRouter(),
  );
}
