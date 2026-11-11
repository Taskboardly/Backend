import { createHmac } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { GoogleAuthStatus } from '@common/enums/google-auth-status.enum';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import {
  comparePassword,
  generateRandomToken,
  hashToken,
  safeEqual,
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
import { VerifyAccountDto } from '@modules/users/dto/verify-account.dto';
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

type RegisterResult = {
  user: UserResponse;
  /** Giá trị cookie gắn trình duyệt đăng ký với link xác minh (xem buildVerifySession). */
  verifySession: string;
};

/** `refreshToken` vắng khi chỉ cấp access token (xem handleStaleRefreshToken). */
type RefreshResult = {
  accessToken: string;
  refreshToken?: string;
};

/**
 * Khoảng ân hạn sau khi xoay: refresh token vừa bị thay trong khoảng này vẫn
 * đổi được access token (hai tab refresh cùng lúc), lâu hơn thì coi là replay.
 */
const REFRESH_REUSE_GRACE_MS = 30 * 1000;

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
  /** Khoá HMAC cho cookie verifySession, dẫn xuất lười (xem getVerifySessionKey). */
  private verifySessionKey?: Buffer;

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

  /**
   * Email đã có tài khoản ĐÃ xác minh (hoặc đã xoá) → trùng. Tài khoản CHƯA xác
   * minh thì cho đăng ký lại và ghi đè thông tin đăng nhập: kẻ khác có thể đã
   * "đặt chỗ" email này với mật khẩu của họ, chủ email đăng ký sau phải thắng.
   * `verifySession` là HMAC của token xác minh, controller đặt vào cookie để
   * verifyAccount biết link được mở trên cùng trình duyệt đã đăng ký.
   */
  async register(dto: RegisterDto): Promise<RegisterResult> {
    const existingUser = await this.usersService.findByEmail(dto.email);

    if (
      existingUser &&
      (existingUser.isActive || existingUser.deletedAt !== null)
    ) {
      throw new BusinessException(
        ErrorCode.USER_EMAIL_EXISTS,
        HttpStatus.CONFLICT,
      );
    }

    const registration = {
      email: dto.email,
      displayName: dto.displayName ?? dto.email.split('@')[0],
      password: dto.password,
      phone: dto.phone,
    };
    const user = existingUser
      ? await this.usersService.replaceRegistration(
          existingUser.id,
          registration,
        )
      : await this.createForRegistration(registration);

    // null: tài khoản vừa được kích hoạt giữa lúc check và ghi đè.
    if (!user) {
      throw new BusinessException(
        ErrorCode.USER_EMAIL_EXISTS,
        HttpStatus.CONFLICT,
      );
    }

    const verifyToken = await this.sendVerificationEmail(user);

    return {
      user: this.toUserResponse(this.toUserDto(user)),
      verifySession: this.buildVerifySession(verifyToken),
    };
  }

  /** Hai request đăng ký cùng email song song: cái thua unique trả 409 thay vì 500. */
  private async createForRegistration(
    registration: Parameters<UsersService['createForRegistration']>[0],
  ): Promise<UserEntity> {
    try {
      return await this.usersService.createForRegistration(registration);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new BusinessException(
          ErrorCode.USER_EMAIL_EXISTS,
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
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
    // DTO bảo đảm có ít nhất một trong hai token.
    const profile = dto.accessToken
      ? await this.googleAuthService.verifyAccessToken(dto.accessToken)
      : await this.googleAuthService.verifyIdToken(dto.idToken ?? '');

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
   *
   * Link chỉ chứng minh người bấm đọc được hộp mail, KHÔNG chứng minh họ là
   * người đã đặt mật khẩu lúc đăng ký (kẻ khác có thể đăng ký trước email này).
   * Vì vậy với tài khoản có mật khẩu: cấp phiên ngay chỉ khi cookie
   * `verifySession` cho thấy đây là trình duyệt đã đăng ký; trình duyệt khác
   * phải gửi kèm mật khẩu (FE hỏi khi nhận VERIFICATION_PASSWORD_REQUIRED).
   * Tài khoản Google (không mật khẩu) thì Google đã xác minh email → bỏ qua.
   */
  async verifyAccount(
    dto: VerifyAccountDto,
    options: { verifySession?: string } = {},
  ): Promise<LoginResponse> {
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

    const tokenHash = hashToken(dto.token);

    if (!user.verifyToken || !safeEqual(tokenHash, user.verifyToken)) {
      throw new BusinessException(
        ErrorCode.INVALID_VERIFICATION_TOKEN,
        HttpStatus.NOT_ACCEPTABLE,
      );
    }

    if (
      !user.verifyTokenExpiresAt ||
      user.verifyTokenExpiresAt.getTime() < Date.now()
    ) {
      throw new BusinessException(
        ErrorCode.VERIFICATION_TOKEN_EXPIRED,
        HttpStatus.NOT_ACCEPTABLE,
      );
    }

    if (
      user.password !== null &&
      !this.isTrustedVerifySession(dto.token, options.verifySession)
    ) {
      if (dto.password === undefined) {
        throw new BusinessException(
          ErrorCode.VERIFICATION_PASSWORD_REQUIRED,
          HttpStatus.FORBIDDEN,
        );
      }

      if (!(await comparePassword(dto.password, user.password))) {
        throw new BusinessException(
          ErrorCode.INVALID_CREDENTIALS,
          HttpStatus.UNAUTHORIZED,
        );
      }
    }

    const verifiedUser = await this.usersService.verifyAccount(
      user.id,
      tokenHash,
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

    if (
      !user.resetPasswordToken ||
      !safeEqual(hashToken(dto.token), user.resetPasswordToken)
    ) {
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

  /**
   * Xoay refresh token. Session cũ không còn sống thì xem `handleStaleRefreshToken`:
   * vừa bị xoay bởi một request song song → chỉ cấp access token; xoay đã lâu
   * mà vẫn gửi lên → token bị đánh cắp, thu hồi cả họ.
   */
  async refreshToken(refreshToken: string | undefined): Promise<RefreshResult> {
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
      return this.handleStaleRefreshToken(payload.userId, tokenHash);
    }

    const user = await this.requireActiveUser(payload.userId);
    const jwtPayload = this.toPayload(user);
    const [accessToken, newRefreshToken] = await Promise.all([
      this.tokenService.signAccessToken(jwtPayload),
      this.tokenService.signRefreshToken(jwtPayload),
    ]);
    const newTokenHash = this.tokenService.hashToken(newRefreshToken);
    const rotated = await this.refreshTokenRepository.rotate({
      sessionId: session.id,
      userId: user.id,
      newTokenHash,
      newExpiresAt: this.tokenService.getTokenExpiresAt(newRefreshToken),
    });

    // Thua cuộc đua với request refresh song song cùng cookie (session vừa bị
    // xoay giữa findActiveByHash và rotate).
    if (!rotated) {
      return this.handleStaleRefreshToken(payload.userId, tokenHash);
    }

    return { accessToken, refreshToken: newRefreshToken };
  }

  /**
   * Refresh token hợp lệ về chữ ký nhưng session không còn sống:
   * - Đã bị xoay trong REFRESH_REUSE_GRACE_MS: hai tab cùng refresh khi access
   *   token hết hạn. Tab thua chỉ cần access token mới; cookie đã mang token mới
   *   do tab thắng set, nên KHÔNG xoay thêm và controller không đụng cookie.
   * - Đã bị xoay lâu hơn: token cũ bị replay → coi là đánh cắp, thu hồi mọi
   *   session của user và ngắt socket (FE đăng xuất).
   * - Còn lại (logout / hết hạn / không tồn tại): 401 như trước.
   */
  private async handleStaleRefreshToken(
    userId: number,
    tokenHash: string,
  ): Promise<RefreshResult> {
    const session = await this.refreshTokenRepository.findByHash(
      userId,
      tokenHash,
    );
    const rotatedAt =
      session?.replacedByTokenHash && session.revokedAt
        ? session.revokedAt.getTime()
        : null;

    if (rotatedAt === null) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (Date.now() - rotatedAt > REFRESH_REUSE_GRACE_MS) {
      await this.refreshTokenRepository.revokeAllForUser(userId);
      emitNotificationEvent(
        this.eventEmitter,
        NOTIFICATION_EVENTS.USER_SESSION_ENDED,
        { userId, reason: 'LOGGED_OUT' },
      );
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const user = await this.requireActiveUser(userId);

    return {
      accessToken: await this.tokenService.signAccessToken(
        this.toPayload(user),
      ),
    };
  }

  private async requireActiveUser(userId: number): Promise<UserEntity> {
    const user = await this.usersService.findByIdForAuth(userId);

    if (!user || !user.isActive) {
      throw new BusinessException(
        ErrorCode.INVALID_TOKEN,
        HttpStatus.UNAUTHORIZED,
      );
    }

    return user;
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

  /**
   * Cấp token xác minh mới (DB chỉ giữ hash + hạn 24h) và gửi mail. Trả
   * plaintext để register gắn vào cookie `verifySession`.
   */
  private async sendVerificationEmail(user: UserEntity): Promise<string> {
    const verifyToken = await this.usersService.issueVerifyToken(user.id);
    const verificationUrl = getVerificationUrl(
      this.configService,
      user.email,
      verifyToken,
    );

    const appName = this.getAppName();
    const customSubject = `${appName}: Please verify your email before using our services!`;
    const htmlContent = renderVerificationEmail({
      appName,
      email: user.email,
      verificationUrl,
      frontendUrl: getFrontendUrl(this.configService),
    });
    await this.emailProvider.sendEmail(user.email, customSubject, htmlContent);

    return verifyToken;
  }

  /**
   * Gắn phiên đăng ký với trình duyệt: cookie = HMAC(key, token xác minh).
   * Người cầm cookie không suy ra được token (không tự xác minh thay chủ
   * email); người cầm link (từ mail) không có cookie nếu không phải trình
   * duyệt đã đăng ký. Khoá dẫn xuất từ JWT access secret, không cần env mới.
   */
  buildVerifySession(verifyToken: string): string {
    return createHmac('sha256', this.getVerifySessionKey())
      .update(verifyToken)
      .digest('hex');
  }

  private isTrustedVerifySession(
    verifyToken: string,
    verifySession: string | undefined,
  ): boolean {
    return (
      typeof verifySession === 'string' &&
      safeEqual(this.buildVerifySession(verifyToken), verifySession)
    );
  }

  private getVerifySessionKey(): Buffer {
    this.verifySessionKey ??= createHmac(
      'sha256',
      this.configService.getOrThrow<string>('jwt.accessSecret'),
    )
      .update('verify-session:v1')
      .digest();

    return this.verifySessionKey;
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
