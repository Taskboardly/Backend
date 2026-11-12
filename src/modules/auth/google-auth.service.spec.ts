import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { OAuth2Client } from 'google-auth-library';
import { ErrorCode } from '@common/exceptions/error-code';
import { GoogleAuthService } from './google-auth.service';

jest.mock('google-auth-library', () => {
  const verifyIdToken = jest.fn();
  const getTokenInfo = jest.fn();
  return {
    OAuth2Client: jest
      .fn()
      .mockImplementation(() => ({ verifyIdToken, getTokenInfo })),
  };
});

type VerifyMock = jest.Mock<
  Promise<{ getPayload: () => Record<string, unknown> | undefined }>,
  [{ idToken: string; audience: string[] }]
>;

describe('GoogleAuthService', () => {
  let service: GoogleAuthService;
  let configService: MockProxy<ConfigService>;
  let verifyIdToken: VerifyMock;
  let getTokenInfo: jest.Mock;

  const makePayload = (over: Record<string, unknown> = {}) => ({
    sub: 'google-sub-123',
    email: '  Jane.Doe@Gmail.com ',
    email_verified: true,
    name: '  Jane   Doe ',
    picture: 'https://lh3.googleusercontent.com/a/photo',
    ...over,
  });

  beforeEach(() => {
    configService = mock<ConfigService>();
    configService.get.mockReturnValue(['web-client-id', 'mobile-client-id']);
    service = new GoogleAuthService(configService);

    const client = (OAuth2Client as unknown as jest.Mock).mock.results.at(-1)
      ?.value as { verifyIdToken: VerifyMock; getTokenInfo: jest.Mock };
    verifyIdToken = client.verifyIdToken;
    verifyIdToken.mockReset();
    getTokenInfo = client.getTokenInfo;
    getTokenInfo.mockReset();
  });

  describe('isConfigured', () => {
    it('should be true when at least one client id is configured', () => {
      expect(service.isConfigured()).toBe(true);
    });

    it('should be false when no client id is configured', () => {
      configService.get.mockReturnValue([]);

      expect(service.isConfigured()).toBe(false);
    });
  });

  describe('verifyIdToken', () => {
    it('should throw GOOGLE_AUTH_NOT_CONFIGURED 503 when no client id is configured', async () => {
      configService.get.mockReturnValue(undefined);

      await expect(service.verifyIdToken('token')).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        response: { errorCode: ErrorCode.GOOGLE_AUTH_NOT_CONFIGURED },
      });
      expect(verifyIdToken).not.toHaveBeenCalled();
    });

    it('should verify the token against every configured client id and map the payload', async () => {
      verifyIdToken.mockResolvedValue({ getPayload: () => makePayload() });

      const result = await service.verifyIdToken('id-token');

      expect(verifyIdToken).toHaveBeenCalledWith({
        idToken: 'id-token',
        audience: ['web-client-id', 'mobile-client-id'],
      });
      expect(result).toEqual({
        googleId: 'google-sub-123',
        email: 'jane.doe@gmail.com',
        emailVerified: true,
        displayName: 'Jane Doe',
        avatar: 'https://lh3.googleusercontent.com/a/photo',
      });
    });

    it('should return null displayName/avatar and emailVerified=false when the payload lacks them', async () => {
      verifyIdToken.mockResolvedValue({
        getPayload: () =>
          makePayload({
            name: undefined,
            picture: undefined,
            email_verified: undefined,
          }),
      });

      const result = await service.verifyIdToken('id-token');

      expect(result).toEqual(
        expect.objectContaining({
          displayName: null,
          avatar: null,
          emailVerified: false,
        }),
      );
    });

    it('should throw INVALID_GOOGLE_TOKEN 401 when the library rejects the token', async () => {
      verifyIdToken.mockRejectedValue(new Error('Token used too late'));

      await expect(service.verifyIdToken('expired')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
    });

    it('should throw INVALID_GOOGLE_TOKEN 401 when the payload has no subject or email', async () => {
      verifyIdToken.mockResolvedValue({
        getPayload: () => makePayload({ email: undefined }),
      });

      await expect(service.verifyIdToken('id-token')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
    });

    it('should throw INVALID_GOOGLE_TOKEN 401 when the ticket has no payload', async () => {
      verifyIdToken.mockResolvedValue({ getPayload: () => undefined });

      await expect(service.verifyIdToken('id-token')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
    });
  });

  describe('verifyAccessToken', () => {
    const fetchMock = jest.fn();
    const originalFetch = global.fetch;

    const userInfoResponse = (body: Record<string, unknown>, ok = true) => ({
      ok,
      status: ok ? 200 : 401,
      json: () => Promise.resolve(body),
    });

    beforeEach(() => {
      fetchMock.mockReset();
      global.fetch = fetchMock as unknown as typeof fetch;
      getTokenInfo.mockResolvedValue({
        aud: 'web-client-id',
        azp: 'web-client-id',
        sub: 'google-sub-123',
      });
      fetchMock.mockResolvedValue(userInfoResponse(makePayload()));
    });

    afterAll(() => {
      global.fetch = originalFetch;
    });

    it('should throw GOOGLE_AUTH_NOT_CONFIGURED 503 when no client id is configured', async () => {
      configService.get.mockReturnValue([]);

      await expect(service.verifyAccessToken('token')).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        response: { errorCode: ErrorCode.GOOGLE_AUTH_NOT_CONFIGURED },
      });
      expect(getTokenInfo).not.toHaveBeenCalled();
    });

    it('should check the token audience, then map the userinfo profile', async () => {
      const result = await service.verifyAccessToken('ya29.token');

      expect(getTokenInfo).toHaveBeenCalledWith('ya29.token');
      expect(fetchMock).toHaveBeenCalledWith(
        'https://openidconnect.googleapis.com/v1/userinfo',
        expect.objectContaining({
          headers: { Authorization: 'Bearer ya29.token' },
        }),
      );
      expect(result).toEqual({
        googleId: 'google-sub-123',
        email: 'jane.doe@gmail.com',
        emailVerified: true,
        displayName: 'Jane Doe',
        avatar: 'https://lh3.googleusercontent.com/a/photo',
      });
    });

    it('should reject a token issued to another client with INVALID_GOOGLE_TOKEN 401', async () => {
      getTokenInfo.mockResolvedValue({
        aud: 'someone-else',
        azp: 'someone-else',
        sub: 'google-sub-123',
      });

      await expect(service.verifyAccessToken('ya29.x')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should throw INVALID_GOOGLE_TOKEN 401 when Google rejects the token', async () => {
      getTokenInfo.mockRejectedValue(new Error('invalid_token'));

      await expect(service.verifyAccessToken('expired')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
    });

    it('should throw INVALID_GOOGLE_TOKEN 401 when userinfo fails', async () => {
      fetchMock.mockResolvedValue(userInfoResponse({}, false));

      await expect(service.verifyAccessToken('ya29.x')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
    });

    it('should throw INVALID_GOOGLE_TOKEN 401 when userinfo belongs to another subject', async () => {
      fetchMock.mockResolvedValue(
        userInfoResponse(makePayload({ sub: 'other-sub' })),
      );

      await expect(service.verifyAccessToken('ya29.x')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
    });

    it('should throw INVALID_GOOGLE_TOKEN 401 when userinfo has no email', async () => {
      fetchMock.mockResolvedValue(
        userInfoResponse(makePayload({ email: undefined })),
      );

      await expect(service.verifyAccessToken('ya29.x')).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.INVALID_GOOGLE_TOKEN },
      });
    });
  });
});
