import { Type } from 'class-transformer';
import { IsInt, IsString, Matches, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Chữ ký của link tải do API sinh trong `fileUrl` (xem AttachmentsService).
 * `<a href>` / `<img src>` không gửi được header Authorization, nên link tự
 * mang danh tính người xem + hạn dùng, ký HMAC để không sửa được.
 */
export class DownloadLinkQueryDto {
  @ApiProperty({ description: 'User id the link was issued to', example: 7 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  u: number;

  @ApiProperty({ description: 'Expiry (unix seconds)', example: 1793440800 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  exp: number;

  @ApiProperty({ description: 'HMAC-SHA256 signature, base64url' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  sig: string;
}
