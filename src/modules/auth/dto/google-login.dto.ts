import { IsNotEmpty, IsString, ValidateIf } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Gửi một trong hai (có cả hai thì dùng `accessToken`): `idToken` (nút GIS do Google vẽ, app mobile) hoặc
 * `accessToken` (nút Google tự vẽ của web, luồng token của GIS).
 */
export class GoogleLoginDto {
  @ApiPropertyOptional({
    description:
      'Google ID token (credential) returned by Google Identity Services. Required when accessToken is absent.',
    example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6Ij...',
  })
  @ValidateIf((dto: GoogleLoginDto) => dto.accessToken === undefined)
  @IsString()
  @IsNotEmpty()
  idToken?: string;

  @ApiPropertyOptional({
    description:
      'Google OAuth access token (scopes openid email profile) from the GIS token client. Required when idToken is absent.',
    example: 'ya29.a0AfB_byC...',
  })
  @ValidateIf((dto: GoogleLoginDto) => dto.idToken === undefined)
  @IsString()
  @IsNotEmpty()
  accessToken?: string;
}
