import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { mock, MockProxy } from 'jest-mock-extended';
import type { Socket } from 'socket.io';
import { UsersService } from '@modules/users/users.service';
import { SOCKET_AUTH_ERRORS } from '../notification.constants';
import { WsAuthError, WsAuthService } from './ws-auth.service';
import { makeUserEntity } from '../../../../test/factories/user.factory';

type Handshake = Socket['handshake'];

const makeHandshake = (over: {
  headers?: Record<string, string>;
  auth?: Record<string, unknown>;
}): Handshake =>
  ({ headers: over.headers ?? {}, auth: over.auth ?? {} }) as Handshake;

describe('WsAuthService', () => {
  let jwtService: MockProxy<JwtService>;
  let configService: MockProxy<ConfigService>;
  let usersService: MockProxy<UsersService>;
  let service: WsAuthService;

  beforeEach(() => {
    jwtService = mock<JwtService>();
    configService = mock<ConfigService>();
    usersService = mock<UsersService>();
    configService.getOrThrow.mockReturnValue('access-secret');
    service = new WsAuthService(jwtService, configService, usersService);
  });

  describe('extractToken', () => {
    it('should ignore the accessToken cookie and use auth.token', () => {
      const handshake = makeHandshake({
        headers: { cookie: 'io=abc; accessToken=from-cookie; refreshToken=r' },
        auth: { token: 'from-auth' },
      });

      expect(service.extractToken(handshake)).toBe('from-auth');
    });

    it('should never authenticate from the accessToken cookie alone (CSWSH)', () => {
      const handshake = makeHandshake({
        headers: { cookie: 'io=abc; accessToken=from-cookie' },
      });

      expect(service.extractToken(handshake)).toBeNull();
    });

    it('should use auth.token when the cookie header has no accessToken', () => {
      const handshake = makeHandshake({
        headers: { cookie: 'io=abc; refreshToken=r' },
        auth: { token: 'from-auth' },
      });

      expect(service.extractToken(handshake)).toBe('from-auth');
    });

    it('should use auth.token when there is no cookie at all', () => {
      expect(
        service.extractToken(makeHandshake({ auth: { token: 'from-auth' } })),
      ).toBe('from-auth');
    });

    it.each([123, { a: 1 }, ''])(
      'should ignore a non-string or empty auth.token (%j)',
      (token) => {
        expect(
          service.extractToken(makeHandshake({ auth: { token } })),
        ).toBeNull();
      },
    );

    it('should read a Bearer header case-insensitively', () => {
      expect(
        service.extractToken(
          makeHandshake({ headers: { authorization: 'bearer x.y.z' } }),
        ),
      ).toBe('x.y.z');
    });

    it('should ignore a Basic authorization header', () => {
      expect(
        service.extractToken(
          makeHandshake({ headers: { authorization: 'Basic abc' } }),
        ),
      ).toBeNull();
    });

    it('should return null when nothing is present', () => {
      expect(service.extractToken(makeHandshake({}))).toBeNull();
    });

    it('should never accept the refreshToken cookie as an access token', () => {
      expect(
        service.extractToken(
          makeHandshake({ headers: { cookie: 'refreshToken=r' } }),
        ),
      ).toBeNull();
    });
  });

  describe('authenticate', () => {
    const handshake = makeHandshake({ auth: { token: 'tok' } });

    const expectCode = async (promise: Promise<unknown>, code: string) => {
      await expect(promise).rejects.toBeInstanceOf(WsAuthError);
      await promise.catch((error: WsAuthError) => {
        expect(error.code).toBe(code);
        expect(error.message).toBe(code);
      });
    };

    it('should reject with UNAUTHORIZED when no token is present', async () => {
      await expectCode(
        service.authenticate(makeHandshake({})),
        SOCKET_AUTH_ERRORS.UNAUTHORIZED,
      );
      expect(jwtService.verifyAsync).not.toHaveBeenCalled();
    });

    it('should map an expired token to TOKEN_EXPIRED', async () => {
      jwtService.verifyAsync.mockRejectedValue({ name: 'TokenExpiredError' });

      await expectCode(
        service.authenticate(handshake),
        SOCKET_AUTH_ERRORS.TOKEN_EXPIRED,
      );
    });

    it('should map any other verification error to UNAUTHORIZED', async () => {
      jwtService.verifyAsync.mockRejectedValue({ name: 'JsonWebTokenError' });

      await expectCode(
        service.authenticate(handshake),
        SOCKET_AUTH_ERRORS.UNAUTHORIZED,
      );
    });

    it('should reject a payload without exp', async () => {
      jwtService.verifyAsync.mockResolvedValue({ userId: 1, email: 'a@b.c' });

      await expectCode(
        service.authenticate(handshake),
        SOCKET_AUTH_ERRORS.UNAUTHORIZED,
      );
      expect(usersService.findByIdForAuth).not.toHaveBeenCalled();
    });

    it('should reject when the user no longer exists', async () => {
      jwtService.verifyAsync.mockResolvedValue({
        userId: 1,
        email: 'a@b.c',
        exp: 123,
      });
      usersService.findByIdForAuth.mockResolvedValue(null);

      await expectCode(
        service.authenticate(handshake),
        SOCKET_AUTH_ERRORS.UNAUTHORIZED,
      );
    });

    it.each([
      ['inactive', { isActive: false }],
      ['soft deleted', { deletedAt: new Date() }],
    ])('should reject a %s user with USER_INACTIVE', async (_label, over) => {
      jwtService.verifyAsync.mockResolvedValue({
        userId: 1,
        email: 'a@b.c',
        exp: 123,
      });
      usersService.findByIdForAuth.mockResolvedValue(makeUserEntity(over));

      await expectCode(
        service.authenticate(handshake),
        SOCKET_AUTH_ERRORS.USER_INACTIVE,
      );
    });

    it('should return the user and exp on success, verifying with the access secret', async () => {
      jwtService.verifyAsync.mockResolvedValue({
        userId: 7,
        email: 'a@b.c',
        exp: 999,
      });
      usersService.findByIdForAuth.mockResolvedValue(
        makeUserEntity({ id: 7, email: 'user@example.com' }),
      );

      await expect(service.authenticate(handshake)).resolves.toEqual({
        userId: 7,
        email: 'user@example.com',
        exp: 999,
      });
      expect(configService.getOrThrow).toHaveBeenCalledWith('jwt.accessSecret');
      expect(jwtService.verifyAsync).toHaveBeenCalledWith('tok', {
        secret: 'access-secret',
      });
    });

    it('should let a configuration error surface unchanged', async () => {
      configService.getOrThrow.mockImplementation(() => {
        throw new Error('missing secret');
      });

      await expect(service.authenticate(handshake)).rejects.toThrow(
        'missing secret',
      );
    });
  });
});
