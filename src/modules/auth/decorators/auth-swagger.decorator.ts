import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotAcceptableResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '@common/dto/response.dto';
import {
  ApiItemCreatedResponse,
  ApiItemResponse,
} from '@common/decorators/api-response.decorator';
import {
  AuthUserResponseDto,
  GoogleLoginResponseDto,
  LoginResponseDto,
  LogoutResponseDto,
  MessageResponseDto,
  RefreshTokenResponseDto,
} from '../dto/auth-response.dto';

export function ApiAuthControllerDocs() {
  return applyDecorators(ApiTags('auth'));
}

export function ApiRegisterDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Register user',
      description:
        'Create an inactive user account and send verification email.',
    }),
    ApiItemCreatedResponse(AuthUserResponseDto, {
      description: 'User registered successfully.',
    }),
    ApiBadRequestResponse({
      description: 'Invalid register payload.',
      type: ApiErrorResponseDto,
    }),
    ApiConflictResponse({
      description: 'Email already exists.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiLoginDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Login',
      description:
        'Authenticate an active user, set access/refresh token cookies, and return tokens.',
    }),
    ApiItemResponse(LoginResponseDto, {
      description: 'Login successful.',
    }),
    ApiBadRequestResponse({
      description: 'Invalid login payload.',
      type: ApiErrorResponseDto,
    }),
    ApiUnauthorizedResponse({
      description:
        'Invalid credentials, inactive account, or Google-only account without a password.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiGoogleLoginDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Sign in / sign up with Google',
      description:
        'Verify a Google ID token or a Google OAuth access token (scopes openid email profile). New (or not yet verified) accounts are created inactive and ' +
        'receive the same verification email as a normal registration (status PENDING_VERIFICATION). ' +
        'Verified accounts are logged in: cookies are set and tokens returned (status AUTHENTICATED). ' +
        'An existing email/password account with the same verified email is linked to the Google account.',
    }),
    ApiItemResponse(GoogleLoginResponseDto, {
      description: 'Logged in, or verification email sent.',
    }),
    ApiBadRequestResponse({
      description: 'Missing both idToken and accessToken.',
      type: ApiErrorResponseDto,
    }),
    ApiUnauthorizedResponse({
      description:
        'Google token invalid/expired, Google email not verified, or account deactivated.',
      type: ApiErrorResponseDto,
    }),
    ApiConflictResponse({
      description: 'Email already linked to a different Google account.',
      type: ApiErrorResponseDto,
    }),
    ApiServiceUnavailableResponse({
      description:
        'Google sign-in not configured or email service unavailable.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiVerifyAccountDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Verify account',
      description:
        'Activate a registered account using email and token, then sign the user in: ' +
        'set the refresh-token cookie and return the user with an access token. ' +
        'Links expire after 24h. When the link is opened in a browser other than the one ' +
        'that registered (no `verifySession` cookie) and the account has a password, the ' +
        'request must include `password`; otherwise 403 VERIFICATION_PASSWORD_REQUIRED.',
    }),
    ApiItemResponse(LoginResponseDto, {
      description: 'Account verified and signed in.',
    }),
    ApiBadRequestResponse({
      description: 'Invalid verify-account payload.',
      type: ApiErrorResponseDto,
    }),
    ApiUnauthorizedResponse({
      description: 'Password supplied from another browser does not match.',
      type: ApiErrorResponseDto,
    }),
    ApiForbiddenResponse({
      description:
        'VERIFICATION_PASSWORD_REQUIRED: opened in another browser, resend with `password`.',
      type: ApiErrorResponseDto,
    }),
    ApiNotFoundResponse({
      description: 'User not found.',
      type: ApiErrorResponseDto,
    }),
    ApiNotAcceptableResponse({
      description: 'User already verified, token is invalid or has expired.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiForgotPasswordDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Forgot password',
      description:
        'Send a password reset link if an active account exists for the email. ' +
        'Always returns success to avoid leaking whether the email is registered.',
    }),
    ApiItemResponse(MessageResponseDto, {
      description: 'Request accepted.',
    }),
    ApiBadRequestResponse({
      description: 'Invalid payload.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiResetPasswordDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Reset password',
      description:
        'Reset the account password using the emailed token, then revoke all sessions.',
    }),
    ApiItemResponse(MessageResponseDto, {
      description: 'Password reset successfully.',
    }),
    ApiBadRequestResponse({
      description: 'Invalid payload.',
      type: ApiErrorResponseDto,
    }),
    ApiNotFoundResponse({
      description: 'User not found.',
      type: ApiErrorResponseDto,
    }),
    ApiNotAcceptableResponse({
      description: 'Reset token is invalid or expired.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiLogoutDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Logout',
      description:
        'Revoke refresh-token session if present and clear auth cookies.',
    }),
    ApiCookieAuth('refreshToken'),
    ApiItemResponse(LogoutResponseDto, {
      description: 'Logout successful.',
    }),
  );
}

export function ApiRefreshTokenDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Refresh token',
      description:
        'Rotate refresh token, set new access/refresh token cookies, and return tokens.',
    }),
    ApiCookieAuth('refreshToken'),
    ApiItemResponse(RefreshTokenResponseDto, {
      description: 'Refresh token rotation successful.',
    }),
    ApiUnauthorizedResponse({
      description: 'Missing or invalid refresh token.',
      type: ApiErrorResponseDto,
    }),
  );
}

export function ApiCurrentUserDocs() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get current user',
      description:
        'Return the current authenticated user from the bearer access token.',
    }),
    ApiBearerAuth('bearer'),
    ApiItemResponse(AuthUserResponseDto, {
      description: 'Current user.',
    }),
    ApiUnauthorizedResponse({
      description: 'Missing/invalid token or inactive user.',
      type: ApiErrorResponseDto,
    }),
    ApiResponse({
      status: 410,
      description:
        'Access token expired. FE should call refresh_token then retry.',
      type: ApiErrorResponseDto,
    }),
  );
}
