import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { JwtPayload } from '@/types/jwt-payload.type';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';

type TokenPayload = Pick<JwtPayload, 'userId' | 'email'>;

@Injectable()
export class TokenService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  signAccessToken(payload: TokenPayload): Promise<string> {
    return this.jwtService.signAsync(payload, this.getAccessTokenOptions());
  }

  signRefreshToken(payload: TokenPayload): Promise<string> {
    // `jti` ngẫu nhiên: hai refresh token ký trong cùng một giây cho cùng user
    // (login 2 lần, 2 tab refresh) sẽ khác nhau — không trùng `tokenHash` unique.
    return this.jwtService.signAsync(
      { ...payload, jti: randomUUID() },
      this.getRefreshTokenOptions(),
    );
  }

  verifyRefreshToken(token: string): Promise<JwtPayload> {
    return this.jwtService.verifyAsync<JwtPayload>(token, {
      secret: this.configService.getOrThrow<string>('jwt.refreshSecret'),
    });
  }

  hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  getTokenExpiresAt(token: string): Date {
    const decoded = this.jwtService.decode<{ exp?: number }>(token);

    if (!decoded?.exp) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    return new Date(decoded.exp * 1000);
  }

  private getAccessTokenOptions(): JwtSignOptions {
    return {
      secret: this.configService.getOrThrow<string>('jwt.accessSecret'),
      expiresIn: this.configService.getOrThrow<string>(
        'jwt.accessExpiresIn',
      ) as JwtSignOptions['expiresIn'],
    };
  }

  private getRefreshTokenOptions(): JwtSignOptions {
    return {
      secret: this.configService.getOrThrow<string>('jwt.refreshSecret'),
      expiresIn: this.configService.getOrThrow<string>(
        'jwt.refreshExpiresIn',
      ) as JwtSignOptions['expiresIn'],
    };
  }
}
