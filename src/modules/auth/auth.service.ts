import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GoogleAuthStatus } from '@common/enums/google-auth-status.enum';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import {
  comparePassword,
  generateRandomToken,
} from '@common/utils/crypto.util';
import {
  getFrontendUrl,
  getResetPasswordUrl,
  getVerificationUrl,
} from '@common/utils/url.util';
import { ConfigKey } from '@common/enums/config-key.enum';
import { JwtPayload } from '@/types/jwt-payload.type';
import { UserEntity } from '@modules/users/entities/user.entity';
import { UserResponseDto } from '@modules/users/dto/user-response.dto';
import { InvitationsService } from '@modules/invitations/invitations.service';
import { UsersService } from '@modules/users/users.service';
import { StorageService } from '@shared/storage/storage.service';
import {
  NOTIFICATION_EVENTS,
  emitNotificationEvent,
} from '@modules/notifications/notification-events';
import { EMAIL_PROVIDER, EmailProvider } from '../../providers/brevo.provider';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { GoogleAuthService, GoogleProfile } from './google-auth.service';
import { RefreshTokenRepository } from './repositories/refresh-token.repository';
import { TokenService } from './token.service';
import {
  renderResetPasswordEmail,
  renderVerificationEmail,
} from './templates/auth-email.template';

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

