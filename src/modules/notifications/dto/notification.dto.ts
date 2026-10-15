import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const NOTIFICATION_LIST_DEFAULT_LIMIT = 20;
export const NOTIFICATION_LIST_MAX_LIMIT = 50;

/** `?cursor=` (rỗng) coi như không gửi → trang đầu. */
const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' ? undefined : value;

export class ListNotificationsQueryDto {
  @ApiPropertyOptional({
    example: 'MjAyNi0wOS0yNlQwODoxMjowMC4wMDBafDE1Mg',
    maxLength: 128,
    description:
      'Giá trị `nextCursor` của trang trước (base64url). Bỏ trống để lấy trang đầu.',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(128)
  cursor?: string;

  @ApiPropertyOptional({ example: 20, default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(NOTIFICATION_LIST_MAX_LIMIT)
  limit: number = NOTIFICATION_LIST_DEFAULT_LIMIT;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      "Chỉ trả thông báo chưa đọc. Nhận 'true' hoặc '1'; giá trị khác → false (D35).",
  })
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) =>
      value === true || value === 'true' || value === '1',
  )
  @IsBoolean()
  unreadOnly: boolean = false;

  @ApiPropertyOptional({
    example: 1,
    minimum: 1,
    description: 'Lọc theo board.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  boardId?: number;
}

export class MarkAllReadDto {
  @ApiPropertyOptional({
    example: 1,
    minimum: 1,
    description:
      'Chỉ đánh dấu thông báo của board này. Bỏ trống = tất cả board.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  boardId?: number;
}
