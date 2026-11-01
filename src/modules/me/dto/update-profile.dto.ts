import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { normalizeString } from '@common/utils/string.util';

export class UpdateProfileDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 100, example: 'John Doe' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeString(value) : value,
  )
  displayName?: string;

  @ApiPropertyOptional({ maxLength: 32, example: '0901234567' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;
}
