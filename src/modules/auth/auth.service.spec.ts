import { mock, MockProxy } from 'jest-mock-extended';
import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { GoogleAuthStatus } from '@common/enums/google-auth-status.enum';
import { BusinessException } from '@common/exceptions/business.exception';
import { ErrorCode } from '@common/exceptions/error-code';
import * as cryptoUtil from '@common/utils/crypto.util';
import * as urlUtil from '@common/utils/url.util';
import { EmailProvider } from '@/providers/brevo.provider';
import { UserResponseDto } from '@modules/users/dto/user-response.dto';
import { InvitationsService } from '@modules/invitations/invitations.service';
import { NOTIFICATION_EVENTS } from '@modules/notifications/notification-events';
import { UsersService } from '@modules/users/users.service';
import { AuthService } from './auth.service';
import { GoogleAuthService, GoogleProfile } from './google-auth.service';
import { RefreshTokenRepository } from './repositories/refresh-token.repository';
import { TokenService } from './token.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { makeUserEntity } from '../../../test/factories/user.factory';
import { makeJwtPayload } from '../../../test/factories/jwt-payload.factory';
import { StorageService } from '@shared/storage/storage.service';
import { mockStorageService } from '../../../test/factories/storage.factory';

describe('AuthService', () => {
  let service: AuthService;
  let usersService: MockProxy<UsersService>;
  let tokenService: MockProxy<TokenService>;
  let refreshTokenRepository: MockProxy<RefreshTokenRepository>;
  let configService: MockProxy<ConfigService>;
  let invitationsService: MockProxy<InvitationsService>;
  let emailProvider: MockProxy<EmailProvider>;
  let eventEmitter: MockProxy<EventEmitter2>;
  let googleAuthService: MockProxy<GoogleAuthService>;
  let storageService: MockProxy<StorageService>;

  beforeEach(() => {
    usersService = mock<UsersService>();
    tokenService = mock<TokenService>();
    refreshTokenRepository = mock<RefreshTokenRepository>();
    configService = mock<ConfigService>();
    invitationsService = mock<InvitationsService>();
    emailProvider = mock<EmailProvider>();
    eventEmitter = mock<EventEmitter2>();
    eventEmitter.emit.mockReturnValue(true);
    googleAuthService = mock<GoogleAuthService>();
    storageService = mockStorageService();

    service = new AuthService(
      usersService,
      tokenService,
      refreshTokenRepository,
      configService,
      invitationsService,
      emailProvider,
      eventEmitter,
      googleAuthService,
      storageService,
    );

    // url.util reads from ConfigService; stub to deterministic strings so we
    // don't need to wire config keys for every test.
    jest
      .spyOn(urlUtil, 'getVerificationUrl')
      .mockReturnValue('https://fe.example.com/verify?token=abc');
    jest
      .spyOn(urlUtil, 'getResetPasswordUrl')
      .mockReturnValue('https://fe.example.com/reset?token=abc');
    jest
      .spyOn(urlUtil, 'getFrontendUrl')
      .mockReturnValue('https://fe.example.com');
    // Khoá HMAC cho cookie verifySession dẫn xuất từ JWT access secret.
    configService.getOrThrow.mockReturnValue('test-access-secret');
    // Mỗi lần gửi mail xác minh là một token mới do UsersService cấp.
    usersService.issueVerifyToken.mockResolvedValue('verify-token');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('register', () => {
    const dto: RegisterDto = {
      email: 'new@example.com',
      displayName: 'New User',
      password: 'Password123!',
      phone: '0123456789',
    };

    it('should throw USER_EMAIL_EXISTS when the email belongs to a verified account', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ isActive: true }),
      );

      await expect(service.register(dto)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.USER_EMAIL_EXISTS },
      });
      expect(usersService.createForRegistration).not.toHaveBeenCalled();
      expect(usersService.replaceRegistration).not.toHaveBeenCalled();
    });

    it('should throw USER_EMAIL_EXISTS when the email belongs to a soft-deleted account', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ isActive: false, deletedAt: new Date() }),
      );

      await expect(service.register(dto)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.USER_EMAIL_EXISTS },
      });
      expect(usersService.replaceRegistration).not.toHaveBeenCalled();
    });

    it('should create the user, issue a verify token, send the email and return the user plus a verify-session cookie value', async () => {
      const created = makeUserEntity({
        id: 5,
        email: dto.email,
        isActive: false,
      });
      usersService.findByEmail.mockResolvedValue(null);
      usersService.createForRegistration.mockResolvedValue(created);
      usersService.issueVerifyToken.mockResolvedValue('verify-token');

      const result = await service.register(dto);

      expect(usersService.createForRegistration).toHaveBeenCalledWith({
        email: dto.email,
        displayName: dto.displayName,
        password: dto.password,
        phone: dto.phone,
      });
      expect(usersService.issueVerifyToken).toHaveBeenCalledWith(5);
      // Link trong mail dùng token plaintext vừa cấp.
      expect(urlUtil.getVerificationUrl).toHaveBeenCalledWith(
        configService,
        dto.email,
        'verify-token',
      );
      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        created.email,
        expect.stringContaining('verify your email'),
        expect.stringContaining('https://fe.example.com/verify'),
      );
      expect(result.user).toEqual(
        expect.objectContaining({ id: 5, email: dto.email, isActive: false }),
      );
      expect(result.user).not.toHaveProperty('password');
      // Cookie = HMAC(token), không phải token: cầm cookie không tự xác minh được.
      expect(result.verifySession).toBe(
        service.buildVerifySession('verify-token'),
      );
      expect(result.verifySession).not.toBe('verify-token');
    });

    it('should overwrite the credentials of an unverified account instead of rejecting the email', async () => {
      // Kẻ khác đã "đặt chỗ" email này với mật khẩu của họ; chủ email đăng ký sau phải thắng.
      const squatted = makeUserEntity({
        id: 9,
        email: dto.email,
        password: '$2b$10$attacker',
        isActive: false,
      });
      const replaced = { ...squatted, password: '$2b$10$owner' };
      usersService.findByEmail.mockResolvedValue(squatted);
      usersService.replaceRegistration.mockResolvedValue(replaced);
      usersService.issueVerifyToken.mockResolvedValue('fresh-token');

      const result = await service.register(dto);

      expect(usersService.createForRegistration).not.toHaveBeenCalled();
      expect(usersService.replaceRegistration).toHaveBeenCalledWith(9, {
        email: dto.email,
        displayName: dto.displayName,
        password: dto.password,
        phone: dto.phone,
      });
      expect(usersService.issueVerifyToken).toHaveBeenCalledWith(9);
      expect(result.user).toEqual(expect.objectContaining({ id: 9 }));
    });

    it('should throw USER_EMAIL_EXISTS when the unverified account got activated in between', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ id: 9, isActive: false }),
      );
      usersService.replaceRegistration.mockResolvedValue(null);

      await expect(service.register(dto)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.USER_EMAIL_EXISTS },
      });
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });

    it('should translate a unique-violation from a concurrent register into USER_EMAIL_EXISTS', async () => {
      usersService.findByEmail.mockResolvedValue(null);
      usersService.createForRegistration.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(service.register(dto)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.USER_EMAIL_EXISTS },
      });
    });

    it('should default displayName to the email local part when omitted', async () => {
      const created = makeUserEntity({ email: 'jane@example.com' });
      usersService.findByEmail.mockResolvedValue(null);
      usersService.createForRegistration.mockResolvedValue(created);
      usersService.issueVerifyToken.mockResolvedValue('verify-token');

      await service.register({
        email: 'jane@example.com',
        password: 'Password123!',
      });

      expect(usersService.createForRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ displayName: 'jane' }),
      );
    });
  });

  describe('login', () => {
    const dto: LoginDto = {
      email: 'user@example.com',
      password: 'Password123!',
    };

    it('should throw INVALID_CREDENTIALS when the user does not exist', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      await expect(service.login(dto)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_CREDENTIALS },
      });
    });

    it('should throw INVALID_CREDENTIALS when the user is inactive', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ isActive: false }),
      );

      await expect(service.login(dto)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_CREDENTIALS },
      });
    });

    it('should throw PASSWORD_NOT_SET when the account was created with Google and has no password', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ password: null, googleId: 'google-sub' }),
      );
      const compareSpy = jest.spyOn(cryptoUtil, 'comparePassword');

      await expect(service.login(dto)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.PASSWORD_NOT_SET },
      });
      expect(compareSpy).not.toHaveBeenCalled();
    });

    it('should throw INVALID_CREDENTIALS when the password does not match', async () => {
      usersService.findByEmail.mockResolvedValue(makeUserEntity());
      jest.spyOn(cryptoUtil, 'comparePassword').mockResolvedValue(false);

      await expect(service.login(dto)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_CREDENTIALS },
      });
    });

    it('should return the user response with tokens and persist a refresh-token session on success', async () => {
      const user = makeUserEntity({ id: 9, email: dto.email });
      const expiresAt = new Date('2026-02-01T00:00:00Z');
      usersService.findByEmail.mockResolvedValue(user);
      jest.spyOn(cryptoUtil, 'comparePassword').mockResolvedValue(true);
      tokenService.signAccessToken.mockResolvedValue('access-token');
      tokenService.signRefreshToken.mockResolvedValue('refresh-token');
      tokenService.hashToken.mockReturnValue('refresh-hash');
      tokenService.getTokenExpiresAt.mockReturnValue(expiresAt);

      const result = await service.login(dto);

      expect(cryptoUtil.comparePassword).toHaveBeenCalledWith(
        dto.password,
        user.password,
      );
      expect(refreshTokenRepository.create).toHaveBeenCalledWith({
        userId: 9,
        tokenHash: 'refresh-hash',
        expiresAt,
      });
      expect(result).toEqual(
        expect.objectContaining({
          id: 9,
          email: dto.email,
          accessToken: 'access-token',
          refreshToken: 'refresh-token',
        }),
      );
    });
  });

  describe('loginWithGoogle', () => {
    const dto = { idToken: 'google-id-token' };
    const profile: GoogleProfile = {
      googleId: 'google-sub-123',
      email: 'jane@gmail.com',
      emailVerified: true,
      displayName: 'Jane Doe',
      avatar: 'https://lh3.googleusercontent.com/a/photo',
    };

    const stubTokens = () => {
      tokenService.signAccessToken.mockResolvedValue('access-token');
      tokenService.signRefreshToken.mockResolvedValue('refresh-token');
      tokenService.hashToken.mockReturnValue('refresh-hash');
      tokenService.getTokenExpiresAt.mockReturnValue(
        new Date('2026-02-01T00:00:00Z'),
      );
    };

    beforeEach(() => {
      googleAuthService.verifyIdToken.mockResolvedValue(profile);
    });

    it('should verify an access token instead of an ID token when one is sent', async () => {
      googleAuthService.verifyAccessToken.mockResolvedValue({
        ...profile,
        emailVerified: false,
      });

      await expect(
        service.loginWithGoogle({ accessToken: 'google-access-token' }),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.GOOGLE_EMAIL_NOT_VERIFIED },
      });
      expect(googleAuthService.verifyAccessToken).toHaveBeenCalledWith(
        'google-access-token',
      );
      expect(googleAuthService.verifyIdToken).not.toHaveBeenCalled();
    });

    it('should propagate the verification error when the Google token is invalid', async () => {
      googleAuthService.verifyIdToken.mockRejectedValue(
        new BusinessException(
          ErrorCode.INVALID_GOOGLE_TOKEN,
          HttpStatus.UNAUTHORIZED,
        ),
      );

      await expect(service.loginWithGoogle(dto)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
      expect(usersService.findByGoogleId).not.toHaveBeenCalled();
    });

    it('should throw GOOGLE_EMAIL_NOT_VERIFIED when Google reports the email as unverified', async () => {
      googleAuthService.verifyIdToken.mockResolvedValue({
        ...profile,
        emailVerified: false,
      });

      await expect(service.loginWithGoogle(dto)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.GOOGLE_EMAIL_NOT_VERIFIED },
      });
      expect(usersService.createFromGoogle).not.toHaveBeenCalled();
    });

    it('should create an inactive account, send the verification email and return PENDING_VERIFICATION for a new user', async () => {
      const created = makeUserEntity({
        id: 11,
        email: profile.email,
        displayName: profile.displayName!,
        avatar: profile.avatar,
        password: null,
        googleId: profile.googleId,
        verifyToken: 'verify-token',
        isActive: false,
      });
      usersService.findByGoogleId.mockResolvedValue(null);
      // 1st findByEmail: lookup -> null; 2nd (inside sendVerificationEmail) -> created
      usersService.findByEmail
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(created);
      usersService.createFromGoogle.mockResolvedValue(created);

      const result = await service.loginWithGoogle(dto);

      expect(usersService.createFromGoogle).toHaveBeenCalledWith({
        email: profile.email,
        displayName: 'Jane Doe',
        avatar: profile.avatar,
        googleId: profile.googleId,
      });
      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        profile.email,
        expect.stringContaining('verify your email'),
        expect.stringContaining('https://fe.example.com/verify'),
      );
      expect(result).toEqual(
        expect.objectContaining({
          status: GoogleAuthStatus.PENDING_VERIFICATION,
          id: 11,
          email: profile.email,
          isActive: false,
        }),
      );
      expect(result).not.toHaveProperty('accessToken');
      expect(result).not.toHaveProperty('password');
      expect(refreshTokenRepository.create).not.toHaveBeenCalled();
    });

    it('should default displayName to the email local part when Google has no name', async () => {
      const created = makeUserEntity({
        email: profile.email,
        password: null,
        googleId: profile.googleId,
        verifyToken: 'verify-token',
        isActive: false,
      });
      googleAuthService.verifyIdToken.mockResolvedValue({
        ...profile,
        displayName: null,
      });
      usersService.findByGoogleId.mockResolvedValue(null);
      usersService.findByEmail
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(created);
      usersService.createFromGoogle.mockResolvedValue(created);

      await service.loginWithGoogle(dto);

      expect(usersService.createFromGoogle).toHaveBeenCalledWith(
        expect.objectContaining({ displayName: 'jane' }),
      );
    });

    it('should resend the verification email and return PENDING_VERIFICATION when the linked account is not verified yet', async () => {
      const pending = makeUserEntity({
        id: 12,
        email: profile.email,
        googleId: profile.googleId,
        verifyToken: 'verify-token',
        isActive: false,
      });
      usersService.findByGoogleId.mockResolvedValue(pending);
      usersService.findByEmail.mockResolvedValue(pending);

      const result = await service.loginWithGoogle(dto);

      expect(usersService.createFromGoogle).not.toHaveBeenCalled();
      expect(usersService.linkGoogleAccount).not.toHaveBeenCalled();
      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        profile.email,
        expect.stringContaining('verify your email'),
        expect.any(String),
      );
      expect(result).toEqual(
        expect.objectContaining({
          status: GoogleAuthStatus.PENDING_VERIFICATION,
          id: 12,
        }),
      );
      expect(refreshTokenRepository.create).not.toHaveBeenCalled();
    });

    it('should link an existing verified email/password account to Google and log it in', async () => {
      const existing = makeUserEntity({
        id: 13,
        email: profile.email,
        googleId: null,
        avatar: null,
        isActive: true,
      });
      const linked = { ...existing, googleId: profile.googleId };
      usersService.findByGoogleId.mockResolvedValue(null);
      usersService.findByEmail.mockResolvedValue(existing);
      usersService.linkGoogleAccount.mockResolvedValue(linked);
      stubTokens();

      const result = await service.loginWithGoogle(dto);

      expect(usersService.linkGoogleAccount).toHaveBeenCalledWith(
        13,
        { googleId: profile.googleId, avatar: profile.avatar },
        { resetCredentials: false },
      );
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
      expect(refreshTokenRepository.create).toHaveBeenCalledWith({
        userId: 13,
        tokenHash: 'refresh-hash',
        expiresAt: new Date('2026-02-01T00:00:00Z'),
      });
      expect(result).toEqual(
        expect.objectContaining({
          status: GoogleAuthStatus.AUTHENTICATED,
          id: 13,
          email: profile.email,
          accessToken: 'access-token',
          refreshToken: 'refresh-token',
        }),
      );
      expect(result).not.toHaveProperty('password');
    });

    it('should drop the old password and rotate the verify token when linking an unverified email/password account', async () => {
      // Kẻ khác đã đăng ký trước bằng email này (chưa xác minh) với mật khẩu của họ.
      const preRegistered = makeUserEntity({
        id: 15,
        email: profile.email,
        googleId: null,
        password: '$2b$10$attacker-password',
        verifyToken: 'old-token',
        isActive: false,
      });
      const linked = {
        ...preRegistered,
        googleId: profile.googleId,
        password: null,
        verifyToken: 'new-token',
      };
      usersService.findByGoogleId.mockResolvedValue(null);
      usersService.findByEmail.mockResolvedValue(preRegistered);
      usersService.linkGoogleAccount.mockResolvedValue(linked);
      usersService.issueVerifyToken.mockResolvedValue('new-token');

      const result = await service.loginWithGoogle(dto);

      expect(usersService.linkGoogleAccount).toHaveBeenCalledWith(
        15,
        { googleId: profile.googleId, avatar: profile.avatar },
        { resetCredentials: true },
      );
      // Mail xác minh dùng token mới, link cũ vô hiệu.
      const [, verifyEmail, verifyToken] = (
        urlUtil.getVerificationUrl as jest.Mock
      ).mock.calls[0] as [unknown, string, string];
      expect(verifyEmail).toBe(profile.email);
      expect(verifyToken).toBe('new-token');
      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        profile.email,
        expect.stringContaining('verify your email'),
        expect.any(String),
      );
      expect(result).toEqual(
        expect.objectContaining({
          status: GoogleAuthStatus.PENDING_VERIFICATION,
          id: 15,
        }),
      );
      expect(refreshTokenRepository.create).not.toHaveBeenCalled();
    });

    it('should log in an already linked, verified account without touching the link', async () => {
      const linked = makeUserEntity({
        id: 14,
        email: profile.email,
        googleId: profile.googleId,
        isActive: true,
      });
      usersService.findByGoogleId.mockResolvedValue(linked);
      stubTokens();

      const result = await service.loginWithGoogle(dto);

      expect(usersService.findByEmail).not.toHaveBeenCalled();
      expect(usersService.linkGoogleAccount).not.toHaveBeenCalled();
      expect(result).toEqual(
        expect.objectContaining({
          status: GoogleAuthStatus.AUTHENTICATED,
          id: 14,
          accessToken: 'access-token',
        }),
      );
    });

    it('should throw GOOGLE_ACCOUNT_MISMATCH when the email is already linked to another Google account', async () => {
      usersService.findByGoogleId.mockResolvedValue(null);
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ email: profile.email, googleId: 'other-google-sub' }),
      );

      await expect(service.loginWithGoogle(dto)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.GOOGLE_ACCOUNT_MISMATCH },
      });
      expect(usersService.linkGoogleAccount).not.toHaveBeenCalled();
    });

    it('should throw USER_INACTIVE when the matching account was soft-deleted', async () => {
      usersService.findByGoogleId.mockResolvedValue(
        makeUserEntity({
          googleId: profile.googleId,
          isActive: false,
          deletedAt: new Date('2026-01-02T00:00:00Z'),
        }),
      );

      await expect(service.loginWithGoogle(dto)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.USER_INACTIVE },
      });
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('verifyAccount', () => {
    const dto = { email: 'user@example.com', token: 'verify-token' };
    const tokenHash = cryptoUtil.hashToken(dto.token);
    const future = new Date(Date.now() + 60 * 60 * 1000);
    /** Tài khoản chờ xác minh với token hợp lệ còn hạn. */
    const pending = (over: Partial<ReturnType<typeof makeUserEntity>> = {}) =>
      makeUserEntity({
        id: 3,
        isActive: false,
        verifyToken: tokenHash,
        verifyTokenExpiresAt: future,
        ...over,
      });
    /** Cookie verifySession đúng = trình duyệt đã đăng ký. */
    const trusted = () => ({
      verifySession: service.buildVerifySession(dto.token),
    });

    const stubSignIn = () => {
      const verified = new UserResponseDto(
        makeUserEntity({ id: 3, email: dto.email, isActive: true }),
      );
      usersService.verifyAccount.mockResolvedValue(verified);
      tokenService.signAccessToken.mockResolvedValue('access-token');
      tokenService.signRefreshToken.mockResolvedValue('refresh-token');
      tokenService.hashToken.mockReturnValue('refresh-hash');
      tokenService.getTokenExpiresAt.mockReturnValue(
        new Date('2026-06-09T00:00:00.000Z'),
      );
      return verified;
    };

    it('should throw USER_NOT_FOUND when the user does not exist', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      await expect(service.verifyAccount(dto)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.USER_NOT_FOUND },
      });
    });

    it('should throw USER_ALREADY_VERIFIED when the user is already active', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ isActive: true }),
      );

      await expect(service.verifyAccount(dto)).rejects.toMatchObject({
        status: HttpStatus.NOT_ACCEPTABLE,
        response: { errorCode: ErrorCode.USER_ALREADY_VERIFIED },
      });
    });

    it('should throw INVALID_VERIFICATION_TOKEN when the token hash does not match', async () => {
      usersService.findByEmail.mockResolvedValue(
        pending({ verifyToken: cryptoUtil.hashToken('other-token') }),
      );

      await expect(service.verifyAccount(dto)).rejects.toMatchObject({
        status: HttpStatus.NOT_ACCEPTABLE,
        response: { errorCode: ErrorCode.INVALID_VERIFICATION_TOKEN },
      });
    });

    it('should throw INVALID_VERIFICATION_TOKEN when the stored token is the plaintext (never compare raw)', async () => {
      usersService.findByEmail.mockResolvedValue(
        pending({ verifyToken: dto.token }),
      );

      await expect(service.verifyAccount(dto)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.INVALID_VERIFICATION_TOKEN },
      });
    });

    it('should throw VERIFICATION_TOKEN_EXPIRED when the link is past its expiry', async () => {
      usersService.findByEmail.mockResolvedValue(
        pending({ verifyTokenExpiresAt: new Date(Date.now() - 1000) }),
      );

      await expect(service.verifyAccount(dto, trusted())).rejects.toMatchObject(
        {
          status: HttpStatus.NOT_ACCEPTABLE,
          response: { errorCode: ErrorCode.VERIFICATION_TOKEN_EXPIRED },
        },
      );
      expect(usersService.verifyAccount).not.toHaveBeenCalled();
    });

    it('should require the password when a password account is verified from a browser without the verify-session cookie', async () => {
      usersService.findByEmail.mockResolvedValue(pending());

      await expect(service.verifyAccount(dto)).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.VERIFICATION_PASSWORD_REQUIRED },
      });
      expect(usersService.verifyAccount).not.toHaveBeenCalled();
    });

    it('should reject a forged verify-session cookie', async () => {
      usersService.findByEmail.mockResolvedValue(pending());

      await expect(
        service.verifyAccount(dto, { verifySession: 'not-the-hmac' }),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.VERIFICATION_PASSWORD_REQUIRED },
      });
    });

    it('should throw INVALID_CREDENTIALS when the password sent from another browser is wrong', async () => {
      // Nạn nhân bấm link do kẻ đăng ký trước gửi tới: không biết mật khẩu → không kích hoạt được.
      usersService.findByEmail.mockResolvedValue(pending());
      jest.spyOn(cryptoUtil, 'comparePassword').mockResolvedValue(false);

      await expect(
        service.verifyAccount({ ...dto, password: 'guess' }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_CREDENTIALS },
      });
      expect(usersService.verifyAccount).not.toHaveBeenCalled();
    });

    it('should verify from another browser when the correct password is supplied', async () => {
      usersService.findByEmail.mockResolvedValue(pending());
      jest.spyOn(cryptoUtil, 'comparePassword').mockResolvedValue(true);
      stubSignIn();

      const result = await service.verifyAccount({
        ...dto,
        password: 'Password123!',
      });

      expect(usersService.verifyAccount).toHaveBeenCalledWith(3, tokenHash);
      expect(result).toEqual(
        expect.objectContaining({ accessToken: 'access-token' }),
      );
    });

    it('should not ask for a password when the account has none (Google sign-up)', async () => {
      usersService.findByEmail.mockResolvedValue(pending({ password: null }));
      stubSignIn();

      await expect(service.verifyAccount(dto)).resolves.toEqual(
        expect.objectContaining({ accessToken: 'access-token' }),
      );
    });

    it('should verify the account, bind pending invitations and sign the user in from the registering browser', async () => {
      usersService.findByEmail.mockResolvedValue(pending());
      const verified = stubSignIn();
      const expiresAt = new Date('2026-06-09T00:00:00.000Z');

      const result = await service.verifyAccount(dto, trusted());

      // So bằng hash, repository nhận hash để tiêu thụ token.
      expect(usersService.verifyAccount).toHaveBeenCalledWith(3, tokenHash);
      expect(invitationsService.bindPendingByEmail).toHaveBeenCalledWith(
        verified,
      );
      expect(tokenService.signAccessToken).toHaveBeenCalledWith({
        userId: 3,
        email: dto.email,
      });
      expect(refreshTokenRepository.create).toHaveBeenCalledWith({
        userId: 3,
        tokenHash: 'refresh-hash',
        expiresAt,
      });
      expect(result).toEqual(
        expect.objectContaining({
          id: 3,
          isActive: true,
          accessToken: 'access-token',
          refreshToken: 'refresh-token',
        }),
      );
    });
  });

  describe('forgotPassword', () => {
    const dto = { email: 'user@example.com' };
    const genericMessage =
      'If the email exists, a password reset link has been sent';

    it('should set a reset token and send an email when the user exists and is active', async () => {
      const user = makeUserEntity({ id: 4, email: dto.email, isActive: true });
      usersService.findByEmail.mockResolvedValue(user);
      jest
        .spyOn(cryptoUtil, 'generateRandomToken')
        .mockReturnValue('reset-token');

      const result = await service.forgotPassword(dto);

      expect(usersService.setResetPasswordToken).toHaveBeenCalledWith(
        4,
        'reset-token',
        expect.any(Date),
      );
      expect(emailProvider.sendEmail).toHaveBeenCalledWith(
        dto.email,
        expect.stringContaining('Reset your password'),
        expect.stringContaining('https://fe.example.com/reset'),
      );
      expect(result).toEqual({ message: genericMessage });
    });

    it('should return the generic message without side effects when the user does not exist', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      const result = await service.forgotPassword(dto);

      expect(usersService.setResetPasswordToken).not.toHaveBeenCalled();
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
      expect(result).toEqual({ message: genericMessage });
    });

    it('should return the generic message without side effects when the user is inactive', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ isActive: false }),
      );

      const result = await service.forgotPassword(dto);

      expect(usersService.setResetPasswordToken).not.toHaveBeenCalled();
      expect(emailProvider.sendEmail).not.toHaveBeenCalled();
      expect(result).toEqual({ message: genericMessage });
    });
  });

  describe('resetPassword', () => {
    const dto = {
      email: 'user@example.com',
      token: 'reset-token',
      newPassword: 'NewPassword123!',
    };

    it('should throw USER_NOT_FOUND when the user does not exist', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      await expect(service.resetPassword(dto)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.USER_NOT_FOUND },
      });
    });

    it('should throw INVALID_RESET_TOKEN when the token is missing or does not match', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({ resetPasswordToken: 'different-token' }),
      );

      await expect(service.resetPassword(dto)).rejects.toMatchObject({
        status: HttpStatus.NOT_ACCEPTABLE,
        response: { errorCode: ErrorCode.INVALID_RESET_TOKEN },
      });
    });

    it('should throw INVALID_RESET_TOKEN when the stored value is the plaintext token (DB holds the hash)', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({
          resetPasswordToken: dto.token,
          resetPasswordExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        }),
      );

      await expect(service.resetPassword(dto)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.INVALID_RESET_TOKEN },
      });
    });

    it('should throw RESET_TOKEN_EXPIRED when the token has expired', async () => {
      usersService.findByEmail.mockResolvedValue(
        makeUserEntity({
          resetPasswordToken: cryptoUtil.hashToken(dto.token),
          resetPasswordExpiresAt: new Date(Date.now() - 1000),
        }),
      );

      await expect(service.resetPassword(dto)).rejects.toMatchObject({
        status: HttpStatus.NOT_ACCEPTABLE,
        response: { errorCode: ErrorCode.RESET_TOKEN_EXPIRED },
      });
    });

    it('should reset the password, revoke all sessions and return a success message', async () => {
      const user = makeUserEntity({
        id: 7,
        resetPasswordToken: cryptoUtil.hashToken(dto.token),
        resetPasswordExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      usersService.findByEmail.mockResolvedValue(user);

      const result = await service.resetPassword(dto);

      expect(usersService.resetPassword).toHaveBeenCalledWith(
        7,
        dto.newPassword,
      );
      expect(refreshTokenRepository.revokeAllForUser).toHaveBeenCalledWith(7);
      expect(result).toEqual({
        message: 'Password has been reset successfully',
      });
    });
  });

  describe('refreshToken', () => {
    it('should throw INVALID_TOKEN when no refresh token is provided', async () => {
      await expect(service.refreshToken(undefined)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_TOKEN },
      });
    });

    it('should throw INVALID_TOKEN when the refresh token fails verification', async () => {
      tokenService.verifyRefreshToken.mockRejectedValue(new Error('bad token'));

      await expect(service.refreshToken('rt')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_TOKEN },
      });
    });

    it('should throw INVALID_TOKEN when there is no active session for the hash', async () => {
      tokenService.verifyRefreshToken.mockResolvedValue(makeJwtPayload());
      tokenService.hashToken.mockReturnValue('hash');
      refreshTokenRepository.findActiveByHash.mockResolvedValue(null);

      await expect(service.refreshToken('rt')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_TOKEN },
      });
    });

    it('should throw INVALID_TOKEN when the user is missing or inactive', async () => {
      tokenService.verifyRefreshToken.mockResolvedValue(makeJwtPayload());
      tokenService.hashToken.mockReturnValue('hash');
      refreshTokenRepository.findActiveByHash.mockResolvedValue({
        id: 1,
      } as never);
      usersService.findByIdForAuth.mockResolvedValue(
        makeUserEntity({ isActive: false }),
      );

      await expect(service.refreshToken('rt')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_TOKEN },
      });
    });

    it('should rotate the session and return the new token pair on success', async () => {
      const payload = makeJwtPayload({ userId: 8 });
      const user = makeUserEntity({ id: 8, isActive: true });
      const newExpiresAt = new Date('2026-03-01T00:00:00Z');
      tokenService.verifyRefreshToken.mockResolvedValue(payload);
      tokenService.hashToken
        .mockReturnValueOnce('old-hash')
        .mockReturnValueOnce('new-hash');
      refreshTokenRepository.findActiveByHash.mockResolvedValue({
        id: 55,
      } as never);
      usersService.findByIdForAuth.mockResolvedValue(user);
      tokenService.signAccessToken.mockResolvedValue('new-access');
      tokenService.signRefreshToken.mockResolvedValue('new-refresh');
      tokenService.getTokenExpiresAt.mockReturnValue(newExpiresAt);
      refreshTokenRepository.rotate.mockResolvedValue(true);

      const result = await service.refreshToken('rt');

      expect(refreshTokenRepository.findActiveByHash).toHaveBeenCalledWith(
        8,
        'old-hash',
      );
      expect(refreshTokenRepository.rotate).toHaveBeenCalledWith({
        sessionId: 55,
        userId: 8,
        newTokenHash: 'new-hash',
        newExpiresAt,
      });
      expect(result).toEqual({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
      });
    });

    describe('stale token (session no longer active)', () => {
      const payload = makeJwtPayload({ userId: 8 });
      const user = makeUserEntity({ id: 8, isActive: true });

      beforeEach(() => {
        tokenService.verifyRefreshToken.mockResolvedValue(payload);
        tokenService.hashToken.mockReturnValue('old-hash');
        refreshTokenRepository.findActiveByHash.mockResolvedValue(null);
        usersService.findByIdForAuth.mockResolvedValue(user);
        tokenService.signAccessToken.mockResolvedValue('grace-access');
      });

      it('should hand out only a new access token when the session was rotated moments ago (two tabs racing)', async () => {
        refreshTokenRepository.findByHash.mockResolvedValue({
          id: 55,
          userId: 8,
          revokedAt: new Date(Date.now() - 5_000),
          replacedByTokenHash: 'new-hash',
        } as never);

        const result = await service.refreshToken('rt');

        expect(result).toEqual({ accessToken: 'grace-access' });
        expect(result).not.toHaveProperty('refreshToken');
        expect(refreshTokenRepository.rotate).not.toHaveBeenCalled();
        expect(refreshTokenRepository.revokeAllForUser).not.toHaveBeenCalled();
      });

      it('should treat a token rotated long ago as stolen: revoke every session, end sockets and reject', async () => {
        refreshTokenRepository.findByHash.mockResolvedValue({
          id: 55,
          userId: 8,
          revokedAt: new Date(Date.now() - 10 * 60 * 1000),
          replacedByTokenHash: 'new-hash',
        } as never);

        await expect(service.refreshToken('rt')).rejects.toMatchObject({
          status: HttpStatus.UNAUTHORIZED,
          response: { errorCode: ErrorCode.INVALID_TOKEN },
        });
        expect(refreshTokenRepository.revokeAllForUser).toHaveBeenCalledWith(8);
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          NOTIFICATION_EVENTS.USER_SESSION_ENDED,
          { userId: 8, reason: 'LOGGED_OUT' },
        );
        expect(tokenService.signAccessToken).not.toHaveBeenCalled();
      });

      it('should reject a session revoked by logout (no replacement) without touching other sessions', async () => {
        refreshTokenRepository.findByHash.mockResolvedValue({
          id: 55,
          userId: 8,
          revokedAt: new Date(Date.now() - 5_000),
          replacedByTokenHash: null,
        } as never);

        await expect(service.refreshToken('rt')).rejects.toMatchObject({
          response: { errorCode: ErrorCode.INVALID_TOKEN },
        });
        expect(refreshTokenRepository.revokeAllForUser).not.toHaveBeenCalled();
      });

      it('should fall back to the grace path when rotate loses the race after the active lookup', async () => {
        refreshTokenRepository.findActiveByHash.mockResolvedValue({
          id: 55,
        } as never);
        tokenService.signRefreshToken.mockResolvedValue('new-refresh');
        tokenService.getTokenExpiresAt.mockReturnValue(new Date());
        refreshTokenRepository.rotate.mockResolvedValue(false);
        refreshTokenRepository.findByHash.mockResolvedValue({
          id: 55,
          userId: 8,
          revokedAt: new Date(),
          replacedByTokenHash: 'winner-hash',
        } as never);

        const result = await service.refreshToken('rt');

        expect(result).toEqual({ accessToken: 'grace-access' });
      });
    });
  });

  describe('logout', () => {
    it('should do nothing when no refresh token is provided', async () => {
      await service.logout(undefined);

      expect(refreshTokenRepository.revokeByHash).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('should revoke the session by token hash and emit user.session-ended when a session was revoked', async () => {
      tokenService.hashToken.mockReturnValue('hash');
      refreshTokenRepository.revokeByHash.mockResolvedValue({ userId: 9 });

      await service.logout('rt');

      expect(tokenService.hashToken).toHaveBeenCalledWith('rt');
      expect(refreshTokenRepository.revokeByHash).toHaveBeenCalledWith('hash');
      expect(eventEmitter.emit).toHaveBeenCalledWith('user.session-ended', {
        userId: 9,
        reason: 'LOGGED_OUT',
      });
    });

    it('should not emit when the refresh token did not match an active session', async () => {
      tokenService.hashToken.mockReturnValue('hash');
      refreshTokenRepository.revokeByHash.mockResolvedValue(null);

      await service.logout('rt');

      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });

  describe('me', () => {
    it('should throw INVALID_TOKEN when the user does not exist', async () => {
      usersService.findByIdForAuth.mockResolvedValue(null);

      await expect(service.me(makeJwtPayload())).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_TOKEN },
      });
    });

    it('should throw USER_INACTIVE when the user is inactive', async () => {
      usersService.findByIdForAuth.mockResolvedValue(
        makeUserEntity({ isActive: false }),
      );

      await expect(service.me(makeJwtPayload())).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.USER_INACTIVE },
      });
    });

    it('should return the mapped user response when the user is active', async () => {
      usersService.findByIdForAuth.mockResolvedValue(
        makeUserEntity({ id: 2, isActive: true }),
      );

      const result = await service.me(makeJwtPayload({ userId: 2 }));

      expect(result).toEqual(
        expect.objectContaining({ id: 2, isActive: true }),
      );
      expect(result).not.toHaveProperty('password');
    });
  });
});
