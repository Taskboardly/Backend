import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { parse as parseCookie } from 'cookie';
import type { Socket } from 'socket.io';
import { JwtPayload } from '@/types/jwt-payload.type';
import { UsersService } from '@modules/users/users.service';
import { SOCKET_AUTH_ERRORS } from '../notification.constants';

type Handshake = Socket['handshake'];

export type SocketAuthErrorCode =
  (typeof SOCKET_AUTH_ERRORS)[keyof typeof SOCKET_AUTH_ERRORS];

/** Kết quả handshake hợp lệ; lưu vào socket.data.user. exp tính bằng giây (epoch) như JWT. */
export interface WsUser {
  userId: number;
  email: string;
  exp: number;
}

/** message === code để gateway đưa thẳng vào next(new Error(code)) → FE nhận connect_error.message. */
export class WsAuthError extends Error {
  constructor(readonly code: SocketAuthErrorCode) {
    super(code);
    this.name = 'WsAuthError';
  }
}

const BEARER = /^Bearer\s+(.+)$/i;

/**
 * Xác thực handshake Socket.IO (không qua passport vì handshake không phải HTTP
 * request có req.user). Đặt trong modules/notifications/socket để không rơi vào
 * threshold coverage 90/85 của src/common (README D21).
 */
@Injectable()
export class WsAuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {}

  /** Thứ tự README 4.6: cookie accessToken → handshake.auth.token → Authorization: Bearer. */
  extractToken(handshake: Handshake): string | null {
    const cookieHeader = handshake.headers.cookie;
    if (cookieHeader) {
      const accessToken = parseCookie(cookieHeader).accessToken;
      if (accessToken) {
        return accessToken;
      }
    }

    const auth = handshake.auth as Record<string, unknown> | undefined;
    if (typeof auth?.token === 'string' && auth.token.length > 0) {
      return auth.token;
    }

    const match = handshake.headers.authorization
      ? BEARER.exec(handshake.headers.authorization)
      : null;

    return match ? match[1] : null;
  }

  async authenticate(handshake: Handshake): Promise<WsUser> {
    const token = this.extractToken(handshake);
    if (!token) {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    }

    // Đọc secret ngoài try để lỗi cấu hình không bị đổi thành UNAUTHORIZED.
    const secret = this.configService.getOrThrow<string>('jwt.accessSecret');
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret,
      });
    } catch (error) {
      // jsonwebtoken: TokenExpiredError | JsonWebTokenError | NotBeforeError (như JwtAuthGuard.handleRequest)
      const name = (error as { name?: string } | null)?.name;
      throw new WsAuthError(
        name === 'TokenExpiredError'
          ? SOCKET_AUTH_ERRORS.TOKEN_EXPIRED
          : SOCKET_AUTH_ERRORS.UNAUTHORIZED,
      );
    }

    // Token của hệ thống luôn có exp (TokenService ký với expiresIn); thiếu exp → không cho socket sống vô hạn.
    if (typeof payload.userId !== 'number' || typeof payload.exp !== 'number') {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    }

    const user = await this.usersService.findByIdForAuth(payload.userId);
    if (!user) {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.UNAUTHORIZED);
    }
    if (!user.isActive || user.deletedAt !== null) {
      throw new WsAuthError(SOCKET_AUTH_ERRORS.USER_INACTIVE);
    }

    return { userId: user.id, email: user.email, exp: payload.exp };
  }
}
