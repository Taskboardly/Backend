import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { Public } from '@common/decorators/public.decorator';
import { RateLimit } from '@common/decorators/rate-limit.decorator';
import { GoogleAuthStatus } from '@common/enums/google-auth-status.enum';
import { JwtPayload } from '@/types/jwt-payload.type';
import { VerifyAccountDto } from '@modules/users/dto/verify-account.dto';
import { VERIFY_TOKEN_TTL_MS } from '@modules/users/users.service';
import { AuthService } from './auth.service';
import {
  ApiAuthControllerDocs,
  ApiCurrentUserDocs,
  ApiForgotPasswordDocs,
  ApiGoogleLoginDocs,
  ApiLoginDocs,
  ApiLogoutDocs,
  ApiRefreshTokenDocs,
  ApiRegisterDocs,
  ApiResetPasswordDocs,
  ApiVerifyAccountDocs,
} from './decorators/auth-swagger.decorator';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

const COOKIE_MAX_AGE = 14 * 24 * 60 * 60 * 1000;

/**
 * Cookie đánh dấu trình duyệt đã đăng ký (giá trị từ AuthService.buildVerifySession).
 * Có nó thì link xác minh cấp phiên luôn; không có thì phải nhập mật khẩu.
 */
const VERIFY_SESSION_COOKIE = 'verifySession';

type AuthTokenPair = {
  accessToken: string;
  refreshToken: string;
};

/**
 * Refresh token chỉ sống trong cookie httpOnly; body trả về không bao giờ chứa
 * nó. Access token thì ngược lại: chỉ trả trong body để FE giữ trong bộ nhớ
 * và gửi qua `Authorization: Bearer`, KHÔNG set cookie — cookie accessToken
 * (SameSite=None ở prod) từng làm mọi POST đều CSRF được.
 */
const omitRefreshToken = <T extends object>(
  result: T,
): Omit<T, 'refreshToken'> => {
  const body = { ...(result as Record<string, unknown>) };
  delete body.refreshToken;
  return body as Omit<T, 'refreshToken'>;
};

const getCookieOptions = () => {
  const isProduction = process.env.NODE_ENV === 'production';

  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? ('none' as const) : ('lax' as const),
    maxAge: COOKIE_MAX_AGE,
  };
};

@ApiAuthControllerDocs()
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @ApiRegisterDocs()
  @Public()
  @RateLimit(5)
  @HttpCode(HttpStatus.CREATED)
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { user, verifySession } = await this.authService.register(dto);

    response.cookie(VERIFY_SESSION_COOKIE, verifySession, {
      ...getCookieOptions(),
      maxAge: VERIFY_TOKEN_TTL_MS,
    });

    return user;
  }

  @ApiLoginDocs()
  @Public()
  @RateLimit(5)
  @HttpCode(HttpStatus.OK)
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(dto);

    this.setAuthCookies(response, result);

    return omitRefreshToken(result);
  }

  @ApiGoogleLoginDocs()
  @Public()
  @RateLimit(10)
  @HttpCode(HttpStatus.OK)
  @Post('google')
  async loginWithGoogle(
    @Body() dto: GoogleLoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.loginWithGoogle(dto);

    // Chỉ set cookie khi đã có phiên; PENDING_VERIFICATION thì chưa đăng nhập.
    if (result.status === GoogleAuthStatus.AUTHENTICATED) {
      this.setAuthCookies(response, result);
    }

    return omitRefreshToken(result);
  }

  @ApiVerifyAccountDocs()
  @Public()
  @RateLimit(5)
  @HttpCode(HttpStatus.OK)
  @Post('verify-account')
  async verifyAccount(
    @Body() dto: VerifyAccountDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const verifySession =
      typeof request.cookies?.[VERIFY_SESSION_COOKIE] === 'string'
        ? request.cookies[VERIFY_SESSION_COOKIE]
        : undefined;
    // Xác minh xong là có phiên luôn: set cookie như login để FE vào thẳng dashboard.
    const result = await this.authService.verifyAccount(dto, { verifySession });

    this.setAuthCookies(response, result);
    response.clearCookie(VERIFY_SESSION_COOKIE, getCookieOptions());

    return omitRefreshToken(result);
  }

  @ApiForgotPasswordDocs()
  @Public()
  @RateLimit(5)
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @ApiResetPasswordDocs()
  @Public()
  @RateLimit(5)
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @ApiLogoutDocs()
  @Public()
  @HttpCode(HttpStatus.OK)
  @Delete('logout')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken =
      typeof request.cookies?.refreshToken === 'string'
        ? request.cookies.refreshToken
        : undefined;
    await this.authService.logout(refreshToken);

    this.clearAuthCookies(response);

    return { message: 'Logged out successfully' };
  }

  @ApiRefreshTokenDocs()
  @Public()
  @RateLimit(10)
  @Get('refresh_token')
  async refreshToken(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken =
      typeof request.cookies?.refreshToken === 'string'
        ? request.cookies.refreshToken
        : undefined;
    const result = await this.authService
      .refreshToken(refreshToken)
      .catch((error: unknown) => {
        // Cookie không còn dùng được (hết hạn / đã revoke / DB reset): xoá luôn
        // để FE và proxy không coi là "đang đăng nhập" nữa, tránh lặp
        // /login ↔ /dashboard với cookie chết.
        this.clearAuthCookies(response);
        throw error;
      });

    // Không có refreshToken = chỉ cấp access token (thua cuộc đua refresh giữa
    // hai tab): cookie đã mang token mới do request thắng set, không đụng vào.
    if (result.refreshToken !== undefined) {
      this.setAuthCookies(response, result as AuthTokenPair);
    }

    return omitRefreshToken(result);
  }

  @ApiCurrentUserDocs()
  @Get('me')
  me(@CurrentUser() user: JwtPayload) {
    return this.authService.me(user);
  }

  private setAuthCookies(response: Response, tokens: AuthTokenPair) {
    const cookieOptions = getCookieOptions();

    response.cookie('refreshToken', tokens.refreshToken, cookieOptions);
    // Dọn cookie accessToken còn sót từ bản cũ để trình duyệt thôi gửi kèm.
    response.clearCookie('accessToken', cookieOptions);
  }

  private clearAuthCookies(response: Response) {
    const cookieOptions = getCookieOptions();

    response.clearCookie('accessToken', cookieOptions);
    response.clearCookie('refreshToken', cookieOptions);
  }
}
