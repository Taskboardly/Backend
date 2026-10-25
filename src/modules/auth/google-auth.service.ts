import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { ConfigKey } from '@common/enums/config-key.enum';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import { normalizeEmail, normalizeString } from '@common/utils/string.util';

/** Phần hồ sơ Google mà luồng đăng nhập cần, lấy từ ID token đã xác thực. */
export type GoogleProfile = {
  /** `sub` – định danh ổn định của tài khoản Google. */
  googleId: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
  avatar: string | null;
};

/**
 * Xác thực Google ID token (Google Identity Services gửi từ FE).
 * `OAuth2Client.verifyIdToken` kiểm tra chữ ký (JWKS của Google), `exp`, `iss`
 * và `aud` phải khớp một trong các client id đã cấu hình.
 */
@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);
  private readonly client = new OAuth2Client();

  constructor(private readonly configService: ConfigService) {}

  isConfigured(): boolean {
    return this.getClientIds().length > 0;
  }

  async verifyIdToken(idToken: string): Promise<GoogleProfile> {
    const clientIds = this.getClientIds();

    if (clientIds.length === 0) {
      throw new BusinessException(
        ErrorCode.GOOGLE_AUTH_NOT_CONFIGURED,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    let payload: TokenPayload | undefined;

    try {
      const ticket = await this.client.verifyIdToken({
        idToken,
        audience: clientIds,
      });
      payload = ticket.getPayload();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Google ID token rejected: ${detail}`);

      throw new BusinessException(
        ErrorCode.INVALID_GOOGLE_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (!payload?.sub || !payload.email) {
      throw new BusinessException(
        ErrorCode.INVALID_GOOGLE_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const displayName = payload.name ? normalizeString(payload.name) : '';

    return {
      googleId: payload.sub,
      email: normalizeEmail(payload.email),
      emailVerified: payload.email_verified === true,
      displayName: displayName || null,
      avatar: payload.picture ?? null,
    };
  }

  private getClientIds(): string[] {
    return this.configService.get<string[]>(ConfigKey.GOOGLE_CLIENT_IDS) ?? [];
  }
}