type UserResponse = {
  id: number;
  email: string;
  displayName: string;
  avatar: string | null;
  userCode: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

type LoginResponse = UserResponse & {
  accessToken: string;
  refreshToken: string;
};

type TokenResponse = {
  accessToken: string;
  refreshToken: string;
};

/**
 * Kết quả đăng nhập Google: đã có phiên (kèm token) hoặc mới gửi mail xác minh.
 * Union phân biệt theo `status` để controller chỉ set cookie khi thật sự đăng nhập.
 */
export type GoogleLoginResponse =
  | (LoginResponse & { status: GoogleAuthStatus.AUTHENTICATED })
  | (UserResponse & { status: GoogleAuthStatus.PENDING_VERIFICATION });

type AuthUserSource = {
  id: number;
  email: string;
  displayName: string;
  avatar?: string | null;
  userCode?: string | null;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly tokenService: TokenService,
    private readonly refreshTokenRepository: RefreshTokenRepository,
    private readonly configService: ConfigService,
    private readonly invitationsService: InvitationsService,
    @Inject(EMAIL_PROVIDER)
    private readonly emailProvider: EmailProvider,
    private readonly eventEmitter: EventEmitter2,
    private readonly googleAuthService: GoogleAuthService,
    private readonly storageService: StorageService,
  ) {}

  async register(dto: RegisterDto): Promise<UserResponse> {
    const existingUser = await this.usersService.findByEmail(dto.email);

    if (existingUser) {
      throw new BusinessException(
        ErrorCode.USER_EMAIL_EXISTS,
        HttpStatus.CONFLICT,
      );
    }

    const newUser = await this.usersService.createForRegistration({
      email: dto.email,
      displayName: dto.displayName ?? dto.email.split('@')[0],
      password: dto.password,
      phone: dto.phone,
    });

    await this.sendVerificationEmail(newUser);

    return this.toUserResponse(this.toUserDto(newUser));
  }

  async login(dto: LoginDto): Promise<LoginResponse> {
    const user = await this.usersService.findByEmail(dto.email);

    if (!user || !user.isActive) {
      throw new BusinessException(
        ErrorCode.INVALID_CREDENTIALS,
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Tài khoản tạo bằng Google chưa đặt mật khẩu: báo rõ thay vì "sai mật khẩu".
    if (user.password === null) {
      throw new BusinessException(
        ErrorCode.PASSWORD_NOT_SET,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const passwordMatched = await comparePassword(dto.password, user.password);

    if (!passwordMatched) {
      throw new BusinessException(
        ErrorCode.INVALID_CREDENTIALS,
        HttpStatus.UNAUTHORIZED,
      );
    }

    return this.buildLoginResponse(user);
  }

  /**
   * Đăng nhập / đăng ký bằng Google nhưng giữ nguyên luồng xác minh email:
   * - Chưa có tài khoản → tạo tài khoản chưa kích hoạt từ hồ sơ Google, gửi mail
   *   xác minh như đăng ký thường, trả PENDING_VERIFICATION (chưa cấp token).
   * - Có tài khoản nhưng chưa xác minh → liên kết Google (bỏ mật khẩu cũ nếu có,
   *   xem bên dưới), gửi lại mail xác minh, PENDING_VERIFICATION.
   * - Có tài khoản đã xác minh (kể cả tạo bằng email/mật khẩu) → liên kết Google
   *   nếu chưa, cấp token như login thường, AUTHENTICATED.
   */
  async loginWithGoogle(dto: GoogleLoginDto): Promise<GoogleLoginResponse> {
    const profile = await this.googleAuthService.verifyIdToken(dto.idToken);

    // Email Google chưa xác minh thì không thể dùng để ghép với tài khoản sẵn có.
    if (!profile.emailVerified) {
      throw new BusinessException(
        ErrorCode.GOOGLE_EMAIL_NOT_VERIFIED,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const existingUser = await this.findUserForGoogleProfile(profile);

    if (!existingUser) {
      const newUser = await this.usersService.createFromGoogle({
        email: profile.email,
        displayName: profile.displayName ?? profile.email.split('@')[0],
        avatar: profile.avatar,
        googleId: profile.googleId,
      });

      await this.sendVerificationEmail(newUser);

      return this.toPendingVerificationResponse(newUser);
    }

    if (existingUser.deletedAt !== null) {
      throw new BusinessException(
        ErrorCode.USER_INACTIVE,
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Tài khoản chưa xác minh có thể do kẻ khác đăng ký trước bằng email này với
    // mật khẩu của họ; nếu cứ gắn Google rồi để chủ email xác minh thì kẻ đó đăng
    // nhập được bằng mật khẩu cũ. Google đã xác minh email → xoá mật khẩu + đổi token.
    const user =
      existingUser.googleId === null
        ? await this.usersService.linkGoogleAccount(
            existingUser.id,
            { googleId: profile.googleId, avatar: profile.avatar },
            { resetCredentials: !existingUser.isActive },
          )
        : existingUser;

    if (!user.isActive) {
      await this.sendVerificationEmail(user);

      return this.toPendingVerificationResponse(user);
    }

    const loginResponse = await this.buildLoginResponse(user);

    return { ...loginResponse, status: GoogleAuthStatus.AUTHENTICATED };
  }

  /**
   * Kích hoạt tài khoản rồi cấp phiên luôn (như login) để người dùng vào thẳng
   * dashboard sau khi bấm liên kết trong mail, không phải đăng nhập lại.
   */
  async verifyAccount(dto: {
    email: string;
    token: string;
  }): Promise<LoginResponse> {
    const user = await this.usersService.findByEmail(dto.email);

    if (!user) {
      throw new BusinessException(
        ErrorCode.USER_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    if (user.isActive) {
      throw new BusinessException(
        ErrorCode.USER_ALREADY_VERIFIED,
        HttpStatus.NOT_ACCEPTABLE,
      );
    }

    if (dto.token !== user.verifyToken) {
      throw new BusinessException(
        ErrorCode.INVALID_VERIFICATION_TOKEN,
        HttpStatus.NOT_ACCEPTABLE,
      );
    }

    const verifiedUser = await this.usersService.verifyAccount(
      user.id,
      dto.token,
    );
    await this.invitationsService.bindPendingByEmail(verifiedUser);

    return this.buildLoginResponse(verifiedUser);
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ message: string }> {
    const user = await this.usersService.findByEmail(dto.email);

    if (user && user.isActive) {
      const token = generateRandomToken();
      const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
      await this.usersService.setResetPasswordToken(user.id, token, expiresAt);
      await this.sendResetPasswordEmail(user.email, token);
    }

    return {
      message: 'If the email exists, a password reset link has been sent',
    };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string }> {
    const user = await this.usersService.findByEmail(dto.email);

    if (!user) {
      throw new BusinessException(
        ErrorCode.USER_NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    }

    if (!user.resetPasswordToken || user.resetPasswordToken !== dto.token) {
      throw new BusinessException(
        ErrorCode.INVALID_RESET_TOKEN,
        HttpStatus.NOT_ACCEPTABLE,
      );
    }

    if (
      !user.resetPasswordExpiresAt ||
      user.resetPasswordExpiresAt.getTime() < Date.now()
    ) {
      throw new BusinessException(
        ErrorCode.RESET_TOKEN_EXPIRED,
        HttpStatus.NOT_ACCEPTABLE,
      );
    }

    await this.usersService.resetPassword(user.id, dto.newPassword);
    await this.refreshTokenRepository.revokeAllForUser(user.id);

    return { message: 'Password has been reset successfully' };
  }

  async refreshToken(refreshToken: string | undefined): Promise<TokenResponse> {
    if (!refreshToken) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const payload = await this.verifyRefreshToken(refreshToken);
    const tokenHash = this.tokenService.hashToken(refreshToken);
    const session = await this.refreshTokenRepository.findActiveByHash(
      payload.userId,
      tokenHash,
    );

    if (!session) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const user = await this.usersService.findByIdForAuth(payload.userId);

    if (!user || !user.isActive) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const jwtPayload = this.toPayload(user);
    const [accessToken, newRefreshToken] = await Promise.all([
      this.tokenService.signAccessToken(jwtPayload),
      this.tokenService.signRefreshToken(jwtPayload),
    ]);
    const newTokenHash = this.tokenService.hashToken(newRefreshToken);
    await this.refreshTokenRepository.rotate({
      sessionId: session.id,
      userId: user.id,
      newTokenHash,
      newExpiresAt: this.tokenService.getTokenExpiresAt(newRefreshToken),
    });

    return { accessToken, refreshToken: newRefreshToken };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) {
      return;
    }

    const revoked = await this.refreshTokenRepository.revokeByHash(
      this.tokenService.hashToken(refreshToken),
    );

    // Chỉ emit khi thật sự revoke được 1 session: refresh token giả gửi tới route
    // @Public không ngắt được socket người khác (D40).
    if (revoked) {
      emitNotificationEvent(
        this.eventEmitter,
        NOTIFICATION_EVENTS.USER_SESSION_ENDED,
        { userId: revoked.userId, reason: 'LOGGED_OUT' },
      );
    }
  }

  async me(payload: JwtPayload): Promise<UserResponse> {
    const user = await this.usersService.findByIdForAuth(payload.userId);

    if (!user) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (!user.isActive) {
      throw new BusinessException(
        ErrorCode.USER_INACTIVE,
        HttpStatus.UNAUTHORIZED,
      );
    }

    return this.toUserResponse(this.toUserDto(user));
  }

  /**
   * Ưu tiên tìm theo Google ID (đã liên kết), rồi theo email để ghép với tài
   * khoản đăng ký bằng email/mật khẩu. Email đã gắn một Google ID khác → từ chối.
   */
  private async findUserForGoogleProfile(
    profile: GoogleProfile,
  ): Promise<UserEntity | null> {
    const byGoogleId = await this.usersService.findByGoogleId(profile.googleId);

    if (byGoogleId) {
      return byGoogleId;
    }

    const byEmail = await this.usersService.findByEmail(profile.email);

    if (
      byEmail &&
      byEmail.googleId !== null &&
      byEmail.googleId !== profile.googleId
    ) {
      throw new BusinessException(
        ErrorCode.GOOGLE_ACCOUNT_MISMATCH,
        HttpStatus.CONFLICT,
      );
    }

    return byEmail;
  }

  private toPendingVerificationResponse(user: UserEntity): GoogleLoginResponse {
    return {
      ...this.toUserResponse(this.toUserDto(user)),
      status: GoogleAuthStatus.PENDING_VERIFICATION,
    };
  }

  private async sendVerificationEmail(user: UserEntity): Promise<void> {
    const existUser = await this.usersService.findByEmail(user.email);

    if (!existUser || !existUser.verifyToken) {
      throw new BusinessException(
        ErrorCode.VERIFICATION_TOKEN_MISSING,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const verificationUrl = getVerificationUrl(
      this.configService,
      existUser.email,
      existUser.verifyToken,
    );

    const appName = this.getAppName();
    const customSubject = `${appName}: Please verify your email before using our services!`;
    const htmlContent = renderVerificationEmail({
      appName,
      email: existUser.email,
      verificationUrl,
      frontendUrl: getFrontendUrl(this.configService),
    });
    await this.emailProvider.sendEmail(
      existUser.email,
      customSubject,
      htmlContent,
    );
  }

  private async sendResetPasswordEmail(
    email: string,
    token: string,
  ): Promise<void> {
    const resetUrl = getResetPasswordUrl(this.configService, email, token);

    const appName = this.getAppName();
    const customSubject = `${appName}: Reset your password`;
    const htmlContent = renderResetPasswordEmail({
      appName,
      email,
      resetUrl,
      frontendUrl: getFrontendUrl(this.configService),
      expiresIn: '1 hour',
    });
    await this.emailProvider.sendEmail(email, customSubject, htmlContent);
  }

  private getAppName(): string {
    return (
      this.configService.get<string>(ConfigKey.APP_MAIL_SENDER_NAME) ??
      'Taskboardly'
    );
  }

  private async buildLoginResponse(
    user: UserEntity | UserResponseDto,
  ): Promise<LoginResponse> {
    // UserResponseDto (từ UsersService.verifyAccount) đã map avatar → URL;
    // entity thô thì map ở đây, không map hai lần.
    const userDto =
      user instanceof UserResponseDto ? user : this.toUserDto(user);
    const jwtPayload = this.toPayload(userDto);
    const [accessToken, refreshToken] = await Promise.all([
      this.tokenService.signAccessToken(jwtPayload),
      this.tokenService.signRefreshToken(jwtPayload),
    ]);
    await this.refreshTokenRepository.create({
      userId: userDto.id,
      tokenHash: this.tokenService.hashToken(refreshToken),
      expiresAt: this.tokenService.getTokenExpiresAt(refreshToken),
    });

    return {
      ...this.toUserResponse(userDto),
      accessToken,
      refreshToken,
    };
  }

  private async verifyRefreshToken(refreshToken: string): Promise<JwtPayload> {
    try {
      return await this.tokenService.verifyRefreshToken(refreshToken);
    } catch {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }
  }

  private toPayload(user: AuthUserSource): JwtPayload {
    return {
      userId: user.id,
      email: user.email,
    };
  }

  /** Entity → DTO, avatar lưu DB là key nên ghép URL tại đây. */
  private toUserDto(user: UserEntity): UserResponseDto {
    return new UserResponseDto(this.storageService.withAvatarUrl(user));
  }

  private toUserResponse(user: UserResponseDto): UserResponse {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatar: user.avatar,
      userCode: user.userCode,
      isActive: user.isActive,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
