import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AiMessageRole } from '@prisma/client';
import { AiMessageBlock, AiProposalStatus } from '../ai-stream-event';

export class ListAiConversationsQueryDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  boardId: number;
}

export class AiProposalItemResultDto {
  @ApiProperty({ example: 'i0' })
  @IsString()
  @MaxLength(10)
  key: string;

  @ApiProperty({ enum: ['applied', 'failed', 'skipped'] })
  @IsIn(['applied', 'failed', 'skipped'])
  status: 'applied' | 'failed' | 'skipped';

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
}

export class UpdateAiProposalDto {
  @ApiProperty({ enum: ['pending', 'applied', 'cancelled', 'failed'] })
  @IsIn(['pending', 'applied', 'cancelled', 'failed'])
  status: Exclude<AiProposalStatus, 'applying'>;

  @ApiPropertyOptional({ example: 31 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  resultCardId?: number;

  @ApiPropertyOptional({ example: 'BL-31' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  resultCardCode?: string;

  @ApiPropertyOptional({ example: 'Title too long' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  error?: string;

  @ApiPropertyOptional({
    type: [AiProposalItemResultDto],
    description: 'Kết quả từng dòng của đề xuất hàng loạt.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => AiProposalItemResultDto)
  itemResults?: AiProposalItemResultDto[];
}

export class AiConversationSummaryDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 1 })
  boardId: number;

  @ApiProperty({ example: 'Card nào đang quá hạn?' })
  title: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class AiMessageDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ enum: AiMessageRole })
  role: AiMessageRole;

  @ApiProperty({ example: 'Có 3 card quá hạn…' })
  content: string;

  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description: 'Block UI (text, tool, cards, proposal, error).',
  })
  blocks: AiMessageBlock[];

  @ApiProperty()
  createdAt: Date;
}

export class AiConversationDetailDto extends AiConversationSummaryDto {
  @ApiProperty({ type: [AiMessageDto] })
  messages: AiMessageDto[];
}

export class DeleteAiConversationResponseDto {
  @ApiProperty({ example: 1 })
  id: number;
}
