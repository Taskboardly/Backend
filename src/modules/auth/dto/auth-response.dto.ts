import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GoogleAuthStatus } from '@common/enums/google-auth-status.enum';

export class AuthUserResponseDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 'user@example.com' })
  email: string;

  @ApiProperty({ example: 'User' })
  displayName: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: null })
  avatar: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: null })
  userCode: string | null;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiProperty({ example: '2026-05-26T00:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-05-26T00:00:00.000Z' })
  updatedAt: string;
}

export class LoginResponseDto extends AuthUserResponseDto {
  @ApiProperty({ example: '<jwt>' })
  accessToken: string;

  @ApiProperty({ example: '<jwt>' })
  refreshToken: string;
}

export class GoogleLoginResponseDto extends AuthUserResponseDto {
  @ApiProperty({
    enum: GoogleAuthStatus,
    example: GoogleAuthStatus.AUTHENTICATED,
    description:
      'AUTHENTICATED: cookies/tokens issued. PENDING_VERIFICATION: account is new or ' +
      'not yet verified, a verification email was sent and no session was created.',
  })
  status: GoogleAuthStatus;

  @ApiPropertyOptional({
    example: '<jwt>',
    description: 'Only present when status is AUTHENTICATED.',
  })
  accessToken?: string;

  @ApiPropertyOptional({
    example: '<jwt>',
    description: 'Only present when status is AUTHENTICATED.',
  })
  refreshToken?: string;
}

export class RefreshTokenResponseDto {
  @ApiProperty({ example: '<jwt>' })
  accessToken: string;

  @ApiProperty({ example: '<jwt>' })
  refreshToken: string;
}

export class LogoutResponseDto {
  @ApiProperty({ example: 'Logged out successfully' })
  message: string;
}

export class MessageResponseDto {
  @ApiProperty({ example: 'Done' })
  message: string;
}
