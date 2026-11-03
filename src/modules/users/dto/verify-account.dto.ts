import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { normalizeEmail } from '@common/utils/string.util';

export class VerifyAccountDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  email: string;

  @ApiProperty({ example: 'verification-token' })
  @IsString()
  token: string;

  /**
   * Chỉ cần khi link được mở ở trình duyệt KHÁC nơi đã đăng ký (không có cookie
   * `verifySession`) và tài khoản có mật khẩu: chứng minh người bấm link cũng là
   * người đã đặt mật khẩu, chặn kẻ đăng ký trước email người khác.
   */
  @ApiPropertyOptional({
    description:
      'Required when the link is opened in a browser other than the one that registered ' +
      '(BE answers 403 VERIFICATION_PASSWORD_REQUIRED without it).',
    example: 'password123',
  })
  @IsOptional()
  @IsString()
  password?: string;
}
