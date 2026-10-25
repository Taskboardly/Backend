import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mock, MockProxy } from 'jest-mock-extended';
import { OAuth2Client } from 'google-auth-library';
import { ErrorCode } from '@common/exceptions/error-code';
import { GoogleAuthService } from './google-auth.service';

jest.mock('google-auth-library', () => {
  const verifyIdToken = jest.fn();
  return {
    OAuth2Client: jest.fn().mockImplementation(() => ({ verifyIdToken })),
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
      ?.value as { verifyIdToken: VerifyMock };
    verifyIdToken = client.verifyIdToken;
    verifyIdToken.mockReset();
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
});
