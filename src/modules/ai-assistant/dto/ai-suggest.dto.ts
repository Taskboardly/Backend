import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const SUGGEST_FIELDS = [
  'description',
  'issueType',
  'priority',
  'assignee',
  'estimatedHours',
] as const;
export type SuggestField = (typeof SUGGEST_FIELDS)[number];

export class SimilarCardsRequestDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  boardId: number;

  @ApiProperty({ example: 'Lỗi đăng nhập bằng Google' })
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({ example: 'Bấm nút Google thì quay lại trang login' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({
    example: 12,
    description: 'Card đang sửa — bỏ khỏi kết quả.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  excludeCardId?: number;
}

export class SuggestCardRequestDto extends SimilarCardsRequestDto {
  @ApiPropertyOptional({
    enum: SUGGEST_FIELDS,
    isArray: true,
    description: 'Các trường cần gợi ý. Bỏ trống = tất cả.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SUGGEST_FIELDS, { each: true })
  fields?: SuggestField[];
}

export class SimilarCardDto {
  @ApiProperty({ example: 12 })
  cardId: number;

  @ApiProperty({ example: 'BL-12' })
  cardCode: string;

  @ApiProperty({ example: 'Fix login redirect' })
  title: string;

  @ApiProperty({ example: 'In Progress' })
  status: string;

  @ApiProperty({ example: true })
  isDone: boolean;

  @ApiProperty({ example: 0.87, description: 'Độ giống (0–1).' })
  score: number;
}

export class SimilarCardsResponseDto {
  @ApiProperty({ enum: ['semantic', 'lexical'] })
  method: 'semantic' | 'lexical';

  @ApiProperty({ type: [SimilarCardDto] })
  items: SimilarCardDto[];
}

export class CardSuggestionDto {
  @ApiPropertyOptional({ example: '## Mục tiêu\n…', nullable: true })
  description?: string | null;

  @ApiPropertyOptional({ example: 20, nullable: true })
  issueTypeId?: number | null;

  @ApiPropertyOptional({ example: 2, nullable: true })
  priority?: number | null;

  @ApiPropertyOptional({ example: 101, nullable: true })
  assigneeUserId?: number | null;

  @ApiPropertyOptional({ example: '4', nullable: true })
  estimatedHours?: string | null;

  @ApiProperty({ example: 'Giống BL-12 (Lan làm, 4h); Lan đang ít việc nhất.' })
  reasoning: string;
}

export class SuggestCardResponseDto {
  @ApiProperty({ type: CardSuggestionDto })
  suggestion: CardSuggestionDto;

  @ApiProperty({ type: [SimilarCardDto] })
  duplicates: SimilarCardDto[];

  @ApiProperty({ enum: ['semantic', 'lexical'] })
  method: 'semantic' | 'lexical';

  @ApiProperty({ example: 'gemini-flash-lite-latest' })
  model: string;
}
