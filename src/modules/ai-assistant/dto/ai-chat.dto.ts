import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AiProposalType } from '../ai-stream-event';

export const AI_PROPOSAL_TYPES: AiProposalType[] = [
  'create_card',
  'update_card',
  'delete_card',
  'create_cards',
  'update_cards',
];

export class AiChatContextDto {
  @ApiPropertyOptional({ example: 'card', description: 'Trang đang mở.' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  page?: string;

  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cardId?: number;
}

export class AiAppliedActionDto {
  @ApiProperty({ example: 'p_1a2b3c4d' })
  @IsString()
  @MaxLength(40)
  proposalId: string;

  @ApiProperty({ enum: AI_PROPOSAL_TYPES })
  @IsIn(AI_PROPOSAL_TYPES)
  type: AiProposalType;

  @ApiProperty({ enum: ['applied', 'cancelled', 'failed'] })
  @IsIn(['applied', 'cancelled', 'failed'])
  result: 'applied' | 'cancelled' | 'failed';

  @ApiPropertyOptional({ example: 31 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cardId?: number;

  @ApiPropertyOptional({ example: 'BL-31' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  cardCode?: string;

  @ApiPropertyOptional({ example: 'Title too long' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  error?: string;

  @ApiPropertyOptional({
    example: ['BL-31', 'BL-32'],
    description: 'Đề xuất hàng loạt: mã các card đã áp dụng thành công.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  cardCodes?: string[];

  @ApiPropertyOptional({ example: 1, description: 'Số dòng áp dụng lỗi.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  failedCount?: number;

  @ApiPropertyOptional({
    example: 2,
    description: 'Số dòng người dùng bỏ chọn.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skippedCount?: number;
}

export class AiChatRequestDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  boardId: number;

  @ApiPropertyOptional({
    example: 7,
    description:
      'Hội thoại đang tiếp tục. Bỏ trống → tạo hội thoại mới, BE trả event `conversation`.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  conversationId?: number;

  @ApiProperty({ example: 'Card nào đang quá hạn?' })
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  content: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'true = gửi lại lượt cuối sau lỗi: BE bỏ lượt trước (user + assistant) rồi chèn lại.',
  })
  @IsOptional()
  @IsBoolean()
  retry?: boolean;

  @ApiPropertyOptional({ type: AiChatContextDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AiChatContextDto)
  context?: AiChatContextDto;

  @ApiPropertyOptional({
    type: [AiAppliedActionDto],
    description:
      'Kết quả các đề xuất user đã áp dụng/huỷ kể từ lượt trước, để model biết.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AiAppliedActionDto)
  appliedActions?: AiAppliedActionDto[];
}
