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

/** Các claim hồ sơ cần dùng; có ở cả payload ID token lẫn OpenID Connect userinfo. */
type GoogleUserInfo = {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
};

const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_HTTP_TIMEOUT_MS = 5000;

/**
 * Xác thực thông tin đăng nhập Google gửi từ FE, theo một trong hai dạng:
 * - ID token (nút GIS `renderButton`, app mobile): `OAuth2Client.verifyIdToken`
 *   kiểm tra chữ ký (JWKS của Google), `exp`, `iss` và `aud`.
 * - Access token (nút tự vẽ của FE, `google.accounts.oauth2.initTokenClient`):
 *   hỏi Google `tokeninfo` để chắc token còn hạn và được cấp cho client của mình
 *   (`aud`), rồi lấy hồ sơ qua `userinfo`.
 * Cả hai đều yêu cầu client id khớp một trong các client id đã cấu hình.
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
    const clientIds = this.requireClientIds();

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

    return this.toProfile(payload);
  }

  async verifyAccessToken(accessToken: string): Promise<GoogleProfile> {
    const clientIds = this.requireClientIds();
    let userInfo: GoogleUserInfo;

    try {
      // Access token không tự chứng minh được nó cấp cho ai: phải hỏi Google,
      // nếu không, token của một app khác cũng đăng nhập được vào đây.
      const tokenInfo = await this.client.getTokenInfo(accessToken);
      const audience = tokenInfo.azp ?? tokenInfo.aud;

      if (!clientIds.includes(audience)) {
        throw new Error(`unexpected audience ${audience}`);
      }

      userInfo = await this.fetchUserInfo(accessToken);

      if (tokenInfo.sub && userInfo.sub !== tokenInfo.sub) {
        throw new Error('userinfo subject does not match tokeninfo');
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Google access token rejected: ${detail}`);

      throw new BusinessException(
        ErrorCode.INVALID_GOOGLE_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    return this.toProfile(userInfo);
  }

  private async fetchUserInfo(accessToken: string): Promise<GoogleUserInfo> {
    const response = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(GOOGLE_HTTP_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`userinfo responded ${response.status}`);
    }

    return (await response.json()) as GoogleUserInfo;
  }

  private toProfile(payload: GoogleUserInfo | undefined): GoogleProfile {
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

  private requireClientIds(): string[] {
    const clientIds = this.getClientIds();

    if (clientIds.length === 0) {
      throw new BusinessException(
        ErrorCode.GOOGLE_AUTH_NOT_CONFIGURED,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return clientIds;
  }

  private getClientIds(): string[] {
    return this.configService.get<string[]>(ConfigKey.GOOGLE_CLIENT_IDS) ?? [];
  }
}
