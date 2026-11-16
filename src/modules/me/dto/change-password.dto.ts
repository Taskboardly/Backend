import { PASSWORD_MAX_LENGTH } from '@common/constants/app.constant';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ChangePasswordDto {
  @ApiPropertyOptional({
    example: 'currentPassword123',
    description:
      'Required when the account already has a password. ' +
      'Omit for a Google-created account that is setting its first password.',
  })
  @IsOptional()
  @IsString()
  currentPassword?: string;

  @ApiProperty({
    minLength: 8,
    maxLength: PASSWORD_MAX_LENGTH,
    example: 'newPassword123',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword: string;
}
